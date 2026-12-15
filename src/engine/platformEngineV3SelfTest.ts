/**
 * P3-B1-B3a：独立 v3 平台生态引擎专项
 *
 * 运行：npx tsx src/engine/platformEngineV3SelfTest.ts
 *
 * 覆盖：
 * - v3 初始化语义，以及与「v2 初始化 → B2 迁移」的身份对照；
 * - 每日模拟的补位、作品演化、榜单、互动、梗传播、截断与日志顺序；
 * - 输入不可变（深度冻结 + 调用前后深比较）与「不使用 Math.random」；
 * - 身份索引与查询辅助；
 * - 多作品及异常生态 16 项合成夹具；
 * - 历史快照只读、与重建实时榜单共存、多日运行后仍完整。
 *
 * 本测试不写入任何文件，也没有快照更新模式。
 */

import {
  buildPlatformIndexV3,
  classifyReferenceV3,
  countBookStatusesV3,
  findAuthorBookInconsistenciesV3,
  generateInitialEcosystemV3,
  getActiveBookV3,
  getAuthorBooksV3,
  getAuthorV3,
  getBookAuthorV3,
  getBookV3,
  getPlatformActiveBooksV3,
  processMemeSpreadV3,
  simulatePlatformDailyV3,
} from './platformEngineV3'
import { generateInitialNpcs } from './platformEngine'
import { clone, makePlayerProject, makeUnlockedMeme, stableStringify, withSeededRandom } from './platformBehaviorTestKit'
import { migrateV2ToV3 } from '../save/platformMigrationV3'
import { validateGameSaveV3 } from '../save/platformValidatorV3'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import type { GameSave } from '../save/saveTypes'
import type { GameSaveV3 } from '../save/saveTypesV3'
import type { PlatformMemeTrend } from '../types/platform'
import type {
  LegacyLeaderboardSnapshotV3,
  LeaderboardV3,
  NPCAuthor,
  NPCBook,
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
 * 夹具
 * ============================================================ */

function makeAuthor(overrides: Partial<NPCAuthor> = {}): NPCAuthor {
  return {
    id: 'npc_fixture',
    penName: '同名作者',
    style: 'SPEED_RUN',
    activeBookId: null,
    relationship: 0,
    hasMetPlayer: false,
    ...overrides,
  }
}

function makeBook(overrides: Partial<NPCBook> = {}): NPCBook {
  return {
    id: 'npcbook_fixture',
    authorId: 'npc_fixture',
    platformId: 'ZHONGDIAN',
    publishedPenName: '同名作者',
    title: '同名作品',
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

/** 生成「作者 + 单一作品」并自动维护 activeBookId */
function makeAuthorWithBook(
  authorOverrides: Partial<NPCAuthor> = {},
  bookOverrides: Partial<NPCBook> = {},
): { author: NPCAuthor; book: NPCBook } {
  const authorId = authorOverrides.id ?? 'npc_fixture'
  const book = makeBook({
    id: `npcbook_${authorId}`,
    authorId,
    publishedPenName: authorOverrides.penName ?? '同名作者',
    ...bookOverrides,
  })
  const author = makeAuthor({
    id: authorId,
    activeBookId: book.status === 'ACTIVE' ? book.id : null,
    ...authorOverrides,
  })
  if (book.status !== 'ACTIVE') author.activeBookId = null
  return { author, book }
}

function makeEcosystem(params: {
  authors?: NPCAuthor[]
  books?: NPCBook[]
  leaderboards?: LeaderboardV3[]
  interactions?: NPCInteractionV3[]
  rumors?: PlatformEcosystemStateV3['rumors']
  memeTrends?: PlatformMemeTrend[]
  legacyLeaderboards?: LegacyLeaderboardSnapshotV3[]
}): PlatformEcosystemStateV3 {
  return {
    authors: params.authors ?? [],
    books: params.books ?? [],
    leaderboards: params.leaderboards ?? [],
    interactions: params.interactions ?? [],
    rumors: params.rumors ?? [],
    memeTrends: params.memeTrends ?? [],
    legacyLeaderboards: params.legacyLeaderboards ?? [],
  }
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
    Object.freeze(value)
  }
  return value
}

/** 直接 v3 初始化并返回完整生态；显式传入受控 rng */
function seededInitialEcosystem(seed: number, countPerPlatform = 4): PlatformEcosystemStateV3 {
  return withSeededRandom(seed, (random) =>
    generateInitialEcosystemV3(countPerPlatform, random.rng),
  )
}

/** 构造真实合法的空白 v3 存档，用于承载生态后独立校验 */
function makeV3SaveBase(): GameSaveV3 {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 1)
    save.runId = 'run-b3a-v3-engine'
    save.savedAt = 1_700_000_000_000
    const migrated = migrateV2ToV3(save)
    if (!migrated.ok) throw new Error('空白基准存档迁移失败')
    return migrated.save
  })
}

function asV3Save(base: GameSaveV3, ecosystem: PlatformEcosystemStateV3): GameSaveV3 {
  return { ...base, state: { ...base.state, platformEcosystem: ecosystem } }
}

/** 构造 v2 存档夹具，用真实新局快照承载平台生态 */
function makeV2Save(ecosystem: Partial<GameSave['state']['platformEcosystem']> = {}): GameSave {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 1)
    save.runId = 'run-b3a-v3-engine'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = {
      npcs: [],
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
      ...ecosystem,
    }
    return save
  })
}

function migrateOrThrow(save: GameSave) {
  const result = migrateV2ToV3(save)
  if (!result.ok) {
    throw new Error(`夹具迁移失败：${JSON.stringify(result.errors.slice(0, 3))}`)
  }
  return result
}

/** 断言在调用期间完全不使用全局 Math.random */
function withForbiddenMathRandom<T>(run: () => T): T {
  const original = Math.random
  Math.random = () => {
    throw new Error('v3 引擎不得调用全局 Math.random')
  }
  try {
    return run()
  } finally {
    Math.random = original
  }
}

/* ============================================================
 * 1. v3 初始化语义
 * ============================================================ */

section('1. v3 初始化语义与 v2 身份对照')
{
  const seed = 20261215
  const initialized = withSeededRandom(seed, (random) => {
    const ecosystem = generateInitialEcosystemV3(4, random.rng)
    const callsAfterInit = random.calls
    const nextValues = random.nextValues(4)
    return { ecosystem, callsAfterInit, nextValues }
  })

  const { ecosystem } = initialized
  assert(ecosystem.authors.length === 20, '初始作者 20 人')
  assert(ecosystem.books.length === 20, '初始作品 20 本')
  assert(
    ecosystem.books.every((book) => book.status === 'ACTIVE'),
    '初始作品全部为 ACTIVE',
  )

  const perPlatform = new Map<string, number>()
  for (const book of ecosystem.books) {
    perPlatform.set(book.platformId, (perPlatform.get(book.platformId) ?? 0) + 1)
  }
  assert(
    [...perPlatform.values()].length === 5 && [...perPlatform.values()].every((count) => count === 4),
    '五个平台各 4 本活跃作品',
  )

  const index = buildPlatformIndexV3(ecosystem)
  assert(
    ecosystem.authors.every((author) => {
      const book = getActiveBookV3(index, author.id)
      return book !== undefined && book.authorId === author.id && book.status === 'ACTIVE'
    }),
    '每名作者对应一本初始作品且 activeBookId 正确',
  )
  assert(
    new Set(ecosystem.authors.map((author) => author.id)).size === 20,
    '作者身份独立唯一',
  )
  assert(
    new Set(ecosystem.books.map((book) => book.id)).size === 20,
    '作品身份独立唯一',
  )
  assert(
    ecosystem.books.every((book) => book.id.startsWith('npcbook_')),
    'NPC 作品使用 npcbook_ 独立命名空间',
  )
  assert(initialized.callsAfterInit === 220, '初始化不新增随机调用（220 次）')

  // 与 v2 初始化 → B2 迁移的身份对照
  const viaMigration = withSeededRandom(seed, (random) => {
    const npcs = generateInitialNpcs(4, random.rng)
    const callsAfterInit = random.calls
    const migrated = migrateOrThrow(makeV2Save({ npcs }))
    return { npcs, migrated: migrated.save.state.platformEcosystem, callsAfterInit }
  })

  assert(
    viaMigration.callsAfterInit === initialized.callsAfterInit,
    'v2 初始化与直接 v3 初始化消耗相同随机数',
  )
  assert(
    JSON.stringify(ecosystem.authors.map((author) => author.id)) ===
      JSON.stringify(viaMigration.migrated.authors.map((author) => author.id)),
    '两条路径得到相同作者编号',
  )
  assert(
    ecosystem.authors.every((author, i) => {
      const other = viaMigration.migrated.authors[i]
      return (
        other !== undefined &&
        author.penName === other.penName &&
        author.style === other.style &&
        author.relationship === other.relationship &&
        author.hasMetPlayer === other.hasMetPlayer
      )
    }),
    '两条路径作者身份与风格逐项一致',
  )

  const migratedBookByAuthor = new Map(
    viaMigration.migrated.books.map((book) => [book.authorId, book]),
  )
  const bookFieldsEqual = (a: NPCBook, b: NPCBook): boolean =>
    a.platformId === b.platformId &&
    a.publishedPenName === b.publishedPenName &&
    a.title === b.title &&
    a.status === b.status &&
    a.hype === b.hype &&
    a.wordCount === b.wordCount &&
    a.quality === b.quality &&
    a.commerciality === b.commerciality &&
    a.memeValue === b.memeValue &&
    a.readerRetention === b.readerRetention &&
    a.consecutiveDailyUpdates === b.consecutiveDailyUpdates &&
    a.bookAgeDays === b.bookAgeDays
  assert(
    ecosystem.books.every((book) => {
      const other = migratedBookByAuthor.get(book.authorId)
      return other !== undefined && bookFieldsEqual(book, other)
    }),
    '两条路径作品全部属性与 v2 初始化语义一致',
  )
  assert(
    ecosystem.books.every((book) => {
      const other = migratedBookByAuthor.get(book.authorId)
      return other !== undefined && book.id === other.id
    }),
    '两条路径作品编号一致（npcbook_ 顺序发号）',
  )

  // v2 NPC 语义逐项投影
  assert(
    viaMigration.npcs.every((npc, i) => {
      const author = ecosystem.authors[i]
      const book = migratedBookByAuthor.get(npc.id)
      return (
        author.id === npc.id &&
        author.penName === npc.name &&
        author.style === npc.style &&
        book !== undefined &&
        book.platformId === npc.platformId &&
        book.title === npc.currentBookTitle &&
        book.status === npc.status &&
        book.hype === npc.hype &&
        book.wordCount === npc.wordCount &&
        book.quality === npc.quality &&
        book.commerciality === npc.commerciality &&
        book.memeValue === npc.memeValue &&
        book.readerRetention === npc.readerRetention &&
        book.consecutiveDailyUpdates === npc.consecutiveDailyUpdates &&
        book.bookAgeDays === npc.bookAgeDays
      )
    }),
    'v2 NPC 的全部字段无损拆分到作者与作品',
  )
  assert(
    initialized.nextValues.length === 4 && viaMigration.callsAfterInit === 220,
    '初始化之后随机序列仍可继续推进',
  )

  // 初始化不调用全局 Math.random
  const noGlobalRandom = withForbiddenMathRandom(() =>
    withSeededRandom(1, (random) => generateInitialEcosystemV3(1, random.rng).authors.length),
  )
  assert(noGlobalRandom === 5, 'v3 初始化只使用传入 rng，不读取全局 Math.random')
}

/* ============================================================
 * 2. 身份索引与查询辅助
 * ============================================================ */

section('2. 身份索引与查询辅助')
{
  const first = makeAuthorWithBook({ id: 'npc_1', penName: '甲' })
  const second = makeAuthorWithBook(
    { id: 'npc_2', penName: '乙' },
    { platformId: 'KUAIYUE' },
  )
  const history = {
    book: makeBook({
      id: 'npcbook_hist',
      authorId: 'npc_1',
      title: '历史作品',
      status: 'COMPLETED',
    }),
  }
  const ecosystem = makeEcosystem({
    authors: [first.author, second.author],
    books: [first.book, second.book, history.book],
  })
  const index = buildPlatformIndexV3(ecosystem)

  assert(getAuthorV3(index, 'npc_1')?.penName === '甲', '通过作者 ID 查询作者')
  assert(getBookV3(index, 'npcbook_npc_1')?.title === '同名作品', '通过作品 ID 查询作品')
  assert(getBookAuthorV3(index, 'npcbook_npc_2')?.id === 'npc_2', '查询作品所属作者')
  assert(getActiveBookV3(index, 'npc_1')?.id === 'npcbook_npc_1', '查询作者当前活跃作品')
  assert(
    getAuthorBooksV3(index, 'npc_1').map((book) => book.id).join(',') ===
      'npcbook_npc_1,npcbook_hist',
    '查询作者全部历史作品并保持原始顺序',
  )
  assert(
    getPlatformActiveBooksV3(index, 'ZHONGDIAN').map((book) => book.id).join(',') ===
      'npcbook_npc_1',
    '查询指定平台活跃作品（完结作品不参与）',
  )
  assert(
    classifyReferenceV3(index, { type: 'npc', id: 'npcbook_npc_1' }) === 'npc-book' &&
      classifyReferenceV3(index, { type: 'player', id: 'npcbook_npc_1' }) === 'player-project' &&
      classifyReferenceV3(index, { type: 'npc', id: 'npc_404' }) === 'unknown-npc-book',
    '同名字符串按条目类型区分玩家项目与 NPC 作品引用',
  )

  const duplicated = buildPlatformIndexV3(
    makeEcosystem({
      authors: [makeAuthor({ id: 'npc_dup' }), makeAuthor({ id: 'npc_dup' })],
      books: [
        makeBook({ id: 'npcbook_dup', authorId: 'npc_dup' }),
        makeBook({ id: 'npcbook_dup', authorId: 'npc_dup' }),
      ],
    }),
  )
  assert(
    duplicated.duplicateAuthorIds.length === 1 && duplicated.duplicateBookIds.length === 1,
    '重复实体编号被单独记录而不是通过 Map 覆盖隐藏',
  )
}

/* ============================================================
 * 3. 每日模拟：补位与作品演化
 * ============================================================ */

section('3. 每日模拟：补位与作品演化')
{
  // 补位：按 ACTIVE 作品数补足，而不是按作者总数
  const platformA = makeAuthorWithBook({ id: 'npc_1' })
  const abandoned = makeAuthorWithBook(
    { id: 'npc_2' },
    { status: 'ABANDONED' },
  )
  const hiatus = makeAuthorWithBook({ id: 'npc_3' }, { status: 'HIATUS' })
  const ecosystem = makeEcosystem({
    authors: [platformA.author, abandoned.author, hiatus.author],
    books: [platformA.book, abandoned.book, hiatus.book],
  })
  const before = stableStringify(ecosystem)
  const result = withSeededRandom(7, (random) =>
    simulatePlatformDailyV3({ ecosystem, day: 2, rng: random.rng }),
  )
  assert(stableStringify(ecosystem) === before, '每日模拟不修改传入生态')

  const zhongdianResupply = result.resupplied.filter((item) => item.platformId === 'ZHONGDIAN')
  assert(
    zhongdianResupply.length === 3,
    `补位按 ACTIVE 作品数计算（ZHONGDIAN 补 ${zhongdianResupply.length} 本，非 ACTIVE 不计入）`,
  )
  assert(
    result.resupplied.length === 4 * 4 + 3,
    `其余四个空平台各补 4 本（总计 ${result.resupplied.length}）`,
  )
  assert(
    result.resupplied.every((item) => {
      const author = result.ecosystem.authors.find((entry) => entry.id === item.authorId)
      const book = result.ecosystem.books.find((entry) => entry.id === item.bookId)
      return (
        author !== undefined &&
        book !== undefined &&
        book.authorId === author.id &&
        book.platformId === item.platformId &&
        // 新作者新书当天即参与结算，因此状态可能已是完结/弃更；
        // 关键不变量是「活跃时指针指向本书，非活跃时指针为空」
        (book.status === 'ACTIVE'
          ? author.activeBookId === book.id
          : author.activeBookId === null)
      )
    }),
    '补位仍然创建新作者与对应新作品，并建立活跃指针',
  )
  assert(
    result.ecosystem.authors.filter((author) => author.id === 'npc_2').length === 1 &&
      result.ecosystem.books.filter((book) => book.authorId === 'npc_2').length === 1,
    '已弃更作者不会自动开第二本书',
  )
  assert(
    result.ecosystem.books.find((book) => book.id === hiatus.book.id)?.status === 'HIATUS',
    'HIATUS 作品不参与每日更新也不被补位替换',
  )

  // 完结：随机源固定为 0 以满足完结分支条件，状态转换与指针清除必须同时发生
  const completion = makeAuthorWithBook(
    { id: 'npc_c1', style: 'QUALITY_MONSTER' },
    {
      status: 'ACTIVE',
      wordCount: 400_000,
      hype: 80,
      bookAgeDays: 40,
    },
  )
  const completionEcosystem = makeEcosystem({
    authors: [completion.author],
    books: [completion.book],
  })
  const zeroRng = () => 0
  const completionResult = simulatePlatformDailyV3({
    ecosystem: completionEcosystem,
    day: 2,
    rng: zeroRng,
  })
  const completedBook = completionResult.ecosystem.books.find(
    (book) => book.id === completion.book.id,
  )
  const completedAuthor = completionResult.ecosystem.authors.find(
    (author) => author.id === 'npc_c1',
  )
  assert(completedBook?.status === 'COMPLETED', '质量怪数据达标后完结')
  assert(
    completedAuthor !== undefined && completedAuthor.activeBookId === null,
    '作品完结同时清除作者 activeBookId',
  )
  assert(
    completedBook !== undefined &&
      completedBook.wordCount === completion.book.wordCount &&
      completedBook.hype === completion.book.hype,
    '完结作品保留原有经营数据不删除',
  )
  assert(
    findAuthorBookInconsistenciesV3(completionResult.ecosystem).length === 0,
    '完结后作者与当前作品仍然双向一致',
  )
  assert(
    completionResult.ecosystem.authors.length === completionResult.ecosystem.books.length,
    '补位保证每名作者仍然只有一本作品',
  )
  const afterCompletion = simulatePlatformDailyV3({
    ecosystem: completionResult.ecosystem,
    day: 3,
    rng: zeroRng,
  })
  const completedBookLater = afterCompletion.ecosystem.books.find(
    (book) => book.id === completion.book.id,
  )
  assert(
    completedBookLater !== undefined &&
      stableStringify(completedBookLater) === stableStringify(completedBook),
    '完结作品在后续日期不再参与结算',
  )
  assert(
    afterCompletion.ecosystem.authors.find((author) => author.id === 'npc_c1')?.activeBookId ===
      null,
    '完结作者不会自动开新书',
  )

  // 弃更：TURTLE 数据不佳时切书
  const abandon = makeAuthorWithBook(
    { id: 'npc_a1', style: 'TURTLE' },
    { status: 'ACTIVE', bookAgeDays: 20, hype: 20 },
  )
  const abandonResult = simulatePlatformDailyV3({
    ecosystem: makeEcosystem({ authors: [abandon.author], books: [abandon.book] }),
    day: 2,
    rng: zeroRng,
  })
  const abandonedBook = abandonResult.ecosystem.books.find((book) => book.id === abandon.book.id)
  const abandonedAuthor = abandonResult.ecosystem.authors.find((author) => author.id === 'npc_a1')
  assert(
    abandonedBook?.status === 'ABANDONED' && abandonedBook.consecutiveDailyUpdates === 0,
    '太监大魔王数据不佳时弃更并清零连续更新',
  )
  assert(
    abandonedAuthor !== undefined && abandonedAuthor.activeBookId === null,
    '弃更同样在状态转换内清除作者活跃指针',
  )
  assert(
    abandonResult.logs.some((text) => text.includes('太监切书')),
    '弃更事件写入当日日志',
  )
}

/* ============================================================
 * 4. 榜单适配
 * ============================================================ */

section('4. 榜单适配')
{
  const active = makeAuthorWithBook(
    { id: 'npc_1', penName: '当前笔名' },
    { publishedPenName: '发表署名', title: '在更作品' },
  )
  const completed = makeAuthorWithBook(
    { id: 'npc_1', penName: '当前笔名' },
    { id: 'npcbook_hist_4', status: 'COMPLETED', title: '历史作品', publishedPenName: '发表署名' },
  )
  const other = makeAuthorWithBook({ id: 'npc_2', penName: '乙' }, { platformId: 'KUAIYUE' })
  const ecosystem = makeEcosystem({
    authors: [active.author, other.author],
    books: [active.book, completed.book, other.book],
  })
  const player = makePlayerProject({ id: 'npcbook_npc_1', platformId: 'ZHONGDIAN' })
  const result = withSeededRandom(3, (random) =>
    simulatePlatformDailyV3({ ecosystem, playerProject: player, day: 2, rng: random.rng }),
  )

  const zhongdianBoards = result.ecosystem.leaderboards.filter(
    (board) => board.platformId === 'ZHONGDIAN',
  )
  assert(zhongdianBoards.length === 4, '每个平台仍然生成全部四种榜单')
  assert(
    result.ecosystem.leaderboards.length === 20,
    '五个平台的榜单均保留',
  )
  assert(
    zhongdianBoards.every((board) => {
      const ownEntries = board.entries.filter(
        (entry) => entry.type === 'npc' && entry.id === active.book.id,
      )
      const historyEntries = board.entries.filter(
        (entry) => entry.type === 'npc' && entry.id === completed.book.id,
      )
      return (
        ownEntries.length === 1 &&
        ownEntries[0].title === '在更作品' &&
        ownEntries[0].author === '发表署名' &&
        historyEntries.length === 0
      )
    }),
    '只有 ACTIVE 作品进入实时榜单，且使用发表署名快照',
  )
  assert(
    zhongdianBoards.every((board) => {
      const playerEntry = board.entries.find((entry) => entry.type === 'player')
      return playerEntry !== undefined && playerEntry.id === player.id
    }),
    '玩家榜单条目继续使用原 WriterProject.id',
  )
  assert(
    zhongdianBoards.every((board) =>
      board.entries.every((entry, i) => i === 0 || board.entries[i - 1].score >= entry.score),
    ),
    '榜单仍按分数降序且排名连续',
  )
  assert(
    zhongdianBoards.every((board) =>
      board.entries.every((entry, i) => entry.rank === i + 1),
    ),
    '榜单排名按条目顺序从 1 开始',
  )
  assert(
    result.ecosystem.books.find((book) => book.id === completed.book.id)?.title === '历史作品' &&
      result.ecosystem.books.find((book) => book.id === completed.book.id)?.publishedPenName ===
        '发表署名',
    '作者改名不影响已发表署名与历史作品',
  )
  assert(
    result.ecosystem.leaderboards
      .filter((board) => board.platformId === 'KUAIYUE')
      .every((board) => board.entries.every((entry) => entry.id !== active.book.id)),
    '作品不会出现在其它平台榜单',
  )

  // 玩家项目与 NPC 作品编号碰撞：同名字符串按条目类型区分
  const collisionBoards = zhongdianBoards.flatMap((board) =>
    board.entries.filter((entry) => entry.id === 'npcbook_npc_1'),
  )
  assert(
    collisionBoards.some((entry) => entry.type === 'player') &&
      collisionBoards.some((entry) => entry.type === 'npc'),
    '玩家项目与 NPC 作品编号碰撞时两条引用仍可区分',
  )
  const index = buildPlatformIndexV3(result.ecosystem)
  assert(
    classifyReferenceV3(index, { type: 'player', id: 'npcbook_npc_1' }) === 'player-project' &&
      classifyReferenceV3(index, { type: 'npc', id: 'npcbook_npc_1' }) === 'npc-book',
    '碰撞编号在查询层仍按命名空间区分',
  )
}

/* ============================================================
 * 5. 互动与梗传播
 * ============================================================ */

section('5. 互动与梗传播')
{
  const strongAuthors = Array.from({ length: 4 }, (_, index) =>
    makeAuthorWithBook(
      { id: `npc_s${index + 1}`, penName: `作者${index + 1}` },
      {
        platformId: 'ZHONGDIAN',
        quality: 90,
        commerciality: 90,
        memeValue: 80,
        hype: 90,
        readerRetention: 0.8,
      },
    ),
  )
  const ecosystem = makeEcosystem({
    authors: strongAuthors.map((item) => item.author),
    books: strongAuthors.map((item) => item.book),
    interactions: [
      {
        id: 'interaction_1',
        day: 1,
        platformId: 'ZHONGDIAN',
        npcId: 'npc_legacy',
        npcName: '旧作者',
        type: 'PRAISE',
        text: '【中点】旧互动原文',
        effect: { hype: 4 },
        authorId: null,
        attribution: 'DANGLING',
      },
    ],
    rumors: [
      {
        id: 'rumor_1',
        day: 1,
        platformId: 'ZHONGDIAN',
        text: '【中点】旧传闻原文',
        involvesPlayer: true,
      },
    ],
  })
  const player = makePlayerProject({ platformId: 'ZHONGDIAN' })
  const before = stableStringify(ecosystem)

  const result = withSeededRandom(29, (random) =>
    simulatePlatformDailyV3({
      ecosystem,
      playerProject: player,
      unlockedMemes: [makeUnlockedMeme()],
      day: 2,
      rng: random.rng,
    }),
  )
  assert(stableStringify(ecosystem) === before, '有玩家与梗传播时输入生态仍完全不变')

  assert(
    result.interactions.length >= 1,
    `玩家进入前 15 名后触发作者互动（${result.interactions.length} 条）`,
  )
  assert(
    result.interactions.every(
      (interaction) =>
        interaction.attribution === 'AUTHOR' &&
        interaction.authorId !== null &&
        interaction.authorId === interaction.npcId &&
        interaction.bookRef === undefined &&
        interaction.effect !== undefined,
    ),
    '互动 authorId 指向真实作者且不以作品间接归属',
  )
  assert(
    result.interactions.every((interaction) =>
      ecosystem.authors.some((author) => author.id === interaction.authorId),
    ),
    '互动引用的作者都存在于作者集合',
  )

  const deltas = new Map<string, number>()
  for (const interaction of result.interactions) {
    const delta = interaction.effect?.relationshipDelta ?? 0
    deltas.set(interaction.authorId as string, (deltas.get(interaction.authorId as string) ?? 0) + delta)
  }
  assert(
    result.ecosystem.authors.every((author) => {
      const original = ecosystem.authors.find((entry) => entry.id === author.id)
      // 当日补位新增的作者不属于对照范围
      if (!original) return true
      const delta = deltas.get(author.id)
      if (delta === undefined) {
        return (
          author.relationship === original.relationship &&
          author.hasMetPlayer === original.hasMetPlayer
        )
      }
      const expected = Math.max(-100, Math.min(100, original.relationship + delta))
      return (
        author.relationship === expected &&
        author.hasMetPlayer === true &&
        new Set(
          result.interactions
            .filter((interaction) => interaction.authorId === author.id)
            .map((interaction) => interaction.id),
        ).size === 1
      )
    }),
    '作者关系只更新互动目标作者一次',
  )
  assert(
    result.ecosystem.interactions[0].id === 'interaction_1' &&
      result.ecosystem.interactions[0].text === '【中点】旧互动原文' &&
      result.ecosystem.interactions[0].attribution === 'DANGLING' &&
      result.ecosystem.interactions[0].authorId === null,
    '旧未归属互动在每日运行中保持原文与归属状态',
  )

  const interactionPositions = result.interactions.map((interaction) =>
    result.logs.indexOf(interaction.text),
  )
  assert(
    interactionPositions.every((position, index) => position >= 0 && (index === 0 || position > interactionPositions[index - 1])),
    '互动文本按互动顺序写入当日日志',
  )
  assert(
    result.logs.filter((text) => text.includes('玩了你的梗')).length <= 3,
    '梗传播日志不超过 3 条',
  )
  assert(
    result.ecosystem.rumors.length <= 20,
    `传闻保留最近 20 条（当前 ${result.ecosystem.rumors.length}）`,
  )
  assert(
    result.ecosystem.interactions.length <= 30,
    `互动保留最近 30 条（当前 ${result.ecosystem.interactions.length}）`,
  )
  assert(
    result.rumors.length <= 3,
    `当日传闻最多 3 条（当前 ${result.rumors.length}）`,
  )
  assert(
    result.rumors.every((rumor) => rumor.text.includes('【')),
    '当日传闻只来自带【】的日志',
  )

  // 无玩家时不产生互动
  const noPlayerResult = withSeededRandom(31, (random) =>
    simulatePlatformDailyV3({ ecosystem, day: 2, rng: random.rng }),
  )
  assert(
    noPlayerResult.interactions.length === 0 &&
      noPlayerResult.ecosystem.interactions.length === 1,
    '无玩家时不产生新的作者互动',
  )

  // 梗传播：输入趋势不可变
  const trends: PlatformMemeTrend[] = [
    { memeId: 'meme-baseline', memeName: '基准名场面', originBookTitle: '旧作品', heat: 60, references: 3, platformId: 'ZHONGDIAN' },
  ]
  const frozenTrends = deepFreeze(clone(trends))
  const frozenIndex = buildPlatformIndexV3(ecosystem)
  const spread = processMemeSpreadV3(
    player,
    frozenIndex,
    frozenTrends,
    [makeUnlockedMeme()],
    2,
    withSeededRandom(41, (random) => random.rng),
  )
  assert(
    stableStringify(frozenTrends) === stableStringify(trends),
    '梗传播不修改传入的趋势对象',
  )
  const baselineTrend = spread.trends.find((trend) => trend.memeId === 'meme-baseline')
  assert(
    baselineTrend !== undefined &&
      baselineTrend.heat >= 57 - 1e-9 &&
      baselineTrend.references >= 3,
    '梗传播结果在副本上完成衰减与引用累积',
  )
}

/* ============================================================
 * 6. 输入不可变与随机来源
 * ============================================================ */

section('6. 输入不可变与随机来源')
{
  const ecosystem = seededInitialEcosystem(20261215)
  const player = makePlayerProject()
  const memes = [makeUnlockedMeme()]

  const frozenEcosystem = deepFreeze(clone(ecosystem))
  const frozenPlayer = deepFreeze(clone(player))
  const frozenMemes = deepFreeze(clone(memes))
  const beforeEcosystem = stableStringify(frozenEcosystem)
  const beforePlayer = stableStringify(frozenPlayer)
  const beforeMemes = stableStringify(frozenMemes)

  const result = withSeededRandom(20261215, (random) =>
    withForbiddenMathRandom(() =>
      simulatePlatformDailyV3({
        ecosystem: frozenEcosystem,
        playerProject: frozenPlayer,
        unlockedMemes: frozenMemes,
        day: 2,
        rng: random.rng,
      }),
    ),
  )
  assert(
    stableStringify(frozenEcosystem) === beforeEcosystem,
    '每日模拟不修改传入的作者、作品、榜单、互动、传闻、趋势与历史快照',
  )
  assert(
    stableStringify(frozenPlayer) === beforePlayer,
    '每日模拟不修改传入的玩家作品',
  )
  assert(
    stableStringify(frozenMemes) === beforeMemes,
    '每日模拟不修改传入的已解锁梗',
  )
  assert(result.logs.length >= 0 && result.ecosystem.books.length === 20, '深度冻结输入下仍可完整结算')
  assert(
    result.ecosystem !== frozenEcosystem && result.ecosystem.books !== frozenEcosystem.books,
    '输出是全新对象树，不与输入共享可变结构',
  )

  // 连续两日：第二日输入为第一日输出，且第一日输出不被第二日改写
  const day2Before = stableStringify(result.ecosystem)
  const day3 = withSeededRandom(20261216, (random) =>
    simulatePlatformDailyV3({
      ecosystem: result.ecosystem,
      playerProject: player,
      unlockedMemes: memes,
      day: 3,
      rng: random.rng,
    }),
  )
  assert(
    stableStringify(result.ecosystem) === day2Before,
    '把前一天输出作为输入时不会被后续结算修改',
  )
  assert(day3.ecosystem.books.length >= 20, '第二日结算正常推进')
}

/* ============================================================
 * 7. 历史快照：只读、共存、多日完整
 * ============================================================ */

section('7. 历史快照只读、与重建实时榜单共存')
{
  const snapshot: LegacyLeaderboardSnapshotV3 = {
    platformId: 'ZHONGDIAN',
    boardType: 'NEW_BOOK',
    updatedDay: 7,
    reason: 'AMBIGUOUS_NPC_ENTRY',
    raw: {
      platformId: 'ZHONGDIAN',
      boardType: 'NEW_BOOK',
      updatedDay: 7,
      entries: [
        { type: 'npc', id: 'npc_7', rank: 1, score: 123, title: '《异常旧榜》', author: '旧作者' },
        { type: 'player', id: 'project-baseline', rank: 2, score: 99, title: '《玩家书》', author: '你' },
        { type: 'npc', id: 'npc_ghost', rank: 3, score: 88, title: '《幽灵》', author: '?' },
      ],
    },
  }
  const fixture = makeAuthorWithBook({ id: 'npc_1' })
  const ecosystem = makeEcosystem({
    authors: [fixture.author],
    books: [fixture.book],
    legacyLeaderboards: [snapshot],
  })
  const snapshotBefore = stableStringify(ecosystem.legacyLeaderboards)

  let current = ecosystem
  const results = withSeededRandom(5, (random) => {
    const collected = []
    for (let day = 8; day <= 37; day++) {
      const daily = simulatePlatformDailyV3({
        ecosystem: current,
        playerProject: makePlayerProject({ id: 'project-baseline' }),
        day,
        rng: random.rng,
      })
      current = daily.ecosystem
      collected.push(daily)
    }
    return collected
  })

  assert(results.length === 30, '历史快照场景连续运行 30 天')
  assert(
    stableStringify(current.legacyLeaderboards) === snapshotBefore,
    '历史快照在每日模拟后原样保留',
  )
  assert(
    current.leaderboards.some(
      (board) => board.platformId === 'ZHONGDIAN' && board.boardType === 'NEW_BOOK',
    ),
    '重建的同平台同类型实时榜单与历史快照共存',
  )
  assert(
    current.leaderboards.every((board) =>
      board.entries.every((entry) => entry.id !== 'npc_7' && entry.id !== 'npc_ghost'),
    ),
    '历史快照不参与实时榜单计算',
  )
  assert(
    current.interactions.every((interaction) => interaction.npcId !== 'npc_7'),
    '历史快照不参与互动',
  )
  assert(
    current.books.every((book) => book.id !== 'npc_7' && book.authorId !== 'npc_7'),
    '历史快照不从旧编号恢复身份引用',
  )

  const base = makeV3SaveBase()
  const validation = validateGameSaveV3(asV3Save(base, current))
  assert(
    validation.valid,
    `含历史快照的生态仍通过独立 v3 校验${validation.valid ? '' : `（${validation.errors[0]?.path}）`}`,
  )
  assert(
    current.leaderboards.filter(
      (board) => board.platformId === 'ZHONGDIAN' && board.boardType === 'NEW_BOOK',
    ).length === 1,
    '实时榜单内部同平台同类型仍只有一份',
  )
}

/* ============================================================
 * 8. 多作品及异常生态 16 项专项
 * ============================================================ */

section('8. 多作品及异常生态专项')

// 1. 同一作者一本完结作品与一本在更作品
{
  const completed = makeAuthorWithBook(
    { id: 'npc_1' },
    { id: 'npcbook_old_1', status: 'COMPLETED', title: '旧书' },
  )
  const active = makeAuthorWithBook({ id: 'npc_1' }, { title: '新书' })
  const fixture = makeEcosystem({
    authors: [active.author],
    books: [completed.book, active.book],
  })
  const index = buildPlatformIndexV3(fixture)
  assert(
    getActiveBookV3(index, 'npc_1')?.id === active.book.id &&
      getAuthorBooksV3(index, 'npc_1').length === 2,
    '一台作者一本完结一本在更：活跃指针指向在更作品',
  )
  const result = withSeededRandom(61, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  assert(
    result.ecosystem.leaderboards
      .filter((board) => board.platformId === 'ZHONGDIAN')
      .every(
        (board) =>
          board.entries.some((entry) => entry.id === active.book.id) &&
          board.entries.every((entry) => entry.id !== completed.book.id),
      ),
    '多作品作者只有 ACTIVE 作品进入实时榜单',
  )
  assert(findAuthorBookInconsistenciesV3(result.ecosystem).length === 0, '多作品作者结构仍然自洽')
}

// 2. 同一作者多本历史作品且无在更作品
{
  const first = makeAuthorWithBook(
    { id: 'npc_2' },
    { id: 'npcbook_old_2a', status: 'COMPLETED', title: '旧书一' },
  )
  const second = makeAuthorWithBook(
    { id: 'npc_2' },
    { id: 'npcbook_old_2b', status: 'ABANDONED', title: '旧书二' },
  )
  const fixture = makeEcosystem({ authors: [first.author], books: [first.book, second.book] })
  const index = buildPlatformIndexV3(fixture)
  assert(
    first.author.activeBookId === null && getActiveBookV3(index, 'npc_2') === undefined,
    '无在更作品的作者 activeBookId 为 null',
  )
  const result = withSeededRandom(62, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  assert(
    result.ecosystem.leaderboards.every((board) =>
      board.entries.every((entry) => entry.id !== first.book.id && entry.id !== second.book.id),
    ),
    '无在更作品的作者不产生任何榜单条目',
  )
  assert(
    result.ecosystem.authors.filter((author) => author.id === 'npc_2').length === 1 &&
      result.ecosystem.books.filter((book) => book.authorId === 'npc_2').length === 2,
    '历史作品全部保留且作者不重复开书',
  )
}

// 3. 作者当前笔名不同于已发表署名
{
  const renamed = makeAuthorWithBook(
    { id: 'npc_3', penName: '新笔名' },
    { publishedPenName: '旧笔名', title: '老书' },
  )
  const fixture = makeEcosystem({ authors: [renamed.author], books: [renamed.book] })
  const result = withSeededRandom(63, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  assert(
    result.ecosystem.leaderboards.every((board) =>
      board.entries
        .filter((entry) => entry.type === 'npc' && entry.id === renamed.book.id)
        .every((entry) => entry.author === '旧笔名'),
    ),
    '榜单使用发表署名而不是当前笔名',
  )
  assert(
    result.ecosystem.books[0].publishedPenName === '旧笔名' &&
      result.ecosystem.authors[0].penName === '新笔名',
    '作者改名不回写历史作品署名',
  )
}

// 4. 作者没有作品，activeBookId 为 null
{
  const emptyAuthor = makeAuthor({ id: 'npc_4', activeBookId: null })
  const fixture = makeEcosystem({ authors: [emptyAuthor], books: [] })
  const index = buildPlatformIndexV3(fixture)
  assert(
    getActiveBookV3(index, 'npc_4') === undefined &&
      getAuthorBooksV3(index, 'npc_4').length === 0,
    '无作品作者查询返回空且不报错',
  )
  const result = withSeededRandom(64, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  assert(
    findAuthorBookInconsistenciesV3(result.ecosystem).length === 0 &&
      result.ecosystem.authors.some((author) => author.id === 'npc_4' && author.activeBookId === null),
    '无作品作者在每日模拟后保持合法',
  )
}

// 5. 同名作者、同名作品
{
  const a = makeAuthorWithBook({ id: 'npc_5a', penName: '同名作者' }, { title: '同名作品' })
  const b = makeAuthorWithBook({ id: 'npc_5b', penName: '同名作者' }, { title: '同名作品' })
  const fixture = makeEcosystem({ authors: [a.author, b.author], books: [a.book, b.book] })
  const result = withSeededRandom(65, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  assert(
    result.ecosystem.authors.some((author) => author.id === 'npc_5a') &&
      result.ecosystem.authors.some((author) => author.id === 'npc_5b') &&
      result.ecosystem.books.some((book) => book.id === a.book.id && book.authorId === 'npc_5a') &&
      result.ecosystem.books.some((book) => book.id === b.book.id && book.authorId === 'npc_5b'),
    '同名作者与同名作品不会被合并',
  )
  assert(
    result.ecosystem.leaderboards
      .filter((board) => board.boardType === 'NEW_BOOK' && board.platformId === 'ZHONGDIAN')
      .every(
        (board) =>
          board.entries.filter(
            (entry) => entry.type === 'npc' && (entry.id === a.book.id || entry.id === b.book.id),
          ).length === 2,
      ),
    '同名作品各自独立进入榜单',
  )
}

// 6. 不同平台存在相同标题
{
  const zhongdian = makeAuthorWithBook({ id: 'npc_6a' }, { title: '跨平台重名' })
  const kuaiyue = makeAuthorWithBook(
    { id: 'npc_6b' },
    { title: '跨平台重名', platformId: 'KUAIYUE' },
  )
  const fixture = makeEcosystem({
    authors: [zhongdian.author, kuaiyue.author],
    books: [zhongdian.book, kuaiyue.book],
  })
  const result = withSeededRandom(66, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  const zhongdianEntry = result.ecosystem.leaderboards.find(
    (board) => board.platformId === 'ZHONGDIAN' && board.boardType === 'READING',
  )
  const kuaiyueEntry = result.ecosystem.leaderboards.find(
    (board) => board.platformId === 'KUAIYUE' && board.boardType === 'READING',
  )
  assert(
    zhongdianEntry?.entries.some((entry) => entry.id === zhongdian.book.id) === true &&
      kuaiyueEntry?.entries.some((entry) => entry.id === kuaiyue.book.id) === true,
    '不同平台的同名作品各自进入本平台榜单',
  )
}

// 7. 历史作品经营数据不会随当前作品一起变化
{
  const completed = makeAuthorWithBook(
    { id: 'npc_7' },
    { id: 'npcbook_old_7', status: 'COMPLETED', title: '历史作品' },
  )
  const active = makeAuthorWithBook({ id: 'npc_7' }, { title: '在更作品' })
  const completedSnapshot = { ...completed.book }
  const fixture = makeEcosystem({
    authors: [active.author],
    books: [completed.book, active.book],
  })
  const result = withSeededRandom(67, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  const after = result.ecosystem.books.find((book) => book.id === completed.book.id)
  assert(
    after !== undefined && stableStringify(after) === stableStringify(completedSnapshot),
    '历史作品经营数据不随当前作品变化',
  )
  const activeAfter = result.ecosystem.books.find((book) => book.id === active.book.id)
  assert(
    activeAfter !== undefined && activeAfter.wordCount !== active.book.wordCount,
    '当前作品正常推进经营数值',
  )
}

// 8. 已弃更作品不会重新参与每日更新
{
  const abandoned = makeAuthorWithBook({ id: 'npc_8' }, { status: 'ABANDONED' })
  const snapshot = { ...abandoned.book }
  const fixture = makeEcosystem({ authors: [abandoned.author], books: [abandoned.book] })
  const result = withSeededRandom(68, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  const after = result.ecosystem.books.find((book) => book.id === abandoned.book.id)
  assert(
    after !== undefined && stableStringify(after) === stableStringify(snapshot),
    '已弃更作品不重新参与每日更新',
  )
  assert(
    result.ecosystem.authors.find((author) => author.id === 'npc_8')?.activeBookId === null,
    '已弃更作品对应作者没有活跃指针',
  )
}

// 9. HIATUS 作品不参与 ACTIVE 补位计数
{
  const hiatus = makeAuthorWithBook({ id: 'npc_9' }, { status: 'HIATUS', platformId: 'HEIMAO' })
  const fixture = makeEcosystem({ authors: [hiatus.author], books: [hiatus.book] })
  const result = withSeededRandom(69, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  const heimao = result.resupplied.filter((item) => item.platformId === 'HEIMAO')
  assert(heimao.length === 4, 'HIATUS 作品不计入 ACTIVE 补位数量（HEIMAO 补 4 本）')
  assert(
    result.ecosystem.books.find((book) => book.id === hiatus.book.id)?.status === 'HIATUS',
    '补位不会替换 HIATUS 作品',
  )
}

// 10. 作者关系只更新目标作者一次
{
  const target = makeAuthorWithBook(
    { id: 'npc_10a', penName: '目标作者' },
    { quality: 95, commerciality: 95, memeValue: 90, hype: 95, readerRetention: 0.9 },
  )
  const bystander = makeAuthorWithBook(
    { id: 'npc_10b', penName: '旁观作者', hasMetPlayer: true, relationship: 30 },
    { quality: 10, commerciality: 10, memeValue: 10, hype: 10, readerRetention: 0.05 },
  )
  const fixture = makeEcosystem({
    authors: [target.author, bystander.author],
    books: [target.book, bystander.book],
  })
  const player = makePlayerProject()
  const result = withSeededRandom(70, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, playerProject: player, day: 2, rng: random.rng }),
  )
  const targetAfter = result.ecosystem.authors.find((author) => author.id === 'npc_10a')
  const bystanderAfter = result.ecosystem.authors.find((author) => author.id === 'npc_10b')
  assert(
    bystanderAfter !== undefined &&
      bystanderAfter.relationship === 30 &&
      bystanderAfter.hasMetPlayer === true,
    '未被互动的作者关系完全不变',
  )
  const targetDelta = result.interactions.reduce(
    (sum, interaction) => sum + (interaction.effect?.relationshipDelta ?? 0),
    0,
  )
  assert(
    targetAfter !== undefined &&
      targetAfter.hasMetPlayer === true &&
      result.interactions.length === 1 &&
      result.interactions.every((interaction) => interaction.authorId === 'npc_10a') &&
      targetAfter.relationship === Math.max(-100, Math.min(100, targetDelta)),
    '互动只命中候选作者并只更新一次',
  )
}

// 11. 原重号旧档迁移后继续运行
{
  const duplicateSave = makeV2Save({
    npcs: [
      {
        id: 'npc_7', name: '重号甲', style: 'SPEED_RUN', currentBookTitle: '重号书甲',
        platformId: 'ZHONGDIAN', hype: 50, wordCount: 100_000, quality: 60,
        commerciality: 60, memeValue: 40, readerRetention: 0.3, status: 'ACTIVE',
        consecutiveDailyUpdates: 5, bookAgeDays: 10, relationship: 3, hasMetPlayer: false,
      },
      {
        id: 'npc_7', name: '重号乙', style: 'QUALITY_MONSTER', currentBookTitle: '重号书乙',
        platformId: 'KUAIYUE', hype: 55, wordCount: 120_000, quality: 65,
        commerciality: 62, memeValue: 45, readerRetention: 0.35, status: 'ACTIVE',
        consecutiveDailyUpdates: 6, bookAgeDays: 12, relationship: -4, hasMetPlayer: true,
      },
    ],
    interactions: [
      {
        id: 'interaction_dup', day: 1, platformId: 'ZHONGDIAN', npcId: 'npc_7',
        npcName: '重号甲', type: 'PRAISE', text: '【中点】重号互动原文', effect: { hype: 4 },
      },
    ],
  })
  const migrated = migrateOrThrow(duplicateSave)
  const ecosystem = migrated.save.state.platformEcosystem
  assert(
    new Set(ecosystem.authors.map((author) => author.id)).size === ecosystem.authors.length,
    '重号旧档迁移后作者编号唯一',
  )
  const result = withSeededRandom(71, (random) =>
    simulatePlatformDailyV3({ ecosystem, playerProject: makePlayerProject(), day: 2, rng: random.rng }),
  )
  assert(
    result.diagnostics.duplicateAuthorIds.length === 0 &&
      findAuthorBookInconsistenciesV3(result.ecosystem).length === 0,
    '重号旧档迁移后可以继续运行且结构一致',
  )
  assert(
    result.ecosystem.interactions.some(
      (interaction) =>
        interaction.id === 'interaction_dup' &&
        interaction.npcId === 'npc_7' &&
        interaction.authorId === null &&
        interaction.attribution === 'AMBIGUOUS_DUPLICATE',
    ),
    '重号旧互动保留原文与未归属状态',
  )
}

// 12. 原悬空引用迁移后继续运行
{
  const danglingSave = makeV2Save({
    npcs: [
      {
        id: 'npc_1', name: '正常作者', style: 'SPEED_RUN', currentBookTitle: '正常作品',
        platformId: 'ZHONGDIAN', hype: 50, wordCount: 100_000, quality: 60,
        commerciality: 60, memeValue: 40, readerRetention: 0.3, status: 'ACTIVE',
        consecutiveDailyUpdates: 5, bookAgeDays: 10, relationship: 0, hasMetPlayer: false,
      },
    ],
    interactions: [
      {
        id: 'interaction_dangling', day: 1, platformId: 'ZHONGDIAN', npcId: 'npc_99',
        npcName: '幽灵作者', type: 'ROAST', text: '【中点】悬空互动原文', effect: { controversy: 12 },
      },
    ],
  })
  const migrated = migrateOrThrow(danglingSave)
  const result = withSeededRandom(72, (random) =>
    simulatePlatformDailyV3({
      ecosystem: migrated.save.state.platformEcosystem,
      day: 2,
      rng: random.rng,
    }),
  )
  assert(
    result.ecosystem.authors.every((author) => author.id !== 'npc_99') &&
      result.ecosystem.books.every((book) => book.authorId !== 'npc_99'),
    '悬空引用不创建虚构作者或作品',
  )
  assert(
    result.ecosystem.interactions.some(
      (interaction) =>
        interaction.id === 'interaction_dangling' &&
        interaction.npcId === 'npc_99' &&
        interaction.attribution === 'DANGLING' &&
        interaction.authorId === null,
    ),
    '悬空互动迁移后可继续运行且保持原文',
  )
}

// 13. 旧互动归属不明时保持原文及归属状态
{
  const interaction: NPCInteractionV3 = {
    id: 'interaction_legacy',
    day: 1,
    platformId: 'ZHONGDIAN',
    npcId: 'npc_unknown',
    npcName: '旧名',
    type: 'PRAISE',
    text: '【中点】旧互动原文一字不改',
    effect: { hype: 4, retention: 0.01, relationshipDelta: 5 },
    authorId: null,
    attribution: 'DANGLING',
  }
  const fixture = makeAuthorWithBook({ id: 'npc_1' })
  const ecosystem = makeEcosystem({
    authors: [fixture.author],
    books: [fixture.book],
    interactions: [interaction],
  })
  const snapshot = stableStringify(interaction)
  const result = withSeededRandom(73, (random) => {
    let current = ecosystem
    // 不传玩家作品：当日不会产生新互动，任何关系变化都只能来自重放旧效果
    for (let day = 2; day <= 6; day++) {
      current = simulatePlatformDailyV3({ ecosystem: current, day, rng: random.rng }).ecosystem
    }
    return current
  })
  const after = result.interactions.find((entry) => entry.id === 'interaction_legacy')
  assert(
    after !== undefined && stableStringify(after) === snapshot,
    '旧未归属互动连续多日保持原文、归属与效果快照',
  )
  assert(
    result.authors.find((author) => author.id === 'npc_1')?.relationship === 0,
    '旧未归属互动不会重放效果',
  )
}

// 14. 非标准与超大编号条件下正常补位
{
  const big = makeAuthorWithBook({ id: 'npc_9007199254740993' })
  const custom = makeAuthorWithBook({ id: 'npc_非标准编号' })
  const fixture = makeEcosystem({
    authors: [big.author, custom.author],
    books: [big.book, custom.book],
  })
  const result = withSeededRandom(74, (random) =>
    simulatePlatformDailyV3({ ecosystem: fixture, day: 2, rng: random.rng }),
  )
  const newIds = result.resupplied.map((item) => item.authorId)
  assert(newIds.length === 18, `超大/非标准编号下补位数量正确（${newIds.length} 名新作者）`)
  assert(
    new Set(newIds).size === newIds.length &&
      newIds.every((id) => id !== 'npc_9007199254740993' && id !== 'npc_非标准编号'),
    '补位新编号不与保留编号碰撞',
  )
  assert(
    BigInt(newIds[0].split('_')[1]) > 9007199254740993n,
    `BigInt 递增继续自超大编号之后（${newIds[0]}）`,
  )
  assert(
    result.ecosystem.authors.some((author) => author.id === 'npc_非标准编号'),
    '非标准编号作为不透明字符串原样保留',
  )
}

// 15. 每日模拟结果可通过独立 v3 校验
{
  const ecosystem = seededInitialEcosystem(20261215)
  const day = withSeededRandom(75, (random) =>
    simulatePlatformDailyV3({
      ecosystem,
      playerProject: makePlayerProject(),
      unlockedMemes: [makeUnlockedMeme()],
      day: 2,
      rng: random.rng,
    }).ecosystem,
  )
  const validation = validateGameSaveV3(asV3Save(makeV3SaveBase(), day))
  assert(
    validation.valid,
    `每日模拟结果通过独立 v3 校验${validation.valid ? '' : `（${validation.errors[0]?.path}：${validation.errors[0]?.message}）`}`,
  )
}

// 16. 每日模拟后仍满足作者与当前作品双向一致性
{
  const ecosystem = seededInitialEcosystem(20261215)
  const after = withSeededRandom(76, (random) => {
    let current = ecosystem
    for (let day = 2; day <= 60; day++) {
      current = simulatePlatformDailyV3({ ecosystem: current, day, rng: random.rng }).ecosystem
    }
    return current
  })
  assert(
    findAuthorBookInconsistenciesV3(after).length === 0,
    '连续 59 天后作者与当前作品仍然双向一致',
  )
  const statuses = countBookStatusesV3(after.books)
  assert(
    after.books.length === after.authors.length &&
      statuses.ACTIVE + statuses.COMPLETED + statuses.ABANDONED + statuses.HIATUS ===
        after.books.length,
    '状态统计覆盖全部作品且与作者数量对应',
  )
}

/* ============================================================
 * 结果
 * ============================================================ */

console.log(`\n=== P3-B1-B3a v3 引擎专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) {
  process.exitCode = 1
}