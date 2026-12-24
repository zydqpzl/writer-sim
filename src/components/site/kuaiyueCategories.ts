// S3-A：松果小说站点分类（十类商业分类）
// S3-B1：分类定义下沉到数据层（src/data/siteCategories.ts），
// 生成、校验、展示共同引用同一份定义，站点不再自带一份分类表。
// S4-A：分组逻辑抽到 siteCategoryView（南窗共用同一口径），
// 本文件只保留松果的分类顺序与对外名称。
//
// 归类口径：
// - 优先使用作品自身保存的分类 ID（NPC 作品由生成引擎写入）；
// - 玩家作品当前只有六个引擎主题材，按最小映射归入有对应题材的分类；
// - 其余（无分类字段的旧作品、题材没有对应分类、编号歧义）一律视为未分类，
//   只出现在「全部公开作品」与真实榜单里，不按书名猜测。

import type { CareerProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import { KUAIYUE_SITE_CATEGORIES } from '../../data/siteCategories'
import type { SiteCategoryDef } from '../../data/siteCategories'
import { groupSiteCategories } from './siteCategoryView'
import type { SiteCategoryShelf } from './siteCategoryView'
import type { SiteBook } from './siteData'

export type KuaiyueCategory = SiteCategoryDef
export type KuaiyueCategoryShelf = SiteCategoryShelf

/** 站点分类顺序即首页分类入口顺序（与数据层定义完全一致） */
export const KUAIYUE_CATEGORIES: readonly KuaiyueCategory[] = KUAIYUE_SITE_CATEGORIES

/** 按站点分类分组公开作品；顺序与来源一致，不排序、不补造作品 */
export function groupKuaiyueCategories(
  books: readonly SiteBook[],
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
) {
  return groupSiteCategories(books, projects, platformId)
}