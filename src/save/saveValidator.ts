/**
 * 存档数据校验
 *
 *  校验原则：
 *  - 不做深度业务规则校验（如精力是否超过上限等），只做结构和类型校验
 *  - 不修改传入数据
 *  - 返回成功/失败 + 错误信息
 *
 *  校验深度分层：
 *  - 根级字段：严格校验（schemaVersion, runId, savedAt 等）
 *  - GameState 核心字段：严格校验（day, slot, stats, actedThisSlot 等）
 *  - 关键嵌套结构：按实际运行依赖深入校验（pathScores、activeTraits、项目/市场、背包、平台生态、作者档案）
 *  - 其他嵌套对象/数组：结构级或宽松校验，避免无必要的业务规则校验
 */

import { LEGACY_SAVE_SCHEMA_VERSION, SAVE_SCHEMA_VERSION } from './saveTypes'
import { NOVEL_PLATFORM_IDS } from '../types/platform'
// S4-B：作品级可选公开元数据按作品所属平台校验分类 ID
import { isSiteCategoryIdForPlatform } from '../data/siteCategories'
import type { ActionType, LifePath } from '../types/game'
import type {
  AuthorEvolutionStage,
  BackgroundTagCategory,
  MainGenre,
  MemeReputation,
  ProfessionType,
  ProjectPhase,
} from '../types/career'
import type { CardGenre, CardQuality } from '../types/event'
import type {
  BoardType,
  NPCCreatorStatus,
  NPCCreatorStyle,
  NovelPlatformId,
} from '../types/platform'

/** 校验错误信息 */
export interface ValidationError {
  path: string
  message: string
}

/** 校验结果 */
export interface ValidationResult {
  valid: boolean
  errors: ValidationError[]
}

/** 校验一个值是否为普通对象（非 null、非数组） */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && !Array.isArray(value)
  )
}

/** 校验一个值是否为数字且不是 NaN/Infinity */
function isValidNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 校验一个值是否为字符串且非空 */
function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

/** 与 GameState 的路线及行动类型保持同步；Record 确保类型新增时校验白名单也必须更新。 */
const LIFE_PATHS: Record<LifePath, true> = {
  BIG_CITY_CREATOR: true,
  HOMETOWN_KOL: true,
  SUBCULTURE_GURU: true,
  REALITY_COMPROMISE: true,
  BALANCED: true,
}

const PROFESSION_TYPES: Record<ProfessionType, true> = {
  WRITER: true,
  UP_HOST: true,
  FILM_CREATOR: true,
}

const PROJECT_PHASES: Record<ProjectPhase, true> = {
  CONCEPT: true,
  DEVELOPING: true,
  LAUNCHED: true,
  COMPLETED: true,
  ABANDONED: true,
}

const MAIN_GENRES: Record<MainGenre, true> = {
  XUANHUAN: true,
  URBAN: true,
  SCI_FI: true,
  SUSPENSE: true,
  GAME: true,
  HISTORY: true,
}

const CARD_QUALITIES: Record<CardQuality, true> = {
  普通: true,
  稀有: true,
  史诗: true,
  传说: true,
}

const CARD_GENRES: Record<CardGenre, true> = {
  人物观察: true,
  喜剧: true,
  情感: true,
  世界观: true,
  哲思: true,
  社会观察: true,
  同人: true,
}

const NOVEL_PLATFORM_ID_SET: ReadonlySet<string> = new Set(NOVEL_PLATFORM_IDS)

/** v1 存档原本必需的四平台生涯；新增平台不得反向放宽其他必需项 */
const LEGACY_NOVEL_PLATFORM_IDS = NOVEL_PLATFORM_IDS.filter((id) => id !== 'HEIMAO')

const NPC_CREATOR_STYLES: Record<NPCCreatorStyle, true> = {
  SPEED_RUN: true,
  QUALITY_MONSTER: true,
  DRAMA_QUEEN: true,
  SLACKER: true,
  TURTLE: true,
}

const NPC_CREATOR_STATUSES: Record<NPCCreatorStatus, true> = {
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

const AUTHOR_EVOLUTION_STAGES: Record<AuthorEvolutionStage, true> = {
  NEWBIE: true,
  RISING_STAR: true,
  MASTER: true,
  LEGEND: true,
}

const BACKGROUND_TAG_CATEGORIES: Record<BackgroundTagCategory, true> = {
  EDUCATION: true,
  PROFESSION: true,
  FAMILY: true,
  PAST_WRITING: true,
}

const MEME_REPUTATIONS: Record<MemeReputation, true> = {
  LEGEND: true,
  INFAMOUS: true,
  FUNNY: true,
}

const VALID_ACTIONS: Record<ActionType, true> = {
  work: true,
  social: true,
  family: true,
  rest: true,
  consume: true,
  parttime: true,
  subculture: true,
  hometown_parttime: true,
  leave: true,
}

/** 校验 PlayerStats 七个核心属性 */
function validatePlayerStats(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '玩家属性必须是对象' })
    return
  }
  const statFields = [
    'savings',
    'health',
    'energy',
    'stress',
    'familyApproval',
    'influence',
    'fans',
  ] as const
  for (const f of statFields) {
    if (!isValidNumber(value[f])) {
      errors.push({
        path: `${basePath}.${f}`,
        message: '必须是有效数字',
      })
    }
  }
}

/** 校验人生路线倾向分数：五条路线都必须存在且为有限数字。 */
function validatePathScores(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '必须是对象' })
    return
  }

  for (const path of Object.keys(LIFE_PATHS) as LifePath[]) {
    if (!isValidNumber(value[path])) {
      errors.push({
        path: `${basePath}.${path}`,
        message: '必须是有效数字',
      })
    }
  }
}

/** 校验当前生效的状态特质及其效果结构。 */
function validateActiveTraits(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }

  const validTraitTypes = new Set(['BUFF', 'DEBUFF'])
  const numericEffectFields = [
    'energyMaxDelta',
    'stressMaxDelta',
    'healthDeltaPerDay',
    'stressDeltaPerDay',
  ] as const

  for (let i = 0; i < value.length; i++) {
    const trait = value[i]
    const traitPath = `${basePath}[${i}]`
    if (!isPlainObject(trait)) {
      errors.push({ path: traitPath, message: '特质条目必须是对象' })
      continue
    }

    for (const field of ['id', 'name', 'description'] as const) {
      if (typeof trait[field] !== 'string') {
        errors.push({
          path: `${traitPath}.${field}`,
          message: '必须是字符串',
        })
      }
    }

    if (typeof trait.type !== 'string' || !validTraitTypes.has(trait.type)) {
      errors.push({
        path: `${traitPath}.type`,
        message: 'type 必须是 BUFF 或 DEBUFF',
      })
    }

    if (!isValidNumber(trait.durationDays)) {
      errors.push({
        path: `${traitPath}.durationDays`,
        message: '必须是有效数字',
      })
    }

    if (!isPlainObject(trait.effects)) {
      errors.push({ path: `${traitPath}.effects`, message: '必须是对象' })
      continue
    }

    for (const field of numericEffectFields) {
      if (
        trait.effects[field] !== undefined &&
        !isValidNumber(trait.effects[field])
      ) {
        errors.push({
          path: `${traitPath}.effects.${field}`,
          message: '必须是有效数字',
        })
      }
    }

    if (trait.effects.disableActions !== undefined) {
      if (!Array.isArray(trait.effects.disableActions)) {
        errors.push({
          path: `${traitPath}.effects.disableActions`,
          message: '必须是行动类型数组',
        })
      } else {
        for (let j = 0; j < trait.effects.disableActions.length; j++) {
          const action = trait.effects.disableActions[j]
          if (
            typeof action !== 'string' ||
            !Object.prototype.hasOwnProperty.call(VALID_ACTIONS, action)
          ) {
            errors.push({
              path: `${traitPath}.effects.disableActions[${j}]`,
              message: '行动类型无效',
            })
          }
        }
      }
    }
  }
}

/** 校验 careerProjects 数组
 *
 *  深度：检查通用项目字段，以及 metrics / stats 的必需数值字段。
 *  不深挖：WriterProject 等职业专属扩展字段；不限制数值业务范围。
 */
function validateCareerProjects(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '作品列表必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const item = value[i]
    const itemPath = `${basePath}[${i}]`
    if (!isPlainObject(item)) {
      errors.push({ path: itemPath, message: '作品条目必须是对象' })
      continue
    }
    if (!isNonEmptyString(item.id)) {
      errors.push({ path: `${itemPath}.id`, message: '必须是非空字符串' })
    }
    if (
      typeof item.professionType !== 'string' ||
      !Object.prototype.hasOwnProperty.call(PROFESSION_TYPES, item.professionType)
    ) {
      errors.push({
        path: `${itemPath}.professionType`,
        message: 'professionType 值无效',
      })
    }
    if (typeof item.title !== 'string') {
      errors.push({ path: `${itemPath}.title`, message: '必须是字符串' })
    }
    if (
      typeof item.phase !== 'string' ||
      !Object.prototype.hasOwnProperty.call(PROJECT_PHASES, item.phase)
    ) {
      errors.push({ path: `${itemPath}.phase`, message: 'phase 值无效' })
    }
    if (!isValidNumber(item.dayCreated)) {
      errors.push({
        path: `${itemPath}.dayCreated`,
        message: '必须是有效数字',
      })
    }
    if (item.dayLaunched !== undefined && !isValidNumber(item.dayLaunched)) {
      errors.push({
        path: `${itemPath}.dayLaunched`,
        message: '必须是有效数字',
      })
    }

    if (item.professionType === 'WRITER' && item.publication !== undefined) {
      const publication = item.publication
      const nonNegativeInt = (value: unknown) =>
        typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
      const validReview = (review: unknown) => isPlainObject(review)
        && nonNegativeInt(review.dueDay) && nonNegativeInt(review.words) && review.words !== 0
        && isValidNumber(review.quality)
      if (!isPlainObject(publication) || typeof publication.synopsis !== 'string' ||
          !nonNegativeInt(publication.draftWords) || !isValidNumber(publication.draftQuality) ||
          (publication.firstPublishedDay !== undefined && !nonNegativeInt(publication.firstPublishedDay)) ||
          (publication.review !== undefined && (publication.firstPublishedDay !== undefined || !validReview(publication.review)))) {
        errors.push({ path: `${itemPath}.publication`, message: '作品草稿或发布记录无效' })
      }
    }

    // 三维核心质量与生产进度：只检查有限数字，不限制范围。
    const numericFields = [
      'quality',
      'commerciality',
      'memeValue',
      'progress',
      'totalWorkload',
    ] as const
    for (const field of numericFields) {
      if (!isValidNumber(item[field])) {
        errors.push({
          path: `${itemPath}.${field}`,
          message: '必须是有效数字',
        })
      }
    }

    const metricFields = [
      'viewsOrReaders',
      'fanConversionRate',
      'hypeDecay',
      'currentHype',
    ] as const
    if (!isPlainObject(item.metrics)) {
      errors.push({ path: `${itemPath}.metrics`, message: '必须是对象' })
    } else {
      for (const field of metricFields) {
        if (!isValidNumber(item.metrics[field])) {
          errors.push({
            path: `${itemPath}.metrics.${field}`,
            message: '必须是有效数字',
          })
        }
      }
    }

    const statFields = [
      'totalRevenue',
      'totalFansGained',
      'bugOrControversy',
      'ipValue',
    ] as const
    if (!isPlainObject(item.stats)) {
      errors.push({ path: `${itemPath}.stats`, message: '必须是对象' })
    } else {
      for (const field of statFields) {
        if (!isValidNumber(item.stats[field])) {
          errors.push({
            path: `${itemPath}.stats.${field}`,
            message: '必须是有效数字',
          })
        }
      }
    }
  }
}

/** 校验市场趋势：必需字段、题材/标签数组及饱和度映射。 */
function validateMarketTrend(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '必须是对象' })
    return
  }

  if (typeof value.id !== 'string') {
    errors.push({ path: `${basePath}.id`, message: '必须是字符串' })
  }
  if (typeof value.name !== 'string') {
    errors.push({ path: `${basePath}.name`, message: '必须是字符串' })
  }

  if (!Array.isArray(value.hotGenres)) {
    errors.push({ path: `${basePath}.hotGenres`, message: '必须是题材数组' })
  } else {
    for (let i = 0; i < value.hotGenres.length; i++) {
      const genre = value.hotGenres[i]
      if (
        typeof genre !== 'string' ||
        !Object.prototype.hasOwnProperty.call(MAIN_GENRES, genre)
      ) {
        errors.push({
          path: `${basePath}.hotGenres[${i}]`,
          message: '题材类型无效',
        })
      }
    }
  }

  for (const field of ['hotTags', 'hotGimmicks'] as const) {
    if (!Array.isArray(value[field])) {
      errors.push({ path: `${basePath}.${field}`, message: '必须是字符串数组' })
    } else {
      for (let i = 0; i < value[field].length; i++) {
        if (typeof value[field][i] !== 'string') {
          errors.push({
            path: `${basePath}.${field}[${i}]`,
            message: '数组元素必须是字符串',
          })
        }
      }
    }
  }

  if (!isValidNumber(value.decayDays)) {
    errors.push({ path: `${basePath}.decayDays`, message: '必须是有效数字' })
  }

  if (!isPlainObject(value.saturation)) {
    errors.push({ path: `${basePath}.saturation`, message: '必须是对象' })
  } else {
    for (const key of Object.keys(value.saturation)) {
      if (!isValidNumber(value.saturation[key])) {
        errors.push({
          path: `${basePath}.saturation.${key}`,
          message: '必须是有效数字',
        })
      }
    }
  }

  for (const field of ['favoredGenre', 'tone'] as const) {
    if (value[field] !== undefined && typeof value[field] !== 'string') {
      errors.push({ path: `${basePath}.${field}`, message: '必须是字符串' })
    }
  }
}

/** 校验字符串数组；只检查元素类型，不校验内容语义。 */
function validateStringArray(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是字符串数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    if (typeof value[i] !== 'string') {
      errors.push({ path: `${basePath}[${i}]`, message: '数组元素必须是字符串' })
    }
  }
}

/** 校验普通对象中的所有数值映射项。 */
function validateNumberRecord(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '必须是对象' })
    return
  }
  for (const key of Object.keys(value)) {
    if (!isValidNumber(value[key])) {
      errors.push({ path: `${basePath}.${key}`, message: '必须是有效数字' })
    }
  }
}

/** 校验灵感卡牌背包：按 InspirationCard 类型检查卡牌本体。 */
function validateInventory(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const card = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(card)) {
      errors.push({ path, message: '卡牌必须是对象' })
      continue
    }
    for (const field of ['id', 'name', 'description'] as const) {
      if (typeof card[field] !== 'string') {
        errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
      }
    }
    if (
      typeof card.quality !== 'string' ||
      !Object.prototype.hasOwnProperty.call(CARD_QUALITIES, card.quality)
    ) {
      errors.push({ path: `${path}.quality`, message: '卡牌稀有度无效' })
    }
    if (
      typeof card.genre !== 'string' ||
      !Object.prototype.hasOwnProperty.call(CARD_GENRES, card.genre)
    ) {
      errors.push({ path: `${path}.genre`, message: '卡牌题材无效' })
    }
    for (const field of ['viralRate', 'familyApprovalCost'] as const) {
      if (card[field] !== undefined && !isValidNumber(card[field])) {
        errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
      }
    }
  }
}

/** 校验写作灵感背包。 */
function validateInspirations(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const inspiration = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(inspiration)) {
      errors.push({ path, message: '灵感条目必须是对象' })
      continue
    }
    for (const field of ['id', 'name', 'description', 'source'] as const) {
      if (typeof inspiration[field] !== 'string') {
        errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
      }
    }
    if (!isPlainObject(inspiration.statBonus)) {
      errors.push({ path: `${path}.statBonus`, message: '必须是对象' })
    } else {
      for (const field of ['quality', 'commerciality', 'memeValue'] as const) {
        if (
          inspiration.statBonus[field] !== undefined &&
          !isValidNumber(inspiration.statBonus[field])
        ) {
          errors.push({
            path: `${path}.statBonus.${field}`,
            message: '必须是有效数字',
          })
        }
      }
    }
    if (inspiration.specialTag !== undefined && typeof inspiration.specialTag !== 'string') {
      errors.push({ path: `${path}.specialTag`, message: '必须是字符串' })
    }
  }
}

/** 校验已解锁的作者梗。 */
function validateUnlockedMemes(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const meme = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(meme)) {
      errors.push({ path, message: '作者梗必须是对象' })
      continue
    }
    for (const field of ['id', 'name', 'originBookTitle'] as const) {
      if (typeof meme[field] !== 'string') {
        errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
      }
    }
    if (
      typeof meme.reputation !== 'string' ||
      !Object.prototype.hasOwnProperty.call(MEME_REPUTATIONS, meme.reputation)
    ) {
      errors.push({ path: `${path}.reputation`, message: '作者梗口碑类型无效' })
    }
    if (!isValidNumber(meme.usageCount)) {
      errors.push({ path: `${path}.usageCount`, message: '必须是有效数字' })
    }
    if (meme.lastUsedDay !== undefined && !isValidNumber(meme.lastUsedDay)) {
      errors.push({ path: `${path}.lastUsedDay`, message: '必须是有效数字' })
    }
  }
}

/** 校验平台生态中的 NPC 同行数组。 */
function validatePlatformNpcs(value: unknown, errors: ValidationError[], basePath: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  const numericFields = [
    'hype', 'wordCount', 'quality', 'commerciality', 'memeValue',
    'readerRetention', 'consecutiveDailyUpdates', 'bookAgeDays', 'relationship',
  ] as const
  for (let i = 0; i < value.length; i++) {
    const npc = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(npc)) {
      errors.push({ path, message: 'NPC 条目必须是对象' })
      continue
    }
    for (const field of ['id', 'name', 'currentBookTitle'] as const) {
      if (typeof npc[field] !== 'string') errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
    if (typeof npc.style !== 'string' || !Object.prototype.hasOwnProperty.call(NPC_CREATOR_STYLES, npc.style)) {
      errors.push({ path: `${path}.style`, message: 'NPC 风格无效' })
    }
    if (typeof npc.platformId !== 'string' || !NOVEL_PLATFORM_ID_SET.has(npc.platformId)) {
      errors.push({ path: `${path}.platformId`, message: '平台 ID 无效' })
    }
    if (typeof npc.status !== 'string' || !Object.prototype.hasOwnProperty.call(NPC_CREATOR_STATUSES, npc.status)) {
      errors.push({ path: `${path}.status`, message: 'NPC 状态无效' })
    }
    for (const field of numericFields) {
      if (!isValidNumber(npc[field])) errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
    if (typeof npc.hasMetPlayer !== 'boolean') errors.push({ path: `${path}.hasMetPlayer`, message: '必须是布尔值' })
    // S3-B1：可选公开作品元数据；存在时才校验，旧记录缺失即保持未分类
    // S4-B：分类 ID 必须属于该作品所属平台（松果与南窗不可互用）
    if (npc.siteMeta !== undefined) {
      if (!isPlainObject(npc.siteMeta)) {
        errors.push({ path: `${path}.siteMeta`, message: '必须是对象' })
      } else {
        const npcPlatformId =
          typeof npc.platformId === 'string' && NOVEL_PLATFORM_ID_SET.has(npc.platformId)
            ? (npc.platformId as NovelPlatformId)
            : null
        if (
          npcPlatformId !== null &&
          !isSiteCategoryIdForPlatform(npcPlatformId, npc.siteMeta.categoryId)
        ) {
          errors.push({ path: `${path}.siteMeta.categoryId`, message: '站点分类 ID 无效' })
        }
        if (
          typeof npc.siteMeta.synopsis !== 'string' ||
          npc.siteMeta.synopsis.trim().length === 0
        ) {
          errors.push({ path: `${path}.siteMeta.synopsis`, message: '简介必须是非空字符串' })
        }
      }
    }
  }
}

/** 校验平台榜单及其条目。 */
function validatePlatformLeaderboards(value: unknown, errors: ValidationError[], basePath: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const board = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(board)) {
      errors.push({ path, message: '榜单必须是对象' })
      continue
    }
    if (typeof board.platformId !== 'string' || !NOVEL_PLATFORM_ID_SET.has(board.platformId)) {
      errors.push({ path: `${path}.platformId`, message: '平台 ID 无效' })
    }
    if (typeof board.boardType !== 'string' || !Object.prototype.hasOwnProperty.call(BOARD_TYPES, board.boardType)) {
      errors.push({ path: `${path}.boardType`, message: '榜单类型无效' })
    }
    if (!isValidNumber(board.updatedDay)) errors.push({ path: `${path}.updatedDay`, message: '必须是有效数字' })
    if (!Array.isArray(board.entries)) {
      errors.push({ path: `${path}.entries`, message: '必须是数组' })
    } else {
      for (let j = 0; j < board.entries.length; j++) {
        const entry = board.entries[j]
        const entryPath = `${path}.entries[${j}]`
        if (!isPlainObject(entry)) {
          errors.push({ path: entryPath, message: '榜单条目必须是对象' })
          continue
        }
        if (entry.type !== 'player' && entry.type !== 'npc') errors.push({ path: `${entryPath}.type`, message: '必须是 player 或 npc' })
        for (const field of ['id', 'title', 'author'] as const) {
          if (typeof entry[field] !== 'string') errors.push({ path: `${entryPath}.${field}`, message: '必须是字符串' })
        }
        for (const field of ['rank', 'score'] as const) {
          if (!isValidNumber(entry[field])) errors.push({ path: `${entryPath}.${field}`, message: '必须是有效数字' })
        }
      }
    }
  }
}

/** 校验平台传闻。 */
function validatePlatformRumors(value: unknown, errors: ValidationError[], basePath: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const rumor = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(rumor)) {
      errors.push({ path, message: '传闻条目必须是对象' })
      continue
    }
    for (const field of ['id', 'text'] as const) {
      if (typeof rumor[field] !== 'string') errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
    if (!isValidNumber(rumor.day)) errors.push({ path: `${path}.day`, message: '必须是有效数字' })
    if (typeof rumor.platformId !== 'string' || !NOVEL_PLATFORM_ID_SET.has(rumor.platformId)) {
      errors.push({ path: `${path}.platformId`, message: '平台 ID 无效' })
    }
    if (typeof rumor.involvesPlayer !== 'boolean') errors.push({ path: `${path}.involvesPlayer`, message: '必须是布尔值' })
  }
}

/** 校验 NPC 对玩家的互动记录。 */
function validatePlatformInteractions(value: unknown, errors: ValidationError[], basePath: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  const validTypes = { CHAPTER_REC: true, ROAST: true, PRAISE: true }
  for (let i = 0; i < value.length; i++) {
    const interaction = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(interaction)) {
      errors.push({ path, message: '互动记录必须是对象' })
      continue
    }
    for (const field of ['id', 'npcId', 'npcName', 'text'] as const) {
      if (typeof interaction[field] !== 'string') errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
    if (!isValidNumber(interaction.day)) errors.push({ path: `${path}.day`, message: '必须是有效数字' })
    if (typeof interaction.platformId !== 'string' || !NOVEL_PLATFORM_ID_SET.has(interaction.platformId)) {
      errors.push({ path: `${path}.platformId`, message: '平台 ID 无效' })
    }
    if (typeof interaction.type !== 'string' || !Object.prototype.hasOwnProperty.call(validTypes, interaction.type)) {
      errors.push({ path: `${path}.type`, message: '互动类型无效' })
    }
    if (interaction.effect !== undefined) {
      if (!isPlainObject(interaction.effect)) {
        errors.push({ path: `${path}.effect`, message: '必须是对象' })
      } else {
        for (const field of ['hype', 'retention', 'controversy', 'relationshipDelta'] as const) {
          if (interaction.effect[field] !== undefined && !isValidNumber(interaction.effect[field])) {
            errors.push({ path: `${path}.effect.${field}`, message: '必须是有效数字' })
          }
        }
      }
    }
  }
}

/** 校验跨平台 meme 趋势。 */
function validatePlatformMemeTrends(value: unknown, errors: ValidationError[], basePath: string): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '必须是数组' })
    return
  }
  for (let i = 0; i < value.length; i++) {
    const trend = value[i]
    const path = `${basePath}[${i}]`
    if (!isPlainObject(trend)) {
      errors.push({ path, message: 'meme 趋势必须是对象' })
      continue
    }
    for (const field of ['memeId', 'memeName', 'originBookTitle'] as const) {
      if (typeof trend[field] !== 'string') errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
    }
    for (const field of ['heat', 'references'] as const) {
      if (!isValidNumber(trend[field])) errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
    }
    if (typeof trend.platformId !== 'string' || !NOVEL_PLATFORM_ID_SET.has(trend.platformId)) {
      errors.push({ path: `${path}.platformId`, message: '平台 ID 无效' })
    }
  }
}

/** 校验 platformEcosystem 的全部五类子数组及其元素结构。 */
function validatePlatformEcosystem(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '平台生态必须是对象' })
    return
  }
  validatePlatformNpcs(value.npcs, errors, `${basePath}.npcs`)
  validatePlatformLeaderboards(value.leaderboards, errors, `${basePath}.leaderboards`)
  validatePlatformRumors(value.rumors, errors, `${basePath}.rumors`)
  validatePlatformInteractions(value.interactions, errors, `${basePath}.interactions`)
  validatePlatformMemeTrends(value.memeTrends, errors, `${basePath}.memeTrends`)
}

/** 校验作者档案中的身份履历与五维技能细节。 */
function validateAuthorProfile(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '作者档案必须是对象' })
    return
  }
  if (typeof value.penName !== 'string') errors.push({ path: `${basePath}.penName`, message: '必须是字符串' })
  if (typeof value.evolutionStage !== 'string' || !Object.prototype.hasOwnProperty.call(AUTHOR_EVOLUTION_STAGES, value.evolutionStage)) {
    errors.push({ path: `${basePath}.evolutionStage`, message: '作者进化阶段无效' })
  }

  if (!isPlainObject(value.skills)) {
    errors.push({ path: `${basePath}.skills`, message: '必须是对象' })
  } else {
    for (const field of ['prose', 'pacing', 'structure', 'marketInsight'] as const) {
      if (!isValidNumber(value.skills[field])) errors.push({ path: `${basePath}.skills.${field}`, message: '必须是有效数字' })
    }
    validateNumberRecord(value.skills.domainKnowledge, errors, `${basePath}.skills.domainKnowledge`)
    const speed = value.skills.writingSpeed
    if (speed !== undefined && (!isValidNumber(speed) || Number(speed) < 0 || Number(speed) > 100)) {
      errors.push({ path: `${basePath}.skills.writingSpeed`, message: '手速必须在 0–100 之间' })
    }
  }

  const practice = value.writingPractice
  if (practice !== undefined) {
    if (!isPlainObject(practice)) {
      errors.push({ path: `${basePath}.writingPractice`, message: '写作经历必须是对象' })
    } else {
      for (const field of ['writingDays', 'rushDays', 'revisionDays', 'lastWritingDay', 'lastRushDay', 'lastRevisionDay'] as const) {
        const count = practice[field]
        if (field.startsWith('last') && count === undefined) continue
        if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
          errors.push({ path: `${basePath}.writingPractice.${field}`, message: '必须是非负整数' })
        }
      }
      if (!Array.isArray(practice.specialties)
        || practice.specialties.some((id) => id !== 'efficient-drafting' && id !== 'plot-revision')
        || new Set(practice.specialties).size !== practice.specialties.length) {
        errors.push({ path: `${basePath}.writingPractice.specialties`, message: '创作专长列表无效' })
      }
    }
  }

  if (!Array.isArray(value.backgrounds)) {
    errors.push({ path: `${basePath}.backgrounds`, message: '必须是数组' })
  } else {
    for (let i = 0; i < value.backgrounds.length; i++) {
      const background = value.backgrounds[i]
      const path = `${basePath}.backgrounds[${i}]`
      if (!isPlainObject(background)) {
        errors.push({ path, message: '履历条目必须是对象' })
        continue
      }
      for (const field of ['id', 'name', 'description'] as const) {
        if (typeof background[field] !== 'string') errors.push({ path: `${path}.${field}`, message: '必须是字符串' })
      }
      if (typeof background.category !== 'string' || !Object.prototype.hasOwnProperty.call(BACKGROUND_TAG_CATEGORIES, background.category)) {
        errors.push({ path: `${path}.category`, message: '履历分类无效' })
      }
      if (!isPlainObject(background.skillModifiers)) {
        errors.push({ path: `${path}.skillModifiers`, message: '必须是对象' })
      } else {
        for (const field of ['prose', 'pacing', 'structure', 'marketInsight'] as const) {
          if (background.skillModifiers[field] !== undefined && !isValidNumber(background.skillModifiers[field])) {
            errors.push({ path: `${path}.skillModifiers.${field}`, message: '必须是有效数字' })
          }
        }
        if (background.skillModifiers.domainKnowledge !== undefined) {
          validateNumberRecord(background.skillModifiers.domainKnowledge, errors, `${path}.skillModifiers.domainKnowledge`)
        }
      }
      if (!Array.isArray(background.genreSynergies)) {
        errors.push({ path: `${path}.genreSynergies`, message: '必须是数组' })
      } else {
        for (let j = 0; j < background.genreSynergies.length; j++) {
          const synergy = background.genreSynergies[j]
          const synergyPath = `${path}.genreSynergies[${j}]`
          if (!isPlainObject(synergy)) {
            errors.push({ path: synergyPath, message: '题材加成必须是对象' })
            continue
          }
          if (typeof synergy.targetGenre !== 'string' || !Object.prototype.hasOwnProperty.call(MAIN_GENRES, synergy.targetGenre)) {
            errors.push({ path: `${synergyPath}.targetGenre`, message: '题材类型无效' })
          }
          for (const field of ['qualityBonus', 'commercialityBonus', 'retentionBonus'] as const) {
            if (field === 'qualityBonus' && !isValidNumber(synergy[field])) {
              errors.push({ path: `${synergyPath}.${field}`, message: '必须是有效数字' })
            } else if (field !== 'qualityBonus' && synergy[field] !== undefined && !isValidNumber(synergy[field])) {
              errors.push({ path: `${synergyPath}.${field}`, message: '必须是有效数字' })
            }
          }
          validateStringArray(synergy.uniqueReaderComments, errors, `${synergyPath}.uniqueReaderComments`)
          if (typeof synergy.synergyName !== 'string') errors.push({ path: `${synergyPath}.synergyName`, message: '必须是字符串' })
          if (synergy.requiredDomain !== undefined) {
            if (!isPlainObject(synergy.requiredDomain)) {
              errors.push({ path: `${synergyPath}.requiredDomain`, message: '必须是对象' })
            } else {
              if (typeof synergy.requiredDomain.domain !== 'string') errors.push({ path: `${synergyPath}.requiredDomain.domain`, message: '必须是字符串' })
              if (!isValidNumber(synergy.requiredDomain.min)) errors.push({ path: `${synergyPath}.requiredDomain.min`, message: '必须是有效数字' })
            }
          }
        }
      }
      if (background.globalEffects !== undefined) {
        if (!isPlainObject(background.globalEffects)) {
          errors.push({ path: `${path}.globalEffects`, message: '必须是对象' })
        } else {
          for (const field of ['startingFans', 'retentionModifier', 'readerMoodModifier', 'initialControversy'] as const) {
            if (background.globalEffects[field] !== undefined && !isValidNumber(background.globalEffects[field])) {
              errors.push({ path: `${path}.globalEffects.${field}`, message: '必须是有效数字' })
            }
          }
        }
      }
    }
  }
}

/** 校验作家生涯档案的题材掌握度与平台累计数据。 */
function validateWriterCareerProfile(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
  platformIds: readonly NovelPlatformId[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '作家生涯档案必须是对象' })
    return
  }
  for (const field of ['totalCompletedBooks', 'totalAbandonedBooks'] as const) {
    if (!isValidNumber(value[field])) errors.push({ path: `${basePath}.${field}`, message: '必须是有效数字' })
  }
  validateStringArray(value.unlockedStyleTraits, errors, `${basePath}.unlockedStyleTraits`)

  if (!isPlainObject(value.genreMastery)) {
    errors.push({ path: `${basePath}.genreMastery`, message: '必须是对象' })
  } else {
    for (const genre of Object.keys(MAIN_GENRES) as MainGenre[]) {
      const mastery = value.genreMastery[genre]
      const path = `${basePath}.genreMastery.${genre}`
      if (!isPlainObject(mastery)) {
        errors.push({ path, message: '题材掌握度必须是对象' })
        continue
      }
      if (mastery.genre !== genre) errors.push({ path: `${path}.genre`, message: '题材标识必须与映射键一致' })
      for (const field of ['completedCount', 'totalWordCount', 'proficiency'] as const) {
        if (!isValidNumber(mastery[field])) errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
      }
    }
  }

  if (!isPlainObject(value.platformCareer)) {
    errors.push({ path: `${basePath}.platformCareer`, message: '必须是对象' })
  } else {
    for (const platformId of platformIds) {
      const career = value.platformCareer[platformId]
      const path = `${basePath}.platformCareer.${platformId}`
      if (!isPlainObject(career)) {
        errors.push({ path, message: '平台生涯数据必须是对象' })
        continue
      }
      for (const field of ['totalRevenue', 'totalFans'] as const) {
        if (!isValidNumber(career[field])) errors.push({ path: `${path}.${field}`, message: '必须是有效数字' })
      }
      if (typeof career.currentRankId !== 'string') errors.push({ path: `${path}.currentRankId`, message: '必须是字符串' })
    }
  }
}

/** 校验 pendingYearSummary（null 或 YearSummary 对象）
 *
 *  深度：非 null 时检查：
 *  - 年份 / 起止天
 *  - 起止属性快照（startStats / endStats）
 *  - 起止作家生涯档案快照（startWriterProfile / endWriterProfile）
 *  - 核心统计数字（wordCountDelta / revenueDelta / fansDelta / completedBooks / abandonedBooks）
 *  - majorEvents 数组（逐项检查字符串类型）、nextYearForecast 字符串（年度总结界面直接读取）
 *  不深挖：majorEvents 各字符串内容、nextYearForecast 文案。
 */
function validatePendingYearSummary(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
  platformIds: readonly NovelPlatformId[],
): void {
  if (value === null) return
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '年度总结必须是对象或 null' })
    return
  }
  if (!isValidNumber(value.year)) {
    errors.push({ path: `${basePath}.year`, message: '必须是有效数字' })
  }
  if (!isValidNumber(value.startDay)) {
    errors.push({ path: `${basePath}.startDay`, message: '必须是有效数字' })
  }
  if (!isValidNumber(value.endDay)) {
    errors.push({ path: `${basePath}.endDay`, message: '必须是有效数字' })
  }
  validatePlayerStats(value.startStats, errors, `${basePath}.startStats`)
  validatePlayerStats(value.endStats, errors, `${basePath}.endStats`)
  validateWriterCareerProfile(
    value.startWriterProfile,
    errors,
    `${basePath}.startWriterProfile`,
    platformIds,
  )
  validateWriterCareerProfile(
    value.endWriterProfile,
    errors,
    `${basePath}.endWriterProfile`,
    platformIds,
  )
  if (!isPlainObject(value.stats)) {
    errors.push({ path: `${basePath}.stats`, message: '必须是对象' })
  } else {
    const statFields = [
      'wordCountDelta',
      'revenueDelta',
      'fansDelta',
      'completedBooks',
      'abandonedBooks',
    ] as const
    for (const f of statFields) {
      if (!isValidNumber(value.stats[f])) {
        errors.push({
          path: `${basePath}.stats.${f}`,
          message: '必须是有效数字',
        })
      }
    }
  }
  if (!Array.isArray(value.majorEvents)) {
    errors.push({ path: `${basePath}.majorEvents`, message: '必须是字符串数组' })
  } else {
    for (let i = 0; i < value.majorEvents.length; i++) {
      if (typeof value.majorEvents[i] !== 'string') {
        errors.push({
          path: `${basePath}.majorEvents[${i}]`,
          message: '数组元素必须是字符串',
        })
      }
    }
  }
  if (typeof value.nextYearForecast !== 'string') {
    errors.push({
      path: `${basePath}.nextYearForecast`,
      message: '必须是字符串',
    })
  }
}

/** 校验 yearStartSnapshot
 *
 *  深度：检查 day、stats、writerCareerProfile、totalWordCount。
 */
function validateYearStartSnapshot(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
  platformIds: readonly NovelPlatformId[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '年初快照必须是对象' })
    return
  }
  if (!isValidNumber(value.day)) {
    errors.push({ path: `${basePath}.day`, message: '必须是有效数字' })
  }
  validatePlayerStats(value.stats, errors, `${basePath}.stats`)
  validateWriterCareerProfile(
    value.writerCareerProfile,
    errors,
    `${basePath}.writerCareerProfile`,
    platformIds,
  )
  if (!isValidNumber(value.totalWordCount)) {
    errors.push({
      path: `${basePath}.totalWordCount`,
      message: '必须是有效数字',
    })
  }
}

/** 校验 GameState 关键字段
 *
 *  不校验每个字段的业务范围，只确保结构完整和类型正确。
 *  顶层必需字段全部检查存在性和基本类型；
 *  嵌套对象/数组按深度分层校验；关键存档结构按真实类型深入检查字段。
 *  注意：可选 / 可空字段不会误判为错误。
 */
function validateGameState(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
  platformIds: readonly NovelPlatformId[],
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: 'GameState 必须是对象' })
    return
  }

  // ---- 基础标识字段 ----
  if (!isValidNumber(value.day)) {
    errors.push({ path: `${basePath}.day`, message: '必须是有效数字' })
  }

  if (
    value.slot !== 'morning' &&
    value.slot !== 'afternoon' &&
    value.slot !== 'evening'
  ) {
    errors.push({ path: `${basePath}.slot`, message: '时段值无效' })
  }

  if (typeof value.professionType !== 'string') {
    errors.push({ path: `${basePath}.professionType`, message: '必须是字符串' })
  }

  if (typeof value.location !== 'string') {
    errors.push({ path: `${basePath}.location`, message: '必须是字符串' })
  }

  // ---- 玩家属性（深度校验 7 个核心字段） ----
  validatePlayerStats(value.stats, errors, `${basePath}.stats`)

  // ---- 布尔状态字段 ----
  const booleanFields = [
    'actedThisSlot',
    'partTimeLock',
    'workedToday',
    'realityPunchTriggered',
    'leaveUsedToday',
    'waterModeActive',
    'routineLeaveActive',
  ] as const
  for (const f of booleanFields) {
    if (typeof value[f] !== 'boolean') {
      errors.push({
        path: `${basePath}.${String(f)}`,
        message: '必须是布尔值',
      })
    }
  }

  // ---- 数值字段 ----
  const numberFields = [
    'consecutivePartTimeDays',
    'totalPartTimeDays',
    'subcultureReputation',
    'examProgress',
    'leaveTokens',
    'waterWordsUsedToday',
    'storedDrafts',
    'draftsStoredToday',
    'leaveDelaySlots',
  ] as const
  for (const f of numberFields) {
    if (!isValidNumber(value[f])) {
      errors.push({
        path: `${basePath}.${String(f)}`,
        message: '必须是有效数字',
      })
    }
  }

  // ---- 可空字符串字段 ----
  if (value.availableEncounter !== null && typeof value.availableEncounter !== 'string') {
    errors.push({
      path: `${basePath}.availableEncounter`,
      message: '必须是字符串或 null',
    })
  }

  // ---- 字符串字段 ----
  const stringFields = [
    'authorRank',
    'housingId',
  ] as const
  for (const f of stringFields) {
    if (typeof value[f] !== 'string') {
      errors.push({
        path: `${basePath}.${String(f)}`,
        message: '必须是字符串',
      })
    }
  }

  // ---- 数组字段：三个背包/遗产数组深入校验，其余 ID 列表检查数组结构 ----
  validateInventory(value.inventory, errors, `${basePath}.inventory`)
  validateInspirations(value.inspirations, errors, `${basePath}.inspirations`)
  validateUnlockedMemes(value.unlockedMemes, errors, `${basePath}.unlockedMemes`)

  const arrayFields = [
    'ownedEquipmentIds',
    'activeInsuranceIds',
    'unlockedAuthorTitleIds',
    'newUnlockedAchievementIds',
  ] as const
  for (const f of arrayFields) {
    if (!Array.isArray(value[f])) {
      errors.push({ path: `${basePath}.${String(f)}`, message: '必须是数组' })
    }
  }

  // ---- 关键嵌套结构 ----
  validateActiveTraits(value.activeTraits, errors, `${basePath}.activeTraits`)
  validatePathScores(value.pathScores, errors, `${basePath}.pathScores`)

  // ---- 市场趋势（检查必需字段及其内部结构） ----
  validateMarketTrend(value.marketTrend, errors, `${basePath}.marketTrend`)

  // ---- 作品列表（深度校验每个项目的标识与三维质量） ----
  validateCareerProjects(
    value.careerProjects,
    errors,
    `${basePath}.careerProjects`,
  )

  // ---- 平台生态（结构级校验 5 个子数组） ----
  validatePlatformEcosystem(
    value.platformEcosystem,
    errors,
    `${basePath}.platformEcosystem`,
  )

  // ---- 作者档案（五维技能 + 履历 + 进化阶段） ----
  validateAuthorProfile(
    value.authorProfile,
    errors,
    `${basePath}.authorProfile`,
  )

  // ---- 作家生涯档案 ----
  validateWriterCareerProfile(
    value.writerCareerProfile,
    errors,
    `${basePath}.writerCareerProfile`,
    platformIds,
  )

  // ---- 待处理年度总结（null 或对象） ----
  validatePendingYearSummary(
    value.pendingYearSummary,
    errors,
    `${basePath}.pendingYearSummary`,
    platformIds,
  )

  // ---- 年初快照 ----
  validateYearStartSnapshot(
    value.yearStartSnapshot,
    errors,
    `${basePath}.yearStartSnapshot`,
    platformIds,
  )
}

/** 校验日志数组
 *
 *  深度：检查 id、day、slot、kind、text 全部字段。
 *  slot 和 kind 使用枚举白名单，避免非法值导致渲染异常。
 */
function validateLogs(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!Array.isArray(value)) {
    errors.push({ path: basePath, message: '日志必须是数组' })
    return
  }
  const validSlots = new Set(['morning', 'afternoon', 'evening'])
  const validKinds = new Set([
    'info',
    'gain',
    'loss',
    'event',
    'system',
    'celebrate',
  ])
  for (let i = 0; i < value.length; i++) {
    const entry = value[i]
    const entryPath = `${basePath}[${i}]`
    if (!isPlainObject(entry)) {
      errors.push({
        path: entryPath,
        message: '日志条目必须是对象',
      })
      continue
    }
    if (!isValidNumber(entry.id)) {
      errors.push({
        path: `${entryPath}.id`,
        message: '日志 id 必须是有效数字',
      })
    }
    if (!isValidNumber(entry.day)) {
      errors.push({
        path: `${entryPath}.day`,
        message: '日志 day 必须是有效数字',
      })
    }
    if (!validSlots.has(String(entry.slot))) {
      errors.push({
        path: `${entryPath}.slot`,
        message: `slot 必须是 morning/afternoon/evening 之一`,
      })
    }
    if (!validKinds.has(String(entry.kind))) {
      errors.push({
        path: `${entryPath}.kind`,
        message: `kind 必须是 info/gain/loss/event/system/celebrate 之一`,
      })
    }
    if (typeof entry.text !== 'string') {
      errors.push({
        path: `${entryPath}.text`,
        message: '日志文本必须是字符串',
      })
    }
  }
}

/** 校验事件链运行态
 *
 *  深度：除了类型和基本合法性，还检查状态一致性：
 *  - chainId 为 null 时，stepId 也必须为 null，stepDepth 必须为 0（无事件链进行中）
 *  - chainId 非 null 时，stepId 也必须非 null（处于事件链中时必须有当前步骤）
 *  - stepDepth 必须为非负整数（不接受小数）
 *
 *  注意：校验器无法访问静态事件链配置数据，因此无法验证
 *        chainId 是否指向真实存在的事件链、stepId 是否
 *        属于该链。这些检查应由游戏恢复逻辑在有配置
 *        数据的上下文中完成。若校验器无法识别 chainId/stepId，
 *        不应当阻止存档通过结构校验。
 */
function validateEventChainState(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '事件链状态必须是对象' })
    return
  }
  const hasChain = value.chainId !== null
  const hasStep = value.stepId !== null

  if (value.chainId !== null && !isNonEmptyString(value.chainId)) {
    errors.push({
      path: `${basePath}.chainId`,
      message: 'chainId 必须是非空字符串或 null',
    })
  }
  if (value.stepId !== null && !isNonEmptyString(value.stepId)) {
    errors.push({
      path: `${basePath}.stepId`,
      message: 'stepId 必须是非空字符串或 null',
    })
  }
  if (!isValidNumber(value.stepDepth)) {
    errors.push({
      path: `${basePath}.stepDepth`,
      message: 'stepDepth 必须是有效数字',
    })
  } else if (!Number.isInteger(value.stepDepth)) {
    errors.push({
      path: `${basePath}.stepDepth`,
      message: 'stepDepth 必须是整数',
    })
  } else if (value.stepDepth < 0) {
    errors.push({
      path: `${basePath}.stepDepth`,
      message: 'stepDepth 不能为负数',
    })
  }

  // 一致性检查
  if (hasChain && !hasStep) {
    errors.push({
      path: basePath,
      message: 'chainId 存在但 stepId 为 null：处于事件链中时必须有当前步骤',
    })
  }
  if (!hasChain && hasStep) {
    errors.push({
      path: basePath,
      message: 'chainId 为 null 但 stepId 存在：无事件链时不应有当前步骤',
    })
  }
  if (!hasChain && isValidNumber(value.stepDepth) && (value.stepDepth as number) !== 0) {
    errors.push({
      path: `${basePath}.stepDepth`,
      message: '无事件链时 stepDepth 必须为 0',
    })
  }
}

/** 校验 pendingEvent（GameEvent 弹窗事件）
 *
 *  深度：检查事件恢复和展示所需的关键字段。
 *  - id/type/title/tone/text：事件标识与渲染必需字段
 *  - effects：效果摘要数组（逐项检查字符串类型，用于展示）
 *  - options：可选，若存在则校验选项文本、属性效果及可选展示/地点字段
 *  不校验属性变化范围，也不检查 getCard 是否指向真实卡牌。
 */
function validatePendingEvent(
  value: unknown,
  errors: ValidationError[],
  basePath: string,
): void {
  if (value === null) return
  if (!isPlainObject(value)) {
    errors.push({ path: basePath, message: '待处理事件必须是对象或 null' })
    return
  }
  if (!isValidNumber(value.id)) {
    errors.push({ path: `${basePath}.id`, message: '事件 id 必须是数字' })
  }
  const validTypes = new Set([
    'reality_punch',
    'stress_breakdown',
    'major_branch',
  ])
  if (!validTypes.has(String(value.type))) {
    errors.push({
      path: `${basePath}.type`,
      message: 'type 必须是 reality_punch/stress_breakdown/major_branch 之一',
    })
  }
  if (typeof value.title !== 'string' || value.title.length === 0) {
    errors.push({ path: `${basePath}.title`, message: '事件标题必须是非空字符串' })
  }
  if (typeof value.icon !== 'string') {
    errors.push({ path: `${basePath}.icon`, message: 'icon 必须是字符串' })
  }
  const validTones = new Set(['good', 'bad', 'neutral', 'critical'])
  if (!validTones.has(String(value.tone))) {
    errors.push({
      path: `${basePath}.tone`,
      message: 'tone 必须是 good/bad/neutral/critical 之一',
    })
  }
  if (typeof value.text !== 'string') {
    errors.push({ path: `${basePath}.text`, message: '事件文本必须是字符串' })
  }
  if (!Array.isArray(value.effects)) {
    errors.push({ path: `${basePath}.effects`, message: 'effects 必须是字符串数组' })
  } else {
    for (let i = 0; i < value.effects.length; i++) {
      if (typeof value.effects[i] !== 'string') {
        errors.push({
          path: `${basePath}.effects[${i}]`,
          message: '数组元素必须是字符串',
        })
      }
    }
  }
  // 若有 options，检查每个选项的结构和可选字段类型
  if (value.options !== undefined) {
    if (!Array.isArray(value.options)) {
      errors.push({ path: `${basePath}.options`, message: 'options 必须是数组' })
    } else {
      for (let i = 0; i < value.options.length; i++) {
        const opt = value.options[i]
        const optPath = `${basePath}.options[${i}]`
        if (!isPlainObject(opt)) {
          errors.push({ path: optPath, message: '选项必须是对象' })
          continue
        }
        if (typeof opt.text !== 'string') {
          errors.push({ path: `${optPath}.text`, message: '选项文本必须是字符串' })
        }

        if (opt.effects !== undefined) {
          if (!isPlainObject(opt.effects)) {
            errors.push({ path: `${optPath}.effects`, message: '必须是对象' })
          } else {
            const effectFields = [
              'savings',
              'health',
              'energy',
              'stress',
              'familyApproval',
              'influence',
              'fans',
            ] as const
            for (const field of effectFields) {
              if (
                opt.effects[field] !== undefined &&
                !isValidNumber(opt.effects[field])
              ) {
                errors.push({
                  path: `${optPath}.effects.${field}`,
                  message: '必须是有效数字',
                })
              }
            }
          }
        }

        if (opt.getCard !== undefined && typeof opt.getCard !== 'string') {
          errors.push({ path: `${optPath}.getCard`, message: '必须是字符串' })
        }
        if (opt.outcomeLog !== undefined && typeof opt.outcomeLog !== 'string') {
          errors.push({ path: `${optPath}.outcomeLog`, message: '必须是字符串' })
        }
        if (
          opt.setLocation !== undefined &&
          opt.setLocation !== 'city' &&
          opt.setLocation !== 'hometown'
        ) {
          errors.push({
            path: `${optPath}.setLocation`,
            message: '必须是 city 或 hometown',
          })
        }
      }
    }
  }
}

/** 校验 GameSave 根对象
 *
 *  返回 ValidationResult：valid 为 true 表示通过，errors 列出所有问题。
 */
export function validateGameSave(value: unknown): ValidationResult {
  const errors: ValidationError[] = []

  if (!isPlainObject(value)) {
    return { valid: false, errors: [{ path: '', message: '存档必须是对象' }] }
  }

  // schemaVersion
  if (!isValidNumber(value.schemaVersion)) {
    errors.push({ path: 'schemaVersion', message: '必须是有效数字' })
  }

  // gameVersion
  if (typeof value.gameVersion !== 'string') {
    errors.push({ path: 'gameVersion', message: '必须是字符串' })
  }

  // savedAt
  if (!isValidNumber(value.savedAt) || value.savedAt <= 0) {
    errors.push({ path: 'savedAt', message: '必须是有效的时间戳' })
  }

  // runId
  if (!isNonEmptyString(value.runId)) {
    errors.push({ path: 'runId', message: '必须是非空字符串' })
  }

  // state：v1 仍按原四平台完整性校验；v2 必须具有五平台生涯
  const platformIds = value.schemaVersion === LEGACY_SAVE_SCHEMA_VERSION
    ? LEGACY_NOVEL_PLATFORM_IDS
    : NOVEL_PLATFORM_IDS
  validateGameState(value.state, errors, 'state', platformIds)

  // logs
  validateLogs(value.logs, errors, 'logs')

  // eventChain
  validateEventChainState(value.eventChain, errors, 'eventChain')

  // pendingEvent
  validatePendingEvent(value.pendingEvent, errors, 'pendingEvent')

  // endingId
  if (value.endingId !== null && typeof value.endingId !== 'string') {
    errors.push({ path: 'endingId', message: '必须是字符串或 null' })
  }

  // logIdSeed
  if (!isValidNumber(value.logIdSeed) || value.logIdSeed < 1) {
    errors.push({ path: 'logIdSeed', message: '必须是 >= 1 的数字' })
  }

  // eventIdSeed
  if (!isValidNumber(value.eventIdSeed) || value.eventIdSeed < 1) {
    errors.push({ path: 'eventIdSeed', message: '必须是 >= 1 的数字' })
  }

  return {
    valid: errors.length === 0,
    errors,
  }
}

/** 检查存档版本是否兼容
 *
 *  - 返回 true：当前代码可以处理这个版本
 *  - 返回 false：版本过高或过低，无法兼容
 */
export function isSchemaVersionCompatible(schemaVersion: number): boolean {
  return (
    schemaVersion === LEGACY_SAVE_SCHEMA_VERSION ||
    schemaVersion === SAVE_SCHEMA_VERSION
  )
}
