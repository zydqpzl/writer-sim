/**
 * P3-B1-B3b：平台生态只读展示适配层
 *
 * 目标：让公开网站与游戏内生态面板同时读取 v2（NPCCreator）与 v3
 * （NPCAuthor / NPCBook / LeaderboardV3 / NPCInteractionV3 / legacyLeaderboards）
 * 的生态数据，且不产生第二套权威数据。
 *
 * 硬约束：
 * - 纯函数：不读写存档、不迁移、不模拟、不消耗随机数；
 * - 不修改传入数据（只读遍历，输出全部是新对象）；
 * - 不为多作品作者重新合并成一条 NPCCreator；
 * - 不通过笔名、书名或数组位置推断实体关联，只用真实实体 ID；
 * - 同一份数据重复渲染得到完全相同的展示键。
 */

import type { CareerProject, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type {
  BoardType,
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NPCCreatorStatus,
  NPCCreatorStyle,
  NpcBookSiteMeta,
  NPCInteraction,
  NovelPlatformId,
  PlatformMemeTrend,
  PlatformRumor,
} from '../../types/platform'
import type {
  InteractionAttributionV3,
  LegacyLeaderboardReasonV3,
  NPCInteractionV3,
  PlatformEcosystemStateV3,
} from '../../types/platformV3'
import { hasCommercialDistribution } from '../../engine/commercialEligibility'

/* ============================================================
 * 展示数据来源：v2 / v3 明确区分
 * ============================================================ */

/** v2 来源：沿用现有 GameState.platformEcosystem */
export interface PlatformShowcaseSourceV2 {
  readonly kind: 'v2'
  readonly npcs: readonly NPCCreator[]
  readonly leaderboards: readonly Leaderboard[]
  readonly interactions: readonly NPCInteraction[]
  readonly memeTrends: readonly PlatformMemeTrend[]
  readonly rumors: readonly PlatformRumor[]
}

/** v3 来源：独立作者 / 作品 / 榜单 / 互动 / 历史快照 */
export interface PlatformShowcaseSourceV3 {
  readonly kind: 'v3'
  readonly ecosystem: PlatformEcosystemStateV3
}

export type PlatformShowcaseSource =
  | PlatformShowcaseSourceV2
  | PlatformShowcaseSourceV3

/** v2 展示来源工厂：只做浅层只读视图，不复制、不改写、不校验存档 */
export function createShowcaseSourceV2(
  input: Partial<Omit<PlatformShowcaseSourceV2, 'kind'>>,
): PlatformShowcaseSourceV2 {
  return {
    kind: 'v2',
    npcs: input.npcs ?? [],
    leaderboards: input.leaderboards ?? [],
    interactions: input.interactions ?? [],
    memeTrends: input.memeTrends ?? [],
    rumors: input.rumors ?? [],
  }
}

/** v3 展示来源工厂：直接引用传入生态，不做规范化或补造 */
export function createShowcaseSourceV3(
  ecosystem: PlatformEcosystemStateV3,
): PlatformShowcaseSourceV3 {
  return { kind: 'v3', ecosystem }
}

/* ============================================================
 * 展示模型
 * ============================================================ */

/** 实体类型前缀，保证玩家项目与 NPC 作品即使同 ID 也不互相覆盖 */
export type ShowcaseEntityType = 'player' | 'npc'

/** 读者端公开作品条目：只含公开字段，不含任何内部经营指标 */
export interface ShowcaseShelfBook {
  /** 渲染键：`project-<id>` / `npc-<id>`，歧义编号追加 `#序号` */
  key: string
  entityType: ShowcaseEntityType
  /** 正式实体 ID，不与展示键混用 */
  entityId: string
  title: string
  author: string
  wordCount: number
  statusLabel: string
  /** 作品简介：玩家作品取 publication.synopsis，NPC 作品取保存的 siteMeta.synopsis */
  synopsis?: string
  /** 站点分类 ID：只来自作品自身保存的分类，不按书名或题材猜测 */
  categoryId?: string
  chapterCount?: number
  lastUpdatedDay?: number
  isMine: boolean
}

/** 榜单条目：保留引擎给出的 rank / score / title，另加渲染键 */
export interface ShowcaseRankEntry {
  key: string
  type: ShowcaseEntityType
  id: string
  rank: number
  score: number
  title: string
  author: string
}

export interface ShowcaseBoard {
  key: string
  platformId: NovelPlatformId
  boardType: BoardType
  updatedDay: number
  entries: ShowcaseRankEntry[]
}

/** 站内动态 */
export interface ShowcaseRumor {
  key: string
  id: string
  day: number
  platformId: NovelPlatformId
  text: string
  involvesPlayer: boolean
}

/** 生态面板的同行作品行：作者信息与作品信息分开承载 */
export interface ShowcaseWorkRow {
  key: string
  entityType: ShowcaseEntityType
  entityId: string
  platformId: NovelPlatformId
  /** 作品名（来自作品数据） */
  title: string
  /** 作者当前笔名；作者无法确认时为 null，不用署名顶替 */
  authorPenName: string | null
  /** 作者创作风格；作者无法确认时为 null */
  authorStyle: NPCCreatorStyle | null
  /** 所属作者 ID；未确认时为 null */
  authorId: string | null
  /** 作品状态（来自作品数据） */
  status: NPCCreatorStatus
  hype: number
  wordCount: number
}

/** 互动行：v2 无归属判定，v3 明确区分 AUTHOR / 未归属 */
export interface ShowcaseInteractionRow {
  key: string
  id: string
  day: number
  platformId: NovelPlatformId
  npcName: string
  type: NPCInteraction['type']
  text: string
  /** null 表示该来源未提供归属判定（v2） */
  attribution: InteractionAttributionV3 | null
  /** v3 未归属互动（DANGLING / AMBIGUOUS_DUPLICATE）需要展示标记 */
  unattributed: boolean
  authorId: string | null
}

export interface ShowcaseMemeRow {
  key: string
  memeId: string
  memeName: string
  originBookTitle: string
  heat: number
  references: number
  platformId: NovelPlatformId
}

export interface ShowcaseLegacyEntry {
  key: string
  type: ShowcaseEntityType
  id: string
  rank: number
  score: number
  title: string
  author: string
}

/** 迁移保留的历史榜单快照：只读、与实时榜单分开、不参与公开实时榜单 */
export interface ShowcaseLegacyBoard {
  key: string
  platformId: NovelPlatformId
  boardType: BoardType
  updatedDay: number
  reason: LegacyLeaderboardReasonV3
  reasonLabel: string
  entries: ShowcaseLegacyEntry[]
}

/** 历史快照原因的中文展示 */
export const LEGACY_REASON_LABELS: Record<LegacyLeaderboardReasonV3, string> = {
  AMBIGUOUS_NPC_ENTRY: '旧榜单含无法确认的条目',
  INVALID_ENTRY_TYPE: '旧榜单条目类型异常',
  DUPLICATE_LIVE_BOARD: '旧存档重复榜单',
}

/* ============================================================
 * 公开状态口径（与 P3-A 保持一致）
 * ============================================================ */

/** 只有连载中与停更的 NPC 作品进入公开书架 */
export const PUBLIC_NPC_STATUSES: readonly NPCCreatorStatus[] = ['ACTIVE', 'HIATUS']

export const NPC_STATUS_LABEL: Record<NPCCreatorStatus, string> = {
  ACTIVE: '连载中',
  HIATUS: '停更中',
  COMPLETED: '已完结',
  ABANDONED: '已太监',
}

/** 玩家作品只有真正上架后才对外公开；上架标记以引擎的 dayLaunched 为准 */
const PUBLIC_PLAYER_STAGES: readonly WriterProject['stage'][] = [
  'LAUNCHED',
  'SERIALIZING',
  'COMPLETED',
]

const PLAYER_STATUS_LABEL: Record<string, string> = {
  LAUNCHED: '连载中',
  SERIALIZING: '连载中',
  COMPLETED: '已完结',
}

/**
 * 是否已在读者端公开（未上架项目、已太监项目均不公开）。
 *
 * 这是「已上架」这一传统信号，仍用于公开目录；S3-B2 起推荐与榜单候选
 * 改由 `hasCommercialDistribution` 判定，免费广告作品签约后即可获得资格。
 */
export function isPubliclyLaunched(project: WriterProject): boolean {
  return (
    project.dayLaunched !== undefined &&
    PUBLIC_PLAYER_STAGES.includes(project.stage)
  )
}

/* ============================================================
 * 内部：实体计数与键
 * ============================================================ */

function countIds(ids: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1)
  return counts
}

/**
 * 展示键中的实体编号转义：只转义键分隔符 `#`。
 *
 * 真实实体编号允许包含 `#`、数字及其他分隔符（不重编号、不删除），
 * 而重复编号需要追加 `#序号`。若不转义，真实编号 `x#1` 会与重复编号 `x` 的
 * 第一条第 `npc-x#1` 展示键碰撞，因此编号内的 `#` 一律写成 `##`：
 * 展示键里未被转义的 `#` 只可能来自「序号」段，两类编号永不互撞。
 */
function encodeKeyId(id: string): string {
  return id.replace(/#/g, '##')
}

/** 展示键；同一 ID 重复出现时全部追加序号，避免歧义编号被首次匹配命中 */
function shelfKeyOf(
  prefix: 'project' | 'npc',
  id: string,
  ordinal: number,
  duplicated: boolean,
): string {
  const encoded = encodeKeyId(id)
  return duplicated ? `${prefix}-${encoded}#${ordinal}` : `${prefix}-${encoded}`
}

/**
 * 世界范围内的出现序号：按来源数组下标顺序计算，与后续「是否公开 / 是否本站」的
 * 筛选完全无关。
 *
 * 若序号按筛选后的子集重新计数，同一作品在「公开目录（含免费连载）」与
 * 「推荐候选（仅已上架）」两个集合里会得到不同展示键，从榜单跳到详情会指错作品。
 * 序号改为世界范围固定后，同一条作品在任意展示集合中的渲染键完全一致。
 */
function collectStableOrdinals(ids: readonly string[]): number[] {
  const seen = new Map<string, number>()
  return ids.map((id) => {
    const ordinal = (seen.get(id) ?? 0) + 1
    seen.set(id, ordinal)
    return ordinal
  })
}

/**
 * 榜单条目的实体引用键：只用「条目类型 + 真实实体 ID」，不使用展示键。
 *
 * 展示键带有重复序号，不能反过来当实体引用使用；
 * 反查时只有「世界范围内唯一」的实体才会被登记，歧义编号不建立链接。
 */
function entityRefKeyOf(type: ShowcaseEntityType, id: string): string {
  return `${type}-${encodeKeyId(id)}`
}

/** 榜单条目对应的公开作品键（与公开书架键规则一致，仅用于唯一实体的反查） */
function publicBookKeyOf(entry: ShowcaseRankEntry): string {
  return entityRefKeyOf(entry.type, entry.id)
}

/**
 * 公开作品反查索引：以「类型 + 真实实体 ID」为键。
 *
 * 同一类型下出现重复编号（含跨平台）时该编号整体视为歧义并移除，
 * 绝不保留首次匹配，也不会把展示键当作实体引用。
 */
function buildPublicBookRefIndex(
  books: readonly ShowcaseShelfBook[],
): Map<string, ShowcaseShelfBook> {
  const index = new Map<string, ShowcaseShelfBook>()
  const ambiguous = new Set<string>()
  for (const book of books) {
    const ref = entityRefKeyOf(book.entityType, book.entityId)
    if (index.has(ref)) {
      ambiguous.add(ref)
      continue
    }
    index.set(ref, book)
  }
  for (const ref of ambiguous) index.delete(ref)
  return index
}

/* ============================================================
 * 内部：把 v2 / v3 归一成同一份只读视图
 * ============================================================ */

interface NpcWorkView {
  id: string
  platformId: NovelPlatformId
  title: string
  /** 作品发表署名 */
  publishedPenName: string
  /** 作者当前笔名（作者无法确认时为 null） */
  authorPenName: string | null
  authorStyle: NPCCreatorStyle | null
  authorId: string | null
  status: NPCCreatorStatus
  hype: number
  wordCount: number
  /** 作品级可选公开元数据（S3-B1）；旧作品没有该字段时为 undefined */
  siteMeta?: NpcBookSiteMeta
}

/**
 * 作者索引：重复作者编号视为歧义，映射为 null，绝不取首次匹配。
 */
function collectAuthorsV3(
  ecosystem: PlatformEcosystemStateV3,
): Map<string, { id: string; penName: string; style: NPCCreatorStyle } | null> {
  const counts = countIds(ecosystem.authors.map((author) => author.id))
  const result = new Map<
    string,
    { id: string; penName: string; style: NPCCreatorStyle } | null
  >()
  for (const author of ecosystem.authors) {
    if ((counts.get(author.id) ?? 0) > 1) {
      if (!result.has(author.id)) result.set(author.id, null)
      continue
    }
    result.set(author.id, {
      id: author.id,
      penName: author.penName,
      style: author.style,
    })
  }
  return result
}

/** 归一化 NPC 作品视图；顺序与来源数组一致，不做排序 */
function collectNpcWorks(source: PlatformShowcaseSource): NpcWorkView[] {
  if (source.kind === 'v2') {
    return source.npcs.map((npc) => ({
      id: npc.id,
      platformId: npc.platformId,
      title: npc.currentBookTitle,
      publishedPenName: npc.name,
      authorPenName: npc.name,
      authorStyle: npc.style,
      authorId: npc.id,
      status: npc.status,
      hype: npc.hype,
      wordCount: npc.wordCount,
      ...(npc.siteMeta ? { siteMeta: npc.siteMeta } : {}),
    }))
  }

  const authors = collectAuthorsV3(source.ecosystem)
  return source.ecosystem.books.map((book) => {
    const author = authors.get(book.authorId) ?? null
    return {
      id: book.id,
      platformId: book.platformId,
      title: book.title,
      publishedPenName: book.publishedPenName,
      authorPenName: author?.penName ?? null,
      authorStyle: author?.style ?? null,
      authorId: author?.id ?? null,
      status: book.status,
      hype: book.hype,
      wordCount: book.wordCount,
      ...(book.siteMeta ? { siteMeta: book.siteMeta } : {}),
    }
  })
}

interface RawBoardView {
  platformId: NovelPlatformId
  boardType: BoardType
  updatedDay: number
  entries: readonly LeaderboardEntry[]
}

/** 实时榜单：v2 与 v3 的条目结构一致，npc 条目分别指向 NPC ID 与 NPCBook.id */
function collectRawBoards(source: PlatformShowcaseSource): RawBoardView[] {
  if (source.kind === 'v2') {
    return source.leaderboards.map((board) => ({
      platformId: board.platformId,
      boardType: board.boardType,
      updatedDay: board.updatedDay,
      entries: board.entries,
    }))
  }
  return source.ecosystem.leaderboards.map((board) => ({
    platformId: board.platformId,
    boardType: board.boardType,
    updatedDay: board.updatedDay,
    entries: board.entries,
  }))
}

/** v3 作品发表署名索引：重复作品编号视为歧义（null），不使用首次匹配 */
function collectPublishedPenNamesV3(
  ecosystem: PlatformEcosystemStateV3,
): Map<string, string | null> {
  const counts = countIds(ecosystem.books.map((book) => book.id))
  const result = new Map<string, string | null>()
  for (const book of ecosystem.books) {
    if ((counts.get(book.id) ?? 0) > 1) {
      if (!result.has(book.id)) result.set(book.id, null)
      continue
    }
    result.set(book.id, book.publishedPenName)
  }
  return result
}

/* ============================================================
 * 公开书架
 * ============================================================ */

/**
 * 整理某平台的公开作品：玩家已上架作品在前，NPC 连载/停更作品在后，
 * 各自按字数降序（同字数保持来源顺序）。
 * 内部 quality / commerciality / memeValue / hype 一律不外泄。
 */
export function getShowcaseShelfBooks(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  projects: readonly CareerProject[],
  includeFreeSerials = false,
): ShowcaseShelfBook[] {
  const writerProjects = projects.filter(isWriterProject)
  const platformProjects = writerProjects.filter(
    (project) => project.platformId === platformId,
  )
  // 唯一性判定在世界范围（全部玩家项目 / 全部 NPC 作品，含跨平台与未公开），
  // 不能先按平台筛选再计数，否则跨平台的重复编号会被误判为唯一。
  const projectCounts = countIds(writerProjects.map((project) => project.id))
  // 序号同样在世界范围固定：同一作品在任何展示集合中的展示键都不变
  const worldProjectOrdinals = collectStableOrdinals(
    writerProjects.map((project) => project.id),
  )
  const projectOrdinalByIdentity = new Map<WriterProject, number>()
  writerProjects.forEach((project, index) => {
    projectOrdinalByIdentity.set(project, worldProjectOrdinals[index])
  })

  const mine: ShowcaseShelfBook[] = platformProjects
    .filter((project) => {
      if (includeFreeSerials) {
        // 公开目录：已上架作品 + 符合公开条件的免费连载（含未签约）
        return isPubliclyLaunched(project) || (
          project.publication?.firstPublishedDay !== undefined && project.totalChapters > 0
        )
      }
      // 推荐与榜单候选：S3-B2 起免费广告作品按公共商业分发资格判定，
      // 未签约的公开作品只进公开目录，不获得商业候选资格。
      return hasCommercialDistribution(project)
    })
    .map((project) => {
      return {
        key: shelfKeyOf(
          'project',
          project.id,
          projectOrdinalByIdentity.get(project) ?? 1,
          (projectCounts.get(project.id) ?? 0) > 1,
        ),
        entityType: 'player' as const,
        entityId: project.id,
        title: project.title,
        author: project.penName,
        wordCount: project.wordCount,
        statusLabel: project.stage === 'ABANDONED' ? '已停更' : PLAYER_STATUS_LABEL[project.stage] ?? '连载中',
        synopsis: project.publication?.synopsis,
        chapterCount: project.totalChapters,
        lastUpdatedDay: project.lastUpdatedDay,
        isMine: true,
      }
    })
    .sort((a, b) => b.wordCount - a.wordCount)

  const allWorks = collectNpcWorks(source)
  // 同行作品编号同样在世界范围内判定唯一性（含其他平台与已完结作品）
  const workCounts = countIds(allWorks.map((work) => work.id))
  // 序号按世界范围（全部平台、全部状态）固定，先筛选再计数会让同一作品换键
  const worldWorkOrdinals = collectStableOrdinals(allWorks.map((work) => work.id))

  const others: ShowcaseShelfBook[] = allWorks
    .map((work, index) => ({ work, ordinal: worldWorkOrdinals[index] }))
    .filter(
      ({ work }) =>
        work.platformId === platformId &&
        PUBLIC_NPC_STATUSES.includes(work.status),
    )
    .map(({ work, ordinal }) => {
      return {
        key: shelfKeyOf(
          'npc',
          work.id,
          ordinal,
          (workCounts.get(work.id) ?? 0) > 1,
        ),
        entityType: 'npc' as const,
        entityId: work.id,
        title: work.title,
        author: work.publishedPenName,
        wordCount: work.wordCount,
        statusLabel: NPC_STATUS_LABEL[work.status],
        // 旧作品没有 siteMeta 时不补造题材与简介，保持未分类
        ...(work.siteMeta
          ? {
              categoryId: work.siteMeta.categoryId,
              synopsis: work.siteMeta.synopsis,
            }
          : {}),
        isMine: false,
      }
    })
    .sort((a, b) => b.wordCount - a.wordCount)

  return [...mine, ...others]
}

/* ============================================================
 * 实时榜单
 * ============================================================ */

export interface ShowcaseBoardOptions {
  /**
   * 提供时按公开作品集合过滤条目（公开网站）；
   * 不提供时原样展示全部条目（游戏内生态面板）。
   */
  publicBooks?: readonly ShowcaseShelfBook[]
  /** 提供时按该顺序挑选榜单类型（网站固定展示顺序）；不提供时保持引擎顺序 */
  order?: readonly BoardType[]
  /**
   * 全部玩家项目（含未上架、非本站、已完结）。
   *
   * 提供时用于在世界范围内判定玩家侧编号唯一性：跨平台重复编号不建立作品链接。
   * 不提供时退化为「公开作品内部去重」，不会凭空建立链接。
   */
  projects?: readonly CareerProject[]
}

/** 世界范围内出现多次的实体编号（按实体域分别统计，不按平台筛选） */
interface ShowcaseEntityAmbiguity {
  npcBookIds: ReadonlySet<string>
  projectIds: ReadonlySet<string>
}

function collectDuplicatedIds(ids: readonly string[]): Set<string> {
  const duplicated = new Set<string>()
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) duplicated.add(id)
    seen.add(id)
  }
  return duplicated
}

function collectEntityAmbiguity(
  source: PlatformShowcaseSource,
  projects: readonly CareerProject[] | undefined,
): ShowcaseEntityAmbiguity {
  return {
    npcBookIds: collectDuplicatedIds(
      collectNpcWorks(source).map((work) => work.id),
    ),
    projectIds: collectDuplicatedIds(
      (projects ?? []).filter(isWriterProject).map((project) => project.id),
    ),
  }
}

/**
 * 取某平台实时榜单的展示视图。
 *
 * - 保留引擎给出的顺序、rank、score 与标题，过滤后不重排、不重编号；
 * - 玩家条目按 WriterProject.id 解析，NPC 条目按 NPC ID（v2）/ NPCBook.id（v3）解析；
 * - 条目与作品的关联只看条目类型 + 真实实体 ID，歧义编号不建立关联；
 * - v3 NPC 条目作者展示使用作品发表署名 publishedPenName。
 */
export function getShowcaseBoards(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  options: ShowcaseBoardOptions = {},
): ShowcaseBoard[] {
  const rawBoards = collectRawBoards(source).filter(
    (board) => board.platformId === platformId,
  )
  const selected = options.order
    ? options.order
        .map((boardType) =>
          rawBoards.find((board) => board.boardType === boardType),
        )
        .filter((board): board is RawBoardView => !!board)
    : rawBoards

  const publicBooks = options.publicBooks
    ? buildPublicBookRefIndex(options.publicBooks)
    : null
  const ambiguity = publicBooks
    ? collectEntityAmbiguity(source, options.projects)
    : null
  const publishedPenNames =
    source.kind === 'v3'
      ? collectPublishedPenNamesV3(source.ecosystem)
      : null

  const boardOrdinals = new Map<BoardType, number>()

  return selected.map((board) => {
    const boardOrdinal = (boardOrdinals.get(board.boardType) ?? 0) + 1
    boardOrdinals.set(board.boardType, boardOrdinal)
    const boardKey = `board-${platformId}-${board.boardType}-${boardOrdinal}`

    const entryOrdinals = new Map<string, number>()
    const entries: ShowcaseRankEntry[] = []

    for (const entry of board.entries) {
      const idKey = `${entry.type}-${encodeKeyId(entry.id)}`
      const entryOrdinal = (entryOrdinals.get(idKey) ?? 0) + 1
      entryOrdinals.set(idKey, entryOrdinal)

      const row: ShowcaseRankEntry = {
        key: `${boardKey}-${idKey}-${entryOrdinal}`,
        type: entry.type,
        id: entry.id,
        rank: entry.rank,
        score: entry.score,
        title: entry.title,
        author: entry.author,
      }

      if (publicBooks && ambiguity) {
        // 歧义编号（世界范围内重复）一律不建立作品链接，不取首次匹配
        const ambiguous =
          entry.type === 'player'
            ? ambiguity.projectIds.has(entry.id)
            : ambiguity.npcBookIds.has(entry.id)
        if (ambiguous) continue
        const book = publicBooks.get(publicBookKeyOf(row))
        if (!book) continue
        // 公开网站的作者一律取公开作品上的真实署名
        entries.push({ ...row, author: book.author })
        continue
      }

      // 面板：v3 作品发表署名优先，作者改名不回写已发表作品
      if (publishedPenNames && entry.type === 'npc') {
        const published = publishedPenNames.get(entry.id)
        if (published) entries.push({ ...row, author: published })
        else entries.push(row)
        continue
      }

      entries.push(row)
    }

    return {
      key: boardKey,
      platformId: board.platformId,
      boardType: board.boardType,
      updatedDay: board.updatedDay,
      entries,
    }
  })
}

/* ============================================================
 * 站内动态
 * ============================================================ */

/** 只取本站动态，最新的在前；重复编号通过渲染键区分 */
export function getShowcaseRumors(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  limit = 8,
): ShowcaseRumor[] {
  const rumors = source.kind === 'v2' ? source.rumors : source.ecosystem.rumors
  const platformRumors = rumors.filter(
    (rumor) => rumor.platformId === platformId,
  )
  const ordinals = new Map<string, number>()

  const rows: ShowcaseRumor[] = platformRumors.map((rumor) => {
    const ordinal = (ordinals.get(rumor.id) ?? 0) + 1
    ordinals.set(rumor.id, ordinal)
    return {
      key: `rumor-${platformId}-${encodeKeyId(rumor.id)}-${ordinal}`,
      id: rumor.id,
      day: rumor.day,
      platformId: rumor.platformId,
      text: rumor.text,
      involvesPlayer: rumor.involvesPlayer,
    }
  })

  return rows.slice(-limit).reverse()
}

/* ============================================================
 * 生态面板：同行作品
 * ============================================================ */

/**
 * 某平台的同行作品行（以作品为单位，仍显示所属作者）。
 *
 * 一人一书时与原有 NPC 行完全等价；多作品作者按作品分别成行。
 * 作者无法确认时 authorPenName / authorStyle 为 null，不虚构作者。
 */
export function getShowcaseWorks(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  limit = 6,
): ShowcaseWorkRow[] {
  const allWorks = collectNpcWorks(source)
  // 唯一性判定在世界范围完成：跨平台同编号同样视为歧义
  const counts = countIds(allWorks.map((work) => work.id))
  // 序号同样按世界范围固定，避免同一作品在面板与书架之间换键
  const ordinals = collectStableOrdinals(allWorks.map((work) => work.id))

  return allWorks
    .map((work, index) => ({ work, ordinal: ordinals[index] }))
    .filter(({ work }) => work.platformId === platformId)
    .map(({ work, ordinal }) => {
      return {
        key: shelfKeyOf('npc', work.id, ordinal, (counts.get(work.id) ?? 0) > 1),
        entityType: 'npc' as const,
        entityId: work.id,
        platformId: work.platformId,
        title: work.title,
        authorPenName: work.authorPenName,
        authorStyle: work.authorStyle,
        authorId: work.authorId,
        status: work.status,
        hype: work.hype,
        wordCount: work.wordCount,
      }
    })
    .slice(0, limit)
}

/* ============================================================
 * 生态面板：互动
 * ============================================================ */

/**
 * 某平台最近的互动（保持原有截断与顺序）。
 *
 * v3 未归属互动只保留当时的名称与文本快照，并标记未归属；
 * 不通过名称、旧编号或作品信息重建实体链接。
 */
export function getShowcaseInteractions(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  limit = 3,
): ShowcaseInteractionRow[] {
  const interactions: readonly (
    | NPCInteraction
    | NPCInteractionV3
  )[] = source.kind === 'v2' ? source.interactions : source.ecosystem.interactions
  const platformInteractions = interactions.filter(
    (interaction) => interaction.platformId === platformId,
  )
  const ordinals = new Map<string, number>()

  return platformInteractions.slice(-limit).map((interaction) => {
    const ordinal = (ordinals.get(interaction.id) ?? 0) + 1
    ordinals.set(interaction.id, ordinal)
    const isV3 = source.kind === 'v3'
    const attribution = isV3
      ? (interaction as NPCInteractionV3).attribution
      : null
    const authorId = isV3
      ? (interaction as NPCInteractionV3).authorId
      : null
    return {
      key: `interaction-${platformId}-${encodeKeyId(interaction.id)}-${ordinal}`,
      id: interaction.id,
      day: interaction.day,
      platformId: interaction.platformId,
      npcName: interaction.npcName,
      type: interaction.type,
      text: interaction.text,
      attribution,
      unattributed: attribution !== null && attribution !== 'AUTHOR',
      authorId: attribution === 'AUTHOR' ? authorId : null,
    }
  })
}

/* ============================================================
 * 生态面板：梗趋势
 * ============================================================ */

/** 某平台梗趋势，按热度降序（不改动入参数组） */
export function getShowcaseMemeTrends(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
  limit = 4,
): ShowcaseMemeRow[] {
  const trends = source.kind === 'v2' ? source.memeTrends : source.ecosystem.memeTrends
  const ordinals = new Map<string, number>()

  return trends
    .filter((trend) => trend.platformId === platformId)
    .map((trend) => {
      const ordinal = (ordinals.get(trend.memeId) ?? 0) + 1
      ordinals.set(trend.memeId, ordinal)
      return {
        key: `meme-${platformId}-${encodeKeyId(trend.memeId)}-${ordinal}`,
        memeId: trend.memeId,
        memeName: trend.memeName,
        originBookTitle: trend.originBookTitle,
        heat: trend.heat,
        references: trend.references,
        platformId: trend.platformId,
      }
    })
    .sort((a, b) => b.heat - a.heat)
    .slice(0, limit)
}

/* ============================================================
 * 生态面板：历史榜单快照（只读）
 * ============================================================ */

/**
 * 某平台迁移保留的历史榜单快照。
 *
 * 与实时榜单分开、不参与公开实时榜单、不建立作者或作品链接；
 * 原始日期 / 平台 / 类型 / 标题 / 作者 / 排名原样保留。
 */
export function getShowcaseLegacyBoards(
  source: PlatformShowcaseSource,
  platformId: NovelPlatformId,
): ShowcaseLegacyBoard[] {
  if (source.kind !== 'v3') return []

  const snapshots = source.ecosystem.legacyLeaderboards.filter(
    (snapshot) => snapshot.platformId === platformId,
  )
  const boardOrdinals = new Map<string, number>()

  return snapshots.map((snapshot) => {
    const boardId = `${snapshot.platformId}-${snapshot.boardType}-${snapshot.updatedDay}`
    const boardOrdinal = (boardOrdinals.get(boardId) ?? 0) + 1
    boardOrdinals.set(boardId, boardOrdinal)
    const boardKey = `legacy-${boardId}-${boardOrdinal}`

    const entryOrdinals = new Map<string, number>()
    const entries = snapshot.raw.entries.map((entry) => {
      const idKey = `${entry.type}-${encodeKeyId(entry.id)}`
      const entryOrdinal = (entryOrdinals.get(idKey) ?? 0) + 1
      entryOrdinals.set(idKey, entryOrdinal)
      return {
        key: `${boardKey}-${idKey}-${entryOrdinal}`,
        type: entry.type,
        id: entry.id,
        rank: entry.rank,
        score: entry.score,
        title: entry.title,
        author: entry.author,
      }
    })

    return {
      key: boardKey,
      platformId: snapshot.platformId,
      boardType: snapshot.boardType,
      updatedDay: snapshot.updatedDay,
      reason: snapshot.reason,
      reasonLabel: LEGACY_REASON_LABELS[snapshot.reason],
      entries,
    }
  })
}