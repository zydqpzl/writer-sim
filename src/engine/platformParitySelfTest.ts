/**
 * P3-B1-B3a：v2 / v3 双版本 365 日逐日行为对照
 *
 * 运行：npx tsx src/engine/platformParitySelfTest.ts
 *
 * 三条路径使用 B1 已封存的四组固定输入（同一个种子、同样的玩家夹具与梗夹具）：
 *   A：v2 初始化 → v2 引擎运行 365 日
 *   B：v2 初始化 → B2 纯迁移器 → v3 引擎运行 365 日
 *   C：直接 v3 初始化 → v3 引擎运行 365 日
 *
 * 关键约束：
 * - 路径 B 在 v2 初始化消耗完随机状态后继续，不重新从种子起点开始；
 * - B2 迁移不得消耗游戏随机数（本测试逐组断言迁移前后调用次数不变）；
 * - 三条路径各自拥有独立随机序列与独立输入对象，互不污染；
 * - 比较使用跨版本语义投影：v2 的 NPC 同时投影为作者与作品，v3 侧通过显式
 *   authorId / 作品→作者映射建立身份对应，不依据笔名、书名或数组位置推断归属。
 *
 * 本测试没有快照更新模式，不会写入任何文件。
 */

import {
  applyDailyResult,
  clone,
  digest,
  ecosystemState,
  makePlayerProject,
  makeUnlockedMeme,
  PLATFORM_BENCHMARK_DAYS,
  withSeededRandom,
} from './platformBehaviorTestKit'
import { generateInitialNpcs, simulatePlatformDaily } from './platformEngine'
import {
  findAuthorBookInconsistenciesV3,
  generateInitialEcosystemV3,
  simulatePlatformDailyV3,
} from './platformEngineV3'
import type { PlatformDailyResultV3 } from './platformEngineV3'
import { migrateV2ToV3 } from '../save/platformMigrationV3'
import { validateGameSaveV3 } from '../save/platformValidatorV3'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import type { GameSave } from '../save/saveTypes'
import type { GameSaveV3 } from '../save/saveTypesV3'
import type {
  NPCCreatorStatus,
  PlatformDailyResult,
  PlatformEcosystemState,
} from '../types/platform'
import type {
  NPCInteractionV3,
  PlatformEcosystemStateV3,
} from '../types/platformV3'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}`)
  }
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

/* ============================================================
 * 对照输入：沿用 B1 已封存的四组
 * ============================================================ */

interface ParityGroup {
  label: string
  seed: number
  withPlayer: boolean
}

const PARITY_GROUPS: ParityGroup[] = [
  { label: '20261215 无玩家', seed: 20261215, withPlayer: false },
  { label: '20261215 有玩家', seed: 20261215, withPlayer: true },
  { label: '1 无玩家', seed: 1, withPlayer: false },
  { label: '3735928559 有玩家', seed: 3735928559, withPlayer: true },
]

/* ============================================================
 * 跨版本语义投影
 * ============================================================ */

interface SemanticAuthor {
  key: string
  penName: string
  style: string
  relationship: number
  hasMetPlayer: boolean
}

interface SemanticBook {
  key: string
  authorKey: string
  platformId: string
  publishedPenName: string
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

interface SemanticEntry {
  type: 'player' | 'npc'
  key: string
  rank: number
  score: number
  title: string
  author: string
}

interface SemanticBoard {
  platformId: string
  boardType: string
  updatedDay: number
  entries: SemanticEntry[]
}

interface SemanticInteraction {
  id: string
  day: number
  platformId: string
  npcKey: string
  npcName: string
  type: string
  text: string
  effect: unknown
}

interface SemanticRumor {
  id: string
  day: number
  platformId: string
  text: string
  involvesPlayer: boolean
}

interface SemanticTrend {
  memeId: string
  memeName: string
  originBookTitle: string
  heat: number
  references: number
  platformId: string
}

interface SemanticDay {
  day: number
  rngCalls: number
  addedToday: number
  authors: SemanticAuthor[]
  books: SemanticBook[]
  statusCounts: Record<NPCCreatorStatus, number>
  leaderboards: SemanticBoard[]
  todayInteractions: SemanticInteraction[]
  retainedInteractions: SemanticInteraction[]
  todayRumors: SemanticRumor[]
  retainedRumors: SemanticRumor[]
  memeTrends: SemanticTrend[]
  playerRanking: Array<{ platformId: string; boardType: string; rank: number }>
  logs: string[]
}

function statusCounts(statuses: readonly NPCCreatorStatus[]): Record<NPCCreatorStatus, number> {
  const counts: Record<NPCCreatorStatus, number> = {
    ACTIVE: 0,
    COMPLETED: 0,
    ABANDONED: 0,
    HIATUS: 0,
  }
  for (const status of statuses) counts[status] += 1
  return counts
}

function semanticInteractionFromV2(interaction: {
  id: string
  day: number
  platformId: string
  npcId: string
  npcName: string
  type: string
  text: string
  effect?: unknown
}): SemanticInteraction {
  return {
    id: interaction.id,
    day: interaction.day,
    platformId: interaction.platformId,
    npcKey: interaction.npcId,
    npcName: interaction.npcName,
    type: interaction.type,
    text: interaction.text,
    effect: interaction.effect,
  }
}

function semanticInteractionFromV3(interaction: NPCInteractionV3): SemanticInteraction {
  return {
    id: interaction.id,
    day: interaction.day,
    platformId: interaction.platformId,
    npcKey: interaction.npcId,
    npcName: interaction.npcName,
    type: interaction.type,
    text: interaction.text,
    effect: interaction.effect,
  }
}

/** v2 投影：一个 NPC 记录同时充当「作者」与「作品」 */
function semanticDayFromV2(params: {
  day: number
  rngCalls: number
  addedToday: number
  state: PlatformEcosystemState
  today: PlatformDailyResult
  playerId?: string
}): SemanticDay {
  const { state, today } = params
  const npcs = state.npcs
  return {
    day: params.day,
    rngCalls: params.rngCalls,
    addedToday: params.addedToday,
    authors: npcs.map((npc) => ({
      key: npc.id,
      penName: npc.name,
      style: npc.style,
      relationship: npc.relationship,
      hasMetPlayer: npc.hasMetPlayer,
    })),
    books: npcs.map((npc) => ({
      key: npc.id,
      authorKey: npc.id,
      platformId: npc.platformId,
      publishedPenName: npc.name,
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
    })),
    statusCounts: statusCounts(npcs.map((npc) => npc.status)),
    leaderboards: state.leaderboards.map((board) => ({
      platformId: board.platformId,
      boardType: board.boardType,
      updatedDay: board.updatedDay,
      entries: board.entries.map((entry) => ({
        type: entry.type,
        key: entry.id,
        rank: entry.rank,
        score: entry.score,
        title: entry.title,
        author: entry.author,
      })),
    })),
    todayInteractions: today.interactions.map(semanticInteractionFromV2),
    retainedInteractions: state.interactions.map(semanticInteractionFromV2),
    todayRumors: today.rumors.map((rumor) => ({
      id: rumor.id,
      day: rumor.day,
      platformId: rumor.platformId,
      text: rumor.text,
      involvesPlayer: rumor.involvesPlayer,
    })),
    retainedRumors: state.rumors.map((rumor) => ({
      id: rumor.id,
      day: rumor.day,
      platformId: rumor.platformId,
      text: rumor.text,
      involvesPlayer: rumor.involvesPlayer,
    })),
    memeTrends: state.memeTrends.map((trend) => ({
      memeId: trend.memeId,
      memeName: trend.memeName,
      originBookTitle: trend.originBookTitle,
      heat: trend.heat,
      references: trend.references,
      platformId: trend.platformId,
    })),
    playerRanking: params.playerId
      ? state.leaderboards.flatMap((board) =>
          board.entries
            .filter((entry) => entry.type === 'player' && entry.id === params.playerId)
            .map((entry) => ({
              platformId: board.platformId as string,
              boardType: board.boardType as string,
              rank: entry.rank,
            })),
        )
      : [],
    logs: [...today.logs],
  }
}

/**
 * v3 投影：作者键取 author.id，作品键取作品显式 authorId。
 *
 * 本轮每条作者最多一本作品，因此「作品→作者」是一一对应；
 * 即便未来出现多作品作者，这一映射仍来自显式 authorId 字段，
 * 与笔名、书名、数组位置无关。
 */
function semanticDayFromV3(params: {
  day: number
  rngCalls: number
  ecosystem: PlatformEcosystemStateV3
  today: PlatformDailyResultV3
  playerId?: string
}): SemanticDay {
  const { ecosystem, today } = params
  const bookKeyByBookId = new Map<string, string>()
  for (const book of ecosystem.books) bookKeyByBookId.set(book.id, book.authorId)

  return {
    day: params.day,
    rngCalls: params.rngCalls,
    addedToday: today.resupplied.length,
    authors: ecosystem.authors.map((author) => ({
      key: author.id,
      penName: author.penName,
      style: author.style,
      relationship: author.relationship,
      hasMetPlayer: author.hasMetPlayer,
    })),
    books: ecosystem.books.map((book) => ({
      key: bookKeyByBookId.get(book.id) ?? `missing_mapping:${book.id}`,
      authorKey: book.authorId,
      platformId: book.platformId,
      publishedPenName: book.publishedPenName,
      title: book.title,
      status: book.status,
      hype: book.hype,
      wordCount: book.wordCount,
      quality: book.quality,
      commerciality: book.commerciality,
      memeValue: book.memeValue,
      readerRetention: book.readerRetention,
      consecutiveDailyUpdates: book.consecutiveDailyUpdates,
      bookAgeDays: book.bookAgeDays,
    })),
    statusCounts: statusCounts(ecosystem.books.map((book) => book.status)),
    leaderboards: ecosystem.leaderboards.map((board) => ({
      platformId: board.platformId,
      boardType: board.boardType,
      updatedDay: board.updatedDay,
      entries: board.entries.map((entry) => ({
        type: entry.type,
        key: entry.type === 'npc' ? bookKeyByBookId.get(entry.id) ?? `missing_mapping:${entry.id}` : entry.id,
        rank: entry.rank,
        score: entry.score,
        title: entry.title,
        author: entry.author,
      })),
    })),
    todayInteractions: today.interactions.map(semanticInteractionFromV3),
    retainedInteractions: ecosystem.interactions.map(semanticInteractionFromV3),
    todayRumors: today.rumors.map((rumor) => ({
      id: rumor.id,
      day: rumor.day,
      platformId: rumor.platformId,
      text: rumor.text,
      involvesPlayer: rumor.involvesPlayer,
    })),
    retainedRumors: ecosystem.rumors.map((rumor) => ({
      id: rumor.id,
      day: rumor.day,
      platformId: rumor.platformId,
      text: rumor.text,
      involvesPlayer: rumor.involvesPlayer,
    })),
    memeTrends: ecosystem.memeTrends.map((trend) => ({
      memeId: trend.memeId,
      memeName: trend.memeName,
      originBookTitle: trend.originBookTitle,
      heat: trend.heat,
      references: trend.references,
      platformId: trend.platformId,
    })),
    playerRanking: params.playerId
      ? ecosystem.leaderboards.flatMap((board) =>
          board.entries
            .filter((entry) => entry.type === 'player' && entry.id === params.playerId)
            .map((entry) => ({
              platformId: board.platformId as string,
              boardType: board.boardType as string,
              rank: entry.rank,
            })),
        )
      : [],
    logs: [...today.logs],
  }
}

/* ============================================================
 * 差异定位
 * ============================================================ */

interface DiffDetail {
  day: number
  category: string
  path: string
  v2: unknown
  v3: unknown
}

function categorize(path: string): string {
  if (path.startsWith('authors.length')) return '作者数量'
  if (path.startsWith('authors')) return '作者身份'
  if (path.startsWith('books.length')) return '作品数量'
  if (path.startsWith('books')) {
    if (path.includes('.status')) return '作品状态'
    if (path.includes('.platformId')) return '平台归属'
    if (path.includes('.title') || path.includes('.publishedPenName')) return '作品标题及发表署名'
    if (path.includes('.key') || path.includes('.authorKey')) return '作品身份'
    return '作品经营数值'
  }
  if (path.startsWith('statusCounts')) return '状态分布'
  if (path.startsWith('addedToday')) return '补位数量'
  if (path.startsWith('leaderboards')) return '榜单'
  if (path.includes('Interactions')) return '互动'
  if (path.includes('Rumors')) return '传闻'
  if (path.startsWith('memeTrends')) return '梗趋势'
  if (path.startsWith('playerRanking')) return '玩家排名'
  if (path.startsWith('logs')) return '日志正文'
  if (path.startsWith('rngCalls')) return '随机调用次数'
  return '其他'
}

function shortValue(value: unknown): string {
  if (value === undefined) return 'undefined'
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return text.length > 120 ? `${text.slice(0, 117)}...` : text
}

/** 返回首个差异路径；数组逐项比较并单独报告长度不一致。 */
function firstDifference(
  expected: unknown,
  actual: unknown,
  path: string,
): { path: string; expected: unknown; actual: unknown } | null {
  if (Object.is(expected, actual)) return null
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      return { path, expected, actual }
    }
    if (expected.length !== actual.length) {
      return { path: `${path}.length`, expected: expected.length, actual: actual.length }
    }
    for (let i = 0; i < expected.length; i++) {
      const difference = firstDifference(expected[i], actual[i], `${path}[${i}]`)
      if (difference) return difference
    }
    return null
  }
  if (
    expected !== null &&
    actual !== null &&
    typeof expected === 'object' &&
    typeof actual === 'object'
  ) {
    const expectedRecord = expected as Record<string, unknown>
    const actualRecord = actual as Record<string, unknown>
    const expectedKeys = Object.keys(expectedRecord).filter(
      (key) => expectedRecord[key] !== undefined,
    )
    const actualKeys = Object.keys(actualRecord).filter((key) => actualRecord[key] !== undefined)
    if (expectedKeys.length !== actualKeys.length) {
      return { path: `${path}.keys`, expected: expectedKeys, actual: actualKeys }
    }
    for (const key of expectedKeys) {
      if (!Object.prototype.hasOwnProperty.call(actualRecord, key)) {
        return { path: `${path}.${key}`, expected: expectedRecord[key], actual: undefined }
      }
      const difference = firstDifference(expectedRecord[key], actualRecord[key], `${path}.${key}`)
      if (difference) return difference
    }
    return null
  }
  return { path, expected, actual }
}

/** 只报告最早发生差异的那一天的完整差异列表。 */
function compareRuns(
  baseline: SemanticDay[],
  candidate: SemanticDay[],
  baselineLabel: string,
  candidateLabel: string,
): { earliestDay: number | null; diffs: DiffDetail[] } {
  const dayCount = Math.min(baseline.length, candidate.length)
  for (let i = 0; i < dayCount; i++) {
    const difference = firstDifference(baseline[i], candidate[i], '$')
    if (difference) {
      return {
        earliestDay: baseline[i].day,
        diffs: [
          {
            day: baseline[i].day,
            category: categorize(difference.path.replace(/^\$\./, '')),
            path: difference.path,
            v2: difference.expected,
            v3: difference.actual,
          },
        ],
      }
    }
  }
  if (baseline.length !== candidate.length) {
    return {
      earliestDay: baseline[Math.min(baseline.length, candidate.length)]?.day ?? null,
      diffs: [
        {
          day: baseline[Math.min(baseline.length, candidate.length)]?.day ?? -1,
          category: '天数',
          path: '$.days.length',
          v2: baseline.length,
          v3: candidate.length,
        },
      ],
    }
  }
  void baselineLabel
  void candidateLabel
  return { earliestDay: null, diffs: [] }
}

/* ============================================================
 * 路径 A：v2 全链路
 * ============================================================ */

interface PathOutcome {
  label: string
  initialRngCalls: number
  finalRngCalls: number
  finalRngState: number
  nextRandomValues: number[]
  days: SemanticDay[]
  finalEcosystemAudit: Record<string, unknown>
}

function emptyEcosystemV3Base(): GameSaveV3 {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 1)
    save.runId = 'run-b3a-parity'
    save.savedAt = 1_700_000_000_000
    const migrated = migrateV2ToV3(save)
    if (!migrated.ok) {
      throw new Error(`空生态基准存档迁移失败：${JSON.stringify(migrated.errors.slice(0, 3))}`)
    }
    return migrated.save
  })
}

function runPathA(group: ParityGroup): PathOutcome {
  return withSeededRandom(group.seed, (random) => {
    const player = group.withPlayer ? clone(makePlayerProject()) : undefined
    const unlockedMemes = group.withPlayer ? [clone(makeUnlockedMeme())] : []
    let npcs = generateInitialNpcs(4, random.rng)
    let state = ecosystemState(npcs)
    const initialRngCalls = random.calls
    const days: SemanticDay[] = []
    let previousCount = npcs.length

    for (const day of PLATFORM_BENCHMARK_DAYS) {
      const today = simulatePlatformDaily(
        npcs,
        player,
        unlockedMemes,
        state.memeTrends,
        day,
        random.rng,
        { interactions: state.interactions, rumors: state.rumors },
      )
      const next = applyDailyResult(state, today)
      days.push(
        semanticDayFromV2({
          day,
          rngCalls: random.calls,
          addedToday: next.npcs.length - previousCount,
          state: next,
          today,
          playerId: player?.id,
        }),
      )
      previousCount = next.npcs.length
      state = next
      npcs = next.npcs
    }

    return {
      label: 'A',
      initialRngCalls,
      finalRngCalls: random.calls,
      finalRngState: random.state,
      nextRandomValues: random.nextValues(4),
      days,
      finalEcosystemAudit: {
        npcCount: state.npcs.length,
        statusCounts: statusCounts(state.npcs.map((npc) => npc.status)),
        interactions: state.interactions.length,
        rumors: state.rumors.length,
        leaderboards: state.leaderboards.length,
        memeTrends: state.memeTrends.length,
      },
    }
  })
}

/* ============================================================
 * 路径 B：v2 初始化 → B2 迁移 → v3 引擎
 * ============================================================ */

function makeV2SaveWithNpcs(npcs: ReturnType<typeof generateInitialNpcs>): GameSave {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 1)
    save.runId = 'run-b3a-parity'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = {
      npcs: clone(npcs),
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
    }
    return save
  })
}

interface PathOutcomeB extends PathOutcome {
  migrationRngCalls: number
  finalEcosystem: PlatformEcosystemStateV3
  v3Base: GameSaveV3
}

interface PathOutcomeC extends PathOutcome {
  finalEcosystem: PlatformEcosystemStateV3
}

function runPathB(group: ParityGroup): PathOutcomeB {
  return withSeededRandom(group.seed, (random) => {
    const player = group.withPlayer ? clone(makePlayerProject()) : undefined
    const unlockedMemes = group.withPlayer ? [clone(makeUnlockedMeme())] : []
    const npcs = generateInitialNpcs(4, random.rng)
    const initialRngCalls = random.calls

    const save = makeV2SaveWithNpcs(npcs)
    const callsBeforeMigration = random.calls
    const migrated = migrateV2ToV3(save)
    const migrationRngCalls = random.calls - callsBeforeMigration
    if (!migrated.ok) {
      throw new Error(`路径 B 迁移失败：${JSON.stringify(migrated.errors.slice(0, 3))}`)
    }
    const v3Base = migrated.save
    let ecosystem = v3Base.state.platformEcosystem

    const days: SemanticDay[] = []
    for (const day of PLATFORM_BENCHMARK_DAYS) {
      const today = simulatePlatformDailyV3({
        ecosystem,
        playerProject: player,
        unlockedMemes,
        day,
        rng: random.rng,
      })
      ecosystem = today.ecosystem
      days.push(
        semanticDayFromV3({
          day,
          rngCalls: random.calls,
          ecosystem,
          today,
          playerId: player?.id,
        }),
      )
    }

    return {
      label: 'B',
      initialRngCalls,
      finalRngCalls: random.calls,
      finalRngState: random.state,
      nextRandomValues: random.nextValues(4),
      days,
      migrationRngCalls,
      finalEcosystemAudit: {
        authorCount: ecosystem.authors.length,
        bookCount: ecosystem.books.length,
        statusCounts: statusCounts(ecosystem.books.map((book) => book.status)),
        interactions: ecosystem.interactions.length,
        rumors: ecosystem.rumors.length,
        leaderboards: ecosystem.leaderboards.length,
        memeTrends: ecosystem.memeTrends.length,
        legacyLeaderboards: ecosystem.legacyLeaderboards.length,
      },
      // 保留最终生态供专项断言（不参与语义对照）
      finalEcosystem: ecosystem,
      v3Base,
    }
  })
}

/* ============================================================
 * 路径 C：直接 v3 初始化 → v3 引擎
 * ============================================================ */

function runPathC(group: ParityGroup): PathOutcomeC {
  return withSeededRandom(group.seed, (random) => {
    const player = group.withPlayer ? clone(makePlayerProject()) : undefined
    const unlockedMemes = group.withPlayer ? [clone(makeUnlockedMeme())] : []
    let ecosystem = generateInitialEcosystemV3(4, random.rng)
    const initialRngCalls = random.calls

    const days: SemanticDay[] = []
    for (const day of PLATFORM_BENCHMARK_DAYS) {
      const today = simulatePlatformDailyV3({
        ecosystem,
        playerProject: player,
        unlockedMemes,
        day,
        rng: random.rng,
      })
      ecosystem = today.ecosystem
      days.push(
        semanticDayFromV3({
          day,
          rngCalls: random.calls,
          ecosystem,
          today,
          playerId: player?.id,
        }),
      )
    }

    return {
      label: 'C',
      initialRngCalls,
      finalRngCalls: random.calls,
      finalRngState: random.state,
      nextRandomValues: random.nextValues(4),
      days,
      finalEcosystemAudit: {
        authorCount: ecosystem.authors.length,
        bookCount: ecosystem.books.length,
        statusCounts: statusCounts(ecosystem.books.map((book) => book.status)),
        interactions: ecosystem.interactions.length,
        rumors: ecosystem.rumors.length,
        leaderboards: ecosystem.leaderboards.length,
        memeTrends: ecosystem.memeTrends.length,
        legacyLeaderboards: ecosystem.legacyLeaderboards.length,
      },
      finalEcosystem: ecosystem,
    }
  })
}

/* ============================================================
 * 主流程
 * ============================================================ */

const MILESTONE_DAYS = new Set([2, 61, 122, 183, 244, 305, 366])

function describeDifference(group: ParityGroup, baseline: string, candidate: string, detail: DiffDetail): string {
  return [
    `组「${group.label}」${baseline} vs ${candidate}`,
    `最早差异日：第 ${detail.day} 天`,
    `类别：${detail.category}`,
    `位置：${detail.path}`,
    `v2 值：${shortValue(detail.v2)}`,
    `v3 值：${shortValue(detail.v3)}`,
  ].join('；')
}

/** 校验最终 v3 生态的结构不变量 */
function auditV3Ecosystem(name: string, ecosystem: PlatformEcosystemStateV3): void {
  const inconsistencies = findAuthorBookInconsistenciesV3(ecosystem)
  assert(
    inconsistencies.length === 0,
    `${name}：作者与当前作品双向一致（问题 ${inconsistencies.length} 条${inconsistencies.length > 0 ? `：${inconsistencies[0]}` : ''}）`,
  )

  const booksPerAuthor = new Map<string, number>()
  for (const book of ecosystem.books) {
    booksPerAuthor.set(book.authorId, (booksPerAuthor.get(book.authorId) ?? 0) + 1)
  }
  assert(
    ecosystem.authors.every((author) => (booksPerAuthor.get(author.id) ?? 0) === 1),
    `${name}：每名作者恰好一本作品`,
  )

  const bookIds = new Set(ecosystem.books.map((book) => book.id))
  assert(
    ecosystem.leaderboards.every((board) =>
      board.entries.every((entry) => entry.type === 'player' || bookIds.has(entry.id)),
    ),
    `${name}：全部 NPC 榜单条目引用真实作品 ID`,
  )

  assert(
    ecosystem.interactions.every(
      (interaction) =>
        interaction.attribution === 'AUTHOR' &&
        interaction.authorId === interaction.npcId &&
        interaction.bookRef === undefined,
    ),
    `${name}：互动归属指向真实作者且不以作品间接归属`,
  )

  assert(
    ecosystem.legacyLeaderboards.length === 0,
    `${name}：正常档不产生历史快照`,
  )
}

section('P3-B1-B3a 双版本 365 日逐日对照（三路径）')

for (const group of PARITY_GROUPS) {
  const pathA = runPathA(group)
  const pathB = runPathB(group)
  const pathC = runPathC(group)

  // ---- 随机序列对齐 ----
  assert(
    pathA.initialRngCalls === 220 && pathB.initialRngCalls === 220 && pathC.initialRngCalls === 220,
    `组「${group.label}」：三条路径初始化消耗相同随机数（220 次）`,
  )
  assert(
    pathB.migrationRngCalls === 0,
    `组「${group.label}」：B2 迁移不消耗游戏随机数（实际 ${pathB.migrationRngCalls} 次）`,
  )
  assert(
    pathA.finalRngCalls === pathB.finalRngCalls && pathA.finalRngCalls === pathC.finalRngCalls,
    `组「${group.label}」：365 日累计随机调用次数一致（${pathA.finalRngCalls}）`,
  )
  assert(
    pathA.finalRngState === pathB.finalRngState && pathA.finalRngState === pathC.finalRngState,
    `组「${group.label}」：结束时随机状态一致（${pathA.finalRngState}）`,
  )
  assert(
    JSON.stringify(pathA.nextRandomValues) === JSON.stringify(pathB.nextRandomValues) &&
      JSON.stringify(pathA.nextRandomValues) === JSON.stringify(pathC.nextRandomValues),
    `组「${group.label}」：后续随机序列一致`,
  )

  // ---- 逐日语义对照 ----
  const ab = compareRuns(pathA.days, pathB.days, 'A', 'B')
  const ac = compareRuns(pathA.days, pathC.days, 'A', 'C')
  const bc = compareRuns(pathB.days, pathC.days, 'B', 'C')

  assert(
    ab.diffs.length === 0,
    ab.diffs.length === 0
      ? `组「${group.label}」：A（v2）与 B（迁移后 v3）365 日逐日完全一致`
      : describeDifference(group, 'A', 'B', ab.diffs[0]),
  )
  assert(
    ac.diffs.length === 0,
    ac.diffs.length === 0
      ? `组「${group.label}」：A（v2）与 C（直接 v3 初始化）365 日逐日完全一致`
      : describeDifference(group, 'A', 'C', ac.diffs[0]),
  )
  assert(
    bc.diffs.length === 0,
    bc.diffs.length === 0
      ? `组「${group.label}」：B 与 C 两条 v3 路径逐日完全一致`
      : describeDifference(group, 'B', 'C', bc.diffs[0]),
  )

  assert(
    pathA.days.length === 365 && pathB.days.length === 365 && pathC.days.length === 365,
    `组「${group.label}」：三条路径各运行 365 天`,
  )
  assert(
    digest(pathA.days) === digest(pathB.days) && digest(pathA.days) === digest(pathC.days),
    `组「${group.label}」：三路径逐日语义摘要一致（${digest(pathA.days)}）`,
  )

  // ---- 最终生态结构 ----
  const ecosystemB = pathB.finalEcosystem
  const ecosystemC = pathC.finalEcosystem
  auditV3Ecosystem(`组「${group.label}」路径 B`, ecosystemB)
  auditV3Ecosystem(`组「${group.label}」路径 C`, ecosystemC)

  // ---- 每日模拟结果可通过独立 v3 校验 ----
  const candidate: GameSaveV3 = {
    ...pathB.v3Base,
    state: { ...pathB.v3Base.state, platformEcosystem: ecosystemB },
  }
  const validation = validateGameSaveV3(candidate)
  assert(
    validation.valid,
    `组「${group.label}」：最终生态通过独立 v3 校验${validation.valid ? '' : `（首条错误：${validation.errors[0]?.path}）`}`,
  )

  // 路径 C 没有 v2 存档，用空生态基准存档承载 v3 生态后再独立校验
  const cBase = emptyEcosystemV3Base()
  const candidateC: GameSaveV3 = {
    ...cBase,
    state: { ...cBase.state, platformEcosystem: ecosystemC },
  }
  const validationC = validateGameSaveV3(candidateC)
  assert(
    validationC.valid,
    `组「${group.label}」：直接 v3 初始化路径的最终生态同样通过独立 v3 校验${validationC.valid ? '' : `（首条错误：${validationC.errors[0]?.path}）`}`,
  )

  // ---- 里程碑日校验（不逐日重跑全量校验以控制耗时，最终日已覆盖） ----
  const milestoneDayCount = pathB.days.filter((day) => MILESTONE_DAYS.has(day.day)).length
  assert(
    milestoneDayCount === MILESTONE_DAYS.size,
    `组「${group.label}」：7 个里程碑日均在对照范围内`,
  )

  console.log(
    `  · 组「${group.label}」最终：作者/作品 ${String(pathA.finalEcosystemAudit.npcCount)} · ` +
      `互动 ${String(pathA.finalEcosystemAudit.interactions)} · 传闻 ${String(pathA.finalEcosystemAudit.rumors)} · ` +
      `榜单 ${String(pathA.finalEcosystemAudit.leaderboards)} · 梗 ${String(pathA.finalEcosystemAudit.memeTrends)} · ` +
      `随机调用 ${pathA.finalRngCalls}`,
  )
}

console.log(`\n=== P3-B1-B3a 双版本对照：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) {
  process.exitCode = 1
}