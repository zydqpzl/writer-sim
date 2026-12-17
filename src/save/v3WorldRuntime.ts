/**
 * v3 正式运行入口（P3-B1-B4 第二批）
 *
 * 职责：
 * - 启动解析：先看 v3 权威（v3 索引 + 权威记录），再决定走 v3 还是 v2；
 *   v3 数据异常时返回阻断原因，**不**静默回落到 v2；
 * - 世界发现：合并 v3 索引与旧版索引，升级后的世界不会因旧版清档而消失；
 * - 世界选择：v3 世界写 v3 索引的当前指针（同一把排他锁），v2 世界沿用旧版入口；
 * - 新建 v3 世界：独立创建路径，不写任何 v2 人生档 / 遗产，也不伪造 v2 来源；
 * - 升级入口：commitV3 + 回读校验，只有回读成功才报告「可进入 v3」。
 *
 * 本模块不改变任何经营规则，也不修改 v2 的读写语义。
 */

import type { GameSaveV3 } from './saveTypesV3'
import type { LegacyProfile } from '../data/legacy'
import { createDefaultLegacyProfile } from '../data/legacy'
import { worldSaveKeys, worldSaveKeysV3, WORLD_INDEX_V3_KEY, WORLD_INDEX_V3_TEMP_KEY } from './saveKeys'
import {
  commitV3,
  listAuthoritativeWorlds,
  readV2Freeze,
  readV2FreezeRetry,
  readV3Authority,
  readWorldIndexV3,
  rawChecksum,
  setCurrentWorldV3,
  withV3PersistenceLock,
  readRaw,
  writeRawTwoStep,
  WORLD_INDEX_V3_SCHEMA_VERSION,
} from './v3Authority'
import type { V3AuthorityRecord, WorldIndexV3 } from './v3Authority'
import { readV3Legacy, readV3Save } from './v3SaveCommit'
import { probeWorldRegistry } from './worldProbe'
import { setCurrentWorld } from './worldLifecycle'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import { checkSavedEventChain } from './worldBoot'
import { ENDING_BY_ID } from '../data/endings'
import type { Ending } from '../types/game'
import type { EventChain } from '../types/event'

/* ============================================================
 * 世界发现
 * ============================================================ */

export interface RuntimeWorldEntry {
  worldId: string
  name: string
  /** v3 = 已升级 / 新建的 v3 世界；v2 = 仍由旧版存档提供；blocked = 数据异常 */
  source: 'v3' | 'v2' | 'blocked'
  reason?: string
  /** 是否保留了可回退的 v2 冻结备份（升级世界才有） */
  canRollback: boolean
}

export interface RuntimeWorldListResult {
  items: RuntimeWorldEntry[]
  warnings: string[]
  error?: string
}

/** 列出运行时可发现的世界（v3 优先，旧版索引只补未升级世界） */
export function listRuntimeWorlds(): RuntimeWorldListResult {
  const listed = listAuthoritativeWorlds()
  const items = listed.items.map((item) => ({
    worldId: item.worldId,
    name: item.name,
    source: item.source,
    reason: item.reason,
    canRollback:
      item.source === 'v3' &&
      (readV2Freeze(item.worldId).status === 'valid' ||
        readV2FreezeRetry(item.worldId).status === 'valid'),
  }))
  return { items, warnings: listed.warnings }
}

/* ============================================================
 * 启动解析
 * ============================================================ */

export type V3BootBlockReason =
  | 'authority_corrupted'
  | 'authority_incompatible'
  | 'authority_read_error'
  | 'save_corrupted'
  | 'save_incompatible'
  | 'save_missing'
  | 'save_read_error'
  | 'checksum_mismatch'
  | 'run_mismatch'
  | 'legacy_corrupted'
  | 'legacy_checksum_mismatch'
  | 'legacy_missing'
  | 'legacy_read_error'
  | 'authority_missing'

export type V3BootResult =
  | {
      status: 'v3_restored'
      worldId: string
      save: GameSaveV3
      raw: string
      revision: number
      runId: string
      legacy: LegacyProfile
      recoveredFrom: 'primary' | 'prev'
      /** 遗产是否从上一份已提交副本恢复（遗产提交中断后的恢复） */
      legacyRecoveredFrom: 'primary' | 'prev'
      /** 已按事件链定义严格校验的进度 */
      chainState: {
        chain: EventChain | null
        stepId: string | null
        depth: number
      }
      /** endingId 对应的结局对象；endingId 为 null 时为 null */
      ending: Ending | null
      warnings: string[]
    }
  | {
      status: 'v3_new_game'
      worldId: string
      legacy: LegacyProfile
      revision: number
      /**
       * 重开时已被消耗、但新局首份存档尚未落地的携带卡（权威记录登记）。
       * 调用方必须把它们重新并入新局可携带卡列表，否则关闭页面会丢卡。
       */
      pendingCarryCardIds: string[]
    }
  | {
      status: 'v3_blocked'
      worldId: string | null
      reason: V3BootBlockReason | string
      error: string
    }
  /** v3 索引本身异常：明确阻断，不回落到 v2 启动 */
  | { status: 'v3_index_error'; error: string }
  | {
      status: 'no_world'
      reason: 'index_empty' | 'current_world_null'
      items: RuntimeWorldEntry[]
      warnings: string[]
    }
  /** 该世界没有 v3 权威：由调用方走既有 v2 启动链（含 W1-C 与升级流程） */
  | { status: 'v2'; worldId: string | null }

function mapSaveReadReason(reason: string): V3BootBlockReason {
  switch (reason) {
    case 'authority_corrupted':
    case 'authority_incompatible':
    case 'authority_read_error':
    case 'save_corrupted':
    case 'save_incompatible':
    case 'save_missing':
    case 'save_read_error':
    case 'checksum_mismatch':
    case 'run_mismatch':
      return reason
    default:
      return 'save_corrupted'
  }
}

/**
 * 只读世界发现（启动阶段专用）。
 *
 * 与 `listRuntimeWorlds` 的区别：绝不调用会「临时索引 → 主索引」自愈的读取入口，
 * 也不写 v3 索引。启动解析必须是纯只读的，异常状态留给玩家显式处理。
 */
function listWorldsReadOnly(): RuntimeWorldListResult {
  const index = readWorldIndexV3()
  if (index.status === 'corrupted') {
    return { items: [], warnings: [], error: `v3 世界索引损坏：${index.error}` }
  }
  const registry = probeWorldRegistry()
  const items: RuntimeWorldEntry[] = []

  if (index.status === 'valid') {
    for (const entry of index.index.worlds) {
      const authority = readV3Authority(entry.worldId)
      items.push({
        worldId: entry.worldId,
        name: entry.name,
        source: authority.status === 'valid' ? 'v3' : 'blocked',
        reason:
          authority.status === 'valid' || authority.status === 'empty'
            ? undefined
            : authority.error,
        canRollback: authority.status === 'valid' && hasFreezeBackup(entry.worldId),
      })
    }
  }

  if (registry.status === 'valid') {
    for (const meta of registry.data.worlds) {
      if (meta.deletedAt !== null) continue
      if (items.some((item) => item.worldId === meta.worldId)) continue
      items.push({
        worldId: meta.worldId,
        name: meta.name,
        source: 'v2',
        canRollback: false,
      })
    }
  }

  return { items, warnings: [] }
}

function hasFreezeBackup(worldId: string): boolean {
  return (
    readV2Freeze(worldId).status === 'valid' ||
    readV2FreezeRetry(worldId).status === 'valid'
  )
}

/**
 * 解析启动状态（正式运行链）。
 *
 * 顺序：v3 索引可读 → 当前世界（v3 指针优先，其次旧版索引）
 * → 该世界是否有 v3 权威 → v3 存档 / 遗产（只读，不写入）。
 */
export function resolveV3Boot(): V3BootResult {
  const index = readWorldIndexV3()
  if (index.status === 'corrupted') {
    return { status: 'v3_index_error', error: `v3 世界索引损坏：${index.error}` }
  }

  // 只读探测旧版索引：不得在启动阶段触发临时索引自愈或任何写入
  const registry = probeWorldRegistry()
  const v3Index = index.status === 'valid' ? index.index : null

  const v3Current = v3Index?.currentWorldId ?? null
  const v1Current =
    registry.status === 'valid' ? registry.data.currentWorldId : null

  // v3 指针指向的世界必须真实存在：v3 索引内，或旧版索引内
  if (v3Current !== null) {
    const inV3Index = v3Index?.worlds.some((entry) => entry.worldId === v3Current) ?? false
    const inV1 =
      registry.status === 'valid' &&
      registry.data.worlds.some((w) => w.worldId === v3Current && w.deletedAt === null)
    if (!inV3Index && !inV1) {
      return {
        status: 'v3_blocked',
        worldId: v3Current,
        reason: 'authority_missing',
        error: `v3 当前世界 ${v3Current} 既不在 v3 索引也不在旧版索引中；已阻断，未自动改选其他世界`,
      }
    }
    return resolveWorldV3(v3Current)
  }

  if (v1Current !== null) {
    return resolveWorldV3(v1Current)
  }

  const listed = listWorldsReadOnly()
  const worldsExist =
    (v3Index?.worlds.length ?? 0) > 0 ||
    (registry.status === 'valid' &&
      registry.data.worlds.some((w) => w.deletedAt === null))
  if (!worldsExist) {
    return { status: 'no_world', reason: 'index_empty', items: [], warnings: listed.warnings }
  }
  return {
    status: 'no_world',
    reason: 'current_world_null',
    items: listed.items,
    warnings: listed.warnings,
  }
}

function resolveWorldV3(worldId: string): V3BootResult {
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    // 该世界仍由 v2 提供权威数据：交给既有 v2 启动链（W1-C + 升级入口）
    return { status: 'v2', worldId }
  }
  if (authority.status !== 'valid') {
    return {
      status: 'v3_blocked',
      worldId,
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }

  const save = readV3Save(worldId)
  if (save.status === 'no_authority') {
    // 读取期间权威被撤销：按阻断处理，不在本次启动里改用 v2
    return {
      status: 'v3_blocked',
      worldId,
      reason: 'authority_missing',
      error: '读取期间该世界的 v3 权威记录被撤销；请重新启动以确认权威版本',
    }
  }
  if (save.status === 'blocked') {
    return {
      status: 'v3_blocked',
      worldId,
      reason: mapSaveReadReason(save.reason),
      error: save.error,
    }
  }

  const legacy = readV3Legacy(worldId)
  if (legacy.status === 'no_authority') {
    return {
      status: 'v3_blocked',
      worldId,
      reason: 'authority_missing',
      error: '读取期间该世界的 v3 权威记录被撤销；请重新启动以确认权威版本',
    }
  }
  if (legacy.status === 'blocked') {
    return {
      status: 'v3_blocked',
      worldId,
      reason: legacy.reason,
      error: legacy.error,
    }
  }
  if (legacy.status === 'empty') {
    return {
      status: 'v3_blocked',
      worldId,
      reason: 'legacy_missing',
      error: 'v3 权威世界缺少权威遗产副本；已阻断，不会回落到旧版遗产',
    }
  }

  if (save.status === 'empty') {
    return {
      status: 'v3_new_game',
      worldId,
      legacy: legacy.profile,
      revision: save.revision,
      pendingCarryCardIds: authority.record.pendingCarryCardIds ?? [],
    }
  }

  const loadedSave = save.save
  // 已结算的残留存局：遗产已包含该局，按「无进行中存局」进入下一局，不重复结算
  if (legacy.profile.settledRunIds.includes(loadedSave.runId)) {
    return {
      status: 'v3_new_game',
      worldId,
      legacy: legacy.profile,
      revision: save.revision,
      pendingCarryCardIds: authority.record.pendingCarryCardIds ?? [],
    }
  }

  // 结局必须能从现有配置解析；不得静默清空
  const ending =
    loadedSave.endingId === null ? null : (ENDING_BY_ID[loadedSave.endingId] ?? null)
  if (loadedSave.endingId !== null && !ending) {
    return {
      status: 'v3_blocked',
      worldId,
      reason: 'ending_missing',
      error: `存档中的结局 ${loadedSave.endingId} 无法在当前结局配置中找到；原始数据已保留`,
    }
  }

  // 事件链进度必须与静态定义严格一致
  const chainCheck = checkSavedEventChain(loadedSave.eventChain)
  if (!chainCheck.ok) {
    return {
      status: 'v3_blocked',
      worldId,
      reason: 'event_chain_invalid',
      error: `事件链进度不合法：${chainCheck.reason}（原始数据已保留）`,
    }
  }

  return {
    status: 'v3_restored',
    worldId,
    save: loadedSave,
    raw: save.raw,
    revision: save.revision,
    runId: save.runId,
    legacy: legacy.profile,
    recoveredFrom: save.recoveredFrom,
    legacyRecoveredFrom: legacy.recoveredFrom,
    chainState: {
      chain: chainCheck.chain,
      stepId: chainCheck.stepId,
      depth: chainCheck.depth,
    },
    ending,
    // 存局与遗产的恢复警告都上抛：恢复发生过就是明确事件，不静默隐藏
    warnings: [...save.warnings, ...legacy.warnings],
  }
}

/* ============================================================
 * 世界选择
 * ============================================================ */

export type SelectRuntimeWorldResult =
  | { status: 'ok'; source: 'v3' | 'v2' }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 选择 / 切换当前世界。
 *
 * - v3 权威世界：在同一把 v3 持久化排他锁内写 v3 索引的当前指针，
 *   不改写旧版索引（升级后的世界不再改写旧版登记）；
 * - v2 世界：沿用旧版 setCurrentWorld。
 */
export async function selectRuntimeWorld(worldId: string): Promise<SelectRuntimeWorldResult> {
  const authority = readV3Authority(worldId)
  if (authority.status === 'valid') {
    const result = await setCurrentWorldV3(worldId)
    if (!result.ok) {
      return { status: 'blocked', reason: result.reason, error: result.error }
    }
    return { status: 'ok', source: 'v3' }
  }
  if (authority.status !== 'empty') {
    return {
      status: 'blocked',
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }
  const result = setCurrentWorld(worldId)
  if ('error' in result) {
    return { status: 'blocked', reason: 'v2_set_current_failed', error: result.error }
  }
  return { status: 'ok', source: 'v2' }
}

/* ============================================================
 * 新建 v3 世界（独立创建路径）
 * ============================================================ */

export interface V3WorldCreationOptions {
  worldName?: string
}

export type V3WorldCreationResult =
  | { status: 'created'; worldId: string; warnings: string[] }
  | { status: 'blocked'; reason: string; error: string }

const DEFAULT_V3_WORLD_NAME = '新世界'

function makeV3WorldId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 8)
  return `world-v3-${now.toString(36)}-${rand}`
}

function makeCreationId(now: number): string {
  return `v3c-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 新建一个 v3 世界。
 *
 * 独立创建路径：不写任何 v2 人生档 / 遗产 / 旧版索引，也不需要伪造 v2 来源。
 * 创建结果 = v3 独占遗产副本（默认档案）+ 权威记录（声明「无进行中存局」）
 * + v3 索引新条目，全部在同一把 v3 持久化排他锁内完成。
 * 权威记录是世界的提交点，索引登记最后写入（失败时世界数据保留但不可发现，可重试创建）。
 *
 * 不预写任何「首局存档」：新建世界启动后是 `v3_new_game`，
 * 由玩家完成职业 / 身份选择后，第一局存档才经由正式 v3 提交协议写入，
 * 因此不需要伪造一份 v2 来源的运行快照。
 */
export async function createV3World(
  options: V3WorldCreationOptions = {},
): Promise<V3WorldCreationResult> {
  const now = Date.now()
  const worldName = (options.worldName ?? DEFAULT_V3_WORLD_NAME).trim()
  if (worldName.length === 0) {
    return { status: 'blocked', reason: 'invalid_name', error: '世界名称不能为空' }
  }
  const worldId = makeV3WorldId(now)
  const keys = worldSaveKeysV3(worldId)

  const locked = await withV3PersistenceLock(() => {
    const index = readWorldIndexV3()
    if (index.status === 'corrupted') {
      return {
        status: 'blocked' as const,
        reason: 'index_corrupted',
        error: `v3 世界索引损坏，拒绝新建：${index.error}`,
      }
    }

    // 1. 遗产：默认档案写入 v3 独占副本
    const profile = createDefaultLegacyProfile()
    const legacyRaw = JSON.stringify({ schemaVersion: 1, profile })
    const legacyWrite = writeRawTwoStep(keys.legacy, keys.legacyTemp, legacyRaw)
    if (!legacyWrite.ok) {
      return {
        status: 'blocked' as const,
        reason: `legacy_${legacyWrite.stage}`,
        error: `v3 遗产副本写入失败：${legacyWrite.error}`,
      }
    }

    // 2. 权威记录（提交点）：声明「已升级为 v3 权威，但当前没有进行中的存局」，
    //    新建世界没有 v2 冻结备份，也不存在首局存档。
    const record: V3AuthorityRecord = {
      schemaVersion: 2,
      worldId,
      saveKey: keys.primary,
      saveSchemaVersion: CANDIDATE_V3_SCHEMA_VERSION,
      saveBytes: 0,
      saveChecksum: null,
      saveRevision: 0,
      saveRunId: null,
      prevSaveChecksum: null,
      prevSaveBytes: null,
      pendingCarryCardIds: null,
      committedAt: now,
      legacyKey: worldSaveKeys(worldId).legacy,
      legacySource: 'none',
      legacyChecksum: null,
      legacyV3Key: keys.legacy,
      legacyV3Checksum: rawChecksum(legacyRaw),
      freezeKey: keys.freeze,
      freezeSourceKey: keys.freeze,
      freezeSource: 'primary',
      freezeBytes: 0,
      freezeChecksum: 'none',
      migrationSourceChecksum: 'none',
      retryFreezeChecksum: null,
      migratedAt: now,
      migrationId: makeCreationId(now),
    }
    const authorityWrite = writeRawTwoStep(
      keys.authority,
      keys.authorityTemp,
      JSON.stringify(record),
    )
    if (!authorityWrite.ok) {
      return {
        status: 'blocked' as const,
        reason: `authority_${authorityWrite.stage}`,
        error: `v3 权威记录写入失败：${authorityWrite.error}`,
      }
    }
    const authorityRead = readV3Authority(worldId)
    if (authorityRead.status !== 'valid') {
      return {
        status: 'blocked' as const,
        reason: 'authority_readback_failed',
        error: 'v3 权威记录回读校验失败',
      }
    }

    // 3. 索引登记 + 设为当前世界（一次写入）
    const indexBase: WorldIndexV3 =
      index.status === 'valid'
        ? index.index
        : { schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION, worlds: [] }
    const nextIndex: WorldIndexV3 = {
      schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION,
      worlds: [
        ...indexBase.worlds,
        { worldId, name: worldName, createdAt: now, upgradedAt: now },
      ],
      currentWorldId: worldId,
    }
    const indexWrite = writeRawTwoStep(
      WORLD_INDEX_V3_KEY,
      WORLD_INDEX_V3_TEMP_KEY,
      JSON.stringify(nextIndex),
    )
    if (!indexWrite.ok) {
      return {
        status: 'blocked' as const,
        reason: `index_${indexWrite.stage}`,
        error: `v3 世界索引写入失败：${indexWrite.error}（世界数据已保留，但尚不可发现）`,
      }
    }

    return { status: 'created' as const, worldId, warnings: [] as string[] }
  })

  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error }
  }
  return locked.value
}

/* ============================================================
 * 升级入口
 * ============================================================ */

export type UpgradeWorldResult =
  | { status: 'upgraded'; worldId: string; revision: number; warnings: string[] }
  | { status: 'already_v3'; worldId: string; revision: number; warnings: string[] }
  | { status: 'blocked'; worldId: string; step: string; reason: string; error: string }

/**
 * 把旧世界升级为 v3 并回读验证。
 *
 * 只有「权威记录 + v3 存档 + v3 遗产」三项回读全部成功，才报告可进入 v3；
 * 任一步失败都保持 v2 权威，不产生 v3 日结或 v3 保存。
 */
export async function upgradeWorldToV3(worldId: string): Promise<UpgradeWorldResult> {
  const committed = await commitV3(worldId, { origin: 'world-v2' })
  if (committed.status === 'blocked' || committed.status === 'error') {
    return {
      status: 'blocked',
      worldId,
      step: committed.step,
      reason: committed.reason,
      error: committed.error,
    }
  }

  const save = readV3Save(worldId)
  if (save.status !== 'ok') {
    return {
      status: 'blocked',
      worldId,
      step: 'verify',
      reason: save.status === 'blocked' ? save.reason : save.status,
      error: save.status === 'blocked' ? save.error : '升级后回读未取得有效 v3 存档',
    }
  }
  const legacy = readV3Legacy(worldId)
  if (legacy.status === 'blocked') {
    return {
      status: 'blocked',
      worldId,
      step: 'verify',
      reason: legacy.reason,
      error: legacy.error,
    }
  }

  // 升级成功即把当前世界指针写进 v3 索引：此后即使旧版标签页清除自己的登记，
  // 新版仍能从正常入口发现并进入这个世界。
  const selectResult = await setCurrentWorldV3(worldId)
  const warnings = [...committed.warnings]
  if (!selectResult.ok) {
    warnings.push(`v3 当前世界指针写入失败：${selectResult.error}`)
  }

  return {
    status: committed.status === 'already_v3' ? 'already_v3' : 'upgraded',
    worldId,
    revision: save.revision,
    warnings,
  }
}

/** 只读探测：该世界当前是否有进行中的 v3 存局（供 UI 展示） */
export function hasActiveV3Run(worldId: string): boolean {
  return readV3Save(worldId).status === 'ok'
}

/** 测试 / 诊断用：读取 v3 索引原始当前指针 */
export function readV3IndexSnapshot(): { worldIds: string[]; currentWorldId: string | null } | null {
  const index = readWorldIndexV3()
  if (index.status !== 'valid') return null
  return {
    worldIds: index.index.worlds.map((entry) => entry.worldId),
    currentWorldId: index.index.currentWorldId ?? null,
  }
}

/** 测试 / 诊断用：读取 v3 主档原始字节（缺失为 null） */
export function readV3PrimaryRaw(worldId: string): string | null {
  const read = readRaw(worldSaveKeysV3(worldId).primary)
  return read.ok ? read.value : null
}