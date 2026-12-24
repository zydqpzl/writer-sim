// S3-B2：免费广告商业分发资格配置
//
// 松果采用「免费阅读 + 广告分成」：作品只要首章公开、成功签约且存在已公开章节，
// 就具备商业分发（广告收益 / 推荐候选）资格，不再要求达到二十万字上架。
//
// 本轮只对松果生效；其他平台继续沿用「签约 + 上架」的原有资格口径。

import type { NovelPlatformId } from '../types/platform'

/** 免费广告分发资格放宽的平台（首轮只有松果） */
export const FREE_AD_DISTRIBUTION_PLATFORMS: readonly NovelPlatformId[] = ['KUAIYUE']

/** 该平台是否适用免费广告分发资格 */
export function supportsFreeAdDistribution(platformId: NovelPlatformId): boolean {
  return FREE_AD_DISTRIBUTION_PLATFORMS.includes(platformId)
}