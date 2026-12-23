/**
 * P3-B1-B3b：真实组件渲染测试
 *
 * 运行：npx tsx hook-tests/platformShowcaseRender.test.ts
 *
 * 用 JSDOM 真实渲染 NovelSiteOverlay 与 PlatformEcosystemPanel，
 * 验证 v3 数据确实进入展示路径、公开口径正确、历史快照与未归属互动可见，
 * 并且渲染过程没有 React 重复 key 警告。
 *
 * 不读写 localStorage、不初始化 useGame、不接入正式存档。
 */

import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const g = globalThis as Record<string, any>
function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(g, name, { value, configurable: true, writable: true })
}
defineGlobal('window', dom.window)
defineGlobal('document', dom.window.document)
defineGlobal('navigator', dom.window.navigator)
defineGlobal('localStorage', dom.window.localStorage)
defineGlobal('HTMLElement', dom.window.HTMLElement)
defineGlobal('Node', dom.window.Node)
defineGlobal('Event', dom.window.Event)
defineGlobal('getComputedStyle', dom.window.getComputedStyle)
defineGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
  setTimeout(() => cb(Date.now()), 0),
)
defineGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
defineGlobal('IS_REACT_ACT_ENVIRONMENT', true)

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = await import('react-dom/test-utils')
const { default: NovelSiteOverlay } = await import('../src/components/site/NovelSiteOverlay')
const { default: PlatformEcosystemPanel } = await import(
  '../src/components/PlatformEcosystemPanel'
)
const { createShowcaseSourceV2, createShowcaseSourceV3 } = await import(
  '../src/components/showcase/platformShowcase'
)
const {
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
  makeUnattributedInteractionV3,
} = await import('../src/components/showcase/showcaseFixtures')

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
 * 渲染工具
 * ============================================================ */

const consoleErrors: string[] = []
const originalConsoleError = console.error
console.error = (...args: unknown[]) => {
  consoleErrors.push(args.map((arg) => String(arg)).join(' '))
}

interface Rendered {
  container: HTMLElement
  unmount: () => void
}

async function render(element: React.ReactElement): Promise<Rendered> {
  consoleErrors.length = 0
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(element)
  })
  return {
    container,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function keyWarnings(): string[] {
  return consoleErrors.filter((message) =>
    /same key|unique "key"|unique key/i.test(message),
  )
}

function count(container: HTMLElement, testId: string): number {
  return container.querySelectorAll(`[data-testid="${testId}"]`).length
}

function textOf(container: HTMLElement, testId: string): string[] {
  return Array.from(container.querySelectorAll(`[data-testid="${testId}"]`)).map(
    (node) => node.textContent ?? '',
  )
}

/* ============================================================
 * v3 夹具：多书作者、改名作者、无书作者、悬空条目、历史快照
 * ============================================================ */

const authorsV3 = [
  makeAuthorV3({ id: 'npc_multi', penName: '多书作者', activeBookId: 'npcbook_new' }),
  makeAuthorV3({ id: 'npc_rename', penName: '改名作者', activeBookId: 'npcbook_rename' }),
  makeAuthorV3({ id: 'npc_nobook', penName: '无书作者', activeBookId: null }),
]

const booksV3 = [
  makeBookV3({
    id: 'npcbook_old',
    authorId: 'npc_multi',
    publishedPenName: '多书作者',
    title: '旧作',
    status: 'COMPLETED',
    wordCount: 500_000,
    hype: 12,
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
  makeBookV3({
    id: 'npcbook_rename',
    authorId: 'npc_rename',
    publishedPenName: '发表署名',
    title: '改名书',
    status: 'ACTIVE',
    wordCount: 90_000,
    hype: 44,
  }),
]

const liveBoardV3 = makeLeaderboardV3('ZHONGDIAN', 'READING', 8, [
  makeLeaderboardV3Entry('npc', 'npcbook_new', 1, { title: '新作', author: '多书作者' }),
  makeLeaderboardV3Entry('player', 'project-live', 2, { title: '玩家连载作品', author: '你' }),
  makeLeaderboardV3Entry('npc', 'npcbook_dangling', 3, {
    title: '悬空作品',
    author: '悬空作者',
  }),
  makeLeaderboardV3Entry('npc', 'npcbook_rename', 4, { title: '改名书', author: '发表署名' }),
])

const interactionsV3 = [
  makeInteractionV3({ id: 'interaction_live', npcName: '多书作者', authorId: 'npc_multi' }),
  makeUnattributedInteractionV3('DANGLING', { npcName: '早已消失的旧名' }),
  makeInteractionV3({ id: 'interaction_live', npcName: '改名作者', authorId: 'npc_rename', day: 9 }),
]

const ecosystemV3 = makeEcosystemV3({
  authors: authorsV3,
  books: booksV3,
  leaderboards: [liveBoardV3],
  interactions: interactionsV3,
  rumors: [
    { id: 'rumor_dup', day: 8, platformId: 'ZHONGDIAN', text: '第一条站内动态', involvesPlayer: false },
    { id: 'rumor_dup', day: 9, platformId: 'ZHONGDIAN', text: '第二条站内动态', involvesPlayer: false },
  ],
  legacyLeaderboards: [
    makeLegacySnapshotV3({
      boardType: 'NEW_BOOK',
      updatedDay: 7,
      entries: [
        makeLeaderboardV3Entry('npc', 'npc_legacy', 1, {
          title: '历史快照作品',
          author: '历史快照作者',
        }),
      ],
    }),
  ],
})

const sourceV3 = createShowcaseSourceV3(ecosystemV3)

const playerProjects = [
  makePlayerProjectFixture({
    id: 'project-live',
    title: '玩家连载作品',
    penName: '玩家笔名',
    stage: 'SERIALIZING',
    dayLaunched: 3,
    wordCount: 260_000,
  }),
  makePlayerProjectFixture({
    id: 'project-draft',
    title: '未上架草稿',
    penName: '玩家笔名',
    stage: 'SIGNED',
    dayLaunched: undefined,
    wordCount: 900_000,
  }),
]

/* ============================================================
 * A. v3 数据进入公开网站展示路径
 * ============================================================ */

async function testSiteV3(): Promise<void> {
  section('A. v3 数据进入公开网站展示路径')

  const { container, unmount } = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'ZHONGDIAN',
      source: sourceV3,
      projects: playerProjects,
      onClose: () => {},
    }),
  )

  const site = container.querySelector('[data-testid="novel-site"]')
  assert(!!site, 'A1 v3 来源下网站正常渲染')

  assertEqual(
    count(container, 'site-book-card'),
    3,
    'A2 公开书架只含 ACTIVE 作品与已上架玩家作品（旧作完结不公开）',
  )
  const books = textOf(container, 'site-book-card')
  assert(
    books.some((text) => text.includes('新作')) &&
      books.some((text) => text.includes('改名书')) &&
      books.some((text) => text.includes('玩家连载作品')),
    'A3 v3 作品与玩家作品均进入公开书架',
  )
  assert(
    !books.some((text) => text.includes('旧作')) &&
      !books.some((text) => text.includes('未上架草稿')),
    'A4 已完结 NPC 作品与未上架玩家作品不进入公开书架',
  )
  assert(
    books.some((text) => text.includes('发表署名')) &&
      !books.some((text) => text.includes('改名作者')),
    'A5 公开书架作者展示使用作品发表署名，而非作者当前笔名',
  )

  assertEqual(
    count(container, 'site-leaderboard'),
    1,
    'A6 网站按固定顺序只展示本站已存在的榜单',
  )
  const ranks = Array.from(
    container.querySelectorAll('[data-testid="site-rank-row"]'),
  ).map((node) => node.getAttribute('data-rank'))
  assertEqual(ranks, ['1', '2', '4'], 'A7 悬空条目被过滤且保留原始不连续 rank')
  const rows = textOf(container, 'site-rank-row')
  assert(
    rows.some((text) => text.includes('新作')) &&
      rows.some((text) => text.includes('玩家连载作品')) &&
      !rows.some((text) => text.includes('悬空作品')),
    'A8 网站公开榜单只保留能对应到公开作品的条目',
  )
  assert(
    rows.some((text) => text.includes('我的')) &&
      rows.some((text) => text.includes('玩家笔名')),
    'A9 玩家条目带「我的」标记并使用真实笔名',
  )

  assert(
    !container.textContent?.includes('第一条站内动态') &&
      !container.textContent?.includes('第二条站内动态'),
    'A10 读者首页不展示后台生态动态',
  )
  assertEqual(count(container, 'legacy-board'), 0, 'A12 历史快照不出现在公开实时网站')
  assert(keyWarnings().length === 0, 'A13 网站渲染无 React 重复 key 警告')

  unmount()
}

/* ============================================================
 * B. v3 数据进入生态面板展示路径
 * ============================================================ */

async function testPanelV3(): Promise<void> {
  section('B. v3 数据进入生态面板展示路径')

  const { container, unmount } = await render(
    React.createElement(PlatformEcosystemPanel, { source: sourceV3 }),
  )

  assertEqual(count(container, 'work-row'), 3, 'B1 同行作品按作品成行（多书作者占两行）')
  const works = textOf(container, 'work-row')
  assert(
    works.some((text) => text.includes('《旧作》')) &&
      works.some((text) => text.includes('《新作》')),
    'B2 同一作者的历史作品与在更作品分别展示',
  )
  assert(
    works.some((text) => text.includes('多书作者') && text.includes('已完结')) &&
      works.some((text) => text.includes('多书作者') && text.includes('连载中')),
    'B3 两行作品仍显示所属作者且状态分别来自作品数据',
  )
  assert(
    works.some((text) => text.includes('《改名书》') && text.includes('改名作者')),
    'B4 面板展示作者当前笔名，与作品发表署名分开',
  )
  assert(
    !works.some((text) => text.includes('无书作者')),
    'B5 没有作品的作者不虚构平台或作品用于展示',
  )

  assertEqual(
    count(container, 'interaction-row'),
    3,
    'B6 重复编号的互动全部展示',
  )
  const interactions = textOf(container, 'interaction-row')
  assert(
    interactions.filter((text) => text.includes('未归属')).length === 1,
    'B7 未归属互动显示未归属标记，已归属互动不显示',
  )
  assert(
    interactions.some((text) => text.includes('早已消失的旧名')),
    'B8 未归属互动保留当时的 NPC 名称快照',
  )

  assertEqual(count(container, 'legacy-board'), 1, 'B9 历史榜单快照单独成块展示')
  const legacySectionText = container.textContent ?? ''
  assert(
    legacySectionText.includes('历史榜单快照') &&
      legacySectionText.includes('迁移保留'),
    'B10 历史快照区块明确标记为迁移保留的只读历史记录',
  )
  assertEqual(
    textOf(container, 'legacy-rank-row'),
    ['1. 历史快照作品历史快照作者'],
    'B11 历史快照保留原排名、标题与作者',
  )
  assert(
    textOf(container, 'legacy-board').every(
      (text) => text.includes('旧榜单含无法确认的条目'),
    ),
    'B12 历史快照展示迁移原因说明',
  )

  const panelText = container.textContent ?? ''
  assert(
    panelText.includes('悬空作品'),
    'B13 面板不隐藏引擎原始榜单条目（含悬空条目）',
  )
  assert(keyWarnings().length === 0, 'B14 面板渲染无 React 重复 key 警告')

  unmount()
}

/* ============================================================
 * C. v2 来源渲染与正常一人一书等价
 * ============================================================ */

async function testV2Render(): Promise<void> {
  section('C. v2 来源渲染与正常一人一书等价')

  const npcs = [
    makeNpcFixture({
      id: 'npc_1',
      name: '在更作者',
      currentBookTitle: '在更作品',
      status: 'ACTIVE',
      wordCount: 150_000,
      hype: 60,
    }),
    makeNpcFixture({
      id: 'npc_2',
      name: '完结作者',
      currentBookTitle: '完结作品',
      status: 'COMPLETED',
      wordCount: 400_000,
      hype: 20,
    }),
  ]
  const board = {
    platformId: 'ZHONGDIAN' as const,
    boardType: 'READING' as const,
    updatedDay: 5,
    entries: [
      { type: 'npc' as const, id: 'npc_1', rank: 1, score: 90, title: '在更作品', author: '在更作者' },
      { type: 'player' as const, id: 'project-live', rank: 2, score: 80, title: '玩家连载作品', author: '你' },
    ],
  }
  const sourceV2 = createShowcaseSourceV2({
    npcs,
    leaderboards: [board],
    interactions: [makeInteractionV2({ npcName: '在更作者' })],
    rumors: [
      { id: 'rumor_v2', day: 5, platformId: 'ZHONGDIAN', text: 'v2 站内动态', involvesPlayer: false },
    ],
  })

  const site = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'ZHONGDIAN',
      source: sourceV2,
      projects: playerProjects,
      onClose: () => {},
    }),
  )
  assertEqual(
    count(site.container, 'site-book-card'),
    2,
    'C1 v2 公开书架只含 ACTIVE 的 NPC 作品与已上架玩家作品',
  )
  assertEqual(
    Array.from(site.container.querySelectorAll('[data-testid="site-rank-row"]')).map(
      (node) => node.getAttribute('data-rank'),
    ),
    ['1', '2'],
    'C2 v2 网站榜单保留原始排名与顺序',
  )
  assert(!site.container.textContent?.includes('v2 站内动态'), 'C3 v2 读者首页不展示后台生态动态')
  assert(keyWarnings().length === 0, 'C4 v2 网站渲染无重复 key 警告')
  site.unmount()

  const panel = await render(
    React.createElement(PlatformEcosystemPanel, { source: sourceV2 }),
  )
  assertEqual(
    count(panel.container, 'work-row'),
    2,
    'C5 正常一人一书时同行作品行数与 NPC 数量一致',
  )
  const works = textOf(panel.container, 'work-row')
  assert(
    works[0].includes('在更作品') && works[0].includes('在更作者'),
    'C6 保留原有展示顺序：第一行仍是原数组首个 NPC 的作品',
  )
  assertEqual(count(panel.container, 'legacy-board'), 0, 'C7 v2 来源没有历史快照区块')
  assertEqual(count(panel.container, 'interaction-row'), 1, 'C8 v2 互动正常展示')
  assert(
    !textOf(panel.container, 'interaction-row')[0].includes('未归属'),
    'C9 v2 互动不显示未归属标记',
  )
  assert(keyWarnings().length === 0, 'C10 v2 面板渲染无重复 key 警告')
  panel.unmount()
}

/* ============================================================
 * D. 重复编号与同名实体的渲染隔离
 * ============================================================ */

async function testDuplicateEntities(): Promise<void> {
  section('D. 重复编号与同名实体的渲染隔离')

  const authors = [
    makeAuthorV3({ id: 'npc_same', penName: '同名作者', activeBookId: 'npcbook_same' }),
  ]
  const books = [
    makeBookV3({
      id: 'npcbook_same',
      authorId: 'npc_same',
      publishedPenName: '同名作者',
      title: '同名作品',
      wordCount: 100_000,
    }),
    makeBookV3({
      id: 'npcbook_same',
      authorId: 'npc_same',
      publishedPenName: '同名作者',
      title: '同名作品',
      wordCount: 200_000,
    }),
  ]
  const board = makeLeaderboardV3('ZHONGDIAN', 'READING', 6, [
    makeLeaderboardV3Entry('npc', 'npcbook_same', 1, { title: '同名作品', author: '同名作者' }),
    makeLeaderboardV3Entry('npc', 'npcbook_same', 2, { title: '同名作品', author: '同名作者' }),
  ])
  const duplicates = [makeInteractionV3({ id: 'interaction_dup' }), makeInteractionV3({ id: 'interaction_dup' })]
  const source = createShowcaseSourceV3(
    makeEcosystemV3({
      authors,
      books,
      leaderboards: [board],
      interactions: duplicates,
      rumors: [
        { id: 'rumor_dup', day: 6, platformId: 'ZHONGDIAN', text: '同一编号旧闻 A', involvesPlayer: false },
        { id: 'rumor_dup', day: 6, platformId: 'ZHONGDIAN', text: '同一编号旧闻 B', involvesPlayer: false },
      ],
    }),
  )

  const site = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'ZHONGDIAN',
      source,
      projects: [],
      onClose: () => {},
    }),
  )
  assertEqual(
    count(site.container, 'site-book-card'),
    2,
    'D1 重复作品编号的两本作品都展示，不合并、不静默丢弃',
  )
  assertEqual(
    count(site.container, 'site-rank-row'),
    0,
    'D2 歧义作品编号不建立公开作品链接',
  )
  assert(!site.container.textContent?.includes('同一编号旧闻'), 'D3 后台传闻不出现在读者首页')
  assert(keyWarnings().length === 0, 'D4 重复编号下网站渲染无 React 重复 key 警告')
  site.unmount()

  const panel = await render(
    React.createElement(PlatformEcosystemPanel, { source }),
  )
  assertEqual(count(panel.container, 'work-row'), 2, 'D5 重复编号作品各占一行')
  assertEqual(count(panel.container, 'interaction-row'), 2, 'D6 重复编号互动全部展示')
  assert(keyWarnings().length === 0, 'D7 重复编号下面板渲染无 React 重复 key 警告')
  panel.unmount()
}

/* ============================================================
 * E. S3-A：松果正式首页与作者中心的渲染口径
 * ============================================================ */

function scopeCount(container: HTMLElement, scope: string, testId: string): number {
  return container
    .querySelectorAll(`[data-testid="${scope}"] [data-testid="${testId}"]`)
    .length
}

function findButton(container: HTMLElement, label: string): HTMLButtonElement | null {
  return (
    (Array.from(container.querySelectorAll('button')).find(
      (button) => (button.textContent ?? '').trim() === label,
    ) as HTMLButtonElement | undefined) ?? null
  )
}

async function testKuaiyueRender(): Promise<void> {
  section('E. 松果正式首页与作者中心渲染（S3-A）')

  // 重复编号：两本同 ID 的在更作品 + 榜单引用该歧义编号
  const books = [
    makeBookV3({
      id: 'npcbook_dup',
      platformId: 'KUAIYUE',
      publishedPenName: '果站作者甲',
      title: '果站作品甲',
      wordCount: 120_000,
    }),
    makeBookV3({
      id: 'npcbook_dup',
      platformId: 'KUAIYUE',
      publishedPenName: '果站作者乙',
      title: '果站作品乙',
      wordCount: 90_000,
    }),
  ]
  const board = makeLeaderboardV3('KUAIYUE', 'READING', 4, [
    makeLeaderboardV3Entry('npc', 'npcbook_dup', 1, { title: '果站作品甲', author: '果站作者甲' }),
  ])
  const source = createShowcaseSourceV3(makeEcosystemV3({ books, leaderboards: [board] }))

  const site = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'KUAIYUE',
      source,
      projects: [],
      onClose: () => {},
    }),
  )
  assert(
    !!site.container.querySelector('[data-testid="novel-site"]'),
    'E1 松果站点按注册表渲染',
  )
  assertEqual(
    scopeCount(site.container, 'kuaiyue-catalog', 'site-book-card'),
    2,
    'E2 公开书库展示两本同编号作品，不合并、不静默丢弃',
  )
  assertEqual(
    count(site.container, 'site-rank-row'),
    0,
    'E3 歧义编号的榜单条目不建立详情链接（不串到另一本作品）',
  )
  assert(!!findButton(site.container, '作者中心'), 'E4 松果提供站内作者中心入口')
  assert(keyWarnings().length === 0, 'E5 松果首页渲染无 React 重复 key 警告')
  site.unmount()

  // 作者中心：真实草稿 / 审核中 / 公开连载三种状态
  const authorProjects = [
    makePlayerProjectFixture({
      id: 'project-draft',
      platformId: 'KUAIYUE',
      title: '果站草稿',
      penName: '果壳码字人',
      stage: 'CONCEPT',
      signed: false,
      dayLaunched: undefined,
      wordCount: 0,
      totalChapters: 0,
      publication: { synopsis: '', draftWords: 1_200, draftQuality: 4 },
    }),
    makePlayerProjectFixture({
      id: 'project-review',
      platformId: 'KUAIYUE',
      title: '果站审核中',
      penName: '果壳码字人',
      stage: 'CONCEPT',
      signed: false,
      dayLaunched: undefined,
      wordCount: 0,
      totalChapters: 0,
      publication: {
        synopsis: '审核中的书',
        draftWords: 0,
        draftQuality: 0,
        review: { dueDay: 5, words: 1_200, quality: 4 },
      },
    }),
    makePlayerProjectFixture({
      id: 'project-public',
      platformId: 'KUAIYUE',
      title: '果站连载',
      penName: '果壳码字人',
      stage: 'CONCEPT',
      signed: false,
      dayLaunched: undefined,
      wordCount: 2_500,
      totalChapters: 1,
      stats: { totalRevenue: 320, totalFansGained: 12, bugOrControversy: 0, ipValue: 0 },
      publication: { synopsis: '已公开的书', draftWords: 800, draftQuality: 2, firstPublishedDay: 3 },
    }),
    // 其他平台的私人作品不得出现在松果作者中心
    makePlayerProjectFixture({
      id: 'project-zhongdian',
      platformId: 'ZHONGDIAN',
      title: '书盟私人作品',
      penName: '书盟笔名',
      stage: 'SERIALIZING',
      dayLaunched: 2,
      wordCount: 90_000,
    }),
  ]

  const center = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'KUAIYUE',
      source: createShowcaseSourceV3(makeEcosystemV3({})),
      projects: authorProjects,
      activeProject: authorProjects[0],
      onClose: () => {},
      onOpenWriterWorkshop: () => {},
    }),
  )
  const authorButton = findButton(center.container, '作者中心')
  assert(!!authorButton, 'E6 作者中心入口可点击')
  await act(async () => {
    authorButton?.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
  })
  const authorCenter = center.container.querySelector('[data-testid="site-author-center"]')
  assert(!!authorCenter, 'E7 点击后进入作者中心')
  assertEqual(count(center.container, 'author-project'), 3, 'E8 只汇总本站三本作品')
  const authorText = authorCenter?.textContent ?? ''
  assert(authorText.includes('果站草稿') && authorText.includes('待发布草稿 1,200 字'), 'E9 草稿作品展示真实草稿字数')
  assert(authorText.includes('首章审核中') && authorText.includes('预计第 5 天出结果'), 'E10 审核中作品展示审核状态与预计日期')
  assert(authorText.includes('已公开 2,500 字 · 1 章') && authorText.includes('¥320'), 'E11 公开作品展示公开字数、章数与平台真实收益')
  assert(!authorText.includes('书盟私人作品') && !authorText.includes('书盟中文网'), 'E12 不展示其他平台的私人作品')
  assert(authorText.includes('进入写作工坊'), 'E13 有在更作品时提供工坊入口')
  assert(keyWarnings().length === 0, 'E14 作者中心渲染无 React 重复 key 警告')
  center.unmount()

  // S4-A：南窗已登记，改为真实渲染文学社区首页
  const lvjiang = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'LVJIANG',
      source,
      projects: [],
      onClose: () => {},
    }),
  )
  assertEqual(
    lvjiang.container.querySelectorAll('[data-testid="lvjiang-masthead"]').length,
    1,
    'E15 已登记的南窗渲染独立文学社区首页',
  )
  lvjiang.unmount()

  // 未登记站点仍然不渲染
  const unsupported = await render(
    React.createElement(NovelSiteOverlay, {
      platformId: 'FENGXING',
      source,
      projects: [],
      onClose: () => {},
    }),
  )
  assertEqual(
    unsupported.container.querySelectorAll('[data-testid="novel-site"]').length,
    0,
    'E16 未登记站点（风行）不渲染空壳页面',
  )
  unsupported.unmount()
}

/* ============================================================
 * 执行
 * ============================================================ */

await testSiteV3()
await testPanelV3()
await testV2Render()
await testDuplicateEntities()
await testKuaiyueRender()

console.error = originalConsoleError
console.log(`\n=== P3-B1-B3b 真实组件渲染：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1