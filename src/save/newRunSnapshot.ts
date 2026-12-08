/**
 * 共享新人生构造器（W1-D2）
 *
 * 职责：
 * - 提供与正常新局一致的初始 GameState 构造逻辑；
 * - 一次性生成完整的首局 GameSave 快照（含随机 NPC / 市场趋势 / runId）；
 * - 供 useGame 正常新局与 worldCreation 新世界初始化共同复用。
 *
 * 注意：本模块并非纯函数——它会读取模块级 INITIAL_STATE（其 marketTrend 在
 * 模块加载时随机生成），并调用 Math.random / crypto.randomUUID 生成 NPC 与
 * runId。调用方必须在创建流程中只调用一次，并把结果持久化到创建进度记录，
 * 恢复时复用该快照，不得重新生成。
 */

import type { GameEvent, GameState, LogEntry } from '../types/game'
import type { ProfessionType } from '../types/career'
import type { LegacyProfile, StartingIdentity } from '../data/legacy'
import {
  STARTING_IDENTITIES,
  applyLegacyOpeningEffects,
  buildInitialState,
  resolveKeptCards,
} from '../data/legacy'
import { STARTING_IDENTITY_BACKGROUNDS } from '../data/backgrounds'
import { createAuthorProfile } from '../engine/careerEngine'
import { cloneTrait } from '../data/traits'
import { GAME_VERSION, SAVE_SCHEMA_VERSION } from './saveTypes'
import type { GameSave } from './saveTypes'
import { serializeSave } from './saveSerializer'

/** 新局初始化参数（与 useGame 的 StartSetup 结构一致） */
export interface StartSetup {
  profession?: ProfessionType
  identity?: StartingIdentity
  keptCardIds?: string[]
}

/** 构造新人生初始状态（与旧 useGame.computeStartState 行为完全一致） */
export function computeStartState(
  setup: StartSetup | undefined,
  profile: LegacyProfile,
): GameState {
  const identity = setup?.identity ?? STARTING_IDENTITIES[0]
  const keptCards = resolveKeptCards(setup?.keptCardIds ?? [])
  const state = buildInitialState(identity, keptCards, profile)
  // 根据开局身份映射默认履历标签
  const backgroundIds = STARTING_IDENTITY_BACKGROUNDS[identity.id] ?? []
  // 开局默认入住城中村，获得对应居住 Buff
  const housingTrait = cloneTrait('trait_housing_shanty')
  const activeTraits = housingTrait
    ? [
        ...state.activeTraits.filter((t) => t.id !== housingTrait.id),
        housingTrait,
      ]
    : state.activeTraits
  return {
    ...state,
    professionType: setup?.profession ?? 'WRITER',
    authorProfile: createAuthorProfile(
      state.authorProfile.penName,
      backgroundIds,
    ),
    activeTraits,
  }
}

/** 生成新局唯一标识 */
function createRunId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `run-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/** 完整初始快照构造结果 */
export interface NewRunSnapshot {
  save: GameSave
  /** 与 save 对应的稳定序列化结果，供创建进度记录持久化 */
  serialized: string
}

/**
 * 一次性构造完整首局存档快照。
 *
 * 与正常新局的差异仅在于传入的遗产档案：新世界使用全新的默认档案，
 * 不继承旧全局遗产或其他世界遗产（由调用方传入）。
 */
export function buildNewRunSnapshot(
  profile: LegacyProfile,
  setup?: StartSetup,
  now: number = Date.now(),
): NewRunSnapshot {
  const startState = computeStartState(setup, profile)
  const opening = applyLegacyOpeningEffects(startState, profile.lastRunSummary)

  let logIdSeed = 1
  const logs: LogEntry[] = [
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

  let eventIdSeed = 1
  let pendingEvent: GameEvent | null = null
  if (opening.result.popup) {
    pendingEvent = {
      id: eventIdSeed++,
      type: 'major_branch',
      title: opening.result.popup.title,
      icon: '🌀',
      tone: opening.result.popup.tone,
      text: opening.result.popup.text,
      effects: opening.result.popup.effects,
    }
  }

  const save: GameSave = {
    schemaVersion: SAVE_SCHEMA_VERSION,
    gameVersion: GAME_VERSION,
    savedAt: now,
    runId: createRunId(),
    state: opening.state,
    logs,
    eventChain: {
      chainId: null,
      stepId: null,
      stepDepth: 0,
    },
    pendingEvent,
    endingId: null,
    logIdSeed,
    eventIdSeed,
  }

  return { save, serialized: serializeSave(save) }
}
