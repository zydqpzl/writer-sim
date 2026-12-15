/**
 * v3 候选存档独立校验器（P3-B1-B2）
 *
 * 校验层次：
 *  A. 基础结构：v3 版本、作者/作品/生态数组、枚举、数值、非法与缺失字段，
 *     并复用现有 v2 校验器深度检查平台生态之外的整份 GameSave。
 *  B. 实体唯一性：作者 ID、作品 ID 唯一。
 *  C. 双向一致性：activeBookId 与作品状态、归属必须自洽。
 *  D. 引用完整性：榜单、互动、历史快照的引用语义。
 *  E. 错误诊断：给出明确字段路径，不静默修复或删除任何数据。
 *
 * 纯只读校验：不修改传入对象，也不依赖正式运行链。
 */

import { NOVEL_PLATFORM_IDS } from '../types/platform'
import type {
  BoardType,
  NPCCreatorStatus,
  NPCCreatorStyle,
} from '../types/platform'
import type {
  LeaderboardEntryV3,
  LeaderboardV3,
  LegacyLeaderboardSnapshotV3,
  NPCBook,
  NPCAuthor,
  NPCInteractionV3,
} from '../types/platformV3'
import { validateGameSave } from './saveValidator'
import type { ValidationError } from './saveValidator'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'

/** v3 校验结果；warnings 用于提示合法但需要留意的历史情况 */
export interface ValidationResultV3 {
  valid: boolean
  errors: ValidationError[]
  warnings: ValidationError[]
}

const AUTHOR_KEYS = [
  'id',
  'penName',
  'style',
  'activeBookId',
  'relationship',
  'hasMetPlayer',
] as const

const BOOK_KEYS = [
  'id',
  'authorId',
  'platformId',
  'publishedPenName',
  'title',
  'status',
  'hype',
  'wordCount',
  'quality',
  'commerciality',
  'memeValue',
  'readerRetention',
  'consecutiveDailyUpdates',
  'bookAgeDays',
] as const

const LEADERBOARD_KEYS = ['platformId', 'boardType', 'entries', 'updatedDay'] as const

const LEADERBOARD_ENTRY_KEYS = ['type', 'id', 'rank', 'score', 'title', 'author'] as const

const INTERACTION_KEYS = [
  'id',
  'day',
  'platformId',
  'npcId',
  'npcName',
  'type',
  'text',
  'effect',
  'authorId',
  'attribution',
  'bookRef',
] as const

const RUMOR_KEYS = ['id', 'day', 'platformId', 'text', 'involvesPlayer'] as const

const MEME_TREND_KEYS = [
  'memeId',
  'memeName',
  'originBookTitle',
  'heat',
  'references',
  'platformId',
] as const

const LEGACY_SNAPSHOT_KEYS = [
  'platformId',
  'boardType',
  'updatedDay',
  'reason',
  'raw',
] as const

const ECOSYSTEM_KEYS = [
  'authors',
  'books',
  'leaderboards',
  'interactions',
  'rumors',
  'memeTrends',
  'legacyLeaderboards',
] as const

const SAVE_ROOT_KEYS = [
  'schemaVersion',
  'gameVersion',
  'savedAt',
  'runId',
  'state',
  'logs',
  'eventChain',
  'pendingEvent',
  'endingId',
  'logIdSeed',
  'eventIdSeed',
] as const

const NPC_STYLES: Record<NPCCreatorStyle, true> = {
  SPEED_RUN: true,
  QUALITY_MONSTER: true,
  DRAMA_QUEEN: true,
  SLACKER: true,
  TURTLE: true,
}

const NPC_STATUSES: Record<NPCCreatorStatus, true> = {
  ACTIVE: true,
  HIATUS: true,
  COMPLETED: true,
  ABANDONED: true,
}

const BOARD_TYPES: Record<BoardType, true> = {
  NEW_BOOK: true,
  MONTHLY_TICKET: true,
  RECOMMEND: true,
  READING: true,
}

const INTERACTION_TYPES: Record<NPCInteractionV3['type'], true> = {
  CHAPTER_REC: true,
  ROAST: true,
  PRAISE: true,
}

const ATTRIBUTIONS: Record<NPCInteractionV3['attribution'], true> = {
  AUTHOR: true,
  AMBIGUOUS_DUPLICATE: true,
  DANGLING: true,
}

const PLATFORM_ID_SET: ReadonlySet<string> = new Set(NOVEL_PLATFORM_IDS)

/* ============================================================
 * 结构工具
 * ============================================================ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function hasOwnEnum<T extends string>(
  table: Record<T, true>,
  value: unknown,
): value is T {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value)
}

/** 拒绝白名单之外的字段，避免历史字段被静默保留成事实。 */
function joinPath(base: string, key: string): string {
  return base.length === 0 ? key : `${base}.${key}`
}

function checkUnknownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  path: string,
  errors: ValidationError[],
): void {
  const allowedSet = new Set(allowed)
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) {
      errors.push({ path: joinPath(path, key), message: 'v3 结构中不允许该字段' })
    }
  }
}

/** 检查必需字段是否缺失（值为 undefined 视为缺失）。 */
function checkRequiredKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  path: string,
  errors: ValidationError[],
): void {
  for (const key of required) {
    if (value[key] === undefined) {
      errors.push({ path: joinPath(path, key), message: '缺少必需字段' })
    }
  }
}

function checkPlatformId(value: unknown, path: string, errors: ValidationError[]): void {
  if (typeof value !== 'string' || !PLATFORM_ID_SET.has(value)) {
    errors.push({ path, message: '平台 ID 无效' })
  }
}

function checkBoardType(value: unknown, path: string, errors: ValidationError[]): void {
  if (!hasOwnEnum(BOARD_TYPES, value)) {
    errors.push({ path, message: '榜单类型无效' })
  }
}

/* ============================================================
 * A. 基础结构
 * ============================================================ */

function validateAuthor(
  value: unknown,
  path: string,
  errors: ValidationError[],
  warnings: ValidationError[],
): NPCAuthor | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '作者条目必须是对象' })
    return null
  }
  checkUnknownKeys(value, AUTHOR_KEYS, path, errors)
  checkRequiredKeys(value, AUTHOR_KEYS, path, errors)

  if (typeof value.id !== 'string') {
    errors.push({ path: `${path}.id`, message: '必须是字符串' })
  } else if (value.id.length === 0) {
    warnings.push({ path: `${path}.id`, message: '作者 ID 为空字符串' })
  }
  if (typeof value.penName !== 'string') {
    errors.push({ path: `${path}.penName`, message: '必须是字符串' })
  }
  if (!hasOwnEnum(NPC_STYLES, value.style)) {
    errors.push({ path: `${path}.style`, message: '创作风格无效' })
  }
  if (value.activeBookId !== null && typeof value.activeBookId !== 'string') {
    errors.push({ path: `${path}.activeBookId`, message: '必须是字符串或 null' })
  }
  if (!isFiniteNumber(value.relationship)) {
    errors.push({ path: `${path}.relationship`, message: '必须是有效数字' })
  }
  if (typeof value.hasMetPlayer !== 'boolean') {
    errors.push({ path: `${path}.hasMetPlayer`, message: '必须是布尔值' })
  }
  return value as unknown as NPCAuthor
}

function validateBook(
  value: unknown,
  path: string,
  errors: ValidationError[],
  warnings: ValidationError[],
): NPCBook | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '作品条目必须是对象' })
    return null
  }
  checkUnknownKeys(value, BOOK_KEYS, path, errors)
  checkRequiredKeys(value, BOOK_KEYS, path, errors)

  for (const field of ['id', 'authorId', 'publishedPenName', 'title'] as const) {
    if (typeof value[field] !== 'string') {
      errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  if (typeof value.id === 'string' && value.id.length === 0) {
    warnings.push({ path: `${path}.id`, message: '作品 ID 为空字符串' })
  }
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
  if (!hasOwnEnum(NPC_STATUSES, value.status)) {
    errors.push({ path: `${path}.status`, message: '作品状态无效' })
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
  ] as const
  for (const field of numericFields) {
    if (!isFiniteNumber(value[field])) {
      errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
  }
  return value as unknown as NPCBook
}

function validateLeaderboardEntry(
  value: unknown,
  path: string,
  errors: ValidationError[],
): LeaderboardEntryV3 | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '榜单条目必须是对象' })
    return null
  }
  checkUnknownKeys(value, LEADERBOARD_ENTRY_KEYS, path, errors)
  checkRequiredKeys(value, LEADERBOARD_ENTRY_KEYS, path, errors)
  if (value.type !== 'player' && value.type !== 'npc') {
    errors.push({ path: `${path}.type`, message: '必须是 player 或 npc' })
  }
  for (const field of ['id', 'title', 'author'] as const) {
    if (typeof value[field] !== 'string') {
      errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  for (const field of ['rank', 'score'] as const) {
    if (!isFiniteNumber(value[field])) {
      errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
  }
  return value as unknown as LeaderboardEntryV3
}

function validateLeaderboard(
  value: unknown,
  path: string,
  errors: ValidationError[],
): LeaderboardV3 | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '榜单必须是对象' })
    return null
  }
  checkUnknownKeys(value, LEADERBOARD_KEYS, path, errors)
  checkRequiredKeys(value, LEADERBOARD_KEYS, path, errors)
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
  checkBoardType(value.boardType, `${path}.boardType`, errors)
  if (!isFiniteNumber(value.updatedDay)) {
    errors.push({ path: `${path}.updatedDay`, message: '必须是有效数字' })
  }
  if (!Array.isArray(value.entries)) {
    errors.push({ path: `${path}.entries`, message: '必须是数组' })
    return null
  }
  for (let i = 0; i < value.entries.length; i++) {
    validateLeaderboardEntry(value.entries[i], `${path}.entries[${i}]`, errors)
  }
  return value as unknown as LeaderboardV3
}

function validateInteraction(
  value: unknown,
  path: string,
  errors: ValidationError[],
): NPCInteractionV3 | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '互动记录必须是对象' })
    return null
  }
  checkUnknownKeys(value, INTERACTION_KEYS, path, errors)
  const required = [
    'id',
    'day',
    'platformId',
    'npcId',
    'npcName',
    'type',
    'text',
    'authorId',
    'attribution',
  ] as const
  checkRequiredKeys(value, required, path, errors)
  for (const field of ['id', 'npcId', 'npcName', 'text'] as const) {
    if (typeof value[field] !== 'string') {
      errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  if (!isFiniteNumber(value.day)) {
    errors.push({ path: `${path}.day`, message: '必须是有效数字' })
  }
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
  if (!hasOwnEnum(INTERACTION_TYPES, value.type)) {
    errors.push({ path: `${path}.type`, message: '互动类型无效' })
  }
  if (value.authorId !== null && typeof value.authorId !== 'string') {
    errors.push({ path: `${path}.authorId`, message: '必须是字符串或 null' })
  }
  if (!hasOwnEnum(ATTRIBUTIONS, value.attribution)) {
    errors.push({ path: `${path}.attribution`, message: '归属判定无效' })
  }
  if (value.effect !== undefined) {
    if (!isPlainObject(value.effect)) {
      errors.push({ path: `${path}.effect`, message: '必须是对象' })
    } else {
      for (const field of ['hype', 'retention', 'controversy', 'relationshipDelta'] as const) {
        if (value.effect[field] !== undefined && !isFiniteNumber(value.effect[field])) {
          errors.push({ path: `${path}.effect.${field}`, message: '必须是有效数字' })
        }
      }
    }
  }
  if (value.bookRef !== undefined) {
    if (!isPlainObject(value.bookRef)) {
      errors.push({ path: `${path}.bookRef`, message: '必须是对象' })
    } else {
      checkUnknownKeys(value.bookRef, ['bookId'], `${path}.bookRef`, errors)
      if (typeof value.bookRef.bookId !== 'string') {
        errors.push({ path: `${path}.bookRef.bookId`, message: '必须是字符串' })
      }
    }
  }
  return value as unknown as NPCInteractionV3
}

function validateRumor(
  value: unknown,
  path: string,
  errors: ValidationError[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '传闻条目必须是对象' })
    return
  }
  checkUnknownKeys(value, RUMOR_KEYS, path, errors)
  checkRequiredKeys(value, RUMOR_KEYS, path, errors)
  for (const field of ['id', 'text'] as const) {
    if (typeof value[field] !== 'string') {
      errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  if (!isFiniteNumber(value.day)) {
    errors.push({ path: `${path}.day`, message: '必须是有效数字' })
  }
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
  if (typeof value.involvesPlayer !== 'boolean') {
    errors.push({ path: `${path}.involvesPlayer`, message: '必须是布尔值' })
  }
}

function validateMemeTrend(
  value: unknown,
  path: string,
  errors: ValidationError[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path, message: 'meme 趋势必须是对象' })
    return
  }
  checkUnknownKeys(value, MEME_TREND_KEYS, path, errors)
  checkRequiredKeys(value, MEME_TREND_KEYS, path, errors)
  for (const field of ['memeId', 'memeName', 'originBookTitle'] as const) {
    if (typeof value[field] !== 'string') {
      errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
  }
  for (const field of ['heat', 'references'] as const) {
    if (!isFiniteNumber(value[field])) {
      errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
  }
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
}

function validateLegacySnapshot(
  value: unknown,
  path: string,
  errors: ValidationError[],
): LegacyLeaderboardSnapshotV3 | null {
  if (!isPlainObject(value)) {
    errors.push({ path, message: '历史榜单快照必须是对象' })
    return null
  }
  checkUnknownKeys(value, LEGACY_SNAPSHOT_KEYS, path, errors)
  checkRequiredKeys(value, LEGACY_SNAPSHOT_KEYS, path, errors)
  checkPlatformId(value.platformId, `${path}.platformId`, errors)
  checkBoardType(value.boardType, `${path}.boardType`, errors)
  if (!isFiniteNumber(value.updatedDay)) {
    errors.push({ path: `${path}.updatedDay`, message: '必须是有效数字' })
  }
  if (typeof value.reason !== 'string' || value.reason.length === 0) {
    errors.push({ path: `${path}.reason`, message: '必须是非空字符串' })
  }
  if (!isPlainObject(value.raw)) {
    errors.push({ path: `${path}.raw`, message: '必须是对象' })
    return null
  }
  const raw = value.raw
  checkPlatformId(raw.platformId, `${path}.raw.platformId`, errors)
  checkBoardType(raw.boardType, `${path}.raw.boardType`, errors)
  if (!isFiniteNumber(raw.updatedDay)) {
    errors.push({ path: `${path}.raw.updatedDay`, message: '必须是有效数字' })
  }
  if (!Array.isArray(raw.entries)) {
    errors.push({ path: `${path}.raw.entries`, message: '必须是数组' })
    return null
  }
  for (let i = 0; i < raw.entries.length; i++) {
    validateLeaderboardEntry(raw.entries[i], `${path}.raw.entries[${i}]`, errors)
  }
  return value as unknown as LegacyLeaderboardSnapshotV3
}

/* ============================================================
 * 主校验入口
 * ============================================================ */

/** 校验 v3 候选存档；返回错误与警告，不修改输入。 */
export function validateGameSaveV3(value: unknown): ValidationResultV3 {
  const errors: ValidationError[] = []
  const warnings: ValidationError[] = []

  if (!isPlainObject(value)) {
    return {
      valid: false,
      errors: [{ path: '', message: '存档必须是对象' }],
      warnings,
    }
  }

  // ---- A1. 根结构与版本 ----
  checkUnknownKeys(value, SAVE_ROOT_KEYS, '', errors)
  if (value.schemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    errors.push({
      path: 'schemaVersion',
      message: `必须是候选 v3 版本 ${CANDIDATE_V3_SCHEMA_VERSION}`,
    })
  }

  const state = value.state
  if (!isPlainObject(state)) {
    return {
      valid: false,
      errors: [...errors, { path: 'state', message: '必须是对象' }],
      warnings,
    }
  }
  const ecosystemValue = state.platformEcosystem
  if (!isPlainObject(ecosystemValue)) {
    return {
      valid: false,
      errors: [...errors, { path: 'state.platformEcosystem', message: '必须是对象' }],
      warnings,
    }
  }

  // ---- A2. 复用现有 v2 校验器，深度检查平台生态之外的全部 GameSave 字段 ----
  // 传入平台生态为空的探针，只让 v2 校验器负责非生态字段；错误路径保持原样。
  const probe = {
    ...value,
    schemaVersion: 2,
    state: {
      ...state,
      platformEcosystem: {
        npcs: [],
        leaderboards: [],
        rumors: [],
        interactions: [],
        memeTrends: [],
      },
    },
  }
  const baseResult = validateGameSave(probe)
  for (const error of baseResult.errors) {
    errors.push({ path: error.path, message: error.message })
  }

  // ---- A3. v3 生态对象自身结构 ----
  checkUnknownKeys(ecosystemValue, ECOSYSTEM_KEYS, 'state.platformEcosystem', errors)
  checkRequiredKeys(ecosystemValue, ECOSYSTEM_KEYS, 'state.platformEcosystem', errors)
  let ecosystemArraysValid = true
  for (const field of ECOSYSTEM_KEYS) {
    if (!Array.isArray(ecosystemValue[field])) {
      ecosystemArraysValid = false
      errors.push({
        path: `state.platformEcosystem.${field}`,
        message: '必须是数组',
      })
    }
  }
  if (!ecosystemArraysValid) {
    return { valid: false, errors, warnings }
  }

  const authors: NPCAuthor[] = []
  const books: NPCBook[] = []
  const leaderboards: LeaderboardV3[] = []
  const interactions: NPCInteractionV3[] = []
  const legacySnapshots: LegacyLeaderboardSnapshotV3[] = []

  for (let i = 0; i < (ecosystemValue.authors as unknown[]).length; i++) {
    const author = validateAuthor(
      (ecosystemValue.authors as unknown[])[i],
      `state.platformEcosystem.authors[${i}]`,
      errors,
      warnings,
    )
    if (author) authors.push(author)
  }
  for (let i = 0; i < (ecosystemValue.books as unknown[]).length; i++) {
    const book = validateBook(
      (ecosystemValue.books as unknown[])[i],
      `state.platformEcosystem.books[${i}]`,
      errors,
      warnings,
    )
    if (book) books.push(book)
  }
  for (let i = 0; i < (ecosystemValue.leaderboards as unknown[]).length; i++) {
    const board = validateLeaderboard(
      (ecosystemValue.leaderboards as unknown[])[i],
      `state.platformEcosystem.leaderboards[${i}]`,
      errors,
    )
    if (board) leaderboards.push(board)
  }
  for (let i = 0; i < (ecosystemValue.interactions as unknown[]).length; i++) {
    const interaction = validateInteraction(
      (ecosystemValue.interactions as unknown[])[i],
      `state.platformEcosystem.interactions[${i}]`,
      errors,
    )
    if (interaction) interactions.push(interaction)
  }
  for (let i = 0; i < (ecosystemValue.rumors as unknown[]).length; i++) {
    validateRumor(
      (ecosystemValue.rumors as unknown[])[i],
      `state.platformEcosystem.rumors[${i}]`,
      errors,
    )
  }
  for (let i = 0; i < (ecosystemValue.memeTrends as unknown[]).length; i++) {
    validateMemeTrend(
      (ecosystemValue.memeTrends as unknown[])[i],
      `state.platformEcosystem.memeTrends[${i}]`,
      errors,
    )
  }
  for (let i = 0; i < (ecosystemValue.legacyLeaderboards as unknown[]).length; i++) {
    const snapshot = validateLegacySnapshot(
      (ecosystemValue.legacyLeaderboards as unknown[])[i],
      `state.platformEcosystem.legacyLeaderboards[${i}]`,
      errors,
    )
    if (snapshot) legacySnapshots.push(snapshot)
  }

  // ---- B. 实体唯一性 ----
  const authorById = new Map<string, NPCAuthor>()
  for (let i = 0; i < authors.length; i++) {
    const author = authors[i]
    if (authorById.has(author.id)) {
      errors.push({
        path: `state.platformEcosystem.authors[${i}].id`,
        message: `作者 ID 重复：${author.id}`,
      })
      continue
    }
    authorById.set(author.id, author)
  }
  const bookById = new Map<string, NPCBook>()
  for (let i = 0; i < books.length; i++) {
    const book = books[i]
    if (bookById.has(book.id)) {
      errors.push({
        path: `state.platformEcosystem.books[${i}].id`,
        message: `作品 ID 重复：${book.id}`,
      })
      continue
    }
    bookById.set(book.id, book)
  }

  // ---- C. 双向一致性 ----
  for (let i = 0; i < books.length; i++) {
    const book = books[i]
    if (!authorById.has(book.authorId)) {
      errors.push({
        path: `state.platformEcosystem.books[${i}].authorId`,
        message: `引用的作者不存在：${book.authorId}`,
      })
    }
  }

  const activeBooksByAuthor = new Map<string, NPCBook[]>()
  for (const book of books) {
    if (book.status !== 'ACTIVE') continue
    const list = activeBooksByAuthor.get(book.authorId) ?? []
    list.push(book)
    activeBooksByAuthor.set(book.authorId, list)
  }

  for (let i = 0; i < authors.length; i++) {
    const author = authors[i]
    const path = `state.platformEcosystem.authors[${i}]`
    const activeBooks = activeBooksByAuthor.get(author.id) ?? []

    if (activeBooks.length > 1) {
      errors.push({
        path: `${path}.activeBookId`,
        message: `同一作者存在 ${activeBooks.length} 本 ACTIVE 作品，当前阶段每名作者最多一本`,
      })
    }

    if (author.activeBookId === null) {
      if (activeBooks.length > 0) {
        errors.push({
          path: `${path}.activeBookId`,
          message: '作者存在 ACTIVE 作品时 activeBookId 不能为 null',
        })
      }
      continue
    }

    const pointerBook = bookById.get(author.activeBookId)
    if (!pointerBook) {
      errors.push({
        path: `${path}.activeBookId`,
        message: `引用的作品不存在：${author.activeBookId}`,
      })
      continue
    }
    if (pointerBook.authorId !== author.id) {
      errors.push({
        path: `${path}.activeBookId`,
        message: `activeBookId 指向其他作者的作品：${pointerBook.id}`,
      })
    }
    if (pointerBook.status !== 'ACTIVE') {
      errors.push({
        path: `${path}.activeBookId`,
        message: `activeBookId 指向的作品状态为 ${pointerBook.status}，不能充当 ACTIVE 指针`,
      })
    }
    if (activeBooks.length === 0) {
      errors.push({
        path: `${path}.activeBookId`,
        message: '作者没有 ACTIVE 作品时 activeBookId 必须为 null',
      })
    }
  }

  // ---- D. 引用完整性 ----
  // D1. NPC 榜单条目必须引用存在的作品；玩家条目保留项目 ID。
  const playerProjects = Array.isArray(state.careerProjects)
    ? state.careerProjects.filter(isPlainObject)
    : []
  const playerProjectById = new Map<string, Record<string, unknown>>()
  for (const project of playerProjects) {
    if (typeof project.id === 'string') playerProjectById.set(project.id, project)
  }

  for (let i = 0; i < leaderboards.length; i++) {
    const board = leaderboards[i]
    const boardPath = `state.platformEcosystem.leaderboards[${i}]`
    for (let j = 0; j < board.entries.length; j++) {
      const entry = board.entries[j]
      const entryPath = `${boardPath}.entries[${j}]`
      if (entry.type === 'npc') {
        const book = bookById.get(entry.id)
        if (!book) {
          errors.push({
            path: `${entryPath}.id`,
            message: `NPC 榜单条目引用的作品不存在：${entry.id}`,
          })
          continue
        }
        if (book.platformId !== board.platformId) {
          warnings.push({
            path: `${entryPath}.id`,
            message: `作品 ${book.id} 属于 ${book.platformId}，出现在 ${board.platformId} 榜单`,
          })
        }
        continue
      }
      // 玩家条目：保留原 WriterProject.id，项目已退出当前运行集合只作提示，不破坏旧档
      if (entry.id.length === 0) {
        warnings.push({ path: `${entryPath}.id`, message: '玩家项目 ID 为空字符串' })
      }
      const project = playerProjectById.get(entry.id)
      if (!project) {
        warnings.push({
          path: `${entryPath}.id`,
          message: `玩家项目 ${entry.id} 不在当前 careerProjects 中，按历史展示条目保留`,
        })
      } else if (project.professionType !== undefined && typeof project.professionType === 'string' && project.professionType !== 'WRITER') {
        warnings.push({
          path: `${entryPath}.id`,
          message: `玩家项目 ${entry.id} 的职业类型为 ${project.professionType}`,
        })
      }
    }
  }

  // D2. 互动归属：已归属必须存在作者，未归属必须保留旧引用与原因。
  for (let i = 0; i < interactions.length; i++) {
    const interaction = interactions[i]
    const path = `state.platformEcosystem.interactions[${i}]`
    if (interaction.attribution === 'AUTHOR') {
      if (interaction.authorId === null) {
        errors.push({
          path: `${path}.authorId`,
          message: 'attribution 为 AUTHOR 时必须提供 authorId',
        })
      } else if (!authorById.has(interaction.authorId)) {
        errors.push({
          path: `${path}.authorId`,
          message: `已归属互动的作者不存在：${interaction.authorId}`,
        })
      }
    } else {
      if (interaction.authorId !== null) {
        errors.push({
          path: `${path}.authorId`,
          message: `attribution 为 ${interaction.attribution} 时 authorId 必须为 null`,
        })
      }
      if (interaction.npcId.length === 0) {
        errors.push({
          path: `${path}.npcId`,
          message: '未归属互动必须保留原始旧编号',
        })
      }
    }
    if (interaction.bookRef !== undefined) {
      const bookId = interaction.bookRef.bookId
      if (!bookById.has(bookId)) {
        errors.push({
          path: `${path}.bookRef.bookId`,
          message: `引用的作品不存在：${bookId}`,
        })
      }
    }
  }

  // D3. 历史快照不得与当前榜单重复占用同一 (平台, 榜单类型)。
  const activeBoardKeys = new Set(
    leaderboards.map((board) => `${board.platformId}:${board.boardType}`),
  )
  for (let i = 0; i < legacySnapshots.length; i++) {
    const snapshot = legacySnapshots[i]
    const key = `${snapshot.platformId}:${snapshot.boardType}`
    if (activeBoardKeys.has(key)) {
      errors.push({
        path: `state.platformEcosystem.legacyLeaderboards[${i}]`,
        message: `历史快照与当前榜单重复占用 ${key}，异常快照不得参与正常运行引用`,
      })
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  }
}