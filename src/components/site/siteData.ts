// P3-A：书盟中文网网站场景的数据整理层
// P3-B1-B3b：v2 / v3 生态统一走只读展示适配层，本文件只保留网站侧口径。
// 只读取既有运行时数据，不在存档中保存副本，也不修改任何游戏规则。

import type { CareerProject } from '../../types/career'
import type {
  BoardType,
  Leaderboard,
  NPCCreator,
  NovelPlatformId,
  PlatformRumor,
} from '../../types/platform'
import {
  createShowcaseSourceV2,
  getShowcaseBoards,
  getShowcaseRumors,
  getShowcaseShelfBooks,
} from '../showcase/platformShowcase'
import type {
  ShowcaseBoard,
  ShowcaseRumor,
  ShowcaseShelfBook,
} from '../showcase/platformShowcase'

export { isPubliclyLaunched } from '../showcase/platformShowcase'

/** 读者端可见的作品条目：只承载公开字段，不含任何内部经营指标 */
export type SiteBook = ShowcaseShelfBook

/** 整数字数展示 */
export function formatWordCount(wordCount: number): string {
  if (wordCount >= 10_000) return `${(wordCount / 10_000).toFixed(1)} 万字`
  return `${Math.max(0, Math.round(wordCount)).toLocaleString('zh-CN')} 字`
}

/**
 * 整理本站公开作品：玩家已上架作品在前，NPC 连载作品在后，各自按字数降序。
 * 内部 quality / commerciality / memeValue / hype 一律不外泄。
 */
export function getSiteBooks(
  platformId: NovelPlatformId,
  npcs: readonly NPCCreator[],
  projects: readonly CareerProject[],
): SiteBook[] {
  return getShowcaseShelfBooks(
    createShowcaseSourceV2({ npcs }),
    platformId,
    projects,
  )
}

/* ============================================================
 * 榜单：只做展示文案与筛选，不重算、不重排、不改数据
 * ============================================================ */

/** 网站展示顺序 */
export const SITE_BOARD_ORDER: BoardType[] = [
  'READING',
  'NEW_BOOK',
  'MONTHLY_TICKET',
  'RECOMMEND',
]

/** 展示名：避免把算法分说成真实月票 / 推荐票 */
export const SITE_BOARD_TITLES: Record<BoardType, string> = {
  READING: '阅读热度榜',
  NEW_BOOK: '新书热度榜',
  MONTHLY_TICKET: '连载热度榜',
  RECOMMEND: '推荐热度榜',
}

/**
 * 取本站已存在的榜单，并按公开作品集合过滤条目。
 * - 只保留能对应到本站公开作品（getSiteBooks）的条目，未上架/已弃更/非本站作品一律不公开；
 * - 作者名以公开作品上的真实署名（玩家笔名 / NPC 发表署名）为准；
 * - 保留引擎给出的原始顺序与 rank，不重算分数、不重新编号；
 * - 返回新的榜单与条目对象，不修改入参的榜单与条目。
 */
export function getSiteLeaderboards(
  leaderboards: readonly Leaderboard[],
  platformId: NovelPlatformId,
  siteBooks: readonly SiteBook[],
  projects?: readonly CareerProject[],
): ShowcaseBoard[] {
  return getShowcaseBoards(createShowcaseSourceV2({ leaderboards }), platformId, {
    publicBooks: siteBooks,
    order: SITE_BOARD_ORDER,
    projects,
  })
}

/** 只取本站动态，最新的在前 */
export function getSiteRumors(
  rumors: readonly PlatformRumor[],
  platformId: NovelPlatformId,
  limit = 8,
): ShowcaseRumor[] {
  return getShowcaseRumors(createShowcaseSourceV2({ rumors }), platformId, limit)
}

/* ============================================================
 * 文字封面：由稳定标识确定性派生，同一条目永远同一样式
 * ============================================================ */

const COVER_TONES: { base: string; accent: string }[] = [
  { base: '#123b31', accent: 'rgba(201, 175, 124, 0.32)' },
  { base: '#1b3a33', accent: 'rgba(176, 196, 178, 0.30)' },
  { base: '#2a3f38', accent: 'rgba(212, 189, 146, 0.28)' },
  { base: '#16302b', accent: 'rgba(160, 183, 169, 0.26)' },
  { base: '#333a30', accent: 'rgba(206, 186, 140, 0.30)' },
]

export interface CoverStyle {
  backgroundColor: string
  backgroundImage: string
}

/** 由条目 key 派生稳定封面样式（哈希 + 固定色板 + 固定斜纹角度） */
export function coverStyleFor(key: string): CoverStyle {
  let hash = 7
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  const tone = COVER_TONES[hash % COVER_TONES.length]
  const angle = 120 + (hash % 4) * 15
  return {
    backgroundColor: tone.base,
    backgroundImage: `repeating-linear-gradient(${angle}deg, ${tone.accent} 0 1px, transparent 1px 7px)`,
  }
}

/** 封面文字：取书名前两个字 */
export function coverInitial(title: string): string {
  return title.replace(/[《》\s]/g, '').slice(0, 2)
}

/* ============================================================
 * S2-B：跨站共用的作品发现
 * ============================================================ */

/** 站点内统一归一化：全半角、去书名号与空白、小写 */
export function normalizeSiteText(value: string): string {
  return value.normalize('NFKC').replace(/[《》\s]/g, '').toLowerCase()
}

/** 按书名或作者署名匹配；query 需先经 normalizeSiteText */
export function searchSiteBooks(
  books: readonly SiteBook[],
  normalizedQuery: string,
): SiteBook[] {
  if (!normalizedQuery) return []
  return books.filter(
    (book) =>
      normalizeSiteText(book.title).includes(normalizedQuery) ||
      normalizeSiteText(book.author).includes(normalizedQuery),
  )
}