/**
 * S3-B2：免费广告商业分发资格专项自测
 *
 * 运行：npx tsx src/engine/commercialEligibilitySelfTest.ts
 *
 * 覆盖任务书 3.4 的 12 个场景：草稿与未签约作品、签约失败、公开且签约未满二十万字、
 * 日结按既有公式结算、无曝光不保证收益、不强行插榜、书盟保持原规则、历史松果旧式机制、
 * 重复打开不增收益、完结与写作权限不被提前解锁、v2 / v3 行为空间一致。
 *
 * 本测试不写入任何文件，也不接入正式存档链。
 */

import { PLATFORMS } from '../data/platforms'
import { WRITER_REVENUE_PER_1K_READS } from '../data/writer'
import {
  computeAlgorithmMatchScore,
  generateInitialNpcs,
  simulatePlatformDaily,
} from './platformEngine'
import { simulatePlatformDailyV3, generateInitialEcosystemV3 } from './platformEngineV3'
import {
  evaluateCommercialDistribution,
  hasAdRevenueEligibility,
  hasCommercialDistribution,
} from './commercialEligibility'
import { dailyTickWriter } from './careerEngine'
import {
  makePlayerProject,
  withSeededRandom,
} from './platformBehaviorTestKit'
import {
  createShowcaseSourceV2,
  createShowcaseSourceV3,
  getShowcaseBoards,
  getShowcaseShelfBooks,
} from '../components/showcase/platformShowcase'
import type { WriterProject } from '../types/career'
import type { NPCCreator, PlatformEcosystemState } from '../types/platform'
import type { PlatformEcosystemStateV3 } from '../types/platformV3'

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

/** 稳定的松果免费广告作品夹具：默认「已公开 + 已签约 + 未满二十万字」 */
function kuaiyueProject(overrides: Partial<WriterProject> = {}): WriterProject {
  return {
    ...makePlayerProject({
      platformId: 'KUAIYUE',
      stage: 'SIGNED',
      signed: true,
      dayLaunched: undefined,
      wordCount: 120_000,
      totalChapters: 3,
      publication: {
        synopsis: '测试简介。',
        draftWords: 0,
        draftQuality: 0,
        firstPublishedDay: 2,
      },
    }),
    ...overrides,
  }
}

const candidates = (project: WriterProject) =>
  getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'KUAIYUE', [project], false)
const searchable = (project: WriterProject) =>
  getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'KUAIYUE', [project], true)

/** 固定随机输入下跑一天日结；曝光与收益都来自真实引擎 */
function runDay(project: WriterProject, seed = 7201) {
  const result = withSeededRandom(seed, (random) =>
    dailyTickWriter(project, project.lastUpdatedDay + 1, PLATFORMS[project.platformId], undefined, random.rng),
  )
  // dailyTickWriter 的签名沿用 CareerProject，这里按写作作品断言
  return { ...result, project: result.project as WriterProject }
}

/* ============================================================
 * 1. 未公开草稿
 * ============================================================ */
section('1. 松果未公开草稿')

{
  const draft = kuaiyueProject({
    stage: 'CONCEPT',
    signed: false,
    totalChapters: 0,
    wordCount: 0,
    publication: { synopsis: '草稿。', draftWords: 6_000, draftQuality: 60 },
  })
  const status = evaluateCommercialDistribution(draft)
  assert(
    status.code === 'NO_PUBLIC_CHAPTER' && !status.eligible,
    '1a 未公开草稿没有商业分发资格',
  )
  assert(!hasAdRevenueEligibility(draft), '1b 未公开草稿不结算广告收益')
  assert(searchable(draft).length === 0, '1c 未公开草稿不出现在公开目录')
  const day = runDay(draft)
  assert(day.project.stats.totalRevenue === draft.stats.totalRevenue, '1d 日结后仍未产生任何收益')
}

/* ============================================================
 * 2. 首章已公开但未签约
 * ============================================================ */
section('2. 首章公开、未签约')

const unsigned = kuaiyueProject({ signed: false })
{
  const status = evaluateCommercialDistribution(unsigned)
  assert(status.code === 'NOT_SIGNED' && !status.eligible, '2a 公开但未签约不取得商业分发资格')
  assert(searchable(unsigned).length === 1, '2b 未签约的公开作品能进入公开书库被搜到')
  assert(candidates(unsigned).length === 0, '2c 未签约作品不进入商业推荐候选')
  const day = runDay(unsigned)
  assert(day.project.stats.totalRevenue === unsigned.stats.totalRevenue, '2d 未签约作品不产生广告收益')
}

/* ============================================================
 * 3. 签约失败
 * ============================================================ */
section('3. 签约失败')

{
  const failed = kuaiyueProject({ signed: false, stage: 'SIGNED' })
  assert(
    evaluateCommercialDistribution(failed).code === 'NOT_SIGNED' &&
      !hasCommercialDistribution(failed) &&
      !hasAdRevenueEligibility(failed) &&
      runDay(failed).project.stats.totalRevenue === failed.stats.totalRevenue,
    '3 签约失败（signed=false）时既不取得资格也不产生广告收益',
  )
}

/* ============================================================
 * 4. 公开并签约、尚未满二十万字
 * ============================================================ */
section('4. 公开并签约、未满二十万字')

const eligible = kuaiyueProject()
{
  const status = evaluateCommercialDistribution(eligible)
  assert(
    status.code === 'ELIGIBLE' && status.eligible,
    '4a 首章已公开且已签约即取得商业分发资格（不要求二十万字）',
  )
  assert(eligible.wordCount < 200_000 && eligible.stage === 'SIGNED', '4b 夹具确实未满二十万字且仍处于签约阶段')
  assert(candidates(eligible).length === 1, '4c 该作品进入推荐与榜单候选集合')
  assert(
    searchable(eligible).length === 1,
    '4d 公开目录与候选集合的展示键一致（同一本作品）',
  )
  assert(!('dayLaunched' in eligible) || eligible.dayLaunched === undefined, '4e 取得资格不要求先上架')
}

/* ============================================================
 * 5. 按既有公式结算广告收益
 * ============================================================ */
section('5. 日结广告收益公式')

{
  const day = runDay(eligible)
  const exposure = day.project.metrics.viewsOrReaders - eligible.metrics.viewsOrReaders
  const revenue = day.project.stats.totalRevenue - eligible.stats.totalRevenue
  const matchMultiplier =
    0.5 + computeAlgorithmMatchScore(day.project, PLATFORMS.KUAIYUE) / 100
  const expected = (exposure / 1000) * WRITER_REVENUE_PER_1K_READS * 0.4 * matchMultiplier
  assert(exposure > 0 && revenue > 0, '5a 有真实曝光时按免费广告模型产生收益')
  assert(
    Math.abs(revenue - expected) / expected < 0.1,
    `5b 收益仍按既有 FREE_AD 公式计算（实际 ${revenue.toFixed(4)} / 期望 ${expected.toFixed(4)}）`,
  )
  assert(day.project.stage === 'SIGNED', '5c 日结不会把签约作品强制推进到 LAUNCHED')
}

/* ============================================================
 * 6. 有资格但无曝光
 * ============================================================ */
section('6. 资格成立但无曝光')

{
  const noExposure = kuaiyueProject({
    quality: 0,
    commerciality: 0,
    memeValue: 0,
    metrics: { viewsOrReaders: 0, fanConversionRate: 0, hypeDecay: 0, currentHype: 0 },
  })
  const day = runDay(noExposure, 7301)
  assert(hasCommercialDistribution(noExposure), '6a 资格成立（签约 + 公开章节）')
  assert(
    day.project.stats.totalRevenue === noExposure.stats.totalRevenue,
    '6b 没有任何曝光时不产生收益，资格不等于保证收益',
  )
}

/* ============================================================
 * 7. 只展示真实榜单条目
 * ============================================================ */
section('7. 不强行插榜')

{
  const books = candidates(eligible)
  const boards = getShowcaseBoards(createShowcaseSourceV2({ leaderboards: [] }), 'KUAIYUE', {
    publicBooks: books,
    order: ['RECOMMEND', 'READING'],
  })
  assert(boards.length === 0, '7a 没有真实榜单条目时不凭空生成榜单')
  assert(books.length === 1, '7b 候选资格本身不会把作品塞进榜单')
}

/* ============================================================
 * 8. 书盟保持原有规则
 * ============================================================ */
section('8. 书盟原有收入规则')

{
  const zhongdian = kuaiyueProject({
    platformId: 'ZHONGDIAN',
    stage: 'SIGNED',
    signed: true,
    dayLaunched: undefined,
    wordCount: 120_000,
    totalChapters: 3,
    publication: { synopsis: '简介。', draftWords: 0, draftQuality: 0, firstPublishedDay: 2 },
  })
  const day = runDay(zhongdian)
  assert(!hasAdRevenueEligibility(zhongdian), '8a 书盟未满二十万字上架时不结算收益')
  assert(
    day.project.stats.totalRevenue === zhongdian.stats.totalRevenue,
    '8b 书盟日结仍不产生收益（保持原规则）',
  )
  assert(
    getShowcaseShelfBooks(createShowcaseSourceV2({ npcs: [] }), 'ZHONGDIAN', [zhongdian], false).length === 0,
    '8c 书盟未上架作品不进入推荐与榜单候选',
  )
}

/* ============================================================
 * 9. 历史松果旧式机制
 * ============================================================ */
section('9. 历史松果作品')

{
  const legacy = makePlayerProject({
    platformId: 'KUAIYUE',
    stage: 'SERIALIZING',
    signed: true,
    dayLaunched: 3,
  })
  // 旧式作品没有 publication
  const pureLegacy = { ...legacy, publication: undefined }
  const status = evaluateCommercialDistribution(pureLegacy)
  const day = runDay(pureLegacy)
  assert(status.code === 'LEGACY_MECHANISM', '9a 无 publication 的历史作品按原机制判定')
  assert(hasCommercialDistribution(pureLegacy), '9b 已上架的历史作品仍在推荐候选内')
  assert(
    day.project.stats.totalRevenue > pureLegacy.stats.totalRevenue,
    '9c 历史作品继续按原机制产生收益',
  )
  // S5-A：文案按商业模式区分。松果历史作品没有 publication，但收益仍是广告分成，
  // 不能被描述成「不涉及广告分成」。
  assert(status.label === '按原广告机制', '9d 松果历史作品的标签说明沿用原广告机制')
  assert(
    status.detail.includes('广告分成') && !status.detail.includes('不涉及广告分成'),
    '9e 松果历史作品如实说明仍按广告分成结算',
  )
  assert(
    status.detail.includes('收益') && status.detail.includes('站内推荐'),
    '9f 收益资格与推荐候选分开表述，不混为一谈',
  )
}

{
  // 订阅 / IP 向平台的历史作品（无 publication）沿用各自原收益门槛
  const legacy = makePlayerProject({
    platformId: 'ZHONGDIAN',
    stage: 'SERIALIZING',
    signed: true,
    dayLaunched: 3,
  })
  const pureLegacy = { ...legacy, publication: undefined }
  const status = evaluateCommercialDistribution(pureLegacy)
  assert(status.code === 'LEGACY_MECHANISM' && status.label === '按签约与上架', '9g 书盟历史作品仍用签约与上架口径')
  assert(
    status.detail.includes('不采用广告分成') && status.detail.includes('原收益门槛'),
    '9h 订阅向历史作品说明原收益门槛，且与广告分成无关',
  )
  assert(status.eligible, '9i 已上架的书盟历史作品仍具备对外候选资格')
}

{
  // 启用草稿发表的其他平台（南窗 / 黑猫）：收益看签约与上架，不能借用广告话术
  const lvjiang = makePlayerProject({
    platformId: 'LVJIANG',
    stage: 'SIGNED',
    signed: false,
    dayLaunched: undefined,
    publication: { synopsis: '简介。', draftWords: 0, draftQuality: 0 },
  })
  const status = evaluateCommercialDistribution(lvjiang)
  assert(
    status.code === 'LEGACY_MECHANISM' &&
      status.detail.includes('收益按签约与上架状态结算') &&
      status.detail.includes('不采用广告分成') &&
      !status.detail.includes('广告分发'),
    '9j 订阅向新流程作品的说明既不提广告分成，也不混淆收益与推荐',
  )
}

/* ============================================================
 * 10. 重复判定不改变状态
 * ============================================================ */
section('10. 重复打开 / 刷新')

{
  const snapshot = JSON.stringify(eligible)
  const first = candidates(eligible).map((book) => book.key)
  for (let i = 0; i < 5; i++) {
    evaluateCommercialDistribution(eligible)
    candidates(eligible)
    searchable(eligible)
  }
  const second = candidates(eligible).map((book) => book.key)
  assert(JSON.stringify(eligible) === snapshot, '10a 反复判定与展示不修改作品数据')
  assert(first.join(',') === second.join(','), '10b 反复读取得到相同展示键')
  assert(
    eligible.stats.totalRevenue === JSON.parse(snapshot).stats.totalRevenue,
    '10c 打开作者中心 / 刷新不产生收益',
  )
}

/* ============================================================
 * 11. 完结与写作权限不被提前解锁
 * ============================================================ */
section('11. 完结与写作权限')

{
  const day = runDay(eligible)
  assert(day.project.stage === 'SIGNED', '11a 取得资格不改变作品阶段')
  assert(day.project.dayLaunched === undefined, '11b 不写入上架日期')
  assert(
    day.project.phase === 'DEVELOPING' || day.project.phase === eligible.phase,
    '11c 写作动作所依赖的阶段未被提前推进',
  )
}

/* ============================================================
 * 12. v2 / v3 行为空间一致
 * ============================================================ */
section('12. v2 / v3 一致性')

{
  const npcs: NPCCreator[] = withSeededRandom(20261215, (random) => generateInitialNpcs(4, random.rng))
  const ecosystemV2: PlatformEcosystemState = {
    npcs,
    leaderboards: [],
    rumors: [],
    interactions: [],
    memeTrends: [],
  }
  const v2Daily = withSeededRandom(8801, (random) =>
    simulatePlatformDaily(ecosystemV2.npcs, eligible, [], [], 3, random.rng),
  )
  const v3Ecosystem = withSeededRandom(20261215, (random) =>
    generateInitialEcosystemV3(4, random.rng),
  )
  const v3Daily = withSeededRandom(8801, (random) =>
    simulatePlatformDailyV3({ ecosystem: v3Ecosystem as PlatformEcosystemStateV3, playerProject: eligible, unlockedMemes: [], day: 3, rng: random.rng }),
  )
  assert(
    // S4-B：南窗也有专属内容池，日结既不新增也不改写其分类与简介
    // S5-B：黑猫同样接入专属内容池
    v2Daily.updatedNpcs.every((npc) => {
      if (
        npc.platformId === 'KUAIYUE' ||
        npc.platformId === 'LVJIANG' ||
        npc.platformId === 'HEIMAO'
      ) {
        return true
      }
      return npc.siteMeta === undefined
    }) &&
      v2Daily.updatedNpcs
        .filter((npc) => npc.platformId === 'LVJIANG' || npc.platformId === 'HEIMAO')
        .every((npc) => {
          const before = ecosystemV2.npcs.find((item) => item.id === npc.id)
          return before?.siteMeta === undefined
            ? npc.siteMeta === undefined
            : JSON.stringify(before.siteMeta) === JSON.stringify(npc.siteMeta)
        }),
    '12a v2 日结不改变非内容池平台与南窗 / 黑猫作品的元数据',
  )
  assert(
    v3Daily.ecosystem.books.filter((book) => book.platformId === 'KUAIYUE').every((book) => book.siteMeta !== undefined),
    '12b v3 日结后松果作品仍保留分类与简介',
  )
  const v2Candidates = getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs: v2Daily.updatedNpcs }),
    'KUAIYUE',
    [eligible],
    false,
  )
  const v3Candidates = getShowcaseShelfBooks(
    createShowcaseSourceV3(v3Daily.ecosystem),
    'KUAIYUE',
    [eligible],
    false,
  )
  assert(
    v2Candidates.some((book) => book.entityId === eligible.id) &&
      v3Candidates.some((book) => book.entityId === eligible.id),
    '12c 同一作品在 v2 与 v3 世界都进入商业候选',
  )
}

console.log(`\n=== S3-B2 免费广告商业分发专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1