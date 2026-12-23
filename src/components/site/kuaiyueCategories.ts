// S3-A：松果小说站点分类（十类商业分类）
// S3-B1：分类定义下沉到数据层（src/data/siteCategories.ts），
// 生成、校验、展示共同引用同一份定义，站点不再自带一份分类表。
//
// 归类口径：
// - 优先使用作品自身保存的分类 ID（NPC 作品由生成引擎写入）；
// - 玩家作品当前只有六个引擎主题材，按最小映射归入有对应题材的分类；
// - 其余（无分类字段的旧作品、题材没有对应分类、编号歧义）一律视为未分类，
//   只出现在「全部公开作品」与真实榜单里，不按书名猜测。

import type { CareerProject, MainGenre, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import {
  KUAIYUE_SITE_CATEGORIES,
  isKuaiyueSiteCategoryId,
} from '../../data/siteCategories'
import type { SiteCategoryDef } from '../../data/siteCategories'
import type { SiteBook } from './siteData'

export type KuaiyueCategory = SiteCategoryDef

/** 站点分类顺序即首页分类入口顺序（与数据层定义完全一致） */
export const KUAIYUE_CATEGORIES: readonly KuaiyueCategory[] = KUAIYUE_SITE_CATEGORIES

/**
 * 玩家作品的题材。
 *
 * 只按真实作品编号与平台匹配；编号歧义或非玩家作品一律返回 null，不做书名猜测。
 */
function genreOfPlayerBook(
  book: SiteBook,
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
): MainGenre | null {
  if (book.entityType !== 'player') return null
  const matches = projects.filter(
    (project): project is WriterProject =>
      isWriterProject(project) &&
      project.platformId === platformId &&
      project.id === book.entityId,
  )
  return matches.length === 1 ? matches[0].genre : null
}

/** 单本公开作品的站点分类 ID；无法确定时返回 null（未分类） */
function categoryIdOfBook(
  book: SiteBook,
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
): string | null {
  if (book.categoryId !== undefined && isKuaiyueSiteCategoryId(book.categoryId)) {
    return book.categoryId
  }
  const genre = genreOfPlayerBook(book, projects, platformId)
  if (genre === null) return null
  const matched = KUAIYUE_CATEGORIES.filter((category) =>
    category.genres.includes(genre),
  )
  // 同一题材对应多个分类时视为歧义，不强塞进任意一个
  return matched.length === 1 ? matched[0].id : null
}

export interface KuaiyueCategoryShelf {
  id: string
  name: string
  books: SiteBook[]
}

/** 按站点分类分组公开作品；顺序与来源一致，不排序、不补造作品 */
export function groupKuaiyueCategories(
  books: readonly SiteBook[],
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
): KuaiyueCategoryShelf[] {
  const assigned = new Map<string, string | null>()
  for (const book of books) {
    assigned.set(book.key, categoryIdOfBook(book, projects, platformId))
  }
  return KUAIYUE_CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    books: books.filter((book) => assigned.get(book.key) === category.id),
  }))
}