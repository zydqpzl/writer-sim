/**
 * S4-B：南窗文学城内容生态（专属内容池 + 平台化公开元数据）专项自测
 *
 * 运行：npx tsx src/engine/lvjiangContentSelfTest.ts
 *
 * 覆盖：内容池规模与分类覆盖、生成与随机序列稳定、标题排重边界、
 * 旧档兼容、跨平台非法分类 ID 拒绝、v2→v3 迁移、v3 原生生成、
 * 展示与分类过滤、南窗商业分发口径（不适用免费广告规则）。
 *
 * 本测试不写入任何文件，也没有快照更新模式。
 */

import {
  LVJIANG_BOOK_TEMPLATES,
  LVJIANG_PEN_NAMES,
  selectLvjiangBookTemplate,
} from '../data/lvjiangContent'
import {
  LVJIANG_SITE_CATEGORIES,
  getSiteCategories,
  getSiteCategoryName,
  isSiteCategoryIdForPlatform,
  isValidNpcSiteMeta,
  copyNpcSiteMeta,
} from '../data/siteCategories'
import { FREE_AD_DISTRIBUTION_PLATFORMS, supportsFreeAdDistribution } from '../data/commercialRules'
import { getPublicationRule } from '../data/publicationRules'
import { generateInitialNpcs, simulatePlatformDaily } from './platformEngine'
import { generateInitialEcosystemV3 } from './platformEngineV3'
import { rollNpcProfile } from './platformNpcWork'
import {
  commercialDistributionTerm,
  evaluateCommercialDistribution,
  hasCommercialDistribution,
} from './commercialEligibility'
import {
  INITIAL_NPC_RNG_CALLS,
  INITIAL_NEXT_RANDOM,
  INITIAL_FIRST_NPC_RANDOM_VALUES,
} from './platformBehaviorBaseline'
import { makePlayerProject, withSeededRandom } from './platformBehaviorTestKit'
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
import { groupSiteCategories } from '../components/site/siteCategoryView'
import type { NPCCreator, PlatformEcosystemState } from '../types/platform'
import type { NPCBook } from '../types/platformV3'
import type { WriterProject } from '../types/career'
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

function makeSave(ecosystem: Partial<PlatformEcosystemState>): GameSave {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 1)
    save.runId = 'run-lvjiang-content'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = { ...EMPTY_ECOSYSTEM, ...ecosystem }
    return save
  })
}

/** 旧版南窗 NPC：没有 siteMeta 字段 */
function legacyNpc(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return {
    id: 'npc_old_lv',
    name: '旧站作者',
    style: 'TURTLE',
    currentBookTitle: '旧站作品',
    platformId: 'LVJIANG',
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

function lvjiangProject(overrides: Partial<WriterProject> = {}): WriterProject {
  return {
    ...makePlayerProject(),
    platformId: 'LVJIANG',
    penName: '南窗试笔',
    genre: 'SUSPENSE',
    publication: { synopsis: '测试简介', draftWords: 0, draftQuality: 0, firstPublishedDay: 1 },
    ...overrides,
  }
}

/* ============================================================
 * A. 内容池
 * ============================================================ */
section('A. 内容池')

assert(LVJIANG_PEN_NAMES.length >= 16, 'A1 南窗笔名池不少于 16 个')
assert(new Set(LVJIANG_PEN_NAMES).size === LVJIANG_PEN_NAMES.length, 'A2 笔名池无重复')
assert(LVJIANG_BOOK_TEMPLATES.length >= 20, 'A3 南窗作品模板不少于 20 份')
assert(
  new Set(LVJIANG_BOOK_TEMPLATES.map((template) => template.title)).size ===
    LVJIANG_BOOK_TEMPLATES.length,
  'A4 模板书名无重复',
)
assert(
  LVJIANG_BOOK_TEMPLATES.every(
    (template) =>
      isSiteCategoryIdForPlatform('LVJIANG', template.categoryId) &&
      template.synopsis.trim().length > 0,
  ),
  'A5 每份模板都有南窗合法分类 ID 与非空简介',
)
const templateCountByCategory = LVJIANG_SITE_CATEGORIES.map((category) => ({
  id: category.id,
  count: LVJIANG_BOOK_TEMPLATES.filter((template) => template.categoryId === category.id).length,
}))
assert(
  templateCountByCategory.every((entry) => entry.count > 0),
  'A6 五个题材分类均有模板覆盖',
)
const urbanCount = templateCountByCategory.find((entry) => entry.id === 'lv-urban')?.count ?? 0
const realismCount = templateCountByCategory.find((entry) => entry.id === 'lv-realism')?.count ?? 0
assert(
  urbanCount >= 4 && realismCount >= 4 &&
    urbanCount >= templateCountByCategory.filter((entry) => entry.id !== 'lv-urban' && entry.id !== 'lv-realism')
      .reduce((max, entry) => Math.max(max, entry.count), 0),
  'A7 都市现代与现实人生比重不低于其他题材',
)
assert(
  LVJIANG_BOOK_TEMPLATES.every((template) => template.synopsis.length <= 40),
  'A8 简介保持短句长度，不写成宣传语',
)
assert(
  getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs: [] }),
    'LVJIANG',
    [],
    true,
  ).length === 0,
  'A9 模板池本身不计入公开书库',
)

/* ============================================================
 * B. 生成稳定性
 * ============================================================ */
section('B. 生成稳定性')

const initialized = withSeededRandom(20261215, (random) => ({
  npcs: generateInitialNpcs(4, random.rng),
  calls: random.calls,
  firstValues: [...random.values].slice(0, 11),
  next: random.nextValues(1)[0],
}))
assert(
  initialized.calls === INITIAL_NPC_RNG_CALLS &&
    initialized.firstValues.every((value, index) => value === INITIAL_FIRST_NPC_RANDOM_VALUES[index]) &&
    initialized.next === INITIAL_NEXT_RANDOM,
  'B1 初始化仍为每名 NPC 11 次随机、总计 220 次，随机序列不变',
)
assertEqual(
  initialized.npcs.map((npc) => npc.id),
  Array.from({ length: 20 }, (_, index) => `npc_${index + 1}`),
  'B2 ID 分配顺序与数量保持不变',
)
const lvjiangNpcs = initialized.npcs.filter((npc) => npc.platformId === 'LVJIANG')
assert(
  lvjiangNpcs.length === 4 &&
    lvjiangNpcs.every(
      (npc) =>
        npc.siteMeta !== undefined &&
        isValidNpcSiteMeta(npc.siteMeta, 'LVJIANG') &&
        LVJIANG_PEN_NAMES.includes(npc.name) &&
        LVJIANG_BOOK_TEMPLATES.some((template) => template.title === npc.currentBookTitle),
  ),
  'B3 南窗初始作品使用专属笔名与模板，并写入分类与简介',
)
assert(
  initialized.npcs
    .filter(
      (npc) =>
        npc.platformId !== 'LVJIANG' &&
        npc.platformId !== 'KUAIYUE' &&
        npc.platformId !== 'HEIMAO',
    )
    .every((npc) => npc.siteMeta === undefined),
  'B4 未配置内容池的平台仍不写站点元数据',
)
assert(
  initialized.npcs
    .filter((npc) => npc.platformId === 'KUAIYUE')
    .every((npc) => npc.siteMeta === undefined || isSiteCategoryIdForPlatform('KUAIYUE', npc.siteMeta.categoryId)),
  'B5 松果作品不会被写入南窗分类',
)

{
  const rolled = withSeededRandom(7701, (random) => {
    const profile = rollNpcProfile('LVJIANG', random.rng, ['第七个目击者'])
    return { profile, calls: random.calls }
  })
  assert(
    rolled.calls === 11 && rolled.profile.siteMeta !== undefined,
    'B6 南窗单次生成仍只消耗 11 次随机数（排重不额外抽取）',
  )
  assert(
    rolled.profile.title !== '第七个目击者',
    'B7 传入活跃标题时在同一次取值内顺延避重',
  )
}
{
  const allTitles = LVJIANG_BOOK_TEMPLATES.map((template) => template.title)
  const rolled = withSeededRandom(7702, (random) => {
    const profile = rollNpcProfile('LVJIANG', random.rng, allTitles)
    return { profile, calls: random.calls }
  })
  assert(
    rolled.calls === 11 && LVJIANG_BOOK_TEMPLATES.some((template) => template.title === rolled.profile.title),
    'B8 模板池耗尽时允许合理重复且不增加随机调用',
  )
  assert(
    selectLvjiangBookTemplate(3, allTitles).title === LVJIANG_BOOK_TEMPLATES[3].title,
    'B9 池耗尽时回退到起始下标对应的模板',
  )
}
{
  const save = makeSave({ npcs: [legacyNpc({ id: 'npc_1' }), legacyNpc({ id: 'npc_2' }), legacyNpc({ id: 'npc_3' }), legacyNpc({ id: 'npc_4', status: 'COMPLETED' })] })
  const result = withSeededRandom(3201, (random) =>
    simulatePlatformDaily(save.state.platformEcosystem.npcs, undefined, [], [], 2, random.rng),
  )
  const untouched = result.updatedNpcs.slice(0, 4)
  const added = result.updatedNpcs.slice(4).filter((npc) => npc.platformId === 'LVJIANG')
  assert(
    untouched.every(
      (npc, index) =>
        npc.id === save.state.platformEcosystem.npcs[index].id &&
        npc.currentBookTitle === save.state.platformEcosystem.npcs[index].currentBookTitle &&
        npc.siteMeta === undefined,
    ),
    'B10 旧作品的书名、作者与缺省字段不被改写',
  )
  assert(
    added.length === 1 && added[0].siteMeta !== undefined,
    'B11 旧档内新增的南窗作品仍写入分类与简介',
  )
}

/* ============================================================
 * C. 跨平台分类校验
 * ============================================================ */
section('C. 跨平台分类校验')

assert(getSiteCategories('LVJIANG').length === 5, 'C1 南窗只有五个题材入口')
assert(getSiteCategoryName('LVJIANG', 'lv-mystery') === '悬疑推理', 'C2 南窗分类名可按平台查询')
assert(getSiteCategoryName('LVJIANG', 'urban-life') === undefined, 'C3 松果分类 ID 不属于南窗')
assert(getSiteCategoryName('KUAIYUE', 'lv-mystery') === undefined, 'C4 南窗分类 ID 不属于松果')
assert(
  isValidNpcSiteMeta({ categoryId: 'lv-urban', synopsis: '一句简介。' }, 'LVJIANG') &&
    !isValidNpcSiteMeta({ categoryId: 'lv-urban', synopsis: '一句简介。' }, 'KUAIYUE'),
  'C5 同一元数据只在所属平台合法',
)
assert(copyNpcSiteMeta({ categoryId: 'urban-life', synopsis: '一句简介。' }, 'LVJIANG') === undefined, 'C6 迁移不保留跨平台分类 ID')

function lvjiangNpcWithMeta(meta: unknown, overrides: Partial<NPCCreator> = {}): NPCCreator {
  const npc = legacyNpc(overrides)
  return { ...npc, siteMeta: meta as NPCCreator['siteMeta'] }
}

{
  const validSave = makeSave({
    npcs: [lvjiangNpcWithMeta({ categoryId: 'lv-mystery', synopsis: '一句简介。' })],
  })
  assert(validateGameSave(validSave).valid, 'C7 v2 校验接受南窗作品的南窗分类')
}
{
  const wrongPlatform = makeSave({
    npcs: [lvjiangNpcWithMeta({ categoryId: 'urban-life', synopsis: '一句简介。' })],
  })
  assert(!validateGameSave(wrongPlatform).valid, 'C8 v2 校验拒绝南窗作品使用松果分类 ID')
}
{
  const legacySave = makeSave({ npcs: [legacyNpc()] })
  assert(validateGameSave(legacySave).valid, 'C9 旧档缺少元数据仍正常通过校验')
}
{
  const save = makeSave({
    npcs: [lvjiangNpcWithMeta({ categoryId: 'lv-urban', synopsis: '一句简介。' })],
  })
  const raw = serializeSave(save)
  const restored = deserializeSave(raw)
  assert(
    restored.status === 'valid' &&
      restored.data.state.platformEcosystem.npcs[0].siteMeta?.categoryId === 'lv-urban',
    'C10 序列化往返后南窗元数据完整保留',
  )
}

/* ============================================================
 * D. v2 → v3 迁移与 v3 原生生成
 * ============================================================ */
section('D. v2 → v3 迁移与 v3 原生生成')

{
  const save = makeSave({
    npcs: [
      lvjiangNpcWithMeta({ categoryId: 'lv-ancient', synopsis: '一句简介。' }, { id: 'npc_a' }),
      lvjiangNpcWithMeta({ categoryId: 'urban-life', synopsis: '跨平台分类。' }, { id: 'npc_b' }),
      legacyNpc({ id: 'npc_legacy' }),
    ],
  })
  const migrated = migrateV2ToV3(save)
  assert(migrated.ok, 'D1 含站点元数据的南窗 v2 存档可正常迁移')
  if (migrated.ok) {
    const books: NPCBook[] = migrated.save.state.platformEcosystem.books
    const bookA = books.find((book) => book.authorId === 'npc_a')
    const bookB = books.find((book) => book.authorId === 'npc_b')
    const legacyBook = books.find((book) => book.authorId === 'npc_legacy')
    assert(
      bookA?.siteMeta?.categoryId === 'lv-ancient' && bookA.siteMeta.synopsis === '一句简介。',
      'D2 迁移保留南窗作品的合法分类与简介',
    )
    assert(bookB !== undefined && bookB.siteMeta === undefined, 'D3 跨平台非法分类在迁移中被丢弃')
    assert(legacyBook !== undefined && legacyBook.siteMeta === undefined, 'D4 旧作品迁移后仍保持未分类')
    assert(validateGameSaveV3(migrated.save).valid, 'D5 迁移结果通过 v3 独立校验')
  }
}
{
  const ecosystem = withSeededRandom(20261215, (random) => generateInitialEcosystemV3(4, random.rng))
  const lvBooks = ecosystem.books.filter((book) => book.platformId === 'LVJIANG')
  assert(
    lvBooks.length === 4 &&
      lvBooks.every(
        (book) =>
          book.siteMeta !== undefined &&
          isValidNpcSiteMeta(book.siteMeta, 'LVJIANG'),
      ),
    'D6 v3 初始化的南窗作品同样写入分类与简介',
  )
  assert(
    ecosystem.books
      .filter(
        (book) =>
          book.platformId !== 'LVJIANG' &&
          book.platformId !== 'KUAIYUE' &&
          book.platformId !== 'HEIMAO',
      )
      .every((book) => book.siteMeta === undefined),
    'D7 v3 其余平台不写站点分类元数据',
  )
}
{
  const save = makeSave({
    npcs: [lvjiangNpcWithMeta({ categoryId: 'lv-mystery', synopsis: '一句简介。' })],
  })
  const migrated = migrateV2ToV3(save)
  if (!migrated.ok) throw new Error('夹具迁移失败')
  const books = migrated.save.state.platformEcosystem.books as unknown as Array<Record<string, unknown>>
  for (const book of books) {
    if (book.platformId === 'LVJIANG') {
      book.siteMeta = { categoryId: 'urban-life', synopsis: '跨平台分类。' }
    }
  }
  assert(!validateGameSaveV3(migrated.save).valid, 'D8 v3 校验拒绝南窗作品使用松果分类 ID')
}

/* ============================================================
 * E. 展示与分类过滤
 * ============================================================ */
section('E. 展示与分类过滤')

const ecosystemV3 = withSeededRandom(20261215, (random) => generateInitialEcosystemV3(4, random.rng))
const shelfV3 = getShowcaseShelfBooks(createShowcaseSourceV3(ecosystemV3), 'LVJIANG', [])
assert(
  shelfV3.length === 4 &&
    shelfV3.every(
      (book) =>
        book.categoryId !== undefined &&
        getSiteCategoryName('LVJIANG', book.categoryId) !== undefined &&
        (book.synopsis ?? '').length > 0,
    ),
  'E1 v3 公开书架透出南窗作品保存的分类与简介',
)
assert(
  getShowcaseShelfBooks(createShowcaseSourceV3(ecosystemV3), 'KUAIYUE', []).every(
    (book) => book.categoryId === undefined || isSiteCategoryIdForPlatform('KUAIYUE', book.categoryId),
  ),
  'E2 松果书架不会出现南窗分类',
)

{
  const grouped = groupSiteCategories(shelfV3, [], 'LVJIANG')
  assert(grouped.length === 5, 'E3 分组顺序与南窗五个题材入口一致')
  assert(
    grouped.every((shelf) =>
      shelf.books.every((book) => book.categoryId === shelf.id),
    ),
    'E4 每本有分类的作品只进入自己的题材',
  )
  const mysteryShelf = grouped.find((shelf) => shelf.id === 'lv-mystery')
  assert(
    (mysteryShelf?.books.length ?? 0) >= 1,
    'E5 悬疑推理按真实分类收书',
  )
}
{
  const pSuspense = lvjiangProject({ id: 'project-suspense', title: '证词之外' })
  const pUrban = lvjiangProject({ id: 'project-urban', title: '写字楼的第十九层', genre: 'URBAN' })
  const shelf = getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'LVJIANG', [pSuspense, pUrban], true)
  const grouped = groupSiteCategories(shelf, [pSuspense, pUrban], 'LVJIANG')
  const mystery = grouped.find((item) => item.id === 'lv-mystery')
  const urban = grouped.find((item) => item.id === 'lv-urban')
  const realism = grouped.find((item) => item.id === 'lv-realism')
  assert(
    mystery?.books.some((book) => book.title === '证词之外') === true,
    'E6 玩家悬疑作品按真实题材归入悬疑推理',
  )
  assert(
    (urban?.books.length ?? 0) === 0 && (realism?.books.length ?? 0) === 0,
    'E7 都市题材在都市现代与现实人生之间无法区分时不猜分类',
  )
}
{
  const legacySave = makeSave({ npcs: [legacyNpc()] })
  const legacyShelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs: legacySave.state.platformEcosystem.npcs }),
    'LVJIANG',
    [],
  )
  assert(
    legacyShelf.length === 1 &&
      legacyShelf[0].categoryId === undefined &&
      legacyShelf[0].synopsis === undefined,
    'E8 旧作品不猜题材与简介，展示层保持未分类',
  )
  assert(
    groupSiteCategories(legacyShelf, [], 'LVJIANG').every((shelf) => shelf.books.length === 0),
    'E9 未分类旧作品不进入任何题材书库，但仍可用于全部作品',
  )
}

/* ============================================================
 * F. 商业规则
 * ============================================================ */
section('F. 商业规则')

assert(!supportsFreeAdDistribution('LVJIANG'), 'F1 南窗不适用免费广告分发资格')
assert(
  !FREE_AD_DISTRIBUTION_PLATFORMS.includes('LVJIANG'),
  'F2 南窗不在免费广告分发平台名单中',
)
assert(commercialDistributionTerm('LVJIANG') === '商业分发', 'F3 南窗用词为商业分发')
assert(commercialDistributionTerm('KUAIYUE') === '广告分发', 'F4 松果仍使用广告分发用词')
{
  const unsigned = lvjiangProject({ signed: false, dayLaunched: undefined, stage: 'SIGNED', totalChapters: 1 })
  const status = evaluateCommercialDistribution(unsigned)
  assert(
    status.code === 'LEGACY_MECHANISM' && !status.eligible,
    'F5 南窗未签约未上架作品不取得商业分发资格',
  )
  assert(!hasCommercialDistribution(unsigned), 'F6 候选过滤与作者中心状态一致')
}
{
  const launched = lvjiangProject({ signed: true, dayLaunched: 3, stage: 'LAUNCHED', totalChapters: 5 })
  assert(evaluateCommercialDistribution(launched).eligible, 'F7 南窗已签约上架作品取得商业分发资格')
  assert(hasCommercialDistribution(launched), 'F8 已上架作品进入推荐与榜单候选')
}
{
  const kuaiyueDraft = lvjiangProject({
    platformId: 'KUAIYUE',
    signed: false,
    dayLaunched: undefined,
    stage: 'SIGNED',
    totalChapters: 1,
  })
  assert(
    evaluateCommercialDistribution(kuaiyueDraft).code === 'NOT_SIGNED',
    'F9 松果仍按免费广告口径判定，不被南窗规则影响',
  )
}
assert(
  getPublicationRule('LVJIANG')?.draftFlow === true &&
    getPublicationRule('LVJIANG')?.reviewDays === 1,
  'F10 南窗登记草稿发表与次日审核',
)

console.log(`\n=== S4-B 南窗内容生态专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)