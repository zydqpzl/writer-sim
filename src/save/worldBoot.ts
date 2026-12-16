/**
 * 多世界存档底座 · 启动编排（W1-D1）
 *
 * 启动顺序：
 *   1. W1-C 迁移闸门（runMigration）
 *   2. 只读探测世界索引（probeWorldRegistry）
 *   3. 解析 currentWorldId（含合法性与软删除检查）
 *   4. 只读探测当前世界存档与遗产
 *   5. 返回判别结果，交上层初始化入口
 *
 * 边界：
 * - 不创建世界；
 * - 不替换 restart / settle / 自动保存的存储目标；
 * - 世界数据读取阶段严格只读（不提升临时 key、不删除、不写入）；
 * - restored（W1-D3-B2）只在 registry / save / legacy 全部为稳定 primary 时产出，
 *   恢复所需的严格校验（结算幂等、结局、事件链）必须在本模块内完成；
 *   任何 temp / 待提升 / 警告状态一律阻断，不做自动提升或修复。
 * - 隔离的候选 v3 运行链走 runWorldBootSyncReadOnly：跳过第 1 步迁移闸门，
 *   只执行第 2~5 步只读解析，避免因旧单存档存在而写入任何 key。
 *
 * 单飞策略：
 * - 所有存储 API 同步，故同步入口通过模块级结果缓存实现“同一轮复用”；
 * - 异步入口额外共享 in-flight Promise，兼容并发调用；
 * - 需要开始新一轮启动时必须显式调用 resetWorldBoot()。
 */

import type { GameSave } from './saveTypes'
import type { SaveEventChainState } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import type { WorldMeta } from './worldTypes'
import type { Ending } from '../types/game'
import type { EventChain } from '../types/event'
import { ENDING_BY_ID } from '../data/endings'
import { EVENT_CHAINS } from '../data/eventChains'
import { runMigration } from './saveMigration'
import {
  probeWorldRegistry,
  probeWorldSave,
  probeWorldLegacy,
} from './worldProbe'
import type { WorldProbeResult } from './worldProbe'

/** 阻止进入正常游戏的存档/遗产原因 */
export type BootBlockReason =
  | 'save_empty'
  | 'save_corrupted'
  | 'save_incompatible'
  | 'save_read_error'
  | 'legacy_empty'
  | 'legacy_corrupted'
  | 'legacy_incompatible'
  | 'legacy_read_error'
  // W1-D3-A：临时遗产有效但未提升，禁止据此开启新生命
  | 'legacy_temp_not_promoted'
  // W1-D3-B2：恢复准入（严格 primary-only）
  | 'registry_not_primary'
  | 'save_not_primary'
  | 'legacy_not_primary'
  | 'save_already_settled'
  | 'ending_missing'
  | 'event_chain_invalid'

/** 临时 key 有效但未提升的提示 */
export type BootWarning =
  | 'registry_temp_not_promoted'
  | 'save_temp_not_promoted'
  | 'legacy_temp_not_promoted'

export type WorldBootResult =
  | {
      status: 'migration_failed'
      error: string
      code?: string
    }
  | {
      status: 'registry_error'
      registryStatus: 'corrupted' | 'incompatible' | 'read_error'
      error: string
      raw?: string
      schemaVersion?: number
    }
  | {
      status: 'no_world'
      reason: 'index_empty' | 'current_world_null'
    }
  | {
      status: 'world_blocked'
      worldId: string
      save: WorldProbeResult<GameSave>
      legacy: WorldProbeResult<LegacyProfile>
      reasons: BootBlockReason[]
      error: string
    }
  | {
      /**
       * W1-D3-A：唯一新增的正常启动组合。
       * 当前世界人生存档为空，且当前世界遗产来自主 key（source === 'primary'）时，
       * 允许使用该世界遗产初始化新生命。临时遗产不在此列（见 world_blocked）。
       */
      status: 'new_game'
      worldId: string
      meta: WorldMeta
      legacy: WorldProbeResult<LegacyProfile> & { status: 'valid' }
      warnings: BootWarning[]
    }
  | {
      status: 'world_transition'
      worldId: string
      meta: WorldMeta
      save: WorldProbeResult<GameSave> & { status: 'valid' }
      legacy: WorldProbeResult<LegacyProfile> & { status: 'valid' }
      warnings: BootWarning[]
    }
  | {
      /**
       * W1-D3-B2：已有世界的完整恢复。
       *
       * 仅当 registry / save / legacy 全部为主 key 有效（primary、needsPromotion=false），
       * 且结算幂等、结局、事件链严格校验全部通过时产出。
       * 本结果只描述可恢复的数据，不执行任何写入。
       */
      status: 'restored'
      worldId: string
      meta: WorldMeta
      save: WorldProbeResult<GameSave> & { status: 'valid'; source: 'primary' }
      legacy: WorldProbeResult<LegacyProfile> & {
        status: 'valid'
        source: 'primary'
      }
      /** 已按事件链定义严格校验的进度 */
      chainState: {
        chain: EventChain | null
        stepId: string | null
        depth: number
      }
      /** endingId 对应的结局对象；endingId 为 null 时为 null */
      ending: Ending | null
    }

function probeToBlockReason(
  kind: 'save' | 'legacy',
  status: 'empty' | 'corrupted' | 'incompatible' | 'read_error',
): BootBlockReason {
  return `${kind}_${status}` as BootBlockReason
}

function blockError(reasons: BootBlockReason[]): string {
  return `当前世界数据不可进入：${reasons.join('、')}（原始数据已保留，未做任何覆盖或删除）`
}

/**
 * 严格校验存档中的事件链进度。
 *
 * 不能依赖 restoreEventChainState 的兜底默认值：这里要求
 * - chainId 为 null 时 stepId 必须为 null 且 depth 为 0；
 * - chainId 必须存在于事件链定义中；
 * - stepId 必须属于该链，且 stepDepth 必须等于从起始步骤到该步骤的最短跳转数。
 * 任一条件不满足均返回失败，由调用方阻断恢复并保留原始数据。
 */
export function checkSavedEventChain(
  state: SaveEventChainState,
):
  | { ok: true; chain: EventChain | null; stepId: string | null; depth: number }
  | { ok: false; reason: string } {
  if (state.chainId === null) {
    if (state.stepId !== null || state.stepDepth !== 0) {
      return { ok: false, reason: '无事件链时 stepId 必须为 null 且 stepDepth 必须为 0' }
    }
    return { ok: true, chain: null, stepId: null, depth: 0 }
  }

  const chain = EVENT_CHAINS[state.chainId]
  if (!chain) {
    return { ok: false, reason: `事件链配置不存在: ${state.chainId}` }
  }
  if (state.stepId === null) {
    return { ok: false, reason: `事件链 ${state.chainId} 缺少 stepId` }
  }

  const stepIds = new Set(chain.steps.map((step) => step.stepId))
  // 存档当前步骤必须真实存在于链定义中，不能仅依赖可达性集合判断
  if (!stepIds.has(state.stepId)) {
    return {
      ok: false,
      reason: `事件链 ${state.chainId} 中不存在步骤 ${state.stepId}`,
    }
  }

  const startStepId = chain.steps[0]?.stepId
  if (!startStepId || !stepIds.has(startStepId)) {
    return { ok: false, reason: `事件链 ${state.chainId} 没有可用步骤` }
  }

  // 从起始步骤按 nextStepId 计算最短跳转数，作为 stepDepth 的严格依据。
  // 任何非 null 的 nextStepId 都必须指向链内真实步骤，悬空引用直接判定失败。
  const distance = new Map<string, number>([[startStepId, 0]])
  const queue: string[] = [startStepId]
  while (queue.length > 0) {
    const current = queue.shift() as string
    const step = chain.steps.find((s) => s.stepId === current)
    if (!step) continue
    for (const option of step.options) {
      const next = option.nextStepId
      if (next === null) continue
      if (!stepIds.has(next)) {
        return {
          ok: false,
          reason: `事件链 ${state.chainId} 的选项引用了不存在的步骤 ${next}`,
        }
      }
      if (!distance.has(next)) {
        distance.set(next, (distance.get(current) as number) + 1)
        queue.push(next)
      }
    }
  }

  if (!distance.has(state.stepId)) {
    return {
      ok: false,
      reason: `事件链 ${state.chainId} 中找不到可达步骤 ${state.stepId}`,
    }
  }
  const expectedDepth = distance.get(state.stepId) as number
  if (state.stepDepth !== expectedDepth) {
    return {
      ok: false,
      reason: `事件链 ${state.chainId} 步骤 ${state.stepId} 的 stepDepth 应为 ${expectedDepth}，实际为 ${state.stepDepth}`,
    }
  }

  return { ok: true, chain, stepId: state.stepId, depth: state.stepDepth }
}

function bootInternal(): WorldBootResult {
  // 1. 迁移闸门：未成功则立即中止，不读世界数据
  const migration = runMigration()
  if (!migration.ok) {
    // W1-C 迁移闸门自身会先只读校验索引。若失败原因属于索引异常，
    // 按索引异常分类返回（对应“索引损坏按损坏处理”的已确认决策），
    // 但不继续进入世界数据读取，也不修复或改动索引。
    const registryStatus =
      migration.code === 'registry_corrupted'
        ? ('corrupted' as const)
        : migration.code === 'registry_incompatible'
          ? ('incompatible' as const)
          : migration.code === 'registry_read_error'
            ? ('read_error' as const)
            : null
    if (registryStatus !== null) {
      return {
        status: 'registry_error',
        registryStatus,
        error: migration.error,
      }
    }
    return {
      status: 'migration_failed',
      error: migration.error,
      code: migration.code,
    }
  }

  return resolveWorldBootAfterMigration()
}

/**
 * 迁移闸门之后的世界解析（严格只读）。
 *
 * 只读探测世界索引、当前世界、存档与遗产，不写入任何 key：
 * 不创建世界、不写迁移进度、不提升临时 key、不删除任何数据。
 *
 * 两条启动链共用本函数：
 * - 正式 v2：runWorldBootSync（先跑 W1-C 迁移闸门）；
 * - 隔离的候选 v3：runWorldBootSyncReadOnly（跳过迁移闸门，只读解析）。
 */
function resolveWorldBootAfterMigration(): WorldBootResult {
  // 2. 只读探测世界索引
  const registryProbe = probeWorldRegistry()

  if (registryProbe.status === 'read_error') {
    return {
      status: 'registry_error',
      registryStatus: 'read_error',
      error: registryProbe.error,
    }
  }
  if (registryProbe.status === 'corrupted') {
    return {
      status: 'registry_error',
      registryStatus: 'corrupted',
      error: registryProbe.error,
      raw: registryProbe.raw,
    }
  }
  if (registryProbe.status === 'incompatible') {
    return {
      status: 'registry_error',
      registryStatus: 'incompatible',
      error: registryProbe.error,
      schemaVersion: registryProbe.schemaVersion,
    }
  }
  if (registryProbe.status === 'empty') {
    return { status: 'no_world', reason: 'index_empty' }
  }

  // 3. 解析当前世界
  const registry = registryProbe.data
  const worldId = registry.currentWorldId
  if (worldId === null) {
    return { status: 'no_world', reason: 'current_world_null' }
  }

  const meta = registry.worlds.find((w) => w.worldId === worldId)
  // 按已确认决策：悬空指针 / 指向软删世界一律按索引损坏处理
  if (!meta) {
    return {
      status: 'registry_error',
      registryStatus: 'corrupted',
      error: `currentWorldId 指向不存在的世界: ${worldId}`,
    }
  }
  if (meta.deletedAt !== null) {
    return {
      status: 'registry_error',
      registryStatus: 'corrupted',
      error: `currentWorldId 指向已软删除的世界: ${worldId}`,
    }
  }

  // 4. 只读探测当前世界存档与遗产
  const saveProbe = probeWorldSave(worldId)
  const legacyProbe = probeWorldLegacy(worldId)

  // W1-D3-A：唯一新增的正常启动组合
  //   人生存档为空 + 当前世界遗产有效且来自主 key → new_game
  //   人生存档为空 + 当前世界遗产有效但来自临时 key → 阻断，且不提升
  if (saveProbe.status === 'empty') {
    if (legacyProbe.status === 'valid' && legacyProbe.source === 'primary') {
      const warnings: BootWarning[] = []
      if (registryProbe.source === 'temp') {
        warnings.push('registry_temp_not_promoted')
      }
      return {
        status: 'new_game',
        worldId,
        meta,
        legacy: legacyProbe,
        warnings,
      }
    }
    if (legacyProbe.status === 'valid' && legacyProbe.source === 'temp') {
      return {
        status: 'world_blocked',
        worldId,
        save: saveProbe,
        legacy: legacyProbe,
        reasons: ['legacy_temp_not_promoted'],
        error:
          '当前世界遗产来自临时 key（尚未提升），已阻断新生命启动；未做提升、覆盖或删除。',
      }
    }
  }

  const reasons: BootBlockReason[] = []
  if (saveProbe.status !== 'valid') {
    reasons.push(probeToBlockReason('save', saveProbe.status))
  }
  if (legacyProbe.status !== 'valid') {
    reasons.push(probeToBlockReason('legacy', legacyProbe.status))
  }

  if (saveProbe.status !== 'valid' || legacyProbe.status !== 'valid') {
    return {
      status: 'world_blocked',
      worldId,
      save: saveProbe,
      legacy: legacyProbe,
      reasons,
      error: blockError(reasons),
    }
  }

  // 5. W1-D3-B2：严格 primary-only 恢复准入
  //    任何临时来源 / 待提升 / 不稳定状态都不得进入恢复，且不做自动提升。
  const restoreReasons: BootBlockReason[] = []
  if (registryProbe.source !== 'primary') {
    restoreReasons.push('registry_not_primary')
  }
  if (saveProbe.source !== 'primary' || saveProbe.needsPromotion) {
    restoreReasons.push('save_not_primary')
  }
  if (legacyProbe.source !== 'primary' || legacyProbe.needsPromotion) {
    restoreReasons.push('legacy_not_primary')
  }
  if (restoreReasons.length > 0) {
    return {
      status: 'world_blocked',
      worldId,
      save: saveProbe,
      legacy: legacyProbe,
      reasons: restoreReasons,
      error: blockError(restoreReasons),
    }
  }

  const save = saveProbe.data
  const legacy = legacyProbe.data

  // 5.1 已结算局不得恢复为活动局（不删除残留存档、不再次结算、不修改遗产）
  if (legacy.settledRunIds.includes(save.runId)) {
    return {
      status: 'world_blocked',
      worldId,
      save: saveProbe,
      legacy: legacyProbe,
      reasons: ['save_already_settled'],
      error:
        '本局已完成遗产结算，不能作为进行中的游戏恢复；存档、遗产与索引均已保留，等待后续明确处理。',
    }
  }

  // 5.2 结局必须能从现有配置解析；不得静默清空
  const ending =
    save.endingId === null ? null : (ENDING_BY_ID[save.endingId] ?? null)
  if (save.endingId !== null && !ending) {
    return {
      status: 'world_blocked',
      worldId,
      save: saveProbe,
      legacy: legacyProbe,
      reasons: ['ending_missing'],
      error: `存档中的结局 ${save.endingId} 无法在当前结局配置中找到；原始数据已保留。`,
    }
  }

  // 5.3 事件链进度必须与静态定义严格一致
  const chainCheck = checkSavedEventChain(save.eventChain)
  if (!chainCheck.ok) {
    return {
      status: 'world_blocked',
      worldId,
      save: saveProbe,
      legacy: legacyProbe,
      reasons: ['event_chain_invalid'],
      error: `事件链进度不合法：${chainCheck.reason}（原始数据已保留）`,
    }
  }

  return {
    status: 'restored',
    worldId,
    meta,
    save: saveProbe as WorldProbeResult<GameSave> & {
      status: 'valid'
      source: 'primary'
    },
    legacy: legacyProbe as WorldProbeResult<LegacyProfile> & {
      status: 'valid'
      source: 'primary'
    },
    chainState: {
      chain: chainCheck.chain,
      stepId: chainCheck.stepId,
      depth: chainCheck.depth,
    },
    ending,
  }
}

// ---------------------------------------------------------------------------
// 单飞 / 缓存
// ---------------------------------------------------------------------------

let cachedResult: WorldBootResult | null = null
let cachedReadOnlyResult: WorldBootResult | null = null
let inFlight: Promise<WorldBootResult> | null = null

/**
 * 同步启动入口（useGame 初始化使用）。
 *
 * 同一模块生命周期内只执行一次；重复调用直接复用缓存结果，
 * 兼容 React StrictMode 的双执行与组件重复挂载。
 */
export function runWorldBootSync(): WorldBootResult {
  if (cachedResult) return cachedResult
  cachedResult = bootInternal()
  return cachedResult
}

/**
 * 只读启动入口（隔离的候选 v3 运行链使用）。
 *
 * 与 runWorldBootSync 的唯一差别是**不进入 W1-C 迁移闸门**：
 * 候选运行链不得因为旧单存档存在而创建世界、写迁移进度或改写任何 key。
 * 解析阶段本身严格只读（与正式链共用 resolveWorldBootAfterMigration）。
 *
 * 缓存独立于正式启动结果，互不污染；resetWorldBoot 会同时清空两者。
 */
export function runWorldBootSyncReadOnly(): WorldBootResult {
  if (cachedReadOnlyResult) return cachedReadOnlyResult
  cachedReadOnlyResult = resolveWorldBootAfterMigration()
  return cachedReadOnlyResult
}

/**
 * 异步启动入口（测试 / 并发调用）。
 *
 * 并发调用共享同一 in-flight Promise；已完成后复用缓存结果。
 */
export function runWorldBoot(): Promise<WorldBootResult> {
  if (cachedResult) return Promise.resolve(cachedResult)
  if (inFlight) return inFlight
  inFlight = Promise.resolve()
    .then(() => runWorldBootSync())
    .finally(() => {
      inFlight = null
    })
  return inFlight
}

/**
 * 重置启动缓存，开始新一轮启动。
 *
 * 仅应在明确需要重新解析启动状态时调用（测试或未来的显式重启入口）。
 * 不会取消已开始的同步执行。
 */
export function resetWorldBoot(): void {
  cachedResult = null
  cachedReadOnlyResult = null
  inFlight = null
}
