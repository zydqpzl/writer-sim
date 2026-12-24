/**
 * 平台生态纯计算辅助（P3-B1-B3a 从 v2 引擎原样提取）
 *
 * 本模块只承载与「身份结构」无关的纯计算：NPC 数值池、随机取值、
 * 风格日更/质量波动、单本作品的每日演化、榜单评分、互动文本与效果。
 *
 * 提取目的：让 v2 正式引擎与独立 v3 引擎共用同一套经营公式，
 * 避免长期维护两套会逐渐漂移的实现。
 *
 * 约束：
 * - v2 调用点保持原有随机调用顺序与默认 Math.random 语义；
 * - 不读取时间、存档、全局状态；
 * - 不修改传入对象。
 */

import { PLATFORMS } from '../data/platforms'
import {
  KUAIYUE_BOOK_TEMPLATES,
  KUAIYUE_PEN_NAMES,
  selectKuaiyueBookTemplate,
} from '../data/kuaiyueContent'
import {
  LVJIANG_BOOK_TEMPLATES,
  LVJIANG_PEN_NAMES,
  selectLvjiangBookTemplate,
} from '../data/lvjiangContent'
import {
  HEIMAO_BOOK_TEMPLATES,
  HEIMAO_PEN_NAMES,
  selectHeimaoBookTemplate,
} from '../data/heimaoContent'
import type {
  BoardType,
  NPCCreatorStyle,
  NpcBookSiteMeta,
  NovelPlatform,
  NovelPlatformId,
} from '../types/platform'
import type { NPCInteraction } from '../types/platform'

/* ============================================================
 * 基础工具
 * ============================================================ */

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n))
}

export function randomPick<T>(arr: readonly T[], rng: () => number = Math.random): T {
  return arr[Math.floor(rng() * arr.length)]
}

export function randomRange(
  min: number,
  max: number,
  rng: () => number = Math.random,
): number {
  return min + (max - min) * rng()
}

/* ============================================================
 * NPC 数据池
 * ============================================================ */

export const NPC_NAME_POOL: readonly string[] = [
  '疯狂触手',
  '键盘侠之王',
  '太监大魔王',
  '咸鱼写手',
  '日更两万',
  '剧情狂魔',
  '烂尾仙人',
  '爆更机器',
  '伏笔之神',
  '水文宗师',
  '南窗鸽子',
  '番茄刀客',
  '龙空战神',
  '扑街二十年',
  '一夜封神',
  '套路批发商',
  '反套路先锋',
  '刀尖舔糖',
  '读者之父',
  '断章狗',
]

export const NPC_BOOK_TITLES: Record<NPCCreatorStyle, readonly string[]> = {
  SPEED_RUN: [
    '开局签到十万个金手指',
    '我在修仙界送外卖',
    '重生之我在末日囤物资',
    '全民转职：我召唤师无敌',
  ],
  QUALITY_MONSTER: [
    '赛博朋克育儿经',
    '大魏宫廷起居注',
    '群星熄灭之时',
    '旧日支配者的退休生活',
  ],
  DRAMA_QUEEN: [
    '我的黑粉全是大佬',
    '对线三界：作者不服来战',
    '被挂炉后我成了顶流',
    '评论区逼宫：你们行你们上',
  ],
  SLACKER: [
    '摸鱼写手的成神之路',
    '三天打鱼两天晒网',
    '随缘更新：爱看看不看滚',
    '写不动了就太监',
  ],
  TURTLE: [
    '新书：这次绝对不鸽',
    '开局惊艳然后消失',
    '第三本了一定完本',
    '切书证道',
  ],
}

export const NPC_STYLES: readonly NPCCreatorStyle[] = [
  'SPEED_RUN',
  'QUALITY_MONSTER',
  'DRAMA_QUEEN',
  'SLACKER',
  'TURTLE',
]

/* ============================================================
 * 平台专属内容池
 * ============================================================ */

/** 一次抽取得到的作品素材；站点元数据随模板一起产出 */
interface PlatformTemplatePick {
  title: string
  categoryId: string
  synopsis: string
}

/**
 * 内容池登记：笔名池 + 模板池 + 排重选择器。
 *
 * 未登记的平台继续沿用 NPC_NAME_POOL 与按风格划分的 NPC_BOOK_TITLES。
 * 登记项只提供素材，随机语义完全一致：笔名一次取值、模板下标一次取值，
 * 排重由选择器在一次取值内确定性顺延完成。
 */
interface PlatformContentPool {
  readonly penNames: readonly string[]
  /** 模板总数：抽取下标用 rng() * 该数量，与直接取池长度等价 */
  readonly templateCount: number
  selectTemplate: (startIndex: number, activeTitles: readonly string[]) => PlatformTemplatePick
}

const PLATFORM_CONTENT_POOLS: Readonly<
  Partial<Record<NovelPlatformId, PlatformContentPool>>
> = {
  KUAIYUE: {
    penNames: KUAIYUE_PEN_NAMES,
    templateCount: KUAIYUE_BOOK_TEMPLATES.length,
    selectTemplate: selectKuaiyueBookTemplate,
  },
  LVJIANG: {
    penNames: LVJIANG_PEN_NAMES,
    templateCount: LVJIANG_BOOK_TEMPLATES.length,
    selectTemplate: selectLvjiangBookTemplate,
  },
  HEIMAO: {
    penNames: HEIMAO_PEN_NAMES,
    templateCount: HEIMAO_BOOK_TEMPLATES.length,
    selectTemplate: selectHeimaoBookTemplate,
  },
}

/* ============================================================
 * 新同行 / 新作品的随机属性
 * ============================================================ */

/** 一次新同行生成的随机结果；v2 拆成 NPCCreator，v3 拆成作者 + 作品 */
export interface NpcProfileRoll {
  style: NPCCreatorStyle
  name: string
  title: string
  hype: number
  wordCount: number
  quality: number
  commerciality: number
  memeValue: number
  readerRetention: number
  consecutiveDailyUpdates: number
  bookAgeDays: number
  /** 可选公开作品元数据；只有配置了内容池的平台（松果 / 南窗 / 黑猫）才会产出 */
  siteMeta?: NpcBookSiteMeta
}

/**
 * 按平台算法偏好掷出一名新同行（含其新书）。
 *
 * 随机调用顺序与 v2 generateNPC 完全一致：
 * 风格 → 三维基础值 → 笔名 → 书名 → 热度 → 字数 → 追读率 → 连续更新 → 书龄。
 *
 * S3-B1：松果改用专属笔名池与作品模板池。笔名与书名各自仍然只消耗
 * 一次随机数，排重由 selectKuaiyueBookTemplate 在一次取值内确定性顺延完成，
 * 因此随机数调用次数与顺序不变，其余平台内容池保持原样。
 * S4-B：南窗按同一方式接入专属笔名池与模板池（16 笔名 / 20 模板），
 * 随机调用次数、顺序与 ID 分配均不变；未配置内容池的平台继续沿用原书名池。
 * S5-B：黑猫文库同样登记专属内容池（16 笔名 / 24 模板），
 * 三站共用同一份内容池登记表，其余平台行为不变。
 */
export function rollNpcProfile(
  platformId: NovelPlatformId,
  rng: () => number = Math.random,
  activeTitles: readonly string[] = [],
): NpcProfileRoll {
  const style = randomPick(NPC_STYLES, rng)
  const platform = PLATFORMS[platformId]

  // 根据平台调整初始三维
  const baseQuality = randomRange(30, 70, rng)
  const baseCommerciality = randomRange(30, 80, rng)
  const baseMemeValue = randomRange(10, 60, rng)

  // 平台偏好会让 NPC 在该维度上有所偏向
  const quality = clamp(baseQuality + platform.algorithmFocus.quality * 30, 10, 95)
  const commerciality = clamp(
    baseCommerciality + platform.algorithmFocus.commerciality * 30,
    10,
    95,
  )
  const memeValue = clamp(baseMemeValue + platform.algorithmFocus.memeValue * 30, 5, 90)

  const pool = PLATFORM_CONTENT_POOLS[platformId]
  const name = pool ? randomPick(pool.penNames, rng) : randomPick(NPC_NAME_POOL, rng)
  // 一次随机取值：已配置内容池的平台按模板池下标抽取（排重在一次取值内完成），
  // 其余平台沿用按风格划分的书名池
  const template = pool
    ? pool.selectTemplate(Math.floor(rng() * pool.templateCount), activeTitles)
    : null
  const title = template ? template.title : randomPick(NPC_BOOK_TITLES[style], rng)

  return {
    style,
    name,
    title,
    hype: clamp(randomRange(10, 50, rng) + platform.newBookBoost * 30, 5, 80),
    wordCount: Math.floor(randomRange(10_000, 200_000, rng)),
    quality,
    commerciality,
    memeValue,
    readerRetention: randomRange(0.05, 0.35, rng),
    consecutiveDailyUpdates: Math.floor(randomRange(0, 30, rng)),
    bookAgeDays: Math.floor(randomRange(1, 60, rng)),
    ...(template
      ? { siteMeta: { categoryId: template.categoryId, synopsis: template.synopsis } }
      : {}),
  }
}

/* ============================================================
 * 单本作品的每日演化
 * ============================================================ */

export function getStyleDailyWords(
  style: NPCCreatorStyle,
  rng: () => number = Math.random,
): number {
  switch (style) {
    case 'SPEED_RUN':
      return randomRange(8_000, 25_000, rng)
    case 'QUALITY_MONSTER':
      return randomRange(2_000, 6_000, rng)
    case 'DRAMA_QUEEN':
      return randomRange(3_000, 10_000, rng)
    case 'SLACKER':
      return rng() < 0.25 ? 0 : randomRange(1_000, 5_000, rng)
    case 'TURTLE':
      return rng() < 0.4 ? 0 : randomRange(2_000, 8_000, rng)
  }
}

export function getStyleQualityDelta(
  style: NPCCreatorStyle,
  rng: () => number = Math.random,
): number {
  switch (style) {
    case 'SPEED_RUN':
      return randomRange(-2, 0.5, rng)
    case 'QUALITY_MONSTER':
      return randomRange(-0.5, 2, rng)
    case 'DRAMA_QUEEN':
      return randomRange(-1, 1, rng)
    case 'SLACKER':
      return randomRange(-1, 0.5, rng)
    case 'TURTLE':
      return randomRange(-1, 1, rng)
  }
}

/**
 * 参与单日演化的作品快照。
 *
 * 名称来自作者当前笔名、标题属于作品；其余全部是作品经营数值。
 * 作者关系、是否见过玩家等身份数据不参与本计算。
 */
export interface NpcWorkSnapshot {
  authorName: string
  title: string
  style: NPCCreatorStyle
  hype: number
  wordCount: number
  quality: number
  commerciality: number
  memeValue: number
  readerRetention: number
  consecutiveDailyUpdates: number
  bookAgeDays: number
}

/** 单日演化结果：outcome 表示状态是否发生完结/弃更转换 */
export interface NpcWorkStepResult {
  outcome: 'UPDATED' | 'COMPLETED' | 'ABANDONED'
  hype: number
  wordCount: number
  quality: number
  commerciality: number
  memeValue: number
  readerRetention: number
  consecutiveDailyUpdates: number
  bookAgeDays: number
  logs: string[]
}

/**
 * 演化一本 ACTIVE 作品的一天。
 *
 * 随机调用顺序与 v2 simulateNPCDaily 逐条对应，不额外增加或跳过随机数。
 */
export function simulateNpcWorkDay(
  work: NpcWorkSnapshot,
  platform: NovelPlatform,
  rng: () => number = Math.random,
): NpcWorkStepResult {
  const logs: string[] = []
  const next = {
    hype: work.hype,
    wordCount: work.wordCount,
    quality: work.quality,
    commerciality: work.commerciality,
    memeValue: work.memeValue,
    readerRetention: work.readerRetention,
    consecutiveDailyUpdates: work.consecutiveDailyUpdates,
    bookAgeDays: work.bookAgeDays,
  }

  // 不同风格更新量不同
  const dailyWords = getStyleDailyWords(work.style, rng)

  // 太监大魔王：数据不好直接切书
  if (
    work.style === 'TURTLE' &&
    next.bookAgeDays > 10 &&
    next.hype < 35 &&
    rng() < 0.15
  ) {
    next.consecutiveDailyUpdates = 0
    logs.push(
      `【${platform.name}】NPC 作者「${work.authorName}」的新书《${work.title}》数据不佳，已经太监切书。`,
    )
    return { outcome: 'ABANDONED', ...next, logs }
  }

  // 质量怪/咸鱼：数据好可能完结
  if (
    (work.style === 'QUALITY_MONSTER' || work.style === 'SLACKER') &&
    next.wordCount > 300_000 &&
    next.hype > 60 &&
    rng() < 0.05
  ) {
    logs.push(
      `【${platform.name}】NPC 作者「${work.authorName}」的《${work.title}》正式完结，读者在评论区排队撒花。`,
    )
    return { outcome: 'COMPLETED', ...next, logs }
  }

  // 正常更新
  next.wordCount += Math.floor(dailyWords)
  next.bookAgeDays += 1

  if (dailyWords > 0) {
    next.consecutiveDailyUpdates += 1
  } else {
    next.consecutiveDailyUpdates = 0
    next.readerRetention = clamp(next.readerRetention - 0.02, 0.01, 0.95)
  }

  // 质量波动
  next.quality = clamp(next.quality + getStyleQualityDelta(work.style, rng), 10, 98)
  next.commerciality = clamp(next.commerciality + randomRange(-1, 1.5, rng), 10, 98)
  next.memeValue = clamp(next.memeValue + randomRange(-1, 2, rng), 5, 95)

  // 热度自然衰减 + 更新带来的回升
  const decay = 0.92 + platform.algorithmFocus.hype * 0.05
  const updateBoost = dailyWords > 0 ? Math.min(5, dailyWords / 5000) : -2
  next.hype = clamp(next.hype * decay + updateBoost, 5, 98)

  // 追读率波动
  const retentionDelta =
    dailyWords > 0
      ? randomRange(-0.005, 0.015, rng)
      : randomRange(-0.03, -0.01, rng)
  next.readerRetention = clamp(next.readerRetention + retentionDelta, 0.01, 0.95)

  return { outcome: 'UPDATED', ...next, logs }
}

/* ============================================================
 * 榜单评分
 * ============================================================ */

/** 计算单本书的榜单分数（平台算法 + 榜单类型偏好） */
export function computeBookScore(
  platform: NovelPlatform,
  boardType: BoardType,
  quality: number,
  commerciality: number,
  memeValue: number,
  hype: number,
  readerRetention: number,
  wordCount: number,
  bookAgeDays: number,
): number {
  const af = platform.algorithmFocus

  // 基础算法分
  let score =
    quality * af.quality + commerciality * af.commerciality + memeValue * af.memeValue + hype * af.hype

  // 榜单类型加成
  switch (boardType) {
    case 'NEW_BOOK':
      // 新书榜偏好书龄短、有新书扶持的书
      score += platform.newBookBoost * 30
      score *= Math.max(0.3, 1 - bookAgeDays / 60)
      break
    case 'MONTHLY_TICKET':
      // 月票榜偏好追读高、更新稳定的书
      score += readerRetention * 40
      break
    case 'RECOMMEND':
      // 推荐榜偏好商业性和梗值
      score += commerciality * 0.2 + memeValue * 0.2
      break
    case 'READING':
      // 阅读榜偏好字数多、热度高的书
      score += Math.min(20, wordCount / 50_000)
      break
  }

  return score
}

/** 全部榜单类型，顺序固定为 v2 的结算顺序 */
export const PLATFORM_BOARD_TYPES: readonly BoardType[] = [
  'NEW_BOOK',
  'MONTHLY_TICKET',
  'RECOMMEND',
  'READING',
]

/* ============================================================
 * 互动文本与效果
 * ============================================================ */

export const CHAPTER_REC_TEXTS: readonly string[] = [
  '“兄弟，加个好友，明天互个章推？”',
  '“你这书节奏不错，我在章节末尾给你挂个推荐位。”',
  '“一起冲新书榜，互惠互利。”',
]

export const ROAST_TEXTS: readonly string[] = [
  '“最近冒出不少数据异常的‘新人’，懂的都懂。”',
  '“这书也能上榜，现在的榜单水分真大。”',
  '“写得不怎么样，营销倒是挺会。”',
]

export const PRAISE_TEXTS: readonly string[] = [
  '“这新人有点东西，老手看了都点头。”',
  '“难得一见的潜力股，先加个关注。”',
  '“这章写法很特别，继续保持。”',
]

export type InteractionType = Exclude<NPCInteraction['type'], 'IGNORE'>

/** 互动对玩家作品的效果常量；调用方每次必须复制成新对象 */
export const INTERACTION_EFFECTS: Record<InteractionType, NPCInteraction['effect']> = {
  CHAPTER_REC: { hype: 8, retention: 0.02, relationshipDelta: 10 },
  ROAST: { controversy: 12, relationshipDelta: -15 },
  PRAISE: { hype: 4, retention: 0.01, relationshipDelta: 5 },
}

export interface InteractionPlan {
  type: InteractionType
  text: string
  effect: NonNullable<NPCInteraction['effect']>
}

/**
 * 决定互动类型、文本与效果。
 *
 * 随机调用顺序与 v2 processNPCInteractions 一致：
 * 关系值 < -10 时短路不掷随机数。
 */
export function rollInteractionPlan(
  authorName: string,
  platformName: string,
  relationship: number,
  bestRank: number,
  rng: () => number = Math.random,
): InteractionPlan {
  let type: InteractionType = 'PRAISE'
  if (relationship < -10 || (bestRank <= 3 && rng() < 0.35)) {
    type = 'ROAST'
  } else if (relationship > 10 || rng() < 0.5) {
    type = 'CHAPTER_REC'
  }

  let text = ''
  switch (type) {
    case 'CHAPTER_REC':
      text = `【${platformName}】作者「${authorName}」主动私信你：${randomPick(CHAPTER_REC_TEXTS, rng)}`
      break
    case 'ROAST':
      text = `【${platformName}】大神「${authorName}」在论坛开帖：${randomPick(ROAST_TEXTS, rng)}`
      break
    case 'PRAISE':
      text = `【${platformName}】作者「${authorName}」在评论区公开 praise：${randomPick(PRAISE_TEXTS, rng)}`
      break
  }

  return { type, text, effect: { ...INTERACTION_EFFECTS[type] } }
}