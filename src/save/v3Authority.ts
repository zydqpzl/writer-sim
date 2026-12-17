/**
 * v3 持久化切换与回退保护（P3-B1-B4 第一批）
 *
 * 本模块只负责「v2 世界存档 → v3 独立键」的一次性切换，不接入正式 App：
 * 正式 App 仍只运行 v2，本模块仅供自测与后续正式接入使用。
 *
 * 关键设计
 * - 物理隔离：v3 使用 `worldSaveKeysV3` 的独立 key，与 v2 的
 *   `-save-v1` / `-save-v1.tmp` / `-legacy-v1` / `-legacy-v1.tmp` 零交集。
 *   旧版构建（自动保存 / 重开 / 结算 / 删档 / 世界切换 / 清除世界）只会操作 v2 key，
 *   因此不可能覆盖或删除 v3 数据。
 * - 冻结备份：首次持久化 v3 之前，把**实际来源 key 的原始字符串**原样冻结，
 *   并用 meta 记录来源 key / 来源类型 / 字节数 / 校验和。不做重新序列化，
 *   冻结后不再覆盖。
 * - 重试冻结：首次冻结在 temp/primary 阶段失败后 v2 又推进时，首次冻结字节仍不可覆盖，
 *   但把**当前（更新）的 v2 来源**写入 retryFreeze（可覆盖）作为新的迁移基线，
 *   权威记录同时登记 freezeChecksum（首次）与 migrationSourceChecksum（本次迁移来源）。
 *   这样 freeze_conflict 不再是死锁：既保留原始冻结字节，也不会静默迁移较早进度。
 * - 权威判定：authority 记录的写入成功是唯一的「v3 成为权威版本」标志。
 *   在它之前 v2 仍是权威；在它之后 `loadAuthoritativeSave` 只读 v3，
 *   即使 v3 损坏也**不会**静默回落到 v2。
 * - 单一权威来源：升级时把 v2 遗产原始字节复制到 v3 独占副本（`-legacy-v3`），
 *   并登记到 v3 世界索引（`freelancer-survival-worlds-v3`）。升级后：
 *   存档只认 v3 主档，遗产只认 v3 副本，世界发现只认 v3 索引；
 *   旧版标签页继续改自己的 v2 key 或清除世界，都不会让世界从新版入口消失。
 * - 跨标签页串行化：升级 / 回退 / 清理重试 / 共享索引写入共用**同一把同源
 *   v3 持久化排他锁**（Web Locks，`freelancer-survival-v3-persistence`）。
 *   锁在「读取权威与备份基线」之前获取，直到「提交 + 清理」结束才释放；
 *   锁被他人持有或环境不支持时明确拒绝 v3 写操作，绝不回退到
 *   localStorage 的 get→set→get 租约。页面关闭时浏览器自动释放锁，
 *   其他标签页可直接重试。
 * - 回退残留登记：撤销权威成功但 v3 清理失败时，把本次回退的残留校验和写入
 *   `-save-v3-rollback`。清理重试只删除与该登记字节一致的残留，
 *   不重写当前 v2 主档，也不会删除后来重新升级产生的数据；
 *   无登记时一律拒绝清理，避免误删。
 * - 显式回退：`restoreV2Backup` 用冻结原始字节（有重试基线时优先用它）恢复 v2 主档，
 *   撤销权威（提交点）成功后才清理 v3 主档/临时档；权威撤销失败返回 blocked，
 *   v3 数据保持可读。撤销成功但清理失败时，再用同一入口做「清理重试」。
 *
 * 本模块不修改任何 v2 行为，不创建/删除世界。
 */

import type { GameSave } from './saveTypes'
import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import {
  worldSaveKeys,
  worldSaveKeysV3,
  assertValidWorldId,
  WORLD_INDEX_V3_KEY,
  WORLD_INDEX_V3_TEMP_KEY,
} from './saveKeys'
import type { WorldSaveKeysV3 } from './saveKeys'
import { deserializeSave } from './saveSerializer'
import { validateGameSaveV3 } from './platformValidatorV3'
import { migrateV2ToV3 } from './platformMigrationV3'
import {
  deserializeWorldLegacy,
  loadWorldLegacy,
} from './worldLegacyStorage'
import { loadWorldSave } from './worldSaveStorage'
import { loadWorldRegistry } from './worldStorage'
import type { LegacyProfile } from '../data/legacy'

/**
 * 权威记录信封版本（与 GameSave 的 schemaVersion 无关）。
 *
 * v2 版本新增了持续保存所需的提交信息：提交版本（saveRevision）、
 * 本局 runId、上一版已提交存档校验和（prevSaveChecksum）与提交时间。
 * v1 记录（仅含升级时的存档校验和）仍然可读，按提交版本 0 处理。
 */
export const V3_AUTHORITY_SCHEMA_VERSION = 2 as const

/** 旧版权威记录信封版本（第一批写入的记录），只读兼容 */
export const V3_AUTHORITY_LEGACY_SCHEMA_VERSION = 1 as const

/** 冻结备份来源信息的信封版本 */
export const V2_FREEZE_META_SCHEMA_VERSION = 1 as const

/** 回退残留登记信封版本 */
export const V3_ROLLBACK_SCHEMA_VERSION = 1 as const

/** v3 世界索引信封版本 */
export const WORLD_INDEX_V3_SCHEMA_VERSION = 1 as const

/** 唯一标志 v3 成为权威版本的提交步骤名 */
export const V3_AUTHORITY_COMMIT_STEP = 'authority_write' as const

/* ============================================================
 * 存储原语
 * ============================================================ */

/** @internal 供 v3 保存提交模块复用，不参与对外语义 */
export function readRaw(
  key: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  try {
    return { ok: true, value: window.localStorage.getItem(key) }
  } catch (e) {
    return {
      ok: false,
      error: `读取失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

/** @internal 供 v3 保存提交模块复用 */
export function writeRaw(key: string, value: string): string | null {
  try {
    window.localStorage.setItem(key, value)
    return null
  } catch (e) {
    return `写入失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** @internal 供 v3 保存提交模块复用 */
export function removeKey(key: string): string | null {
  try {
    window.localStorage.removeItem(key)
    return null
  } catch (e) {
    return `删除失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** 稳定校验和：FNV-1a 32 位 + 字节长度（不依赖 crypto，跨环境一致） */
export function rawChecksum(raw: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fnv1a:${hash.toString(16)}:${raw.length}`
}

/* ============================================================
 * 记录类型与校验
 * ============================================================ */

export interface V3AuthorityRecord {
  schemaVersion: typeof V3_AUTHORITY_SCHEMA_VERSION
  worldId: string
  /** v3 主档 key */
  saveKey: string
  saveSchemaVersion: number
  saveBytes: number
  /**
   * v3 主档字节校验和（= 当前已提交存局的校验信息）。
   * null 表示该世界已升级为 v3 权威，但当前没有进行中的存局（结算 / 清档后）。
   */
  saveChecksum: string | null
  /** 提交版本：每次成功保存 / 清档都 +1，用于拒绝落后页面的过时快照 */
  saveRevision: number
  /** 当前已提交存局的 runId；没有存局时为 null */
  saveRunId: string | null
  /**
   * 重开时已从遗产消耗、但新局首份存档还没落地的携带卡。
   * 它是「消耗」与「新局接收卡牌效果」之间唯一可恢复的凭据：
   * 新局首份存档提交后清空（效果已进入存局）；没有待接收卡牌时为空数组。
   */
  pendingCarryCardIds?: string[] | null
  /** 上一版已提交存局的校验和与字节数（持续保存的可恢复基线） */
  prevSaveChecksum: string | null
  prevSaveBytes: number | null
  /** 最近一次提交（保存 / 清档 / 遗产写入）的时间 */
  committedAt: number
  /** 迁移时的 v2 遗产来源（审计信息，不再作为权威来源） */
  legacyKey: string
  legacySource: 'primary' | 'temp' | 'none'
  legacyChecksum: string | null
  /** 升级后唯一的权威遗产副本 key 与校验和 */
  legacyV3Key: string
  legacyV3Checksum: string | null
  /** 冻结备份 key 与校验信息（首次冻结，永久不可覆盖） */
  freezeKey: string
  freezeSourceKey: string
  freezeSource: 'primary' | 'temp'
  freezeBytes: number
  freezeChecksum: string
  /** 本次迁移实际使用的 v2 来源字节校验和（重试冻结时可能晚于首次冻结） */
  migrationSourceChecksum: string
  /** 重试冻结基线的校验和；没有重试冻结时为 null */
  retryFreezeChecksum: string | null
  migratedAt: number
  migrationId: string
}

export interface V2FreezeMeta {
  schemaVersion: typeof V2_FREEZE_META_SCHEMA_VERSION
  worldId: string
  sourceKey: string
  source: 'primary' | 'temp'
  sourceSchemaVersion: number
  sourceBytes: number
  sourceChecksum: string
  frozenAt: number
  origin: 'w1c-migration' | 'world-v2'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function parseEnvelope(
  raw: string,
  keyName: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; status: 'corrupted' | 'incompatible'; error: string; schemaVersion?: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      ok: false,
      status: 'corrupted',
      error: `${keyName} JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (!isPlainObject(parsed) || !('schemaVersion' in parsed)) {
    return { ok: false, status: 'corrupted', error: `${keyName} 缺少 schemaVersion` }
  }
  if (!Number.isSafeInteger(parsed.schemaVersion) || (parsed.schemaVersion as number) <= 0) {
    return { ok: false, status: 'corrupted', error: `${keyName} schemaVersion 非法` }
  }
  return { ok: true, value: parsed }
}

export type V3AuthorityReadResult =
  | { status: 'valid'; record: V3AuthorityRecord; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string; raw?: string }
  | { status: 'incompatible'; schemaVersion: number; error: string }
  | { status: 'read_error'; error: string }

/** 读取并校验权威记录；不修改存储 */
export function readV3Authority(worldId: string): V3AuthorityReadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  const read = readRaw(keys.authority)
  if (!read.ok) return { status: 'read_error', error: read.error }
  if (read.value === null) return { status: 'empty' }

  const parsed = parseEnvelope(read.value, 'v3 权威记录')
  if (!parsed.ok) {
    if (parsed.status === 'incompatible') {
      return { status: 'incompatible', schemaVersion: 0, error: parsed.error }
    }
    return { status: 'corrupted', error: parsed.error, raw: read.value }
  }
  const value = parsed.value
  const isLegacyV1 = value.schemaVersion === V3_AUTHORITY_LEGACY_SCHEMA_VERSION
  if (!isLegacyV1 && value.schemaVersion !== V3_AUTHORITY_SCHEMA_VERSION) {
    return {
      status: 'incompatible',
      schemaVersion: value.schemaVersion as number,
      error: `权威记录版本 ${value.schemaVersion} 不被当前版本支持`,
    }
  }

  const requiredStrings = [
    'worldId',
    'saveKey',
    'legacyKey',
    'legacyV3Key',
    'freezeKey',
    'freezeSourceKey',
    'freezeChecksum',
    'migrationSourceChecksum',
    'migrationId',
  ] as const
  for (const field of requiredStrings) {
    if (typeof value[field] !== 'string') {
      return { status: 'corrupted', error: `权威记录字段 ${field} 必须是字符串`, raw: read.value }
    }
  }
  // 旧记录必须登记存档校验和；v2 记录允许 null（已升级但当前没有进行中的存局）
  if (isLegacyV1 && typeof value.saveChecksum !== 'string') {
    return { status: 'corrupted', error: '权威记录字段 saveChecksum 必须是字符串', raw: read.value }
  }
  for (const field of ['saveSchemaVersion', 'saveBytes', 'freezeBytes', 'migratedAt'] as const) {
    if (!isFiniteNumber(value[field])) {
      return { status: 'corrupted', error: `权威记录字段 ${field} 必须是有效数字`, raw: read.value }
    }
  }
  // v2 记录允许「已升级但当前没有进行中的存局」：校验和与 runId 为 null
  if (!isLegacyV1) {
    if (value.saveChecksum !== null && typeof value.saveChecksum !== 'string') {
      return { status: 'corrupted', error: '权威记录字段 saveChecksum 非法', raw: read.value }
    }
    if (!isFiniteNumber(value.saveRevision) || (value.saveRevision as number) < 0) {
      return { status: 'corrupted', error: '权威记录字段 saveRevision 非法', raw: read.value }
    }
    if (value.saveRunId !== null && typeof value.saveRunId !== 'string') {
      return { status: 'corrupted', error: '权威记录字段 saveRunId 非法', raw: read.value }
    }
    if (value.prevSaveChecksum !== null && typeof value.prevSaveChecksum !== 'string') {
      return { status: 'corrupted', error: '权威记录字段 prevSaveChecksum 非法', raw: read.value }
    }
    if (value.prevSaveBytes !== null && !isFiniteNumber(value.prevSaveBytes)) {
      return { status: 'corrupted', error: '权威记录字段 prevSaveBytes 非法', raw: read.value }
    }
    // 可选字段：老记录没有该字段，视为没有待接收的携带卡
    if (value.pendingCarryCardIds != null) {
      const ids = value.pendingCarryCardIds
      if (
        !Array.isArray(ids) ||
        ids.some((id) => typeof id !== 'string')
      ) {
        return { status: 'corrupted', error: '权威记录字段 pendingCarryCardIds 非法', raw: read.value }
      }
    }
    if (!isFiniteNumber(value.committedAt)) {
      return { status: 'corrupted', error: '权威记录字段 committedAt 非法', raw: read.value }
    }
    if (
      value.saveChecksum === null &&
      (value.saveRunId !== null || value.saveBytes !== 0)
    ) {
      return {
        status: 'corrupted',
        error: '权威记录声明无存局，但仍登记了 runId 或字节数',
        raw: read.value,
      }
    }
  }
  if (value.worldId !== worldId) {
    return { status: 'corrupted', error: `权威记录的世界 ${String(value.worldId)} 与请求世界不符`, raw: read.value }
  }
  if (
    value.saveKey !== keys.primary ||
    value.freezeKey !== keys.freeze ||
    value.legacyKey !== worldSaveKeys(worldId).legacy ||
    value.legacyV3Key !== keys.legacy
  ) {
    return { status: 'corrupted', error: '权威记录的 key 指向与当前世界 key 不一致', raw: read.value }
  }
  if (value.freezeSource !== 'primary' && value.freezeSource !== 'temp') {
    return { status: 'corrupted', error: '权威记录 freezeSource 非法', raw: read.value }
  }
  if (
    value.legacySource !== 'primary' &&
    value.legacySource !== 'temp' &&
    value.legacySource !== 'none'
  ) {
    return { status: 'corrupted', error: '权威记录 legacySource 非法', raw: read.value }
  }
  for (const field of ['legacyChecksum', 'legacyV3Checksum', 'retryFreezeChecksum'] as const) {
    if (value[field] !== null && typeof value[field] !== 'string') {
      return { status: 'corrupted', error: `权威记录 ${field} 非法`, raw: read.value }
    }
  }
  if (value.saveSchemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    return {
      status: 'incompatible',
      schemaVersion: value.saveSchemaVersion as number,
      error: `权威记录声明的存档版本 ${String(value.saveSchemaVersion)} 不是 v3`,
    }
  }

  return {
    status: 'valid',
    record: isLegacyV1
      ? {
          ...(value as unknown as V3AuthorityRecord),
          schemaVersion: V3_AUTHORITY_SCHEMA_VERSION,
          // 旧记录只有升级时的存档校验和：提交版本视为 0，没有上一版基线
          saveRevision: 0,
          saveRunId: null,
          prevSaveChecksum: null,
          prevSaveBytes: null,
          pendingCarryCardIds: null,
          committedAt: value.migratedAt as number,
        }
      : (value as unknown as V3AuthorityRecord),
    raw: read.value,
  }
}

export type V2FreezeReadResult =
  | { status: 'valid'; meta: V2FreezeMeta; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string }

function readFreezePair(
  worldId: string,
  freezeKey: string,
  metaKey: string,
  label: string,
): V2FreezeReadResult {
  const freezeRaw = readRaw(freezeKey)
  if (!freezeRaw.ok) return { status: 'corrupted', error: freezeRaw.error }
  if (freezeRaw.value === null) return { status: 'empty' }

  const metaRaw = readRaw(metaKey)
  if (!metaRaw.ok) return { status: 'corrupted', error: metaRaw.error }
  if (metaRaw.value === null) {
    return { status: 'corrupted', error: `${label}存在但缺少来源信息（meta）` }
  }
  const parsed = parseEnvelope(metaRaw.value, `${label}来源信息`)
  if (!parsed.ok) return { status: 'corrupted', error: parsed.error }
  const value = parsed.value
  if (value.schemaVersion !== V2_FREEZE_META_SCHEMA_VERSION) {
    return { status: 'corrupted', error: `${label}来源信息版本 ${String(value.schemaVersion)} 不支持` }
  }
  if (value.worldId !== worldId) {
    return { status: 'corrupted', error: `${label}来源信息的世界与请求世界不符` }
  }
  if (value.source !== 'primary' && value.source !== 'temp') {
    return { status: 'corrupted', error: `${label}来源类型非法` }
  }
  if (value.origin !== 'w1c-migration' && value.origin !== 'world-v2') {
    return { status: 'corrupted', error: `${label}来源分类非法` }
  }
  if (value.sourceChecksum !== rawChecksum(freezeRaw.value)) {
    return { status: 'corrupted', error: `${label}字节与来源信息记录不一致` }
  }
  return { status: 'valid', meta: value as unknown as V2FreezeMeta, raw: freezeRaw.value }
}

/** 读取并校验冻结备份（原始字节 + meta）；不修改存储 */
export function readV2Freeze(worldId: string): V2FreezeReadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  return readFreezePair(worldId, keys.freeze, keys.freezeMeta, '冻结备份')
}

/** 读取并校验重试冻结基线；没有重试过时返回 empty */
export function readV2FreezeRetry(worldId: string): V2FreezeReadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  return readFreezePair(worldId, keys.retryFreeze, keys.retryFreezeMeta, '重试冻结备份')
}

/* ============================================================
 * 同源 v3 持久化排他锁（Web Locks）
 * ============================================================ */

/**
 * 唯一的 v3 持久化排他锁名。
 *
 * 升级、回退、回退残留清理、共享世界登记写入全部使用这一把同源锁：
 * - 从读取权威记录与备份基线之前开始持有，直到所有提交与清理结束才释放；
 * - 锁不可用（被其他标签页持有 / 当前环境没有 Web Locks）时，
 *   调用方**明确拒绝** v3 写操作，不回退到 localStorage 的 get→set→get 租约；
 * - 未来正式 v3 保存也必须经由 `withV3PersistenceLock` 这一入口。
 */
export const V3_PERSISTENCE_LOCK_NAME = 'freelancer-survival-v3-persistence'

/** Web Locks 的最小适配层（测试可注入等价实现） */
export interface V3LockGateway {
  request<T>(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T>
}

function resolveDefaultLockGateway(): V3LockGateway | null {
  if (typeof navigator === 'undefined') return null
  const locks = (navigator as Navigator & { locks?: LockManager }).locks
  if (locks === undefined || typeof locks.request !== 'function') return null
  return {
    request: <T>(
      name: string,
      options: { ifAvailable: boolean },
      callback: (lock: unknown) => T | Promise<T>,
    ) =>
      locks.request(name, options, (lock) => Promise.resolve(callback(lock))) as Promise<T>,
  }
}

let lockGateway: V3LockGateway | null = resolveDefaultLockGateway()

/** 测试用：注入等价的锁实现；传 null 可模拟不支持 Web Locks 的环境 */
export function setV3LockGatewayForTest(gateway: V3LockGateway | null): void {
  lockGateway = gateway
}

export type V3LockedRunResult<T> =
  | { ok: true; value: T }
  | {
      ok: false
      reason: 'lock_held' | 'locks_unavailable'
      error: string
    }

/**
 * 在唯一的同源 v3 持久化排他锁内执行任务。
 *
 * 使用 `ifAvailable: true`：锁被占用时立即返回 `lock_held`，
 * 不做任何 v3 写入，也不等待到超时。任务抛错时会释放锁（Web Locks 保证）。
 */
export async function withV3PersistenceLock<T>(
  task: () => T | Promise<T>,
): Promise<V3LockedRunResult<T>> {
  const gateway = lockGateway
  if (gateway === null) {
    return {
      ok: false,
      reason: 'locks_unavailable',
      error: '当前环境不支持 Web Locks，已拒绝 v3 写操作（不回退到 localStorage 租约）',
    }
  }

  const outcome = await gateway.request<{ granted: boolean; value?: T }>(
    V3_PERSISTENCE_LOCK_NAME,
    { ifAvailable: true },
    async (lock) => {
      if (lock === null) return { granted: false }
      const value = await task()
      return { granted: true, value }
    },
  )

  if (!outcome.granted) {
    return {
      ok: false,
      reason: 'lock_held',
      error: '另一个标签页正在执行 v3 持久化操作，本次 v3 写操作被拒绝',
    }
  }
  return { ok: true, value: outcome.value as T }
}

/* ============================================================
 * 回退残留登记：清理重试只处理该次回退留下的残留
 * ============================================================ */

interface V3RollbackResidue {
  schemaVersion: typeof V3_ROLLBACK_SCHEMA_VERSION
  worldId: string
  /** 回退撤销权威时 v3 主档 / 临时档的字节校验和（不存在为 null） */
  v3PrimaryChecksum: string | null
  v3TempChecksum: string | null
  /** 回退写回 v2 主档的字节校验和（仅审计，清理重试不会重写 v2） */
  restoredV2Checksum: string | null
  rolledBackAt: number
}

type RollbackResidueReadResult =
  | { status: 'valid'; record: V3RollbackResidue; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string }

function readRollbackResidue(worldId: string): RollbackResidueReadResult {
  const keys = worldSaveKeysV3(worldId)
  const raw = readRaw(keys.rollback)
  if (!raw.ok) return { status: 'corrupted', error: raw.error }
  if (raw.value === null) return { status: 'empty' }
  const parsed = parseEnvelope(raw.value, '回退残留登记')
  if (!parsed.ok) return { status: 'corrupted', error: parsed.error }
  const value = parsed.value
  if (value.schemaVersion !== V3_ROLLBACK_SCHEMA_VERSION) {
    return { status: 'corrupted', error: `回退残留登记版本 ${String(value.schemaVersion)} 不支持` }
  }
  if (value.worldId !== worldId) {
    return { status: 'corrupted', error: '回退残留登记的世界与请求世界不符' }
  }
  for (const field of ['v3PrimaryChecksum', 'v3TempChecksum', 'restoredV2Checksum'] as const) {
    if (value[field] !== null && typeof value[field] !== 'string') {
      return { status: 'corrupted', error: `回退残留登记 ${field} 非法` }
    }
  }
  if (!isFiniteNumber(value.rolledBackAt)) {
    return { status: 'corrupted', error: '回退残留登记 rolledBackAt 非法' }
  }
  return { status: 'valid', record: value as unknown as V3RollbackResidue, raw: raw.value }
}

/* ============================================================
 * v3 世界索引（升级后世界发现的唯一权威来源）
 * ============================================================ */

export interface WorldIndexV3Entry {
  worldId: string
  name: string
  createdAt: number
  /** 升级为 v3 权威的时间 */
  upgradedAt: number
}

export interface WorldIndexV3 {
  schemaVersion: typeof WORLD_INDEX_V3_SCHEMA_VERSION
  worlds: WorldIndexV3Entry[]
  /**
   * v3 世界的当前选择。
   *
   * 旧版索引只维护 v1 世界的 currentWorldId，旧版标签页清除世界或改写索引时
   * 会丢掉 v3 世界；因此已升级 / 新建 v3 世界的选择记录在 v3 索引内，
   * 启动解析优先使用它（可选字段，兼容第一批写入的索引）。
   */
  currentWorldId?: string | null
}

export type WorldIndexV3ReadResult =
  | { status: 'valid'; index: WorldIndexV3; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string }

/** 读取 v3 世界索引；不修改存储 */
export function readWorldIndexV3(): WorldIndexV3ReadResult {
  const read = readRaw(WORLD_INDEX_V3_KEY)
  if (!read.ok) return { status: 'corrupted', error: read.error }
  if (read.value === null) return { status: 'empty' }

  const parsed = parseEnvelope(read.value, 'v3 世界索引')
  if (!parsed.ok) return { status: 'corrupted', error: parsed.error }
  const value = parsed.value
  if (value.schemaVersion !== WORLD_INDEX_V3_SCHEMA_VERSION) {
    return { status: 'corrupted', error: `v3 世界索引版本 ${String(value.schemaVersion)} 不被支持` }
  }
  if (!Array.isArray(value.worlds)) {
    return { status: 'corrupted', error: 'v3 世界索引 worlds 必须是数组' }
  }
  if (value.currentWorldId !== undefined && value.currentWorldId !== null) {
    if (typeof value.currentWorldId !== 'string') {
      return { status: 'corrupted', error: 'v3 世界索引 currentWorldId 必须是字符串或 null' }
    }
    try {
      assertValidWorldId(value.currentWorldId)
    } catch (e) {
      return {
        status: 'corrupted',
        error: `v3 世界索引 currentWorldId: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
  }
  const seen = new Set<string>()
  for (let i = 0; i < value.worlds.length; i++) {
    const entry = value.worlds[i]
    if (!isPlainObject(entry) || typeof entry.worldId !== 'string') {
      return { status: 'corrupted', error: `v3 世界索引 worlds[${i}] 结构非法` }
    }
    try {
      assertValidWorldId(entry.worldId)
    } catch (e) {
      return {
        status: 'corrupted',
        error: `v3 世界索引 worlds[${i}]: ${e instanceof Error ? e.message : String(e)}`,
      }
    }
    if (seen.has(entry.worldId)) {
      return { status: 'corrupted', error: `v3 世界索引 worldId 重复: ${entry.worldId}` }
    }
    seen.add(entry.worldId)
    if (
      typeof entry.name !== 'string' ||
      !isFiniteNumber(entry.createdAt) ||
      !isFiniteNumber(entry.upgradedAt)
    ) {
      return { status: 'corrupted', error: `v3 世界索引 worlds[${i}] 字段类型非法` }
    }
  }
  return { status: 'valid', index: value as unknown as WorldIndexV3, raw: read.value }
}

/**
 * 把世界登记到 v3 索引（幂等）。
 *
 * 索引是跨世界共享的登记，整个「读索引 → 改 → 写回」都在唯一的
 * v3 持久化排他锁内执行，因此两个不同世界并发升级时不会互相覆盖登记。
 * 锁不可用时明确拒绝，不写索引。
 *
 * 说明：提交流程已持有该锁，内部直接调用 `registerWorldInIndexV3Locked`，
 * 避免对同一把 Web Lock 重入。
 */
export async function registerWorldInIndexV3(
  worldId: string,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: string; error: string }> {
  assertValidWorldId(worldId)
  const locked = await withV3PersistenceLock(() =>
    registerWorldInIndexV3Locked(worldId, now),
  )
  if (!locked.ok) {
    return { ok: false, reason: locked.reason, error: locked.error }
  }
  if (locked.value !== null) {
    return { ok: false, reason: 'index_write_failed', error: locked.value }
  }
  return { ok: true }
}

function registerWorldInIndexV3Locked(worldId: string, now: number): string | null {
  const existing = readWorldIndexV3()
  if (existing.status === 'corrupted') {
    return `v3 世界索引损坏，拒绝写入: ${existing.error}`
  }
  const index: WorldIndexV3 =
    existing.status === 'valid'
      ? existing.index
      : { schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION, worlds: [] }
  if (index.worlds.some((entry) => entry.worldId === worldId)) return null

  let name = worldId
  let createdAt = now
  const v1 = loadWorldRegistry()
  if (v1.status === 'valid') {
    const meta = v1.data.worlds.find((item) => item.worldId === worldId)
    if (meta) {
      name = meta.name
      createdAt = meta.createdAt
    }
  }

  const next: WorldIndexV3 = {
    schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION,
    worlds: [...index.worlds, { worldId, name, createdAt, upgradedAt: now }],
    ...(index.currentWorldId === undefined ? {} : { currentWorldId: index.currentWorldId }),
  }
  const write = writeRawTwoStep(
    WORLD_INDEX_V3_KEY,
    WORLD_INDEX_V3_TEMP_KEY,
    JSON.stringify(next),
  )
  if (!write.ok) return `v3 世界索引写入失败（${write.stage}）: ${write.error}`
  const readBack = readWorldIndexV3()
  if (readBack.status !== 'valid') {
    return 'v3 世界索引回读校验失败'
  }
  return null
}

/**
 * 写入 v3 索引的「当前世界」指针（须已持有 v3 持久化排他锁）。
 *
 * 返回 null 表示成功，否则返回错误文本。
 * 目标世界必须已登记在 v3 索引内，避免把选择指向未登记世界。
 */
export function setCurrentWorldInIndexV3Locked(
  worldId: string | null,
): string | null {
  const existing = readWorldIndexV3()
  if (existing.status === 'corrupted') {
    return `v3 世界索引损坏，拒绝写入: ${existing.error}`
  }
  const index: WorldIndexV3 =
    existing.status === 'valid'
      ? existing.index
      : { schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION, worlds: [] }
  if (worldId !== null && !index.worlds.some((entry) => entry.worldId === worldId)) {
    return `世界 ${worldId} 未登记在 v3 索引中，拒绝切换`
  }
  const next: WorldIndexV3 = {
    schemaVersion: WORLD_INDEX_V3_SCHEMA_VERSION,
    worlds: index.worlds,
    currentWorldId: worldId,
  }
  const write = writeRawTwoStep(
    WORLD_INDEX_V3_KEY,
    WORLD_INDEX_V3_TEMP_KEY,
    JSON.stringify(next),
  )
  if (!write.ok) return `v3 世界索引写入失败（${write.stage}）: ${write.error}`
  const readBack = readWorldIndexV3()
  if (readBack.status !== 'valid') return 'v3 世界索引回读校验失败'
  if ((readBack.index.currentWorldId ?? null) !== worldId) {
    return 'v3 世界索引 currentWorldId 回读不一致'
  }
  return null
}

/** 在当前选择锁内写入 v3 当前世界指针（供正式世界切换使用） */
export async function setCurrentWorldV3(
  worldId: string | null,
): Promise<{ ok: true } | { ok: false; reason: string; error: string }> {
  if (worldId !== null) assertValidWorldId(worldId)
  const locked = await withV3PersistenceLock(() =>
    setCurrentWorldInIndexV3Locked(worldId),
  )
  if (!locked.ok) {
    return { ok: false, reason: locked.reason, error: locked.error }
  }
  if (locked.value !== null) {
    return { ok: false, reason: 'index_write_failed', error: locked.value }
  }
  return { ok: true }
}

/* ============================================================
 * 世界发现与进入（正常世界入口，不按已知 worldId 直读主档）
 * ============================================================ */

export interface AuthoritativeWorldEntry {
  worldId: string
  name: string
  /** v3 = 已升级；v2 = 仍由旧版存档提供；blocked = 数据异常 */
  source: 'v3' | 'v2' | 'blocked'
  reason?: string
}

export type ListAuthoritativeWorldsResult = {
  status: 'ok'
  items: AuthoritativeWorldEntry[]
  warnings: string[]
}

/**
 * 列出所有可发现的世界（升级后以 v3 索引为准，旧版索引只补未升级的世界）。
 *
 * 旧版标签页清除世界只会删掉旧版索引条目，v3 索引条目仍在，
 * 因此已升级的世界不会从新版入口消失。
 */
export function listAuthoritativeWorlds(): ListAuthoritativeWorldsResult {
  const warnings: string[] = []
  const items: AuthoritativeWorldEntry[] = []
  const seen = new Set<string>()

  const index = readWorldIndexV3()
  if (index.status === 'corrupted') {
    warnings.push(`v3 世界索引损坏，已跳过：${index.error}`)
  } else if (index.status === 'valid') {
    for (const entry of index.index.worlds) {
      if (seen.has(entry.worldId)) continue
      seen.add(entry.worldId)
      const authority = readV3Authority(entry.worldId)
      if (authority.status === 'valid') {
        items.push({ worldId: entry.worldId, name: entry.name, source: 'v3' })
      } else if (authority.status === 'empty') {
        // 权威已撤销（显式回退）→ 回到 v2 权威
        items.push({ worldId: entry.worldId, name: entry.name, source: 'v2' })
      } else {
        items.push({
          worldId: entry.worldId,
          name: entry.name,
          source: 'blocked',
          reason: `authority_${authority.status}`,
        })
      }
    }
  }

  const v1 = loadWorldRegistry()
  if (v1.status === 'valid') {
    for (const meta of v1.data.worlds) {
      if (meta.deletedAt !== null || seen.has(meta.worldId)) continue
      seen.add(meta.worldId)
      items.push({ worldId: meta.worldId, name: meta.name, source: 'v2' })
    }
  } else if (v1.status !== 'empty') {
    warnings.push(`旧版世界索引不可用：${v1.error}`)
  }

  return { status: 'ok', items, warnings }
}

export type AuthoritativeWorldLoadResult =
  | {
      status: 'v3'
      worldId: string
      save: GameSaveV3
      raw: string
      legacy: LegacyProfile | null
      authority: V3AuthorityRecord
    }
  | { status: 'v2'; worldId: string; save: GameSave; legacy: LegacyProfile | null }
  | { status: 'blocked'; worldId: string; reason: string; error: string }

/**
 * 从正常世界入口读取一个世界（存档 + 遗产）。
 *
 * - 有权威记录 → 存档只读 v3 主档，遗产只读 v3 独占副本；
 * - 无权威记录 → 走 v2（旧版存档 / 旧版遗产）；
 * - 任何异常 → blocked，不静默回落。
 */
export function loadAuthoritativeWorld(worldId: string): AuthoritativeWorldLoadResult {
  assertValidWorldId(worldId)
  const authority = readV3Authority(worldId)

  if (authority.status === 'empty') {
    const v2 = loadWorldSave(worldId)
    if (v2.status !== 'valid') {
      return {
        status: 'blocked',
        worldId,
        reason: `v2_${v2.status}`,
        error:
          v2.status === 'empty'
            ? '该世界没有可读取的 v2 存档'
            : v2.error,
      }
    }
    const legacy = loadWorldLegacy(worldId)
    return {
      status: 'v2',
      worldId,
      save: v2.data,
      legacy: legacy.status === 'valid' ? legacy.profile : null,
    }
  }
  if (authority.status !== 'valid') {
    return {
      status: 'blocked',
      worldId,
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }

  const loaded = loadAuthoritativeSave(worldId)
  if (loaded.status !== 'v3') {
    return {
      status: 'blocked',
      worldId,
      reason: loaded.status === 'no_authority' ? 'no_authority' : loaded.reason,
      error:
        loaded.status === 'no_authority'
          ? '权威记录在此次读取期间被撤销'
          : loaded.error,
    }
  }

  const keys = worldSaveKeysV3(worldId)
  const legacyRaw = readRaw(keys.legacy)
  if (!legacyRaw.ok) {
    return { status: 'blocked', worldId, reason: 'legacy_read_error', error: legacyRaw.error }
  }
  if (authority.record.legacyV3Checksum === null) {
    if (legacyRaw.value !== null) {
      return {
        status: 'blocked',
        worldId,
        reason: 'legacy_unregistered',
        error: '权威记录未登记遗产，但存在 v3 遗产副本；拒绝把未登记内容当作权威',
      }
    }
    return {
      status: 'v3',
      worldId,
      save: loaded.save,
      raw: loaded.raw,
      legacy: null,
      authority: authority.record,
    }
  }
  if (legacyRaw.value === null) {
    return {
      status: 'blocked',
      worldId,
      reason: 'legacy_missing',
      error: '权威记录已登记遗产，但 v3 遗产副本缺失；禁止回落到旧版遗产',
    }
  }
  if (rawChecksum(legacyRaw.value) !== authority.record.legacyV3Checksum) {
    return {
      status: 'blocked',
      worldId,
      reason: 'legacy_checksum_mismatch',
      error: 'v3 遗产副本字节与权威记录不一致；禁止回落到旧版遗产',
    }
  }
  const legacy = deserializeWorldLegacy(legacyRaw.value)
  if (legacy.status !== 'valid') {
    return {
      status: 'blocked',
      worldId,
      reason: 'legacy_corrupted',
      error: `v3 遗产副本不可用: ${legacy.status}`,
    }
  }
  return {
    status: 'v3',
    worldId,
    save: loaded.save,
    raw: loaded.raw,
    legacy: legacy.profile,
    authority: authority.record,
  }
}

/* ============================================================
 * 权威读取（只读 v3，禁止回落 v2）
 * ============================================================ */

export type AuthoritativeSaveLoadResult =
  | { status: 'v3'; save: GameSaveV3; raw: string; authority: V3AuthorityRecord }
  | { status: 'no_authority' }
  | {
      status: 'blocked'
      reason:
        | 'authority_read_error'
        | 'authority_corrupted'
        | 'authority_incompatible'
        | 'v3_read_error'
        | 'v3_missing'
        | 'v3_corrupted'
        | 'v3_incompatible'
        | 'v3_checksum_mismatch'
      error: string
    }

/**
 * 读取当前权威存档。
 *
 * - 无权威记录 → no_authority（调用方可以继续走 v2 恢复）；
 * - 有权威记录 → 只接受 v3；任何异常都返回 blocked，
 *   **不会**读取或回落到 v2（禁止静默回退）。
 */
export function loadAuthoritativeSave(
  worldId: string,
  careerProjects?: readonly unknown[],
): AuthoritativeSaveLoadResult {
  const authorityRead = readV3Authority(worldId)
  if (authorityRead.status === 'empty') return { status: 'no_authority' }
  if (authorityRead.status === 'read_error') {
    return { status: 'blocked', reason: 'authority_read_error', error: authorityRead.error }
  }
  if (authorityRead.status === 'incompatible') {
    return { status: 'blocked', reason: 'authority_incompatible', error: authorityRead.error }
  }
  if (authorityRead.status === 'corrupted') {
    return { status: 'blocked', reason: 'authority_corrupted', error: authorityRead.error }
  }

  const keys = worldSaveKeysV3(worldId)
  // 已升级但当前没有进行中的存局（结算 / 清档后）：不属于「异常」，但也无存档可恢复
  if (authorityRead.record.saveChecksum === null) {
    return {
      status: 'blocked',
      reason: 'v3_missing',
      error: '权威记录存在但当前没有进行中的存局（已结算或已清档）',
    }
  }
  const read = readRaw(keys.primary)
  if (!read.ok) {
    return { status: 'blocked', reason: 'v3_read_error', error: read.error }
  }
  if (read.value === null) {
    return {
      status: 'blocked',
      reason: 'v3_missing',
      error: '权威记录存在但 v3 主档缺失；已禁止回落到 v2，请显式恢复备份',
    }
  }
  const checksum = rawChecksum(read.value)
  if (checksum !== authorityRead.record.saveChecksum) {
    return {
      status: 'blocked',
      reason: 'v3_checksum_mismatch',
      error: 'v3 主档字节与权威记录不一致；已禁止回落到 v2',
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(read.value)
  } catch (e) {
    return {
      status: 'blocked',
      reason: 'v3_corrupted',
      error: `v3 主档 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (isPlainObject(parsed) && typeof parsed.schemaVersion === 'number' && parsed.schemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    return {
      status: 'blocked',
      reason: 'v3_incompatible',
      error: `v3 主档版本 ${parsed.schemaVersion} 不被当前版本支持`,
    }
  }
  const validation = validateGameSaveV3(parsed)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return {
      status: 'blocked',
      reason: 'v3_corrupted',
      error: `v3 主档校验失败 (${validation.errors.length} 个错误): ${msg}`,
    }
  }
  // careerProjects 只影响玩家榜单条目提示，不参与判定
  void careerProjects

  return {
    status: 'v3',
    save: parsed as GameSaveV3,
    raw: read.value,
    authority: authorityRead.record,
  }
}

/* ============================================================
 * 切换提交
 * ============================================================ */

export type V3CommitStep =
  | 'authority_check'
  | 'source_probe'
  | 'migration'
  | 'validation'
  | 'freeze'
  | 'temp_write'
  | 'lock'
  | 'primary_write'
  | 'legacy_copy'
  | 'index_register'
  | 'authority_write'
  | 'cleanup'

export type V3CommitResult =
  | {
      status: 'success'
      step: 'cleanup' | 'authority_write'
      authority: V3AuthorityRecord
      warnings: string[]
    }
  | {
      status: 'already_v3'
      step: 'authority_check'
      authority: V3AuthorityRecord
      warnings: string[]
    }
  | {
      status: 'blocked' | 'error'
      step: V3CommitStep
      reason: string
      error: string
      warnings: string[]
    }

export interface V3CommitOptions {
  /** 来源分类，仅写入冻结 meta 供审计 */
  origin?: 'w1c-migration' | 'world-v2'
  /** 固定时间戳（测试用） */
  now?: number
  /** 固定迁移 ID（测试用） */
  migrationId?: string
  /**
   * 可选 v3 校验函数；默认正式 `validateGameSaveV3`。
   *
   * 仅供隔离测试注入「校验失败」，用于验证失败发生在任何写入之前；
   * 正式接入不会设置该字段，也不会因此放宽校验。
   */
  validateV3?: (value: unknown) => { valid: boolean; errors: Array<{ path: string; message: string }> }
}

function makeMigrationId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `v3m-${now.toString(36)}-${rand}`
}

/** 读取 v2 来源：主档优先，主档损坏/为空时才看临时档（全部只读） */
function probeV2Source(worldId: string):
  | {
      ok: true
      source: 'primary' | 'temp'
      sourceKey: string
      raw: string
      save: GameSave
      schemaVersion: number
    }
  | { ok: false; reason: 'no_source' | 'source_unreadable' | 'source_incompatible'; error: string } {
  const v2Keys = worldSaveKeys(worldId)
  const primary = readRaw(v2Keys.primary)
  if (!primary.ok) {
    return { ok: false, reason: 'source_unreadable', error: primary.error }
  }
  if (primary.value !== null) {
    const des = deserializeSave(primary.value)
    if (des.status === 'valid') {
      return {
        ok: true,
        source: 'primary',
        sourceKey: v2Keys.primary,
        raw: primary.value,
        save: des.data,
        schemaVersion: des.data.schemaVersion,
      }
    }
    if (des.status === 'incompatible') {
      return {
        ok: false,
        reason: 'source_incompatible',
        error: `v2 来源版本 ${String((des as { schemaVersion?: number }).schemaVersion)} 不被当前版本支持`,
      }
    }
    // corrupted：继续看临时档
  }

  const temp = readRaw(v2Keys.temp)
  if (!temp.ok) {
    return { ok: false, reason: 'source_unreadable', error: temp.error }
  }
  if (temp.value === null) {
    return {
      ok: false,
      reason: 'no_source',
      error: '没有可切换的 v2 世界存档（主档与临时档均不可用）',
    }
  }
  const tempDes = deserializeSave(temp.value)
  if (tempDes.status === 'valid') {
    return {
      ok: true,
      source: 'temp',
      sourceKey: v2Keys.temp,
      raw: temp.value,
      save: tempDes.data,
      schemaVersion: tempDes.data.schemaVersion,
    }
  }
  if (tempDes.status === 'incompatible') {
    return {
      ok: false,
      reason: 'source_incompatible',
      error: `v2 临时来源版本 ${String((tempDes as { schemaVersion?: number }).schemaVersion)} 不被当前版本支持`,
    }
  }
  return {
    ok: false,
    reason: 'no_source',
    error: 'v2 世界存档主档与临时档均损坏，无法切换',
  }
}

/** 两步写入原始字符串（写临时 → 回读比对 → 写主 → 删临时）
 *  @internal 供 v3 保存提交模块复用 */
export function writeRawTwoStep(
  primaryKey: string,
  tempKey: string,
  value: string,
): { ok: true } | { ok: false; stage: 'temp_write' | 'temp_readback' | 'primary_write' | 'primary_readback'; error: string } {
  const tempErr = writeRaw(tempKey, value)
  if (tempErr) return { ok: false, stage: 'temp_write', error: tempErr }
  const tempRead = readRaw(tempKey)
  if (!tempRead.ok || tempRead.value !== value) {
    removeKey(tempKey)
    return {
      ok: false,
      stage: 'temp_readback',
      error: tempRead.ok ? '临时 key 回读不一致' : tempRead.error,
    }
  }
  const primaryErr = writeRaw(primaryKey, value)
  if (primaryErr) {
    return { ok: false, stage: 'primary_write', error: primaryErr }
  }
  const primaryRead = readRaw(primaryKey)
  if (!primaryRead.ok || primaryRead.value !== value) {
    return {
      ok: false,
      stage: 'primary_readback',
      error: primaryRead.ok ? '主 key 回读不一致' : primaryRead.error,
    }
  }
  removeKey(tempKey)
  return { ok: true }
}

/** 构造冻结来源信息（首次冻结与重试基线共用同一信封） */
function buildFreezeMeta(
  worldId: string,
  sourceKey: string,
  source: 'primary' | 'temp',
  sourceSchemaVersion: number,
  raw: string,
  now: number,
  origin: 'w1c-migration' | 'world-v2',
): V2FreezeMeta {
  return {
    schemaVersion: V2_FREEZE_META_SCHEMA_VERSION,
    worldId,
    sourceKey,
    source,
    sourceSchemaVersion,
    sourceBytes: raw.length,
    sourceChecksum: rawChecksum(raw),
    frozenAt: now,
    origin,
  }
}

/** 探测旧版遗产来源并复制到 v3 独占副本；返回登记信息 */
function copyLegacyToV3(
  worldId: string,
  keys: WorldSaveKeysV3,
): { ok: true; source: 'primary' | 'temp' | 'none'; checksum: string | null } | { ok: false; error: string } {
  const v2Keys = worldSaveKeys(worldId)
  let raw: string | null = null
  let source: 'primary' | 'temp' | 'none' = 'none'

  const primary = readRaw(v2Keys.legacy)
  if (!primary.ok) return { ok: false, error: primary.error }
  if (primary.value !== null && deserializeWorldLegacy(primary.value).status === 'valid') {
    raw = primary.value
    source = 'primary'
  } else {
    const temp = readRaw(v2Keys.legacyTemp)
    if (!temp.ok) return { ok: false, error: temp.error }
    if (temp.value !== null && deserializeWorldLegacy(temp.value).status === 'valid') {
      raw = temp.value
      source = 'temp'
    }
  }

  if (raw === null) return { ok: true, source: 'none', checksum: null }

  const write = writeRawTwoStep(keys.legacy, keys.legacyTemp, raw)
  if (!write.ok) {
    return { ok: false, error: `v3 遗产副本写入失败（${write.stage}）: ${write.error}` }
  }
  const readBack = readRaw(keys.legacy)
  if (!readBack.ok || readBack.value !== raw) {
    return { ok: false, error: 'v3 遗产副本回读不一致' }
  }
  if (deserializeWorldLegacy(raw).status !== 'valid') {
    return { ok: false, error: 'v3 遗产副本校验失败' }
  }
  return { ok: true, source, checksum: rawChecksum(raw) }
}

/**
 * 首次把指定世界的 v2 存档切换为 v3 权威版本。
 *
 * 步骤与失败语义：
 *  1. authority_check：已有权威记录 → already_v3，绝不重写冻结备份；
 *  2. source_probe：只读探测 v2 主/临时档；
 *  3. migration + validation：内存 v2→v3 并完整校验，失败不写任何 key；
 *  4. freeze：冻结来源原始字节与来源信息；首次冻结永不覆盖。
 *     若首次冻结与当前来源不一致（上次失败后 v2 又推进），
 *     把当前来源写入 retryFreeze 作为迁移基线，而不是返回无解的 freeze_conflict；
 *  5. temp_write：v3 临时档写入 + 回读 + 校验；
 *  6. primary_write：v3 主档写入 + 回读；失败时权威仍属 v2；
 *  7. legacy_copy：旧版遗产原始字节复制到 v3 独占副本（升级后唯一权威遗产来源）；
 *  8. index_register：在全局索引锁内登记到 v3 世界索引（幂等）；
 *  9. authority_write：复查权威记录后写入权威记录
 *     = **v3 成为权威版本的唯一标志**；
 * 10. cleanup：删除 v3 临时档与旧回退残留登记（失败只产生警告，不回滚权威）。
 *
 * 并发语义：
 * - 整个过程在唯一的**同源 v3 持久化排他锁**（Web Locks）内执行：
 *   锁在读取权威记录与备份基线之前获取，直到提交与清理全部结束才释放；
 * - 锁不可用时明确返回 blocked/lock_held（或 locks_unavailable），
 *   不产生任何写入，也不回退到 localStorage 租约。
 */
export async function commitV3(
  worldId: string,
  options: V3CommitOptions = {},
): Promise<V3CommitResult> {
  assertValidWorldId(worldId)
  const now = options.now ?? Date.now()
  const locked = await withV3PersistenceLock(() => commitV3Locked(worldId, options, now))
  if (!locked.ok) {
    return {
      status: 'blocked',
      step: 'lock',
      reason: locked.reason,
      error: locked.error,
      warnings: [],
    }
  }
  return locked.value
}

function commitV3Locked(
  worldId: string,
  options: V3CommitOptions,
  now: number,
): V3CommitResult {
  const keys: WorldSaveKeysV3 = worldSaveKeysV3(worldId)
  const warnings: string[] = []
  const origin = options.origin ?? 'world-v2'

  const failWith = (
    status: 'blocked' | 'error',
    step: V3CommitStep,
    reason: string,
    error: string,
    removeTemp = false,
  ): V3CommitResult => {
    if (removeTemp) {
      const tempErr = removeKey(keys.temp)
      if (tempErr) warnings.push(`v3 临时档清理失败：${tempErr}`)
    }
    return { status, step, reason, error, warnings }
  }

  // 1. 已有权威 → 幂等返回
  const existing = readV3Authority(worldId)
  if (existing.status === 'valid') {
    return { status: 'already_v3', step: 'authority_check', authority: existing.record, warnings }
  }
  if (existing.status !== 'empty') {
    return failWith('blocked', 'authority_check', `authority_${existing.status}`, existing.error)
  }

  // 2. 只读探测 v2 来源
  const source = probeV2Source(worldId)
  if (!source.ok) {
    return failWith('blocked', 'source_probe', source.reason, source.error)
  }

  // 3. 内存迁移 + 完整校验（失败不写任何 key）
  const migrated = migrateV2ToV3(source.save)
  if (!migrated.ok) {
    const msg = migrated.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return failWith(
      'blocked',
      'migration',
      'migration_failed',
      `v2→v3 迁移失败 (${migrated.errors.length} 个错误): ${msg}`,
    )
  }
  const validation = (options.validateV3 ?? validateGameSaveV3)(migrated.save)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return failWith(
      'blocked',
      'validation',
      'validation_failed',
      `v3 校验失败 (${validation.errors.length} 个错误): ${msg}`,
    )
  }
  const v3Raw = JSON.stringify(migrated.save)
  const v3Checksum = rawChecksum(v3Raw)
  const sourceChecksum = rawChecksum(source.raw)

  // 4. 冻结：首次冻结不可覆盖；来源推进时写重试基线
  const freezeExisting = readRaw(keys.freeze)
  if (!freezeExisting.ok) {
    return failWith('error', 'freeze', 'freeze_read_error', freezeExisting.error)
  }
  let retryFreezeChecksum: string | null = null
  if (freezeExisting.value === null) {
    const freezeWrite = writeRawTwoStep(keys.freeze, keys.freezeTemp, source.raw)
    if (!freezeWrite.ok) {
      if (freezeWrite.stage === 'primary_readback') {
        // 主档回读不一致说明冻结内容不可信，清掉以便下次重试；绝不覆盖已冻结内容
        removeKey(keys.freeze)
      }
      return failWith('error', 'freeze', `freeze_${freezeWrite.stage}`, freezeWrite.error)
    }
    const metaWrite = writeRawTwoStep(
      keys.freezeMeta,
      keys.freezeMetaTemp,
      JSON.stringify(
        buildFreezeMeta(worldId, source.sourceKey, source.source, source.schemaVersion, source.raw, now, origin),
      ),
    )
    if (!metaWrite.ok) {
      return failWith('error', 'freeze', `freeze_meta_${metaWrite.stage}`, metaWrite.error)
    }
  } else {
    // 首次冻结已存在：字节不同 → 不覆盖首次冻结，改写 retryFreeze（允许覆盖）
    const frozenChecksum = rawChecksum(freezeExisting.value)
    const retryExisting = readRaw(keys.retryFreeze)
    if (!retryExisting.ok) {
      return failWith('error', 'freeze', 'retry_freeze_read_error', retryExisting.error)
    }
    const retryNeedsUpdate =
      frozenChecksum !== sourceChecksum ||
      (retryExisting.value !== null && rawChecksum(retryExisting.value) !== sourceChecksum)
    if (retryNeedsUpdate) {
      const retryWrite = writeRawTwoStep(keys.retryFreeze, keys.retryFreezeTemp, source.raw)
      if (!retryWrite.ok) {
        return failWith(
          'error',
          'freeze',
          `retry_freeze_${retryWrite.stage}`,
          `重试冻结写入失败：${retryWrite.error}`,
        )
      }
      const retryMetaWrite = writeRawTwoStep(
        keys.retryFreezeMeta,
        keys.retryFreezeMetaTemp,
        JSON.stringify(
          buildFreezeMeta(worldId, source.sourceKey, source.source, source.schemaVersion, source.raw, now, origin),
        ),
      )
      if (!retryMetaWrite.ok) {
        return failWith(
          'error',
          'freeze',
          `retry_freeze_meta_${retryMetaWrite.stage}`,
          `重试冻结来源信息写入失败：${retryMetaWrite.error}`,
        )
      }
      retryFreezeChecksum = sourceChecksum
    }
    const existingMeta = readV2Freeze(worldId)
    if (existingMeta.status !== 'valid') {
      const metaWrite = writeRawTwoStep(
        keys.freezeMeta,
        keys.freezeMetaTemp,
        JSON.stringify(
          buildFreezeMeta(worldId, source.sourceKey, source.source, source.schemaVersion, source.raw, now, origin),
        ),
      )
      if (!metaWrite.ok) {
        return failWith('error', 'freeze', `freeze_meta_${metaWrite.stage}`, metaWrite.error)
      }
    }
  }
  const frozen = readV2Freeze(worldId)
  if (frozen.status !== 'valid') {
    return failWith(
      'error',
      'freeze',
      'freeze_verify_failed',
      frozen.status === 'empty' ? '冻结备份缺失' : frozen.error,
    )
  }

  // 5. v3 临时档：写入 + 回读 + 校验
  const tempErr = writeRaw(keys.temp, v3Raw)
  if (tempErr) {
    return failWith('error', 'temp_write', 'temp_write_failed', tempErr)
  }
  const tempRead = readRaw(keys.temp)
  if (!tempRead.ok || tempRead.value !== v3Raw) {
    return failWith(
      'error',
      'temp_write',
      'temp_readback_failed',
      tempRead.ok ? 'v3 临时档回读不一致' : tempRead.error,
      true,
    )
  }
  const tempValidation = (options.validateV3 ?? validateGameSaveV3)(JSON.parse(tempRead.value))
  if (!tempValidation.valid) {
    return failWith(
      'error',
      'temp_write',
      'temp_validation_failed',
      `v3 临时档校验失败 (${tempValidation.errors.length} 个错误)`,
      true,
    )
  }

  // 5b. 并发升级保护：临时档就绪后复查权威记录
  const concurrent = readV3Authority(worldId)
  if (concurrent.status === 'valid') {
    const tempErr2 = removeKey(keys.temp)
    if (tempErr2) warnings.push(`v3 临时档清理失败：${tempErr2}`)
    return { status: 'already_v3', step: 'authority_check', authority: concurrent.record, warnings }
  }
  if (concurrent.status !== 'empty') {
    return failWith('blocked', 'authority_check', `authority_${concurrent.status}`, concurrent.error, true)
  }

  // 6. v3 主档：写入 + 回读（互斥已由操作租约锁保证）
  const primaryErr = writeRaw(keys.primary, v3Raw)
  if (primaryErr) {
    // 保留已验证临时档，权威仍属 v2
    return failWith('error', 'primary_write', 'primary_write_failed', primaryErr)
  }
  const primaryRead = readRaw(keys.primary)
  if (!primaryRead.ok || primaryRead.value !== v3Raw) {
    return failWith(
      'error',
      'primary_write',
      'primary_readback_failed',
      primaryRead.ok ? 'v3 主档回读不一致' : primaryRead.error,
    )
  }

  // 8. 遗产：复制到 v3 独占副本（升级后唯一权威遗产来源）
  const legacyCopy = copyLegacyToV3(worldId, keys)
  if (!legacyCopy.ok) {
    return failWith('error', 'legacy_copy', 'legacy_copy_failed', legacyCopy.error)
  }

  // 9. 世界索引：在同一把锁内登记到 v3 索引（幂等）
  const indexErr = registerWorldInIndexV3Locked(worldId, now)
  if (indexErr !== null) {
    return failWith('error', 'index_register', 'index_register_failed', indexErr)
  }

  // 10. 权威记录：唯一提交点。
  //     锁已保证没有其他标签页在并发提交，写前仍复查权威记录以保持幂等。
  const beforeAuthority = readV3Authority(worldId)
  if (beforeAuthority.status === 'valid') {
    const tempErr3 = removeKey(keys.temp)
    if (tempErr3) warnings.push(`v3 临时档清理失败：${tempErr3}`)
    return { status: 'already_v3', step: 'authority_check', authority: beforeAuthority.record, warnings }
  }
  if (beforeAuthority.status !== 'empty') {
    return failWith('blocked', 'authority_check', `authority_${beforeAuthority.status}`, beforeAuthority.error, true)
  }

  const authority: V3AuthorityRecord = {
    schemaVersion: V3_AUTHORITY_SCHEMA_VERSION,
    worldId,
    saveKey: keys.primary,
    saveSchemaVersion: CANDIDATE_V3_SCHEMA_VERSION,
    saveBytes: v3Raw.length,
    saveChecksum: v3Checksum,
    // 升级即第 0 版提交：当前存局就是迁移产出的 v3 存档
    saveRevision: 0,
    saveRunId: source.save.runId,
    prevSaveChecksum: null,
    prevSaveBytes: null,
    pendingCarryCardIds: null,
    committedAt: now,
    legacyKey: worldSaveKeys(worldId).legacy,
    legacySource: legacyCopy.source,
    legacyChecksum: legacyCopy.checksum,
    legacyV3Key: keys.legacy,
    legacyV3Checksum: legacyCopy.checksum,
    freezeKey: keys.freeze,
    freezeSourceKey: frozen.meta.sourceKey,
    freezeSource: frozen.meta.source,
    freezeBytes: frozen.raw.length,
    freezeChecksum: rawChecksum(frozen.raw),
    migrationSourceChecksum: sourceChecksum,
    retryFreezeChecksum,
    migratedAt: now,
    migrationId: options.migrationId ?? makeMigrationId(now),
  }
  const authorityRaw = JSON.stringify(authority)
  const authorityErr = writeRaw(keys.authority, authorityRaw)
  if (authorityErr) {
    return failWith('error', 'authority_write', 'authority_write_failed', authorityErr)
  }
  const authorityReadBack = readV3Authority(worldId)
  if (authorityReadBack.status !== 'valid') {
    // 权威记录不可信：撤销它，保持 v2 仍为权威
    removeKey(keys.authority)
    return failWith(
      'error',
      'authority_write',
      'authority_readback_failed',
      '权威记录回读校验失败，已撤销该权威记录（v2 仍为权威）',
    )
  }

  // 11. 清理 v3 临时档与上次回退留下的残留登记（失败只警告）
  const cleanupErr = removeKey(keys.temp)
  if (cleanupErr) warnings.push(`v3 临时档清理失败，可在下次启动时清理：${cleanupErr}`)
  // 遗产副本已按本次迁移来源重新写入：旧的「上一份已提交遗产」不再适用
  const legacyPrevErr = removeKey(keys.legacyPrev)
  if (legacyPrevErr) warnings.push(`上一份已提交遗产备份清理失败：${legacyPrevErr}`)
  // 本次升级已产生新的权威，旧的“回退残留登记”不再适用，避免误删新数据
  const markerErr = removeKey(keys.rollback)
  if (markerErr) warnings.push(`旧回退残留登记清理失败：${markerErr}`)

  return {
    status: 'success',
    step: cleanupErr ? 'authority_write' : 'cleanup',
    authority: authorityReadBack.record,
    warnings,
  }
}

/* ============================================================
 * 显式回退
 * ============================================================ */

export type V2RestoreResult =
  | {
      status: 'restored'
      raw: string
      /** 相对回退基线丢失的 v3 天数（无法读取 v3 时为 null） */
      lostDays: number | null
      warnings: string[]
      /** 实际使用的回退基线；residue = 清理重试（不涉及基线重写） */
      baseline: 'freeze' | 'retryFreeze' | 'residue'
      /** true = 权威已撤销后补做的清理重试 */
      retried: boolean
    }
  | { status: 'blocked'; reason: string; error: string }

function pickRestoreBaseline(worldId: string):
  | { ok: true; kind: 'freeze' | 'retryFreeze'; raw: string }
  | { ok: false; reason: string; error: string } {
  const retry = readV2FreezeRetry(worldId)
  if (retry.status === 'valid') return { ok: true, kind: 'retryFreeze', raw: retry.raw }
  if (retry.status === 'corrupted') {
    // 重试基线损坏时不能静默改用较早的首次冻结
    return {
      ok: false,
      reason: 'retry_freeze_unusable',
      error: `重试冻结基线不可用，拒绝静默恢复到较早进度：${retry.error}`,
    }
  }
  const freeze = readV2Freeze(worldId)
  if (freeze.status === 'valid') return { ok: true, kind: 'freeze', raw: freeze.raw }
  return {
    ok: false,
    reason: 'freeze_unusable',
    error: freeze.status === 'empty' ? '冻结备份缺失，拒绝回退' : freeze.error,
  }
}

function computeLostDays(worldId: string, baselineRaw: string): number | null {
  const keys = worldSaveKeysV3(worldId)
  const v3Read = readRaw(keys.primary)
  if (!v3Read.ok || v3Read.value === null) return null
  try {
    const parsed = JSON.parse(v3Read.value) as { state?: { day?: unknown } }
    const baselineParsed = JSON.parse(baselineRaw) as { state?: { day?: unknown } }
    const v3Day = parsed.state?.day
    const baselineDay = baselineParsed.state?.day
    if (typeof v3Day === 'number' && typeof baselineDay === 'number') {
      return Math.max(0, v3Day - baselineDay)
    }
    return null
  } catch {
    return null
  }
}

/** 把基线字节幂等写回 v2 主档并回读校验 */
function writeBackV2Primary(
  worldId: string,
  raw: string,
): { ok: true } | { ok: false; reason: string; error: string } {
  const v2Keys = worldSaveKeys(worldId)
  const writeBack = writeRaw(v2Keys.primary, raw)
  if (writeBack) return { ok: false, reason: 'v2_write_failed', error: writeBack }
  const readBack = readRaw(v2Keys.primary)
  if (!readBack.ok || readBack.value !== raw) {
    return {
      ok: false,
      reason: 'v2_readback_failed',
      error: readBack.ok ? 'v2 主档回读不一致' : readBack.error,
    }
  }
  return { ok: true }
}

/**
 * 权威已撤销、且存在该次回退留下的残留登记时的「清理重试」。
 *
 * 约束（本批修正）：
 * - 只处理 `-save-v3-rollback` 登记的残留，且只删除与登记校验和一致的 v3 键；
 * - **不重写当前 v2 主档**（回退后旧版可能又把 v2 推进了）；
 * - 权威已重新生效、或残留字节已被后续写入替换（例如后来成功升级）时，
 *   拒绝删除并返回 blocked/residue_superseded，保护新数据；
 * - 没有登记时一律拒绝清理，避免误删未知 v3 数据。
 */
function retryCleanupResidue(worldId: string): V2RestoreResult {
  const keys = worldSaveKeysV3(worldId)
  const marker = readRollbackResidue(worldId)
  if (marker.status === 'corrupted') {
    return { status: 'blocked', reason: 'rollback_marker_corrupted', error: marker.error }
  }

  const primaryRaw = readRaw(keys.primary)
  if (!primaryRaw.ok) {
    return { status: 'blocked', reason: 'v3_read_error', error: primaryRaw.error }
  }
  const tempRaw = readRaw(keys.temp)
  if (!tempRaw.ok) {
    return { status: 'blocked', reason: 'v3_read_error', error: tempRaw.error }
  }

  if (marker.status === 'empty') {
    if (primaryRaw.value === null && tempRaw.value === null) {
      return {
        status: 'blocked',
        reason: 'no_authority',
        error: '该世界尚无 v3 权威记录，无需回退',
      }
    }
    return {
      status: 'blocked',
      reason: 'no_rollback_residue',
      error: '没有该次回退的残留登记，拒绝清理未知 v3 数据',
    }
  }

  const record = marker.record
  const authority = readV3Authority(worldId)
  if (authority.status === 'valid') {
    return {
      status: 'blocked',
      reason: 'residue_superseded',
      error: '该世界已重新升级为 v3 权威，清理重试拒绝删除新数据',
    }
  }
  if (authority.status !== 'empty') {
    return {
      status: 'blocked',
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }

  const primarySuperseded =
    primaryRaw.value !== null &&
    (record.v3PrimaryChecksum === null ||
      rawChecksum(primaryRaw.value) !== record.v3PrimaryChecksum)
  if (primarySuperseded) {
    return {
      status: 'blocked',
      reason: 'residue_superseded',
      error: 'v3 主档已被后续写入替换，清理重试拒绝删除',
    }
  }
  const tempSuperseded =
    tempRaw.value !== null &&
    (record.v3TempChecksum === null ||
      rawChecksum(tempRaw.value) !== record.v3TempChecksum)
  if (tempSuperseded) {
    return {
      status: 'blocked',
      reason: 'residue_superseded',
      error: 'v3 临时档已被后续写入替换，清理重试拒绝删除',
    }
  }

  const warnings: string[] = []
  if (primaryRaw.value !== null) {
    const removeErr = removeKey(keys.primary)
    if (removeErr) warnings.push(`v3 主档清理失败，可再次重试：${removeErr}`)
  }
  if (tempRaw.value !== null) {
    const removeErr = removeKey(keys.temp)
    if (removeErr) warnings.push(`v3 临时档清理失败，可再次重试：${removeErr}`)
  }
  // 残留全部清理成功后才删除登记；仍有残留时保留登记以便再次重试
  if (warnings.length === 0) {
    const markerErr = removeKey(keys.rollback)
    if (markerErr) warnings.push(`回退残留登记清理失败：${markerErr}`)
  }

  const currentV2 = readRaw(worldSaveKeys(worldId).primary)
  return {
    status: 'restored',
    raw: currentV2.ok && currentV2.value !== null ? currentV2.value : '',
    lostDays: null,
    warnings,
    baseline: 'residue',
    retried: true,
  }
}

/**
 * 用冻结的原始字节显式恢复 v2 存档。
 *
 * 并发语义（本批修正）：整个回退（含清理重试）在**同一把操作租约锁**内执行，
 * 锁在读取权威记录与备份基线之前获取，直到清理结束才释放；
 * 锁被他人持有时直接返回 blocked/lock_held，不写任何 key。
 *
 * 顺序（提交点是「撤销权威」）：
 *  1. 校验权威记录与回退基线（有重试基线时优先用重试基线）；
 *  2. 写回 v2 主档 + 回读校验；
 *  3. CAS：权威原始字节必须与开始时一致、租约仍属于自己；
 *  4. 删除权威记录 = **回退的提交点**；失败 → blocked/authority_remove_failed，
 *     **绝不删除 v3 主档/临时档，绝不返回 restored**；
 *  5. 写入回退残留登记（只登记本次回退的 v3 字节校验和）；
 *  6. 清理 v3 主档/临时档（best-effort）。全部清理成功后删除登记；
 *     失败则保留登记，后续「清理重试」只处理这份登记内的残留。
 *
 * 会丢失的 v3 进度：所选基线之后产生的全部 v3 变更（日期推进、平台生态、日志等）。
 */
export async function restoreV2Backup(worldId: string): Promise<V2RestoreResult> {
  assertValidWorldId(worldId)
  const locked = await withV3PersistenceLock(() =>
    restoreV2BackupLocked(worldId, Date.now()),
  )
  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error }
  }
  return locked.value
}

function restoreV2BackupLocked(worldId: string, now: number): V2RestoreResult {
  const keys = worldSaveKeysV3(worldId)

  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return retryCleanupResidue(worldId)
  }
  if (authority.status !== 'valid') {
    return {
      status: 'blocked',
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }

  const baseline = pickRestoreBaseline(worldId)
  if (!baseline.ok) {
    return { status: 'blocked', reason: baseline.reason, error: baseline.error }
  }
  const baselineChecksum = rawChecksum(baseline.raw)
  const expectedChecksum =
    baseline.kind === 'retryFreeze'
      ? authority.record.migrationSourceChecksum
      : authority.record.freezeChecksum
  if (baselineChecksum !== expectedChecksum) {
    return {
      status: 'blocked',
      reason: 'freeze_mismatch',
      error: '回退基线字节与权威记录不一致，拒绝回退',
    }
  }

  const lostDays = computeLostDays(worldId, baseline.raw)

  const writeBack = writeBackV2Primary(worldId, baseline.raw)
  if (!writeBack.ok) {
    return { status: 'blocked', reason: writeBack.reason, error: writeBack.error }
  }

  // CAS：权威原始字节必须与开始时完全一致（排他锁已保证无并发回退）
  const cas = readV3Authority(worldId)
  if (cas.status !== 'valid' || cas.raw !== authority.raw) {
    return {
      status: 'blocked',
      reason: 'concurrent_conflict',
      error: '权威记录已变化，本次回退放弃（未撤销权威、未删除 v3 数据）',
    }
  }

  const authorityRemove = removeKey(keys.authority)
  if (authorityRemove) {
    // 提交点失败：v3 主档 / 临时档必须保持可读，且不得返回 restored
    return {
      status: 'blocked',
      reason: 'authority_remove_failed',
      error: `撤销权威记录失败，v3 数据保持可读：${authorityRemove}`,
    }
  }

  // 登记本次回退的残留（只包含此刻 v3 主档 / 临时档的字节校验和）
  const primaryAtRollback = readRaw(keys.primary)
  const tempAtRollback = readRaw(keys.temp)
  const warnings: string[] = []
  const hasResidual =
    (primaryAtRollback.ok && primaryAtRollback.value !== null) ||
    (tempAtRollback.ok && tempAtRollback.value !== null)
  let markerWritten = false
  if (hasResidual) {
    const residue: V3RollbackResidue = {
      schemaVersion: V3_ROLLBACK_SCHEMA_VERSION,
      worldId,
      v3PrimaryChecksum:
        primaryAtRollback.ok && primaryAtRollback.value !== null
          ? rawChecksum(primaryAtRollback.value)
          : null,
      v3TempChecksum:
        tempAtRollback.ok && tempAtRollback.value !== null
          ? rawChecksum(tempAtRollback.value)
          : null,
      restoredV2Checksum: rawChecksum(baseline.raw),
      rolledBackAt: now,
    }
    const markerErr = writeRaw(keys.rollback, JSON.stringify(residue))
    if (markerErr) {
      warnings.push(`回退残留登记写入失败，残留将无法自动清理：${markerErr}`)
    } else {
      markerWritten = true
    }
  }

  const primaryRemove = removeKey(keys.primary)
  if (primaryRemove) warnings.push(`v3 主档删除失败，可再次回退做清理重试：${primaryRemove}`)
  const tempRemove = removeKey(keys.temp)
  if (tempRemove) warnings.push(`v3 临时档删除失败，可再次回退做清理重试：${tempRemove}`)
  if (primaryRemove === null && tempRemove === null && markerWritten) {
    const markerErr = removeKey(keys.rollback)
    if (markerErr) warnings.push(`回退残留登记清理失败：${markerErr}`)
  }

  return {
    status: 'restored',
    raw: baseline.raw,
    lostDays,
    warnings,
    baseline: baseline.kind,
    retried: false,
  }
}