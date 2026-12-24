// S2-A：公共发表能力配置
// 只描述「作品如何从草稿走到公开」，不含签约、上架、收益等商业规则。
// 平台未登记即表示不启用该流程，作品继续沿用旧式「写作直接增加公开字数」。

import type { NovelPlatformId } from '../types/platform'

export interface PublicationRule {
  /** 是否启用「草稿 → 首章审核 → 公开连载」流程 */
  draftFlow: boolean
  /** 首章审核等待天数（提交当天起算） */
  reviewDays: number
}

/**
 * 第一批启用书盟与松果。
 * 松果沿用书盟的「次日审核通过」，仅为第一版开发与试玩配置，不代表最终行业设计。
 * S4-A：南窗文学城接入同一套「草稿 → 首章审核 → 公开连载」流程，
 * 首章审核同样暂定次日完成；这是 V1 试玩配置，不代表南窗的最终平台特色。
 * S5-A：黑猫文库沿用同一流程与次日审核；同样只是 V1 临时配置，
 * 不代表黑猫「小而慢」的社区节奏最终会以一天审核收尾。
 * 风行保持未开放。
 */
export const PUBLICATION_RULES: Readonly<
  Partial<Record<NovelPlatformId, PublicationRule>>
> = {
  ZHONGDIAN: { draftFlow: true, reviewDays: 1 },
  KUAIYUE: { draftFlow: true, reviewDays: 1 },
  LVJIANG: { draftFlow: true, reviewDays: 1 },
  HEIMAO: { draftFlow: true, reviewDays: 1 },
}

/** 取平台发表规则；未登记返回 null */
export function getPublicationRule(platformId: NovelPlatformId): PublicationRule | null {
  return PUBLICATION_RULES[platformId] ?? null
}

/** 是否启用草稿与首章审核流程 */
export function supportsDraftPublication(platformId: NovelPlatformId): boolean {
  return getPublicationRule(platformId)?.draftFlow === true
}