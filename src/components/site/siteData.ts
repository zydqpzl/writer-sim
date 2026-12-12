// P3-A：书盟中文网网站场景的数据整理层
// 只读取既有运行时数据，不在存档中保存副本，也不修改任何游戏规则。

import type { CareerProject, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type {
  BoardType,
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NovelPlatformId,
  PlatformRumor,
} from '../../types/platform'

/** 读者端可见的作品条目：只承载公开字段，不含任何内部经营指标 */
export interface SiteBook {
  /** 稳定展示键：玩家作品用 project.id，NPC 用 npc.id */
  key: string
  title: string
  author: string
  wordCount: number
  statusLabel: string
  /** 是否为玩家自己的作品 */
  isMine: boolean
}

/** 只有连载中与停更的 NPC 作品进入公开书架 */
const PUBLIC_NPC_STATUSES: NPCCreator['status'][] = ['ACTIVE', 'HIATUS']

const NPC_STATUS_LABEL: Record<NPCCreator['status'], string> = {
  ACTIVE: '连载中',
  HIATUS: '停更中',
  COMPLETED: '已完结',
  ABANDONED: '已太监',
}

/** 玩家作品只有真正上架后才对外公开；上架标记以引擎的 dayLaunched 为准 */
const PUBLIC_PLAYER_STAGES: WriterProject['stage'][] = [
  'LAUNCHED',
  'SERIALIZING',
  'COMPLETED',
]

const PLAYER_STATUS_LABEL: Record<string, string> = {
  LAUNCHED: '连载中',
  SERIALIZING: '连载中',
  COMPLETED: '已完结',
}

/** 是否已在读者端公开（未上架项目、已太监项目均不公开） */
export function isPubliclyLaunched(project: WriterProject): boolean {
  return (
    project.dayLaunched !== undefined &&
    PUBLIC_PLAYER_STAGES.includes(project.stage)
  )
}

/** 整数字数展示 */
export function formatWordCount(wordCount: number): string {
  if (wordCount >= 10_000) return `${(wordCount / 10_000).toFixed(1)} 万字`
  return `${Math.max(0, Math.round(wordCount))} 字`
}

/**
 * 整理本站公开作品：玩家已上架作品在前，NPC 连载作品在后，各自按字数降序。
 * 内部 quality / commerciality / memeValue / hype 一律不外泄。
 */
export function getSiteBooks(
  platformId: NovelPlatformId,
  npcs: NPCCreator[],
  projects: CareerProject[],
): SiteBook[] {
  const mine: SiteBook[] = projects
    .filter(isWriterProject)
    .filter((p) => p.platformId === platformId && isPubliclyLaunched(p))
    .map((p) => ({
      key: `project-${p.id}`,
      title: p.title,
      author: p.penName,
      wordCount: p.wordCount,
      statusLabel: PLAYER_STATUS_LABEL[p.stage] ?? '连载中',
      isMine: true,
    }))
    .sort((a, b) => b.wordCount - a.wordCount)

  const others: SiteBook[] = npcs
    .filter(
      (npc) =>
        npc.platformId === platformId &&
        PUBLIC_NPC_STATUSES.includes(npc.status),
    )
    .map((npc) => ({
      key: `npc-${npc.id}`,
      title: npc.currentBookTitle,
      author: npc.name,
      wordCount: npc.wordCount,
      statusLabel: NPC_STATUS_LABEL[npc.status],
      isMine: false,
    }))
    .sort((a, b) => b.wordCount - a.wordCount)

  return [...mine, ...others]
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

/** 每个榜单一句话口径说明 */
export const SITE_BOARD_HINTS: Record<BoardType, string> = {
  READING: '按平台算法热度与更新体量排序',
  NEW_BOOK: '按平台算法热度与新书扶持排序',
  MONTHLY_TICKET: '按平台算法热度与追读表现排序，非真实月票统计',
  RECOMMEND: '按平台算法热度与商业、话题表现排序',
}

/** 榜单条目对应的公开作品 key（与 getSiteBooks 的 key 规则一致） */
function publicBookKeyOf(entry: LeaderboardEntry): string {
  return entry.type === 'player' ? `project-${entry.id}` : `npc-${entry.id}`
}

/**
 * 取本站已存在的榜单，并按公开作品集合过滤条目。
 * - 只保留能对应到本站公开作品（getSiteBooks）的条目，未上架/已弃更/非本站作品一律不公开；
 * - 玩家条目的作者名以公开作品的实际 penName 为准，不使用引擎占位名；
 * - 保留引擎给出的原始顺序与 rank，不重算分数、不重新编号；
 * - 返回新的榜单与条目对象，不修改入参的 Leaderboard 与 entries。
 */
export function getSiteLeaderboards(
  leaderboards: Leaderboard[],
  platformId: NovelPlatformId,
  siteBooks: SiteBook[],
): Leaderboard[] {
  const publicBooks = new Map(siteBooks.map((book) => [book.key, book]))

  return SITE_BOARD_ORDER.map((boardType) =>
    leaderboards.find(
      (lb) => lb.platformId === platformId && lb.boardType === boardType,
    ),
  )
    .filter((lb): lb is Leaderboard => !!lb)
    .map((board) => ({
      ...board,
      entries: board.entries
        .filter((entry) => publicBooks.has(publicBookKeyOf(entry)))
        .map((entry) =>
          entry.type === 'player'
            ? {
                ...entry,
                author: publicBooks.get(publicBookKeyOf(entry))!.author,
              }
            : entry,
        ),
    }))
}

/** 只取本站动态，最新的在前 */
export function getSiteRumors(
  rumors: PlatformRumor[],
  platformId: NovelPlatformId,
  limit = 8,
): PlatformRumor[] {
  return rumors
    .filter((rumor) => rumor.platformId === platformId)
    .slice(-limit)
    .reverse()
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
