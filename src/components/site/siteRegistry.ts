// S2-B：站点注册表
// 只登记「已开放独立网站」的平台；未登记即不提供入口，也不渲染空壳站点。
// 品牌色、导航与首页形态集中在此，避免站点组件里出现平台字面量。

import {
  SITE_BOARD_ORDER,
  HEIMAO_COVER_TONES,
  KUAIYUE_COVER_TONES,
  LVJIANG_COVER_TONES,
  ZHONGDIAN_COVER_TONES,
} from './siteData'
import type { CoverTone } from './siteData'
import type { BoardType, NovelPlatformId } from '../../types/platform'

export interface SiteBrand {
  /** 页头徽标字 */
  badge: string
  /** 站内「回首页」按钮文案 */
  homeLabel: string
  headerBg: string
  headerBorder: string
  headerText: string
  navText: string
  badgeBg: string
  badgeBorder: string
  badgeText: string
  actionBg: string
  actionBorder: string
  /** 页面底色 */
  pageBg: string
  /** 站内主色（标题、搜索按钮、链接） */
  accent: string
}

export interface SiteNavItem {
  id: string
  label: string
}

/** 首页形态：编辑推荐页 / 推荐流页 / 文学社区页 / 书库档案页 */
export type SiteHomeKind = 'editorial' | 'recommend' | 'literary' | 'archive'

export interface SiteConfig {
  platformId: NovelPlatformId
  brand: SiteBrand
  nav: SiteNavItem[]
  home: SiteHomeKind
  /** 站内展示的榜单顺序；空数组表示不展示榜单 */
  boardOrder: BoardType[]
  /** 本站文字封面配色（站点独立，不与其他站共用） */
  coverTones: readonly CoverTone[]
  /** 是否提供站内作者中心入口 */
  authorCenter: boolean
}

/** 书盟中文网：保持 P3-A 以来的墨绿品牌与编辑推荐首页 */
const ZHONGDIAN_SITE: SiteConfig = {
  platformId: 'ZHONGDIAN',
  brand: {
    badge: '盟',
    homeLabel: '书盟首页',
    headerBg: '#123b31',
    headerBorder: '#0b2620',
    headerText: '#f3efe2',
    navText: '#f0e8d6',
    badgeBg: '#0d2a24',
    badgeBorder: 'rgba(200, 168, 107, 0.5)',
    badgeText: '#e6d7ae',
    actionBg: 'rgba(13, 42, 36, 0.6)',
    actionBorder: 'rgba(200, 168, 107, 0.45)',
    pageBg: '#f4f1e6',
    accent: '#123b31',
  },
  nav: [
    { id: 'site-recommendations', label: '编辑推荐' },
    { id: 'site-rankings', label: '排行榜' },
    { id: 'site-catalog', label: '全部作品' },
  ],
  home: 'editorial',
  boardOrder: SITE_BOARD_ORDER,
  coverTones: ZHONGDIAN_COVER_TONES,
  // S6-A：书盟启用作者中心，复用同一套 SiteAuthorCenter
  authorCenter: true,
}

/** 松果小说：S3-A 正式推荐流首页，明亮暖橙品牌与独立封面配色 */
const KUAIYUE_SITE: SiteConfig = {
  platformId: 'KUAIYUE',
  brand: {
    badge: '果',
    homeLabel: '松果首页',
    headerBg: '#c2410c',
    headerBorder: '#9a3412',
    headerText: '#fff7ed',
    navText: '#ffedd5',
    badgeBg: '#7c2d12',
    badgeBorder: 'rgba(255, 237, 213, 0.55)',
    badgeText: '#ffe8c7',
    actionBg: 'rgba(124, 45, 18, 0.55)',
    actionBorder: 'rgba(255, 237, 213, 0.5)',
    pageBg: '#fff8f1',
    accent: '#c2410c',
  },
  nav: [
    { id: 'site-recommend', label: '热门推荐' },
    { id: 'site-categories', label: '分类' },
    { id: 'site-catalog', label: '全部作品' },
  ],
  home: 'recommend',
  boardOrder: ['RECOMMEND', 'NEW_BOOK', 'READING'],
  coverTones: KUAIYUE_COVER_TONES,
  authorCenter: true,
}

/**
 * 南窗文学城：S4-A 文学社区首页。
 *
 * 品牌为灰蓝 + 雾紫 + 浅米白的低饱和配色，排版偏向文学杂志与阅读社区，
 * 不沿用松果的暖橙推荐流，也不使用大面积营销色块。
 */
const LVJIANG_SITE: SiteConfig = {
  platformId: 'LVJIANG',
  brand: {
    badge: '窗',
    homeLabel: '南窗首页',
    headerBg: '#3f4c5c',
    headerBorder: '#2f3947',
    headerText: '#f4f1ea',
    navText: '#e2ded4',
    badgeBg: '#2c3644',
    badgeBorder: 'rgba(199, 189, 214, 0.5)',
    badgeText: '#e8e4dc',
    actionBg: 'rgba(44, 54, 68, 0.62)',
    actionBorder: 'rgba(199, 189, 214, 0.42)',
    pageBg: '#f7f5f0',
    accent: '#4b5a72',
  },
  nav: [
    { id: 'site-featured', label: '作品精选' },
    { id: 'site-themes', label: '主题阅读' },
    { id: 'site-catalog', label: '全部作品' },
  ],
  home: 'literary',
  boardOrder: ['RECOMMEND', 'NEW_BOOK', 'READING'],
  coverTones: LVJIANG_COVER_TONES,
  authorCenter: true,
}

/**
 * 黑猫文库：S5-A 书库档案形态首页。
 *
 * 由早期互联网同好论坛发展成的小型商业文学站：深灰页头配纸灰底色，
 * 低饱和暗红作强调色，排版偏书目与档案条目，不做营销式大卡片，
 * 也不沿用书盟、松果或南窗的栏目结构。
 */
const HEIMAO_SITE: SiteConfig = {
  platformId: 'HEIMAO',
  brand: {
    badge: '猫',
    homeLabel: '黑猫首页',
    headerBg: '#2f3236',
    headerBorder: '#1f2225',
    headerText: '#e7e4dc',
    navText: '#d6d2c8',
    badgeBg: '#22252a',
    badgeBorder: 'rgba(170, 120, 118, 0.5)',
    badgeText: '#e2d8d2',
    actionBg: 'rgba(34, 37, 42, 0.7)',
    actionBorder: 'rgba(170, 120, 118, 0.42)',
    pageBg: '#e9e7e1',
    accent: '#7b3f3f',
  },
  nav: [
    { id: 'site-categories', label: '传统分类' },
    { id: 'site-recent', label: '近期连载' },
    { id: 'site-library', label: '全部公开作品' },
  ],
  home: 'archive',
  // 黑猫体量小：只展示阅读热度与新书两栏，不虚构月票与推荐票
  boardOrder: ['READING', 'NEW_BOOK'],
  coverTones: HEIMAO_COVER_TONES,
  authorCenter: true,
}

/** 已开放站点：首轮只登记书盟与松果 */
export const SITE_REGISTRY: Readonly<Partial<Record<NovelPlatformId, SiteConfig>>> = {
  ZHONGDIAN: ZHONGDIAN_SITE,
  KUAIYUE: KUAIYUE_SITE,
  LVJIANG: LVJIANG_SITE,
  HEIMAO: HEIMAO_SITE,
}

export function getSiteConfig(platformId: NovelPlatformId): SiteConfig | null {
  return SITE_REGISTRY[platformId] ?? null
}

export function isSiteAvailable(platformId: NovelPlatformId): boolean {
  return getSiteConfig(platformId) !== null
}