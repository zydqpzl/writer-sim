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

/** 封面色调：站点自己的配色，不与其他站点共用 */
export interface CoverTone {
  base: string
  accent: string
}

/** 书盟中文网：墨绿基调（P3-A 以来的原有配色，未改动） */
export const ZHONGDIAN_COVER_TONES: readonly CoverTone[] = [
  { base: '#123b31', accent: 'rgba(201, 175, 124, 0.32)' },
  { base: '#1b3a33', accent: 'rgba(176, 196, 178, 0.30)' },
  { base: '#2a3f38', accent: 'rgba(212, 189, 146, 0.28)' },
  { base: '#16302b', accent: 'rgba(160, 183, 169, 0.26)' },
  { base: '#333a30', accent: 'rgba(206, 186, 140, 0.30)' },
]

/** 松果小说：暖橙 / 暖棕基调，与书盟墨绿封面明确区分 */
export const KUAIYUE_COVER_TONES: readonly CoverTone[] = [
  { base: '#c2410c', accent: 'rgba(255, 237, 213, 0.30)' },
  { base: '#b45309', accent: 'rgba(254, 243, 199, 0.28)' },
  { base: '#9a3412', accent: 'rgba(255, 255, 255, 0.22)' },
  { base: '#d97706', accent: 'rgba(255, 247, 237, 0.32)' },
  { base: '#a16207', accent: 'rgba(254, 240, 138, 0.26)' },
]

/** 南窗文学城：灰蓝 / 雾紫 / 米灰基调，低饱和、无促销感 */
export const LVJIANG_COVER_TONES: readonly CoverTone[] = [
  { base: '#4b5a72', accent: 'rgba(232, 228, 220, 0.26)' },
  { base: '#6b5f7d', accent: 'rgba(240, 236, 230, 0.24)' },
  { base: '#4f5f68', accent: 'rgba(226, 232, 232, 0.24)' },
  { base: '#7a6a72', accent: 'rgba(246, 240, 234, 0.26)' },
  { base: '#565064', accent: 'rgba(228, 222, 232, 0.24)' },
]

/** 黑猫文库：深灰 / 蓝灰 / 低饱和暗红 / 纸灰，早期文学站与论坛的旧印刷气质 */
export const HEIMAO_COVER_TONES: readonly CoverTone[] = [
  { base: '#3a3d42', accent: 'rgba(214, 210, 200, 0.20)' },
  { base: '#41474f', accent: 'rgba(200, 206, 212, 0.18)' },
  { base: '#5a3a3a', accent: 'rgba(222, 208, 200, 0.18)' },
  { base: '#4c4a44', accent: 'rgba(216, 210, 196, 0.18)' },
  { base: '#2f3236', accent: 'rgba(196, 200, 204, 0.20)' },
]

export interface CoverStyle {
  backgroundColor: string
  backgroundImage: string
}

/** 由条目 key 派生稳定封面样式（哈希 + 站点色板 + 固定斜纹角度） */
export function coverStyleFor(
  key: string,
  tones: readonly CoverTone[] = ZHONGDIAN_COVER_TONES,
): CoverStyle {
  let hash = 7
  for (let i = 0; i < key.length; i++) {
    hash = (hash * 31 + key.charCodeAt(i)) >>> 0
  }
  const tone = tones[hash % tones.length]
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

/* ============================================================
 * S3-A：榜单 / 推荐条目 → 公开作品的唯一关联
 * ============================================================ */

/**
 * 榜单条目对应的公开作品展示键。
 *
 * 只在该「类型 + 真实实体 ID」在公开作品集合中恰好命中一条时返回；
 * 编号歧义（重复）时返回 undefined，绝不取首次匹配，避免从推荐或榜单
 * 入口打开另一本作品。
 */
export function findShelfBookKey(
  books: readonly SiteBook[],
  entityType: SiteBook['entityType'],
  entityId: string,
): string | undefined {
  const matches = books.filter(
    (book) => book.entityType === entityType && book.entityId === entityId,
  )
  return matches.length === 1 ? matches[0].key : undefined
}

/** 站内榜单行：保留引擎给出的 rank，链接键只在无歧义时给出 */
export interface SiteRankItem {
  key: string
  rank: number
  title: string
  author: string
  isMine: boolean
  bookKey?: string
}

/** 把已过滤的榜单转成站点展示行；条目已由展示层按公开作品过滤 */
export function getSiteRankItems(
  board: ShowcaseBoard | undefined,
  books: readonly SiteBook[],
): SiteRankItem[] {
  if (!board) return []
  return board.entries.map((entry) => ({
    key: entry.key,
    rank: entry.rank,
    title: entry.title,
    author: entry.author,
    isMine: entry.type === 'player',
    bookKey: findShelfBookKey(books, entry.type, entry.id),
  }))
}