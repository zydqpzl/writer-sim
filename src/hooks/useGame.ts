import { learnWritingSpecialty } from '../engine/writingPractice'
import type { WritingSpecialtyId } from '../types/career'
﻿import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  ActionDef,
  ActionType,
  Ending,
  EventPopupOption,
  GameEvent,
  GameEventType,
  GameState,
  HealthStatus,
  LogEntry,
  LogKind,
  PlayerStats,
  StatusTrait,
  StressLevel,
  TimeSlot,
} from '../types/game'
import type { WriterCareerProfile, WriterProject } from '../types/career'
import { isWriterProject } from '../types/career'
import type { EventChain, EventOption, EventStep } from '../types/event'
import {
  CARD_POOL,
  EVENT_CHAINS,
} from '../data/eventChains'
import { ENDINGS } from '../data/endings'
import {
  bumpPathScore,
  checkGameEnding,
  getPathSnapshot,
  resolveFinalEnding,
  updatePathScores,
} from '../data/pathChecker'
import { cloneTrait } from '../data/traits'
import {
  ACTIONS,
  CREATION_VIRAL_RATE,
  DRAFT_STORE_MAX_PER_DAY,
  ENCOUNTER_CHAIN_IDS,
  ENCOUNTER_SPAWN_RATE,
  HEALTH_THRESHOLDS,
  HOMETOWN_DAILY_STRESS,
  LEAVE_TOKEN_REFRESH,
  NEXT_SLOT,
  REALITY_PUNCH_THRESHOLD,
  STRESS_MAX,
  STRESS_THRESHOLDS,
  WATER_WORDS_BONUS,
  WATER_WORDS_MAX_PER_DAY,
  WATER_WORDS_QUALITY_PENALTY,
  YEAR_LENGTH,
  VIRAL_BONUS_SAVINGS,
  getEmergencyAction,
} from '../data/gameData'
import { AUTHOR_TITLES, AUTHOR_TITLE_BY_ID } from '../data/authorTitles'
import { ACHIEVEMENT_BY_ID, checkNewAchievements } from '../data/achievements'
import {
  createYearStartSnapshot,
  determineYearOpeningChain,
  generateYearSummary,
} from '../data/yearSummary'
import {
  HOUSING_BY_ID,
  INSURANCE_ITEMS,
  LIFESTYLE_ITEM_BY_ID,
  getDailyRent,
} from '../data/lifestyleItems'
import {
  applyLegacyOpeningEffects,
  createDefaultLegacyProfile,
  settleLegacy,
} from '../data/legacy'
import type { LegacyProfile, StartingIdentity } from '../data/legacy'
import type { ProfessionType } from '../types/career'
import { NOVEL_PLATFORM_IDS } from '../types/platform'
import type { PlatformEcosystemState } from '../types/platform'
import { WRITER_ACTION_BY_ID } from '../data/writer'
import { INSPIRATION_BY_ID } from '../data/inspirations'
import {
  OPEN_PLATFORM_LIST,
  PLATFORMS,
  getPlatformAuthorRank,
  isPlatformOpen,
} from '../data/platforms'
import { generateMarketTrend, tickMarketTrend } from '../data/marketTrends'
import { supportsDraftPublication } from '../data/publicationRules'
import {
  computeMemeHypeBoost,
  runPlatformDailyStep,
} from '../engine/platformDailyRuntime'
import type {
  PlatformDailyFailureReason,
  PlatformDailyStepResult,
  PlatformRuntimeKind,
} from '../engine/platformDailyRuntime'
import type {
  PlatformDailyInputV3,
  PlatformDailyResultV3,
} from '../engine/platformEngineV3'
import type { PlatformEcosystemStateV3 } from '../types/platformV3'
import { deleteWorldSave, writeWorldSave } from '../save/worldSaveStorage'
import { writeWorldLegacy } from '../save/worldLegacyStorage'
import {
  createSessionId,
  isSameSaveIdentity,
} from '../save/worldSession'
import type { SaveRequestIdentity } from '../save/worldSession'
import type { GameSave } from '../save/saveTypes'
import { resetWorldBoot, runWorldBootSync, runWorldBootSyncReadOnly } from '../save/worldBoot'
import type { WorldBootResult } from '../save/worldBoot'
import { computeStartState } from '../save/newRunSnapshot'
import {
  runWorldCreationAsync,
} from '../save/worldCreation'
import type {
  WorldCreationOptions,
  WorldCreationResult,
} from '../save/worldCreation'
import { SAVE_SCHEMA_VERSION, GAME_VERSION } from '../save/saveTypes'
import type { GameSaveV3 } from '../save/saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from '../save/saveTypesV3'
import {
  resolveV3Boot,
  selectRuntimeWorld,
  createV3World as createV3WorldRuntime,
  upgradeWorldToV3,
} from '../save/v3WorldRuntime'
import type { V3BootResult } from '../save/v3WorldRuntime'
import {
  commitV3Save,
  clearV3Save,
  restartV3Run,
  settleV3Run,
} from '../save/v3SaveCommit'
import type { V3SaveCommitResult } from '../save/v3SaveCommit'
import { restoreV2Backup, setCurrentWorldV3 } from '../save/v3Authority'
import { setCurrentWorld } from '../save/worldLifecycle'
import {
  abandonWriterProject,
  addWriterDraft,
  submitOrPublishWriterDraft,
  applyInspirationToWriterProject,
  applyMemeHomage,
  applyWriterAction,
  checkAuthorEvolution,
  completeWriterProject,
  computeAuthorRank,
  createWriterProject,
  dailyTickWriter,
  generateMemeFromProject,
  updateWriterCareerProfile,
} from '../engine/careerEngine'

const SLOT_LABEL: Record<TimeSlot, string> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚上',
}

let logIdSeed = 1
let eventIdSeed = 1

/** 精力上限基础值 */
const BASE_ENERGY_MAX = 100

function clamp(n: number) {
  return Math.max(0, Math.min(100, n))
}

function clampTo(n: number, min: number, max: number) {
  return Math.max(min, Math.min(max, n))
}

/** 压力值钳制（0-maxStress，默认 STRESS_MAX=300） */
function clampStress(n: number, maxStress: number = STRESS_MAX) {
  return Math.max(0, Math.min(maxStress, n))
}

/* ============== 特质派生量：精力上限 / 压力上限 ============== */

/** 派生当前精力上限 = 100 + Σ energyMaxDelta */
export function computeMaxEnergy(state: GameState): number {
  return (
    BASE_ENERGY_MAX +
    state.activeTraits.reduce(
      (sum, t) => sum + (t.effects.energyMaxDelta ?? 0),
      0,
    )
  )
}

/** 派生当前压力上限 = STRESS_MAX + Σ stressMaxDelta */
export function computeMaxStress(state: GameState): number {
  return (
    STRESS_MAX +
    state.activeTraits.reduce(
      (sum, t) => sum + (t.effects.stressMaxDelta ?? 0),
      0,
    )
  )
}

/**
 * 授予状态特质：同 id 已存在则刷新持续天数，否则追加。
 * 返回新的 activeTraits 数组（不修改入参）。
 */
export function grantTrait(
  activeTraits: StatusTrait[],
  traitId: string,
): { traits: StatusTrait[]; trait: StatusTrait | null } {
  const tpl = cloneTrait(traitId)
  if (!tpl) return { traits: activeTraits, trait: null }
  // 同 id 刷新：替换为新的拷贝（durationDays 重置为模板默认值）
  const filtered = activeTraits.filter((t) => t.id !== traitId)
  return {
    traits: [...filtered, tpl],
    trait: tpl,
  }
}

/** 查找当前第一个进行中的网文项目（不依赖 hook） */
function findActiveWriterProject(state: GameState): WriterProject | null {
  return (
    (state.careerProjects.find(
      (p): p is WriterProject =>
        isWriterProject(p) && p.stage !== 'COMPLETED' && p.stage !== 'ABANDONED',
    ) as WriterProject | undefined) ?? null
  )
}

/** 清除某一类别的生活方式特质（用于住房/保险替换） */
function clearTraitCategory(
  activeTraits: StatusTrait[],
  prefix: string,
): StatusTrait[] {
  return activeTraits.filter((t) => !t.id.startsWith(prefix))
}

/**
 * 保险月度自动续费：已过期则尝试扣款续保，余额不足则断保。
 * 返回更新后的 activeTraits、stats、activeInsuranceIds 与日志文本。
 */
function renewInsurance(
  state: GameState,
  traits: StatusTrait[],
  stats: PlayerStats,
): {
  nextTraits: StatusTrait[]
  nextStats: PlayerStats
  nextActiveInsuranceIds: string[]
  logs: string[]
} {
  const logs: string[] = []
  let nextTraits = traits
  let nextStats = stats
  const nextActiveInsuranceIds: string[] = []

  for (const insuranceId of state.activeInsuranceIds) {
    const item = INSURANCE_ITEMS.find((i) => i.id === insuranceId)
    if (!item) continue

    const traitStillActive = nextTraits.some((t) => t.id === item.traitId)
    if (traitStillActive) {
      nextActiveInsuranceIds.push(insuranceId)
      continue
    }

    // 保险特质已过期，尝试自动续费
    if (nextStats.savings >= (item.monthlyCost ?? 0)) {
      nextStats = { ...nextStats, savings: nextStats.savings - (item.monthlyCost ?? 0) }
      const granted = grantTrait(nextTraits, item.traitId!)
      nextTraits = granted.traits
      nextActiveInsuranceIds.push(insuranceId)
      logs.push(
        `【${item.name}】自动续费成功，扣除 ${(item.monthlyCost ?? 0).toLocaleString('zh-CN')} 元。`,
      )
    } else {
      logs.push(
        `【${item.name}】因存款不足已断保，请及时补缴。`,
      )
    }
  }

  return { nextTraits, nextStats, nextActiveInsuranceIds, logs }
}

/** 检查是否有新解锁的江湖称号，并返回新称号 id 与更新后的特质列表 */
function checkAuthorTitleUnlocks(
  state: GameState,
  activeProject?: WriterProject | null,
): { newTitleIds: string[]; nextTraits: StatusTrait[] } {
  const newTitleIds: string[] = []
  let nextTraits = state.activeTraits
  for (const title of AUTHOR_TITLES) {
    if (state.unlockedAuthorTitleIds.includes(title.id)) continue
    const cond = title.unlockCondition
    let unlocked = false
    switch (cond.type) {
      case 'consecutive_daily_updates':
        unlocked = (activeProject?.consecutiveDailyUpdates ?? 0) >= cond.threshold
        break
      case 'total_abandoned_books':
        unlocked = state.writerCareerProfile.totalAbandonedBooks >= cond.threshold
        break
      case 'total_completed_books':
        unlocked = state.writerCareerProfile.totalCompletedBooks >= cond.threshold
        break
      case 'word_count':
        unlocked = (activeProject?.wordCount ?? 0) >= cond.threshold
        break
      case 'style_trait':
        unlocked =
          !!cond.styleTraitId &&
          (activeProject?.activeStyleTraits.includes(cond.styleTraitId) ?? false)
        break
      case 'peak_rank':
      case 'manual':
      default:
        unlocked = false
    }
    if (unlocked) {
      newTitleIds.push(title.id)
      const granted = grantTrait(nextTraits, title.traitId)
      nextTraits = granted.traits
    }
  }
  return { newTitleIds, nextTraits }
}

/**
 * 每日结算特质效果：应用 healthDeltaPerDay / stressDeltaPerDay，
 * 然后 durationDays - 1，移除已过期的特质。
 *
 * 注意：daily effect 是"昨日留存特质的累积作用"，应在推进至新一天时执行。
 * 返回新的 stats 与 activeTraits（以及被移除的特质列表，用于日志）。
 */
function applyTraitDailyEffects(
  state: GameState,
  maxStress: number,
): {
  stats: PlayerStats
  traits: StatusTrait[]
  expired: StatusTrait[]
  dailyHealthDelta: number
  dailyStressDelta: number
} {
  const stats = { ...state.stats }
  let healthDelta = 0
  let stressDelta = 0
  const surviving: StatusTrait[] = []
  const expired: StatusTrait[] = []

  for (const trait of state.activeTraits) {
    healthDelta += trait.effects.healthDeltaPerDay ?? 0
    stressDelta += trait.effects.stressDeltaPerDay ?? 0
    const nextDuration = trait.durationDays - 1
    if (nextDuration > 0) {
      surviving.push({ ...trait, durationDays: nextDuration })
    } else {
      expired.push(trait)
    }
  }

  stats.health = clamp(stats.health + healthDelta)
  stats.stress = clampStress(stats.stress + stressDelta, maxStress)

  return {
    stats,
    traits: surviving,
    expired,
    dailyHealthDelta: healthDelta,
    dailyStressDelta: stressDelta,
  }
}

/** 由 health 派生健康状态阈值（CK3 风格 4 阶段） */
export function getHealthStatus(health: number): HealthStatus {
  if (health >= HEALTH_THRESHOLDS.EXCELLENT) return 'EXCELLENT'
  if (health >= HEALTH_THRESHOLDS.SUB_HEALTH) return 'SUB_HEALTH'
  if (health >= HEALTH_THRESHOLDS.SICK) return 'SICK'
  return 'CRITICAL'
}

/** 由 stress 派生压力等级（CK3 风格 0-3 级） */
export function getStressLevel(stress: number): StressLevel {
  if (stress >= STRESS_THRESHOLDS.LEVEL_3) return 3
  if (stress >= STRESS_THRESHOLDS.LEVEL_2) return 2
  if (stress >= STRESS_THRESHOLDS.LEVEL_1) return 1
  return 0
}

/** 健康虚弱（SICK 及以下）时禁止高强度体力兼职 */
export function isTooSickForLabor(health: number): boolean {
  return getHealthStatus(health) === 'SICK' || getHealthStatus(health) === 'CRITICAL'
}

/** 当前是否有任意 active trait 禁用指定行动类型 */
export function isActionDisabled(state: GameState, actionType: ActionType): boolean {
  return state.activeTraits.some((t) =>
    t.effects.disableActions?.includes(actionType),
  )
}

type EffectShape = ActionDef['effects']

/**
 * 应用属性效果。
 * - maxEnergy / maxStress 由调用方根据当前 activeTraits 派生后传入，
 *   保证精力/压力钳制到正确的上限（基础 100 / STRESS_MAX，加上 trait 修正）。
 */
function applyEffects(
  stats: PlayerStats,
  effects: EffectShape,
  maxEnergy: number = BASE_ENERGY_MAX,
  maxStress: number = STRESS_MAX,
): PlayerStats {
  const next: PlayerStats = { ...stats }
  if (effects.savings !== undefined) next.savings += effects.savings
  if (effects.health !== undefined) next.health = clamp(next.health + effects.health)
  if (effects.energy !== undefined)
    next.energy = clampTo(next.energy + effects.energy, 0, maxEnergy)
  if (effects.stress !== undefined)
    next.stress = clampStress(next.stress + effects.stress, maxStress)
  if (effects.familyApproval !== undefined)
    next.familyApproval = clamp(next.familyApproval + effects.familyApproval)
  if (effects.influence !== undefined)
    next.influence = clamp(next.influence + effects.influence)
  if (effects.fans !== undefined) next.fans += effects.fans
  return next
}

/** 重大人生分支触发天数 */
const MAJOR_BRANCH_DAY = 30

const EVENT_META: Record<
  GameEventType,
  { title: string; icon: string; tone: GameEvent['tone'] }
> = {
  reality_punch: { title: '现实的铁拳', icon: '🥊', tone: 'critical' },
  stress_breakdown: { title: '精神崩溃', icon: '🧠', tone: 'critical' },
  major_branch: { title: '人生岔路口', icon: '🛤️', tone: 'critical' },
}

export interface StartSetup {
  profession?: ProfessionType
  identity?: StartingIdentity
  keptCardIds?: string[]
}

/* ============================================================
 * P3-B1-B3c：v3 候选平台运行链（隔离注入）
 *
 * 正式 App 不传 options，运行链固定为 v2；
 * 只有隔离的真实 Hook 测试会注入 v3 候选生态，且该模式：
 * - 不写入正式世界存档（自动保存与手动重试均被拒绝）；
 * - 不维护 v2 NPC 数组作为第二份经营数据（GameState.platformEcosystem 保持空壳）；
 * - 每次日结在完成后一次性提交 v3 生态。
 * ============================================================ */

/** 空壳 v2 生态：候选 v3 模式下 GameState 中的占位，不承载任何经营数据 */
function createEmptyPlatformEcosystem(): PlatformEcosystemState {
  return { npcs: [], leaderboards: [], rumors: [], interactions: [], memeTrends: [] }
}

/** 空 v3 生态：正式 v3 新局 / 无存局恢复时的起点 */
function createEmptyPlatformEcosystemV3(): PlatformEcosystemStateV3 {
  return {
    authors: [],
    books: [],
    leaderboards: [],
    interactions: [],
    rumors: [],
    memeTrends: [],
    legacyLeaderboards: [],
  }
}

/** 候选 v3 模式下把 GameState 里的 v2 平台生态置为空壳占位 */
function withCandidatePlatformPlaceholder(
  state: GameState,
  isCandidate: boolean,
): GameState {
  return isCandidate
    ? { ...state, platformEcosystem: createEmptyPlatformEcosystem() }
    : state
}

/** v3 候选运行链的注入参数（仅测试使用） */
export interface CandidatePlatformRuntimeV3 {
  /** 初始 v3 生态；日结不会修改该对象 */
  ecosystem: PlatformEcosystemStateV3
  /** 可选随机源；不提供时使用 Math.random（与正式 v2 一致） */
  rng?: () => number
  activeTargetPerPlatform?: number
  interactionRetentionLimit?: number
  rumorRetentionLimit?: number
  /**
   * 可选模拟函数；默认正式 v3 引擎。
   * 仅隔离测试用于注入非法模拟输出，验证失败保护；正式运行链不会设置。
   */
  simulate?: (input: PlatformDailyInputV3) => PlatformDailyResultV3
}

export interface UseGameOptions {
  /** 仅在隔离测试中提供；提供即切换到 v3 候选运行链 */
  candidatePlatformRuntimeV3?: CandidatePlatformRuntimeV3
  /**
   * 候选 v3 运行链的启动结果（纯内存注入，仅隔离测试使用）。
   *
   * 提供后启动完全不再读取存储；不提供时改为走只读启动入口
   * （`runWorldBootSyncReadOnly`），仍不进入 W1-C 迁移闸门。
   * 两者都不可用时由只读解析给出阻断结果（如 no_world / registry_error），
   * 绝不回落到正式 v2 启动（`runWorldBootSync`）。
   */
  candidateBootV3?: WorldBootResult
}

/** 失败日结的运行态记录（不进入 GameState、不写入存档） */
export interface PlatformDailyFailure {
  day: number
  reason: PlatformDailyFailureReason
  issues: string[]
}

/** 生成一局新人生的唯一 ID（与既有 restart 流程保持一致） */
function createRunId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 候选 v3 运行链对世界生命周期操作的统一拒绝文案（P3-B1-B3c）。
 *
 * 候选隔离运行只验证日结与生态，不需要（也不允许）实现世界生命周期：
 * 拒绝必须发生在清保存请求、删除存档、写入存档、消耗携带卡、发放遗产
 * 与改变会话身份之前。正式 v2 运行链不受影响。
 */
const CANDIDATE_LIFECYCLE_REJECT =
  '候选 v3 运行链不执行世界生命周期操作（P3-B1-B3c）'

/** 复用现有新局计算：初始状态 + 遗产开局效果 */
function buildNewGameOpening(
  setup: StartSetup | undefined,
  legacy: LegacyProfile,
): ReturnType<typeof applyLegacyOpeningEffects> {
  const base = computeStartState(setup, legacy)
  return applyLegacyOpeningEffects(base, legacy.lastRunSummary)
}

/** 构造新局初始日志（消耗模块级 logIdSeed） */
function createNewGameLogs(
  opening: ReturnType<typeof applyLegacyOpeningEffects>,
): LogEntry[] {
  return [
    {
      id: logIdSeed++,
      day: 1,
      slot: 'morning',
      kind: 'system',
      text: '毕业两个月试用期开始，你的自由职业生存挑战正式启动。',
    },
    ...opening.result.logs.map((l) => ({
      id: logIdSeed++,
      day: 1,
      slot: 'morning' as const,
      kind: l.kind,
      text: l.text,
    })),
  ]
}

/** 构造新局 opening 事件（消耗模块级 eventIdSeed） */
function createNewGamePendingEvent(
  opening: ReturnType<typeof applyLegacyOpeningEffects>,
): GameEvent | null {
  const popup = opening.result.popup
  if (!popup) return null
  return {
    id: eventIdSeed++,
    type: 'major_branch',
    title: popup.title,
    icon: '🌀',
    tone: popup.tone,
    text: popup.text,
    effects: popup.effects,
  }
}

/** 游戏启动状态
 *
 *  - new_game：正常新局（无存档）
 *  - restored：成功恢复已有存档
 *  - corrupted：存档损坏
 *  - incompatible：存档版本不兼容
 *  - read_error：存档读取失败
 *  - already_settled：runId 已在遗产中结算，不得作为进行中局恢复
 */
export type BootStatus =
  | 'new_game'
  | 'restored'
  | 'corrupted'
  | 'incompatible'
  | 'read_error'
  | 'already_settled'
  // W1-D1 启动编排新增状态（均不开放可写游戏运行态）
  | 'migration_error'
  | 'world_registry_error'
  | 'no_world'
  | 'world_data_error'
  | 'world_transition'
  // P3-B1-B4 第二批：v3 权威世界数据异常（明确阻断，不静默回落 v2）
  | 'v3_blocked'

/** 运行时 v2 路径保持同步返回，v3 路径（Web Locks）返回 Promise */
export type MaybeAsync<T> = T | Promise<T>

/** 运行时存档链：v2 = 旧版权威数据；v3 = 升级 / 新建后的 v3 权威数据 */
export type RuntimeMode = 'v2' | 'v3'

/** 启动结果共享字段（v3 运行时数据只在 runtimeMode === 'v3' 时存在） */
interface BootMeta {
  runtimeMode?: RuntimeMode
  /** v3 当前提交版本（保存时作为 baseRevision 校验） */
  v3Revision?: number
  /** v3 权威记录登记的 runId（保存时作为 baseRunId 校验） */
  v3RunId?: string | null
  /** v3 平台生态（唯一权威来源，运行时与 GameState 分开放置） */
  platformEcosystemV3?: PlatformEcosystemStateV3 | null
}

/** 启动初始化结果（W1-D1：不再由旧单存档直接决定） */
type BootInit =
  | ({
      bootStatus: 'new_game'
      worldId: string
      legacyProfile: LegacyProfile
      worldBoot: WorldBootResult | null
    } & BootMeta)
  | ({
      bootStatus: 'restored'
      worldId: string
      legacyProfile: LegacyProfile
      save: GameSave
      chainState: {
        chain: EventChain | null
        stepId: string | null
        depth: number
        valid: boolean
        reason?: string
      }
      ending: Ending | null
      worldBoot: WorldBootResult | null
    } & BootMeta)
  | ({
      bootStatus: 'corrupted' | 'incompatible' | 'read_error' | 'already_settled'
      error: string
    } & BootMeta)
  | ({
      bootStatus:
        | 'migration_error'
        | 'world_registry_error'
        | 'no_world'
        | 'world_data_error'
        | 'world_transition'
        | 'v3_blocked'
      error?: string
      worldBoot: WorldBootResult | null
    } & BootMeta)

/** 根据存档中的事件链状态重建运行时事件链
 *
 *  返回值中 valid=true 表示 chainId 和 stepId 都匹配，可以安全恢复。
 *  valid=false 表示配置不存在或步骤不匹配，调用方应采用降级策略。
 *
 *  @internal 导出仅用于单元测试
 */
export function restoreEventChainState(
  savedChainId: string | null,
  savedStepId: string | null,
  savedDepth: number,
): {
  chain: EventChain | null
  stepId: string | null
  depth: number
  valid: boolean
  reason?: string
} {
  if (!savedChainId) {
    return { chain: null, stepId: null, depth: 0, valid: true }
  }

  const chain = EVENT_CHAINS[savedChainId] ?? null
  if (!chain) {
    return {
      chain: null,
      stepId: null,
      depth: 0,
      valid: false,
      reason: `事件链配置不存在: ${savedChainId}`,
    }
  }

  if (!savedStepId) {
    return {
      chain: null,
      stepId: null,
      depth: 0,
      valid: false,
      reason: `事件链 ${savedChainId} 缺少 stepId`,
    }
  }

  const stepExists = chain.steps.some((s) => s.stepId === savedStepId)
  if (!stepExists) {
    return {
      chain: null,
      stepId: null,
      depth: 0,
      valid: false,
      reason: `事件链 ${savedChainId} 中找不到步骤 ${savedStepId}`,
    }
  }

  return {
    chain,
    stepId: savedStepId,
    depth: savedDepth,
    valid: true,
  }
}


export function useGame(initialSetup?: StartSetup, options?: UseGameOptions) {
  const [startSetup, setStartSetup] = useState<StartSetup | undefined>(initialSetup)
  const [bootVersion, setBootVersion] = useState(0)

  // ====== P3-B1-B3c：候选 v3 运行链接入点 ======
  // 只在挂载时读取一次注入参数：正式 App 不传，运行链固定为 v2。
  const candidateRuntimeRef = useRef<CandidatePlatformRuntimeV3 | null>(
    options?.candidatePlatformRuntimeV3 ?? null,
  )
  // 候选启动结果只读一次：注入值优先，缺省时由只读启动入口解析
  const candidateBootRef = useRef<WorldBootResult | null>(
    options?.candidateBootV3 ?? null,
  )
  // 候选 v3 隔离运行链（仅测试注入）：与正式 v3 运行链互斥
  const isCandidateV3 =
    candidateRuntimeRef.current !== null || candidateBootRef.current !== null
  // 失败日结的运行态记录：不写入 GameState，也不写入存档
  const [platformDailyFailure, setPlatformDailyFailure] =
    useState<PlatformDailyFailure | null>(null)

  // ====== 启动存档恢复 ======
  // 只在首次渲染时计算一次，决定是新局还是恢复存档
  const bootInit = useMemo<BootInit>(() => {
    // W1-D1：迁移闸门 → 只读索引探测 → 当前世界解析 → 存档/遗产只读探测
    // 不再直接读取旧单存档；所有结果均不开放可写游戏运行态。
    //
    // 候选 v3 隔离：绝不调用 runWorldBootSync（其迁移闸门会写存储）。
    // 只接受「显式注入的启动结果」或「只读启动入口」；两者都不产生可用世界时
    // 保持阻断状态（no_world / registry_error / world_data_error），不回落正式启动。
    if (isCandidateV3) {
      const boot = candidateBootRef.current ?? runWorldBootSyncReadOnly()
      switch (boot.status) {
        case 'new_game':
          // W1-D3-A：人生存档为空 + 当前世界主遗产有效，使用该世界遗产开启新生命
          return {
            bootStatus: 'new_game',
            worldId: boot.worldId,
            legacyProfile: boot.legacy.data,
            worldBoot: boot,
          }
        case 'restored':
          // W1-D3-B2：启动编排已完成严格 primary-only 校验与事件链/结局校验，
          // 这里只做数据映射，不读取任何旧全局遗产，也不产生写入。
          return {
            bootStatus: 'restored',
            worldId: boot.worldId,
            legacyProfile: boot.legacy.data,
            save: boot.save.data,
            chainState: {
              chain: boot.chainState.chain,
              stepId: boot.chainState.stepId,
              depth: boot.chainState.depth,
              valid: true,
            },
            ending: boot.ending,
            worldBoot: boot,
          }
        case 'migration_failed':
          return {
            bootStatus: 'migration_error',
            error: boot.error,
            worldBoot: boot,
          }
        case 'registry_error':
          return {
            bootStatus: 'world_registry_error',
            error: boot.error,
            worldBoot: boot,
          }
        case 'no_world':
          return { bootStatus: 'no_world', worldBoot: boot }
        case 'world_blocked':
          return {
            bootStatus: 'world_data_error',
            error: boot.error,
            worldBoot: boot,
          }
        case 'world_transition':
          return {
            bootStatus: 'world_transition',
            error: '当前处于只读过渡状态，D3 完成前暂不开放游戏',
            worldBoot: boot,
          }
      }
    }

    // ====== P3-B1-B4 第二批：正式运行链按 v3 权威分流 ======
    // 1) 已有 v3 权威的世界：只读 v3 主档与 v3 独占遗产，异常直接阻断；
    // 2) 没有 v3 权威的世界：走既有 v2 启动链（含 W1-C 迁移闸门与升级入口）。
    const v3Boot: V3BootResult = resolveV3Boot()
    if (v3Boot.status === 'v3_restored') {
      const v3Save = v3Boot.save
      // GameState 中不承载 v3 生态：运行态使用空壳占位，v3 生态单独保存
      const runtimeSave: GameSave = {
        ...v3Save,
        schemaVersion: SAVE_SCHEMA_VERSION,
        state: {
          ...v3Save.state,
          platformEcosystem: createEmptyPlatformEcosystem(),
        },
      }
      return {
        bootStatus: 'restored',
        worldId: v3Boot.worldId,
        legacyProfile: v3Boot.legacy,
        save: runtimeSave,
        chainState: {
          chain: v3Boot.chainState.chain,
          stepId: v3Boot.chainState.stepId,
          depth: v3Boot.chainState.depth,
          valid: true,
        },
        ending: v3Boot.ending,
        worldBoot: null,
        runtimeMode: 'v3',
        v3Revision: v3Boot.revision,
        v3RunId: v3Boot.runId,
        platformEcosystemV3: v3Save.state.platformEcosystem,
      }
    }
    if (v3Boot.status === 'v3_new_game') {
      // 重开时消耗的携带卡还没被新局存档接收（旧局已清理、首份存档未提交）：
      // 并回可携带卡列表，玩家再次进入新局时仍能拿到卡，不会因关闭页面丢卡。
      const pendingCards = v3Boot.pendingCarryCardIds
      const legacyWithPending =
        pendingCards.length > 0
          ? {
              ...v3Boot.legacy,
              keptCardIds: Array.from(
                new Set([...v3Boot.legacy.keptCardIds, ...pendingCards]),
              ),
            }
          : v3Boot.legacy
      return {
        bootStatus: 'new_game',
        worldId: v3Boot.worldId,
        legacyProfile: legacyWithPending,
        worldBoot: null,
        runtimeMode: 'v3',
        v3Revision: v3Boot.revision,
        v3RunId: null,
        platformEcosystemV3: createEmptyPlatformEcosystemV3(),
      }
    }
    if (v3Boot.status === 'v3_blocked' || v3Boot.status === 'v3_index_error') {
      return {
        bootStatus: 'v3_blocked',
        error: v3Boot.error,
        worldBoot: null,
      }
    }

    const boot = runWorldBootSync()

    switch (boot.status) {
      case 'new_game':
        return {
          bootStatus: 'new_game',
          worldId: boot.worldId,
          legacyProfile: boot.legacy.data,
          worldBoot: boot,
          runtimeMode: 'v2',
        }
      case 'restored':
        return {
          bootStatus: 'restored',
          worldId: boot.worldId,
          legacyProfile: boot.legacy.data,
          save: boot.save.data,
          chainState: {
            chain: boot.chainState.chain,
            stepId: boot.chainState.stepId,
            depth: boot.chainState.depth,
            valid: true,
          },
          ending: boot.ending,
          worldBoot: boot,
          runtimeMode: 'v2',
        }
      case 'migration_failed':
        return {
          bootStatus: 'migration_error',
          error: boot.error,
          worldBoot: boot,
        }
      case 'registry_error':
        return {
          bootStatus: 'world_registry_error',
          error: boot.error,
          worldBoot: boot,
        }
      case 'no_world':
        return { bootStatus: 'no_world', worldBoot: boot }
      case 'world_blocked':
        return {
          bootStatus: 'world_data_error',
          error: boot.error,
          worldBoot: boot,
        }
      case 'world_transition':
        return {
          bootStatus: 'world_transition',
          error: '当前处于只读过渡状态，D3 完成前暂不开放游戏',
          worldBoot: boot,
        }
    }
  }, [bootVersion, isCandidateV3]) // 仅在首次渲染或显式刷新启动时执行

  // 运行时存档链：正式 v3 / 正式 v2 / 候选（仅测试）
  const isV3Runtime =
    !isCandidateV3 && bootInit.runtimeMode === 'v3' &&
    (bootInit.bootStatus === 'new_game' || bootInit.bootStatus === 'restored')
  // 平台模拟引擎种类：正式 v3 与候选 v3 共用已验收的 v3 引擎，正式 v2 使用 v2 引擎
  const platformRuntimeKind: PlatformRuntimeKind =
    isCandidateV3 || isV3Runtime ? 'candidate-v3' : 'v2'
  // GameState.platformEcosystem 是否只保留空壳占位（v3 生态单独持有，避免第二份经营数据）
  const needsPlatformPlaceholder = isCandidateV3 || isV3Runtime
  // v3 平台生态：正式 v3 与候选 v3 下都是唯一权威来源（正式 v2 模式恒为 null）
  const [platformEcosystemV3, setPlatformEcosystemV3] =
    useState<PlatformEcosystemStateV3 | null>(
      () =>
        candidateRuntimeRef.current?.ecosystem ??
        bootInit.platformEcosystemV3 ??
        null,
    )
  // v3 提交版本与 runId（保存时作为锁内校验基线）
  const v3RevisionRef = useRef<number>(bootInit.v3Revision ?? 0)
  const v3RunIdRef = useRef<string | null>(bootInit.v3RunId ?? null)
  // v3 保存串行化：同一页面同一时刻只有一个提交在途
  const v3SaveInFlightRef = useRef(false)

  // 遗产来源：正常启动（new_game / restored）一律使用当前世界启动探测得到的遗产。
  // 阻断状态不进入游戏，运行时占位使用默认构造函数，
  // 不再从旧全局 legacy key 读取并混入当前世界。
  const [legacyProfile, setLegacyProfile] = useState<LegacyProfile>(() => {
    if (bootInit.bootStatus === 'new_game') return bootInit.legacyProfile
    if (bootInit.bootStatus === 'restored') return bootInit.legacyProfile
    return createDefaultLegacyProfile()
  })

  // 新局初始状态（仅在 bootStatus 为 new_game 时使用）
  const newGameInit = useMemo(() => {
    if (bootInit.bootStatus !== 'new_game') return null
    return buildNewGameOpening(startSetup, legacyProfile)
  }, [bootInit.bootStatus, startSetup, legacyProfile])

  // ====== 状态初始化 ======
  const [state, setState] = useState<GameState>(() => {
    const initial = ((): GameState => {
      if (bootInit.bootStatus === 'restored') {
        return bootInit.save.state
      }
      if (newGameInit) {
        return newGameInit.state
      }
      // 异常状态：使用默认初始状态作为占位，实际由错误弹窗覆盖
      const s = computeStartState(undefined, legacyProfile)
      return applyLegacyOpeningEffects(s, legacyProfile.lastRunSummary).state
    })()
    // 候选 v3 模式：v2 NPC 数组不参与运行，置为空壳，避免形成第二份经营数据
    return withCandidatePlatformPlaceholder(initial, needsPlatformPlaceholder)
  })

  const [logs, setLogs] = useState<LogEntry[]>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.save.logs
    }
    if (newGameInit) {
      return createNewGameLogs(newGameInit)
    }
    // 异常状态占位
    return [
      { id: logIdSeed++, day: 1, slot: 'morning', kind: 'system', text: '存档读取异常' },
    ]
  })

  const [pendingEvent, setPendingEvent] = useState<GameEvent | null>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.save.pendingEvent
    }
    if (newGameInit) {
      return createNewGamePendingEvent(newGameInit)
    }
    return null
  })

  // 结局运行态
  const [ending, setEnding] = useState<Ending | null>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.ending ?? null
    }
    return null
  })

  // 本局唯一标识，用于遗产结算幂等保护
  const [runId, setRunId] = useState<string>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.save.runId
    }
    if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
    return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  })

  // 启动状态
  const [bootStatus, setBootStatus] = useState<BootStatus>(bootInit.bootStatus)

  // ====== 运行时世界会话身份（W1-D3-A） ======
  // worldId 标识当前世界；sessionId 标识当前世界中的一局人生（仅运行时，不写入 GameSave）
  const [worldId, setWorldId] = useState<string | null>(
    bootInit.bootStatus === 'new_game' || bootInit.bootStatus === 'restored'
      ? bootInit.worldId
      : null,
  )
  const [sessionId, setSessionId] = useState<string | null>(() =>
    bootInit.bootStatus === 'new_game' || bootInit.bootStatus === 'restored'
      ? createSessionId()
      : null,
  )
  // 当前有效身份：每次渲染同步，供写入前二次校验
  // identityInvalidatedRef 为 true 时强制为 null，防止刷新期间旧状态被写回
  const identityInvalidatedRef = useRef(false)
  const currentIdentityRef = useRef<SaveRequestIdentity | null>(null)
  currentIdentityRef.current = identityInvalidatedRef.current
    ? null
    : worldId && sessionId
      ? { worldId, sessionId, runId }
      : null
  // 本次渲染捕获的身份：所有保存请求必须携带它；旧闭包只能携带旧身份
  const requestIdentity = currentIdentityRef.current
  // 最新 runId（供不依赖 runId 的 effect 读取，避免重启时误触发身份重建）
  const runIdRef = useRef(runId)
  runIdRef.current = runId

  // ====== 生命周期代次（W1-D3-B1） ======
  // 每次身份建立或失效（刷新启动、重开、结算、错误恢复）都递增。
  // 旧闭包在调用时携带的是旧代次，必须在任何破坏性操作前拒绝，
  // 用于区分“结算后无会话的合法重新开始”与“刷新前捕获的旧回调”。
  const [lifecycleEpoch, setLifecycleEpoch] = useState(0)
  const lifecycleEpochRef = useRef(0)
  const bumpLifecycleEpoch = useCallback(() => {
    lifecycleEpochRef.current += 1
    setLifecycleEpoch(lifecycleEpochRef.current)
  }, [])

  // 自动保存门控与待保存请求（提前声明，供 refreshWorldBoot 同步作废使用）
  const autoSaveEnabledRef = useRef(false)
  const saveRequestedRef = useRef<SaveRequestIdentity | null>(null)

  // 启动状态与最新一次启动解析保持同步（仅在显式刷新启动时变化）
  useEffect(() => {
    setBootStatus(bootInit.bootStatus)
  }, [bootInit])

  /** 重新解析启动状态：清空 D1 启动缓存并重新执行启动编排
   *
   *  W1-D3-A 修复：刷新必须“同步”作废旧会话身份，不能等 React effect：
   *  - 关闭自动保存；
   *  - 清空待处理保存请求；
   *  - currentIdentityRef 立即置 null；
   *  - 运行时 sessionId 立即作废。
   *  新身份只在新的启动解析完成后由 effect 建立。
   */
  const refreshWorldBoot = useCallback(() => {
    identityInvalidatedRef.current = true
    autoSaveEnabledRef.current = false
    saveRequestedRef.current = null
    currentIdentityRef.current = null
    setSessionId(null)
    setWorldId(null)
    // 仅清空内存中的启动缓存，不触碰存储。候选 v3 刷新后仍只走
    // 「注入的启动结果 / 只读启动入口」，不会进入 W1-C 迁移闸门。
    resetWorldBoot()
    // 同步推进代次：刷新前创建的 restart / dismissSaveError 闭包立即失效
    bumpLifecycleEpoch()
    setBootVersion((v) => v + 1)
  }, [bumpLifecycleEpoch])

  /**
   * 校验一次破坏性操作（restart / dismissSaveError）的调用上下文。
   *
   * 必须在任何删除、写入或 setState 之前调用；返回 null 表示允许，
   * 否则返回拒绝原因。判定只使用“调用时”的实时身份与“渲染时”捕获的身份，
   * 不读取最新快照来伪装旧请求。
   */
  const guardDestructiveMutation = useCallback(
    (capturedEpoch: number): string | null => {
      // 1) 代次必须一致：刷新 / 重开 / 结算之后，旧闭包一律失效
      if (capturedEpoch !== lifecycleEpochRef.current) {
        return '当前世界会话已失效，已拒绝旧会话操作（W1-D3-B1）'
      }
      // 2) 刷新窗口内身份被同步作废，禁止任何破坏性操作
      if (identityInvalidatedRef.current) {
        return '当前世界会话已失效，已拒绝旧会话操作（W1-D3-B1）'
      }
      const live = currentIdentityRef.current
      // 3) 存在有效会话时，闭包捕获的身份必须与当前身份完全一致
      if (live !== null && !isSameSaveIdentity(requestIdentity, live)) {
        return '当前世界会话已失效，已拒绝旧会话操作（W1-D3-B1）'
      }
      // 4) 没有有效会话时，只允许来自“无会话渲染”的合法调用
      //    （例如结算后等待开始下一轮人生）；旧会话闭包必然携带非空身份
      if (live === null && requestIdentity !== null) {
        return '当前世界会话已失效，已拒绝旧会话操作（W1-D3-B1）'
      }
      return null
    },
    [requestIdentity],
  )

  // 世界创建（D2）：受控 API，不改动启动门禁，不开放正常游戏状态
  const [worldCreationResult, setWorldCreationResult] =
    useState<WorldCreationResult | null>(null)
  const [worldCreationRunning, setWorldCreationRunning] = useState(false)

  const createWorld = useCallback(
    async (options: WorldCreationOptions = {}) => {
      // 候选 v3：在任何创建写入之前拒绝（不新建世界、不改登记、不刷新启动）
      if (isCandidateV3) {
        return {
          status: 'blocked',
          code: 'not_eligible',
          error: CANDIDATE_LIFECYCLE_REJECT,
        }
      }
      setWorldCreationRunning(true)
      try {
        const result = await runWorldCreationAsync(options)
        setWorldCreationResult(result)
        if (result.status === 'created') {
          refreshWorldBoot()
        }
        return result
      } finally {
        setWorldCreationRunning(false)
      }
    },
    [refreshWorldBoot, isCandidateV3],
  )

  // 结算同步锁：防止同一事件循环中的重复调用（如双击）
  const settleLockRef = useRef(false)

  // 事件链运行态
  const [currentChain, setCurrentChain] = useState<EventChain | null>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.chainState.chain
    }
    return null
  })
  const [currentStepId, setCurrentStepId] = useState<string | null>(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.chainState.stepId
    }
    return null
  })
  const [stepDepth, setStepDepth] = useState(() => {
    if (bootInit.bootStatus === 'restored') {
      return bootInit.chainState.depth
    }
    return 0
  })

  // ====== 自动保存 ======
  // 自动保存是否已启用（生命周期门控）：仅在游戏有效进行中为 true
  // 初始为 false，由启动恢复 / 新局创建逻辑显式启用
  // （autoSaveEnabledRef / saveRequestedRef 已在身份区提前声明，供刷新同步作废）
  // 连续失败计数：连续 3 次失败后暂停自动保存
  const saveFailCountRef = useRef(0)
  // 最近一次保存错误信息
  const lastSaveErrorRef = useRef<string | null>(null)
  // 保存状态（暴露给 UI 展示）
  const [saveStatus, setSaveStatus] = useState<'idle' | 'success' | 'error' | 'paused'>('idle')
  // 最近一次保存失败的玩家可读说明（Web Locks 不可用等必须明确告知）
  const [saveErrorMessage, setSaveErrorMessage] = useState<string | null>(null)

  /** v3 保存失败的玩家可读说明（不隐藏原因，不伪装成已保存） */
  const describeV3SaveFailure = (result: V3SaveCommitResult): string => {
    if (result.status === 'stale') {
      return `另一个标签页已提交更新的存档，本页改动未写入（${result.error}）。刷新页面可获取最新进度。`
    }
    if (result.status === 'success') return ''
    switch (result.reason) {
      case 'locks_unavailable':
        return '当前浏览器不支持 Web Locks，v3 存档未保存。请更换浏览器或关闭隐私模式后重试。'
      case 'lock_held':
        return '另一个标签页正在保存 v3 存档，本次保存未执行；稍后可手动重试。'
      case 'not_authority':
        return '当前世界不是 v3 权威世界，已拒绝写入 v3 存档。'
      case 'authority_corrupted':
      case 'authority_incompatible':
      case 'authority_read_error':
        return `v3 校验信息不可用，保存未执行：${result.error}`
      case 'invalid_save':
        return `v3 存档校验未通过，保存未执行：${result.error}`
      default:
        return `v3 保存失败（${result.step}）：${result.error}`
    }
  }

  /**
   * 记录一次待保存请求。
   *
   * 必须传入“请求产生时”捕获的身份，禁止在此处读取当前身份，
   * 否则旧会话的延迟回调会被伪装成新会话请求。
   */
  const requestAutoSave = useCallback((identity: SaveRequestIdentity | null) => {
    if (!identity) return
    saveRequestedRef.current = identity
  }, [])

  /** 组装完整存档快照（从当前所有 React state + 模块级种子变量构建）
   *
   *  使用 ref 保存最新构建函数，避免 useCallback 闭包捕获旧状态。
   *  在 useEffect 和 retrySave 中均通过 ref 调用，确保总是读取最新状态。
   */
  const snapshotBuilderRef = useRef<() => GameSave | GameSaveV3>(
    () => ({}) as GameSave,
  )
  snapshotBuilderRef.current = (): GameSave | GameSaveV3 => {
    const shared = {
      gameVersion: GAME_VERSION,
      savedAt: Date.now(),
      runId,
      logs,
      eventChain: {
        chainId: currentChain?.id ?? null,
        stepId: currentStepId,
        stepDepth,
      },
      pendingEvent,
      endingId: ending?.id ?? null,
      logIdSeed,
      eventIdSeed,
    }
    if (isV3Runtime) {
      // v3 存档：平台生态取 v3 权威来源（GameState 里只有空壳占位）
      return {
        ...shared,
        schemaVersion: CANDIDATE_V3_SCHEMA_VERSION,
        state: {
          ...state,
          platformEcosystem: platformEcosystemV3 ?? createEmptyPlatformEcosystemV3(),
        },
      } as GameSaveV3
    }
    return { ...shared, schemaVersion: SAVE_SCHEMA_VERSION, state }
  }

  /**
   * 执行一次 v3 保存（自动保存与手动重试共用）。
   *
   * 同一页面同一时刻只允许一次提交在途；真正的互斥与版本校验由
   * `commitV3Save` 在同一把 Web Locks 内完成。
   */
  const runV3Commit = useCallback(
    async (
      identity: SaveRequestIdentity,
      snapshot: GameSaveV3,
    ): Promise<{ status: 'success' | 'error'; error?: string }> => {
      if (v3SaveInFlightRef.current) {
        return { status: 'error', error: '上一次 v3 保存尚未完成，本次已跳过' }
      }
      v3SaveInFlightRef.current = true
      try {
        const result = await commitV3Save(identity.worldId, snapshot, {
          baseRevision: v3RevisionRef.current,
          baseRunId: v3RunIdRef.current,
          runId: identity.runId,
        })
        if (result.status === 'success') {
          v3RevisionRef.current = result.revision
          v3RunIdRef.current = snapshot.runId
          return { status: 'success' }
        }
        return { status: 'error', error: describeV3SaveFailure(result) }
      } finally {
        v3SaveInFlightRef.current = false
      }
    },
    [],
  )

  // 提交后统一保存：在 React 状态提交后组装完整快照并写入
  // - 一次渲染提交只进行一次保存，同一动作的多个状态更新自然合并
  // - 所有状态均为最新提交值，不从旧闭包读取
  // - 请求必须携带产生时的世界会话身份，写入前二次校验
  // - 连续失败 3 次后进入暂停状态，不再自动重试，保留待保存标记供手动重试
  useEffect(() => {
    // 门 0（P3-B1-B3c）：候选 v3 运行链不得写入正式存档键
    if (isCandidateV3) {
      saveRequestedRef.current = null
      return
    }
    // 门 1：是否有保存请求
    const request = saveRequestedRef.current
    if (!request) return
    // 门 2：自动保存是否已启用（生命周期门控）
    if (!autoSaveEnabledRef.current) {
      saveRequestedRef.current = null
      return
    }
    // 门 3：自动保存是否因连续失败而暂停
    //    暂停期间不清空请求标记（保留"有待保存变更"的状态），
    //    玩家手动重试时会保存最新快照
    if (saveFailCountRef.current >= 3) {
      return
    }
    // 门 4：请求身份必须仍是当前有效身份；不一致直接丢弃，不计作保存失败
    if (!isSameSaveIdentity(request, currentIdentityRef.current)) {
      saveRequestedRef.current = null
      return
    }

    saveRequestedRef.current = null

    const snapshot = snapshotBuilderRef.current()
    // 门 5：实际调用写入接口前再次核对身份与 runId
    if (
      !isSameSaveIdentity(request, currentIdentityRef.current) ||
      snapshot.runId !== request.runId
    ) {
      return
    }

    // v3：同一把排他锁内提交；在途时保留待保存标记，提交结束后重跑本 effect
    if (isV3Runtime) {
      if (v3SaveInFlightRef.current) {
        saveRequestedRef.current = request
        return
      }
      void (async () => {
        const result = await runV3Commit(request, snapshot as GameSaveV3)
        if (result.status === 'success') {
          saveFailCountRef.current = 0
          lastSaveErrorRef.current = null
          setSaveErrorMessage(null)
          setSaveStatus('success')
          return
        }
        saveFailCountRef.current++
        lastSaveErrorRef.current = result.error ?? 'v3 保存失败'
        setSaveErrorMessage(lastSaveErrorRef.current)
        if (saveFailCountRef.current >= 3) {
          setSaveStatus('paused')
          saveRequestedRef.current = request
        } else {
          setSaveStatus('error')
        }
      })()
      return
    }

    const result = writeWorldSave(request.worldId, snapshot as GameSave)

    if (result.status === 'error') {
      saveFailCountRef.current++
      lastSaveErrorRef.current = result.error
      setSaveErrorMessage(result.error)
      if (saveFailCountRef.current >= 3) {
        setSaveStatus('paused')
        // 进入暂停状态后，恢复待保存标记（沿用原请求身份）
        saveRequestedRef.current = request
      } else {
        setSaveStatus('error')
      }
    } else {
      saveFailCountRef.current = 0
      lastSaveErrorRef.current = null
      setSaveErrorMessage(null)
      setSaveStatus('success')
    }
  })

  /** 手动重试保存（用于失败暂停后的手动恢复）
   *
   *  清零失败计数，解除暂停，使用当前最新状态立即同步保存。
   *  返回本次保存结果供 UI 展示。
   */
  const retrySave = useCallback((): MaybeAsync<{
    status: 'success' | 'error'
    error?: string
  }> => {
    // P3-B1-B3c：候选 v3 运行链不写正式存档，手动重试同样拒绝
    if (isCandidateV3) {
      return { status: 'error', error: '候选运行链不写入正式存档' }
    }
    const identity = currentIdentityRef.current
    if (!autoSaveEnabledRef.current || !identity) {
      return { status: 'error', error: '当前状态不允许保存' }
    }
    // 清零失败计数，解除暂停
    saveFailCountRef.current = 0
    // 清除待保存标记（本次手动保存就是最新的）
    saveRequestedRef.current = null
    // 使用 snapshotBuilderRef 确保读取最新状态（不依赖闭包）
    const snapshot = snapshotBuilderRef.current()
    // 写入前二次校验身份与 runId
    if (
      !isSameSaveIdentity(identity, currentIdentityRef.current) ||
      snapshot.runId !== identity.runId
    ) {
      return { status: 'error', error: '当前世界会话已失效，已丢弃本次保存' }
    }

    if (isV3Runtime) {
      return (async () => {
        const v3Result = await runV3Commit(identity, snapshot as GameSaveV3)
        if (v3Result.status === 'error') {
          saveFailCountRef.current = 1
          lastSaveErrorRef.current = v3Result.error ?? 'v3 保存失败'
          setSaveErrorMessage(lastSaveErrorRef.current)
          setSaveStatus('error')
          return v3Result
        }
        lastSaveErrorRef.current = null
        setSaveErrorMessage(null)
        setSaveStatus('success')
        return { status: 'success' as const }
      })()
    }

    const result = writeWorldSave(identity.worldId, snapshot as GameSave)
    if (result.status === 'error') {
      saveFailCountRef.current = 1
      lastSaveErrorRef.current = result.error
      setSaveErrorMessage(result.error)
      setSaveStatus('error')
      return { status: 'error', error: result.error }
    }
    lastSaveErrorRef.current = null
    setSaveErrorMessage(null)
    setSaveStatus('success')
    return { status: 'success' }
  }, [isCandidateV3, isV3Runtime, runV3Commit])


  /** 新建 v3 世界：独立创建路径（不写任何 v2 主档 / 遗产 / 旧版登记） */
  const createWorldV3 = useCallback(
    async (
      options: { worldName?: string } = {},
    ): Promise<
      | { status: 'created'; worldId: string; warnings: string[] }
      | { status: 'blocked'; reason: string; error: string }
    > => {
      if (isCandidateV3) {
        return { status: 'blocked', reason: 'not_eligible', error: CANDIDATE_LIFECYCLE_REJECT }
      }
      setWorldCreationRunning(true)
      try {
        const result = await createV3WorldRuntime(options)
        if (result.status === 'created') refreshWorldBoot()
        return result
      } finally {
        setWorldCreationRunning(false)
      }
    },
    [refreshWorldBoot, isCandidateV3],
  )

  /**
   * 升级一个旧世界为 v3。
   *
   * 先把待保存的 v2 改动落盘，再 commitV3 + 回读校验；
   * 只有回读成功才刷新启动，此后该世界才启用 v3 日结与 v3 保存。
   */
  const upgradeWorld = useCallback(
    async (
      targetWorldId?: string,
    ): Promise<
      | { status: 'upgraded' | 'already_v3'; worldId: string; revision: number; warnings: string[] }
      | { status: 'blocked'; worldId?: string; step?: string; reason: string; error: string }
    > => {
      const id = targetWorldId ?? worldId
      if (isCandidateV3) {
        return { status: 'blocked', reason: 'not_eligible', error: CANDIDATE_LIFECYCLE_REJECT }
      }
      if (!id) {
        return { status: 'blocked', reason: 'no_world', error: '当前没有可升级的世界' }
      }
      if (saveStatus === 'error' || saveStatus === 'paused') {
        const retried = await retrySave()
        if (retried.status !== 'success') {
          return {
            status: 'blocked',
            worldId: id,
            reason: 'pending_save',
            error: `当前世界存档尚未保存成功，已取消升级：${retried.error ?? '未知原因'}`,
          }
        }
      }
      const result = await upgradeWorldToV3(id)
      if (result.status === 'blocked') return result
      refreshWorldBoot()
      return result
    },
    [worldId, isCandidateV3, saveStatus, retrySave, refreshWorldBoot],
  )

  /**
   * 回退一个已升级世界到 v2 冻结备份。
   *
   * 调用方必须先取得玩家确认：回退会丢失该世界后续的 v3 进度。
   */
  const rollbackWorld = useCallback(
    async (
      targetWorldId?: string,
    ): Promise<
      | { status: 'restored'; lostDays: number | null; warnings: string[] }
      | { status: 'blocked'; reason: string; error: string }
    > => {
      const id = targetWorldId ?? worldId
      if (isCandidateV3) {
        return { status: 'blocked', reason: 'not_eligible', error: CANDIDATE_LIFECYCLE_REJECT }
      }
      if (!id) {
        return { status: 'blocked', reason: 'no_world', error: '当前没有可回退的世界' }
      }
      const result = await restoreV2Backup(id)
      if (result.status !== 'restored') {
        return { status: 'blocked', reason: 'restore_failed', error: result.error }
      }
      // 回退后该世界重新由旧版存档提供权威数据：恢复旧版当前世界指针
      setCurrentWorld(id)
      await setCurrentWorldV3(null)
      refreshWorldBoot()
      return { status: 'restored', lostDays: result.lostDays, warnings: result.warnings }
    },
    [worldId, isCandidateV3, refreshWorldBoot],
  )

  /**
   * 切换当前世界。
   *
   * 旧版世界写旧版索引；已升级世界写 v3 索引的当前指针（同一把排他锁）。
   * 切换前必须确保当前改动已落盘，失败则取消切换。
   */
  const switchWorld = useCallback(
    async (
      targetWorldId: string,
    ): Promise<{ status: 'ok'; source: 'v3' | 'v2' } | { status: 'blocked'; error: string }> => {
      if (isCandidateV3) {
        return { status: 'blocked', error: CANDIDATE_LIFECYCLE_REJECT }
      }
      if (saveStatus === 'error' || saveStatus === 'paused') {
        const retried = await retrySave()
        if (retried.status !== 'success') {
          return {
            status: 'blocked',
            error: `当前世界存档尚未保存成功，已取消切换：${retried.error ?? '未知原因'}`,
          }
        }
      }
      const selected = await selectRuntimeWorld(targetWorldId)
      if (selected.status === 'blocked') {
        return { status: 'blocked', error: selected.error }
      }
      refreshWorldBoot()
      return { status: 'ok', source: selected.source }
    },
    [isCandidateV3, saveStatus, retrySave, refreshWorldBoot],
  )

  // 启动解析变化时重建运行时身份：
  // - 首次挂载：身份与运行态已由 useState 初始化，不重复建立（兼容 StrictMode 二次 effect）；
  // - 每次 refresh 后（bootInit 对象变化）：无论 worldId 是否相同，都必须使用全新 sessionId；
  // - restored（W1-D3-B2）：完整应用存档生命周期状态；
  // - new_game（W1-D4）：世界切换后必须完整重置为“目标世界自己的新局”，不得残留旧世界运行态；
  // - 非正常启动：保持无有效身份；
  // - 刷新期间旧身份已在 refreshWorldBoot 中同步作废，这里只负责建立新身份。
  const appliedBootRef = useRef<BootInit | null>(null)
  useEffect(() => {
    if (appliedBootRef.current === bootInit) return
    const previous = appliedBootRef.current
    appliedBootRef.current = bootInit

    // W1-D3-B2：恢复结果完整应用到运行时。
    // 首次挂载同样执行，以覆盖模块级 ID 种子等非 React 状态；
    // 重复设置相同引用由 React 自动跳过，不产生额外写入。
    if (bootInit.bootStatus === 'restored') {
      const save = bootInit.save
      logIdSeed = save.logIdSeed
      eventIdSeed = save.eventIdSeed
      // 候选 v3 / 正式 v3：存档里的 v2 平台生态不进入运行态
      setState(withCandidatePlatformPlaceholder(save.state, needsPlatformPlaceholder))
      setLogs(save.logs)
      setPendingEvent(save.pendingEvent)
      setEnding(bootInit.ending)
      setCurrentChain(bootInit.chainState.chain)
      setCurrentStepId(bootInit.chainState.stepId)
      setStepDepth(bootInit.chainState.depth)
      setRunId(save.runId)
      setLegacyProfile(bootInit.legacyProfile)
      // v3 运行时：以启动解析到的提交版本 / runId 作为后续保存的校验基线
      if (bootInit.runtimeMode === 'v3') {
        v3RevisionRef.current = bootInit.v3Revision ?? 0
        v3RunIdRef.current = bootInit.v3RunId ?? save.runId
        setPlatformEcosystemV3(
          bootInit.platformEcosystemV3 ?? createEmptyPlatformEcosystemV3(),
        )
      } else {
        // 切回 v2 世界时不得沿用上一世界残留的 v3 生态
        setPlatformEcosystemV3(
          isCandidateV3 ? (candidateRuntimeRef.current?.ecosystem ?? null) : null,
        )
      }
      settleLockRef.current = false
      saveFailCountRef.current = 0
      lastSaveErrorRef.current = null
      setSaveStatus('idle')
    }

    // 首次挂载：保留 useState 初始化的身份
    if (previous === null) {
      identityInvalidatedRef.current = false
      return
    }

    saveRequestedRef.current = null
    autoSaveEnabledRef.current = false

    // W1-D4：切换到“无人生存档”的世界时，必须完整重建目标世界的新局运行态。
    // 使用 bootInit 中目标世界自己的 legacyProfile，禁止沿用旧世界的状态、日志、
    // 事件链、结局、runId 或遗产；自动保存保持关闭，等待目标世界 restart() 后启用。
    if (bootInit.bootStatus === 'new_game') {
      const opening = buildNewGameOpening(undefined, bootInit.legacyProfile)
      logIdSeed = 1
      eventIdSeed = 1
      setStartSetup(undefined)
      setState(withCandidatePlatformPlaceholder(opening.state, needsPlatformPlaceholder))
      setLogs(createNewGameLogs(opening))
      setPendingEvent(createNewGamePendingEvent(opening))
      setEnding(null)
      setCurrentChain(null)
      setCurrentStepId(null)
      setStepDepth(0)
      setLegacyProfile(bootInit.legacyProfile)
      // v3 新局：尚无进行中的存局，提交版本沿用权威记录，runId 为空
      if (bootInit.runtimeMode === 'v3') {
        v3RevisionRef.current = bootInit.v3Revision ?? 0
        v3RunIdRef.current = null
        setPlatformEcosystemV3(createEmptyPlatformEcosystemV3())
      } else {
        setPlatformEcosystemV3(
          isCandidateV3 ? (candidateRuntimeRef.current?.ecosystem ?? null) : null,
        )
      }
      settleLockRef.current = false
      saveFailCountRef.current = 0
      lastSaveErrorRef.current = null
      setSaveStatus('idle')
    }

    if (
      bootInit.bootStatus === 'new_game' ||
      bootInit.bootStatus === 'restored'
    ) {
      const nextSessionId = createSessionId()
      // new_game 必须是目标世界的新局身份，不能沿用旧世界的 runId
      const nextRunId =
        bootInit.bootStatus === 'restored'
          ? bootInit.save.runId
          : bootInit.bootStatus === 'new_game'
            ? createRunId()
            : runIdRef.current
      if (bootInit.bootStatus === 'new_game') {
        setRunId(nextRunId)
      }
      setWorldId(bootInit.worldId)
      setSessionId(nextSessionId)
      currentIdentityRef.current = {
        worldId: bootInit.worldId,
        sessionId: nextSessionId,
        runId: nextRunId,
      }
    } else {
      setWorldId(null)
      setSessionId(null)
      currentIdentityRef.current = null
    }
    identityInvalidatedRef.current = false
  }, [bootInit])

  // 恢复成功后启用自动保存（此时身份与校验均已完成；不产生首次保存请求，
  // 首次恢复本身不写入任何存档）。
  useEffect(() => {
    if (bootInit.bootStatus === 'restored') {
      autoSaveEnabledRef.current = true
    }
  }, [bootInit])

  /** 重新开始一局（可更换开局身份与携带卡牌）
   *
   *  会删除旧的本局存档，避免新局被旧存档覆盖。
   */
  /**
   * 持久化成功后的新局运行态提交（v2 / v3 共用，纯同步）。
   *
   * 调用前必须已完成：旧存档清理、携带卡消耗、初始状态计算。
   */
  const commitNewRun = useCallback(
    (
      nextSetup: StartSetup | undefined,
      nextState: GameState,
      opening: ReturnType<typeof applyLegacyOpeningEffects>['result'],
      consumed: LegacyProfile | null,
    ): { status: 'started' } => {
      if (consumed !== null) setLegacyProfile(consumed)

      // 3. 持久化成功（或无需消耗），提交新局状态
      logIdSeed = 1
      eventIdSeed = 1
      setStartSetup(nextSetup)
      setBootStatus('new_game')
      setState(withCandidatePlatformPlaceholder(nextState, needsPlatformPlaceholder))
      setLogs([
        {
          id: logIdSeed++,
          day: 1,
          slot: 'morning',
          kind: 'system',
          text: (() => {
            const professionName: Record<ProfessionType, string> = {
              WRITER: '网文作家',
              UP_HOST: 'UP主',
              FILM_CREATOR: '影视创作者',
            }
            const parts: string[] = ['新的一局开始']
            if (nextSetup?.profession) {
              parts.push(`职业：${professionName[nextSetup.profession]}`)
            }
            if (nextSetup?.identity) {
              parts.push(`身份：${nextSetup.identity.name}`)
            }
            return parts.length > 1
              ? `${parts.join('，')}。`
              : '新的一局开始。这次，你想活出怎样的人生？'
          })(),
        },
        ...opening.logs.map((l) => ({
          id: logIdSeed++,
          day: 1,
          slot: 'morning' as const,
          kind: l.kind,
          text: l.text,
        })),
      ])
      setPendingEvent(
        opening.popup
          ? {
              id: eventIdSeed++,
              type: 'major_branch' as const,
              title: opening.popup.title,
              icon: '🌀',
              tone: opening.popup.tone,
              text: opening.popup.text,
              effects: opening.popup.effects,
            }
          : null,
      )
      setEnding(null)
      setCurrentChain(null)
      setCurrentStepId(null)
      setStepDepth(0)

      // 4. 生成新的 runId 与 sessionId，并立即生效
      const newRunId = createRunId()
      const newSessionId = createSessionId()
      const nextIdentity: SaveRequestIdentity = {
        worldId: worldId as string,
        sessionId: newSessionId,
        runId: newRunId,
      }
      // 先让新会话身份立即生效，再允许产生新的自动存档请求
      currentIdentityRef.current = nextIdentity
      setSessionId(newSessionId)
      setRunId(newRunId)
      // v3 新局：平台生态从空开始（旧局的 v3 生态不进入新局）
      if (isV3Runtime) setPlatformEcosystemV3(createEmptyPlatformEcosystemV3())
      settleLockRef.current = false

      // 5. 启用自动保存并请求首次保存（请求携带新会话身份）
      //    新局数据（初始状态、开局日志、opening popup、新 runId）已全部就绪，
      //    在本次渲染提交后统一写入当前世界存档，确保画面与存档一致。
      autoSaveEnabledRef.current = true
      saveFailCountRef.current = 0
      requestAutoSave(nextIdentity)

      // W1-D3-B1：新人生已建立，推进代次使刷新前 / 上一局的旧闭包全部失效
      bumpLifecycleEpoch()

      return { status: 'started' }
    },
    [worldId, requestAutoSave, bumpLifecycleEpoch, isV3Runtime],
  )

  const restart = useCallback(
    (
      setup?: StartSetup,
    ): MaybeAsync<{ status: 'started' } | { status: 'save_error'; error: string }> => {
      // P3-B1-B3c：候选 v3 运行链不支持世界生命周期操作。
      // 拒绝早于 guard、清请求、删除存档、消耗携带卡与生成新 runId。
      if (isCandidateV3) {
        return { status: 'save_error', error: CANDIDATE_LIFECYCLE_REJECT }
      }

      // W1-D3-B1：任何删除 / 写入 / 运行时状态变更之前先校验会话上下文
      const guardError = guardDestructiveMutation(lifecycleEpoch)
      if (guardError) {
        return { status: 'save_error', error: guardError }
      }

      const nextSetup = setup ?? startSetup

      // W1-D3-A：新人生必须绑定当前世界身份
      if (!worldId) {
        return {
          status: 'save_error',
          error: '当前没有可用的世界身份，无法开始新人生（W1-D3）',
        }
      }

      // W1-D1 过渡门禁：非正常启动状态禁止触发旧存档删除与新局写入
      if (
        bootInit.bootStatus !== 'new_game' &&
        bootInit.bootStatus !== 'restored'
      ) {
        return {
          status: 'save_error',
          error: '当前启动状态不允许开始新人生（W1-D1 过渡门禁）',
        }
      }

      // 0. 作废旧会话待保存请求
      saveRequestedRef.current = null

      // 1. 先计算新局初始状态（纯计算，不提交 React state）
      const fresh = computeStartState(nextSetup, legacyProfile)
      const { state: nextState, result: opening } = applyLegacyOpeningEffects(
        fresh,
        legacyProfile.lastRunSummary,
      )

      const needConsume = legacyProfile.keptCardIds.length > 0

      // 2a. v2：同步删除旧存档 + 消耗携带卡
      if (!isV3Runtime) {
        const delResult = deleteWorldSave(worldId)
        if (delResult.status === 'error') {
          return { status: 'save_error', error: `删除旧存档失败：${delResult.error}` }
        }
        let consumed: LegacyProfile | null = null
        if (needConsume) {
          const nextLegacy = { ...legacyProfile, keptCardIds: [] }
          const saveResult = writeWorldLegacy(worldId, nextLegacy)
          if (saveResult.status === 'error') {
            // 写入失败：不提交新局，不改变 runId，不更新内存遗产档案
            return { status: 'save_error', error: saveResult.error }
          }
          consumed = nextLegacy
        }
        return commitNewRun(nextSetup, nextState, opening, consumed)
      }

      // 2b. v3：重开是整单操作——同一把排他锁内先核对 worldId / runId / 提交版本，
      //     再提交遗产（消耗携带卡）与清档。任一失败都不提交新局运行态，旧存档仍可恢复。
      return (async () => {
        const consumedLegacy: LegacyProfile | null = needConsume
          ? { ...legacyProfile, keptCardIds: [] }
          : null
        const op = await restartV3Run(worldId, {
          baseRevision: v3RevisionRef.current,
          baseRunId: v3RunIdRef.current,
          legacy: consumedLegacy,
          // 本局实际接收的携带卡：登记为新局待接收卡，旧局已清理也不会因关闭页面丢卡
          carryCardIds: nextSetup?.keptCardIds ?? [],
        })
        if (op.status === 'stale') {
          return {
            status: 'save_error' as const,
            error: '另一个标签页已提交更新的存档，已拒绝重开；请刷新页面后重试',
          }
        }
        if (op.status === 'blocked') {
          return {
            status: 'save_error' as const,
            error:
              op.step === 'legacy_stage'
                ? `写入候选遗产失败：${op.error}`
                : `清除旧存局失败：${op.error}`,
          }
        }
        v3RevisionRef.current = op.revision
        v3RunIdRef.current = null
        return commitNewRun(nextSetup, nextState, opening, consumedLegacy)
      })()
    },
    [
      startSetup,
      legacyProfile,
      worldId,
      commitNewRun,
      guardDestructiveMutation,
      lifecycleEpoch,
      isCandidateV3,
      isV3Runtime,
      bootInit.bootStatus,
    ],
  )

  /** 从存档异常状态安全进入新局流程
   *
   *  删除旧存档并将启动状态切换为 new_game。
   *  删除失败时保留原异常状态和原始存档，不切换 bootStatus。
   *  不重置游戏内容——调用方应随后引导玩家完成正常的新局设置流程。
   *  用于 corrupted / incompatible / read_error / already_settled 等异常状态。
   */
  const dismissSaveError = useCallback((): MaybeAsync<
    | { status: 'ok' }
    | { status: 'error'; error: string }
  > => {
    // P3-B1-B3c：候选 v3 运行链不支持世界生命周期操作。
    // 拒绝早于 guard、清请求、删除存档与 bootStatus 变更。
    if (isCandidateV3) {
      return { status: 'error', error: CANDIDATE_LIFECYCLE_REJECT }
    }

    // W1-D3-B1：删除世界存档前先校验会话上下文
    const guardError = guardDestructiveMutation(lifecycleEpoch)
    if (guardError) {
      return { status: 'error', error: guardError }
    }

    // W1-D1 过渡门禁：新的启动状态不允许通过该入口删除任何旧存档
    if (
      bootInit.bootStatus !== 'new_game' &&
      bootInit.bootStatus !== 'restored' &&
      bootInit.bootStatus !== 'corrupted' &&
      bootInit.bootStatus !== 'incompatible' &&
      bootInit.bootStatus !== 'read_error' &&
      bootInit.bootStatus !== 'already_settled'
    ) {
      return {
        status: 'error',
        error: '当前启动状态不允许删除存档（W1-D1 过渡门禁）',
      }
    }

    // W1-D3-A：恢复入口只允许删除当前世界存档，且必须确认世界身份
    if (!worldId) {
      return {
        status: 'error',
        error: '当前没有可用的世界身份，无法处理存档（W1-D3）',
      }
    }

    saveRequestedRef.current = null
    const finishDismiss = (): { status: 'ok' } => {
      // 删除成功：切换为 new_game，重置 ID 种子
      setBootStatus('new_game')
      logIdSeed = 1
      eventIdSeed = 1
      // W1-D3-B1：错误恢复改变了运行阶段，旧闭包必须失效
      bumpLifecycleEpoch()
      return { status: 'ok' }
    }
    if (isV3Runtime) {
      // v3：提交「无进行中存局」，再清理残留；失败保留原异常状态
      return (async () => {
        const cleared = await clearV3Save(worldId as string, v3RevisionRef.current)
        if (cleared.status !== 'success') {
          return { status: 'error' as const, error: cleared.error }
        }
        v3RevisionRef.current = cleared.revision
        v3RunIdRef.current = null
        return finishDismiss()
      })()
    }
    const delResult = deleteWorldSave(worldId)
    if (delResult.status === 'error') {
      // 删除失败：保留原异常状态和原始存档，不切换 bootStatus
      return { status: 'error', error: delResult.error }
    }
    return finishDismiss()
  }, [
    worldId,
    guardDestructiveMutation,
    lifecycleEpoch,
    bumpLifecycleEpoch,
    isCandidateV3,
    isV3Runtime,
  ])

  /** 结算本局结局到遗产档案
   * 返回结算结果，供调用方决定是否推进界面。
   */
  const settleEnding = useCallback(
    (
      carriedCardId: string | null,
    ): MaybeAsync<
      | { status: 'settled' }
      | { status: 'already_settled' }
      | { status: 'save_error'; error: string }
      | { status: 'no_ending' }
      | { status: 'in_progress' }
    > => {
      // P3-B1-B3c：候选 v3 运行链不支持世界生命周期操作。
      // 拒绝早于结局判定、清请求、发放遗产与关闭自动保存。
      if (isCandidateV3) {
        return { status: 'save_error', error: CANDIDATE_LIFECYCLE_REJECT }
      }

      // W1-D1 过渡门禁：禁止在非正常启动状态下结算并写入旧遗产
      if (
        bootInit.bootStatus !== 'new_game' &&
        bootInit.bootStatus !== 'restored'
      ) {
        return {
          status: 'save_error',
          error: '当前启动状态不允许结算（W1-D1 过渡门禁）',
        }
      }

      // W1-D3-A：结算必须绑定当前世界与有效会话
      if (
        !worldId ||
        !isSameSaveIdentity(requestIdentity, currentIdentityRef.current)
      ) {
        return {
          status: 'save_error',
          error: '当前世界会话已失效，无法结算（W1-D3）',
        }
      }

      if (!ending) return { status: 'no_ending' }
      if (settleLockRef.current) return { status: 'in_progress' }

      // 关闭自动保存并清除待处理请求：结算期间及结算后都不应再写入本局存档
      autoSaveEnabledRef.current = false
      saveRequestedRef.current = null

      // 立即加锁：同步防重入，不依赖 React state 更新
      settleLockRef.current = true

      const result = settleLegacy(
        legacyProfile,
        ending,
        runId,
        carriedCardId,
        state.unlockedMemes,
        state.newUnlockedAchievementIds,
        state,
      )

      const commitSettlement = (profile: LegacyProfile) => {
        // 写入成功：更新内存遗产档案，关闭弹窗，切换到 new_game 以便进入下一局设置
        setLegacyProfile(profile)
        setEnding(null)
        setBootStatus('new_game')
      }
      const finishSettledRun = (
        status: 'settled' | 'already_settled',
      ): { status: 'settled' } | { status: 'already_settled' } => {
        // 作废当前会话并清除其待保存请求
        currentIdentityRef.current = null
        setSessionId(null)
        saveRequestedRef.current = null
        // W1-D3-B1：结算结束推进代次，旧 restart / dismissSaveError 闭包立即失效
        bumpLifecycleEpoch()
        return { status }
      }

      if (result.status === 'already_settled') {
        // 已经结算过：关闭弹窗，保持锁定（直到新局启动）
        // 切换为 new_game 允许玩家进入下一局设置界面（收益不会重复发放，由 settleLegacy 幂等保证）
        setEnding(null)
        setBootStatus('new_game')
        // 清理当前世界的残留人生存档（失败不影响，靠 settledRunIds 兜底）
        if (!isV3Runtime) {
          deleteWorldSave(worldId)
          return finishSettledRun('already_settled')
        }
        return (async () => {
          const cleared = await clearV3Save(worldId, v3RevisionRef.current)
          if (cleared.status === 'success') {
            v3RevisionRef.current = cleared.revision
            v3RunIdRef.current = null
          }
          return finishSettledRun('already_settled')
        })()
      }

      // v2：同步写入旧版遗产，然后删除本局存档
      if (!isV3Runtime) {
        const saveResult = writeWorldLegacy(worldId, result.profile)
        if (saveResult.status === 'error') {
          // 写入失败：释放锁（允许重试），不更新内存，不关闭弹窗，不切换 bootStatus
          settleLockRef.current = false
          return { status: 'save_error', error: saveResult.error }
        }
        commitSettlement(result.profile)
        const delResult = deleteWorldSave(worldId)
        if (delResult.status === 'error') {
          console.warn('[settle] 当前世界存档删除失败，已通过 settledRunIds 防止重复结算:', delResult.error)
        }
        return finishSettledRun('settled')
      }

      // v3：结算是整单操作——同一把排他锁内先核对 worldId / runId / 提交版本，
      // 再提交遗产（发放回响、记录已结算）与清档。
      // 遗产提交是幂等的：重试不会重复发放；清档失败时旧存局仍可恢复，可再次结算。
      return (async () => {
        const op = await settleV3Run(worldId, {
          baseRevision: v3RevisionRef.current,
          baseRunId: runId,
          legacy: result.profile,
        })
        if (op.status === 'stale') {
          settleLockRef.current = false
          return {
            status: 'save_error' as const,
            error: '另一个标签页已提交更新的存档，已拒绝结算；请刷新页面后重试',
          }
        }
        if (op.status === 'blocked') {
          settleLockRef.current = false
          return { status: 'save_error' as const, error: op.error }
        }
        v3RevisionRef.current = op.revision
        v3RunIdRef.current = null
        commitSettlement(result.profile)
        return finishSettledRun('settled')
      })()
    },
    [
      ending,
      legacyProfile,
      runId,
      state,
      worldId,
      requestIdentity,
      bumpLifecycleEpoch,
      isCandidateV3,
      isV3Runtime,
    ],
  )

  const log = useCallback(
    (day: number, slot: TimeSlot, kind: LogKind, text: string) => {
      // 在事件处理阶段分配 ID，避免在 setState updater 内修改模块级变量
      // Strict Mode 下 updater 可能双调用，副作用会导致 ID 异常递增
      const id = logIdSeed++
      setLogs((prev) => [...prev, { id, day, slot, kind, text }])
    },
    [],
  )

  const emitEvent = useCallback(
    (
      type: GameEventType,
      text: string,
      effects: string[],
      options?: EventPopupOption[],
    ) => {
      const meta = EVENT_META[type]
      setPendingEvent({
        id: eventIdSeed++,
        type,
        title: meta.title,
        icon: meta.icon,
        tone: meta.tone,
        text,
        effects,
        options,
      })
    },
    [],
  )

  const dismissEvent = useCallback(() => setPendingEvent(null), [])

  /** 启动一个网文事件链 */
  const startWriterEventChain = useCallback(
    (chainId: string, day: number, slot: TimeSlot) => {
      const chain = EVENT_CHAINS[chainId]
      if (!chain) return
      log(day, slot, 'system', `网文圈事件触发：${chain.title}。`)
      setCurrentChain(chain)
      setCurrentStepId(chain.steps[0].stepId)
      setStepDepth(0)

      // 标记同人衍生相关事件链已触发，避免单作品重复触发
      if (
        chainId === 'fanfiction_blowup' ||
        chainId === 'fanfiction_copyright' ||
        chainId === 'fanfiction_payback'
      ) {
        setState((prev) => {
          const projectIdx = prev.careerProjects.findIndex(
            (p): p is WriterProject =>
              isWriterProject(p) &&
              p.stage !== 'COMPLETED' &&
              p.stage !== 'ABANDONED',
          )
          if (projectIdx === -1) return prev
          const project = prev.careerProjects[projectIdx] as WriterProject
          const flags = { ...project.triggeredFanfictionChains }
          if (chainId === 'fanfiction_blowup') flags.blowup = true
          if (chainId === 'fanfiction_copyright') flags.copyright = true
          if (chainId === 'fanfiction_payback') flags.payback = true
          const nextProjects = [...prev.careerProjects]
          nextProjects[projectIdx] = { ...project, triggeredFanfictionChains: flags } as WriterProject
          return { ...prev, careerProjects: nextProjects }
        })
      }
    },
    [log],
  )

  /** 年度总结：选择继续写，进入下一年 */
  const continueToNextYear = useCallback(() => {
    if (!state.pendingYearSummary) return

    // 请求自动保存：跨越年度修改状态和日志
    requestAutoSave(requestIdentity)

    const summary = state.pendingYearSummary
    setState({
      ...state,
      pendingYearSummary: null,
      yearStartSnapshot: createYearStartSnapshot(state),
    })
    log(
      state.day,
      'morning',
      'celebrate',
      `第 ${summary.year + 1} 年开始，江湖仍在继续。`,
    )

    // C 阶段：根据上一年总结触发跨年开局事件链
    const openingChainId = determineYearOpeningChain(summary)
    if (openingChainId) {
      startWriterEventChain(openingChainId, state.day, 'morning')
    }
  }, [state, log, startWriterEventChain])

  /** 年度总结：选择封笔退休，触发结局结算 */
  const retireNow = useCallback(() => {
    if (!state.pendingYearSummary) return

    // 请求自动保存：结局状态需要写入存档
    requestAutoSave(requestIdentity)

    const finalEnding = resolveFinalEnding(state)
    setEnding(finalEnding)
    log(state.day, 'morning', 'celebrate', `结局解锁：${finalEnding.title}`)
  }, [state, log])

  /** 选择弹窗事件的内嵌选项（用于 stress_breakdown 等非事件链的一步选择） */
  const selectEventOption = useCallback(
    (index: number) => {
      if (!pendingEvent || !pendingEvent.options) return
      const option = pendingEvent.options[index]
      if (!option) return

      // 请求自动保存：事件选择会修改状态、日志并关闭弹窗
      requestAutoSave(requestIdentity)

      const maxE = computeMaxEnergy(state)
      const maxS = computeMaxStress(state)

      let newStats = state.stats
      let newInventory = state.inventory

      // 结算属性
      if (option.effects) {
        newStats = applyEffects(state.stats, option.effects as Partial<PlayerStats>, maxE, maxS)
      }
      // 授予卡牌
      let newInspirations = state.inspirations
      if (option.getCard) {
        const card = CARD_POOL[option.getCard]
        if (card) {
          newInventory = [...newInventory, { ...card }]
          log(
            state.day,
            state.slot,
            'gain',
            `获得灵感卡牌【${card.name}】（${card.quality}·${card.genre}）。`,
          )
        }
        // 崩溃式吐槽文同时掉落写作素材灵感
        if (option.getCard === 'card_breakdown_vomit') {
          const insp = INSPIRATION_BY_ID['insp_breakdown_vomit']
          if (insp && !newInspirations.some((i) => i.id === insp.id)) {
            newInspirations = [...newInspirations, insp]
            log(
              state.day,
              state.slot,
              'gain',
              `崩溃经历化作写作灵感【${insp.name}】。`,
            )
          }
        }
      }
      // 处理重大分支：改变地点 + 路线分数大幅偏移
      let newLocation = state.location
      let newEncounter = state.availableEncounter
      let newPathScores = state.pathScores
      if (option.setLocation) {
        newLocation = option.setLocation
        if (newLocation === 'hometown') {
          // 回老家后立即刷出返乡事件链，让玩家体验专属剧情
          newEncounter = 'hometown'
          newPathScores = bumpPathScore(newPathScores, 'HOMETOWN_KOL', 10)
          log(
            state.day,
            state.slot,
            'system',
            '你决定回老家。县城的人情世故与慢生活正在前方等待。',
          )
        } else {
          newPathScores = bumpPathScore(newPathScores, 'BIG_CITY_CREATOR', 10)
          log(
            state.day,
            state.slot,
            'system',
            '你选择留在大城市，继续这场自由职业的硬仗。',
          )
        }
      }

      // 写日志
      if (option.outcomeLog) {
        log(state.day, state.slot, 'event', option.outcomeLog)
      }

      // 关闭弹窗
      setPendingEvent(null)

      // 选完后做一次保险检测（理论上不会再次崩溃，均为大幅降压）
      checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)

      setState({
        ...state,
        location: newLocation,
        availableEncounter: newEncounter,
        pathScores: newPathScores,
        stats: newStats,
        inventory: newInventory,
        inspirations: newInspirations,
      })
    },
    [pendingEvent, state, log],
  )

  /** 触发现实的铁拳检测，返回新的 realityPunchTriggered */
  function maybeRealityPunch(
    consecutive: number,
    alreadyTriggered: boolean,
    day: number,
    slot: TimeSlot,
  ): boolean {
    if (
      consecutive >= REALITY_PUNCH_THRESHOLD &&
      !alreadyTriggered
    ) {
      log(
        day,
        slot,
        'system',
        `现实的铁拳：连续 ${REALITY_PUNCH_THRESHOLD} 天靠兼职生存，主业毫无进展。`,
      )
      emitEvent(
        'reality_punch',
        `连续 ${REALITY_PUNCH_THRESHOLD} 天靠兼职续命，主业进度为零。房租催缴、父母叹气、同行起飞……现实轻轻给了你一拳：要不要干脆去找份全职 996？`,
        ['触发败北预警：放弃幻想'],
      )
      return true
    }
    return alreadyTriggered
  }

  /** 压力崩溃检测（CK3 Level 3）：stress 达到上限时弹出 CK3 式应对事件三选项 */
  function checkStressBreakdown(
    stress: number,
    day: number,
    slot: TimeSlot,
    maxStress: number = STRESS_MAX,
  ) {
    // 派生上限可能因 trait 修正高于/低于 STRESS_MAX；以派生值为准
    if (stress < maxStress) return
    if (pendingEvent && pendingEvent.type === 'stress_breakdown') return // 已弹窗，避免重复

    log(
      day,
      slot,
      'system',
      `精神崩溃：压力值达到 ${stress}/${maxStress}，必须做出应对。`,
    )

    const options: EventPopupOption[] = [
      {
        text: 'A. 报复性消费（破财消灾）',
        effects: {
          savings: -1000,
          stress: -150,
        },
        outcomeLog: '应对崩溃：报复性消费 1000 元，压力 -150。购物车清空的瞬间，你感觉世界终于安静了。',
      },
      {
        text: 'B. 发疯写吐槽文 / 剪发泄视频（变素材）',
        effects: {
          stress: -100,
          health: -20,
        },
        getCard: 'card_breakdown_vomit',
        outcomeLog: '应对崩溃：一口气把崩溃写出来，压力 -100，健康 -20，获得【崩溃式吐槽文】史诗灵感卡。',
      },
      {
        text: 'C. 彻底沉沦（什么也不在乎了）',
        effects: {
          stress: -200,
          health: -50,
          familyApproval: -50,
        },
        outcomeLog: '应对崩溃：彻底沉沦了一天，压力 -200，健康 -50，父母 -50。手机被刷爆，父母的电话一个没接。',
      },
    ]

    emitEvent(
      'stress_breakdown',
      `压力值爆表（${stress}/${maxStress}）。你已经撑不下去了——必须立刻选一种方式应对这次精神崩溃。`,
      ['压力等级 3 · 精神崩溃', '必须选择应对方式'],
      options,
    )
  }

  /** 选择普通行动（社媒/父母/休息/消费/请假）。创作走 publishWork，兼职走专用入口。 */
  const chooseAction = useCallback(
    (action: ActionDef) => {
      if (state.actedThisSlot) return

      // 请假：消耗请假券，获得特殊状态
      if (action.type === 'leave') {
        if (state.leaveUsedToday) {
          log(state.day, state.slot, 'loss', '今天已经请过假了。')
          return
        }
        if (state.leaveTokens <= 0) {
          log(state.day, state.slot, 'loss', '请假券已用完，只能用普通休息恢复。')
          return
        }
        if (isActionDisabled(state, 'leave')) {
          log(state.day, state.slot, 'loss', '当前状态无法请假。')
          return
        }

        const maxE = computeMaxEnergy(state)
        const maxS = computeMaxStress(state)
        let newStats = applyEffects(state.stats, action.effects, maxE, maxS)
        let nextState: GameState = {
          ...state,
          stats: newStats,
          leaveTokens: state.leaveTokens - 1,
          leaveUsedToday: true,
          actedThisSlot: true,
        }

        switch (action.id) {
          case 'leave_probation':
            nextState = {
              ...nextState,
              waterModeActive: false,
              waterWordsUsedToday: WATER_WORDS_MAX_PER_DAY,
              draftsStoredToday: DRAFT_STORE_MAX_PER_DAY,
            }
            log(state.day, state.slot, 'info', '缓刑请假：本日禁止水字数与存稿。')
            break
          case 'leave_disappear':
            nextState = { ...nextState, leaveDelaySlots: 1 }
            log(state.day, state.slot, 'info', '失联请假：下一次作品更新将被延迟。')
            break
          case 'leave_water':
            if (nextState.waterWordsUsedToday < WATER_WORDS_MAX_PER_DAY) {
              nextState = { ...nextState, waterModeActive: true }
              log(state.day, state.slot, 'info', '休息放水：水字数模式已开启。')
            } else {
              log(state.day, state.slot, 'loss', '今日水字数次数已达上限。')
              return
            }
            break
          case 'leave_routine':
            nextState = { ...nextState, routineLeaveActive: true }
            log(state.day, state.slot, 'info', '例行假期：下一局爆更收益翻倍。')
            break
        }

        const parts = effectsToParts(action.effects)
        log(state.day, state.slot, 'info', `${action.label}：${parts}。`)
        // 请求自动保存：请假操作已完成所有校验，即将修改状态
        requestAutoSave(requestIdentity)
        setState(nextState)
        return
      }

      // 主动封笔隐退：直接触发财务自由结局
      if (action.id === 'retire_financial_freedom') {
        const ending = ENDINGS.find((e) => e.id === 'FINANCIAL_FREEDOM')
        if (ending) {
          log(
            state.day,
            state.slot,
            'celebrate',
            `你选择${action.label}，结束这一局网文生涯。`,
          )
          // 请求自动保存：主动隐退触发结局，即将修改状态
          requestAutoSave(requestIdentity)
          setEnding(ending)
        }
        return
      }

      if (
        action.type === 'work' ||
        action.type === 'parttime' ||
        action.type === 'subculture'
      ) {
        // 这些操作由专用函数处理，不由 chooseAction 执行
        return
      }
      // 特质禁用行动检查
      if (isActionDisabled(state, action.type)) {
        log(
          state.day,
          state.slot,
          'loss',
          `当前状态特质禁止执行此行动。`,
        )
        return
      }

      const maxE = computeMaxEnergy(state)
      const maxS = computeMaxStress(state)
      const extraLogs: string[] = []

      // 生活方式/公关/装备等二次分发：先校验是否可购买/升级，避免扣款后才发现重复
      if (action.id) {
        const housing = HOUSING_BY_ID[action.id]
        const item = LIFESTYLE_ITEM_BY_ID[action.id]
        if (housing) {
          if (state.housingId === housing.id) {
            log(
              state.day,
              state.slot,
              'loss',
              `你已经住在【${housing.name}】，无需再次租住。`,
            )
            return
          }
        } else if (item) {
          if (item.category === 'equipment' && state.ownedEquipmentIds.includes(item.id)) {
            log(
              state.day,
              state.slot,
              'loss',
              `你已经拥有【${item.name}】，无需重复购买。`,
            )
            return
          }
          if (item.category === 'insurance' && state.activeInsuranceIds.includes(item.id)) {
            log(
              state.day,
              state.slot,
              'loss',
              `【${item.name}】已在生效中。`,
            )
            return
          }
        }
      }

      let newStats = applyEffects(state.stats, action.effects, maxE, maxS)
      let nextState: GameState = { ...state, stats: newStats }

      // 生活方式/公关/装备等二次分发
      if (action.id) {
        const housing = HOUSING_BY_ID[action.id]
        const item = LIFESTYLE_ITEM_BY_ID[action.id]
        if (housing) {
          const cleaned = clearTraitCategory(
            state.activeTraits,
            'trait_housing_',
          )
          const { traits } = grantTrait(cleaned, housing.traitId!)
          nextState = {
            ...nextState,
            housingId: housing.id,
            activeTraits: traits,
          }
          extraLogs.push(`迁入【${housing.name}】，月租 ${housing.monthlyCost} 元`)
        } else if (item) {
          let nextTraits = state.activeTraits
          let nextOwned = state.ownedEquipmentIds
          let nextInsurances = state.activeInsuranceIds

          if (item.traitId) {
            if (item.replacesCategory) {
              const prefix =
                item.category === 'insurance'
                  ? 'trait_insurance_'
                  : 'trait_housing_'
              nextTraits = clearTraitCategory(nextTraits, prefix)
            }
            const granted = grantTrait(nextTraits, item.traitId)
            nextTraits = granted.traits
          }

          if (item.category === 'equipment') {
            nextOwned = [...nextOwned, item.id]
          } else if (item.category === 'insurance') {
            nextInsurances = [...nextInsurances, item.id]
          } else if (item.category === 'pr') {
            const project = findActiveWriterProject(state)
            if (project) {
              let wp = { ...project }
              if (item.id === 'pr_silver_alliance') {
                wp.metrics = {
                  ...wp.metrics,
                  currentHype: clampTo(wp.metrics.currentHype + 25, 0, 100),
                }
                wp.readerMood = clampTo(wp.readerMood + 5, -100, 100)
                extraLogs.push('自费白银盟：作品热度暴涨，读者情绪回暖')
              } else if (item.id === 'pr_gold_alliance') {
                wp.metrics = {
                  ...wp.metrics,
                  currentHype: clampTo(wp.metrics.currentHype + 60, 0, 100),
                }
                wp.readerMood = clampTo(wp.readerMood + 10, -100, 100)
                extraLogs.push('自费黄金盟：全站瞩目，热度拉满')
              } else if (item.id === 'pr_crisis_control') {
                wp.stats = {
                  ...wp.stats,
                  bugOrControversy: Math.max(
                    0,
                    wp.stats.bugOrControversy - 20,
                  ),
                }
                wp.readerMood = clampTo(wp.readerMood + 10, -100, 100)
                extraLogs.push('危机公关：负面舆论被压下，读者情绪回升')
              }
              nextState.careerProjects = state.careerProjects.map((p) =>
                p.id === wp.id ? wp : p,
              )
            }
          }

          nextState = {
            ...nextState,
            activeTraits: nextTraits,
            ownedEquipmentIds: nextOwned,
            activeInsuranceIds: nextInsurances,
          }
          extraLogs.push(`获得生活增益：${item.name}`)
        }
      }

      const newPathScores = updatePathScores(
        state.pathScores,
        action.type,
        state.location,
      )
      const baseParts = effectsToParts(action.effects)
      const logText = [baseParts, ...extraLogs]
        .filter((s) => s.length > 0)
        .join('，')
      log(state.day, state.slot, 'info', `${action.label}：${logText}。`)

      // 请求自动保存：普通行动已完成所有校验，即将修改状态
      requestAutoSave(requestIdentity)
      setState({
        ...nextState,
        pathScores: newPathScores,
        actedThisSlot: true,
      })
    },
    [state, log],
  )

  /** 发布作品：可放入 1 张灵感卡牌，触发 70/30 赌博转化 */
  const publishWork = useCallback(
    (cardIndex: number | null) => {
      if (state.actedThisSlot) return
      if (state.partTimeLock) return // 兼职压榨后当天无法创作
      // 特质禁用行动检查
      if (isActionDisabled(state, 'work')) {
        log(
          state.day,
          state.slot,
          'loss',
          `当前状态特质禁止执行此行动。`,
        )
        return
      }

      // 请求自动保存：发布作品会修改状态和日志
      requestAutoSave(requestIdentity)

      const maxE = computeMaxEnergy(state)
      const maxS = computeMaxStress(state)
      const workAction = ACTIONS.find((a) => a.type === 'work')!
      const base = workAction.effects
      let newStats = applyEffects(state.stats, base, maxE, maxS)
      let newInventory = state.inventory
      let kind: LogKind = 'info'
      let msg = `${workAction.label}：${effectsToParts(base)}。`

      if (cardIndex !== null && state.inventory[cardIndex]) {
        const card = state.inventory[cardIndex]
        newInventory = state.inventory.filter((_, i) => i !== cardIndex)
        const viralRate = card.viralRate ?? CREATION_VIRAL_RATE
        const viral = Math.random() < viralRate
        if (viral) {
          // 大爆特爆：粉丝·影响力 ×3（额外 +2 倍），叠加流量收益
          const extraFans = (base.fans ?? 0) * 2
          const extraInfluence = (base.influence ?? 0) * 2
          newStats = applyEffects(
            newStats,
            {
              fans: extraFans,
              influence: extraInfluence,
              savings: VIRAL_BONUS_SAVINGS,
            },
            maxE,
            maxS,
          )
          // 黑色幽默代价：某些社会观察类素材爆火会刺痛家人
          if (card.familyApprovalCost) {
            newStats = applyEffects(
              newStats,
              { familyApproval: -card.familyApprovalCost },
              maxE,
              maxS,
            )
          }
          kind = 'celebrate'
          const costText = card.familyApprovalCost
            ? `，父母满意度 -${card.familyApprovalCost}`
            : ''
          msg = `🎉 大爆特爆！放入灵感卡牌【${card.name}】，作品引爆全场：粉丝 +${(base.fans ?? 0) + extraFans}，影响力 +${(base.influence ?? 0) + extraInfluence}，流量收益 +${VIRAL_BONUS_SAVINGS}${costText}！`
        } else {
          // 平平无奇：卡牌消耗，按正常收益结算
          kind = 'loss'
          msg = `平平无奇：放入灵感卡牌【${card.name}】，但读者不买账，按正常收益结算，卡牌已消耗。`
        }
      }

      const newPathScores = updatePathScores(state.pathScores, 'work', state.location)

      log(state.day, state.slot, kind, msg)
      setState({
        ...state,
        stats: newStats,
        inventory: newInventory,
        pathScores: newPathScores,
        actedThisSlot: true,
        workedToday: true,
        consecutivePartTimeDays: 0,
      })
    },
    [state, log],
  )

  /* ============== CareerEngine：网络作家 ============== */

  /** 查找当前第一个进行中的网文项目 */
  const getActiveWriterProject = useCallback((): WriterProject | null => {
    return (
      (state.careerProjects.find(
        (p): p is WriterProject =>
          isWriterProject(p) && p.stage !== 'COMPLETED' && p.stage !== 'ABANDONED',
      ) as WriterProject | undefined) ?? null
    )
  }, [state.careerProjects])

  /** 开一本新小说 */
  const startWriterProject = useCallback(
    (input?: {
      platformId?: import('../types/platform').NovelPlatformId
      draft?: import('../types/career').BookCreationDraft
    }) => {
      const platformId =
        input?.platformId ?? OPEN_PLATFORM_LIST[0]?.id ?? 'ZHONGDIAN'
      if (state.actedThisSlot || !isPlatformOpen(platformId)) return

      // 请求自动保存：开新书修改状态和日志
      requestAutoSave(requestIdentity)

      const project = createWriterProject({
        day: state.day,
        platformId,
        draft: input?.draft,
        state,
        authorProfile: state.authorProfile,
      })
      // 启用发表流程的平台都建立 publication；简介留空也保留草稿通道，
      // 避免落回旧式「写作直接增加公开字数」。
      if (supportsDraftPublication(platformId)) {
        project.publication = {
          synopsis: input?.draft?.synopsis?.trim().slice(0, 300) ?? '',
          draftWords: 0,
          draftQuality: 0,
        }
      }
      // 如果新书使用了新笔名，同步更新作者档案
      const penName = input?.draft?.penName ?? state.authorProfile.penName
      const nextAuthorProfile =
        penName !== state.authorProfile.penName
          ? { ...state.authorProfile, penName }
          : state.authorProfile
      setState({
        ...state,
        authorProfile: nextAuthorProfile,
        careerProjects: [...state.careerProjects, project],
        actedThisSlot: true,
        workedToday: true,
        consecutivePartTimeDays: 0,
      })
      log(
        state.day,
        state.slot,
        'system',
        `新书立项：${project.title}（${PLATFORMS[platformId].name}），复杂度 ${Math.round(project.complexity.score)} / 掌控力 ${Math.round(project.executionCapacity)} / 生长曲线 ${project.growthCurve}。`,
      )
    },
    [state, log],
  )

  /** 对当前进行中的小说执行一个写作策略动作 */
  const chooseWritingSpecialty = (id: WritingSpecialtyId) => {
    const authorProfile = learnWritingSpecialty(state.authorProfile, id)
    if (authorProfile === state.authorProfile) return
    requestAutoSave(requestIdentity)
    setState({ ...state, authorProfile })
  }

  const publishActiveWriterDraft = () => {
    const project = getActiveWriterProject()
    if (!project) return
    const next = submitOrPublishWriterDraft(project, state.day)
    if (next === project) return

    requestAutoSave(requestIdentity)
    setState({
      ...state,
      careerProjects: state.careerProjects.map((entry) => entry.id === project.id ? next : entry),
    })
    log(state.day, state.slot, 'info', next.publication?.review
      ? `《${next.title}》首章已提交审核，预计第 ${next.publication.review.dueDay} 天出结果。`
      : `《${next.title}》第 ${next.totalChapters} 章已发布。`)
    if (!project.signed && next.signed) log(state.day, state.slot, 'info', `《${next.title}》已签约。`)
    if (next.dayLaunched !== project.dayLaunched) log(state.day, state.slot, 'info', `《${next.title}》已上架。`)
  }

  const applyWriterStrategy = useCallback(
    (actionId: string) => {
      if (state.actedThisSlot) return

      // 请求自动保存：写作策略修改状态和日志
      requestAutoSave(requestIdentity)

      const project = getActiveWriterProject()
      if (!project) {
        log(state.day, state.slot, 'loss', '当前没有进行中的小说，先去“开新书”。')
        return
      }

      const action = WRITER_ACTION_BY_ID[actionId]
      if (!action) return
      const phases = Array.isArray(action.phaseRequired) ? action.phaseRequired : [action.phaseRequired]
      if (!phases.includes(project.phase)) return

      const maxE = computeMaxEnergy(state)
      const maxS = computeMaxStress(state)

      // 精力/压力预检查（温和提示，不硬性禁止，保留“硬撑”可能性）
      if (state.stats.energy + action.cost.energy < 0) {
        log(
          state.day,
          state.slot,
          'loss',
          `精力不足以执行【${action.name}】，建议先休息。`,
        )
        return
      }

      const result = applyWriterAction(project, action, state.day, undefined, undefined, state)
      const newStats = applyEffects(
        state.stats,
        {
          energy: result.playerDelta.energy ?? 0,
          stress: result.playerDelta.stress ?? 0,
          savings: result.playerDelta.savings ?? 0,
        },
        maxE,
        maxS,
      )

      // 水字数模式：为本次写作追加字数与质量惩罚
      let finalProject = result.project as WriterProject
      let finalWaterModeActive = state.waterModeActive
      let finalWaterWordsUsedToday = state.waterWordsUsedToday
      if (finalWaterModeActive && action.strategy !== 'META') {
        finalProject = finalProject.publication
          ? addWriterDraft(finalProject, WATER_WORDS_BONUS, WATER_WORDS_QUALITY_PENALTY)
          : {
              ...finalProject,
              wordCount: finalProject.wordCount + WATER_WORDS_BONUS,
              dailyWordCount: finalProject.dailyWordCount + WATER_WORDS_BONUS,
              quality: clamp(finalProject.quality + WATER_WORDS_QUALITY_PENALTY),
          }
        finalWaterModeActive = false
        finalWaterWordsUsedToday += 1
        log(
          state.day,
          state.slot,
          'info',
          `水字数生效：额外 +${WATER_WORDS_BONUS} 字，质量 ${WATER_WORDS_QUALITY_PENALTY >= 0 ? '+' : ''}${WATER_WORDS_QUALITY_PENALTY}。`,
        )
      }

      // 例行假期加持：下一局爆更收益翻倍
      let finalRoutineLeaveActive = state.routineLeaveActive
      if (actionId === 'writer_burst' && state.routineLeaveActive) {
        finalProject = finalProject.publication
          ? addWriterDraft(finalProject, action.wordCountAdd)
          : {
              ...finalProject,
              wordCount: finalProject.wordCount + action.wordCountAdd,
              dailyWordCount: finalProject.dailyWordCount + action.wordCountAdd,
              metrics: {
                ...finalProject.metrics,
                currentHype: clampTo(
                  finalProject.metrics.currentHype + (action.effects.hypeBoost ?? 0),
                  0,
                  100,
                ),
              },
          }
        finalRoutineLeaveActive = false
        log(state.day, state.slot, 'celebrate', '例行假期加持：爆更收益翻倍！')
      }

      const newProjects = state.careerProjects.map((p) =>
        p.id === finalProject.id ? finalProject : p,
      )

      result.logs.forEach((text) => log(state.day, state.slot, 'info', text))

      // 检查是否有新解锁的江湖称号
      const projectedState: GameState = {
        ...state,
        stats: newStats,
        careerProjects: newProjects,
        waterModeActive: finalWaterModeActive,
        waterWordsUsedToday: finalWaterWordsUsedToday,
        routineLeaveActive: finalRoutineLeaveActive,
      }
      const { newTitleIds, nextTraits } = checkAuthorTitleUnlocks(
        projectedState,
        result.project as WriterProject,
      )
      if (newTitleIds.length > 0) {
        newTitleIds.forEach((id) => {
          const title = AUTHOR_TITLE_BY_ID[id]
          log(
            state.day,
            state.slot,
            'celebrate',
            `江湖称号解锁：【${title.name}】！${title.description}`,
          )
        })
      }

      setState({
        ...state,
        stats: newStats,
        careerProjects: newProjects,
        authorProfile: result.authorProfile ?? state.authorProfile,
        actedThisSlot: true,
        workedToday: true,
        consecutivePartTimeDays: 0,
        unlockedAuthorTitleIds: [...state.unlockedAuthorTitleIds, ...newTitleIds],
        activeTraits: nextTraits,
        waterModeActive: finalWaterModeActive,
        waterWordsUsedToday: finalWaterWordsUsedToday,
        routineLeaveActive: finalRoutineLeaveActive,
      })

      // 写作动作后检测网文圈事件
      const triggeredChainId = checkWriterEventTriggers(
        projectedState,
        state.day,
        state.slot,
        'after_action',
      )
      if (triggeredChainId) {
        startWriterEventChain(triggeredChainId, state.day, state.slot)
      }

      checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)
    },
    [state, log, getActiveWriterProject, startWriterEventChain],
  )

  /** 切换水字数模式（下次写作生效） */
  const enableWaterMode = useCallback(() => {
    if (state.actedThisSlot) {
      log(state.day, state.slot, 'loss', '本时段已行动，无法调整骚操作。')
      return
    }
    if (state.waterWordsUsedToday >= WATER_WORDS_MAX_PER_DAY) {
      log(state.day, state.slot, 'loss', '今日水字数次数已达上限。')
      return
    }

    // 请求自动保存：开关水字数模式都会修改状态
    requestAutoSave(requestIdentity)

    if (state.waterModeActive) {
      setState({ ...state, waterModeActive: false })
      log(state.day, state.slot, 'info', '已取消水字数模式。')
      return
    }
    setState({ ...state, waterModeActive: true })
    log(
      state.day,
      state.slot,
      'info',
      `水字数模式已开启：下次写作额外 +${WATER_WORDS_BONUS} 字。`,
    )
  }, [state, log])

  /** 存稿：消耗当前时段，囤一段高质量内容 */
  const storeDraft = useCallback(() => {
    if (state.actedThisSlot) return
    if (!getActiveWriterProject()) {
      log(state.day, state.slot, 'loss', '没有进行中的作品，无法存稿。')
      return
    }
    if (getActiveWriterProject()?.publication) {
      applyWriterStrategy('writer_steady')
      return
    }
    if (state.draftsStoredToday >= DRAFT_STORE_MAX_PER_DAY) {
      log(state.day, state.slot, 'loss', '今日存稿次数已达上限。')
      return
    }

    // 请求自动保存：存稿修改状态和日志
    requestAutoSave(requestIdentity)

    const maxE = computeMaxEnergy(state)
    const maxS = computeMaxStress(state)
    const newStats = applyEffects(
      state.stats,
      { energy: -5, stress: 2 },
      maxE,
      maxS,
    )
    setState({
      ...state,
      stats: newStats,
      storedDrafts: state.storedDrafts + 1,
      draftsStoredToday: state.draftsStoredToday + 1,
      actedThisSlot: true,
    })
    log(
      state.day,
      state.slot,
      'info',
      `存稿 +1，当前存稿 ${state.storedDrafts + 1} 段。`,
    )
  }, [state, log, getActiveWriterProject, applyWriterStrategy])

  /** 使用存稿更新：放出一段存稿 */
  const useDraftUpdate = useCallback(() => {
    if (state.actedThisSlot) return
    const project = getActiveWriterProject()
    if (!project) {
      log(state.day, state.slot, 'loss', '没有进行中的作品，无法使用存稿。')
      return
    }
    if (state.storedDrafts <= 0) {
      log(state.day, state.slot, 'loss', '没有可用存稿。')
      return
    }
    const action = WRITER_ACTION_BY_ID.writer_draft
    if (!action) return
    const maxE = computeMaxEnergy(state)
    const maxS = computeMaxStress(state)
    if (state.stats.energy + action.cost.energy < 0) {
      log(state.day, state.slot, 'loss', '精力不足，无法使用存稿更新。')
      return
    }

    // 请求自动保存：使用存稿修改状态和项目进度
    requestAutoSave(requestIdentity)

    const result = applyWriterAction(
      project,
      project.publication ? { ...action, phaseRequired: project.phase } : action,
      state.day,
      undefined,
      undefined,
      state,
    )
    const newStats = applyEffects(
      state.stats,
      {
        energy: result.playerDelta.energy ?? 0,
        stress: result.playerDelta.stress ?? 0,
        savings: result.playerDelta.savings ?? 0,
      },
      maxE,
      maxS,
    )
    const newProjects = state.careerProjects.map((p) =>
      p.id === result.project.id ? result.project : p,
    )
    result.logs.forEach((text) => log(state.day, state.slot, 'info', text))
    setState({
      ...state,
      stats: newStats,
      careerProjects: newProjects,
      storedDrafts: state.storedDrafts - 1,
      authorProfile: result.authorProfile ?? state.authorProfile,
      actedThisSlot: true,
      workedToday: true,
      consecutivePartTimeDays: 0,
    })
    checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)
  }, [state, log, getActiveWriterProject])

  /** 完结当前小说 */
  const completeActiveWriterProject = useCallback(() => {
    const project = getActiveWriterProject()
    if (!project || (project.publication && (
      project.publication.firstPublishedDay === undefined || project.publication.draftWords > 0
    ))) return

    // 请求自动保存：完本修改状态和日志
    requestAutoSave(requestIdentity)

    const { project: next, log: logText } = completeWriterProject(
      project,
      state.day,
    )
    const { meme, log: memeLog } = generateMemeFromProject(next, state.day)
    const newMemes = meme
      ? state.unlockedMemes.some((m) => m.id === meme.id)
        ? state.unlockedMemes
        : [...state.unlockedMemes, meme]
      : state.unlockedMemes
    const nextProfile = updateWriterCareerProfile(
      state.writerCareerProfile,
      next,
      true,
    )
    // 完结后再次检查进化阶段（完本数是重要分水岭）
    const evolved = checkAuthorEvolution(
      state.authorProfile,
      nextProfile.totalCompletedBooks,
    )
    if (evolved.log) log(state.day, state.slot, 'celebrate', evolved.log)
    setState({
      ...state,
      careerProjects: state.careerProjects.map((p) =>
        p.id === next.id ? next : p,
      ),
      unlockedMemes: newMemes,
      writerCareerProfile: nextProfile,
      authorProfile: evolved.profile,
    })
    log(state.day, state.slot, 'celebrate', logText)
    if (memeLog) log(state.day, state.slot, 'celebrate', memeLog)
  }, [state, log, getActiveWriterProject])

  /** 太监当前小说 */
  const abandonActiveWriterProject = useCallback(() => {
    const project = getActiveWriterProject()
    if (!project) return

    // 请求自动保存：太监修改状态和日志
    requestAutoSave(requestIdentity)

    const { project: next, log: logText, stressDelta } = abandonWriterProject(
      project,
      state.day,
    )
    const { meme, log: memeLog } = generateMemeFromProject(next, state.day)
    const newMemes = meme
      ? state.unlockedMemes.some((m) => m.id === meme.id)
        ? state.unlockedMemes
        : [...state.unlockedMemes, meme]
      : state.unlockedMemes
    const nextProfile = updateWriterCareerProfile(
      state.writerCareerProfile,
      next,
      false,
    )
    const maxS = computeMaxStress(state)
    const newStats = applyEffects(
      state.stats,
      { stress: stressDelta },
      computeMaxEnergy(state),
      maxS,
    )
    setState({
      ...state,
      stats: newStats,
      careerProjects: state.careerProjects.map((p) =>
        p.id === next.id ? next : p,
      ),
      unlockedMemes: newMemes,
      writerCareerProfile: nextProfile,
    })
    log(state.day, state.slot, 'event', logText)
    if (memeLog) log(state.day, state.slot, 'event', memeLog)
    checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)
  }, [state, log, getActiveWriterProject])

  /** 获得一个写作灵感 */
  const gainInspiration = useCallback(
    (inspirationId: string) => {
      const inspiration = INSPIRATION_BY_ID[inspirationId]
      if (!inspiration) return
      if (state.inspirations.some((i) => i.id === inspirationId)) {
        log(
          state.day,
          state.slot,
          'info',
          `灵感【${inspiration.name}】已经记录过了，没有新增。`,
        )
        return
      }

      // 请求自动保存：获得灵感修改状态
      requestAutoSave(requestIdentity)

      setState({
        ...state,
        inspirations: [...state.inspirations, inspiration],
      })
      log(
        state.day,
        state.slot,
        'gain',
        `获得写作灵感【${inspiration.name}】（${inspiration.source}）。`,
      )
    },
    [state, log],
  )

  /** 对当前小说注入一个灵感 */
  const applyInspirationToActiveProject = useCallback(
    (inspirationId: string) => {
      if (state.actedThisSlot) return
      const project = getActiveWriterProject()
      if (!project) {
        log(
          state.day,
          state.slot,
          'loss',
          '当前没有进行中的小说，无法注入灵感。',
        )
        return
      }
      const inspirationIndex = state.inspirations.findIndex(
        (i) => i.id === inspirationId,
      )
      if (inspirationIndex < 0) {
        log(state.day, state.slot, 'loss', '你没有这个灵感。')
        return
      }

      const result = applyInspirationToWriterProject(
        project,
        inspirationId,
        state.day,
      )
      if (!result) return

      // 请求自动保存：注入灵感修改状态和项目
      requestAutoSave(requestIdentity)

      const newInspirations = state.inspirations.filter(
        (i) => i.id !== inspirationId,
      )
      const newProjects = state.careerProjects.map((p) =>
        p.id === result.project.id ? result.project : p,
      )

      result.readerComments.forEach((text) =>
        log(state.day, state.slot, 'info', text),
      )

      setState({
        ...state,
        inspirations: newInspirations,
        careerProjects: newProjects,
        actedThisSlot: true,
        workedToday: true,
        consecutivePartTimeDays: 0,
      })
    },
    [state, log, getActiveWriterProject],
  )

  /** 对当前小说致敬一个已解锁的作者梗 */
  const applyMemeHomageToActiveProject = useCallback(
    (memeId: string) => {
      if (state.actedThisSlot) return
      const project = getActiveWriterProject()
      if (!project) {
        log(
          state.day,
          state.slot,
          'loss',
          '当前没有进行中的小说，无法致敬前作梗。',
        )
        return
      }
      const memeIndex = state.unlockedMemes.findIndex((m) => m.id === memeId)
      if (memeIndex < 0) {
        log(state.day, state.slot, 'loss', '你还没有解锁这个梗。')
        return
      }

      // 请求自动保存：致敬梗修改状态和项目
      requestAutoSave(requestIdentity)

      const meme = state.unlockedMemes[memeIndex]
      const result = project.publication
        ? {
            project: addWriterDraft(project, WRITER_ACTION_BY_ID.writer_meme_homage.wordCountAdd),
            meme: { ...meme, usageCount: meme.usageCount + 1, lastUsedDay: state.day },
            logs: [`在《${project.title}》的草稿里埋下前作彩蛋【${meme.name}】。`],
          }
        : applyMemeHomage(project, meme, state.day)
      const newMemes = state.unlockedMemes.map((m) =>
        m.id === memeId ? result.meme : m,
      )
      const newProjects = state.careerProjects.map((p) =>
        p.id === result.project.id ? result.project : p,
      )

      result.logs.forEach((text) =>
        log(state.day, state.slot, 'info', text),
      )

      setState({
        ...state,
        unlockedMemes: newMemes,
        careerProjects: newProjects,
        actedThisSlot: true,
        workedToday: true,
        consecutivePartTimeDays: 0,
      })
    },
    [state, log, getActiveWriterProject],
  )

  /** 应急保命兼职 */
  const doEmergencyPartTime = useCallback(() => {
    if (state.actedThisSlot) return
    if (state.partTimeLock) return

    const action = getEmergencyAction(state.location)

    // 特质禁用行动检查（如【被咬伤】禁用 parttime）
    if (isActionDisabled(state, action.type)) {
      log(
        state.day,
        state.slot,
        'loss',
        `伤势未愈，干不了零工——等状态特质消失后再试。`,
      )
      return
    }
    // 健康虚弱（SICK/CRITICAL）时禁止高强度体力兼职
    if (isTooSickForLabor(state.stats.health)) {
      log(
        state.day,
        state.slot,
        'loss',
        `身体抱病，干不了零工——先把健康养回来。`,
      )
      return
    }

    // 请求自动保存：应急兼职修改状态和日志
    requestAutoSave(requestIdentity)

    const maxE = computeMaxEnergy(state)
    const maxS = computeMaxStress(state)
    const newStats = applyEffects(state.stats, action.effects, maxE, maxS)
    const newPathScores = updatePathScores(
      state.pathScores,
      action.type,
      state.location,
    )
    // 兼职也是“向现实妥协”的过程，缓慢推进考编/求职进度
    const examDelta = action.type === 'hometown_parttime' ? 2 : 3
    log(
      state.day,
      state.slot,
      'gain',
      `${action.label}：${effectsToParts(action.effects)}，今日无法创作。`,
    )

    const consecutive = state.consecutivePartTimeDays + 1
    const realityPunchTriggered = maybeRealityPunch(
      consecutive,
      state.realityPunchTriggered,
      state.day,
      state.slot,
    )

    // 兼职有概率获得现实素材灵感
    let newInspirations = state.inspirations
    if (action.type === 'parttime' && Math.random() < 0.35) {
      if (!state.inspirations.some((i) => i.id === 'insp_takeaway_rush')) {
        const insp = INSPIRATION_BY_ID['insp_takeaway_rush']
        if (insp) {
          newInspirations = [...newInspirations, insp]
          log(
            state.day,
            state.slot,
            'gain',
            `兼职见闻获得灵感【${insp.name}】。`,
          )
        }
      }
    } else if (action.type === 'hometown_parttime' && Math.random() < 0.3) {
      if (!state.inspirations.some((i) => i.id === 'insp_hometown_aunt')) {
        const insp = INSPIRATION_BY_ID['insp_hometown_aunt']
        if (insp) {
          newInspirations = [...newInspirations, insp]
          log(
            state.day,
            state.slot,
            'gain',
            `老家见闻获得灵感【${insp.name}】。`,
          )
        }
      }
    }

    // 压力崩溃检测（CK3 Level 3）
    checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)

    setState({
      ...state,
      stats: newStats,
      pathScores: newPathScores,
      examProgress: Math.min(100, state.examProgress + examDelta),
      inspirations: newInspirations,
      actedThisSlot: true,
      partTimeLock: true,
      consecutivePartTimeDays: consecutive,
      totalPartTimeDays: state.totalPartTimeDays + 1,
      realityPunchTriggered,
    })
  }, [state, log, emitEvent])

  /** 前往今日限时奇遇：消耗奇遇并开启事件链 */
  const startEncounter = useCallback(() => {
    if (state.actedThisSlot) return
    if (state.partTimeLock) return
    if (!state.availableEncounter) return

    // 请求自动保存：开启奇遇会修改状态、日志和事件链进度
    requestAutoSave(requestIdentity)

    // 特质禁用行动检查（subculture 也是兼职体验，被禁用时同样不可触发）
    if (isActionDisabled(state, 'subculture')) {
      log(
        state.day,
        state.slot,
        'loss',
        `当前状态特质禁止从事奇遇兼职。`,
      )
      return
    }
    const chain = EVENT_CHAINS[state.availableEncounter]
    if (!chain) return

    log(
      state.day,
      state.slot,
      'info',
      `前往限时奇遇：${chain.title}，事件链启动。`,
    )
    // 亚文化奇遇提升圈内声望
    const reputationDelta = chain.id === 'boardgame_dm' ? 8 : chain.id === 'hometown' ? 3 : 5
    const newPathScores = updatePathScores(state.pathScores, 'subculture', state.location)
    // 消耗今日奇遇
    setState({
      ...state,
      availableEncounter: null,
      pathScores: newPathScores,
      subcultureReputation: Math.min(100, state.subcultureReputation + reputationDelta),
    })
    setCurrentChain(chain)
    setCurrentStepId(chain.steps[0].stepId)
    setStepDepth(0)
  }, [state, log])

  /** 根据网文状态检测是否有危机/吃瓜事件链可触发，返回 chainId */
  function checkWriterEventTriggers(
    snapshot: GameState,
    day: number,
    _slot: TimeSlot,
    reason: 'after_action' | 'daily_tick',
  ): string | null {
    if (currentChain || pendingEvent) return null
    const project = snapshot.careerProjects.find(
      (p): p is WriterProject =>
        isWriterProject(p) &&
        p.stage !== 'COMPLETED' &&
        p.stage !== 'ABANDONED',
    )
    if (!project) return null

    // 拒签危机：试水期字数达标但仍未签约
    if (
      project.stage === 'CONCEPT' &&
      project.wordCount >= 30_000 &&
      Math.random() < 0.4
    ) {
      return 'writer_rejection_crisis'
    }
    if (project.publication && !project.signed) return null
    // 黑粉爆破：读者情绪极差或隐患值高
    if (project.readerMood < -30 || project.stats.bugOrControversy >= 30) {
      return 'writer_blackfan_crisis'
    }
    // 全勤危机：每月末，字数不够，身体或精神濒临崩溃
    if (
      reason === 'daily_tick' &&
      day % 30 >= 25 &&
      project.dailyWordCount < 4_000 &&
      project.stage !== 'CONCEPT' &&
      (snapshot.stats.health < 40 || snapshot.stats.stress > 200)
    ) {
      return 'writer_fullattendance_crisis'
    }
    // 同行挂炉：热度高，树大招风
    if (project.metrics.currentHype >= 60 && Math.random() < 0.25) {
      return 'writer_peer_roast'
    }
    // 防盗翻车：上架后收益达到一定水平
    if (
      (project.stage === 'LAUNCHED' || project.stage === 'SERIALIZING') &&
      project.stats.totalRevenue > 5_000 &&
      Math.random() < 0.2
    ) {
      return 'writer_anti_piracy'
    }
    // 评论区逼宫：读者情绪负面或质量下滑
    if (project.readerMood < -20 || project.quality < 40) {
      return 'writer_comment_revolt'
    }

    // 同人衍生专属事件链
    if (project.tags.includes('fanfiction_derivative')) {
      const platform = PLATFORMS[project.platformId]
      const isStrictCommercialPlatform = platform?.businessModel === 'SUBSCRIPTION'

      // 同人爆火：热度高、字数达标、质量出众，可能引发原作作者/粉丝对线
      if (
        !project.triggeredFanfictionChains.blowup &&
        project.metrics.currentHype >= 65 &&
        project.wordCount >= 30_000
      ) {
        const qualityBonus = project.quality >= 70 ? 0.05 : 0
        if (Math.random() < 0.08 + qualityBonus) {
          return 'fanfiction_blowup'
        }
      }

      // 版权危机：在商业订阅大站且已产生收益，可能被原作方/平台警告
      if (
        !project.triggeredFanfictionChains.copyright &&
        isStrictCommercialPlatform &&
        (project.stage === 'LAUNCHED' || project.stage === 'SERIALIZING') &&
        project.stats.totalRevenue > 0
      ) {
        const riskBonus =
          project.commerciality >= 75 && project.stats.bugOrControversy >= 40 ? 0.1 : 0
        if (Math.random() < 0.05 + riskBonus) {
          return 'fanfiction_copyright'
        }
      }

      // 原作粉丝反哺：热度健康、口碑正面时，原作读者自来水安利
      if (
        !project.triggeredFanfictionChains.payback &&
        project.metrics.currentHype >= 40 &&
        project.readerMood >= 20 &&
        project.quality >= 55
      ) {
        if (Math.random() < 0.06) {
          return 'fanfiction_payback'
        }
      }
    }

    return null
  }

  /** 事件链选项选择：结算效果 → 授予卡牌/特质 → 推进/结束 */
  const selectOption = useCallback(
    (option: EventOption) => {
      if (!currentChain || !currentStepId) return
      const step = currentChain.steps.find((s) => s.stepId === currentStepId)
      if (!step) return

      // 请求自动保存：事件链选择会修改状态、日志和事件链进度
      requestAutoSave(requestIdentity)

      // 1. 先授予特质（若 effect.grantTrait 存在）：影响后续 maxEnergy/maxStress
      let newTraits = state.activeTraits
      let grantedTraitName: string | null = null
      if (option.effect?.grantTrait) {
        const result = grantTrait(state.activeTraits, option.effect.grantTrait)
        newTraits = result.traits
        if (result.trait) {
          grantedTraitName = result.trait.name
          log(
            state.day,
            state.slot,
            'gain',
            `获得状态特质【${result.trait.name}】（${result.trait.type === 'BUFF' ? '增益' : '减益'}，${result.trait.durationDays} 天）。`,
          )
        }
      }

      // 2. 用新 activeTraits 派生 maxes，结算属性效果
      const derivedState: GameState = { ...state, activeTraits: newTraits }
      const maxE = computeMaxEnergy(derivedState)
      const maxS = computeMaxStress(derivedState)

      let newStats = state.stats
      if (option.effect) {
        newStats = applyEffects(state.stats, option.effect, maxE, maxS)
      }

      // 3. 事件链对网文项目的影响
      let newProjects = state.careerProjects
      const activeWriterProject = getActiveWriterProject()
      if (activeWriterProject && option.effect?.writerProject) {
        const wp = option.effect.writerProject
        const updated: WriterProject = {
          ...activeWriterProject,
          quality: clampTo(
            activeWriterProject.quality + (wp.quality ?? 0),
            0,
            100,
          ),
          commerciality: clampTo(
            activeWriterProject.commerciality + (wp.commerciality ?? 0),
            0,
            100,
          ),
          memeValue: clampTo(
            activeWriterProject.memeValue + (wp.memeValue ?? 0),
            0,
            100,
          ),
          readerRetention: clampTo(
            activeWriterProject.readerRetention + (wp.readerRetention ?? 0),
            0,
            1,
          ),
          readerMood: clampTo(
            activeWriterProject.readerMood + (wp.readerMood ?? 0),
            -100,
            100,
          ),
          ...(activeWriterProject.publication
            ? { publication: { ...activeWriterProject.publication,
                draftWords: Math.max(0, activeWriterProject.publication.draftWords + (wp.wordCount ?? 0)) } }
            : { wordCount: activeWriterProject.wordCount + (wp.wordCount ?? 0) }),
          stats: {
            ...activeWriterProject.stats,
            bugOrControversy: clampTo(
              activeWriterProject.stats.bugOrControversy + (wp.controversy ?? 0),
              0,
              100,
            ),
          },
          metrics: {
            ...activeWriterProject.metrics,
            currentHype: clampTo(
              activeWriterProject.metrics.currentHype + (wp.hype ?? 0),
              0,
              100,
            ),
          },
        }
        newProjects = state.careerProjects.map((p) =>
          p.id === updated.id ? updated : p,
        )
      }

      // 4. 事件链获得写作灵感
      let newInspirations = state.inspirations
      if (option.effect?.getInspiration) {
        const insp = INSPIRATION_BY_ID[option.effect.getInspiration]
        if (insp && !newInspirations.some((i) => i.id === insp.id)) {
          newInspirations = [...newInspirations, insp]
          log(
            state.day,
            state.slot,
            'gain',
            `事件获得写作灵感【${insp.name}】。`,
          )
        }
      }

      // 5. 授予灵感卡牌
      let newInventory = state.inventory
      if (option.getCard) {
        const card = CARD_POOL[option.getCard]
        if (card) {
          newInventory = [...newInventory, { ...card }]
          log(
            state.day,
            state.slot,
            'gain',
            `获得灵感卡牌【${card.name}】（${card.quality}·${card.genre}）。`,
          )
        }
      }

      log(
        state.day,
        state.slot,
        'event',
        `${currentChain.title}·${step.title}：选择「${option.text}」。` +
          (grantedTraitName ? ` 触发特质【${grantedTraitName}】。` : ''),
      )

      // 事件链选择也影响路线倾向（按链的主题归类）
      let newPathScores = state.pathScores
      if (currentChain.id === 'boardgame_dm') {
        newPathScores = bumpPathScore(newPathScores, 'SUBCULTURE_GURU', 2)
      } else if (currentChain.id === 'family_new_year') {
        newPathScores = bumpPathScore(newPathScores, 'HOMETOWN_KOL', 2)
      } else if (currentChain.id === 'hometown') {
        newPathScores = bumpPathScore(newPathScores, 'HOMETOWN_KOL', 3)
      } else if (currentChain.id.startsWith('writer_')) {
        newPathScores = bumpPathScore(newPathScores, 'BIG_CITY_CREATOR', 2)
      }

      if (option.nextStepId === null) {
        // 事件链结束：占用本时段、锁定创作、计入连续兼职
        const consecutive = state.consecutivePartTimeDays + 1
        const realityPunchTriggered = maybeRealityPunch(
          consecutive,
          state.realityPunchTriggered,
          state.day,
          state.slot,
        )
        // 事件链选项可能大幅升降压，检测压力崩溃（用新 maxS）
        checkStressBreakdown(newStats.stress, state.day, state.slot, maxS)
        setState({
          ...state,
          stats: newStats,
          inventory: newInventory,
          inspirations: newInspirations,
          careerProjects: newProjects,
          activeTraits: newTraits,
          pathScores: newPathScores,
          actedThisSlot: true,
          partTimeLock: true,
          consecutivePartTimeDays: consecutive,
          totalPartTimeDays: state.totalPartTimeDays + 1,
          realityPunchTriggered,
        })
        setCurrentChain(null)
        setCurrentStepId(null)
        setStepDepth(0)
      } else {
        // 推进至下一阶段
        setState({
          ...state,
          stats: newStats,
          inventory: newInventory,
          inspirations: newInspirations,
          careerProjects: newProjects,
          activeTraits: newTraits,
          pathScores: newPathScores,
        })
        setCurrentStepId(option.nextStepId)
        setStepDepth((d) => d + 1)
      }
    },
    [state, currentChain, currentStepId, log, emitEvent],
  )

  /** 推进至下一时段 / 次日 */
  const advance = useCallback(() => {
    if (state.pendingYearSummary) return
    if (!state.actedThisSlot) return
    const next = NEXT_SLOT[state.slot]

    if (next === 'next-day') {
      const newDay = state.day + 1

      // P3-B1-B3c：日结日志先写入本批次缓冲区，只有平台日结成功后才一次性提交。
      // 经济结算、事件与日期变化本来就只在最后 setState 提交，
      // 因此「暂存 + 成功提交」即可让失败的日结不留下任何半完成痕迹。
      const pendingDayLogs: {
        day: number
        slot: TimeSlot
        kind: LogKind
        text: string
      }[] = []
      const logDay = (kind: LogKind, text: string) => {
        pendingDayLogs.push({ day: newDay, slot: 'morning', kind, text })
      }

      // 地点相关每日开销：住房按当前 housingId 月租折算，回老家免房租但有家庭压力
      const dailyRent =
        state.location === 'hometown' ? 0 : getDailyRent(state.housingId)
      const dailyStress =
        state.location === 'hometown' ? HOMETOWN_DAILY_STRESS : 0
      const locationLabel = state.location === 'hometown' ? '老家' : '大城市'
      logDay(
        'system',
        `第 ${newDay} 天开始（${locationLabel}）：扣除生活费 ${dailyRent} 元${
          dailyStress > 0 ? `，家庭碎碎念压力 +${dailyStress}` : ''
        }。`,
      )

      // 状态特质每日结算：
      //   - 应用 healthDeltaPerDay / stressDeltaPerDay
      //   - durationDays - 1，移除已过期特质
      //   - 用"结算前"的派生 maxStress 钳制当日 stress 变化
      const maxS = computeMaxStress(state)
      const traitResult = applyTraitDailyEffects(state, maxS)
      if (traitResult.dailyHealthDelta !== 0 || traitResult.dailyStressDelta !== 0) {
        const parts: string[] = []
        if (traitResult.dailyHealthDelta !== 0) {
          parts.push(`健康 ${traitResult.dailyHealthDelta > 0 ? '+' : ''}${traitResult.dailyHealthDelta}`)
        }
        if (traitResult.dailyStressDelta !== 0) {
          parts.push(`压力 ${traitResult.dailyStressDelta > 0 ? '+' : ''}${traitResult.dailyStressDelta}`)
        }
        logDay(
          'system',
          `状态特质结算：${parts.join('，')}。`,
        )
      }
      for (const t of traitResult.expired) {
        logDay(
          'system',
          `状态特质【${t.name}】已过期失效。`,
        )
      }

      // 保险月度自动续费：在每日开销与职业收益前结算
      const insuranceRenewal = renewInsurance(
        state,
        traitResult.traits,
        traitResult.stats,
      )
      for (const insuranceLog of insuranceRenewal.logs) {
        logDay('system', insuranceLog)
      }

      // CareerEngine 每日发酵结算
      let careerProjectsTicked = state.careerProjects
      let careerSavingsDelta = 0
      let careerFansDelta = 0
      let careerStressDelta = 0
      const platformCareerDelta = Object.fromEntries(
        NOVEL_PLATFORM_IDS.map((platformId) => [platformId, { revenue: 0, fans: 0 }]),
      ) as Record<
        import('../types/platform').NovelPlatformId,
        { revenue: number; fans: number }
      >
      if (state.careerProjects.length > 0) {
        const ticked: typeof state.careerProjects = []
        for (const project of state.careerProjects) {
          if (isWriterProject(project)) {
            const platformId = project.platformId
            const career = state.writerCareerProfile.platformCareer[platformId]
            const { currentRank } = getPlatformAuthorRank(
              platformId,
              career.totalRevenue,
              career.totalFans,
            )
            const result = dailyTickWriter(project, newDay, undefined, state.marketTrend, Math.random, {
              revenueShareMultiplier: currentRank.revenueShareMultiplier,
              newBookBoostBonus: currentRank.newBookBoostBonus,
              fullAttendanceBonus: currentRank.fullAttendanceBonus,
              contractDifficultyModifier: currentRank.contractDifficultyModifier,
            }, state)
            ticked.push(result.project)
            careerSavingsDelta += result.playerDelta.savings ?? 0
            careerFansDelta += result.playerDelta.fans ?? 0
            careerStressDelta += result.playerDelta.stress ?? 0
            platformCareerDelta[platformId].revenue += result.project.stats.totalRevenue - project.stats.totalRevenue
            platformCareerDelta[platformId].fans += result.project.stats.totalFansGained - project.stats.totalFansGained
            result.logs.forEach((text) => logDay('info', text))
          } else {
            ticked.push(project)
          }
        }
        careerProjectsTicked = ticked
      }

      // 市场趋势每日推进：衰减 + 饱和度统计
      let marketTrend = tickMarketTrend(
        state.marketTrend,
        careerProjectsTicked.filter((p): p is WriterProject => isWriterProject(p)),
      )
      if (marketTrend.decayDays <= 0) {
        marketTrend = generateMarketTrend(newDay)
        logDay(
          'system',
          `网文圈风向变了：本月流行【${marketTrend.name}】，相关题材与标签更容易获得流量扶持。`,
        )
      }

      // 网文江湖每日模拟：NPC 更新 + 排行榜 + 互动 + 梗传播 + 传闻
      let activeWriterProject = careerProjectsTicked.find(
        (p): p is WriterProject =>
          isWriterProject(p) &&
          p.stage !== 'COMPLETED' &&
          p.stage !== 'ABANDONED' &&
          (!p.publication || p.signed),
      )
      const platformStep: PlatformDailyStepResult = runPlatformDailyStep({
        runtime:
          platformEcosystemV3 !== null && (isCandidateV3 || isV3Runtime)
            ? {
                kind: 'candidate-v3',
                ecosystem: platformEcosystemV3,
                rng: candidateRuntimeRef.current?.rng,
                activeTargetPerPlatform:
                  candidateRuntimeRef.current?.activeTargetPerPlatform,
                interactionRetentionLimit:
                  candidateRuntimeRef.current?.interactionRetentionLimit,
                rumorRetentionLimit:
                  candidateRuntimeRef.current?.rumorRetentionLimit,
                simulate: candidateRuntimeRef.current?.simulate,
              }
            : { kind: 'v2', ecosystem: state.platformEcosystem },
        playerProject: activeWriterProject,
        careerProjects: state.careerProjects.filter((project) =>
          !isWriterProject(project) || !project.publication || project.signed,
        ),
        unlockedMemes: state.unlockedMemes,
        day: newDay,
      })

      // 入口校验或模拟诊断失败：不提交任何经济结算、日志、事件与日期变化，
      // 也不安排自动保存；世界身份、Session、runId 保持不变。
      // 注意：随机数若在失败前已被消耗，无法回滚全局 Math.random 状态，
      // 重试会重新消耗随机数，失败日期不会被静默推进。
      if (!platformStep.ok) {
        setPlatformDailyFailure({
          day: newDay,
          reason: platformStep.reason,
          issues: platformStep.issues,
        })
        return
      }
      setPlatformDailyFailure(null)

      // 成功提交点：此后才请求自动保存，并一次性提交本批次日志
      requestAutoSave(requestIdentity)
      if (pendingDayLogs.length > 0) {
        const committedDayLogs: LogEntry[] = pendingDayLogs.map((draft) => ({
          id: logIdSeed++,
          day: draft.day,
          slot: draft.slot,
          kind: draft.kind,
          text: draft.text,
        }))
        setLogs((prev) => [...prev, ...committedDayLogs])
      }

      // 生态结果统一应用：所有提前返回分支都共用这一份结果。
      // - v2：使用「追加当日记录 + 截断」后的新生态；
      // - v3 候选：直接接管引擎返回的完整生态（互动与传闻已在引擎内截断，
      //   不得再次追加同一批当日记录），v2 NPC 数组不参与运行也不被更新。
      const nextPlatformEcosystem: PlatformEcosystemState =
        platformStep.kind === 'v2'
          ? platformStep.nextEcosystem
          : state.platformEcosystem
      if (platformStep.kind === 'candidate-v3') {
        setPlatformEcosystemV3(platformStep.ecosystem)
      }

      // 把 NPC 互动和梗传播效果应用到玩家当前作品
      if (activeWriterProject) {
        let wp: WriterProject = {
          ...activeWriterProject,
          metrics: { ...activeWriterProject.metrics },
          stats: { ...activeWriterProject.stats },
        }
        for (const interaction of platformStep.interactions) {
          if (interaction.effect?.hype) {
            wp.metrics.currentHype = clampTo(
              wp.metrics.currentHype + interaction.effect.hype,
              0,
              100,
            )
          }
          if (interaction.effect?.retention) {
            wp.readerRetention = clampTo(
              wp.readerRetention + interaction.effect.retention,
              0,
              1,
            )
          }
          if (interaction.effect?.controversy) {
            wp.stats.bugOrControversy = clampTo(
              wp.stats.bugOrControversy + interaction.effect.controversy,
              0,
              100,
            )
          }
        }
        // 梗传播带来的热度加成：同平台趋势热度 × 0.05 的累计（唯一口径，不叠加 playerHypeBoost）
        const memeHypeBoost = computeMemeHypeBoost(
          platformStep.memeTrends,
          wp.platformId,
        )
        if (memeHypeBoost > 0) {
          wp.metrics.currentHype = clampTo(
            wp.metrics.currentHype + memeHypeBoost,
            0,
            100,
          )
        }
        activeWriterProject = wp
        careerProjectsTicked = careerProjectsTicked.map((p) =>
          p.id === wp.id ? wp : p,
        )
      }

      platformStep.logs.forEach((text) => log(newDay, 'morning', 'info', text))
      platformStep.interactions.forEach((interaction) =>
        log(newDay, 'morning', 'event', interaction.text),
      )
      platformStep.rumors.forEach((rumor) =>
        log(newDay, 'morning', rumor.involvesPlayer ? 'event' : 'info', rumor.text),
      )

      // 每日更新作者等级
      const totalCareerRevenue = careerProjectsTicked.reduce(
        (sum, p) => sum + p.stats.totalRevenue,
        0,
      )
      const hasSignedBook = careerProjectsTicked.some(
        (p) => isWriterProject(p) && p.signed,
      )
      const newAuthorRank = computeAuthorRank(
        totalCareerRevenue,
        state.stats.fans + careerFansDelta,
        hasSignedBook,
      )
      if (newAuthorRank !== state.authorRank) {
        log(
          newDay,
          'morning',
          'celebrate',
          `作者等级提升：${state.authorRank} → ${newAuthorRank}！`,
        )
      }

      // 更新各平台作家等级（跨作品累计）
      const nextPlatformCareer = { ...state.writerCareerProfile.platformCareer }
      for (const platformId of NOVEL_PLATFORM_IDS) {
        const prev = nextPlatformCareer[platformId]
        const nextRevenue = prev.totalRevenue + platformCareerDelta[platformId].revenue
        const nextFans = prev.totalFans + platformCareerDelta[platformId].fans
        const { currentRank, nextRank } = getPlatformAuthorRank(platformId, nextRevenue, nextFans)
        if (currentRank.id !== prev.currentRankId && nextRank) {
          log(
            newDay,
            'morning',
            'celebrate',
            `【${PLATFORMS[platformId].name}】作家等级提升：${currentRank.name}！${currentRank.description}`,
          )
        }
        nextPlatformCareer[platformId] = {
          totalRevenue: nextRevenue,
          totalFans: nextFans,
          currentRankId: currentRank.id,
        }
      }
      const nextWriterCareerProfile: WriterCareerProfile = {
        ...state.writerCareerProfile,
        platformCareer: nextPlatformCareer,
      }

      // 每日检查江湖称号解锁
      const titleCheckState: GameState = {
        ...state,
        careerProjects: careerProjectsTicked,
        writerCareerProfile: nextWriterCareerProfile,
        activeTraits: insuranceRenewal.nextTraits,
      }
      const { newTitleIds, nextTraits: titleTraits } = checkAuthorTitleUnlocks(
        titleCheckState,
        findActiveWriterProject(titleCheckState),
      )
      if (newTitleIds.length > 0) {
        newTitleIds.forEach((id) => {
          const title = AUTHOR_TITLE_BY_ID[id]
          log(
            newDay,
            'morning',
            'celebrate',
            `江湖称号解锁：【${title.name}】！${title.description}`,
          )
        })
      }

      // 限时奇遇刷新：40% 概率刷出一条今日有效的奇遇
      // 回老家后加入专属返乡链，城市奇遇在老家也可用（手机接单/亲戚串门）
      const encounterCandidates =
        state.location === 'hometown'
          ? [...ENCOUNTER_CHAIN_IDS, 'hometown']
          : ENCOUNTER_CHAIN_IDS
      let newEncounter: string | null = null
      if (
        Math.random() < ENCOUNTER_SPAWN_RATE &&
        encounterCandidates.length > 0
      ) {
        newEncounter =
          encounterCandidates[
            Math.floor(Math.random() * encounterCandidates.length)
          ]
      }
      if (newEncounter && EVENT_CHAINS[newEncounter]) {
        log(
          newDay,
          'morning',
          'event',
          `📱 刷手机时刷到一条限时奇遇：${EVENT_CHAINS[newEncounter].title}（今日有效，错过即失效）。`,
        )
      }

      // 合成新 stats：先 trait 与保险结算，再扣生活费 + 地点日常压力 + CareerEngine 收益
      const finalStats: PlayerStats = {
        ...insuranceRenewal.nextStats,
        savings:
          insuranceRenewal.nextStats.savings - dailyRent + careerSavingsDelta,
        fans: insuranceRenewal.nextStats.fans + careerFansDelta,
        stress: clampStress(
          insuranceRenewal.nextStats.stress + dailyStress + careerStressDelta,
          maxS,
        ),
      }

      // 特质结算可能让压力到顶，触发崩溃检测（用结算后的 maxS）
      checkStressBreakdown(finalStats.stress, newDay, 'morning', maxS)

      // 成就解锁判定（每日结算时扫描）
      const achievementCheckState: GameState = {
        ...titleCheckState,
        stats: finalStats,
      }
      const newAchievementIds = checkNewAchievements(
        achievementCheckState,
        new Set(legacyProfile.unlockedAchievementIds),
      )
      if (newAchievementIds.length > 0) {
        for (const achId of newAchievementIds) {
          const ach = ACHIEVEMENT_BY_ID[achId]
          if (ach) {
            log(
              newDay,
              'morning',
              'celebrate',
              `🏆 成就解锁：【${ach.title}】${ach.description}`,
            )
          }
        }
      }

      // 中途结局判定：燃尽（存款<0 且 压力满）
      const midEnding = checkGameEnding({
        ...state,
        day: newDay,
        stats: finalStats,
        activeTraits: traitResult.traits,
      })
      if (midEnding) {
        setState({
          ...state,
          day: newDay,
          slot: 'morning',
          actedThisSlot: false,
          partTimeLock: false,
          workedToday: false,
          availableEncounter: newEncounter,
          stats: finalStats,
          activeTraits: titleTraits,
          careerProjects: careerProjectsTicked,
          authorRank: newAuthorRank,
          writerCareerProfile: nextWriterCareerProfile,
          activeInsuranceIds: insuranceRenewal.nextActiveInsuranceIds,
          unlockedAuthorTitleIds: [
            ...state.unlockedAuthorTitleIds,
            ...newTitleIds,
          ],
          newUnlockedAchievementIds: [
            ...state.newUnlockedAchievementIds,
            ...newAchievementIds,
          ],
          platformEcosystem: nextPlatformEcosystem,
          marketTrend,
          leaveTokens:
            newDay % 7 === 1
              ? state.leaveTokens + LEAVE_TOKEN_REFRESH
              : state.leaveTokens,
          leaveUsedToday: false,
          waterModeActive: false,
          waterWordsUsedToday: 0,
          draftsStoredToday: 0,
          routineLeaveActive: false,
          leaveDelaySlots: Math.max(0, state.leaveDelaySlots - 1),
        })
        setEnding(midEnding)
        log(newDay, 'morning', 'celebrate', `结局解锁：${midEnding.title}`)
        return
      }

      const nextState: GameState = {
        ...state,
        day: newDay,
        slot: 'morning',
        actedThisSlot: false,
        partTimeLock: false,
        workedToday: false,
        availableEncounter: newEncounter,
        stats: finalStats,
        activeTraits: titleTraits,
        careerProjects: careerProjectsTicked,
        authorRank: newAuthorRank,
        writerCareerProfile: nextWriterCareerProfile,
        activeInsuranceIds: insuranceRenewal.nextActiveInsuranceIds,
        unlockedAuthorTitleIds: [
          ...state.unlockedAuthorTitleIds,
          ...newTitleIds,
        ],
        newUnlockedAchievementIds: [
          ...state.newUnlockedAchievementIds,
          ...newAchievementIds,
        ],
        platformEcosystem: nextPlatformEcosystem,
        marketTrend,
        leaveTokens:
          newDay % 7 === 1
            ? state.leaveTokens + LEAVE_TOKEN_REFRESH
            : state.leaveTokens,
        leaveUsedToday: false,
        waterModeActive: false,
        waterWordsUsedToday: 0,
        draftsStoredToday: 0,
        routineLeaveActive: false,
        leaveDelaySlots: Math.max(0, state.leaveDelaySlots - 1),
      }

      // 每日检测网文圈危机/吃瓜事件
      const dailyTriggeredChainId = checkWriterEventTriggers(
        nextState,
        newDay,
        'morning',
        'daily_tick',
      )
      if (dailyTriggeredChainId) {
        setState(nextState)
        startWriterEventChain(dailyTriggeredChainId, newDay, 'morning')
        return
      }

      // 第 30 天早晨触发重大人生分支（仅当还在大城市漂泊时）
      if (newDay === MAJOR_BRANCH_DAY && state.location === 'city') {
        setState(nextState)
        log(
          newDay,
          'morning',
          'event',
          '人生的岔路口出现：是继续在城市硬撑，还是听从父母召唤回老家？',
        )
        emitEvent(
          'major_branch',
          `第 ${MAJOR_BRANCH_DAY} 天，房租又涨了，父母的电话也越来越频繁。\n你站在人生的岔路口：继续留在大城市追逐自由职业梦想，还是回老家过安稳日子？`,
          ['重大分支：地点选择', '将影响后续房租、兼职与事件链'],
          [
            {
              text: 'A. 咬牙留在大城市',
              effects: { stress: 20, familyApproval: -10 },
              setLocation: 'city',
              outcomeLog:
                '你选择留下。房租、外卖、孤独——大城市的自由职业继续。',
            },
            {
              text: 'B. 回老家，听父母的安排先歇歇',
              effects: { stress: -30, familyApproval: 20 },
              setLocation: 'hometown',
              outcomeLog:
                '你拖着行李箱回到老家。房租归零，但亲戚们的关心才刚刚开始。',
            },
            {
              text: 'C. 两边都想要，先回家办公试试',
              effects: { stress: -10, familyApproval: 5, influence: -5 },
              setLocation: 'hometown',
              outcomeLog:
                '你决定回老家"远程办公"，试图兼顾安稳与自由。',
            },
          ],
        )
        return
      }

      // 年度总结：每 60 天为一个年度周期，次年开始时弹窗让玩家选择继续或封笔
      const isYearEnd = newDay > 1 && (newDay - 1) % YEAR_LENGTH === 0
      if (isYearEnd) {
        const summary = generateYearSummary(nextState, logs)
        if (summary) {
          setState({ ...nextState, pendingYearSummary: summary })
          log(newDay, 'morning', 'celebrate', `第 ${summary.year} 年结束，年度总结已生成。`)
          return
        }
      }

      setState(nextState)
      return
    }

    // 非跨日路径（时段推进）同样会修改状态：在此请求自动保存
    requestAutoSave(requestIdentity)
    log(state.day, next, 'info', `进入${SLOT_LABEL[next]}时段。`)
    setState({ ...state, slot: next, actedThisSlot: false })
  }, [state, log, logs, platformEcosystemV3])

  // 当前阶段（解析后）
  const currentStep: EventStep | null = useMemo(() => {
    if (!currentChain || !currentStepId) return null
    return currentChain.steps.find((s) => s.stepId === currentStepId) ?? null
  }, [currentChain, currentStepId])

  // 今日限时奇遇（解析后）
  const availableEncounterChain = useMemo<EventChain | null>(
    () =>
      state.availableEncounter
        ? EVENT_CHAINS[state.availableEncounter] ?? null
        : null,
    [state.availableEncounter],
  )

  /* ============== 调试 API（仅用于手动触发压力崩溃等场景测试） ============== */

  /** 直接增加指定压力（正数加、负数减），同时触发崩溃检测 */
  const debugAddStress = useCallback(
    (delta: number) => {
      const maxS = computeMaxStress(state)
      const newStress = clampStress(state.stats.stress + delta, maxS)
      const newStats = { ...state.stats, stress: newStress }
      log(
        state.day,
        state.slot,
        'system',
        `【调试】压力变化 ${delta > 0 ? '+' : ''}${delta}，当前 ${newStress}/${maxS}。`,
      )
      setState({ ...state, stats: newStats })
      checkStressBreakdown(newStress, state.day, state.slot, maxS)
    },
    [state, log],
  )

  /** 直接设置 stress 数值（0-派生上限），同时触发崩溃检测 */
  const debugSetStress = useCallback(
    (value: number) => {
      const maxS = computeMaxStress(state)
      const newStress = clampStress(value, maxS)
      const newStats = { ...state.stats, stress: newStress }
      log(
        state.day,
        state.slot,
        'system',
        `【调试】设置压力 = ${newStress}/${maxS}。`,
      )
      setState({ ...state, stats: newStats })
      checkStressBreakdown(newStress, state.day, state.slot, maxS)
    },
    [state, log],
  )

  /** 直接触发 stress_breakdown 弹窗（不管当前 stress 值） */
  const debugTriggerBreakdown = useCallback(() => {
    const maxS = computeMaxStress(state)
    const forceStress = maxS // 直接拉满到当前派生上限
    const newStats = { ...state.stats, stress: forceStress }
    log(
      state.day,
      state.slot,
      'system',
      `【调试】强制触发精神崩溃事件（stress 设为 ${forceStress}/${maxS}）。`,
    )
    setState({ ...state, stats: newStats })
    checkStressBreakdown(forceStress, state.day, state.slot, maxS)
  }, [state, log])

  /** 【调试】直接授予一个状态特质（用于验证 trait 系统效果） */
  const debugGrantTrait = useCallback(
    (traitId: string) => {
      const result = grantTrait(state.activeTraits, traitId)
      if (!result.trait) {
        log(
          state.day,
          state.slot,
          'system',
          `【调试】未找到特质模板：${traitId}。`,
        )
        return
      }
      log(
        state.day,
        state.slot,
        'system',
        `【调试】授予特质【${result.trait.name}】（${result.trait.durationDays} 天）。`,
      )
      setState({ ...state, activeTraits: result.traits })
    },
    [state, log],
  )

  /** 【调试】强制启动指定网文事件链（用于验证事件链分支与结算） */
  const debugStartWriterEventChain = useCallback(
    (chainId: string) => {
      const chain = EVENT_CHAINS[chainId]
      if (!chain) {
        log(
          state.day,
          state.slot,
          'system',
          `【调试】未找到事件链：${chainId}。`,
        )
        return
      }
      if (currentChain) {
        log(
          state.day,
          state.slot,
          'system',
          `【调试】当前已有进行中的事件链，请先处理完。`,
        )
        return
      }
      log(
        state.day,
        state.slot,
        'system',
        `【调试】强制触发网文事件链：${chain.title}。`,
      )
      startWriterEventChain(chainId, state.day, state.slot)
    },
    [state, log, currentChain, startWriterEventChain],
  )

  /** 【调试】直接跳到本年度最后一天晚上，用于测试年度总结弹窗 */
  const debugJumpToYearEnd = useCallback(() => {
    const year = Math.ceil(state.day / YEAR_LENGTH)
    const lastDayOfYear = year * YEAR_LENGTH
    setState({
      ...state,
      day: lastDayOfYear,
      slot: 'evening',
      actedThisSlot: true,
    })
    log(state.day, state.slot, 'system', `【调试】已跳转至第 ${year} 年末。`)
  }, [state, log])

  // 派生量（供 UI 显示精力/压力的实际上限）
  const maxEnergy = useMemo(() => computeMaxEnergy(state), [state])
  const maxStress = useMemo(() => computeMaxStress(state), [state])

  // 路线趋势快照（供状态面板展示）
  const pathSnapshot = useMemo(() => getPathSnapshot(state), [state])

  return {
    state,
    logs,
    pendingEvent,
    ending,
    pathSnapshot,
    authorProfile: state.authorProfile,
    // 派生上限
    maxEnergy,
    maxStress,
    // 事件链
    currentChain,
    currentStep,
    stepDepth,
    availableEncounterChain,
    // 行动
    chooseAction,
    publishWork,
    doEmergencyPartTime,
    startEncounter,
    selectOption,
    advance,
    dismissEvent,
    selectEventOption,
    restart,
    dismissSaveError,
    // 年度总结
    continueToNextYear,
    retireNow,
    // Roguelite 遗产
    legacyProfile,
    settleEnding,
    runId,
    // 启动状态
    bootStatus,
    // P3-B1-B3c：平台运行链类型 / 候选 v3 生态 / 失败日结记录（正式 v2 模式下后两者恒为 null）
    platformRuntimeKind,
    platformEcosystemV3,
    platformDailyFailure,
    // W1-D3-A 运行时身份（只读，供会话隔离校验与测试）
    runtimeWorldId: worldId,
    runtimeSessionId: sessionId,
    // W1-D1 启动编排结果（供过渡/异常界面展示）
    worldBoot: 'worldBoot' in bootInit ? bootInit.worldBoot : null,
    // 启动阻断的可读原因（v3 异常必须明确展示，不静默回落 v2）
    bootError: 'error' in bootInit ? (bootInit.error ?? null) : null,
    // W1-D2 世界创建（受控 API，不改动启动门禁）
    worldCreationResult,
    worldCreationRunning,
    createWorld,
    createWorldV3,
    upgradeWorld,
    rollbackWorld,
    switchWorld,
    refreshWorldBoot,
    // P3-B1-B4 第二批：运行时存档链（v2 / v3）与保存失败说明
    persistenceMode: (isV3Runtime ? 'v3' : 'v2') as 'v2' | 'v3',
    saveErrorMessage,
    // 自动保存状态
    saveStatus,
    retrySave,
    // CareerEngine：网络作家
    startWriterProject,
    applyWriterStrategy,
    publishActiveWriterDraft,
    chooseWritingSpecialty,
    completeActiveWriterProject,
    abandonActiveWriterProject,
    // 骚操作
    enableWaterMode,
    storeDraft,
    useDraftUpdate,
    // 灵感与梗系统
    gainInspiration,
    applyInspirationToActiveProject,
    applyMemeHomageToActiveProject,
    // 调试
    debugAddStress,
    debugSetStress,
    debugTriggerBreakdown,
    debugGrantTrait,
    debugStartWriterEventChain,
    debugJumpToYearEnd,
  }
}

/** 将 effects 对象转为可读片段 */
function effectsToParts(e: EffectShape): string {
  const parts: string[] = []
  if (e.savings) parts.push(`存款 ${e.savings > 0 ? '+' : ''}${e.savings}`)
  if (e.health) parts.push(`健康 ${e.health > 0 ? '+' : ''}${e.health}`)
  if (e.energy) parts.push(`精力 ${e.energy > 0 ? '+' : ''}${e.energy}`)
  if (e.stress) parts.push(`压力 ${e.stress > 0 ? '+' : ''}${e.stress}`)
  if (e.familyApproval)
    parts.push(`父母 ${e.familyApproval > 0 ? '+' : ''}${e.familyApproval}`)
  if (e.influence)
    parts.push(`影响力 ${e.influence > 0 ? '+' : ''}${e.influence}`)
  if (e.fans) parts.push(`粉丝 ${e.fans > 0 ? '+' : ''}${e.fans}`)
  return parts.join('，') || '没有属性变化'
}
