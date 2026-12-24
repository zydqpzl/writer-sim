/**
 * 独立 v3 平台生态模拟引擎（P3-B1-B3a）
 *
 * 与正式 v2 引擎（platformEngine.ts）并列，不接入正式游戏启动链、useGame 结算、
 * 正式存档读写或任何 UI。正式游戏继续运行 v2。
 *
 * 结构原则：
 * - 作者承担身份（笔名、风格、与玩家的关系、是否见过玩家、当前活跃作品指针）。
 * - 作品承担经营数值（平台、署名快照、状态、热度、字数、质量、商业性、梗值、追读率、
 *   连续更新、书龄）。
 * - 每名作者当前最多一本 ACTIVE 作品；完结/弃更与清除 activeBookId 在同一次状态转换内完成。
 * - 补位仍创建「新作者 + 新作品」，不让已完结/弃更作者自动开第二本书（连续开书属 P3-B1-E）。
 * - 经营公式、随机顺序、榜单公式、互动文本、截断规则全部与 v2 共用 platformNpcWork 中的纯逻辑。
 * - 每日模拟对传入对象完全只读：入口先复制生态，再在副本上结算。
 */

import { PLATFORMS } from '../data/platforms'
import { createSequentialEntityIdAllocator } from './entityIdAllocator'
import {
  clamp,
  computeBookScore,
  PLATFORM_BOARD_TYPES,
  randomPick,
  rollInteractionPlan,
  rollNpcProfile,
  simulateNpcWorkDay,
} from './platformNpcWork'
import { NOVEL_PLATFORM_IDS } from '../types/platform'
import type { AuthorMeme, WriterProject } from '../types/career'
import type {
  BoardType,
  LeaderboardEntry,
  NPCCreatorStyle,
  NovelPlatformId,
  PlatformMemeTrend,
  PlatformRumor,
} from '../types/platform'
import type {
  LeaderboardEntryV3,
  LeaderboardV3,
  LegacyLeaderboardSnapshotV3,
  NPCAuthor,
  NPCBook,
  NPCInteractionV3,
  PlatformEcosystemStateV3,
} from '../types/platformV3'

/** v3 作者 ID 命名空间，与 v2 旧 NPC 编号保持同一命名空间以便无损保留旧身份 */
export const V3_AUTHOR_ID_PREFIX = 'npc'
/** v3 NPC 作品 ID 独立命名空间 */
export const V3_BOOK_ID_PREFIX = 'npcbook'

/** 榜单条目中与作品无关的玩家项目引用 */
export type ReferenceKindV3 = 'player-project' | 'npc-book' | 'unknown-npc-book'

/* ============================================================
 * 纯结构工具
 * ============================================================ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 深拷贝为全新对象树；保留 undefined 可选字段，不触发原型写入。 */
function cloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item)) as unknown as T
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const target: Record<string, unknown> = {}
    for (const key of Object.keys(source)) {
      Object.defineProperty(target, key, {
        value: cloneValue(source[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return target as T
  }
  return value
}

/** 复制生态；历史快照与传闻/梗趋势都在副本内，原对象不被触碰。 */
export function clonePlatformEcosystemV3(
  ecosystem: PlatformEcosystemStateV3,
): PlatformEcosystemStateV3 {
  return cloneValue(ecosystem)
}

/* ============================================================
 * 初始化
 * ============================================================ */

/**
 * 直接 v3 初始化：每个平台若干名 ACTIVE 作者，一人一本初始作品。
 *
 * 随机调用顺序与 v2 generateInitialNpcs 完全一致（同一 rollNpcProfile），
 * 因此相同种子下作者编号、笔名、书名与 v2 NPC 一一对应。
 */
export function generateInitialEcosystemV3(
  countPerPlatform: number = 4,
  rng: () => number = Math.random,
): PlatformEcosystemStateV3 {
  const authors: NPCAuthor[] = []
  const books: NPCBook[] = []
  const allocateAuthorId = createSequentialEntityIdAllocator(V3_AUTHOR_ID_PREFIX, [])
  const allocateBookId = createSequentialEntityIdAllocator(V3_BOOK_ID_PREFIX, [])

  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    for (let i = 0; i < countPerPlatform; i++) {
      const activeTitles = books
        .filter((book) => book.platformId === platformId && book.status === 'ACTIVE')
        .map((book) => book.title)
      const roll = rollNpcProfile(platformId, rng, activeTitles)
      const authorId = allocateAuthorId()
      const bookId = allocateBookId()
      authors.push({
        id: authorId,
        penName: roll.name,
        style: roll.style,
        activeBookId: bookId,
        relationship: 0,
        hasMetPlayer: false,
      })
      books.push({
        id: bookId,
        authorId,
        platformId,
        publishedPenName: roll.name,
        title: roll.title,
        status: 'ACTIVE',
        hype: roll.hype,
        wordCount: roll.wordCount,
        quality: roll.quality,
        commerciality: roll.commerciality,
        memeValue: roll.memeValue,
        readerRetention: roll.readerRetention,
        consecutiveDailyUpdates: roll.consecutiveDailyUpdates,
        bookAgeDays: roll.bookAgeDays,
        ...(roll.siteMeta ? { siteMeta: roll.siteMeta } : {}),
      })
    }
  }

  return {
    authors,
    books,
    leaderboards: [],
    interactions: [],
    rumors: [],
    memeTrends: [],
    legacyLeaderboards: [],
  }
}

/* ============================================================
 * 身份索引与查询
 * ============================================================ */

export interface PlatformIndexV3 {
  readonly authorById: ReadonlyMap<string, NPCAuthor>
  readonly bookById: ReadonlyMap<string, NPCBook>
  readonly authorIdByBookId: ReadonlyMap<string, string>
  readonly bookIdsByAuthorId: ReadonlyMap<string, readonly string[]>
  /** 作者 activeBookId 指针；无活跃作品时不存在该键 */
  readonly activeBookIdByAuthorId: ReadonlyMap<string, string>
  readonly activeBookIdsByPlatform: ReadonlyMap<NovelPlatformId, readonly string[]>
  /** 重复实体编号：不覆盖、不隐藏，交由调用方诊断或拒绝 */
  readonly duplicateAuthorIds: readonly string[]
  readonly duplicateBookIds: readonly string[]
}

/**
 * 构建一次模拟所需的局部索引。
 *
 * 遍历顺序与原始数组一致，索引不改变任何数组顺序；
 * 重复 ID 保留首次出现的实体并单独记录，绝不通过 Map 覆盖隐藏异常。
 */
export function buildPlatformIndexV3(
  ecosystem: Pick<PlatformEcosystemStateV3, 'authors' | 'books'>,
): PlatformIndexV3 {
  const authorById = new Map<string, NPCAuthor>()
  const bookById = new Map<string, NPCBook>()
  const authorIdByBookId = new Map<string, string>()
  const bookIdsByAuthorId = new Map<string, string[]>()
  const activeBookIdByAuthorId = new Map<string, string>()
  const activeBookIdsByPlatform = new Map<NovelPlatformId, string[]>()
  const duplicateAuthorIds: string[] = []
  const duplicateBookIds: string[] = []

  for (const author of ecosystem.authors) {
    if (authorById.has(author.id)) {
      if (!duplicateAuthorIds.includes(author.id)) duplicateAuthorIds.push(author.id)
      continue
    }
    authorById.set(author.id, author)
    if (author.activeBookId !== null) {
      activeBookIdByAuthorId.set(author.id, author.activeBookId)
    }
  }

  for (const book of ecosystem.books) {
    if (bookById.has(book.id)) {
      if (!duplicateBookIds.includes(book.id)) duplicateBookIds.push(book.id)
      continue
    }
    bookById.set(book.id, book)
    authorIdByBookId.set(book.id, book.authorId)
    const authorBooks = bookIdsByAuthorId.get(book.authorId)
    if (authorBooks) {
      authorBooks.push(book.id)
    } else {
      bookIdsByAuthorId.set(book.authorId, [book.id])
    }
    if (book.status === 'ACTIVE') {
      const platformBooks = activeBookIdsByPlatform.get(book.platformId)
      if (platformBooks) {
        platformBooks.push(book.id)
      } else {
        activeBookIdsByPlatform.set(book.platformId, [book.id])
      }
    }
  }

  return {
    authorById,
    bookById,
    authorIdByBookId,
    bookIdsByAuthorId,
    activeBookIdByAuthorId,
    activeBookIdsByPlatform,
    duplicateAuthorIds,
    duplicateBookIds,
  }
}

/** 通过作者 ID 查询作者 */
export function getAuthorV3(index: PlatformIndexV3, authorId: string): NPCAuthor | undefined {
  return index.authorById.get(authorId)
}

/** 通过作品 ID 查询作品 */
export function getBookV3(index: PlatformIndexV3, bookId: string): NPCBook | undefined {
  return index.bookById.get(bookId)
}

/** 查询作品所属作者 */
export function getBookAuthorV3(
  index: PlatformIndexV3,
  bookId: string,
): NPCAuthor | undefined {
  const authorId = index.authorIdByBookId.get(bookId)
  return authorId === undefined ? undefined : index.authorById.get(authorId)
}

/** 查询作者当前活跃作品 */
export function getActiveBookV3(
  index: PlatformIndexV3,
  authorId: string,
): NPCBook | undefined {
  const bookId = index.activeBookIdByAuthorId.get(authorId)
  return bookId === undefined ? undefined : index.bookById.get(bookId)
}

/** 查询作者全部历史作品（含当前活跃作品），顺序与作品数组一致 */
export function getAuthorBooksV3(
  index: PlatformIndexV3,
  authorId: string,
): NPCBook[] {
  const bookIds = index.bookIdsByAuthorId.get(authorId) ?? []
  const books: NPCBook[] = []
  for (const bookId of bookIds) {
    const book = index.bookById.get(bookId)
    if (book) books.push(book)
  }
  return books
}

/** 查询指定平台的 ACTIVE 作品，顺序与作品数组一致 */
export function getPlatformActiveBooksV3(
  index: PlatformIndexV3,
  platformId: NovelPlatformId,
): NPCBook[] {
  const bookIds = index.activeBookIdsByPlatform.get(platformId) ?? []
  const books: NPCBook[] = []
  for (const bookId of bookIds) {
    const book = index.bookById.get(bookId)
    if (book) books.push(book)
  }
  return books
}

/**
 * 区分玩家项目与 NPC 作品引用。
 *
 * 同一个字符串可能既是玩家项目 ID 又是 NPC 作品 ID，
 * 因此必须结合榜单条目类型判定，不能只按 ID 查表。
 */
export function classifyReferenceV3(
  index: PlatformIndexV3,
  entry: Pick<LeaderboardEntry, 'type' | 'id'>,
): ReferenceKindV3 {
  if (entry.type === 'player') return 'player-project'
  return index.bookById.has(entry.id) ? 'npc-book' : 'unknown-npc-book'
}

/* ============================================================
 * 榜单
 * ============================================================ */

/**
 * 计算某个平台的某个榜单。
 *
 * NPC 条目使用作品 ID，展示署名使用发表署名快照 publishedPenName；
 * 玩家条目保持原 WriterProject.id 与 v2 完全一致的展示字段。
 */
export function computeLeaderboardV3(
  platformId: NovelPlatformId,
  boardType: BoardType,
  day: number,
  books: readonly NPCBook[],
  playerProject?: WriterProject,
): LeaderboardV3 {
  const platform = PLATFORMS[platformId]
  const entries: LeaderboardEntryV3[] = []

  for (const book of books) {
    if (book.platformId !== platformId || book.status !== 'ACTIVE') continue
    entries.push({
      type: 'npc',
      id: book.id,
      rank: 0,
      score: computeBookScore(
        platform,
        boardType,
        book.quality,
        book.commerciality,
        book.memeValue,
        book.hype,
        book.readerRetention,
        book.wordCount,
        book.bookAgeDays,
      ),
      title: book.title,
      author: book.publishedPenName,
    })
  }

  if (
    playerProject &&
    playerProject.platformId === platformId &&
    playerProject.stage !== 'ABANDONED'
  ) {
    entries.push({
      type: 'player',
      id: playerProject.id,
      rank: 0,
      score: computeBookScore(
        platform,
        boardType,
        playerProject.quality,
        playerProject.commerciality,
        playerProject.memeValue,
        playerProject.metrics.currentHype,
        playerProject.readerRetention,
        playerProject.wordCount,
        day - playerProject.dayCreated,
      ),
      title: playerProject.title,
      author: '你',
    })
  }

  entries.sort((a, b) => b.score - a.score)
  entries.forEach((entry, index) => {
    entry.rank = index + 1
  })

  return { platformId, boardType, entries, updatedDay: day }
}

/** 计算某个平台的全部榜单，顺序与 v2 一致 */
export function computePlatformLeaderboardsV3(
  platformId: NovelPlatformId,
  day: number,
  books: readonly NPCBook[],
  playerProject?: WriterProject,
): LeaderboardV3[] {
  return PLATFORM_BOARD_TYPES.map((boardType) =>
    computeLeaderboardV3(platformId, boardType, day, books, playerProject),
  )
}

/* ============================================================
 * 作者互动
 * ============================================================ */

/** 一次互动引发的作者关系变更；调用方负责写回作者对象 */
export interface AuthorRelationshipUpdateV3 {
  authorId: string
  hasMetPlayer: true
  relationship: number
}

export interface AuthorInteractionResultV3 {
  interactions: NPCInteractionV3[]
  logs: string[]
  updates: AuthorRelationshipUpdateV3[]
}

/**
 * 处理作者对玩家的主动互动。
 *
 * 候选顺序、数量、类型、文本、效果与 v2 完全一致；只返回作者关系变更，
 * 不修改传入的作者或作品对象。作品经营数值不因互动改变。
 */
export function processAuthorInteractionsV3(
  playerProject: WriterProject,
  index: PlatformIndexV3,
  leaderboards: readonly LeaderboardV3[],
  day: number,
  allocateInteractionId: () => string,
  rng: () => number = Math.random,
): AuthorInteractionResultV3 {
  const interactions: NPCInteractionV3[] = []
  const logs: string[] = []
  const updates: AuthorRelationshipUpdateV3[] = []
  const working = new Map<string, { hasMetPlayer: boolean; relationship: number }>()

  // 只看玩家所在平台的榜单
  const playerRankings = leaderboards
    .filter(
      (lb) =>
        lb.platformId === playerProject.platformId &&
        lb.entries.some((entry) => entry.type === 'player'),
    )
    .map((lb) => ({
      boardType: lb.boardType,
      rank: lb.entries.find((entry) => entry.type === 'player')!.rank,
    }))

  if (playerRankings.length === 0) return { interactions, logs, updates }

  const bestRank = Math.min(...playerRankings.map((ranking) => ranking.rank))

  // 只有冲进前 15 名才会触发互动
  if (bestRank > 15) return { interactions, logs, updates }

  // 重复作者编号的历史异常不作为互动候选，与 v2 对重号 NPC 的处理一致
  const candidates: NPCAuthor[] = []
  for (const book of index.bookById.values()) {
    if (book.platformId !== playerProject.platformId || book.status !== 'ACTIVE') continue
    const author = index.authorById.get(book.authorId)
    if (!author) continue
    if (index.duplicateAuthorIds.includes(author.id)) continue
    if (author.hasMetPlayer && Math.abs(author.relationship) >= 20) continue
    candidates.push(author)
  }
  if (candidates.length === 0) return { interactions, logs, updates }

  // 最多触发 1-2 个互动
  const interactionCount = rng() < 0.7 ? 1 : 2
  const shuffled = [...candidates].sort(() => rng() - 0.5)
  const platform = PLATFORMS[playerProject.platformId]

  for (let i = 0; i < Math.min(interactionCount, shuffled.length); i++) {
    const author = shuffled[i]
    const current = working.get(author.id) ?? {
      hasMetPlayer: author.hasMetPlayer,
      relationship: author.relationship,
    }
    const plan = rollInteractionPlan(
      author.penName,
      platform.name,
      current.relationship,
      bestRank,
      rng,
    )

    interactions.push({
      id: allocateInteractionId(),
      day,
      platformId: playerProject.platformId,
      npcId: author.id,
      npcName: author.penName,
      type: plan.type,
      text: plan.text,
      effect: plan.effect,
      authorId: author.id,
      attribution: 'AUTHOR',
    })
    logs.push(plan.text)

    const next = {
      hasMetPlayer: true as const,
      relationship: clamp(
        current.relationship + (plan.effect.relationshipDelta ?? 0),
        -100,
        100,
      ),
    }
    working.set(author.id, next)
    const existing = updates.find((update) => update.authorId === author.id)
    if (existing) {
      existing.relationship = next.relationship
    } else {
      updates.push({ authorId: author.id, hasMetPlayer: true, relationship: next.relationship })
    }
  }

  return { interactions, logs, updates }
}

/* ============================================================
 * 梗传播
 * ============================================================ */

export interface MemeSpreadResultV3 {
  trends: PlatformMemeTrend[]
  playerHypeBoost: number
  logs: string[]
}

/** 适合玩梗的作品：作者风格为键盘侠/触手怪/质量怪，且作品 ACTIVE */
interface MemeFriendlyWork {
  author: NPCAuthor
  book: NPCBook
}

function collectMemeFriendlyWorks(index: PlatformIndexV3): MemeFriendlyWork[] {
  const works: MemeFriendlyWork[] = []
  for (const book of index.bookById.values()) {
    if (book.status !== 'ACTIVE') continue
    const author = index.authorById.get(book.authorId)
    if (!author) continue
    if (
      author.style === 'DRAMA_QUEEN' ||
      author.style === 'SPEED_RUN' ||
      author.style === 'QUALITY_MONSTER'
    ) {
      works.push({ author, book })
    }
  }
  return works
}

/**
 * 跨作品梗传播（v3 不可变实现）。
 *
 * 与 v2 processMemeSpread 的最终数值与随机调用顺序一致，但不再浅拷贝后改写内部对象：
 * 先复制趋势数组与每个趋势对象，再在副本上结算，传入的趋势不会被修改。
 */
export function processMemeSpreadV3(
  playerProject: WriterProject | undefined,
  index: PlatformIndexV3,
  currentTrends: readonly PlatformMemeTrend[],
  unlockedMemes: readonly AuthorMeme[],
  _day: number,
  rng: () => number = Math.random,
): MemeSpreadResultV3 {
  const updatedTrends: PlatformMemeTrend[] = currentTrends.map((trend) => ({ ...trend }))
  const logs: string[] = []
  let playerHypeBoost = 0

  if (unlockedMemes.length === 0) {
    return { trends: updatedTrends, playerHypeBoost, logs }
  }

  // 1. 已存在的梗趋势自然衰减
  for (const trend of updatedTrends) {
    trend.heat = clamp(trend.heat * 0.95, 0, 100)
  }

  // 2. 作者可能引用玩家已解锁的梗
  for (const meme of unlockedMemes) {
    const memeFriendlyWorks = collectMemeFriendlyWorks(index)
    if (memeFriendlyWorks.length === 0) continue

    // 每个梗每天有概率被某个作者引用
    const referenceCount = Math.floor(rng() * memeFriendlyWorks.length * 0.3)
    for (let i = 0; i < referenceCount; i++) {
      const picked = randomPick(memeFriendlyWorks, rng)
      const platform = PLATFORMS[picked.book.platformId]

      let trend = updatedTrends.find(
        (item) => item.memeId === meme.id && item.platformId === picked.book.platformId,
      )
      if (!trend) {
        trend = {
          memeId: meme.id,
          memeName: meme.name,
          originBookTitle: meme.originBookTitle,
          heat: 0,
          references: 0,
          platformId: picked.book.platformId,
        }
        updatedTrends.push(trend)
      }

      trend.references += 1
      trend.heat = clamp(trend.heat + 3 * platform.memeSpreadFactor, 0, 100)

      // 如果该作者与玩家同平台，给玩家作品带来热度
      if (playerProject && picked.book.platformId === playerProject.platformId) {
        playerHypeBoost += 2 * platform.memeSpreadFactor
        if (logs.length < 3) {
          logs.push(
            `【${platform.name}】NPC 作者「${picked.author.penName}」在新章里玩了你的梗「${meme.name}」，读者纷纷跑来围观你的书。`,
          )
        }
      }
    }
  }

  // 3. 玩家当前作品的梗值高时，可能诞生新平台热梗
  if (
    playerProject &&
    playerProject.memeValue >= 60 &&
    rng() < 0.05 * (playerProject.metrics.currentHype / 100)
  ) {
    const platform = PLATFORMS[playerProject.platformId]
    const newMemeName = `《${playerProject.title}》式名场面`
    let trend = updatedTrends.find(
      (item) =>
        item.memeId === `trend_${playerProject.id}` &&
        item.platformId === playerProject.platformId,
    )
    if (!trend) {
      trend = {
        memeId: `trend_${playerProject.id}`,
        memeName: newMemeName,
        originBookTitle: playerProject.title,
        heat: 10,
        references: 1,
        platformId: playerProject.platformId,
      }
      updatedTrends.push(trend)
    }
    trend.heat = clamp(trend.heat + 5, 0, 100)
    trend.references += 1
    logs.push(
      `【${platform.name}】你的书《${playerProject.title}》诞生了新梗「${newMemeName}」，正在被读者传播。`,
    )
  }

  // 只保留热度 > 1 的趋势，避免数组无限增长
  return { trends: updatedTrends.filter((trend) => trend.heat > 1), playerHypeBoost, logs }
}

/* ============================================================
 * 平台每日模拟
 * ============================================================ */

export interface PlatformDailyInputV3 {
  ecosystem: PlatformEcosystemStateV3
  /** 玩家当前在更作品；不推进、不修改该对象 */
  playerProject?: WriterProject
  unlockedMemes?: readonly AuthorMeme[]
  day: number
  rng?: () => number
  /** 每个平台目标 ACTIVE 生态位数量，默认 4（与 v2 一致） */
  activeTargetPerPlatform?: number
  /** 互动保留条数，默认 30（与正式结算一致） */
  interactionRetentionLimit?: number
  /** 传闻保留条数，默认 20（与正式结算一致） */
  rumorRetentionLimit?: number
}

export interface ResupplyRecordV3 {
  day: number
  platformId: NovelPlatformId
  authorId: string
  bookId: string
}

export interface PlatformDailyDiagnosticsV3 {
  /** 结构异常：重复作者/作品编号，不通过 Map 覆盖隐藏 */
  duplicateAuthorIds: string[]
  duplicateBookIds: string[]
  /** 跳过的异常作品（作者不存在等），不会在引擎内补造实体 */
  skippedBookIds: string[]
}

export interface PlatformDailyResultV3 {
  /** 完整的新生态：已应用补位、模拟、榜单、互动、梗传播与截断 */
  ecosystem: PlatformEcosystemStateV3
  /** 当日全部日志，顺序与 v2 一致：作品事件 → 互动 → 梗传播 */
  logs: string[]
  /** 当日新增传闻（未做历史截断） */
  rumors: PlatformRumor[]
  /** 当日新增互动（未做历史截断） */
  interactions: NPCInteractionV3[]
  memeTrends: PlatformMemeTrend[]
  playerHypeBoost: number
  /** 当日补位记录，用于校验补位日期与数量 */
  resupplied: ResupplyRecordV3[]
  diagnostics: PlatformDailyDiagnosticsV3
}

/**
 * 模拟 v3 平台生态的一天。
 *
 * 严格沿用 v2 顺序：
 * 1. 按平台顺序补足 ACTIVE 生态位（新作者 + 新作品）；
 * 2. 按作品顺序模拟 ACTIVE 作品；
 * 3. 按平台顺序计算全部榜单；
 * 4. 处理作者互动（仅玩家有作品时）；
 * 5. 处理梗传播；
 * 6. 生成传闻并按 20/30 截断。
 */
export function simulatePlatformDailyV3(input: PlatformDailyInputV3): PlatformDailyResultV3 {
  const rng = input.rng ?? Math.random
  const targetPerPlatform = input.activeTargetPerPlatform ?? 4
  const interactionLimit = input.interactionRetentionLimit ?? 30
  const rumorLimit = input.rumorRetentionLimit ?? 20
  const playerProject = input.playerProject
  const unlockedMemes = input.unlockedMemes ?? []

  // 入口一次性复制：调用方传入的作者、作品、趋势、榜单、互动、传闻、快照全部只读
  const ecosystem = clonePlatformEcosystemV3(input.ecosystem)

  // ID 分配器只建立一次：作者占用现存作者、历史互动的旧引用、历史快照中的旧编号
  const legacyNpcIds: string[] = []
  for (const snapshot of ecosystem.legacyLeaderboards) {
    for (const entry of snapshot.raw.entries) {
      if (entry.type === 'npc') legacyNpcIds.push(entry.id)
    }
  }
  const allocateAuthorId = createSequentialEntityIdAllocator(V3_AUTHOR_ID_PREFIX, [
    ...ecosystem.authors.map((author) => author.id),
    ...ecosystem.interactions.map((interaction) => interaction.npcId),
    ...legacyNpcIds,
  ])
  const allocateBookId = createSequentialEntityIdAllocator(
    V3_BOOK_ID_PREFIX,
    ecosystem.books.map((book) => book.id),
  )
  const allocateInteractionId = createSequentialEntityIdAllocator(
    'interaction',
    ecosystem.interactions.map((interaction) => interaction.id),
  )
  const allocateRumorId = createSequentialEntityIdAllocator(
    'rumor',
    ecosystem.rumors.map((rumor) => rumor.id),
  )

  // ---- 1. 补充各平台生态位：仍然是「新作者 + 新作品」 ----
  const resupplied: ResupplyRecordV3[] = []
  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    const activeCount = ecosystem.books.filter(
      (book) => book.platformId === platformId && book.status === 'ACTIVE',
    ).length
    for (let i = activeCount; i < targetPerPlatform; i++) {
      const activeTitles = ecosystem.books
        .filter((book) => book.platformId === platformId && book.status === 'ACTIVE')
        .map((book) => book.title)
      const roll = rollNpcProfile(platformId, rng, activeTitles)
      const authorId = allocateAuthorId()
      const bookId = allocateBookId()
      ecosystem.authors.push({
        id: authorId,
        penName: roll.name,
        style: roll.style,
        activeBookId: bookId,
        relationship: 0,
        hasMetPlayer: false,
      })
      ecosystem.books.push({
        id: bookId,
        authorId,
        platformId,
        publishedPenName: roll.name,
        title: roll.title,
        status: 'ACTIVE',
        hype: roll.hype,
        wordCount: roll.wordCount,
        quality: roll.quality,
        commerciality: roll.commerciality,
        memeValue: roll.memeValue,
        readerRetention: roll.readerRetention,
        consecutiveDailyUpdates: roll.consecutiveDailyUpdates,
        bookAgeDays: roll.bookAgeDays,
        ...(roll.siteMeta ? { siteMeta: roll.siteMeta } : {}),
      })
      resupplied.push({ day: input.day, platformId, authorId, bookId })
    }
  }

  // 一次模拟只建一次索引，避免每本书日结时全量扫描作者数组
  const index = buildPlatformIndexV3(ecosystem)
  const logs: string[] = []
  const skippedBookIds: string[] = []

  // ---- 2. 模拟每本 ACTIVE 作品 ----
  for (const book of ecosystem.books) {
    if (book.status !== 'ACTIVE') continue
    const author = index.authorById.get(book.authorId)
    if (!author) {
      // 结构异常时不做任何补造，直接记录并跳过
      if (!skippedBookIds.includes(book.id)) skippedBookIds.push(book.id)
      continue
    }
    const platform = PLATFORMS[book.platformId]
    const step = simulateNpcWorkDay(
      {
        authorName: author.penName,
        title: book.title,
        style: author.style,
        hype: book.hype,
        wordCount: book.wordCount,
        quality: book.quality,
        commerciality: book.commerciality,
        memeValue: book.memeValue,
        readerRetention: book.readerRetention,
        consecutiveDailyUpdates: book.consecutiveDailyUpdates,
        bookAgeDays: book.bookAgeDays,
      },
      platform,
      rng,
    )
    book.hype = step.hype
    book.wordCount = step.wordCount
    book.quality = step.quality
    book.commerciality = step.commerciality
    book.memeValue = step.memeValue
    book.readerRetention = step.readerRetention
    book.consecutiveDailyUpdates = step.consecutiveDailyUpdates
    book.bookAgeDays = step.bookAgeDays
    if (step.outcome !== 'UPDATED') {
      // 完结/弃更：同一次状态转换内清除作者活跃指针，保留作者与历史作品
      book.status = step.outcome
      if (author.activeBookId === book.id) author.activeBookId = null
    }
    logs.push(...step.logs)
  }

  // ---- 3. 计算全部榜单（替换实时榜单，历史快照原样保留） ----
  const leaderboards: LeaderboardV3[] = []
  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    leaderboards.push(
      ...computePlatformLeaderboardsV3(platformId, input.day, ecosystem.books, playerProject),
    )
  }
  ecosystem.leaderboards = leaderboards

  // ---- 4. 作者互动 ----
  const interactions: NPCInteractionV3[] = []
  if (playerProject) {
    const interactionResult = processAuthorInteractionsV3(
      playerProject,
      index,
      leaderboards,
      input.day,
      allocateInteractionId,
      rng,
    )
    interactions.push(...interactionResult.interactions)
    logs.push(...interactionResult.logs)
    for (const update of interactionResult.updates) {
      const author = index.authorById.get(update.authorId)
      if (!author) continue
      author.hasMetPlayer = update.hasMetPlayer
      author.relationship = update.relationship
    }
  }

  // ---- 5. 梗传播（输入不可变） ----
  const memeResult = processMemeSpreadV3(
    playerProject,
    index,
    ecosystem.memeTrends,
    unlockedMemes,
    input.day,
    rng,
  )
  logs.push(...memeResult.logs)
  ecosystem.memeTrends = memeResult.trends

  // ---- 6. 传闻：从日志里挑最劲爆的 1-3 条 ----
  const rumors: PlatformRumor[] = logs
    .filter((text) => text.includes('【'))
    .slice(0, 3)
    .map((text) => ({
      id: allocateRumorId(),
      day: input.day,
      platformId: (
        Object.keys(PLATFORMS).find((pid) =>
          text.includes(PLATFORMS[pid as NovelPlatformId].name),
        ) ?? 'ZHONGDIAN'
      ) as NovelPlatformId,
      text,
      involvesPlayer:
        playerProject !== undefined &&
        (text.includes('你') ||
          text.includes(playerProject.title) ||
          text.includes('你的')),
    }))

  // ---- 7. 截断规则与正式结算一致 ----
  ecosystem.interactions = [...ecosystem.interactions, ...interactions].slice(-interactionLimit)
  ecosystem.rumors = [...ecosystem.rumors, ...rumors].slice(-rumorLimit)

  return {
    ecosystem,
    logs,
    rumors,
    interactions,
    memeTrends: memeResult.trends,
    playerHypeBoost: memeResult.playerHypeBoost,
    resupplied,
    diagnostics: {
      duplicateAuthorIds: [...index.duplicateAuthorIds],
      duplicateBookIds: [...index.duplicateBookIds],
      skippedBookIds,
    },
  }
}

/* ============================================================
 * 只读辅助
 * ============================================================ */

/** 统计生态状态分布，便于测试与诊断 */
export function countBookStatusesV3(books: readonly NPCBook[]): Record<
  'ACTIVE' | 'COMPLETED' | 'ABANDONED' | 'HIATUS',
  number
> {
  const counts = { ACTIVE: 0, COMPLETED: 0, ABANDONED: 0, HIATUS: 0 }
  for (const book of books) counts[book.status] += 1
  return counts
}

/** 作品与作者指针的双向一致性检查；返回不满足项的说明，空数组表示一致 */
export function findAuthorBookInconsistenciesV3(
  ecosystem: Pick<PlatformEcosystemStateV3, 'authors' | 'books'>,
): string[] {
  const index = buildPlatformIndexV3(ecosystem)
  const issues: string[] = []
  for (const author of ecosystem.authors) {
    const activeBooks = getAuthorBooksV3(index, author.id).filter(
      (book) => book.status === 'ACTIVE',
    )
    if (activeBooks.length > 1) {
      issues.push(`作者 ${author.id} 存在 ${activeBooks.length} 本 ACTIVE 作品`)
    }
    if (author.activeBookId === null) {
      if (activeBooks.length > 0) {
        issues.push(`作者 ${author.id} 有 ACTIVE 作品但 activeBookId 为 null`)
      }
      continue
    }
    const book = index.bookById.get(author.activeBookId)
    if (!book) {
      issues.push(`作者 ${author.id} 的 activeBookId ${author.activeBookId} 不存在`)
      continue
    }
    if (book.authorId !== author.id) {
      issues.push(`作者 ${author.id} 的 activeBookId 指向他人作品 ${book.id}`)
    }
    if (book.status !== 'ACTIVE') {
      issues.push(`作者 ${author.id} 的 activeBookId 指向非 ACTIVE 作品 ${book.id}`)
    }
    if (activeBooks.length === 0) {
      issues.push(`作者 ${author.id} 没有 ACTIVE 作品但 activeBookId 非空`)
    }
  }
  for (const book of ecosystem.books) {
    if (!index.authorById.has(book.authorId)) {
      issues.push(`作品 ${book.id} 的作者 ${book.authorId} 不存在`)
    }
  }
  return issues
}

/** 平台生态中全部合法风格；供夹具与测试共享，避免各自硬编码 */
export const V3_NPC_STYLES: readonly NPCCreatorStyle[] = [
  'SPEED_RUN',
  'QUALITY_MONSTER',
  'DRAMA_QUEEN',
  'SLACKER',
  'TURTLE',
]

/** 平台顺序常量，供测试按 v2 结算顺序遍历 */
export const V3_PLATFORM_ORDER: readonly NovelPlatformId[] = NOVEL_PLATFORM_IDS

/** 历史快照只读访问；确认每日模拟后快照内容与顺序完全不变 */
export function getLegacySnapshotsV3(
  ecosystem: PlatformEcosystemStateV3,
): readonly LegacyLeaderboardSnapshotV3[] {
  return ecosystem.legacyLeaderboards
}

/** 判断对象是否是可安全用于 v3 引擎的生态（仅做浅层结构判断） */
export function isPlatformEcosystemV3(value: unknown): value is PlatformEcosystemStateV3 {
  if (!isPlainObject(value)) return false
  return (
    Array.isArray(value.authors) &&
    Array.isArray(value.books) &&
    Array.isArray(value.leaderboards) &&
    Array.isArray(value.interactions) &&
    Array.isArray(value.rumors) &&
    Array.isArray(value.memeTrends) &&
    Array.isArray(value.legacyLeaderboards)
  )
}