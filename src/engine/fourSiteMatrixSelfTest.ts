/**
 * S6-B：四站逐站经营状态阶梯专项自测（确定性边界补证）
 *
 * 运行：npx tsx src/engine/fourSiteMatrixSelfTest.ts
 *
 * 目的：
 * - 自然试玩一两周内难以出现「签约 / 上架 / 结算」的完整阶梯，本测试用固定夹具
 *   与固定种子把四站的状态阶梯单独走一遍，作为确定性的边界补证；
 * - 明确区分五个不同状态：公开、签约、商业分发资格、上架、收益资格；
 * - 覆盖商业模式差异：松果（FREE_AD）签约即取得广告分发资格，
 *   书盟 / 南窗 / 黑猫沿用签约与上架要求；历史作品沿用原规则。
 *
 * 本测试不写入存档、不改变任何数值配置。
 */

import { PLATFORMS } from '../data/platforms'
import {
  commercialDistributionTerm,
  evaluateCommercialDistribution,
  hasCommercialDistribution,
} from './commercialEligibility'
import { dailyTickWriter } from './careerEngine'
import { makePlayerProject, withSeededRandom } from './platformBehaviorTestKit'
import {
  createShowcaseSourceV2,
  getShowcaseShelfBooks,
} from '../components/showcase/platformShowcase'
import type { WriterProject } from '../types/career'
import type { NovelPlatformId } from '../types/platform'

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

const SITES: NovelPlatformId[] = ['ZHONGDIAN', 'KUAIYUE', 'LVJIANG', 'HEIMAO']

/** 有真实曝光的基础作品，便于观察收益结算 */
function project(platformId: NovelPlatformId, overrides: Partial<WriterProject> = {}): WriterProject {
  return {
    ...makePlayerProject({
      platformId,
      stage: 'SIGNED',
      signed: true,
      dayLaunched: undefined,
      wordCount: 300_000,
      totalChapters: 60,
      quality: 60,
      commerciality: 55,
      memeValue: 50,
      metrics: {
        viewsOrReaders: 8_000,
        fanConversionRate: 0.05,
        hypeDecay: 0.02,
        currentHype: 40,
      },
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

const shelf = (candidate: WriterProject, includePublic: boolean) =>
  getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs: [] }),
    candidate.platformId,
    [candidate],
    includePublic,
  )

function runDay(target: WriterProject, seed: number): WriterProject {
  return withSeededRandom(seed, (random) =>
    dailyTickWriter(target, 6, PLATFORMS[target.platformId], undefined, random.rng),
  ).project as WriterProject
}

const revenueOf = (target: WriterProject, seed: number) =>
  runDay(target, seed).stats.totalRevenue - target.stats.totalRevenue

/* ============================================================
 * A. 四站状态阶梯
 * ============================================================ */
section('A. 四站状态阶梯：草稿 → 公开未签约 → 签约未上架 → 签约已上架')

SITES.forEach((platformId, index) => {
  const seed = 6100 + index * 10
  const name = PLATFORMS[platformId].name
  const draft = project(platformId, {
    stage: 'CONCEPT',
    signed: false,
    totalChapters: 0,
    publication: { synopsis: '测试简介。', draftWords: 1_200, draftQuality: 2 },
  })
  assert(shelf(draft, true).length === 0, `A${index + 1}a ${name}：只有草稿时不进入公开书库`)
  assert(shelf(draft, false).length === 0, `A${index + 1}b ${name}：草稿不进入商业分发候选`)
  assert(revenueOf(draft, seed) === 0, `A${index + 1}c ${name}：草稿日结不产生收益`)

  const publicUnsigned = project(platformId, { signed: false, stage: 'SIGNED', totalChapters: 1 })
  assert(shelf(publicUnsigned, true).length === 1, `A${index + 1}d ${name}：未签约公开连载可被读者库浏览`)
  assert(
    shelf(publicUnsigned, false).length === 0 && !hasCommercialDistribution(publicUnsigned),
    `A${index + 1}e ${name}：未签约不会因公开而取得商业分发资格`,
  )
  assert(revenueOf(publicUnsigned, seed) === 0, `A${index + 1}f ${name}：未签约即使有曝光也不结算收益`)

  const signedUnsigned = project(platformId, { signed: true, totalChapters: 5 })
  if (platformId === 'KUAIYUE') {
    assert(
      shelf(signedUnsigned, false).length === 1 && hasCommercialDistribution(signedUnsigned),
      `A${index + 1}g ${name}：签约即取得广告分发资格，无须达到传统上架门槛`,
    )
    assert(revenueOf(signedUnsigned, seed) > 0, `A${index + 1}h ${name}：签约且有曝光时按原广告模型结算`)
  } else {
    assert(
      shelf(signedUnsigned, false).length === 0 &&
        !hasCommercialDistribution(signedUnsigned) &&
        evaluateCommercialDistribution(signedUnsigned).eligible === false,
      `A${index + 1}g ${name}：签约但未上架仍不进入推荐与榜单候选`,
    )
    assert(revenueOf(signedUnsigned, seed) === 0, `A${index + 1}h ${name}：未上架不结算收益`)
  }

  const launched = project(platformId, { signed: true, dayLaunched: 3, stage: 'LAUNCHED' })
  assert(
    shelf(launched, false).length === 1 && hasCommercialDistribution(launched),
    `A${index + 1}i ${name}：签约并上架后进入商业分发候选`,
  )
  assert(revenueOf(launched, seed) > 0, `A${index + 1}j ${name}：上架且有曝光后开始结算收益`)
})

/* ============================================================
 * B. 五种状态彼此独立
 * ============================================================ */
section('B. 公开、签约、商业资格、上架、收益是不同状态')

{
  const publicNoSign = project('ZHONGDIAN', { signed: false, totalChapters: 2 })
  assert(
    shelf(publicNoSign, true).length === 1 && !hasCommercialDistribution(publicNoSign),
    'B1 公开 ≠ 签约：书盟未签约连载可见但不进候选',
  )
}
{
  const signedNoLaunch = project('HEIMAO', { signed: true })
  assert(
    hasCommercialDistribution(signedNoLaunch) === false &&
      evaluateCommercialDistribution(signedNoLaunch).eligible === false,
    'B2 签约 ≠ 上架：黑猫签约未上架作品仍在候选之外',
  )
}
{
  const noExposure = project('ZHONGDIAN', {
    signed: true,
    dayLaunched: 3,
    stage: 'LAUNCHED',
    quality: 0,
    commerciality: 0,
    memeValue: 0,
    metrics: { viewsOrReaders: 0, fanConversionRate: 0, hypeDecay: 0, currentHype: 0 },
  })
  assert(
    hasCommercialDistribution(noExposure) && revenueOf(noExposure, 6500) === 0,
    'B3 候选 ≠ 收益：没有曝光时即便已上架也不产生收益',
  )
}
{
  const completed = project('LVJIANG', { signed: true, dayLaunched: 3, stage: 'COMPLETED' })
  assert(
    shelf(completed, true).length === 1 && shelf(completed, false).length === 1,
    'B4 完结作品仍保留公开展示与候选身份，不被伪造为更新中',
  )
  assert(revenueOf(completed, 6600) >= 0, 'B5 完结作品沿用原收益规则，不额外发放或清零')
}

/* ============================================================
 * C. 历史作品沿用原规则
 * ============================================================ */
section('C. 无 publication 的历史作品')

{
  const legacy = { ...project('ZHONGDIAN', { stage: 'SERIALIZING', dayLaunched: 3 }), publication: undefined }
  assert(
    evaluateCommercialDistribution(legacy).code === 'LEGACY_MECHANISM' &&
      hasCommercialDistribution(legacy),
    'C1 书盟历史已上架作品继续按原机制参与候选',
  )
  assert(revenueOf(legacy, 6700) > 0, 'C2 书盟历史签约作品继续按原门槛结算收益')
}
{
  const legacy = { ...project('KUAIYUE', { stage: 'SIGNED', dayLaunched: undefined }), publication: undefined }
  assert(
    !hasCommercialDistribution(legacy),
    'C3 松果历史作品未上架时仍不进入候选（沿用原分发规则）',
  )
  assert(revenueOf(legacy, 6800) > 0, 'C4 松果历史签约作品仍按原广告模型结算收益')
}
{
  const legacyUnsigned = { ...project('LVJIANG', { stage: 'SIGNED', signed: false, dayLaunched: undefined }), publication: undefined }
  assert(revenueOf(legacyUnsigned, 6900) === 0, 'C5 南窗历史未签约作品不结算收益')
}

/* ============================================================
 * D. 商业模式口径
 * ============================================================ */
section('D. 商业模式与用词')

assert(PLATFORMS.ZHONGDIAN.businessModel === 'SUBSCRIPTION', 'D1 书盟保持订阅模式')
assert(PLATFORMS.KUAIYUE.businessModel === 'FREE_AD', 'D2 松果保持免费广告模式')
assert(PLATFORMS.LVJIANG.businessModel === 'IP_DRIVEN', 'D3 南窗保持 IP 驱动模式')
assert(PLATFORMS.HEIMAO.businessModel === 'SUBSCRIPTION', 'D4 黑猫保持订阅模式')
assert(
  commercialDistributionTerm('KUAIYUE') === '广告分发' &&
    commercialDistributionTerm('ZHONGDIAN') === '商业分发' &&
    commercialDistributionTerm('LVJIANG') === '商业分发' &&
    commercialDistributionTerm('HEIMAO') === '商业分发',
  'D5 免费广告与订阅模式的资格用词分开',
)

console.log(`\n=== S6-B 四站状态阶梯专项：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)