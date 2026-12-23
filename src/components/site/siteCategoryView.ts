// S4-A：站点分类书库的公共分组逻辑
//
// 松果与南窗的分类表各自独立，但「把公开作品归入本站分类」的口径完全一致：
// - 优先使用作品自身保存的分类 ID，且该 ID 必须属于本站（跨平台 ID 不认）；
// - 玩家作品按真实题材字段映射；同一题材对应多个分类时视为歧义，不归类；
// - 无可信分类的旧作品保持未分类，只出现在「全部作品」与真实榜单里，
//   绝不按书名或字数猜测。

import type { CareerProject, MainGenre, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import { getSiteCategories, isSiteCategoryIdForPlatform } from '../../data/siteCategories'
import type { SiteCategoryDef } from '../../data/siteCategories'
import type { SiteBook } from './siteData'

export interface SiteCategoryShelf {
  id: string
  name: string
  books: SiteBook[]
}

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
export function categoryIdOfBook(
  book: SiteBook,
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
  categories: readonly SiteCategoryDef[] = getSiteCategories(platformId),
): string | null {
  if (book.categoryId !== undefined && isSiteCategoryIdForPlatform(platformId, book.categoryId)) {
    return book.categoryId
  }
  const genre = genreOfPlayerBook(book, projects, platformId)
  if (genre === null) return null
  const matched = categories.filter((category) => category.genres.includes(genre))
  // 同一题材对应多个分类时视为歧义，不强塞进任意一个
  return matched.length === 1 ? matched[0].id : null
}

/** 按站点分类分组公开作品；顺序与来源一致，不排序、不补造作品 */
export function groupSiteCategories(
  books: readonly SiteBook[],
  projects: readonly CareerProject[],
  platformId: NovelPlatformId,
): SiteCategoryShelf[] {
  const categories = getSiteCategories(platformId)
  const assigned = new Map<string, string | null>()
  for (const book of books) {
    assigned.set(book.key, categoryIdOfBook(book, projects, platformId, categories))
  }
  return categories.map((category) => ({
    id: category.id,
    name: category.name,
    books: books.filter((book) => assigned.get(book.key) === category.id),
  }))
}