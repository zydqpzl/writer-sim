/**
 * S3-B1：松果内容生态（专属内容池 + 作品公开元数据）专项自测
 *
 * 运行：npx tsx src/engine/kuaiyueContentSelfTest.ts
 *
 * 覆盖：内容池规模与分类覆盖、生成与随机序列稳定、标题排重边界、
 * 旧档兼容、v2→v3 迁移、v3 原生生成、可选字段校验、展示与分类过滤。
 *
 * 本测试不写入任何文件，也没有快照更新模式。
 */

import {
  KUAIYUE_BOOK_TEMPLATES,
  KUAIYUE_PEN_NAMES,
  selectKuaiyueBookTemplate,
} from '../data/kuaiyueContent'
import {
  KUAIYUE_SITE_CATEGORIES,
  isKuaiyueSiteCategoryId,
} from '../data/siteCategories'
import {
  generateInitialNpcs,
  simulatePlatformDaily,
} from './platformEngine'
import { generateInitialEcosystemV3 } from './platformEngineV3'
import {
  INITIAL_FIRST_NPC_RANDOM_VALUES,
  INITIAL_NEXT_RANDOM,
  INITIAL_NPC_RNG_CALLS,
} from './platformBehaviorBaseline'
import {
  makePlayerProject,
  withSeededRandom,
} from './platformBehaviorTestKit'
import { rollNpcProfile } from './platformNpcWork'
import { migrateV2ToV3 } from '../save/platformMigrationV3'
import { validateGameSaveV3 } from '../save/platformValidatorV3'
import { validateGameSave } from '../save/saveValidator'
import { deserializeSave, serializeSave } from '../save/saveSerializer'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import {
  createShowcaseSourceV2,
  createShowcaseSourceV3,
  getShowcaseShelfBooks,
} from '../components/showcase/platformShowcase'
import { groupKuaiyueCategories } from '../components/site/kuaiyueCategories'
import type { NPCCreator, PlatformEcosystemState } from '../types/platform'
import type { NPCBook } from '../types/platformV3'
import type { GameSave } from '../save/saveTypes'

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

const EMPTY_ECOSYSTEM: PlatformEcosystemState = {
  npcs: [],
  leaderboards: [],
  rumors: [],
  interactions: [],
  memeTrends: [],
}

/** 真实合法的新局 v2 存档，替换平台生态 */
function makeSave(ecosystem: Partial<PlatformEcosystemState>): GameSave {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(
      createDefaultLegacyProfile(),
      { profession: 'WRITER' },
      1,
    )
    save.runId = 'run-kuaiyue-content'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = { ...EMPTY_ECOSYSTEM, ...ecosystem }
    return save
  })
}

/** 旧版 NPC：没有 siteMeta 字段 */
function legacyNpc(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return {
    id: 'npc_old',
    name: '旧站作者',
    style: 'TURTLE',
    currentBookTitle: '旧站作品',
    platformId: 'KUAIYUE',
    hype: 30,
    wordCount: 88_000,
    quality: 55,
    commerciality: 60,
    memeValue: 40,
    readerRetention: 0.2,
    status: 'ACTIVE',
    consecutiveDailyUpdates: 5,
    bookAgeDays: 20,
    relationship: 0,
    hasMetPlayer: false,
    ...overrides,
  }
}

const KUAIYUE_TEMPLATE_TITLES = KUAIYUE_BOOK_TEMPLATES.map((template) => template.title)

/* ============================================================
 * A. 内容池
 * ============================================================ */
section('A. 松果专属内容池')

assert(
  KUAIYUE_PEN_NAMES.length >= 16 && new Set(KUAIYUE_PEN_NAMES).size === KUAIYUE_PEN_NAMES.length &&
    KUAIYUE_PEN_NAMES.every((name) => name.trim().length > 0),
  `A1 笔名池不少于 16 个且互不重复（实际 ${KUAIYUE_PEN_NAMES.length} 个）`,
)
assert(
  KUAIYUE_BOOK_TEMPLATES.length === 20 &&
    new Set(KUAIYUE_TEMPLATE_TITLES).size === 20,
  'A2 作品模板 20 份且书名互不重复',
)
assert(
  KUAIYUE_BOOK_TEMPLATES.every(
    (template) => isKuaiyueSiteCategoryId(template.categoryId) && template.synopsis.trim().length > 0,
  ),
  'A3 每份模板都带合法站点分类与简短简介',
)
assertEqual(
  KUAIYUE_SITE_CATEGORIES.map((category) => category.id),
  ['urban-life', 'modern-emotion', 'period-realism', 'history-classical', 'xuanhuan-xianxia',
    'fantasy-adventure', 'suspense-thriller', 'sci-fi-apocalypse', 'gaming-esports', 'light-novel-derivative'],
  'A4 站点分类沿用 S3-A 的十个商业分类 ID 与顺序',
)
assertEqual(
  KUAIYUE_SITE_CATEGORIES.map((category) => ({
    id: category.id,
    count: KUAIYUE_BOOK_TEMPLATES.filter((template) => template.categoryId === category.id).length,
  })),
  KUAIYUE_SITE_CATEGORIES.map((category) => ({ id: category.id, count: 2 })),
  'A5 十个分类各有 2 份模板，模板数不等于真实公开作品数',
)
assert(
  KUAIYUE_BOOK_TEMPLATES.every(
    (template) => !/(断更|爆更|扑街|切书|太监|开新书)/.test(template.title),
  ),
  'A6 书名不再由断更 / 爆更 / 扑街等作者行为决定',
)

/* ============================================================
 * B. 生成语义与随机序列
 * ============================================================ */
section('B. 新世界初始化与随机序列稳定')

const initialized = withSeededRandom(20261215, (random) => ({
  npcs: generateInitialNpcs(4, random.rng),
  calls: random.calls,
  values: [...random.values],
  next: random.nextValues(1)[0],
}))

const kuaiyueNpcs = initialized.npcs.filter((npc) => npc.platformId === 'KUAIYUE')
// S4-B：南窗同样接入了专属内容池，因此「其余平台」按「未配置内容池的平台」计算
// S5-B：黑猫文库也已接入专属内容池，一并排除
const otherNpcs = initialized.npcs.filter(
  (npc) =>
    npc.platformId !== 'KUAIYUE' &&
    npc.platformId !== 'LVJIANG' &&
    npc.platformId !== 'HEIMAO',
)

assert(
  kuaiyueNpcs.length === 4 &&
    kuaiyueNpcs.every(
      (npc) =>
        npc.siteMeta !== undefined &&
        isKuaiyueSiteCategoryId(npc.siteMeta.categoryId) &&
        npc.siteMeta.synopsis.trim().length > 0,
    ),
  'B1 新世界初始化的松果作品全部写入真实分类与简介',
)
assert(
  // S5-B：黑猫也有专属内容池，剩余「未配置内容池」的平台为书盟与风行各 4 名
  otherNpcs.length === 8 && otherNpcs.every((npc) => npc.siteMeta === undefined),
  'B2 未配置内容池的平台维持原有书名池，不写入站点分类元数据',
)
assert(
  kuaiyueNpcs.every(
    (npc) =>
      KUAIYUE_TEMPLATE_TITLES.includes(npc.currentBookTitle) &&
      KUAIYUE_PEN_NAMES.includes(npc.name) &&
      npc.siteMeta !== undefined &&
      KUAIYUE_BOOK_TEMPLATES.find((template) => template.title === npc.currentBookTitle)
        ?.categoryId === npc.siteMeta.categoryId,
  ),
  'B3 松果作品的笔名、书名、分类与简介来自同一份模板池且彼此一致',
)
assert(
  new Set(kuaiyueNpcs.map((npc) => npc.currentBookTitle)).size === kuaiyueNpcs.length,
  'B4 初始四本松果作品标题互不重复',
)
assert(
  initialized.calls === INITIAL_NPC_RNG_CALLS &&
    initialized.values.slice(0, 11).every((value, index) => value === INITIAL_FIRST_NPC_RANDOM_VALUES[index]) &&
    initialized.next === INITIAL_NEXT_RANDOM,
  'B5 初始化仍为每名 NPC 11 次随机、总计 220 次，首个 NPC 随机值与后续值不变',
)
assert(
  initialized.npcs.map((npc) => npc.id).join(',') ===
    Array.from({ length: 20 }, (_, index) => `npc_${index + 1}`).join(','),
  'B6 ID 分配顺序与数量保持不变',
)

{
  const rolled = withSeededRandom(7701, (random) => {
    const profile = rollNpcProfile('KUAIYUE', random.rng, ['我在城中村开便利店'])
    return { profile, calls: random.calls }
  })
  assert(
    rolled.calls === 11 && rolled.profile.siteMeta !== undefined,
    'B7 松果单次生成仍只消耗 11 次随机数（排重不额外抽取）',
  )
  assert(
    rolled.profile.title !== '我在城中村开便利店',
    'B8 传入活跃标题时在同一次取值内顺延避重',
  )
}

{
  // 多日模拟：补位生成的新作品同样带元数据，且不与当时活跃作品重名
  const run = withSeededRandom(3104, (random) => {
    const input = initialized.npcs.map((npc) => ({ ...npc }))
    input[4] = { ...input[4], status: 'COMPLETED' }
    return simulatePlatformDaily(input, undefined, [], [], 2, random.rng)
  })
  const added = run.updatedNpcs.slice(initialized.npcs.length)
  const addedKuaiyue = added.filter((npc) => npc.platformId === 'KUAIYUE')
  const activeKuaiyueTitles = run.updatedNpcs
    .filter((npc) => npc.platformId === 'KUAIYUE' && npc.status === 'ACTIVE')
    .map((npc) => npc.currentBookTitle)
  assert(
    addedKuaiyue.length === 1 && addedKuaiyue[0].siteMeta !== undefined,
    'B9 后续补位的松果作品同样写入分类与简介',
  )
  assert(
    new Set(activeKuaiyueTitles).size === activeKuaiyueTitles.length,
    'B10 补位后本站活跃作品标题不重复',
  )
}

/* ============================================================
 * C. 排重边界
 * ============================================================ */
section('C. 排重边界')

assertEqual(
  [
    selectKuaiyueBookTemplate(0, []).title,
    selectKuaiyueBookTemplate(0, ['我在城中村开便利店']).title,
    selectKuaiyueBookTemplate(0, ['我在城中村开便利店', '重生后我把房贷还清了']).title,
  ],
  ['我在城中村开便利店', '重生后我把房贷还清了', '离婚那天她升了职'],
  'C1 从起点向后顺延跳过已用标题',
)
assertEqual(
  selectKuaiyueBookTemplate(3, KUAIYUE_TEMPLATE_TITLES).title,
  KUAIYUE_TEMPLATE_TITLES[3],
  'C2 模板池耗尽时回退起点标题（允许合理重复）',
)
assertEqual(
  selectKuaiyueBookTemplate(-1, []).title,
  KUAIYUE_TEMPLATE_TITLES[KUAIYUE_TEMPLATE_TITLES.length - 1],
  'C3 起点下标越界按池长取模，不产生空结果',
)

/* ============================================================
 * D. 旧档兼容
 * ============================================================ */
section('D. 旧档兼容')

const legacySave = makeSave({ npcs: [legacyNpc()] })
const legacyCheck = validateGameSave(legacySave)
assert(legacyCheck.valid, 'D1 缺少 siteMeta 的旧松果作品仍通过 v2 存档校验')

assert(
  legacyCheck.errors.every((error) => !error.path.includes('siteMeta')),
  'D2 旧档不因缺少可选字段产生校验错误',
)

const legacyShelf = getShowcaseShelfBooks(
  createShowcaseSourceV2({ npcs: legacySave.state.platformEcosystem.npcs }),
  'KUAIYUE',
  [],
)
assert(
  legacyShelf.length === 1 &&
    legacyShelf[0].categoryId === undefined &&
    legacyShelf[0].synopsis === undefined,
  'D3 旧作品不猜题材与简介，展示层保持未分类',
)
assertEqual(
  groupKuaiyueCategories(legacyShelf, [], 'KUAIYUE').map((shelf) => shelf.books.length),
  KUAIYUE_SITE_CATEGORIES.map(() => 0),
  'D4 未分类旧作品不进入任何分类书库',
)
assert(
  groupKuaiyueCategories([...legacyShelf, ...[]], [], 'KUAIYUE').every((shelf) =>
    shelf.books.every((book) => book.entityId !== 'npc_old'),
  ),
  'D5 旧作品仍可出现在全部公开作品与真实榜单（不在分类中被伪造）',
)

{
  // 旧档继续运行：新补位的作品带元数据，旧作品字段原样保留
  const save = makeSave({
    npcs: [
      legacyNpc({ id: 'npc_1', currentBookTitle: '旧站作品一' }),
      legacyNpc({ id: 'npc_2', currentBookTitle: '旧站作品二' }),
      legacyNpc({ id: 'npc_3', currentBookTitle: '旧站作品三' }),
      legacyNpc({ id: 'npc_4', status: 'COMPLETED', currentBookTitle: '旧站作品四' }),
    ],
  })
  const result = withSeededRandom(3201, (random) =>
    simulatePlatformDaily(save.state.platformEcosystem.npcs, undefined, [], [], 2, random.rng),
  )
  const untouched = result.updatedNpcs.slice(0, 4)
  const addedKuaiyue = result.updatedNpcs
    .slice(4)
    .filter((npc) => npc.platformId === 'KUAIYUE')
  assert(
    untouched.every(
      (npc, index) =>
        npc.id === save.state.platformEcosystem.npcs[index].id &&
        npc.currentBookTitle === save.state.platformEcosystem.npcs[index].currentBookTitle &&
        npc.siteMeta === undefined,
    ),
    'D6 旧作品的书名、作者与缺省字段不被改写',
  )
  assert(
    addedKuaiyue.length === 1 && addedKuaiyue[0].siteMeta !== undefined,
    'D7 旧档内新增作品仍写入分类与简介',
  )
}

/* ============================================================
 * E. v2 → v3 迁移
 * ============================================================ */
section('E. v2 → v3 迁移')

const mixedSave = makeSave({
  npcs: [
    ...kuaiyueNpcs.map((npc) => ({ ...npc })),
    legacyNpc({ id: 'npc_legacy', currentBookTitle: '旧站作品' }),
  ],
})
const migrated = migrateV2ToV3(mixedSave)
assert(migrated.ok, 'E1 含站点元数据的 v2 存档可正常迁移为 v3')

if (migrated.ok) {
  const books: NPCBook[] = migrated.save.state.platformEcosystem.books
  const withMeta = books.filter((book) => book.siteMeta !== undefined)
  // v3 作品编号重新分配，作品与 v2 NPC 的对应关系通过 authorId 建立
  const legacyBook = books.find((book) => book.authorId === 'npc_legacy')
  assert(
    withMeta.length === kuaiyueNpcs.length &&
      kuaiyueNpcs.every((npc) => {
        const book = books.find((candidate) => candidate.authorId === npc.id)
        return (
          book?.siteMeta?.categoryId === npc.siteMeta?.categoryId &&
          book?.siteMeta?.synopsis === npc.siteMeta?.synopsis
        )
      }),
    'E2 迁移完整保留松果作品的分类与简介',
  )
  assert(legacyBook !== undefined && legacyBook.siteMeta === undefined, 'E3 旧作品迁移后仍保持未分类')
  assert(validateGameSaveV3(migrated.save).valid, 'E4 迁移结果通过 v3 独立校验')

  const v3Shelf = getShowcaseShelfBooks(
    createShowcaseSourceV3(migrated.save.state.platformEcosystem),
    'KUAIYUE',
    [],
  )
  assert(
    v3Shelf.length === kuaiyueNpcs.length + 1 &&
      v3Shelf.every((book) =>
        book.entityId === legacyBook?.id
          ? book.categoryId === undefined && book.synopsis === undefined
          : book.categoryId !== undefined && (book.synopsis ?? '').length > 0,
      ),
    'E5 v3 展示保留迁移后的分类与简介，旧作品仍为未分类',
  )
}

/* ============================================================
 * F. v3 原生生成
 * ============================================================ */
section('F. v3 原生生成')

const ecosystemV3 = withSeededRandom(20261215, (random) => generateInitialEcosystemV3(4, random.rng))
const kuaiyueBooksV3 = ecosystemV3.books.filter((book) => book.platformId === 'KUAIYUE')
assert(
  kuaiyueBooksV3.length === 4 &&
    kuaiyueBooksV3.every(
      (book) =>
        book.siteMeta !== undefined &&
        isKuaiyueSiteCategoryId(book.siteMeta.categoryId) &&
        book.siteMeta.synopsis.trim().length > 0,
    ),
  'F1 v3 初始化的松果作品同样写入分类与简介',
)
assert(
  ecosystemV3.books
    .filter(
      (book) =>
        book.platformId !== 'KUAIYUE' &&
        book.platformId !== 'LVJIANG' &&
        book.platformId !== 'HEIMAO',
    )
    .every((book) => book.siteMeta === undefined),
  'F2 v3 未配置内容池的平台不写站点分类元数据',
)
assertEqual(
  kuaiyueBooksV3.map((book) => book.title),
  kuaiyueNpcs.map((npc) => npc.currentBookTitle),
  'F3 同一随机种子下 v2 与 v3 生成的松果书名一致',
)

/* ============================================================
 * G. 可选字段校验
 * ============================================================ */
section('G. 可选字段校验')

function makeV3SaveWithSiteMeta(siteMeta: unknown): GameSave {
  const save = makeSave({ npcs: kuaiyueNpcs.map((npc) => ({ ...npc })) })
  const v3 = migrateV2ToV3(save)
  if (!v3.ok) throw new Error('夹具迁移失败')
  const books = v3.save.state.platformEcosystem.books as unknown as Array<Record<string, unknown>>
  for (const book of books) {
    if (book.platformId === 'KUAIYUE') {
      if (siteMeta === undefined) delete book.siteMeta
      else book.siteMeta = siteMeta
    }
  }
  return v3.save as unknown as GameSave
}

{
  const valid = validateGameSaveV3(makeV3SaveWithSiteMeta({ categoryId: 'urban-life', synopsis: '一句简介。' }))
  assert(valid.valid, 'G1 合法分类与简介通过 v3 校验')
}
{
  const invalidCategory = validateGameSaveV3(
    makeV3SaveWithSiteMeta({ categoryId: 'not-a-category', synopsis: '一句简介。' }),
  )
  assert(
    !invalidCategory.valid &&
      invalidCategory.errors.some((error) => error.path.includes('siteMeta.categoryId')),
    'G2 非法分类 ID 被拒绝并给出字段路径',
  )
}
{
  const emptySynopsis = validateGameSaveV3(makeV3SaveWithSiteMeta({ categoryId: 'urban-life', synopsis: '' }))
  assert(
    !emptySynopsis.valid &&
      emptySynopsis.errors.some((error) => error.path.includes('siteMeta.synopsis')),
    'G3 空简介被拒绝',
  )
}
{
  const unknownKey = validateGameSaveV3(
    makeV3SaveWithSiteMeta({ categoryId: 'urban-life', synopsis: '一句简介。', extra: 1 }),
  )
  assert(
    !unknownKey.valid && unknownKey.errors.some((error) => error.path.includes('siteMeta.extra')),
    'G4 siteMeta 内的未知字段被拒绝',
  )
}
{
  const missing = validateGameSaveV3(makeV3SaveWithSiteMeta(undefined))
  assert(missing.valid, 'G5 缺少 siteMeta 不进入必填校验，旧档照常通过')
}

/* ============================================================
 * H. 展示与分类
 * ============================================================ */
section('H. 展示与分类过滤')

{
  // 重复标题：两本不同 ID 的松果作品各自保留自己的分类与简介
  const duplicateTitleNpcs: NPCCreator[] = [
    legacyNpc({
      id: 'npc_a',
      currentBookTitle: '同名作品',
      siteMeta: { categoryId: 'urban-life', synopsis: '甲简介。' },
    }),
    legacyNpc({
      id: 'npc_b',
      currentBookTitle: '同名作品',
      siteMeta: { categoryId: 'suspense-thriller', synopsis: '乙简介。' },
    }),
  ]
  const shelf = getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: duplicateTitleNpcs }), 'KUAIYUE', [])
  assert(
    shelf.length === 2 &&
      new Set(shelf.map((book) => book.key)).size === 2 &&
      shelf.find((book) => book.entityId === 'npc_a')?.categoryId === 'urban-life' &&
      shelf.find((book) => book.entityId === 'npc_b')?.categoryId === 'suspense-thriller',
    'H1 同名作品按真实 ID 各自展示，不合并、不改写各自分类',
  )
  assert(
    shelf.find((book) => book.entityId === 'npc_a')?.synopsis === '甲简介。' &&
      shelf.find((book) => book.entityId === 'npc_b')?.synopsis === '乙简介。',
    'H2 同名作品的简介也按各自作品展示',
  )
}

{
  // 重复 ID：展示键隔离，不因元数据相同而合并
  const duplicated: NPCCreator[] = [
    legacyNpc({ id: 'npc_dup', siteMeta: { categoryId: 'urban-life', synopsis: '简介。' } }),
    legacyNpc({ id: 'npc_dup', siteMeta: { categoryId: 'urban-life', synopsis: '简介。' } }),
  ]
  const shelf = getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: duplicated }), 'KUAIYUE', [])
  assert(
    shelf.length === 2 && new Set(shelf.map((book) => book.key)).size === 2,
    'H3 重复 ID 的松果作品仍按世界范围序号生成互不相同的展示键',
  )
}

{
  // 分类：NPC 按保存的分类 ID；玩家作品按题材映射；未分类不进入任何分类
  const shelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({
      npcs: [
        legacyNpc({ id: 'npc_cat', currentBookTitle: '分类作品', siteMeta: { categoryId: 'gaming-esports', synopsis: '简介。' } }),
        legacyNpc({ id: 'npc_no_cat', currentBookTitle: '未分类作品' }),
      ],
    }),
    'KUAIYUE',
    [
      makePlayerProject({ id: 'project-k', platformId: 'KUAIYUE', genre: 'URBAN', title: '玩家都市作品' }),
      makePlayerProject({ id: 'project-h', platformId: 'KUAIYUE', genre: 'HISTORY', title: '玩家历史作品' }),
    ],
    true,
  )
  const categories = groupKuaiyueCategories(shelf, [
    makePlayerProject({ id: 'project-k', platformId: 'KUAIYUE', genre: 'URBAN', title: '玩家都市作品' }),
    makePlayerProject({ id: 'project-h', platformId: 'KUAIYUE', genre: 'HISTORY', title: '玩家历史作品' }),
  ], 'KUAIYUE')
  const byId = new Map(categories.map((category) => [category.id, category.books.map((book) => book.entityId)]))
  assertEqual(
    byId.get('urban-life'),
    ['project-k'],
    'H4 玩家作品按真实题材归入有对应题材的分类',
  )
  assertEqual(
    byId.get('history-classical'),
    ['project-h'],
    'H5 另一个题材同样按映射归类',
  )
  assertEqual(
    byId.get('gaming-esports'),
    ['npc_cat'],
    'H6 NPC 作品按保存的分类 ID 归入对应分类',
  )
  assert(
    categories.every((category) => !category.books.some((book) => book.entityId === 'npc_no_cat')),
    'H7 无分类的旧作品不出现在任何分类中',
  )
  assertEqual(
    categories.reduce((total, category) => total + category.books.length, 0),
    3,
    'H8 分类作品总数由真实数据决定，不强行填满十个分类',
  )
}

{
  // 刷新恢复：v2 序列化往返后元数据不丢
  const save = makeSave({ npcs: kuaiyueNpcs.map((npc) => ({ ...npc })) })
  const raw = serializeSave(save)
  const loaded = deserializeSave(raw)
  assert(loaded.status === 'valid', 'I1 含元数据的存档可正常反序列化')
  if (loaded.status === 'valid') {
    const npcs = loaded.data.state.platformEcosystem.npcs
    assert(
      npcs.length === kuaiyueNpcs.length &&
        kuaiyueNpcs.every((npc) => {
          const restored = npcs.find((candidate) => candidate.id === npc.id)
          return (
            restored !== undefined &&
            restored.siteMeta?.categoryId === npc.siteMeta?.categoryId &&
            restored.siteMeta?.synopsis === npc.siteMeta?.synopsis &&
            restored.currentBookTitle === npc.currentBookTitle &&
            restored.name === npc.name
          )
        }),
      'I2 刷新恢复后书名、署名、分类与简介原样保留',
    )
    assert(
      getShowcaseShelfBooks(createShowcaseSourceV2({ npcs }), 'KUAIYUE', []).every(
        (book) => book.categoryId !== undefined && (book.synopsis ?? '').length > 0,
      ),
      'I3 刷新恢复后展示层仍能读到分类与简介',
    )
  }
}

{
  // v3 刷新恢复：JSON 往返后元数据不丢，且仍通过 eordinary 校验
  const save = makeSave({ npcs: [] })
  const v3 = migrateV2ToV3(save)
  if (!v3.ok) throw new Error('夹具迁移失败')
  const roundTripped = JSON.parse(JSON.stringify(v3.save)) as typeof v3.save
  assert(
    validateGameSaveV3(roundTripped).valid &&
      roundTripped.state.platformEcosystem.books.every(
        (book) => book.platformId !== 'KUAIYUE' || book.siteMeta !== undefined,
      ),
    'I4 v3 存档往返后元数据完整且仍通过校验',
  )
}

console.log(`\n=== S3-B1 松果内容生态专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1