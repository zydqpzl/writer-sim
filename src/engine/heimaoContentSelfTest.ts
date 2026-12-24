/**
 * S5-B：黑猫文库内容生态（专属内容池 + 平台化公开元数据）专项自测
 *
 * 运行：npx tsx src/engine/heimaoContentSelfTest.ts
 *
 * 覆盖：内容池规模与分类覆盖、生成与随机序列稳定、标题排重边界、
 * 旧档兼容、跨平台非法分类 ID 拒绝、v2→v3 迁移、v3 原生生成、
 * 展示与分类过滤、黑猫商业分发口径（订阅模式，不适用免费广告规则）。
 *
 * 本测试不写入任何文件，也没有快照更新模式。
 */

import {
  HEIMAO_BOOK_TEMPLATES,
  HEIMAO_PEN_NAMES,
  selectHeimaoBookTemplate,
} from '../data/heimaoContent'
import {
  HEIMAO_SITE_CATEGORIES,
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
    save.runId = 'run-heimao-content'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = { ...EMPTY_ECOSYSTEM, ...ecosystem }
    return save
  })
}

/** 旧版黑猫 NPC：没有 siteMeta 字段 */
function legacyNpc(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return {
    id: 'npc_old_hm',
    name: '旧站作者',
    style: 'TURTLE',
    currentBookTitle: '旧站作品',
    platformId: 'HEIMAO',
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

function heimaoProject(overrides: Partial<WriterProject> = {}): WriterProject {
  return {
    ...makePlayerProject(),
    platformId: 'HEIMAO',
    penName: '黑猫试笔',
    genre: 'SUSPENSE',
    publication: { synopsis: '测试简介', draftWords: 0, draftQuality: 0, firstPublishedDay: 1 },
    ...overrides,
  }
}

/* ============================================================
 * A. 内容池
 * ============================================================ */
section('A. 内容池')

assert(HEIMAO_PEN_NAMES.length >= 16, 'A1 黑猫笔名池不少于 16 个')
assert(new Set(HEIMAO_PEN_NAMES).size === HEIMAO_PEN_NAMES.length, 'A2 笔名池无重复')
assert(HEIMAO_BOOK_TEMPLATES.length >= 24, 'A3 黑猫作品模板不少于 24 份')
assert(
  new Set(HEIMAO_BOOK_TEMPLATES.map((template) => template.title)).size ===
    HEIMAO_BOOK_TEMPLATES.length,
  'A4 模板书名无重复',
)
assert(
  HEIMAO_BOOK_TEMPLATES.every(
    (template) =>
      isSiteCategoryIdForPlatform('HEIMAO', template.categoryId) &&
      template.synopsis.trim().length > 0,
  ),
  'A5 每份模板都有黑猫合法分类 ID 与非空简介',
)
assert(
  HEIMAO_BOOK_TEMPLATES.every((template) => template.synopsis.length <= 40),
  'A6 简介保持短句长度，不写成宣传语',
)
const templateCountByCategory = HEIMAO_SITE_CATEGORIES.map((category) => ({
  id: category.id,
  count: HEIMAO_BOOK_TEMPLATES.filter((template) => template.categoryId === category.id).length,
}))
assert(
  templateCountByCategory.every((entry) => entry.count > 0),
  'A7 十类已实装分类均有模板覆盖',
)
assert(
  templateCountByCategory.find((entry) => entry.id === 'hm-horror')!.count === 5 &&
    templateCountByCategory.find((entry) => entry.id === 'hm-magic')!.count === 4 &&
    templateCountByCategory.find((entry) => entry.id === 'hm-detective')!.count === 4 &&
    templateCountByCategory.find((entry) => entry.id === 'hm-gaming')!.count === 3,
  'A8 恐怖惊悚、奇幻魔法、侦探推理与游戏竞技的模板数量符合素材设计',
)
assert(
  getSiteCategories('HEIMAO').length === 10 &&
    getSiteCategories('HEIMAO').map((category) => category.id).join(',') ===
      templateCountByCategory.map((entry) => entry.id).join(','),
  'A9 分类顺序固定为十类已实装入口',
)
assert(
  templateCountByCategory.every((entry) => entry.id !== 'hm-short' && entry.id !== 'hm-essay'),
  'A10 中短篇小说与散文杂谈不注册分类 ID',
)
assert(
  !HEIMAO_BOOK_TEMPLATES.some(
    (template) => template.title === '无名镇民俗调查录' && template.categoryId === 'hm-detective',
  ),
  'A11 档案体作品不会被塞进侦探推理，保留题材分布多样性',
)
assert(
  getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'HEIMAO', [], true).length === 0,
  'A12 模板池本身不计入公开书库',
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
const heimaoNpcs = initialized.npcs.filter((npc) => npc.platformId === 'HEIMAO')
assert(
  heimaoNpcs.length === 4 &&
    heimaoNpcs.every(
      (npc) =>
        npc.siteMeta !== undefined &&
        isValidNpcSiteMeta(npc.siteMeta, 'HEIMAO') &&
        HEIMAO_PEN_NAMES.includes(npc.name) &&
        HEIMAO_BOOK_TEMPLATES.some((template) => template.title === npc.currentBookTitle),
  ),
  'B3 黑猫初始作品使用专属笔名与模板，并写入分类与简介',
)
assert(
  initialized.npcs
    .filter(
      (npc) =>
        npc.platformId !== 'HEIMAO' &&
        npc.platformId !== 'KUAIYUE' &&
        npc.platformId !== 'LVJIANG',
    )
    .every((npc) => npc.siteMeta === undefined),
  'B4 未配置内容池的平台仍不写站点元数据',
)
assert(
  initialized.npcs
    .filter((npc) => npc.platformId === 'KUAIYUE')
    .every(
      (npc) =>
        npc.siteMeta === undefined ||
        isSiteCategoryIdForPlatform('KUAIYUE', npc.siteMeta.categoryId),
    ),
  'B5 松果作品不会被写入黑猫分类',
)
assert(
  initialized.npcs
    .filter((npc) => npc.platformId === 'LVJIANG')
    .every(
      (npc) =>
        npc.siteMeta === undefined ||
        isSiteCategoryIdForPlatform('LVJIANG', npc.siteMeta.categoryId),
    ),
  'B6 南窗作品不会被写入黑猫分类',
)

{
  const rolled = withSeededRandom(7701, (random) => {
    const profile = rollNpcProfile('HEIMAO', random.rng, ['楼道里的第四条脚步声'])
    return { profile, calls: random.calls }
  })
  assert(
    rolled.calls === 11 && rolled.profile.siteMeta !== undefined,
    'B7 黑猫单次生成仍只消耗 11 次随机数（排重不额外抽取）',
  )
  assert(
    rolled.profile.title !== '楼道里的第四条脚步声',
    'B8 传入活跃标题时在同一次取值内顺延避重',
  )
}
{
  const allTitles = HEIMAO_BOOK_TEMPLATES.map((template) => template.title)
  const rolled = withSeededRandom(7702, (random) => {
    const profile = rollNpcProfile('HEIMAO', random.rng, allTitles)
    return { profile, calls: random.calls }
  })
  assert(
    rolled.calls === 11 &&
      HEIMAO_BOOK_TEMPLATES.some((template) => template.title === rolled.profile.title),
    'B9 模板池耗尽时允许合理重复且不增加随机调用',
  )
  assert(
    selectHeimaoBookTemplate(3, allTitles).title === HEIMAO_BOOK_TEMPLATES[3].title,
    'B10 池耗尽时回退到起始下标对应的模板',
  )
}
{
  const save = makeSave({
    npcs: [
      legacyNpc({ id: 'npc_1' }),
      legacyNpc({ id: 'npc_2' }),
      legacyNpc({ id: 'npc_3' }),
      legacyNpc({ id: 'npc_4', status: 'COMPLETED' }),
    ],
  })
  const result = withSeededRandom(3201, (random) =>
    simulatePlatformDaily(save.state.platformEcosystem.npcs, undefined, [], [], 2, random.rng),
  )
  const untouched = result.updatedNpcs.slice(0, 4)
  const added = result.updatedNpcs.slice(4).filter((npc) => npc.platformId === 'HEIMAO')
  assert(
    untouched.every(
      (npc, index) =>
        npc.id === save.state.platformEcosystem.npcs[index].id &&
        npc.currentBookTitle === save.state.platformEcosystem.npcs[index].currentBookTitle &&
        npc.siteMeta === undefined,
    ),
    'B11 旧作品的书名、作者与缺省字段不被改写',
  )
  assert(added.length === 1 && added[0].siteMeta !== undefined, 'B12 旧档内新增的黑猫作品仍写入分类与简介')
}

/* ============================================================
 * C. 跨平台分类校验
 * ============================================================ */
section('C. 跨平台分类校验')

assert(getSiteCategoryName('HEIMAO', 'hm-horror') === '恐怖惊悚', 'C1 黑猫分类名可按平台查询')
assert(getSiteCategoryName('HEIMAO', 'urban-life') === undefined, 'C2 松果分类 ID 不属于黑猫')
assert(getSiteCategoryName('HEIMAO', 'lv-mystery') === undefined, 'C3 南窗分类 ID 不属于黑猫')
assert(getSiteCategoryName('KUAIYUE', 'hm-horror') === undefined, 'C4 黑猫分类 ID 不属于松果')
assert(getSiteCategoryName('LVJIANG', 'hm-horror') === undefined, 'C5 黑猫分类 ID 不属于南窗')
assert(
  isValidNpcSiteMeta({ categoryId: 'hm-scifi', synopsis: '一句简介。' }, 'HEIMAO') &&
    !isValidNpcSiteMeta({ categoryId: 'hm-scifi', synopsis: '一句简介。' }, 'KUAIYUE') &&
    !isValidNpcSiteMeta({ categoryId: 'hm-scifi', synopsis: '一句简介。' }, 'LVJIANG'),
  'C6 同一元数据只在所属平台合法',
)
assert(
  copyNpcSiteMeta({ categoryId: 'urban-life', synopsis: '一句简介。' }, 'HEIMAO') === undefined &&
    copyNpcSiteMeta({ categoryId: 'hm-scifi', synopsis: '   ' }, 'HEIMAO') === undefined,
  'C7 迁移不保留跨平台分类 ID 或空简介',
)

function heimaoNpcWithMeta(meta: unknown, overrides: Partial<NPCCreator> = {}): NPCCreator {
  const npc = legacyNpc(overrides)
  return { ...npc, siteMeta: meta as NPCCreator['siteMeta'] }
}

{
  const validSave = makeSave({ npcs: [heimaoNpcWithMeta({ categoryId: 'hm-horror', synopsis: '一句简介。' })] })
  assert(validateGameSave(validSave).valid, 'C8 v2 校验接受黑猫作品的黑猫分类')
}
{
  const wrongPlatform = makeSave({
    npcs: [heimaoNpcWithMeta({ categoryId: 'lv-mystery', synopsis: '一句简介。' })],
  })
  assert(!validateGameSave(wrongPlatform).valid, 'C9 v2 校验拒绝黑猫作品使用南窗分类 ID')
}
{
  const legacySave = makeSave({ npcs: [legacyNpc()] })
  assert(validateGameSave(legacySave).valid, 'C10 旧档缺少元数据仍正常通过校验')
}
{
  const save = makeSave({ npcs: [heimaoNpcWithMeta({ categoryId: 'hm-gaming', synopsis: '一句简介。' })] })
  const restored = deserializeSave(serializeSave(save))
  assert(
    restored.status === 'valid' &&
      restored.data.state.platformEcosystem.npcs[0].siteMeta?.categoryId === 'hm-gaming',
    'C11 序列化往返后黑猫元数据完整保留',
  )
}

/* ============================================================
 * D. v2 → v3 迁移与 v3 原生生成
 * ============================================================ */
section('D. v2 → v3 迁移与 v3 原生生成')

{
  const save = makeSave({
    npcs: [
      heimaoNpcWithMeta({ categoryId: 'hm-wuxia', synopsis: '一句简介。' }, { id: 'npc_a' }),
      heimaoNpcWithMeta({ categoryId: 'urban-life', synopsis: '跨平台分类。' }, { id: 'npc_b' }),
      legacyNpc({ id: 'npc_legacy' }),
    ],
  })
  const migrated = migrateV2ToV3(save)
  assert(migrated.ok, 'D1 含站点元数据的黑猫 v2 存档可正常迁移')
  if (migrated.ok) {
    const books: NPCBook[] = migrated.save.state.platformEcosystem.books
    const bookA = books.find((book) => book.authorId === 'npc_a')
    const bookB = books.find((book) => book.authorId === 'npc_b')
    const legacyBook = books.find((book) => book.authorId === 'npc_legacy')
    assert(
      bookA?.siteMeta?.categoryId === 'hm-wuxia' && bookA.siteMeta.synopsis === '一句简介。',
      'D2 迁移保留黑猫作品的合法分类与简介',
    )
    assert(bookB !== undefined && bookB.siteMeta === undefined, 'D3 跨平台非法分类在迁移中被丢弃')
    assert(legacyBook !== undefined && legacyBook.siteMeta === undefined, 'D4 旧作品迁移后仍保持未分类')
    assert(validateGameSaveV3(migrated.save).valid, 'D5 迁移结果通过 v3 独立校验')
  }
}
{
  const ecosystem = withSeededRandom(20261215, (random) => generateInitialEcosystemV3(4, random.rng))
  const heimaoBooks = ecosystem.books.filter((book) => book.platformId === 'HEIMAO')
  assert(
    heimaoBooks.length === 4 &&
      heimaoBooks.every(
        (book) => book.siteMeta !== undefined && isValidNpcSiteMeta(book.siteMeta, 'HEIMAO'),
      ),
    'D6 v3 初始化的黑猫作品同样写入分类与简介',
  )
  assert(
    ecosystem.books
      .filter(
        (book) =>
          book.platformId !== 'HEIMAO' &&
          book.platformId !== 'KUAIYUE' &&
          book.platformId !== 'LVJIANG',
      )
      .every((book) => book.siteMeta === undefined),
    'D7 v3 其余平台不写站点分类元数据',
  )
}
{
  const save = makeSave({ npcs: [heimaoNpcWithMeta({ categoryId: 'hm-detective', synopsis: '一句简介。' })] })
  const migrated = migrateV2ToV3(save)
  if (!migrated.ok) throw new Error('夹具迁移失败')
  const books = migrated.save.state.platformEcosystem.books as unknown as Array<Record<string, unknown>>
  for (const book of books) {
    if (book.platformId === 'HEIMAO') {
      book.siteMeta = { categoryId: 'lv-ancient', synopsis: '跨平台分类。' }
    }
  }
  assert(!validateGameSaveV3(migrated.save).valid, 'D8 v3 校验拒绝黑猫作品使用南窗分类 ID')
}

/* ============================================================
 * E. 展示与分类过滤
 * ============================================================ */
section('E. 展示与分类过滤')

const ecosystemV3 = withSeededRandom(20261215, (random) => generateInitialEcosystemV3(4, random.rng))
const shelfV3 = getShowcaseShelfBooks(createShowcaseSourceV3(ecosystemV3), 'HEIMAO', [])
assert(
  shelfV3.length === 4 &&
    shelfV3.every(
      (book) =>
        book.categoryId !== undefined &&
        getSiteCategoryName('HEIMAO', book.categoryId) !== undefined &&
        (book.synopsis ?? '').length > 0,
    ),
  'E1 v3 公开书架透出黑猫作品保存的分类与简介',
)
assert(
  getShowcaseShelfBooks(createShowcaseSourceV3(ecosystemV3), 'LVJIANG', []).every(
    (book) =>
      book.categoryId === undefined || isSiteCategoryIdForPlatform('LVJIANG', book.categoryId),
  ),
  'E2 南窗书架不会出现黑猫分类',
)

{
  const grouped = groupSiteCategories(shelfV3, [], 'HEIMAO')
  assert(grouped.length === 10, 'E3 分组顺序与黑猫十类入口一致')
  assert(
    grouped.every((shelf) => shelf.books.every((book) => book.categoryId === shelf.id)),
    'E4 每本有分类的作品只进入自己的题材',
  )
}
{
  const pHistory = heimaoProject({ id: 'project-history', title: '北境旧事', genre: 'HISTORY' })
  const pGaming = heimaoProject({ id: 'project-gaming', title: '开局三张废牌', genre: 'GAME' })
  const pScifi = heimaoProject({ id: 'project-scifi', title: '废土电波', genre: 'SCI_FI' })
  const pUrban = heimaoProject({ id: 'project-urban', title: '城中旧事', genre: 'URBAN' })
  const pXuanhuan = heimaoProject({ id: 'project-xuanhuan', title: '低阶异能', genre: 'XUANHUAN' })
  const projects = [pHistory, pGaming, pScifi, pUrban, pXuanhuan]
  const shelf = getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'HEIMAO', projects, true)
  const grouped = groupSiteCategories(shelf, projects, 'HEIMAO')
  const shelfOf = (id: string) => grouped.find((item) => item.id === id)
  assert(
    shelfOf('hm-history')?.books.some((book) => book.title === '北境旧事') === true,
    'E5 玩家历史题材按真实题材归入历史军事',
  )
  assert(
    shelfOf('hm-gaming')?.books.some((book) => book.title === '开局三张废牌') === true &&
      shelfOf('hm-scifi')?.books.some((book) => book.title === '废土电波') === true,
    'E6 游戏与科幻题材各自唯一映射到对应分类',
  )
  assert(
    (shelfOf('hm-urban')?.books.length ?? 0) === 0 &&
      (shelfOf('hm-youth')?.books.length ?? 0) === 0,
    'E7 都市题材在都市社会与青春言情之间无法区分时不猜分类',
  )
  assert(
    (shelfOf('hm-xuanhuan')?.books.length ?? 0) === 0 &&
      (shelfOf('hm-magic')?.books.length ?? 0) === 0,
    'E8 玄幻题材在玄幻异能、奇幻魔法与武侠仙侠之间不擅自选择',
  )
  const unclassified = shelf.filter(
    (book) => !grouped.some((group) => group.books.some((item) => item.key === book.key)),
  )
  assert(unclassified.length === 2, 'E9 歧义题材作品保留在全部公开作品里，不塞进任意分类')
}
{
  const legacySave = makeSave({ npcs: [legacyNpc()] })
  const legacyShelf = getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs: legacySave.state.platformEcosystem.npcs }),
    'HEIMAO',
    [],
  )
  assert(
    legacyShelf.length === 1 &&
      legacyShelf[0].categoryId === undefined &&
      legacyShelf[0].synopsis === undefined,
    'E10 旧作品不猜题材与简介，展示层保持未分类',
  )
  assert(
    groupSiteCategories(legacyShelf, [], 'HEIMAO').every((shelf) => shelf.books.length === 0),
    'E11 未分类旧作品不进入任何题材书库，但仍可用于全部作品',
  )
}

/* ============================================================
 * F. 商业规则
 * ============================================================ */
section('F. 商业规则')

assert(!supportsFreeAdDistribution('HEIMAO'), 'F1 黑猫不适用免费广告分发资格')
assert(!FREE_AD_DISTRIBUTION_PLATFORMS.includes('HEIMAO'), 'F2 黑猫不在免费广告分发平台名单中')
assert(commercialDistributionTerm('HEIMAO') === '商业分发', 'F3 黑猫用词为商业分发')
{
  const unsigned = heimaoProject({ signed: false, dayLaunched: undefined, stage: 'SIGNED', totalChapters: 1 })
  const status = evaluateCommercialDistribution(unsigned)
  assert(
    status.code === 'LEGACY_MECHANISM' && !status.eligible,
    'F4 黑猫未签约未上架作品不取得商业分发资格',
  )
  assert(status.detail.includes('不采用广告分成'), 'F5 黑猫商业状态说明不套用广告分成口径')
  assert(!hasCommercialDistribution(unsigned), 'F6 候选过滤与作者中心状态一致')
}
{
  const launched = heimaoProject({ signed: true, dayLaunched: 3, stage: 'LAUNCHED', totalChapters: 5 })
  assert(evaluateCommercialDistribution(launched).eligible, 'F7 黑猫已签约上架作品取得商业分发资格')
  assert(hasCommercialDistribution(launched), 'F8 已上架作品进入推荐与榜单候选')
}
{
  const kuaiyueDraft = heimaoProject({
    platformId: 'KUAIYUE',
    signed: false,
    dayLaunched: undefined,
    stage: 'SIGNED',
    totalChapters: 1,
  })
  assert(
    evaluateCommercialDistribution(kuaiyueDraft).code === 'NOT_SIGNED',
    'F9 松果仍按免费广告口径判定，不被黑猫规则影响',
  )
}
assert(
  getPublicationRule('HEIMAO')?.draftFlow === true && getPublicationRule('HEIMAO')?.reviewDays === 1,
  'F10 黑猫登记草稿发表与次日审核（V1 临时配置）',
)

console.log(`\n=== S5-B 黑猫内容生态专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)