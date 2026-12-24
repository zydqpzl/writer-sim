/**
 * 网文江湖 v3 候选结构：NPC 作者与作品独立拆分
 *
 * 本模块只描述「候选 v3 存档」的类型事实，不参与正式 GameState 与运行链。
 * 正式存档版本仍为 v2，v3 仅在迁移器、校验器与专项测试中使用。
 *
 * 拆分原则：
 * - 作者身份与单本作品独立：笔名、风格、关系属于作者；经营数值属于作品。
 * - 作品发表时的署名是快照（publishedPenName），作者日后改名不回写历史作品。
 * - 当前阶段每名作者最多一本 ACTIVE 作品，允许没有 ACTIVE 作品。
 * - 作者内部不保存第二份完整作品数组。
 */

import type {
  BoardType,
  NPCCreatorStatus,
  NPCCreatorStyle,
  NPCInteraction,
  NpcBookSiteMeta,
  NovelPlatformId,
  PlatformMemeTrend,
  PlatformRumor,
} from './platform'

/** v3 NPC 作者：仅身份与长期关系，不含作品经营数值 */
export interface NPCAuthor {
  /** 作者 ID，与作品 ID 命名空间独立 */
  id: string
  /** 当前笔名（属于作者，可随作者变化） */
  penName: string
  /** 创作风格 */
  style: NPCCreatorStyle
  /** 当前 ACTIVE 作品 ID；没有 ACTIVE 作品时必须为 null */
  activeBookId: string | null
  /** 与玩家的关系值（-100 ~ 100） */
  relationship: number
  /** 是否曾与玩家互动过 */
  hasMetPlayer: boolean
}

/** v3 NPC 作品：单本作品的经营数值，全部来自 v2 无损转换 */
export interface NPCBook {
  /** 作品 ID，使用 npcbook_ 独立命名空间 */
  id: string
  /** 所属作者 ID */
  authorId: string
  /** 发表平台（属于作品，不属于作者） */
  platformId: NovelPlatformId
  /** 发表时的署名快照 */
  publishedPenName: string
  /** 作品标题 */
  title: string
  /** 作品状态 */
  status: NPCCreatorStatus
  /** 当前热度（0-100） */
  hype: number
  /** 当前总字数 */
  wordCount: number
  /** 作品质量（0-100） */
  quality: number
  /** 商业性（0-100） */
  commerciality: number
  /** 梗值（0-100） */
  memeValue: number
  /** 追读率（0-1） */
  readerRetention: number
  /** 已连续更新天数 */
  consecutiveDailyUpdates: number
  /** 当前作品已连载天数 */
  bookAgeDays: number
  /**
   * 可选的公开作品元数据（S3-B1）：站点分类 ID + 简介。
   * 属于作品，不替代全局主题材；旧作品没有该字段时保持未分类。
   */
  siteMeta?: NpcBookSiteMeta
}

/** v3 榜单条目：npc 条目 id 指向 NPCBook.id，player 条目 id 保持 WriterProject.id */
export interface LeaderboardEntryV3 {
  type: 'player' | 'npc'
  id: string
  rank: number
  score: number
  title: string
  author: string
}

/** v3 单个榜单 */
export interface LeaderboardV3 {
  platformId: NovelPlatformId
  boardType: BoardType
  entries: LeaderboardEntryV3[]
  updatedDay: number
}

/**
 * 历史互动归属判定。
 * - AUTHOR：旧 npcId 在旧档中唯一，可无歧义映射到作者。
 * - AMBIGUOUS_DUPLICATE：旧 npcId 在旧档中重复，无法判定属于哪一条记录。
 * - DANGLING：旧 npcId 在旧档中不存在。
 */
export type InteractionAttributionV3 =
  | 'AUTHOR'
  | 'AMBIGUOUS_DUPLICATE'
  | 'DANGLING'

/** 作品级引用：仅在确有无歧义作品归属时使用 */
export interface BookRefV3 {
  /** 被引用的 NPC 作品 ID */
  bookId: string
}

/**
 * 互动中的 bookRef 语义（本轮固定为“发起互动一方自己的 NPC 作品”）：
 * - 它不指向玩家作品；玩家作品仍由榜单 player 条目引用。
 * - attribution 为 AUTHOR 时，被引用作品必须属于该 authorId。
 * - attribution 未归属（DANGLING / AMBIGUOUS_DUPLICATE）时禁止携带 bookRef：
 *   作品一定有真实作者，允许未归属互动挂靠作品会形成间接身份归属。
 * - bookRef 因此是可选项，旧互动不补造作品引用。
 */

/**
 * v3 互动记录。
 *
 * 原始 id、npcId、npcName、text、effect 全部原样保留；
 * authorId 为 null 表示未归属，attribution 说明原因。
 */
export interface NPCInteractionV3 {
  id: string
  day: number
  platformId: NovelPlatformId
  /** 旧档 NPC 编号，永远保留原始值 */
  npcId: string
  /** 当时的作者名称快照 */
  npcName: string
  type: Exclude<NPCInteraction['type'], 'IGNORE'>
  text: string
  /** 当时已生效的效果快照，不重新结算 */
  effect?: NPCInteraction['effect']
  /** 可无歧义归属时的作者 ID，否则为 null */
  authorId: string | null
  /** 归属判定结果 */
  attribution: InteractionAttributionV3
  /** 可选的特定作品引用；本轮迁移不写入 */
  bookRef?: BookRefV3
}

/**
 * 历史榜单转入只读快照的确定性原因。
 * - AMBIGUOUS_NPC_ENTRY：榜单含重号或无法无歧义确认的 NPC 条目。
 * - INVALID_ENTRY_TYPE：条目类型既不是 player 也不是 npc。
 * - DUPLICATE_LIVE_BOARD：v2 旧档本就存在同平台同类型的重复实时榜单，
 *   首份保留为实时榜单，其余按原顺序转入快照，保证无损且不静默覆盖。
 */
export type LegacyLeaderboardReasonV3 =
  | 'AMBIGUOUS_NPC_ENTRY'
  | 'INVALID_ENTRY_TYPE'
  | 'DUPLICATE_LIVE_BOARD'

/**
 * 异常榜单的只读历史快照。
 *
 * 原始 v2 榜单完整保存在 raw 中，不进入正常运行引用；
 * 允许与同平台同类型的实时榜单并存（例如第 7 天异常、第 8 天重建）。
 * 后续 B3 需按作者/作品重新计算当前榜单。
 */
export interface LegacyLeaderboardSnapshotV3 {
  platformId: NovelPlatformId
  boardType: BoardType
  updatedDay: number
  /** 转入快照的确定性原因 */
  reason: LegacyLeaderboardReasonV3
  /** 原始榜单只读快照 */
  raw: {
    platformId: NovelPlatformId
    boardType: BoardType
    updatedDay: number
    entries: Array<{
      type: 'player' | 'npc'
      id: string
      rank: number
      score: number
      title: string
      author: string
    }>
  }
}

/** v3 平台生态状态 */
export interface PlatformEcosystemStateV3 {
  /** NPC 作者 */
  authors: NPCAuthor[]
  /** NPC 作品 */
  books: NPCBook[]
  /** 当前有效榜单（npc 条目引用作品 ID） */
  leaderboards: LeaderboardV3[]
  /** 互动记录（含归属判定） */
  interactions: NPCInteractionV3[]
  /** 传闻：只有文本来源时保留原始信息 */
  rumors: PlatformRumor[]
  /** 梗趋势 */
  memeTrends: PlatformMemeTrend[]
  /** 无法安全重建的异常榜单只读快照 */
  legacyLeaderboards: LegacyLeaderboardSnapshotV3[]
}