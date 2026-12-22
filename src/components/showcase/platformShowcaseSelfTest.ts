/**
 * P3-B1-B3b：平台生态只读展示适配层专项自测
 *
 * 运行：npx tsx src/components/showcase/platformShowcaseSelfTest.ts
 *
 * 覆盖：v2/v3 展示对照、公开书架状态口径、多作品作者、同名实体、
 * 署名差异、歧义引用、历史快照、未归属互动、输入不可变与展示键唯一性。
 *
 * 本测试没有快照更新模式，不写入任何文件或存档。
 */

import {
  clone,
  stableStringify,
  withSeededRandom,
} from '../../engine/platformBehaviorTestKit'
import { computeLeaderboard, generateInitialNpcs } from '../../engine/platformEngine'
import { computeLeaderboardV3 } from '../../engine/platformEngineV3'
import { migrateV2ToV3 } from '../../save/platformMigrationV3'
import { buildNewRunSnapshot } from '../../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../../data/legacy'
import type { NPCCreator, PlatformMemeTrend, PlatformRumor } from '../../types/platform'
import { NOVEL_PLATFORM_IDS } from '../../types/platform'
import type { PlatformEcosystemStateV3 } from '../../types/platformV3'
import {
  createShowcaseSourceV2,
  createShowcaseSourceV3,
  getShowcaseBoards,
  getShowcaseInteractions,
  getShowcaseLegacyBoards,
  getShowcaseMemeTrends,
  getShowcaseRumors,
  getShowcaseShelfBooks,
  getShowcaseWorks,
  LEGACY_REASON_LABELS,
} from './platformShowcase'
import type { ShowcaseShelfBook, ShowcaseWorkRow } from './platformShowcase'
import {
  deepFreeze,
  makeAuthorV3,
  makeBookV3,
  makeEcosystemV3,
  makeInteractionV2,
  makeInteractionV3,
  makeLeaderboardV3,
  makeLeaderboardV3Entry,
  makeLegacySnapshotV3,
  makeNpcFixture,
  makePlayerProjectFixture,
  makeStatusNpcs,
  makeUnattributedInteractionV3,
  snapshotOf,
} from './showcaseFixtures'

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

function assertEqual(actual: unknown, expected: unknown, name: string): void {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}\n    实际：${a}\n    期望：${b}`)
  }
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

/* ============================================================
 * 夹具：v2 → B2 迁移得到 v3 生态
 * ============================================================ */

function migrateNpcsToV3(npcs: readonly NPCCreator[]): PlatformEcosystemStateV3 {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(
      createDefaultLegacyProfile(),
      { profession: 'WRITER' },
      1,
    )
    save.state.platformEcosystem = {
      npcs: clone([...npcs]),
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
    }
    const migrated = migrateV2ToV3(save)
    if (!migrated.ok) {
      throw new Error(`夹具迁移失败：${JSON.stringify(migrated.errors.slice(0, 3))}`)
    }
    return migrated.save.state.platformEcosystem
  })
}

/** 去掉展示键与实体编号后的公开书架口径 */
function shelfShape(books: readonly ShowcaseShelfBook[]) {
  return books.map((book) => ({
    title: book.title,
    author: book.author,
    wordCount: book.wordCount,
    statusLabel: book.statusLabel,
    isMine: book.isMine,
    entityType: book.entityType,
  }))
}

/** 去掉展示键与身份编号后的同行作品口径 */
function workShape(works: readonly ShowcaseWorkRow[]) {
  return works.map((work) => ({
    title: work.title,
    authorPenName: work.authorPenName,
    authorStyle: work.authorStyle,
    status: work.status,
    hype: work.hype,
    wordCount: work.wordCount,
    platformId: work.platformId,
  }))
}

function allKeysUnique(keys: readonly string[]): boolean {
  return new Set(keys).size === keys.length
}

/* ============================================================
 * A. 正常 v2 与迁移后 v3 展示对照
 * ============================================================ */

section('A. 正常 v2 与迁移后 v3 展示对照')

const seededNpcs = withSeededRandom(20261215, (random) =>
  generateInitialNpcs(4, random.rng),
)
const migratedEcosystem = migrateNpcsToV3(seededNpcs)
const v2Source = createShowcaseSourceV2({ npcs: seededNpcs })
const v3Source = createShowcaseSourceV3(migratedEcosystem)

assert(
  migratedEcosystem.authors.length === 20 && migratedEcosystem.books.length === 20,
  'A1 迁移后得到 20 名作者与 20 本作品（一人一书）',
)

for (const platformId of NOVEL_PLATFORM_IDS) {
  const v2Books = getShowcaseShelfBooks(v2Source, platformId, [])
  const v3Books = getShowcaseShelfBooks(v3Source, platformId, [])
  assertEqual(
    shelfShape(v3Books),
    shelfShape(v2Books),
    `A2 ${platformId} 公开书架 v2/v3 等价（仅允许合法展示 ID 差异）`,
  )
  assertEqual(
    workShape(getShowcaseWorks(v3Source, platformId)),
    workShape(getShowcaseWorks(v2Source, platformId)),
    `A3 ${platformId} 同行作品行 v2/v3 等价`,
  )
}

{
  const v2Board = computeLeaderboard('ZHONGDIAN', 'READING', 2, seededNpcs)
  const v3Board = computeLeaderboardV3(
    'ZHONGDIAN',
    'READING',
    2,
    migratedEcosystem.books,
  )
  const booksV2 = getShowcaseShelfBooks(v2Source, 'ZHONGDIAN', [])
  const booksV3 = getShowcaseShelfBooks(v3Source, 'ZHONGDIAN', [])
  const boardV2 = getShowcaseBoards(
    createShowcaseSourceV2({ npcs: seededNpcs, leaderboards: [v2Board] }),
    'ZHONGDIAN',
    { publicBooks: booksV2, order: ['READING'] },
  )[0]
  const boardV3 = getShowcaseBoards(
    createShowcaseSourceV3({
      ...migratedEcosystem,
      leaderboards: [v3Board],
    }),
    'ZHONGDIAN',
    { publicBooks: booksV3, order: ['READING'] },
  )[0]

  assert(
    boardV2.entries.length > 0 && boardV2.entries.length === boardV3.entries.length,
    'A4 正常榜单 v2/v3 展示条目数量一致',
  )
  assertEqual(
    boardV3.entries.map((entry) => [entry.rank, entry.title, entry.author]),
    boardV2.entries.map((entry) => [entry.rank, entry.title, entry.author]),
    'A5 正常榜单 v2/v3 排名、标题与作者一致',
  )
  assert(
    boardV3.entries.every((entry) => entry.id.startsWith('npcbook_')) &&
      boardV2.entries.every((entry) => entry.id.startsWith('npc_')),
    'A6 v3 榜单条目按 NPCBook.id 解析，v2 按 NPC ID 解析',
  )
}

/* ============================================================
 * B. 玩家作品状态口径
 * ============================================================ */

section('B. 玩家作品状态口径')

{
  const projects = [
    makePlayerProjectFixture({
      id: 'project-unlaunched',
      title: '尚未上架',
      stage: 'SIGNED',
      dayLaunched: undefined,
      wordCount: 900_000,
    }),
    makePlayerProjectFixture({
      id: 'project-launched',
      title: '刚上架',
      stage: 'LAUNCHED',
      dayLaunched: 3,
      wordCount: 50_000,
    }),
    makePlayerProjectFixture({
      id: 'project-serializing',
      title: '连载中',
      stage: 'SERIALIZING',
      dayLaunched: 1,
      wordCount: 300_000,
    }),
    makePlayerProjectFixture({
      id: 'project-completed',
      title: '已完结',
      stage: 'COMPLETED',
      dayLaunched: 1,
      wordCount: 100_000,
    }),
    makePlayerProjectFixture({
      id: 'project-abandoned',
      title: '已弃更',
      stage: 'ABANDONED',
      dayLaunched: 1,
      wordCount: 800_000,
    }),
  ]
  const emptyNpcSource = createShowcaseSourceV2({})
  const books = getShowcaseShelfBooks(emptyNpcSource, 'ZHONGDIAN', projects)
  assertEqual(
    books.map((book) => [book.title, book.statusLabel, book.isMine]),
    [
      ['连载中', '连载中', true],
      ['已完结', '已完结', true],
      ['刚上架', '连载中', true],
    ],
    'B1 仅已上架/连载/完结的玩家作品公开，按字数降序',
  )
  assertEqual(
    shelfShape(
      getShowcaseShelfBooks(createShowcaseSourceV3(makeEcosystemV3()), 'ZHONGDIAN', projects),
    ),
    shelfShape(books),
    'B2 玩家作品口径在 v3 来源下完全一致',
  )
  const emptyProjects = getShowcaseShelfBooks(emptyNpcSource, 'KUAIYUE', projects)
  assert(emptyProjects.length === 0, 'B3 其他平台不会混入本站玩家作品')
}

/* ============================================================
 * C. NPC 四种作品状态
 * ============================================================ */

section('C. NPC 四种作品状态')

{
  const npcs = makeStatusNpcs('ZHONGDIAN')
  const statusEcosystem = migrateNpcsToV3(npcs)
  const v2Shelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs }),
    'ZHONGDIAN',
    [],
  )
  assertEqual(
    v2Shelf.map((book) => [book.title, book.statusLabel]),
    [
      ['HIATUS 作品', '停更中'],
      ['ACTIVE 作品', '连载中'],
    ],
    'C1 仅 ACTIVE / HIATUS 的 NPC 作品公开，按字数降序',
  )
  const v3Shelf = getShowcaseShelfBooks(
    createShowcaseSourceV3(statusEcosystem),
    'ZHONGDIAN',
    [],
  )
  assertEqual(shelfShape(v3Shelf), shelfShape(v2Shelf), 'C2 v3 四种状态口径与 v2 一致')
  assertEqual(
    getShowcaseWorks(createShowcaseSourceV3(statusEcosystem), 'ZHONGDIAN').map(
      (work) => work.status,
    ),
    ['ACTIVE', 'HIATUS', 'COMPLETED', 'ABANDONED'],
    'C3 生态面板仍展示四种状态的全部作品',
  )
}

/* ============================================================
 * D. 同一作者多本作品
 * ============================================================ */

section('D. 同一作者多本作品')

{
  const authors = [makeAuthorV3({ id: 'npc_multi', penName: '多书作者', activeBookId: 'npcbook_new' })]
  const books = [
    makeBookV3({
      id: 'npcbook_old',
      authorId: 'npc_multi',
      publishedPenName: '多书作者',
      title: '旧作',
      status: 'COMPLETED',
      wordCount: 500_000,
      hype: 10,
    }),
    makeBookV3({
      id: 'npcbook_new',
      authorId: 'npc_multi',
      publishedPenName: '多书作者',
      title: '新作',
      status: 'ACTIVE',
      wordCount: 120_000,
      hype: 66,
    }),
  ]
  const ecosystem = makeEcosystemV3({ authors, books })
  const source = createShowcaseSourceV3(ecosystem)

  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  assertEqual(
    shelf.map((book) => [book.title, book.key]),
    [['新作', 'npc-npcbook_new']],
    'D1 同一作者只有 ACTIVE 作品进入公开书架，且使用独立作品键',
  )
  const works = getShowcaseWorks(source, 'ZHONGDIAN')
  assertEqual(
    works.map((work) => [work.title, work.entityId, work.key]),
    [
      ['旧作', 'npcbook_old', 'npc-npcbook_old'],
      ['新作', 'npcbook_new', 'npc-npcbook_new'],
    ],
    'D2 同一作者的两本作品分别成行，不合并为一条记录',
  )
  assert(
    works.every((work) => work.authorId === 'npc_multi') &&
      new Set(works.map((work) => work.authorPenName)).size === 1,
    'D3 两行作品仍归属同一作者，作者关系通过作者 ID 关联',
  )
}

/* ============================================================
 * E. 同名实体、署名差异与跨平台同名
 * ============================================================ */

section('E. 同名实体、署名差异与跨平台同名')

{
  const authors = [
    makeAuthorV3({ id: 'npc_same_a', penName: '同名作者', activeBookId: 'npcbook_same_a' }),
    makeAuthorV3({ id: 'npc_same_b', penName: '同名作者', activeBookId: 'npcbook_same_b' }),
  ]
  const books = [
    makeBookV3({
      id: 'npcbook_same_a',
      authorId: 'npc_same_a',
      publishedPenName: '同名作者',
      title: '同名作品',
      wordCount: 100_000,
    }),
    makeBookV3({
      id: 'npcbook_same_b',
      authorId: 'npc_same_b',
      publishedPenName: '同名作者',
      title: '同名作品',
      wordCount: 200_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 4, [
    makeLeaderboardV3Entry('npc', 'npcbook_same_a', 2, {
      title: '同名作品',
      author: '同名作者',
    }),
    makeLeaderboardV3Entry('npc', 'npcbook_same_b', 1, {
      title: '同名作品',
      author: '同名作者',
    }),
  ])
  const ecosystem = makeEcosystemV3({ authors, books, leaderboards: [board] })
  const source = createShowcaseSourceV3(ecosystem)
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])

  assertEqual(
    shelf.map((book) => book.key),
    ['npc-npcbook_same_b', 'npc-npcbook_same_a'],
    'E1 同名作者 + 同名作品仍按真实作品 ID 形成独立公开条目',
  )
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]
  assertEqual(
    view.entries.map((entry) => [entry.rank, entry.id, entry.author]),
    [
      [2, 'npcbook_same_a', '同名作者'],
      [1, 'npcbook_same_b', '同名作者'],
    ],
    'E2 同名作品的榜单条目按作品 ID 反查，不按书名或位置匹配，且保持原条目顺序',
  )
}

{
  const authors = [
    makeAuthorV3({ id: 'npc_rename', penName: '新笔名', activeBookId: 'npcbook_rename' }),
  ]
  const books = [
    makeBookV3({
      id: 'npcbook_rename',
      authorId: 'npc_rename',
      publishedPenName: '发表时笔名',
      title: '改名后的书',
      wordCount: 150_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'NEW_BOOK', 5, [
    makeLeaderboardV3Entry('npc', 'npcbook_rename', 1, {
      title: '改名后的书',
      author: '发表时笔名',
    }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ authors, books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]
  const works = getShowcaseWorks(source, 'ZHONGDIAN')

  assert(
    shelf[0].author === '发表时笔名' && view.entries[0].author === '发表时笔名',
    'E3 作者改名不影响作品发表署名（书架与实时榜单均用 publishedPenName）',
  )
  assert(
    works[0].authorPenName === '新笔名' && works[0].title === '改名后的书',
    'E4 生态面板作者笔名与作品信息分开，作者用当前笔名',
  )
}

{
  const authors = [
    makeAuthorV3({ id: 'npc_cross', penName: '跨平台作者', activeBookId: 'npcbook_zd' }),
  ]
  const books = [
    makeBookV3({
      id: 'npcbook_zd',
      authorId: 'npc_cross',
      platformId: 'ZHONGDIAN',
      publishedPenName: '跨平台作者',
      title: '跨平台同名作品',
    }),
    makeBookV3({
      id: 'npcbook_ky',
      authorId: 'npc_cross',
      platformId: 'KUAIYUE',
      publishedPenName: '跨平台作者',
      title: '跨平台同名作品',
      wordCount: 300_000,
    }),
  ]
  const source = createShowcaseSourceV3(makeEcosystemV3({ authors, books }))
  assertEqual(
    getShowcaseShelfBooks(source, 'ZHONGDIAN', []).map((book) => book.key),
    ['npc-npcbook_zd'],
    'E5 不同平台的同名作品互不混入（按作品平台归属）',
  )
  assertEqual(
    getShowcaseShelfBooks(source, 'KUAIYUE', []).map((book) => book.key),
    ['npc-npcbook_ky'],
    'E6 另一个平台只展示自己的同名作品',
  )
}

/* ============================================================
 * F. 歧义引用与异常实体隔离
 * ============================================================ */

section('F. 歧义引用与异常实体隔离')

{
  const project = makePlayerProjectFixture({
    id: 'npcbook_shared',
    title: '玩家同名编号作品',
    penName: '玩家真笔名',
    wordCount: 400_000,
  })
  const authors = [
    makeAuthorV3({ id: 'npc_shared', penName: 'NPC 作者', activeBookId: 'npcbook_shared' }),
  ]
  const books = [
    makeBookV3({
      id: 'npcbook_shared',
      authorId: 'npc_shared',
      publishedPenName: 'NPC 作者',
      title: 'NPC 同名编号作品',
      wordCount: 200_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 6, [
    makeLeaderboardV3Entry('npc', 'npcbook_shared', 1, {
      title: 'NPC 同名编号作品',
      author: 'NPC 作者',
    }),
    makeLeaderboardV3Entry('player', 'npcbook_shared', 2, {
      title: '玩家同名编号作品',
      author: '你',
    }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ authors, books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [project])
  assertEqual(
    shelf.map((book) => [book.key, book.title]),
    [
      ['project-npcbook_shared', '玩家同名编号作品'],
      ['npc-npcbook_shared', 'NPC 同名编号作品'],
    ],
    'F1 玩家项目与 NPC 作品同 ID 时仍使用类型前缀形成两条公开作品',
  )
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]
  assertEqual(
    view.entries.map((entry) => [entry.type, entry.author]),
    [
      ['npc', 'NPC 作者'],
      ['player', '玩家真笔名'],
    ],
    'F2 同 ID 的榜单条目按条目类型分别反查，不互相借用',
  )
}

{
  const authors = [makeAuthorV3({ id: 'npc_ok', penName: '正常作者', activeBookId: 'npcbook_ok' })]
  const books = [
    makeBookV3({
      id: 'npcbook_ok',
      authorId: 'npc_ok',
      publishedPenName: '正常作者',
      title: '正常作品',
    }),
    makeBookV3({
      id: 'npcbook_orphan',
      authorId: 'npc_missing_author',
      publishedPenName: '署名仍在',
      title: '缺失作者的作品',
      wordCount: 260_000,
    }),
  ]
  const source = createShowcaseSourceV3(makeEcosystemV3({ authors, books }))
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const works = getShowcaseWorks(source, 'ZHONGDIAN')

  assertEqual(
    shelf.map((book) => [book.title, book.author]),
    [
      ['缺失作者的作品', '署名仍在'],
      ['正常作品', '正常作者'],
    ],
    'F3 缺失作者的 v3 作品只用作品自身发表署名展示，不借用其他作者',
  )
  const orphan = works.find((work) => work.entityId === 'npcbook_orphan')
  assert(
    !!orphan && orphan.authorPenName === null && orphan.authorStyle === null &&
      orphan.authorId === null,
    'F4 缺失作者的同行作品行不虚构作者笔名、风格或作者 ID',
  )
  assert(
    works.length === 2 && works.some((work) => work.authorId === 'npc_ok'),
    'F5 缺失作者不影响其他作品的作者关联',
  )
}

{
  const authors = [makeAuthorV3({ id: 'npc_ok', penName: '正常作者', activeBookId: 'npcbook_ok' })]
  const books = [
    makeBookV3({ id: 'npcbook_ok', authorId: 'npc_ok', title: '正常作品' }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 7, [
    makeLeaderboardV3Entry('npc', 'npcbook_missing', 1, {
      title: '悬空作品',
      author: '悬空作者',
    }),
    makeLeaderboardV3Entry('npc', 'npcbook_ok', 2, { title: '正常作品', author: '正常作者' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ authors, books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const publicBoard = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]
  const panelBoard = getShowcaseBoards(source, 'ZHONGDIAN')[0]

  assertEqual(
    publicBoard.entries.map((entry) => entry.id),
    ['npcbook_ok'],
    'F6 公开网站隐藏悬空榜单条目，且不关联到同名作者或同名作品',
  )
  assertEqual(
    publicBoard.entries.map((entry) => entry.rank),
    [2],
    'F7 过滤后保留原始 rank，不重新编号',
  )
  assertEqual(
    panelBoard.entries.map((entry) => entry.id),
    ['npcbook_missing', 'npcbook_ok'],
    'F8 生态面板仍展示原始榜单条目（不隐藏引擎数据）',
  )
}

{
  const authors = [makeAuthorV3({ id: 'npc_dup', penName: '重复编号作者' })]
  const books = [
    makeBookV3({ id: 'npcbook_dup', authorId: 'npc_dup', title: '重复编号作品 A' }),
    makeBookV3({
      id: 'npcbook_dup',
      authorId: 'npc_dup',
      title: '重复编号作品 B',
      wordCount: 210_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 8, [
    makeLeaderboardV3Entry('npc', 'npcbook_dup', 1, {
      title: '重复编号作品 A',
      author: '重复编号作者',
    }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ authors, books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  assertEqual(
    shelf.map((book) => book.key),
    ['npc-npcbook_dup#2', 'npc-npcbook_dup#1'],
    'F9 重复作品编号在公开书架使用带序号的确定性展示键',
  )
  assert(
    !!shelf[0] && !!shelf[1] && shelf[0].entityId === 'npcbook_dup' && shelf[1].entityId === 'npcbook_dup',
    'F10 展示键追加序号但正式实体 ID 保持原值，不重编号不合并',
  )
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]
  assert(
    view.entries.length === 0,
    'F11 歧义作品编号不建立榜单作品链接（不取首次匹配）',
  )
}

{
  const duplicateProjects = [
    makePlayerProjectFixture({ id: 'project_dup', title: '重复玩家作品 A', wordCount: 10_000 }),
    makePlayerProjectFixture({ id: 'project_dup', title: '重复玩家作品 B', wordCount: 20_000 }),
  ]
  const shelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({}),
    'ZHONGDIAN',
    duplicateProjects,
  )
  assertEqual(
    shelf.map((book) => book.key),
    ['project-project_dup#2', 'project-project_dup#1'],
    'F12 重复玩家项目编号同样使用带序号的展示键',
  )
}

/* ============================================================
 * G. 实时榜单与历史快照共存
 * ============================================================ */

section('G. 实时榜单与历史快照共存')

{
  const authors = [makeAuthorV3({ id: 'npc_live', penName: '在更作者', activeBookId: 'npcbook_live' })]
  const books = [
    makeBookV3({
      id: 'npcbook_live',
      authorId: 'npc_live',
      publishedPenName: '在更作者',
      title: '在更作品',
      wordCount: 180_000,
    }),
  ]
  const liveBoard = makeLeaderboardV3('ZHONGDIAN', 'NEW_BOOK', 8, [
    makeLeaderboardV3Entry('npc', 'npcbook_live', 1, {
      title: '在更作品',
      author: '在更作者',
    }),
  ])
  const legacy = [
    makeLegacySnapshotV3({ boardType: 'NEW_BOOK', updatedDay: 7 }),
    makeLegacySnapshotV3({
      boardType: 'NEW_BOOK',
      updatedDay: 8,
      reason: 'DUPLICATE_LIVE_BOARD',
      entries: [
        makeLeaderboardV3Entry('npc', 'npc_legacy_dup', 1, {
          title: '重复旧榜作品',
          author: '重复旧榜作者',
        }),
      ],
    }),
    makeLegacySnapshotV3({
      boardType: 'NEW_BOOK',
      updatedDay: 8,
      reason: 'INVALID_ENTRY_TYPE',
      entries: [
        makeLeaderboardV3Entry('npc', 'npc_legacy_second', 1, {
          title: '同日第二份快照',
          author: '同日旧作者',
        }),
      ],
    }),
  ]
  const ecosystem = makeEcosystemV3({
    authors,
    books,
    leaderboards: [liveBoard],
    legacyLeaderboards: legacy,
  })
  const source = createShowcaseSourceV3(ecosystem)
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const liveView = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })
  const legacyView = getShowcaseLegacyBoards(source, 'ZHONGDIAN')

  assert(liveView.length === 1, 'G1 同平台同类型的实时榜单只展示一份')
  assertEqual(
    liveView[0].entries.map((entry) => entry.id),
    ['npcbook_live'],
    'G2 历史快照不进入公开实时榜单',
  )
  assert(
    legacyView.length === 3,
    'G3 同平台同类型（含同一天）的多份历史快照全部保留',
  )
  assert(
    allKeysUnique(legacyView.map((board) => board.key)),
    'G4 多份同平台同类型历史快照的渲染键互不重复',
  )
  assertEqual(
    legacyView.map((board) => [board.updatedDay, board.reasonLabel]),
    [
      [7, LEGACY_REASON_LABELS.AMBIGUOUS_NPC_ENTRY],
      [8, LEGACY_REASON_LABELS.DUPLICATE_LIVE_BOARD],
      [8, LEGACY_REASON_LABELS.INVALID_ENTRY_TYPE],
    ],
    'G5 历史快照保留原日期与迁移原因说明',
  )
  assertEqual(
    legacyView[0].entries.map((entry) => [entry.rank, entry.title, entry.author]),
    [[1, '旧异常作品', '旧异常作者']],
    'G6 历史快照保留原排名、标题与作者快照',
  )
  assert(
    getShowcaseLegacyBoards(createShowcaseSourceV2({ npcs: seededNpcs }), 'ZHONGDIAN')
      .length === 0,
    'G7 v2 来源没有历史快照，不虚构历史记录',
  )
  assert(
    ecosystem.legacyLeaderboards.length === 3 &&
      legacyView.every((board) =>
        ecosystem.legacyLeaderboards.some(
          (snapshot) =>
            snapshot.platformId === board.platformId &&
            snapshot.boardType === board.boardType &&
            snapshot.updatedDay === board.updatedDay,
        ),
      ),
    'G8 历史快照数据本身未被展示层改写',
  )
}

/* ============================================================
 * H. 互动与传闻：重复编号、未归属标记
 * ============================================================ */

section('H. 互动与传闻：重复编号、未归属标记')

{
  const interactions = [
    makeInteractionV3({ id: 'interaction_a', npcName: '作者一号', authorId: 'npc_a1' }),
    makeUnattributedInteractionV3('DANGLING', { npcName: '悬空旧名' }),
    makeUnattributedInteractionV3('AMBIGUOUS_DUPLICATE', { npcName: '重号旧名' }),
    makeInteractionV3({ id: 'interaction_a', npcName: '作者二号', authorId: 'npc_a2', day: 3 }),
  ]
  const rumors: PlatformRumor[] = [
    { id: 'rumor_dup', day: 2, platformId: 'ZHONGDIAN', text: '第一条旧闻', involvesPlayer: false },
    { id: 'rumor_dup', day: 3, platformId: 'ZHONGDIAN', text: '第二条旧闻', involvesPlayer: false },
    { id: 'rumor_other', day: 3, platformId: 'KUAIYUE', text: '别站旧闻', involvesPlayer: false },
  ]
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ interactions, rumors }),
  )
  const rows = getShowcaseInteractions(source, 'ZHONGDIAN', 4)
  assertEqual(
    rows.map((row) => [row.npcName, row.unattributed, row.attribution]),
    [
      ['作者一号', false, 'AUTHOR'],
      ['悬空旧名', true, 'DANGLING'],
      ['重号旧名', true, 'AMBIGUOUS_DUPLICATE'],
      ['作者二号', false, 'AUTHOR'],
    ],
    'H1 未归属互动保留原名称快照并标记未归属，AUTHOR 互动正常归属',
  )
  assert(
    allKeysUnique(rows.map((row) => row.key)) && rows.length === 4,
    'H2 重复互动编号通过确定性渲染键区分，不合并原始记录',
  )
  assert(
    rows[0].authorId === 'npc_a1' && rows[1].authorId === null && rows[2].authorId === null,
    'H3 未归属互动不建立作者引用',
  )
  assert(
    rows.every((row) => row.text.length > 0),
    'H4 未归属互动保留当时文本快照',
  )

  const rumorRows = getShowcaseRumors(source, 'ZHONGDIAN', 8)
  assertEqual(
    rumorRows.map((rumor) => rumor.text),
    ['第二条旧闻', '第一条旧闻'],
    'H5 站内动态只取本站且最新的在前',
  )
  assert(
    allKeysUnique(rumorRows.map((rumor) => rumor.key)) &&
      rumorRows.length === 2 &&
      rumorRows[0].id === 'rumor_dup',
    'H6 重复传闻编号通过渲染键区分且保留原始编号',
  )
}

{
  const v2Interactions = [makeInteractionV2(), makeInteractionV2({ id: 'interaction_2' })]
  const rows = getShowcaseInteractions(
    createShowcaseSourceV2({ interactions: v2Interactions }),
    'ZHONGDIAN',
    3,
  )
  assert(
    rows.length === 2 && rows.every((row) => row.attribution === null && !row.unattributed),
    'H7 v2 互动没有归属判定，不虚构归属标记',
  )
}

/* ============================================================
 * I. 输入不可变（深度冻结 + 前后深比较）
 * ============================================================ */

section('I. 输入不可变（深度冻结 + 前后深比较）')

{
  const npcs = makeStatusNpcs('ZHONGDIAN')
  const leaderboards = [
    computeLeaderboard('ZHONGDIAN', 'READING', 2, npcs),
    computeLeaderboard('ZHONGDIAN', 'NEW_BOOK', 2, npcs),
  ]
  const interactions = [makeInteractionV2()]
  const rumors: PlatformRumor[] = [
    { id: 'rumor_1', day: 2, platformId: 'ZHONGDIAN', text: '旧闻一条', involvesPlayer: false },
  ]
  const memeTrends: PlatformMemeTrend[] = [
    {
      memeId: 'meme_1',
      memeName: '名场面',
      originBookTitle: '某书',
      heat: 40,
      references: 3,
      platformId: 'ZHONGDIAN',
    },
  ]
  const source = deepFreeze(
    createShowcaseSourceV2({
      npcs: clone(npcs),
      leaderboards: clone(leaderboards),
      interactions: clone(interactions),
      rumors: clone(rumors),
      memeTrends: clone(memeTrends),
    }),
  )
  const before = snapshotOf(source)
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf, order: ['READING', 'NEW_BOOK'] })
  getShowcaseBoards(source, 'ZHONGDIAN')
  getShowcaseWorks(source, 'ZHONGDIAN')
  getShowcaseInteractions(source, 'ZHONGDIAN')
  getShowcaseRumors(source, 'ZHONGDIAN')
  getShowcaseMemeTrends(source, 'ZHONGDIAN')
  getShowcaseLegacyBoards(source, 'ZHONGDIAN')
  assert(snapshotOf(source) === before, 'I1 深度冻结的 v2 来源经过全部展示函数后完全未变')
  assert(
    shelf.length > 0 &&
      (shelf[0] as unknown) !==
        (source.leaderboards[0].entries[0] as unknown) &&
      shelf.every((book) => book.entityId.length > 0),
    'I2 输出为新对象，不复用入参对象引用',
  )
}

{
  const authors = [makeAuthorV3({ id: 'npc_a1', penName: '作者一号', activeBookId: 'npcbook_1' })]
  const books = [
    makeBookV3({ id: 'npcbook_1', authorId: 'npc_a1' }),
    makeBookV3({ id: 'npcbook_2', authorId: 'npc_a1', status: 'COMPLETED', wordCount: 400_000 }),
  ]
  const ecosystem = clone(
    makeEcosystemV3({
      authors,
      books,
      leaderboards: [
        makeLeaderboardV3('ZHONGDIAN', 'READING', 3, [
          makeLeaderboardV3Entry('npc', 'npcbook_1', 1, { title: '作品一号', author: '作者一号' }),
        ]),
      ],
      interactions: [makeInteractionV3()],
      rumors: [{ id: 'rumor_v3', day: 3, platformId: 'ZHONGDIAN', text: 'v3 旧闻', involvesPlayer: false }],
      memeTrends: [
        {
          memeId: 'meme_v3',
          memeName: 'v3 名场面',
          originBookTitle: '作品一号',
          heat: 30,
          references: 2,
          platformId: 'ZHONGDIAN',
        },
      ],
      legacyLeaderboards: [makeLegacySnapshotV3()],
    }),
  )
  const source = deepFreeze(createShowcaseSourceV3(ecosystem))
  const before = snapshotOf(source)
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })
  getShowcaseBoards(source, 'ZHONGDIAN')
  getShowcaseWorks(source, 'ZHONGDIAN')
  getShowcaseInteractions(source, 'ZHONGDIAN')
  getShowcaseRumors(source, 'ZHONGDIAN')
  getShowcaseMemeTrends(source, 'ZHONGDIAN')
  getShowcaseLegacyBoards(source, 'ZHONGDIAN')
  assert(snapshotOf(source) === before, 'I3 深度冻结的 v3 生态经过全部展示函数后完全未变')
  assert(
    allKeysUnique(getShowcaseLegacyBoards(source, 'ZHONGDIAN').map((board) => board.key)),
    'I4 冻结输入下历史快照展示键仍然稳定',
  )
}

{
  const works = getShowcaseWorks(
    createShowcaseSourceV3(makeEcosystemV3({ authors: [], books: [] })),
    'ZHONGDIAN',
  )
  assert(works.length === 0, 'I5 无作者无作品时不虚构同行作品行')
  const emptyShelf = getShowcaseShelfBooks(
    createShowcaseSourceV3(makeEcosystemV3({ authors: [makeAuthorV3()], books: [] })),
    'ZHONGDIAN',
    [],
  )
  assert(emptyShelf.length === 0, 'I6 只有作者没有作品时不虚构公开作品')
}

/* ============================================================
 * J. 公开网站不泄露内部经营指标
 * ============================================================ */

section('J. 公开网站不泄露内部经营指标')

{
  const npcs = [
    makeNpcFixture({
      id: 'npc_metric',
      name: '指标作者',
      currentBookTitle: '指标作品',
      quality: 91,
      commerciality: 92,
      memeValue: 93,
      hype: 94,
      readerRetention: 0.95,
      wordCount: 123_456,
    }),
  ]
  const shelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs }),
    'ZHONGDIAN',
    [],
  )
  const book = shelf[0] as unknown as Record<string, unknown>
  assertEqual(
    Object.keys(book).sort(),
    ['author', 'entityId', 'entityType', 'isMine', 'key', 'statusLabel', 'title', 'wordCount'],
    'J1 公开作品条目只含公开字段',
  )
  const forbidden = ['quality', 'commerciality', 'memeValue', 'hype', 'readerRetention']
  assert(
    forbidden.every((field) => !(field in book)),
    'J2 公开作品条目不携带质量、商业性、梗值与经营热度',
  )
  const text = JSON.stringify(shelf)
  assert(
    !text.includes('91') && !text.includes('92') && !text.includes('93') && !text.includes('94'),
    'J3 公开作品序列化后不含内部经营数值',
  )
}

/* ============================================================
 * K. 展示键唯一性与确定性
 * ============================================================ */

section('K. 展示键唯一性与确定性')

{
  const npcs = makeStatusNpcs('ZHONGDIAN')
  const projects = [
    makePlayerProjectFixture({ id: 'project_1', dayLaunched: 1, stage: 'SERIALIZING' }),
    makePlayerProjectFixture({ id: 'project_2', dayLaunched: 2, stage: 'LAUNCHED' }),
  ]
  const board = computeLeaderboard('ZHONGDIAN', 'READING', 3, npcs, projects[0])
  const source = createShowcaseSourceV2({ npcs, leaderboards: [board] })
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects)
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]

  assert(allKeysUnique(shelf.map((book) => book.key)), 'K1 公开书架展示键唯一')
  assert(allKeysUnique(view.entries.map((entry) => entry.key)), 'K2 榜单条目展示键唯一')
  assertEqual(
    getShowcaseShelfBooks(source, 'ZHONGDIAN', projects).map((book) => book.key),
    shelf.map((book) => book.key),
    'K3 同一输入重复调用得到完全相同的展示键',
  )
  assert(
    !shelf.some((book) => book.key.includes('undefined')) &&
      view.entries.every((entry) => entry.key.startsWith('board-')),
    'K4 展示键结构稳定且可预测',
  )
  const legacyKeys = getShowcaseLegacyBoards(
    createShowcaseSourceV3(
      makeEcosystemV3({
        legacyLeaderboards: [
          makeLegacySnapshotV3({ boardType: 'NEW_BOOK', updatedDay: 7 }),
          makeLegacySnapshotV3({ boardType: 'NEW_BOOK', updatedDay: 7, reason: 'DUPLICATE_LIVE_BOARD' }),
          makeLegacySnapshotV3({ platformId: 'KUAIYUE', boardType: 'NEW_BOOK', updatedDay: 7 }),
        ],
      }),
    ),
    'ZHONGDIAN',
  )
  assert(
    legacyKeys.length === 2 && allKeysUnique(legacyKeys.map((board) => board.key)),
    'K5 同日同类型多份历史快照在展示层仍可区分',
  )
  assertEqual(
    getShowcaseBoards(
      createShowcaseSourceV2({ leaderboards: [board] }),
      'ZHONGDIAN',
      { order: ['RECOMMEND', 'READING'] },
    ).map((entry) => entry.boardType),
    ['READING'],
    'K6 网站按固定顺序挑选榜单，缺失类型不虚构榜单',
  )
  assertEqual(
    stableStringify(getShowcaseBoards(source, 'ZHONGDIAN')[0].entries.map((entry) => entry.rank)),
    stableStringify(view.entries.map((entry) => entry.rank)),
    'K7 面板与网站展示同一份原始排名序列',
  )
}

/* ============================================================
 * L. B3b 遗留缺陷修正：实体身份 / 唯一性判定 / 渲染键分离
 * ============================================================ */

section('L. 实体身份、唯一性判定与渲染键分离（B3b 遗留缺陷）')

{
  // 复现问题 A：两本 ID 均为 x 的作品 + 一本真实编号为 x#1 的作品
  const books = [
    makeBookV3({
      id: 'x',
      authorId: 'npc_la',
      publishedPenName: '作者甲',
      title: '编号作品 A',
      wordCount: 300_000,
    }),
    makeBookV3({
      id: 'x',
      authorId: 'npc_lb',
      publishedPenName: '作者乙',
      title: '编号作品 B',
      wordCount: 200_000,
    }),
    makeBookV3({
      id: 'x#1',
      authorId: 'npc_lc',
      publishedPenName: '作者丙',
      title: '井号编号作品',
      wordCount: 100_000,
    }),
  ]
  const source = createShowcaseSourceV3(makeEcosystemV3({ books }))
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])

  assertEqual(
    shelf.map((book) => book.key),
    ['npc-x#1', 'npc-x#2', 'npc-x##1'],
    'L1 真实编号 x#1 与重复编号 x 的序号段不再碰撞',
  )
  assert(
    allKeysUnique(shelf.map((book) => book.key)),
    'L2 三本作品（含井号编号）的展示键互不相同',
  )
  assertEqual(
    shelf.map((book) => book.entityId),
    ['x', 'x', 'x#1'],
    'L3 展示键修正不重编号、不删除原始记录，实体 ID 保持原值',
  )
}

{
  // 复现问题 A 的悬空引用：只有两本 ID 为 x 的作品，榜单引用不存在的 x#1
  const books = [
    makeBookV3({ id: 'x', authorId: 'npc_la', publishedPenName: '作者甲', title: '编号作品 A', wordCount: 300_000 }),
    makeBookV3({ id: 'x', authorId: 'npc_lb', publishedPenName: '作者乙', title: '编号作品 B', wordCount: 200_000 }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 9, [
    makeLeaderboardV3Entry('npc', 'x#1', 1, { title: '悬空引用', author: '悬空作者' }),
    makeLeaderboardV3Entry('npc', 'x', 2, { title: '编号作品 A', author: '作者甲' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const view = getShowcaseBoards(source, 'ZHONGDIAN', { publicBooks: shelf })[0]

  assertEqual(
    view.entries.map((entry) => entry.id),
    [],
    'L4 悬空引用 x#1 不再错误命中重复编号 x 的其中一本作品',
  )
  assertEqual(
    getShowcaseBoards(source, 'ZHONGDIAN')[0].entries.map((entry) => entry.id),
    ['x#1', 'x'],
    'L5 面板仍原样展示引擎榜单条目（不隐藏、不改写原始编号）',
  )
}

{
  // 复现问题 B：同一世界跨平台重复编号
  const books = [
    makeBookV3({
      id: 'x',
      platformId: 'ZHONGDIAN',
      authorId: 'npc_za',
      publishedPenName: '站内作者',
      title: '站内作品',
      wordCount: 200_000,
    }),
    makeBookV3({
      id: 'x',
      platformId: 'KUAIYUE',
      authorId: 'npc_kb',
      publishedPenName: '他站作者',
      title: '他站作品',
      wordCount: 300_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 10, [
    makeLeaderboardV3Entry('npc', 'x', 1, { title: '站内作品', author: '站内作者' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ books, leaderboards: [board] }),
  )
  const zdShelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const kyShelf = getShowcaseShelfBooks(source, 'KUAIYUE', [])
  const zdView = getShowcaseBoards(source, 'ZHONGDIAN', {
    publicBooks: zdShelf,
  })[0]

  assert(
    zdShelf.length === 1 &&
      kyShelf.length === 1 &&
      zdShelf[0].entityId === 'x' &&
      kyShelf[0].entityId === 'x' &&
      zdShelf[0].title === '站内作品' &&
      kyShelf[0].title === '他站作品',
    'L6 跨平台同编号作品仍按平台各自展示，编号与归属原样保留',
  )
  assertEqual(
    [zdShelf[0].key, kyShelf[0].key],
    ['npc-x#1', 'npc-x#2'],
    'L7 跨平台重复编号的序号按世界范围固定（S3-A：不再按平台各自从 1 开始）',
  )
  assertEqual(
    zdView.entries.length,
    0,
    'L8 跨平台重复编号的榜单条目不取首次匹配建立作品链接',
  )
  assertEqual(
    getShowcaseWorks(source, 'ZHONGDIAN').map((work) => work.key),
    ['npc-x#1'],
    'L9 生态面板同行作品同样按世界范围唯一性判定',
  )
}

{
  // 玩家项目同类边界：重复玩家编号 + 真实井号编号 + 与 NPC 作品同编号
  const projects = [
    makePlayerProjectFixture({
      id: 'p',
      platformId: 'ZHONGDIAN',
      title: '玩家编号作品 A',
      stage: 'SERIALIZING',
      dayLaunched: 2,
      wordCount: 300_000,
    }),
    makePlayerProjectFixture({
      id: 'p',
      platformId: 'KUAIYUE',
      title: '玩家他站作品',
      stage: 'SERIALIZING',
      dayLaunched: 2,
      wordCount: 200_000,
    }),
    makePlayerProjectFixture({
      id: 'p#1',
      platformId: 'ZHONGDIAN',
      title: '玩家井号编号作品',
      stage: 'SERIALIZING',
      dayLaunched: 3,
      wordCount: 100_000,
    }),
  ]
  const books = [
    makeBookV3({
      id: 'p#1',
      authorId: 'npc_pa',
      publishedPenName: 'NPC 井号作者',
      title: 'NPC 井号编号作品',
      wordCount: 50_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 11, [
    makeLeaderboardV3Entry('player', 'p', 1, { title: '玩家编号作品 A', author: '你' }),
    makeLeaderboardV3Entry('player', 'p#1', 2, { title: '玩家井号编号作品', author: '你' }),
    makeLeaderboardV3Entry('npc', 'p#1', 3, { title: 'NPC 井号编号作品', author: 'NPC 井号作者' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects)
  const view = getShowcaseBoards(source, 'ZHONGDIAN', {
    publicBooks: shelf,
    projects,
  })[0]

  assertEqual(
    shelf.map((book) => [book.entityType, book.key]),
    [
      ['player', 'project-p#1'],
      ['player', 'project-p##1'],
      ['npc', 'npc-p##1'],
    ],
    'L10 玩家项目与 NPC 作品各自的重复编号与井号编号都不产生展示键碰撞',
  )
  assert(
    allKeysUnique(shelf.map((book) => book.key)),
    'L11 玩家项目与 NPC 作品即使同编号也通过类型前缀与转义区分',
  )
  assertEqual(
    view.entries.map((entry) => [entry.type, entry.id]),
    [
      ['player', 'p#1'],
      ['npc', 'p#1'],
    ],
    'L12 跨平台重复的玩家编号不建立链接；唯一编号（含井号）仍正常反查',
  )
}

/* ============================================================
 * M. S3-A：展示集合切换后的渲染键稳定性与歧义编号隔离
 * ============================================================ */

section('M. 展示集合切换后的渲染键稳定性（S3-A）')

{
  // 同一编号的两本玩家作品：一本免费连载（仅公开目录可见），一本已上架（推荐候选可见）
  const projects = [
    makePlayerProjectFixture({
      id: 'k',
      platformId: 'KUAIYUE',
      title: '免费连载作品',
      stage: 'CONCEPT',
      signed: false,
      dayLaunched: undefined,
      totalChapters: 1,
      wordCount: 2_500,
      publication: { synopsis: '', draftWords: 0, draftQuality: 0, firstPublishedDay: 3 },
    }),
    makePlayerProjectFixture({
      id: 'k',
      platformId: 'KUAIYUE',
      title: '已上架作品',
      stage: 'SERIALIZING',
      dayLaunched: 2,
      totalChapters: 12,
      wordCount: 260_000,
    }),
  ]
  const source = createShowcaseSourceV2({})
  const catalog = getShowcaseShelfBooks(source, 'KUAIYUE', projects, true)
  const candidates = getShowcaseShelfBooks(source, 'KUAIYUE', projects, false)

  assertEqual(
    catalog.map((book) => [book.title, book.key]),
    [
      ['已上架作品', 'project-k#2'],
      ['免费连载作品', 'project-k#1'],
    ],
    'M1 公开目录（含免费连载）按世界范围序号生成展示键',
  )
  assertEqual(
    candidates.map((book) => [book.title, book.key]),
    [['已上架作品', 'project-k#2']],
    'M2 推荐候选集合中同一作品的展示键与公开目录完全一致（不再从 1 重排）',
  )
  const catalogKey = catalog.find((book) => book.title === '已上架作品')?.key
  const candidateKey = candidates.find((book) => book.title === '已上架作品')?.key
  assert(
    catalogKey !== undefined && catalogKey === candidateKey,
    'M3 同一作品跨集合换集合不换键，详情不会指向另一本作品',
  )
}

{
  // 不同公开阶段：同一编号的 NPC 作品一本已完结（不公开）、一本在更（公开）
  const books = [
    makeBookV3({ id: 'n', title: '已完结编号作品', status: 'COMPLETED', wordCount: 400_000 }),
    makeBookV3({ id: 'n', title: '在更编号作品', status: 'ACTIVE', wordCount: 200_000 }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'RECOMMEND', 9, [
    makeLeaderboardV3Entry('npc', 'n', 1, { title: '在更编号作品', author: '作者一号' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', [])
  const panelWorks = getShowcaseWorks(source, 'ZHONGDIAN')
  const recommend = getShowcaseBoards(source, 'ZHONGDIAN', {
    publicBooks: shelf,
    order: ['RECOMMEND'],
  })[0]

  assertEqual(
    shelf.map((book) => [book.title, book.key]),
    [['在更编号作品', 'npc-n#2']],
    'M4 只公开在更作品时展示键仍为世界范围序号，不因筛选变成 #1',
  )
  assertEqual(
    panelWorks.map((work) => work.key),
    ['npc-n#1', 'npc-n#2'],
    'M5 生态面板同行作品使用同一套世界范围序号',
  )
  assertEqual(
    recommend.entries.length,
    0,
    'M6 编号歧义的推荐条目不会链接到唯一公开的那一本作品',
  )
}

{
  // 跨平台同编号：松果站不得借用他站作品建立推荐链接
  const books = [
    makeBookV3({ id: 'q', platformId: 'ZHONGDIAN', title: '书盟同编号作品', wordCount: 300_000 }),
    makeBookV3({
      id: 'q',
      platformId: 'KUAIYUE',
      publishedPenName: '果站作者',
      title: '松果同编号作品',
      wordCount: 200_000,
    }),
  ]
  const board = makeLeaderboardV3('KUAIYUE', 'READING', 9, [
    makeLeaderboardV3Entry('npc', 'q', 1, { title: '松果同编号作品', author: '果站作者' }),
  ])
  const source = createShowcaseSourceV3(
    makeEcosystemV3({ books, leaderboards: [board] }),
  )
  const shelf = getShowcaseShelfBooks(source, 'KUAIYUE', [])
  const reading = getShowcaseBoards(source, 'KUAIYUE', {
    publicBooks: shelf,
    order: ['READING'],
  })[0]

  assertEqual(
    shelf.map((book) => [book.title, book.key]),
    [['松果同编号作品', 'npc-q#2']],
    'M7 跨平台同编号时站点展示键在世界范围内唯一',
  )
  assertEqual(
    reading.entries.length,
    0,
    'M8 跨平台歧义编号不建立榜单作品链接（不串到他站作品）',
  )
}

console.log(`\n=== P3-B1-B3b 展示适配层专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1