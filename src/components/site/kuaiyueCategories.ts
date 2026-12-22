// S3-A：松果小说站点分类（十类商业分类）
//
// 依据《网络文学行业设定与分类》v1.0 建立站点展示分类，但不改引擎题材枚举：
// 引擎当前只有六个主题材，这里做最小展示映射；未覆盖的分类保留入口，
// 没有对应作品时如实展示空结果。
//
// NPC 作品没有可靠的题材字段，不得根据书名猜测分类：
// 它们只出现在「全部公开作品」与真实榜单/推荐里，不进入任何分类。

import type { CareerProject, MainGenre, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import type { SiteBook } from './siteData'

export interface KuaiyueCategory {
  id: string
  name: string
  /** 映射到该分类的引擎主题材；空数组表示当前引擎尚无对应题材 */
  genres: readonly MainGenre[]
}

/** 站点分类顺序即首页分类入口顺序 */
export const KUAIYUE_CATEGORIES: readonly KuaiyueCategory[] = [
  { id: 'urban-life', name: '都市人生', genres: ['URBAN'] },
  { id: 'modern-emotion', name: '现代情感', genres: [] },
  { id: 'period-realism', name: '年代现实', genres: [] },
  { id: 'history-classical', name: '历史古风', genres: ['HISTORY'] },
  { id: 'xuanhuan-xianxia', name: '玄幻仙侠', genres: ['XUANHUAN'] },
  { id: 'fantasy-adventure', name: '奇幻冒险', genres: [] },
  { id: 'suspense-thriller', name: '悬疑惊悚', genres: ['SUSPENSE'] },
  { id: 'sci-fi-apocalypse', name: '科幻末世', genres: ['SCI_FI'] },
  { id: 'gaming-esports', name: '游戏竞技', genres: ['GAME'] },
  { id: 'light-novel-derivative', name: '轻小说与衍生', genres: [] },
]

/**
 * 公开作品对应玩家作品的题材。
 *
 * 只按真实作品编号与平台匹配；编号歧义或非玩家作品（NPC 作品没有题材字段）
 * 一律返回 null，不做书名猜测。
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
  const genres = new Map<string, MainGenre | null>()
  for (const book of books) {
    genres.set(book.key, genreOfPlayerBook(book, projects, platformId))
  }
  return KUAIYUE_CATEGORIES.map((category) => ({
    id: category.id,
    name: category.name,
    books: books.filter((book) => {
      const genre = genres.get(book.key) ?? null
      return genre !== null && category.genres.includes(genre)
    }),
  }))
}