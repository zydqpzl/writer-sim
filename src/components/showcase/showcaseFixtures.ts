/**
 * P3-B1-B3b：展示适配层测试夹具
 *
 * 仅用于展示适配与渲染测试，不接入正式存档、不写入 localStorage、
 * 不调用任何日结逻辑。
 */

import { makeNpc, makePlayerProject } from '../../engine/platformBehaviorTestKit'
import type {
  BoardType,
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NPCCreatorStatus,
  NPCInteraction,
  NovelPlatformId,
  PlatformMemeTrend,
  PlatformRumor,
} from '../../types/platform'
import type { WriterProject } from '../../types/career'
import type {
  InteractionAttributionV3,
  LegacyLeaderboardReasonV3,
  LegacyLeaderboardSnapshotV3,
  NPCAuthor,
  NPCBook,
  NPCInteractionV3,
  PlatformEcosystemStateV3,
} from '../../types/platformV3'

/** 复用既有基线夹具，避免再造一套 NPC / 玩家作品默认值 */
export function makeNpcFixture(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return makeNpc(overrides)
}

export function makePlayerProjectFixture(
  overrides: Partial<WriterProject> = {},
): WriterProject {
  return makePlayerProject(overrides)
}

export function makeAuthorV3(overrides: Partial<NPCAuthor> = {}): NPCAuthor {
  return {
    id: 'npc_a1',
    penName: '作者一号',
    style: 'SPEED_RUN',
    activeBookId: null,
    relationship: 0,
    hasMetPlayer: false,
    ...overrides,
  }
}

export function makeBookV3(overrides: Partial<NPCBook> = {}): NPCBook {
  return {
    id: 'npcbook_1',
    authorId: 'npc_a1',
    platformId: 'ZHONGDIAN',
    publishedPenName: '作者一号',
    title: '作品一号',
    status: 'ACTIVE',
    hype: 50,
    wordCount: 100_000,
    quality: 60,
    commerciality: 60,
    memeValue: 40,
    readerRetention: 0.3,
    consecutiveDailyUpdates: 10,
    bookAgeDays: 10,
    ...overrides,
  }
}

export interface EcosystemInputV3 {
  authors?: NPCAuthor[]
  books?: NPCBook[]
  leaderboards?: PlatformEcosystemStateV3['leaderboards']
  interactions?: NPCInteractionV3[]
  rumors?: PlatformRumor[]
  memeTrends?: PlatformMemeTrend[]
  legacyLeaderboards?: LegacyLeaderboardSnapshotV3[]
}

export function makeEcosystemV3(
  input: EcosystemInputV3 = {},
): PlatformEcosystemStateV3 {
  return {
    authors: input.authors ?? [],
    books: input.books ?? [],
    leaderboards: input.leaderboards ?? [],
    interactions: input.interactions ?? [],
    rumors: input.rumors ?? [],
    memeTrends: input.memeTrends ?? [],
    legacyLeaderboards: input.legacyLeaderboards ?? [],
  }
}

export function makeLeaderboardV3Entry(
  type: 'player' | 'npc',
  id: string,
  rank: number,
  overrides: Partial<LeaderboardEntry> = {},
): LeaderboardEntry {
  return {
    type,
    id,
    rank,
    score: 100 - rank,
    title: `${type}-${id}`,
    author: `${type} 作者`,
    ...overrides,
  }
}

export function makeLeaderboardV3(
  platformId: NovelPlatformId,
  boardType: BoardType,
  updatedDay: number,
  entries: LeaderboardEntry[],
): Leaderboard {
  return { platformId, boardType, updatedDay, entries }
}

export function makeInteractionV3(
  overrides: Partial<NPCInteractionV3> = {},
): NPCInteractionV3 {
  return {
    id: 'interaction_1',
    day: 2,
    platformId: 'ZHONGDIAN',
    npcId: 'npc_a1',
    npcName: '作者一号',
    type: 'PRAISE',
    text: '【赞美】这位新人的文笔真不错。',
    authorId: 'npc_a1',
    attribution: 'AUTHOR',
    ...overrides,
  }
}

export function makeUnattributedInteractionV3(
  attribution: InteractionAttributionV3,
  overrides: Partial<NPCInteractionV3> = {},
): NPCInteractionV3 {
  return makeInteractionV3({
    id: `interaction-${attribution}`,
    npcId: `npc-missing-${attribution}`,
    npcName: `旧名-${attribution}`,
    authorId: null,
    attribution,
    ...overrides,
  })
}

export function makeLegacySnapshotV3(
  input: {
    platformId?: NovelPlatformId
    boardType?: BoardType
    updatedDay?: number
    reason?: LegacyLeaderboardReasonV3
    entries?: LeaderboardEntry[]
  } = {},
): LegacyLeaderboardSnapshotV3 {
  const platformId = input.platformId ?? 'ZHONGDIAN'
  const boardType = input.boardType ?? 'NEW_BOOK'
  const updatedDay = input.updatedDay ?? 7
  const entries = input.entries ?? [
    makeLeaderboardV3Entry('npc', 'npc_dangling', 1, {
      title: '旧异常作品',
      author: '旧异常作者',
    }),
  ]
  return {
    platformId,
    boardType,
    updatedDay,
    reason: input.reason ?? 'AMBIGUOUS_NPC_ENTRY',
    raw: {
      platformId,
      boardType,
      updatedDay,
      entries: entries.map((entry) => ({ ...entry })),
    },
  }
}

/** v2 互动夹具（无归属判定字段） */
export function makeInteractionV2(
  overrides: Partial<NPCInteraction> = {},
): NPCInteraction {
  return {
    id: 'interaction_1',
    day: 2,
    platformId: 'ZHONGDIAN',
    npcId: 'npc_1',
    npcName: '旧作者',
    type: 'PRAISE',
    text: '【赞美】写得不赖。',
    ...overrides,
  }
}

/** NPC 四种状态各一条，便于状态口径测试 */
export function makeStatusNpcs(
  platformId: NovelPlatformId = 'ZHONGDIAN',
  idPrefix = 'npc_status',
): NPCCreator[] {
  const statuses: NPCCreatorStatus[] = ['ACTIVE', 'HIATUS', 'COMPLETED', 'ABANDONED']
  return statuses.map((status, index) =>
    makeNpc({
      id: `${idPrefix}_${index + 1}`,
      name: `${status} 作者`,
      currentBookTitle: `${status} 作品`,
      platformId,
      status,
      wordCount: 100_000 * (index + 1),
      quality: 70,
      commerciality: 70,
      memeValue: 70,
      hype: 70,
    }),
  )
}

/** 深度冻结：验证展示层不写入入参 */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value)
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

/** 纯文本快照，用于前后深比较 */
export function snapshotOf(value: unknown): string {
  return JSON.stringify(value)
}