/**
 * P3-B1-B3c：平台日结运行链统一入口（正式 v2 / 隔离 v3 候选）
 *
 * 目标：
 * - 正式 App 继续走 v2（不传任何候选参数即为 v2），行为与改造前完全一致；
 * - v3 候选日结只能通过显式注入的隔离测试环境运行，本模块不读存档、不写存档；
 * - 两个版本共用同一套「结果归一化 + 应用口径」，避免出现两处 platformEcosystem 构建；
 * - v3 入口在进入模拟前校验作者 / 作品身份与双向引用，模拟返回异常诊断时不交出可用结果。
 *
 * 本模块是纯计算入口：
 * - 不修改传入生态、玩家作品、梗趋势或历史记录；
 * - 不推进游戏日期、不写日志、不消耗存档身份；
 * - 返回的新生态是唯一权威结果，调用方不得再次追加当日互动或传闻。
 */

import { simulatePlatformDaily } from './platformEngine'
import {
  buildPlatformIndexV3,
  simulatePlatformDailyV3,
} from './platformEngineV3'
import type {
  PlatformDailyDiagnosticsV3,
  PlatformDailyInputV3,
  PlatformDailyResultV3,
} from './platformEngineV3'
import { validatePlatformEcosystemV3 } from '../save/platformValidatorV3'
import type { AuthorMeme, CareerProject, WriterProject } from '../types/career'
import type {
  NPCInteraction,
  PlatformEcosystemState,
  PlatformMemeTrend,
  PlatformRumor,
} from '../types/platform'
import type { PlatformEcosystemStateV3 } from '../types/platformV3'

/** 传闻保留条数（v2 与 v3 一致） */
export const PLATFORM_RUMOR_RETENTION = 20
/** 互动保留条数（v2 与 v3 一致） */
export const PLATFORM_INTERACTION_RETENTION = 30

/** 运行链类型：正式 v2 / 隔离 v3 候选 */
export type PlatformRuntimeKind = 'v2' | 'candidate-v3'

/* ============================================================
 * 输入
 * ============================================================ */

export interface PlatformDailyRuntimeV2 {
  kind: 'v2'
  /** 正式 GameState.platformEcosystem */
  ecosystem: PlatformEcosystemState
}

export interface PlatformDailyRuntimeCandidateV3 {
  kind: 'candidate-v3'
  /** 候选 v3 平台生态（唯一权威来源，不维护 v2 副本） */
  ecosystem: PlatformEcosystemStateV3
  rng?: () => number
  activeTargetPerPlatform?: number
  interactionRetentionLimit?: number
  rumorRetentionLimit?: number
  /**
   * 可选模拟函数；默认使用正式 v3 引擎。
   *
   * 仅供隔离测试注入非法模拟输出，用于验证「提交日志 / 生态 / 请求保存之前
   * 拒绝非法结果」的失败保护；正式运行链不会设置该字段。
   */
  simulate?: (input: PlatformDailyInputV3) => PlatformDailyResultV3
}

export type PlatformDailyRuntime =
  | PlatformDailyRuntimeV2
  | PlatformDailyRuntimeCandidateV3

export interface PlatformDailyStepInput {
  runtime: PlatformDailyRuntime
  /** 玩家当前在更作品；不推进、不修改 */
  playerProject?: WriterProject
  /** 全部玩家项目；仅用于生态校验中的玩家榜单条目提示，不参与经营计算 */
  careerProjects?: readonly CareerProject[]
  unlockedMemes: readonly AuthorMeme[]
  day: number
}

/* ============================================================
 * 输出
 * ============================================================ */

/** 当日互动的最小应用视图：只保留结算玩家作品所需的字段 */
export interface PlatformDailyInteractionEffect {
  id: string
  text: string
  effect?: NPCInteraction['effect']
}

interface PlatformDailyStepApplied {
  /** 当日日志，顺序与 v2 一致：作品事件 → 互动 → 梗传播 */
  logs: string[]
  /** 当日新增互动（未含历史） */
  interactions: PlatformDailyInteractionEffect[]
  /** 当日新增传闻（未含历史） */
  rumors: PlatformRumor[]
  /** 当日结算后的全部梗趋势 */
  memeTrends: PlatformMemeTrend[]
}

export interface PlatformDailyStepSuccessV2 extends PlatformDailyStepApplied {
  ok: true
  kind: 'v2'
  /** 已按正式口径追加并截断后的新生态 */
  nextEcosystem: PlatformEcosystemState
}

export interface PlatformDailyStepSuccessV3 extends PlatformDailyStepApplied {
  ok: true
  kind: 'candidate-v3'
  /** 完整新生态：互动与传闻历史已在引擎内截断，调用方不得二次追加 */
  ecosystem: PlatformEcosystemStateV3
  diagnostics: PlatformDailyDiagnosticsV3
}

export type PlatformDailyFailureReason =
  | 'ENTRY_VALIDATION'
  | 'ENGINE_DIAGNOSTICS'
  | 'ENGINE_VALIDATION'

export interface PlatformDailyStepFailureV3 {
  ok: false
  kind: 'candidate-v3'
  reason: PlatformDailyFailureReason
  issues: string[]
  diagnostics: PlatformDailyDiagnosticsV3
}

export type PlatformDailyStepResult =
  | PlatformDailyStepSuccessV2
  | PlatformDailyStepSuccessV3
  | PlatformDailyStepFailureV3

/* ============================================================
 * v3 入口校验
 * ============================================================ */

export interface PlatformEntryValidationV3 {
  ok: boolean
  issues: string[]
  /** 仅供诊断：世界范围内重复出现的作者编号（判定结果以 issues 为准） */
  duplicateAuthorIds: string[]
  /** 仅供诊断：世界范围内重复出现的作品编号 */
  duplicateBookIds: string[]
}

/**
 * 日结生态校验：直接复用 B2 的生态校验规则（`validatePlatformEcosystemV3`）。
 *
 * 覆盖结构、实体唯一性（作者 / 作品编号）、双向一致性（activeBookId 与作品归属、
 * 状态、数量），以及引用完整性（榜单条目、互动归属 AUTHOR / DANGLING /
 * AMBIGUOUS_DUPLICATE、bookRef 归属、实时榜单唯一性）。
 *
 * 不另写一套含义不同的校验器；校验只读，不修改传入生态。
 */
export function validatePlatformEcosystemEntryV3(
  ecosystem: PlatformEcosystemStateV3,
  careerProjects?: readonly unknown[],
): PlatformEntryValidationV3 {
  const result = validatePlatformEcosystemV3(ecosystem, {
    basePath: 'ecosystem',
    careerProjects,
  })
  const index = buildPlatformIndexV3(ecosystem)
  return {
    ok: result.valid,
    issues: result.errors.map((error) => `${error.path}: ${error.message}`),
    duplicateAuthorIds: [...index.duplicateAuthorIds],
    duplicateBookIds: [...index.duplicateBookIds],
  }
}

/* ============================================================
 * 日结入口
 * ============================================================ */

function toInteractionEffects(
  interactions: readonly { id: string; text: string; effect?: NPCInteraction['effect'] }[],
): PlatformDailyInteractionEffect[] {
  return interactions.map((interaction) => ({
    id: interaction.id,
    text: interaction.text,
    effect: interaction.effect,
  }))
}

/**
 * 执行一次平台日结。
 *
 * v2：直接调用正式引擎，并把「追加 + 截断」口径收敛到本模块唯一一处。
 * v3：入口生态校验 → 模拟 → 引擎诊断 → 模拟输出校验；
 *     任何一步不通过都不交出可用结果，调用方据此在提交日志 / 生态 /
 *     请求保存之前中止本次日结。
 */
export function runPlatformDailyStep(
  input: PlatformDailyStepInput,
): PlatformDailyStepResult {
  const { runtime, playerProject, unlockedMemes, day } = input

  if (runtime.kind === 'v2') {
    const result = simulatePlatformDaily(
      runtime.ecosystem.npcs,
      playerProject,
      [...unlockedMemes],
      runtime.ecosystem.memeTrends,
      day,
      undefined,
      {
        interactions: runtime.ecosystem.interactions,
        rumors: runtime.ecosystem.rumors,
      },
    )

    return {
      ok: true,
      kind: 'v2',
      logs: result.logs,
      interactions: toInteractionEffects(result.interactions),
      rumors: result.rumors,
      memeTrends: result.memeTrends,
      nextEcosystem: {
        npcs: result.updatedNpcs,
        leaderboards: result.updatedLeaderboards,
        rumors: [...runtime.ecosystem.rumors, ...result.rumors].slice(
          -PLATFORM_RUMOR_RETENTION,
        ),
        interactions: [
          ...runtime.ecosystem.interactions,
          ...result.interactions,
        ].slice(-PLATFORM_INTERACTION_RETENTION),
        memeTrends: result.memeTrends,
      },
    }
  }

  const emptyDiagnostics: PlatformDailyDiagnosticsV3 = {
    duplicateAuthorIds: [],
    duplicateBookIds: [],
    skippedBookIds: [],
  }

  const validation = validatePlatformEcosystemEntryV3(
    runtime.ecosystem,
    input.careerProjects,
  )
  if (!validation.ok) {
    return {
      ok: false,
      kind: 'candidate-v3',
      reason: 'ENTRY_VALIDATION',
      issues: validation.issues,
      diagnostics: {
        ...emptyDiagnostics,
        duplicateAuthorIds: validation.duplicateAuthorIds,
        duplicateBookIds: validation.duplicateBookIds,
      },
    }
  }

  const simulate = runtime.simulate ?? simulatePlatformDailyV3
  const result = simulate({
    ecosystem: runtime.ecosystem,
    playerProject,
    unlockedMemes,
    day,
    rng: runtime.rng,
    activeTargetPerPlatform: runtime.activeTargetPerPlatform,
    interactionRetentionLimit: runtime.interactionRetentionLimit,
    rumorRetentionLimit: runtime.rumorRetentionLimit,
  })

  const diagnostics = result.diagnostics
  const engineIssues: string[] = []
  for (const id of diagnostics.duplicateAuthorIds) {
    engineIssues.push(`模拟诊断：作者编号重复：${id}`)
  }
  for (const id of diagnostics.duplicateBookIds) {
    engineIssues.push(`模拟诊断：作品编号重复：${id}`)
  }
  for (const id of diagnostics.skippedBookIds) {
    engineIssues.push(`模拟诊断：作品 ${id} 缺少作者被跳过`)
  }
  if (engineIssues.length > 0) {
    return {
      ok: false,
      kind: 'candidate-v3',
      reason: 'ENGINE_DIAGNOSTICS',
      issues: engineIssues,
      diagnostics,
    }
  }

  // 模拟输出校验：与入口使用同一套 B2 生态规则。
  // 非法输出在提交日志、生态或请求保存之前就被拒绝。
  const outputValidation = validatePlatformEcosystemEntryV3(
    result.ecosystem,
    input.careerProjects,
  )
  if (!outputValidation.ok) {
    return {
      ok: false,
      kind: 'candidate-v3',
      reason: 'ENGINE_VALIDATION',
      issues: outputValidation.issues,
      diagnostics,
    }
  }

  return {
    ok: true,
    kind: 'candidate-v3',
    logs: result.logs,
    interactions: toInteractionEffects(result.interactions),
    rumors: result.rumors,
    memeTrends: result.memeTrends,
    ecosystem: result.ecosystem,
    diagnostics,
  }
}

/** 梗传播给玩家作品带来的热度收益：同平台趋势热度 × 0.05 的累计（与正式 Hook 口径一致） */
export function computeMemeHypeBoost(
  memeTrends: readonly PlatformMemeTrend[],
  playerPlatformId: string,
): number {
  return memeTrends
    .filter((trend) => trend.platformId === playerPlatformId)
    .reduce((sum, trend) => sum + trend.heat * 0.05, 0)
}