// S3-B2：公共商业分发资格判定
//
// 目标：把「作品能否取得商业分发资格」从各展示层与经营层各自的临时判断，
// 收敛为一份可被日结、推荐榜单候选、作者中心与写作工坊共同引用的纯函数。
//
// 口径：
// - 免费广告平台（当前只有松果）且启用 publication 流程的作品：
//   首章已公开 + 已签约 + 存在已公开章节 + 未停更，即具备资格；
//   不要求达到二十万字上架，也不因此提前把作品推进到 LAUNCHED。
// - 其余作品（其他平台、未启用 publication 的历史作品）完全沿用原有机制：
//   收益资格 = 已签约；对外候选 = 已上架（dayLaunched）。
//
// 本模块是纯判定：不读写存档、不结算收益、不消耗随机数。

import { supportsFreeAdDistribution } from '../data/commercialRules'
import type { NovelPlatformId } from '../types/platform'
import type { WriterProject } from '../types/career'

/** 商业分发资格的具体原因，用于作者中心与写作工坊给出准确文案 */
export type CommercialDistributionCode =
  /** 已具备商业分发资格 */
  | 'ELIGIBLE'
  /** 首章尚未公开 */
  | 'NO_PUBLIC_CHAPTER'
  /** 作品尚未签约 */
  | 'NOT_SIGNED'
  /** 没有任何已公开章节 */
  | 'NO_PUBLISHED_CONTENT'
  /** 作品已停更 */
  | 'ABANDONED'
  /** 未启用 publication 或非免费广告平台：沿用原机制 */
  | 'LEGACY_MECHANISM'

export interface CommercialDistributionStatus {
  code: CommercialDistributionCode
  eligible: boolean
  /** 简短状态词，用于卡片标签 */
  label: string
  /** 面向作者的一句解释 */
  detail: string
}

/** 是否属于「免费广告 + publication」这组新口径 */
export function usesFreeAdDistribution(project: WriterProject): boolean {
  return project.publication !== undefined && supportsFreeAdDistribution(project.platformId)
}

/**
 * 作者中心与写作工坊的展示用词。
 *
 * 只有采用免费广告分发的平台才说「广告分发」；
 * 订阅分成、IP 向等平台统一说「商业分发」，避免把广告模式套到其他平台头上。
 */
export function commercialDistributionTerm(platformId: NovelPlatformId): string {
  return supportsFreeAdDistribution(platformId) ? '广告分发' : '商业分发'
}

/**
 * 免费广告作品的核心资格：首章公开 + 已签约 + 有已公开章节 + 未停更。
 *
 * 只回答「有没有资格」，不涉及真实曝光、榜单排名或收益保证。
 */
function hasFreeAdEligibility(project: WriterProject): boolean {
  const publication = project.publication
  if (!publication) return false
  if (project.stage === 'ABANDONED') return false
  if (publication.firstPublishedDay === undefined) return false
  if (!project.signed) return false
  return project.totalChapters > 0
}

/**
 * 原机制作品（未走免费广告新口径）的展示文案。
 *
 * S5-A 修正：这里不能一律说「不涉及广告分成」。
 * - 免费广告平台（松果）的历史作品没有 publication 字段，但它们仍然沿用
 *   原免费广告收益模型：签约即按真实曝光结算广告收益；
 * - 其他平台的历史作品沿用各自的原收益门槛，与广告分成无关；
 * - 两种情况都不把「推荐 / 榜单候选」与「收益资格」混成一句话：
 *   收益看签约（及原本的上架门槛），对外候选看是否已上架。
 */
function legacyMechanismStatus(project: WriterProject): CommercialDistributionStatus {
  const eligible = hasLegacyCommercialDistribution(project)
  if (supportsFreeAdDistribution(project.platformId)) {
    return {
      code: 'LEGACY_MECHANISM',
      eligible,
      label: '按原广告机制',
      detail:
        '历史作品没有草稿发表流程：签约后按真实曝光与广告分成结算收益，是否上架只决定能不能进入站内推荐与榜单候选。',
    }
  }
  return {
    code: 'LEGACY_MECHANISM',
    eligible,
    label: '按签约与上架',
    detail: project.publication
      ? '本站不采用广告分成：收益按签约与上架状态结算，站内推荐与榜单候选同样看是否已上架。'
      : '本站不采用广告分成：历史作品按原收益门槛结算，签约即可参与收益；站内推荐与榜单候选看是否已上架。',
  }
}

/** 免费广告作品的资格明细；非新口径作品返回 LEGACY_MECHANISM */
export function evaluateCommercialDistribution(
  project: WriterProject,
): CommercialDistributionStatus {
  if (!usesFreeAdDistribution(project)) {
    return legacyMechanismStatus(project)
  }
  const publication = project.publication
  if (project.stage === 'ABANDONED') {
    return { code: 'ABANDONED', eligible: false, label: '未开启', detail: '作品已停更，不再参与广告分发。' }
  }
  if (publication?.firstPublishedDay === undefined) {
    return {
      code: 'NO_PUBLIC_CHAPTER',
      eligible: false,
      label: '未开启',
      detail: '首章尚未公开，公开后才能进入广告分发。',
    }
  }
  if (!project.signed) {
    return {
      code: 'NOT_SIGNED',
      eligible: false,
      label: '未开启',
      detail: '作品尚未签约，公开章节暂不参与广告分成。',
    }
  }
  if (project.totalChapters <= 0) {
    return {
      code: 'NO_PUBLISHED_CONTENT',
      eligible: false,
      label: '未开启',
      detail: '暂无已公开章节，无法进入广告分发。',
    }
  }
  return {
    code: 'ELIGIBLE',
    eligible: true,
    label: '已开启',
    detail: '按真实曝光结算广告收益；没有曝光就不会产生收益。',
  }
}

/** 原机制下的对外候选口径：已上架（dayLaunched）且未太监 */
function hasLegacyCommercialDistribution(project: WriterProject): boolean {
  return (
    project.dayLaunched !== undefined &&
    (project.stage === 'LAUNCHED' ||
      project.stage === 'SERIALIZING' ||
      project.stage === 'COMPLETED')
  )
}

/**
 * 商业分发资格（推荐 / 榜单候选、作者中心状态共用）。
 *
 * 新口径作品按免费广告资格判定；其余作品保持原有「已上架」口径。
 */
export function hasCommercialDistribution(project: WriterProject): boolean {
  if (usesFreeAdDistribution(project)) return hasFreeAdEligibility(project)
  return hasLegacyCommercialDistribution(project)
}

/**
 * 广告收益结算资格。
 *
 * 新口径作品同上；其余作品沿用原收益门槛：
 * - 启用 publication 的其他平台作品：签约且已上架（原判断为 signed && dayLaunched）；
 * - 未启用 publication 的历史作品：签约即可结算（原判断为 signed）。
 */
export function hasAdRevenueEligibility(project: WriterProject): boolean {
  if (usesFreeAdDistribution(project)) return hasFreeAdEligibility(project)
  if (project.publication) return project.signed && project.dayLaunched !== undefined
  return project.signed
}