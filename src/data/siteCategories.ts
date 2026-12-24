// S3-B1：站点分类定义（数据层）
//
// 分类同时被「NPC 内容生成」「存档校验」「网站展示」引用，
// 因此放在数据层，避免引擎反向依赖 UI 组件。
//
// 本轮只建立站点展示分类与引擎六题材的最小映射，
// 不修改全局题材枚举，也不实现完整十五类迁移。
//
// S4-A：新增南窗文学城五类题材入口。每个平台的分类各自独立，
// 分类 ID 不得跨平台混用（校验在 S4-B 起按作品所属平台执行）。

import type { MainGenre } from '../types/career'
import type { NpcBookSiteMeta, NovelPlatformId } from '../types/platform'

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

/**
 * 南窗文学城五类题材入口（S4-A）。
 *
 * 行业设定中的另外两个入口不在本轮范围：
 * - 中短篇小说属于作品形式维度，不是题材，且不按当前字数推断篇幅；
 * - 书评与专栏属于社区内容维度，不是小说分类。
 * 两者都不建立无功能的交互入口。
 *
 * 题材映射口径：
 * - 「都市现代」与「现实人生」都覆盖引擎的 URBAN，二者无法由现有字段区分，
 *   因此玩家都市作品保持未分类（由分组逻辑的歧义判定自动落到「全部作品」），
 *   不做主观猜测；
 * - 悬疑 → 悬疑推理、历史 → 古代故事、玄幻与科幻 → 幻想世界；
 * - 游戏竞技等南窗没有对应入口的题材同样保持未分类。
 */
export const LVJIANG_SITE_CATEGORIES: readonly SiteCategoryDef[] = [
  { id: 'lv-urban', name: '都市现代', genres: ['URBAN'] },
  { id: 'lv-realism', name: '现实人生', genres: ['URBAN'] },
  { id: 'lv-mystery', name: '悬疑推理', genres: ['SUSPENSE'] },
  { id: 'lv-ancient', name: '古代故事', genres: ['HISTORY'] },
  { id: 'lv-fantasy', name: '幻想世界', genres: ['XUANHUAN', 'SCI_FI'] },
]

/**
 * 黑猫文库十类题材入口（S5-A）。
 *
 * 行业设定里黑猫长期保留十二类及其历史顺序，本轮只实装前十类：
 * - 「中短篇小说」属于作品形式维度，不是题材；
 * - 「散文杂谈」可能涉及非小说与社区内容。
 * 两者状态为暂缓，不建立无功能的交互入口，因此这里不产生分类 ID。
 *
 * 题材映射口径：
 * - 「玄幻异能」与「奇幻魔法」都覆盖引擎的 XUANHUAN，「都市社会」与「青春言情」
 *   都覆盖 URBAN，「侦探推理」与「恐怖惊悚」都覆盖 SUSPENSE：三类存在多个对应
 *   分类，玩家作品保持未分类（由分组逻辑的歧义判定落到「全部作品」），不擅自选择；
 * - HISTORY / GAME / SCI_FI 各自只对应一个分类，可可靠映射；
 * - 武侠仙侠当前没有对应引擎题材，只承接 NPC 作品自身保存的分类 ID。
 */
export const HEIMAO_SITE_CATEGORIES: readonly SiteCategoryDef[] = [
  { id: 'hm-xuanhuan', name: '玄幻异能', genres: ['XUANHUAN'] },
  { id: 'hm-magic', name: '奇幻魔法', genres: ['XUANHUAN'] },
  { id: 'hm-wuxia', name: '武侠仙侠', genres: [] },
  { id: 'hm-urban', name: '都市社会', genres: ['URBAN'] },
  { id: 'hm-youth', name: '青春言情', genres: ['URBAN'] },
  { id: 'hm-history', name: '历史军事', genres: ['HISTORY'] },
  { id: 'hm-gaming', name: '游戏竞技', genres: ['GAME'] },
  { id: 'hm-scifi', name: '科幻未来', genres: ['SCI_FI'] },
  { id: 'hm-detective', name: '侦探推理', genres: ['SUSPENSE'] },
  { id: 'hm-horror', name: '恐怖惊悚', genres: ['SUSPENSE'] },
]

/** 已登记的站点分类表：按平台隔离，分类 ID 不跨平台共用 */
export const SITE_CATEGORIES: Readonly<
  Partial<Record<NovelPlatformId, readonly SiteCategoryDef[]>>
> = {
  KUAIYUE: KUAIYUE_SITE_CATEGORIES,
  LVJIANG: LVJIANG_SITE_CATEGORIES,
  HEIMAO: HEIMAO_SITE_CATEGORIES,
}

const CATEGORY_INDEX = new Map<string, Map<string, SiteCategoryDef>>(
  Object.entries(SITE_CATEGORIES).map(([platformId, categories]) => [
    platformId,
    new Map((categories ?? []).map((category) => [category.id, category] as const)),
  ]),
)

/** 某站点的分类顺序；未登记分类的站点返回空数组 */
export function getSiteCategories(platformId: NovelPlatformId): readonly SiteCategoryDef[] {
  return SITE_CATEGORIES[platformId] ?? []
}

/** 某分类 ID 是否属于该平台（跨平台 ID 一律不合法） */
export function isSiteCategoryIdForPlatform(
  platformId: NovelPlatformId,
  value: unknown,
): value is string {
  return typeof value === 'string' && (CATEGORY_INDEX.get(platformId)?.has(value) ?? false)
}

/** 取该平台某分类的定义；不属于该平台时返回 undefined */
export function getSiteCategoryDef(
  platformId: NovelPlatformId,
  id: string,
): SiteCategoryDef | undefined {
  return CATEGORY_INDEX.get(platformId)?.get(id)
}

/** 取该平台某分类的展示名；不属于该平台时返回 undefined */
export function getSiteCategoryName(
  platformId: NovelPlatformId,
  id: string,
): string | undefined {
  return getSiteCategoryDef(platformId, id)?.name
}

export function isKuaiyueSiteCategoryId(value: unknown): value is string {
  return isSiteCategoryIdForPlatform('KUAIYUE', value)
}

export function getKuaiyueSiteCategory(id: string): SiteCategoryDef | undefined {
  return getSiteCategoryDef('KUAIYUE', id)
}

export function getKuaiyueCategoryName(id: string): string | undefined {
  return getSiteCategoryName('KUAIYUE', id)
}

/**
 * 校验作品级可选公开元数据。
 *
 * 只接受「属于该作品平台已知分类的 ID + 非空简介」的对象；
 * 松果作品不能使用南窗分类 ID，反之亦然。
 * 旧作品没有该字段时返回 false（保持未分类），不做任何猜测补写。
 */
export function isValidNpcSiteMeta(
  value: unknown,
  platformId: NovelPlatformId,
): value is NpcBookSiteMeta {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const meta = value as Record<string, unknown>
  return (
    isSiteCategoryIdForPlatform(platformId, meta.categoryId) &&
    typeof meta.synopsis === 'string' &&
    meta.synopsis.trim().length > 0
  )
}

/** 迁移用：合法时返回新对象副本，非法或缺失时返回 undefined（不阻断旧档加载） */
export function copyNpcSiteMeta(
  value: unknown,
  platformId: NovelPlatformId,
): NpcBookSiteMeta | undefined {
  if (!isValidNpcSiteMeta(value, platformId)) return undefined
  return { categoryId: value.categoryId, synopsis: value.synopsis }
}