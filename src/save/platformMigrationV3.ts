/**
 * v2 → v3 纯迁移器（P3-B1-B2）
 *
 * 约束：
 * - 只接受已通过 v2 结构校验的存档；版本不是 2 直接拒绝，未来版本不会被误迁移。
 * - 不访问 localStorage / 文件 / 网络，不调用 Math.random / Date.now。
 * - 不依赖模块级可变计数器，同一输入重复执行结果完全一致。
 * - 不修改输入对象及其任何嵌套内容（输出为全新对象树）。
 * - 失败时不返回任何可被误保存的半成品。
 *
 * 迁移不改变任何经营数值，只把 v2 的 NPC 记录拆成「作者 + 单本作品」，
 * 并为跨类型引用补上明确的归属判定。
 */

import { createSequentialEntityIdAllocator } from '../engine/entityIdAllocator'
// S3-B1：作品级可选公开元数据的共享校验（迁移只在合法时保留）
import { copyNpcSiteMeta } from '../data/siteCategories'
import type {
  Leaderboard,
  NPCCreator,
  NPCInteraction,
  PlatformMemeTrend,
  PlatformRumor,
} from '../types/platform'
import type {
  LeaderboardEntryV3,
  LeaderboardV3,
  LegacyLeaderboardSnapshotV3,
  NPCBook,
  NPCAuthor,
  NPCInteractionV3,
  PlatformEcosystemStateV3,
} from '../types/platformV3'
import { SAVE_SCHEMA_VERSION } from './saveTypes'
import type { GameSave } from './saveTypes'
import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import type { ValidationError } from './saveValidator'
import { validateGameSaveV3 } from './platformValidatorV3'

/** 迁移诊断信息；不必全部写入正式存档 */
export interface MigrationV3Diagnostics {
  /** 输入 NPC 记录数量 */
  inputNpcRecordCount: number
  /** 输出作者数量 */
  outputAuthorCount: number
  /** 输出作品数量 */
  outputBookCount: number
  /** 原样保留的作者 ID 数量 */
  retainedUniqueAuthorIdCount: number
  /** 因重号重新发号的作者数量 */
  reissuedAuthorIdCount: number
  /** 成功归属的互动数量 */
  attributedInteractionCount: number
  /** 因旧编号重复而未归属的互动数量 */
  ambiguousDuplicateInteractionCount: number
  /** 因旧编号不存在而未归属的互动数量 */
  danglingInteractionCount: number
  /** 正常转换的榜单数量 */
  convertedLeaderboardCount: number
  /** 转入只读快照的异常榜单数量 */
  legacyLeaderboardCount: number
  /** 因 v2 旧档重复实时榜单而转入快照的数量 */
  duplicateLiveBoardCount: number
  /** 悬空引用总数（互动 + 榜单条目） */
  danglingReferenceCount: number
  /** 重复出现的互动编号条数（第二次及以后） */
  duplicateInteractionIdCount: number
  /** 重复出现的传闻编号条数（第二次及以后） */
  duplicateRumorIdCount: number
  /** 其他需要注意的兼容情况 */
  notes: string[]
}

/** 迁移结果：失败时不携带任何存档候选 */
export type MigrationV3Result =
  | {
      ok: true
      save: GameSaveV3
      diagnostics: MigrationV3Diagnostics
    }
  | {
      ok: false
      errors: ValidationError[]
    }

/* ============================================================
 * 纯结构工具
 * ============================================================ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/**
 * 深度克隆为全新对象树。
 *
 * 使用 defineProperty 写入，避免 `__proto__` 之类的自有键触发原型写入。
 * 保留值为 undefined 的可选字段，不使用 JSON 往返。
 */
function cloneDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => cloneDeep(item)) as unknown as T
  }
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>
    const target: Record<string, unknown> = {}
    for (const key of Object.keys(source)) {
      Object.defineProperty(target, key, {
        value: cloneDeep(source[key]),
        enumerable: true,
        writable: true,
        configurable: true,
      })
    }
    return target as T
  }
  return value
}

/** 统计每个 ID 出现的次数；用 Map 避免 constructor/__proto__ 等原型链误命中。 */
function countById(ids: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const id of ids) {
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

/** 统计「第二次及以后」出现的编号条数，用于诊断重复编号。 */
function countDuplicateOccurrences(ids: readonly string[]): number {
  const seen = new Set<string>()
  let duplicates = 0
  for (const id of ids) {
    if (seen.has(id)) {
      duplicates++
    } else {
      seen.add(id)
    }
  }
  return duplicates
}

/* ============================================================
 * 输入结构检查
 * ============================================================ */

interface NpcRecordCheckContext {
  errors: ValidationError[]
}

function checkNpcRecord(value: unknown, index: number, ctx: NpcRecordCheckContext): boolean {
  const path = `state.platformEcosystem.npcs[${index}]`
  if (!isPlainObject(value)) {
    ctx.errors.push({ path, message: 'NPC 记录必须是对象' })
    return false
  }
  const before = ctx.errors.length
  for (const field of ['id', 'name', 'currentBookTitle'] as const) {
    if (typeof value[field] !== 'string') {
      ctx.errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  for (const field of ['style', 'status', 'platformId'] as const) {
    if (typeof value[field] !== 'string') {
      ctx.errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  const numericFields = [
    'hype',
    'wordCount',
    'quality',
    'commerciality',
    'memeValue',
    'readerRetention',
    'consecutiveDailyUpdates',
    'bookAgeDays',
    'relationship',
  ] as const
  for (const field of numericFields) {
    if (!isFiniteNumber(value[field])) {
      ctx.errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
  }
  if (typeof value.hasMetPlayer !== 'boolean') {
    ctx.errors.push({ path: `${path}.hasMetPlayer`, message: '必须是布尔值' })
  }
  return ctx.errors.length === before
}

function checkInteraction(value: unknown, index: number, ctx: NpcRecordCheckContext): boolean {
  const path = `state.platformEcosystem.interactions[${index}]`
  if (!isPlainObject(value)) {
    ctx.errors.push({ path, message: '互动记录必须是对象' })
    return false
  }
  const before = ctx.errors.length
  for (const field of ['id', 'npcId', 'npcName', 'text', 'platformId'] as const) {
    if (typeof value[field] !== 'string') {
      ctx.errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  if (!isFiniteNumber(value.day)) {
    ctx.errors.push({ path: `${path}.day`, message: '必须是有效数字' })
  }
  return ctx.errors.length === before
}

function checkLeaderboard(value: unknown, index: number, ctx: NpcRecordCheckContext): boolean {
  const path = `state.platformEcosystem.leaderboards[${index}]`
  if (!isPlainObject(value)) {
    ctx.errors.push({ path, message: '榜单必须是对象' })
    return false
  }
  const before = ctx.errors.length
  if (typeof value.platformId !== 'string') {
    ctx.errors.push({ path: `${path}.platformId`, message: '必须是字符串' })
  }
  if (typeof value.boardType !== 'string') {
    ctx.errors.push({ path: `${path}.boardType`, message: '必须是字符串' })
  }
  if (!isFiniteNumber(value.updatedDay)) {
    ctx.errors.push({ path: `${path}.updatedDay`, message: '必须是有效数字' })
  }
  if (!Array.isArray(value.entries)) {
    ctx.errors.push({ path: `${path}.entries`, message: '必须是数组' })
    return false
  }
  for (let i = 0; i < value.entries.length; i++) {
    const entry = value.entries[i]
    const entryPath = `${path}.entries[${i}]`
    if (!isPlainObject(entry)) {
      ctx.errors.push({ path: entryPath, message: '榜单条目必须是对象' })
      continue
    }
    if (typeof entry.id !== 'string') {
      ctx.errors.push({ path: `${entryPath}.id`, message: '必须是字符串' })
    }
    for (const field of ['rank', 'score'] as const) {
      if (!isFiniteNumber(entry[field])) {
        ctx.errors.push({ path: `${entryPath}.${field}`, message: '必须是有效数字' })
      }
    }
    for (const field of ['type', 'title', 'author'] as const) {
      if (typeof entry[field] !== 'string') {
        ctx.errors.push({ path: `${entryPath}.${field}`, message: '必须是字符串' })
      }
    }
  }
  return ctx.errors.length === before
}

/** 按 v3 定义只保留已知字段，避免把 v2 中的未知附加字段带入 v3 结构。 */
function mapInteractionEffect(
  effect: NPCInteraction['effect'],
): NPCInteractionV3['effect'] {
  if (!effect) return undefined
  const mapped: NonNullable<NPCInteractionV3['effect']> = {}
  if (effect.hype !== undefined) mapped.hype = effect.hype
  if (effect.retention !== undefined) mapped.retention = effect.retention
  if (effect.controversy !== undefined) mapped.controversy = effect.controversy
  if (effect.relationshipDelta !== undefined) {
    mapped.relationshipDelta = effect.relationshipDelta
  }
  return mapped
}

/* ============================================================
 * 迁移主体
 * ============================================================ */

/** 单条旧 NPC 记录拆分后的中间结果 */
interface SplitRecord {
  author: NPCAuthor
  book: NPCBook
}

/**
 * 把已通过 v2 校验的存档转换为 v3 候选存档。
 *
 * 纯函数：相同输入必得相同输出，输入对象不会被修改。
 */
export function migrateV2ToV3(input: GameSave): MigrationV3Result {
  const errors: ValidationError[] = []

  if (!isPlainObject(input)) {
    return { ok: false, errors: [{ path: '', message: '存档必须是对象' }] }
  }
  if (input.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [
        {
          path: 'schemaVersion',
          message: `v2→v3 迁移只接受版本 ${SAVE_SCHEMA_VERSION}，实际为 ${String(input.schemaVersion)}`,
        },
      ],
    }
  }
  if (!isPlainObject(input.state)) {
    return { ok: false, errors: [{ path: 'state', message: '必须是对象' }] }
  }
  const ecosystem = input.state.platformEcosystem as unknown
  if (!isPlainObject(ecosystem)) {
    return { ok: false, errors: [{ path: 'state.platformEcosystem', message: '必须是对象' }] }
  }

  const npcs = ecosystem.npcs
  const leaderboards = ecosystem.leaderboards
  const rumors = ecosystem.rumors
  const interactions = ecosystem.interactions
  const memeTrends = ecosystem.memeTrends
  for (const [field, value] of [
    ['npcs', npcs],
    ['leaderboards', leaderboards],
    ['rumors', rumors],
    ['interactions', interactions],
    ['memeTrends', memeTrends],
  ] as const) {
    if (!Array.isArray(value)) {
      errors.push({
        path: `state.platformEcosystem.${field}`,
        message: '必须是数组',
      })
    }
  }
  if (errors.length > 0) {
    return { ok: false, errors }
  }

  const npcRecords = npcs as NPCCreator[]
  const boardRecords = leaderboards as Leaderboard[]
  const rumorRecords = rumors as PlatformRumor[]
  const interactionRecords = interactions as NPCInteraction[]
  const trendRecords = memeTrends as PlatformMemeTrend[]

  const ctx: NpcRecordCheckContext = { errors }
  for (let i = 0; i < npcRecords.length; i++) {
    checkNpcRecord(npcRecords[i], i, ctx)
  }
  for (let i = 0; i < interactionRecords.length; i++) {
    checkInteraction(interactionRecords[i], i, ctx)
  }
  for (let i = 0; i < boardRecords.length; i++) {
    checkLeaderboard(boardRecords[i], i, ctx)
  }
  if (errors.length > 0) {
    return { ok: false, errors }
  }

  /* ---- 1. 先完整扫描旧编号及全部保留引用，再开始发号 ---- */
  const npcIdCounts = countById(npcRecords.map((npc) => npc.id))

  // 占用集合包含：全部旧 NPC 编号、互动引用的旧编号、榜单引用的旧编号。
  // 这样重新发的作者号不会占用任何后续可能仍需保留/追溯的合法旧编号。
  const occupiedAuthorIds: string[] = []
  for (const npc of npcRecords) occupiedAuthorIds.push(npc.id)
  for (const interaction of interactionRecords) occupiedAuthorIds.push(interaction.npcId)
  for (const board of boardRecords) {
    for (const entry of board.entries) {
      if (entry.type === 'npc') occupiedAuthorIds.push(entry.id)
    }
  }
  const allocateAuthorId = createSequentialEntityIdAllocator('npc', occupiedAuthorIds)
  // 作品使用独立命名空间，v2 旧档没有任何作品编号占用
  const allocateBookId = createSequentialEntityIdAllocator('npcbook', [])

  /* ---- 2. 按原记录顺序拆分作者与作品 ---- */
  const authorByNpcId = new Map<string, string>()
  const bookByNpcId = new Map<string, string>()
  const splits: SplitRecord[] = []
  let retainedUniqueAuthorIdCount = 0
  let reissuedAuthorIdCount = 0

  for (const npc of npcRecords) {
    const duplicated = (npcIdCounts.get(npc.id) ?? 0) > 1
    let authorId: string
    if (duplicated) {
      // 重号时不允许任何一条记录继续独占争议编号
      authorId = allocateAuthorId()
      reissuedAuthorIdCount++
    } else {
      authorId = npc.id
      retainedUniqueAuthorIdCount++
      authorByNpcId.set(npc.id, authorId)
    }
    const bookId = allocateBookId()
    if (!duplicated) {
      bookByNpcId.set(npc.id, bookId)
    }
    // S3-B1：可选的公开作品元数据原样保留；旧记录没有该字段时保持未分类
    // S4-B：分类 ID 必须属于该作品所属平台，跨平台 ID 不会被迁移保留
    const siteMeta = copyNpcSiteMeta(npc.siteMeta, npc.platformId)

    splits.push({
      author: {
        id: authorId,
        penName: npc.name,
        style: npc.style,
        // 本阶段每名作者最多一本作品，因此 ACTIVE 时指针必定指向本次拆出的作品
        activeBookId: npc.status === 'ACTIVE' ? bookId : null,
        relationship: npc.relationship,
        hasMetPlayer: npc.hasMetPlayer,
      },
      book: {
        id: bookId,
        authorId,
        platformId: npc.platformId,
        // 发表时署名快照，后续作者改名不影响历史作品
        publishedPenName: npc.name,
        title: npc.currentBookTitle,
        status: npc.status,
        hype: npc.hype,
        wordCount: npc.wordCount,
        quality: npc.quality,
        commerciality: npc.commerciality,
        memeValue: npc.memeValue,
        readerRetention: npc.readerRetention,
        consecutiveDailyUpdates: npc.consecutiveDailyUpdates,
        bookAgeDays: npc.bookAgeDays,
        // S3-B1：可选的公开作品元数据原样保留；旧记录没有该字段时保持未分类
        ...(siteMeta ? { siteMeta } : {}),
      },
    })
  }

  /* ---- 3. 互动：只做引用归属，不重放任何历史效果 ---- */
  const migratedInteractions: NPCInteractionV3[] = []
  let attributedInteractionCount = 0
  let ambiguousDuplicateInteractionCount = 0
  let danglingInteractionCount = 0

  for (const interaction of interactionRecords) {
    const count = npcIdCounts.get(interaction.npcId) ?? 0
    const authorId = count === 1 ? authorByNpcId.get(interaction.npcId) ?? null : null
    let attribution: NPCInteractionV3['attribution']
    if (authorId !== null) {
      attribution = 'AUTHOR'
      attributedInteractionCount++
    } else if (count > 1) {
      attribution = 'AMBIGUOUS_DUPLICATE'
      ambiguousDuplicateInteractionCount++
    } else {
      attribution = 'DANGLING'
      danglingInteractionCount++
    }

    const effect = mapInteractionEffect(interaction.effect)
    migratedInteractions.push({
      id: interaction.id,
      day: interaction.day,
      platformId: interaction.platformId,
      npcId: interaction.npcId,
      npcName: interaction.npcName,
      type: interaction.type,
      text: interaction.text,
      ...(effect === undefined ? {} : { effect }),
      authorId,
      attribution,
    })
  }

  /* ---- 4. 榜单：无歧义才转换，异常榜单整体转入只读快照 ---- */
  const migratedLeaderboards: LeaderboardV3[] = []
  const legacyLeaderboards: LegacyLeaderboardSnapshotV3[] = []
  // 实时榜单内部同一 (平台, 榜单类型) 只能有一份；
  // v2 旧档本就重复时，首份保留为实时榜单，其余按原顺序转入快照，绝不静默覆盖。
  const liveBoardKeys = new Set<string>()
  let danglingLeaderboardEntryCount = 0
  let duplicateLiveBoardCount = 0

  for (const board of boardRecords) {
    const boardKey = `${board.platformId}:${board.boardType}`
    let hasAmbiguousNpcEntry = false
    let hasInvalidEntry = false
    const convertedEntries: LeaderboardEntryV3[] = []

    for (const entry of board.entries) {
      if (entry.type === 'player') {
        // 玩家条目保留原 WriterProject.id 与展示快照，只保留 v3 已知字段
        convertedEntries.push({
          type: 'player',
          id: entry.id,
          rank: entry.rank,
          score: entry.score,
          title: entry.title,
          author: entry.author,
        })
        continue
      }
      if (entry.type !== 'npc') {
        hasInvalidEntry = true
        continue
      }
      const count = npcIdCounts.get(entry.id) ?? 0
      const bookId = count === 1 ? bookByNpcId.get(entry.id) : undefined
      if (count === 0) {
        danglingLeaderboardEntryCount++
      }
      if (!bookId) {
        hasAmbiguousNpcEntry = true
        continue
      }
      convertedEntries.push({
        type: 'npc',
        id: bookId,
        rank: entry.rank,
        score: entry.score,
        title: entry.title,
        author: entry.author,
      })
    }

    if (hasAmbiguousNpcEntry || hasInvalidEntry) {
      // 不猜测归属、不删除原始信息；整张榜单转入只读快照，等待 B3 重算。
      // 归属不明优先于重复判定：快照原因要说明内容本身无法安全引用。
      legacyLeaderboards.push({
        platformId: board.platformId,
        boardType: board.boardType,
        updatedDay: board.updatedDay,
        reason: hasInvalidEntry
          ? 'INVALID_ENTRY_TYPE'
          : 'AMBIGUOUS_NPC_ENTRY',
        raw: cloneDeep(board),
      })
      continue
    }

    if (liveBoardKeys.has(boardKey)) {
      // v2 旧档本就重复的实时榜单：首份已在实时榜单，其余无损转入快照
      duplicateLiveBoardCount++
      legacyLeaderboards.push({
        platformId: board.platformId,
        boardType: board.boardType,
        updatedDay: board.updatedDay,
        reason: 'DUPLICATE_LIVE_BOARD',
        raw: cloneDeep(board),
      })
      continue
    }

    liveBoardKeys.add(boardKey)
    migratedLeaderboards.push({
      platformId: board.platformId,
      boardType: board.boardType,
      entries: convertedEntries,
      updatedDay: board.updatedDay,
    })
  }

  /* ---- 5. 组装 v3 候选存档 ---- */
  const ecosystemV3: PlatformEcosystemStateV3 = {
    authors: splits.map((split) => split.author),
    books: splits.map((split) => split.book),
    leaderboards: migratedLeaderboards,
    interactions: migratedInteractions,
    // 传闻与梗趋势只保留原始信息与原顺序（仅映射 v3 已知字段）
    rumors: rumorRecords.map((item) => ({
      id: item.id,
      day: item.day,
      platformId: item.platformId,
      text: item.text,
      involvesPlayer: item.involvesPlayer,
    })),
    memeTrends: trendRecords.map((item) => ({
      memeId: item.memeId,
      memeName: item.memeName,
      originBookTitle: item.originBookTitle,
      heat: item.heat,
      references: item.references,
      platformId: item.platformId,
    })),
    legacyLeaderboards,
  }

  const { platformEcosystem: _legacyEcosystem, ...stateWithoutEcosystem } =
    input.state as GameStateWithEcosystem
  void _legacyEcosystem

  const save: GameSaveV3 = {
    ...cloneDeep(input),
    schemaVersion: CANDIDATE_V3_SCHEMA_VERSION,
    state: {
      ...cloneDeep(stateWithoutEcosystem),
      platformEcosystem: ecosystemV3,
    },
  }

  /* ---- 6. 诊断 ---- */
  const duplicateInteractionIdCount = countDuplicateOccurrences(
    interactionRecords.map((interaction) => interaction.id),
  )
  const duplicateRumorIdCount = countDuplicateOccurrences(
    rumorRecords.map((rumor) => rumor.id),
  )
  const notes: string[] = []
  if (reissuedAuthorIdCount > 0) {
    notes.push(
      `${reissuedAuthorIdCount} 条旧 NPC 记录因编号重复全部重新发号，未让任何记录继续独占争议编号`,
    )
  }
  if (legacyLeaderboards.length > 0) {
    notes.push(
      `${legacyLeaderboards.length} 张榜单已转入只读快照（其中重复实时榜单 ${duplicateLiveBoardCount} 张），原始内容完整保留并退出正常运行引用`,
    )
  }
  if (duplicateInteractionIdCount > 0) {
    notes.push(
      `互动编号有 ${duplicateInteractionIdCount} 条重复；v2 中互动编号无任何外部引用，故保留原编号不做静默覆盖`,
    )
  }
  if (duplicateRumorIdCount > 0) {
    notes.push(
      `传闻编号有 ${duplicateRumorIdCount} 条重复；v2 中传闻编号无任何外部引用，故保留原编号不做静默覆盖`,
    )
  }
  if (danglingInteractionCount > 0 || danglingLeaderboardEntryCount > 0) {
    notes.push(
      `存在悬空旧编号引用：互动 ${danglingInteractionCount} 条、榜单条目 ${danglingLeaderboardEntryCount} 条；均保留原始编号与原文，不虚构作者或作品`,
    )
  }

  const diagnostics: MigrationV3Diagnostics = {
    inputNpcRecordCount: npcRecords.length,
    outputAuthorCount: ecosystemV3.authors.length,
    outputBookCount: ecosystemV3.books.length,
    retainedUniqueAuthorIdCount,
    reissuedAuthorIdCount,
    attributedInteractionCount,
    ambiguousDuplicateInteractionCount,
    danglingInteractionCount,
    convertedLeaderboardCount: migratedLeaderboards.length,
    legacyLeaderboardCount: legacyLeaderboards.length,
    duplicateLiveBoardCount,
    danglingReferenceCount: danglingInteractionCount + danglingLeaderboardEntryCount,
    duplicateInteractionIdCount,
    duplicateRumorIdCount,
    notes,
  }

  // ---- 7. 输出边界复验：迁移成功必须同时得到独立 v3 校验通过的完整候选 ----
  // 校验器只依赖纯结构工具，不反向依赖迁移器，不存在循环依赖。
  const boundaryCheck = validateGameSaveV3(save)
  if (!boundaryCheck.valid) {
    return { ok: false, errors: boundaryCheck.errors }
  }

  return { ok: true, save, diagnostics }
}

/** 仅用于在解构时保留 GameState 其余字段的类型占位 */
type GameStateWithEcosystem = GameSave['state']