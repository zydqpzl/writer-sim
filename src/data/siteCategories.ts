// S3-B1：站点分类定义（数据层）
//
// 分类同时被「NPC 内容生成」「存档校验」「网站展示」引用，
// 因此放在数据层，避免引擎反向依赖 UI 组件。
//
// 本轮只建立站点展示分类与引擎六题材的最小映射，
// 不修改全局题材枚举，也不实现完整十五类迁移。

import type { MainGenre } from '../types/career'
import type { NpcBookSiteMeta } from '../types/platform'

export interface SiteCategoryDef {
  /** 站点分类 ID，写入作品元数据后长期稳定 */
  id: string
  /** 站点展示名 */
  name: string
  /** 映射到该分类的引擎主题材；空数组表示当前引擎尚无对应题材 */
  genres: readonly MainGenre[]
}

/** 松果小说十类商业分类（顺序即站点展示顺序） */
export const KUAIYUE_SITE_CATEGORIES: readonly SiteCategoryDef[] = [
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

const KUAIYUE_CATEGORY_BY_ID = new Map(
  KUAIYUE_SITE_CATEGORIES.map((category) => [category.id, category] as const),
)

export function isKuaiyueSiteCategoryId(value: unknown): value is string {
  return typeof value === 'string' && KUAIYUE_CATEGORY_BY_ID.has(value)
}

export function getKuaiyueSiteCategory(id: string): SiteCategoryDef | undefined {
  return KUAIYUE_CATEGORY_BY_ID.get(id)
}

export function getKuaiyueCategoryName(id: string): string | undefined {
  return KUAIYUE_CATEGORY_BY_ID.get(id)?.name
}

/**
 * 校验作品级可选公开元数据。
 *
 * 只接受「已知站点分类 ID + 非空简介」的对象；
 * 旧作品没有该字段时返回 false（保持未分类），不做任何猜测补写。
 */
export function isValidNpcSiteMeta(value: unknown): value is NpcBookSiteMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const meta = value as Record<string, unknown>
  return (
    isKuaiyueSiteCategoryId(meta.categoryId) &&
    typeof meta.synopsis === 'string' &&
    meta.synopsis.trim().length > 0
  )
}

/** 迁移用：合法时返回新对象副本，非法或缺失时返回 undefined（不阻断旧档加载） */
export function copyNpcSiteMeta(value: unknown): NpcBookSiteMeta | undefined {
  if (!isValidNpcSiteMeta(value)) return undefined
  return { categoryId: value.categoryId, synopsis: value.synopsis }
}