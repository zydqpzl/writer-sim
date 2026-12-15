/**
 * P3-B1-B1 平台生态行为基线测试辅助。
 *
 * 本文件只供测试使用，不由正式游戏入口引用。golden 常量独立保存在
 * platformBehaviorBaseline.ts；这里不会读取环境变量或回写任何预期结果。
 */

import {
  generateInitialNpcs,
  simulatePlatformDaily,
} from './platformEngine'
import type { AuthorMeme, WriterProject } from '../types/career'
import type {
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NPCCreatorStatus,
  NPCInteraction,
  NovelPlatformId,
  PlatformDailyResult,
  PlatformEcosystemState,
  PlatformMemeTrend,
  PlatformRumor,
} from '../types/platform'
import { NOVEL_PLATFORM_IDS } from '../types/platform'

export const PLATFORM_BENCHMARK_DAYS = Array.from({ length: 365 }, (_, i) => i + 2)
export const PLATFORM_MILESTONE_DAYS = [2, 61, 122, 183, 244, 305, 366] as const

export interface ControlledRandom {
  readonly rng: () => number
  readonly calls: number
  readonly values: readonly number[]
  readonly state: number
  nextValues(count: number): number[]
}

/** 与 P3-B1-A 相同的 Mulberry32 序列，仅用于测试输入。 */
export function createSeededRandom(seed: number): ControlledRandom {
  let state = seed >>> 0
  let calls = 0
  const values: number[] = []
  const rng = () => {
    calls++
    state = (state + 0x6d2b79f5) | 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296
    values.push(value)
    return value
  }
  return {
    rng,
    get calls() {
      return calls
    },
    get values() {
      return values
    },
    get state() {
      return state >>> 0
    },
    nextValues(count) {
      return Array.from({ length: count }, () => rng())
    },
  }
}

/** 同时控制显式 rng 与引擎内直接读取的 Math.random，并保证恢复全局状态。 */
export function withSeededRandom<T>(
  seed: number,
  run: (random: ControlledRandom) => T,
): T {
  const original = Math.random
  const random = createSeededRandom(seed)
  Math.random = random.rng
  try {
    return run(random)
  } finally {
    Math.random = original
  }
}

/** 用有穷序列精确触发边界分支；耗尽可能性会被视为测试夹具错误。 */
export function withRandomSequence<T>(
  sequence: readonly number[],
  run: (rng: () => number) => T,
): T {
  const original = Math.random
  let index = 0
  const rng = () => {
    if (index >= sequence.length) {
      throw new Error(`受控随机序列在第 ${index + 1} 次调用后耗尽`)
    }
    return sequence[index++]
  }
  Math.random = rng
  try {
    return run(rng)
  } finally {
    Math.random = original
  }
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

export function utf8Bytes(value: string): number {
  return new TextEncoder().encode(value).length
}

/** 对对象键排序但保留数组顺序，避免未来合法字段重排影响语义摘要。 */
export function stableStringify(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`
  }
  const record = value as Record<string, unknown>
  return `{${Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(',')}}`
}

/** 固定 FNV-1a 32 位摘要；用于定位差异，不替代关键字段深度断言。 */
export function digest(value: unknown): string {
  const text = stableStringify(value)
  const bytes = new TextEncoder().encode(text)
  let hash = 0x811c9dc5
  for (const byte of bytes) {
    hash ^= byte
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(16).padStart(8, '0')
}

export function makeNpc(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return {
    id: 'npc_fixture',
    name: '同名作者',
    style: 'SPEED_RUN',
    currentBookTitle: '同名作品',
    platformId: 'ZHONGDIAN',
    hype: 50,
    wordCount: 100_000,
    quality: 60,
    commerciality: 60,
    memeValue: 40,
    readerRetention: 0.3,
    status: 'ACTIVE',
    consecutiveDailyUpdates: 10,
    bookAgeDays: 10,
    relationship: 0,
    hasMetPlayer: false,
    ...overrides,
  }
}

/** 完整、合法且稳定的玩家作品夹具；平台纯引擎不会推进该对象。 */
export function makePlayerProject(
  overrides: Partial<WriterProject> = {},
): WriterProject {
  return {
    id: 'project-baseline',
    professionType: 'WRITER',
    title: '稳定玩家作品',
    phase: 'LAUNCHED',
    dayCreated: 1,
    dayLaunched: 1,
    quality: 80,
    commerciality: 75,
    memeValue: 65,
    progress: 100,
    totalWorkload: 100,
    metrics: {
      viewsOrReaders: 12_000,
      fanConversionRate: 0.08,
      hypeDecay: 0.08,
      currentHype: 70,
    },
    stats: {
      totalRevenue: 1000,
      totalFansGained: 300,
      bugOrControversy: 5,
      ipValue: 100,
    },
    platformId: 'ZHONGDIAN',
    stage: 'SERIALIZING',
    penName: '玩家基准笔名',
    genre: 'URBAN',
    tags: ['system', 'daily'],
    gimmick: 'identity',
    blackHorseTriggered: false,
    wordCount: 120_000,
    launchWordCount: 200_000,
    signed: true,
    readerRetention: 0.6,
    monthlyTickets: 100,
    consecutiveDailyUpdates: 30,
    lastUpdatedDay: 1,
    totalChapters: 60,
    readerMood: 20,
    dailyWordCount: 6000,
    complexity: {
      score: 40,
      tier: 'MODERATE',
      breakdown: { genre: 10, tags: 10, gimmick: 10, overlapPenalty: 0 },
    },
    executionCapacity: 50,
    growthCurve: 'STEADY',
    activeStyleTraits: [],
    wordOfMouth: {
      current: 20,
      primed: false,
      breakthroughCount: 0,
      lastBreakthroughChapter: undefined,
      activeEvangelists: 2,
    },
    foreshadowingCharge: 10,
    chaptersToClimax: 3,
    isViralSurge: false,
    viralSurgeDays: 0,
    authorSkillSnapshot: {
      prose: 50,
      pacing: 50,
      structure: 50,
      marketInsight: 50,
      domainKnowledge: {},
    },
    backgroundBonuses: [],
    triggeredFanfictionChains: {
      blowup: false,
      copyright: false,
      payback: false,
    },
    forecastInvalidated: false,
    accidentShock: 0,
    fatTailLuck: 0,
    ...overrides,
  }
}

export function makeUnlockedMeme(): AuthorMeme {
  return {
    id: 'meme-baseline',
    name: '基准名场面',
    originBookTitle: '仅有文本来源的旧作品',
    reputation: 'FUNNY',
    usageCount: 2,
    lastUsedDay: 1,
  }
}

export function makeInitialFixture(initialNpcs: readonly NPCCreator[]): NPCCreator[] {
  return clone([...initialNpcs])
}

/** 每个平台保留四名 ACTIVE，再依次追加完结、弃更、停更记录。 */
export function makeMixedStatusFixture(initialNpcs: readonly NPCCreator[]): NPCCreator[] {
  const result = makeInitialFixture(initialNpcs)
  let sequence = 21
  for (const platformId of NOVEL_PLATFORM_IDS) {
    const source = result.find((npc) => npc.platformId === platformId) as NPCCreator
    for (const status of ['COMPLETED', 'ABANDONED', 'HIATUS'] as const) {
      result.push({
        ...source,
        id: `npc_${sequence++}`,
        status,
        name: '同名作者',
        currentBookTitle: '同名作品',
        relationship: sequence - 21,
      })
    }
  }
  return result
}

export function makeHighRankedNpcs(count = 16): NPCCreator[] {
  return Array.from({ length: count }, (_, index) =>
    makeNpc({
      id: `npc_${101 + index}`,
      name: `高位作者${index + 1}`,
      currentBookTitle: `高位作品${index + 1}`,
      style: 'QUALITY_MONSTER',
      quality: 98,
      commerciality: 98,
      memeValue: 95,
      hype: 98,
      readerRetention: 0.95,
      wordCount: 900_000,
      bookAgeDays: 1,
    }),
  )
}

export function ecosystemState(
  npcs: NPCCreator[],
  leaderboards: Leaderboard[] = [],
  rumors: PlatformRumor[] = [],
  interactions: NPCInteraction[] = [],
  memeTrends: PlatformMemeTrend[] = [],
): PlatformEcosystemState {
  return { npcs, leaderboards, rumors, interactions, memeTrends }
}

export function ecosystemBytes(state: PlatformEcosystemState): number {
  return utf8Bytes(JSON.stringify(state))
}

/** 与当前应用日结保存策略一致：只保留最近 20 条传闻和 30 条互动。 */
export function applyDailyResult(
  previous: PlatformEcosystemState,
  result: PlatformDailyResult,
): PlatformEcosystemState {
  return {
    npcs: result.updatedNpcs,
    leaderboards: result.updatedLeaderboards,
    rumors: [...previous.rumors, ...result.rumors].slice(-20),
    interactions: [...previous.interactions, ...result.interactions].slice(-30),
    memeTrends: result.memeTrends,
  }
}

export type LeaderboardEntryTuple = [
  type: 'player' | 'npc',
  id: string,
  rank: number,
  score: number,
  title: string,
  author: string,
]

export function leaderboardEntryTuple(entry: LeaderboardEntry): LeaderboardEntryTuple {
  return [entry.type, entry.id, entry.rank, entry.score, entry.title, entry.author]
}

export function leaderboardTuples(boards: readonly Leaderboard[]) {
  return boards.map((board) => ({
    platformId: board.platformId,
    boardType: board.boardType,
    updatedDay: board.updatedDay,
    entries: board.entries.map(leaderboardEntryTuple),
  }))
}

export interface SemanticNpc {
  key: string
  author: {
    name: string
    style: NPCCreator['style']
    platformId: NovelPlatformId
    relationship: number
    hasMetPlayer: boolean
  }
  work: {
    title: string
    status: NPCCreatorStatus
    hype: number
    wordCount: number
    quality: number
    commerciality: number
    memeValue: number
    readerRetention: number
    consecutiveDailyUpdates: number
    bookAgeDays: number
  }
}

/** 身份映射可为 Map 或普通对象；普通对象只认自有属性。 */
export type SemanticIdMap = ReadonlyMap<string, string> | Readonly<Record<string, string>>

/**
 * 按命名空间隔离的身份映射。NPC 作者/作品与玩家项目各自独立，
 * 避免玩家项目 ID 碰巧等于旧 NPC ID 时被错误改写。
 */
export interface SemanticIdentityMaps {
  npc?: SemanticIdMap
  player?: SemanticIdMap
}

function lookupSemanticId(map: SemanticIdMap | undefined, id: string): string {
  if (!map) return id
  if (map instanceof Map) {
    const mapped = map.get(id)
    return typeof mapped === 'string' ? mapped : id
  }
  // 只读取自有属性，避免 constructor、__proto__、toString 等原型链误命中
  if (Object.prototype.hasOwnProperty.call(map, id)) {
    const mapped = (map as Readonly<Record<string, string>>)[id]
    if (typeof mapped === 'string') return mapped
  }
  return id
}

/**
 * 跨版本语义投影。未来适配器可用 maps 将合法重发的 ID 映射回基线键，
 * 但不能根据笔名、书名或数组位置猜测旧引用归属。
 */
export function projectSemanticNpcs(
  npcs: readonly NPCCreator[],
  maps: SemanticIdentityMaps = {},
): SemanticNpc[] {
  return npcs.map((npc) => ({
    key: lookupSemanticId(maps.npc, npc.id),
    author: {
      name: npc.name,
      style: npc.style,
      platformId: npc.platformId,
      relationship: npc.relationship,
      hasMetPlayer: npc.hasMetPlayer,
    },
    work: {
      title: npc.currentBookTitle,
      status: npc.status,
      hype: npc.hype,
      wordCount: npc.wordCount,
      quality: npc.quality,
      commerciality: npc.commerciality,
      memeValue: npc.memeValue,
      readerRetention: npc.readerRetention,
      consecutiveDailyUpdates: npc.consecutiveDailyUpdates,
      bookAgeDays: npc.bookAgeDays,
    },
  }))
}

export function projectSemanticLeaderboards(
  boards: readonly Leaderboard[],
  maps: SemanticIdentityMaps = {},
) {
  return boards.map((board) => ({
    platformId: board.platformId,
    boardType: board.boardType,
    updatedDay: board.updatedDay,
    entries: board.entries.map((entry) => ({
      type: entry.type,
      // 玩家条目只查玩家映射，NPC 条目只查 NPC 映射，二者互不借用
      key: `${entry.type}:${lookupSemanticId(
        entry.type === 'player' ? maps.player : maps.npc,
        entry.id,
      )}`,
      rank: entry.rank,
      score: entry.score,
      title: entry.title,
      author: entry.author,
    })),
  }))
}

export function projectSemanticInteractions(
  interactions: readonly NPCInteraction[],
  maps: SemanticIdentityMaps = {},
) {
  return interactions.map((interaction) => ({
    day: interaction.day,
    platformId: interaction.platformId,
    npcKey: lookupSemanticId(maps.npc, interaction.npcId),
    npcName: interaction.npcName,
    type: interaction.type,
    text: interaction.text,
    effect: interaction.effect,
  }))
}

export interface DailyBehaviorSummary {
  day: number
  npcCount: number
  statuses: Record<NPCCreatorStatus, number>
  addedToday: number
  addedTotal: number
  completedToday: number
  abandonedToday: number
  interactionsToday: number
  rumorsToday: number
  interactionsTotal: number
  rumorsTotal: number
  retainedInteractions: number
  retainedRumors: number
  leaderboardCount: number
  memeTrendCount: number
  duplicateNpcIds: string[]
  rngCalls: number
  digests: {
    npcs: string
    leaderboards: string
    interactions: string
    rumors: string
    memeTrends: string
    semantic: string
  }
}

export type DailyCountTuple = [
  day: number,
  npcCount: number,
  active: number,
  completed: number,
  abandoned: number,
  hiatus: number,
  addedTotal: number,
  completedToday: number,
  abandonedToday: number,
  interactionsToday: number,
  rumorsToday: number,
  interactionsTotal: number,
  rumorsTotal: number,
  retainedInteractions: number,
  retainedRumors: number,
  memeTrendCount: number,
  rngCalls: number,
]

export function dailyCountTuple(summary: DailyBehaviorSummary): DailyCountTuple {
  return [
    summary.day,
    summary.npcCount,
    summary.statuses.ACTIVE,
    summary.statuses.COMPLETED,
    summary.statuses.ABANDONED,
    summary.statuses.HIATUS,
    summary.addedTotal,
    summary.completedToday,
    summary.abandonedToday,
    summary.interactionsToday,
    summary.rumorsToday,
    summary.interactionsTotal,
    summary.rumorsTotal,
    summary.retainedInteractions,
    summary.retainedRumors,
    summary.memeTrendCount,
    summary.rngCalls,
  ]
}

export interface LongSimulationOptions {
  seed: number
  playerProject?: WriterProject
  unlockedMemes?: AuthorMeme[]
}

export interface LongSimulationResult {
  seed: number
  simulatedDays: number
  hasPlayerProject: boolean
  playerProjectUpdatedByPlatformEngine: false
  playerProjectUnchanged: boolean
  initialNpcCount: number
  finalNpcCount: number
  uniqueNpcIdCount: number
  addedNpcCount: number
  completedCount: number
  abandonedCount: number
  hiatusCount: number
  activeCount: number
  duplicateNpcIds: string[]
  interactionsGenerated: number
  rumorsGenerated: number
  retainedInteractions: number
  retainedRumors: number
  ecosystemBytesInitial: number
  ecosystemBytesFinal: number
  ecosystemBytesDelta: number
  initialRngCalls: number
  finalRngCallsBeforeProbe: number
  finalRngStateBeforeProbe: number
  nextRandomValues: number[]
  initialRawDigest: string
  finalRawDigest: string
  initialSemanticDigest: string
  finalSemanticDigest: string
  finalPlayerRankings: Array<{ platformId: NovelPlatformId; boardType: string; rank: number }>
  daily: DailyBehaviorSummary[]
  milestones: DailyBehaviorSummary[]
  finalState: PlatformEcosystemState
}

/** 平台纯引擎 365 日基线；不会自行调用玩家 dailyTickWriter。 */
export function runLongPlatformSimulation(
  options: LongSimulationOptions,
): LongSimulationResult {
  return withSeededRandom(options.seed, (random) => {
    const player = options.playerProject ? clone(options.playerProject) : undefined
    const playerBefore = stableStringify(player)
    const unlockedMemes = clone(options.unlockedMemes ?? [])
    let npcs = generateInitialNpcs(4, random.rng)
    const initialNpcs = clone(npcs)
    const initialIds = new Set(initialNpcs.map((npc) => npc.id))
    let state = ecosystemState(npcs)
    const initialRawDigest = digest(state)
    const initialSemanticDigest = digest(projectSemanticNpcs(initialNpcs))
    const ecosystemBytesInitial = ecosystemBytes(state)
    const initialRngCalls = random.calls
    let interactionsGenerated = 0
    let rumorsGenerated = 0
    const daily: DailyBehaviorSummary[] = []

    for (const day of PLATFORM_BENCHMARK_DAYS) {
      const before = npcs
      const callsBefore = random.calls
      const result = simulatePlatformDaily(
        before,
        player,
        unlockedMemes,
        state.memeTrends,
        day,
        random.rng,
        { interactions: state.interactions, rumors: state.rumors },
      )
      state = applyDailyResult(state, result)
      npcs = state.npcs
      interactionsGenerated += result.interactions.length
      rumorsGenerated += result.rumors.length

      const counts = new Map<string, number>()
      for (const npc of npcs) counts.set(npc.id, (counts.get(npc.id) ?? 0) + 1)
      const statuses: Record<NPCCreatorStatus, number> = {
        ACTIVE: 0,
        COMPLETED: 0,
        ABANDONED: 0,
        HIATUS: 0,
      }
      for (const npc of npcs) statuses[npc.status]++
      let completedToday = 0
      let abandonedToday = 0
      for (let i = 0; i < before.length; i++) {
        if (before[i].status !== 'COMPLETED' && npcs[i]?.status === 'COMPLETED') {
          completedToday++
        }
        if (before[i].status !== 'ABANDONED' && npcs[i]?.status === 'ABANDONED') {
          abandonedToday++
        }
      }
      const summary: DailyBehaviorSummary = {
        day,
        npcCount: npcs.length,
        statuses,
        addedToday: npcs.length - before.length,
        addedTotal: npcs.filter((npc) => !initialIds.has(npc.id)).length,
        completedToday,
        abandonedToday,
        interactionsToday: result.interactions.length,
        rumorsToday: result.rumors.length,
        interactionsTotal: interactionsGenerated,
        rumorsTotal: rumorsGenerated,
        retainedInteractions: state.interactions.length,
        retainedRumors: state.rumors.length,
        leaderboardCount: state.leaderboards.length,
        memeTrendCount: state.memeTrends.length,
        duplicateNpcIds: [...counts].filter(([, count]) => count > 1).map(([id]) => id),
        rngCalls: random.calls - callsBefore,
        digests: {
          npcs: digest(state.npcs),
          leaderboards: digest(state.leaderboards),
          interactions: digest(state.interactions),
          rumors: digest(state.rumors),
          memeTrends: digest(state.memeTrends),
          semantic: digest({
            npcs: projectSemanticNpcs(state.npcs),
            leaderboards: projectSemanticLeaderboards(state.leaderboards),
            interactions: projectSemanticInteractions(state.interactions),
            rumors: state.rumors,
            memeTrends: state.memeTrends,
          }),
        },
      }
      daily.push(summary)
    }

    const finalCounts = new Map<string, number>()
    for (const npc of npcs) finalCounts.set(npc.id, (finalCounts.get(npc.id) ?? 0) + 1)
    const finalRngCallsBeforeProbe = random.calls
    const finalRngStateBeforeProbe = random.state
    const finalPlayerRankings = player
      ? state.leaderboards.flatMap((board) =>
          board.entries
            .filter((entry) => entry.type === 'player' && entry.id === player.id)
            .map((entry) => ({
              platformId: board.platformId,
              boardType: board.boardType,
              rank: entry.rank,
            })),
        )
      : []
    const ecosystemBytesFinal = ecosystemBytes(state)
    const finalRawDigest = digest(state)
    const finalSemanticDigest = digest({
      npcs: projectSemanticNpcs(state.npcs),
      leaderboards: projectSemanticLeaderboards(state.leaderboards),
      interactions: projectSemanticInteractions(state.interactions),
      rumors: state.rumors,
      memeTrends: state.memeTrends,
    })
    const nextRandomValues = random.nextValues(4)
    return {
      seed: options.seed,
      simulatedDays: daily.length,
      hasPlayerProject: player !== undefined,
      playerProjectUpdatedByPlatformEngine: false,
      playerProjectUnchanged: stableStringify(player) === playerBefore,
      initialNpcCount: initialNpcs.length,
      finalNpcCount: npcs.length,
      uniqueNpcIdCount: finalCounts.size,
      addedNpcCount: npcs.filter((npc) => !initialIds.has(npc.id)).length,
      completedCount: npcs.filter((npc) => npc.status === 'COMPLETED').length,
      abandonedCount: npcs.filter((npc) => npc.status === 'ABANDONED').length,
      hiatusCount: npcs.filter((npc) => npc.status === 'HIATUS').length,
      activeCount: npcs.filter((npc) => npc.status === 'ACTIVE').length,
      duplicateNpcIds: [...finalCounts]
        .filter(([, count]) => count > 1)
        .map(([id]) => id),
      interactionsGenerated,
      rumorsGenerated,
      retainedInteractions: state.interactions.length,
      retainedRumors: state.rumors.length,
      ecosystemBytesInitial,
      ecosystemBytesFinal,
      ecosystemBytesDelta: ecosystemBytesFinal - ecosystemBytesInitial,
      initialRngCalls,
      finalRngCallsBeforeProbe,
      finalRngStateBeforeProbe,
      nextRandomValues,
      initialRawDigest,
      finalRawDigest,
      initialSemanticDigest,
      finalSemanticDigest,
      finalPlayerRankings,
      daily,
      milestones: PLATFORM_MILESTONE_DAYS.map(
        (day) => daily.find((summary) => summary.day === day) as DailyBehaviorSummary,
      ),
      finalState: state,
    }
  })
}

/** 固定宽度的分类摘要编码，避免把 365 份完整生态写入仓库。 */
export function encodeDailyDigests(
  daily: readonly DailyBehaviorSummary[],
  category: keyof DailyBehaviorSummary['digests'],
): string {
  return daily.map((summary) => summary.digests[category]).join('')
}

export function decodeDailyDigests(encoded: string, days: number): string[] {
  if (encoded.length !== days * 8) {
    throw new Error(`摘要长度错误：期望 ${days * 8}，实际 ${encoded.length}`)
  }
  return Array.from({ length: days }, (_, index) => encoded.slice(index * 8, index * 8 + 8))
}
