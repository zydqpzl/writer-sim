/**
 * 多世界存档底座 · 世界遗产独立存储（W1-B 任务 4）
 *
 * 本模块职责：
 * - 世界遗产业务字段纯结构校验（validateWorldLegacyProfile）
 * - 世界遗产反序列化 + schemaVersion 合法性/兼容性判定（deserializeWorldLegacy）
 * - 世界遗产主/临时 key 加载及临时索引自愈（loadWorldLegacy）
 * - 世界遗产两步安全写入（writeWorldLegacy）
 * - 世界遗产有效性检查（hasWorldLegacy）
 * - 世界遗产删除（deleteWorldLegacy，委托 saveStorage.ts deleteSaveByKeys）
 *
 * 边界：
 * - 只 import LegacyProfile / RunSummary / AuthorMeme / MainGenre / EndingTag 等类型，
 *   不 import legacy.ts 的任何业务函数（loadLegacyProfile / saveLegacyProfile / settleLegacy / buildInitialState / saveLegacyProfile 均禁止调用）。
 * - 零 import 旧遗产 key（LEGACY_KEY / OLD_LEGACY_KEY）。
 * - 零 import 旧单存档 key（SAVE_KEY_PRIMARY / SAVE_KEY_TEMP）。
 * - 不自动创建默认档案。
 * - 不执行旧档案迁移。
 * - 不创建 / 删除 / 切换世界。
 */

import type { LegacyProfile, RunSummary } from '../data/legacy'
import type { AuthorMeme, MainGenre } from '../types/career'
import type { SaveWriteResult } from './saveTypes'
import { worldSaveKeys, assertValidWorldId } from './saveKeys'
import { deleteSaveByKeys } from './saveStorage'

// 显式触发类型引用（避免 TS6196/TS6192：校验函数按类型约束校验字段）
const _useType_AuthorMeme: AuthorMeme | undefined = undefined
const _useType_MainGenre: MainGenre | undefined = undefined
const _useType_RunSummary: RunSummary | undefined = undefined
void _useType_AuthorMeme
void _useType_MainGenre
void _useType_RunSummary

// ---------------------------------------------------------------------------
// 版本信封与类型定义
// ---------------------------------------------------------------------------

const WORLD_LEGACY_SCHEMA_VERSION = 1

/** 世界遗产持久化信封（LegacyProfile 本身不含 schemaVersion） */
interface WorldLegacyEnvelope {
  schemaVersion: typeof WORLD_LEGACY_SCHEMA_VERSION
  profile: LegacyProfile
}

/** 世界遗产加载结果五态（独立于 SaveLoadResult，后者绑定 GameSave 数据字段） */
export type WorldLegacyLoadResult =
  | { status: 'empty' }
  | { status: 'valid'; profile: LegacyProfile }
  | { status: 'corrupted'; raw?: string; error?: string }
  | { status: 'incompatible'; schemaVersion: number; error?: string }
  | { status: 'read_error'; error: string }

/** 本模块自用的校验结果格式（与 worldStorage.ts ValidationResult 同构；任务 4 内部使用） */
interface ValidationResult {
  valid: boolean
  errors: string[]
}

// ---------------------------------------------------------------------------
// 私有 Storage 封装（与 worldStorage.ts / saveStorage.ts 同款实现）
// ---------------------------------------------------------------------------

function readRaw(key: string):
  | { ok: true; value: string | null }
  | { ok: false; error: string } {
  try {
    const raw = window.localStorage.getItem(key)
    return { ok: true, value: raw }
  } catch (e) {
    return {
      ok: false,
      error: `读取失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

function writeRaw(key: string, value: string): string | null {
  try {
    window.localStorage.setItem(key, value)
    return null
  } catch (e) {
    return `写入失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

function removeKey(key: string): string | null {
  try {
    window.localStorage.removeItem(key)
    return null
  } catch (e) {
    return `删除失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

// ---------------------------------------------------------------------------
// 辅助：枚举字面量类型运行时检查
// ---------------------------------------------------------------------------

const VALID_ENDING_TAGS: ReadonlySet<string> = new Set([
  'triumph',
  'compromise',
  'fail',
  'open',
])

const VALID_MAIN_GENRES: ReadonlySet<string> = new Set([
  'XUANHUAN',
  'URBAN',
  'SCI_FI',
  'SUSPENSE',
  'GAME',
  'HISTORY',
])

const VALID_MEME_REPUTATIONS: ReadonlySet<string> = new Set([
  'LEGEND',
  'INFAMOUS',
  'FUNNY',
])

const VALID_BLACK_HISTORIES: ReadonlySet<string> = new Set([
  'abandon_king',
  'controversy_king',
  'one_hit_wonder',
  'poverty_master',
  'steady_master',
])

// ---------------------------------------------------------------------------
// RunSummary 校验（必需字段 + 可选字段；可选字段存在时才校验其内部）
// ---------------------------------------------------------------------------

/**
 * 校验 RunSummary 必需字段 + 可选 famousProject/blackHistory
 * @param {RunSummary} value
 * @param {string} path
 */
function validateRunSummary(value: unknown, path: string): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${path}: 必须是普通对象`)
    return errors
  }
  const obj = value as Record<string, unknown>

  // 必需字段（按 legacy.ts RunSummary 定义）
  const stringField = (f: string) => {
    if (typeof obj[f] !== 'string') {
      errors.push(`${path}.${f}: 必须是字符串`)
    }
  }
  const finiteNumberField = (f: string, nonNeg = false) => {
    const v = obj[f]
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      errors.push(`${path}.${f}: 必须是有限数字`)
    } else if (nonNeg && (v as number) < 0) {
      errors.push(`${path}.${f}: 必须非负`)
    }
  }

  stringField('endingId')
  // endingTag 必须是 EndingTag 四种字面量之一
  if (typeof obj.endingTag !== 'string' || !VALID_ENDING_TAGS.has(obj.endingTag)) {
    errors.push(`${path}.endingTag: 必须是合法结局标签（triumph / compromise / fail / open）`)
  }
  finiteNumberField('peakFans', false)
  finiteNumberField('totalRevenue', false)
  finiteNumberField('completedBooks', false)
  finiteNumberField('abandonedBooks', false)
  finiteNumberField('totalWordCount', false)

  // 可选：famousProject（存在时必须校验内部）
  if ('famousProject' in obj && obj.famousProject !== undefined) {
    const fp = obj.famousProject
    if (
      typeof fp !== 'object' ||
      fp === null ||
      Array.isArray(fp)
    ) {
      errors.push(`${path}.famousProject: 必须是普通对象`)
    } else {
      const fpObj = fp as Record<string, unknown>
      if (typeof fpObj.title !== 'string') {
        errors.push(`${path}.famousProject.title: 必须是字符串`)
      }
      if (
        typeof fpObj.genre !== 'string' ||
        !VALID_MAIN_GENRES.has(fpObj.genre)
      ) {
        errors.push(
          `${path}.famousProject.genre: 必须是合法题材枚举值`,
        )
      }
    }
  }

  // 可选：blackHistory
  if ('blackHistory' in obj && obj.blackHistory !== undefined) {
    if (
      typeof obj.blackHistory !== 'string' ||
      !VALID_BLACK_HISTORIES.has(obj.blackHistory)
    ) {
      errors.push(`${path}.blackHistory: 必须是合法黑历史标签`)
    }
  }

  return errors
}

// ---------------------------------------------------------------------------
// AuthorMeme 校验（必需字段 + 可选 lastUsedDay；按 career.ts L714-L725 定义）
// ---------------------------------------------------------------------------

/**
 * 校验单个 AuthorMeme 对象的必需字段
 * @param {AuthorMeme} value
 * @param {string} path
 */
function validateAuthorMeme(value: unknown, path: string): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${path}: 必须是普通对象（AuthorMeme）`)
    return errors
  }
  const obj = value as Record<string, unknown>

  const requiredString = (f: string) => {
    if (typeof obj[f] !== 'string') {
      errors.push(`${path}.${f}: 必须是字符串`)
    }
  }
  requiredString('id')
  requiredString('name')
  requiredString('originBookTitle')

  // reputation 必须是 MemeReputation 三种字面量之一
  if (
    typeof obj.reputation !== 'string' ||
    !VALID_MEME_REPUTATIONS.has(obj.reputation)
  ) {
    errors.push(
      `${path}.reputation: 必须是 LEGEND / INFAMOUS / FUNNY 之一`,
    )
  }

  // usageCount
  if (
    typeof obj.usageCount !== 'number' ||
    !Number.isFinite(obj.usageCount) ||
    obj.usageCount < 0
  ) {
    errors.push(`${path}.usageCount: 必须是非负有限数字`)
  }

  // 可选：lastUsedDay
  if ('lastUsedDay' in obj && obj.lastUsedDay !== undefined) {
    if (
      typeof obj.lastUsedDay !== 'number' ||
      !Number.isFinite(obj.lastUsedDay) ||
      obj.lastUsedDay < 0
    ) {
      errors.push(`${path}.lastUsedDay: 必须是非负有限数字或省略`)
    }
  }

  return errors
}

// ---------------------------------------------------------------------------
// LegacyProfile 纯业务结构校验（只对已确认 schemaVersion===1 的信封内部调用）
//
// 职责：校验 9 个必需字段 + 2 个可选字段（lastRunSummary, unlockedMemes 内部）。
// 不 re-check schemaVersion（deserializeWorldLegacy 已在第 2 层判定）。
// 不自动补齐任何字段；字段缺失或类型错误一律视为 corrupted。
// 不深校验 unlockedAchievementIds 元素内部（只校验是否 string[]）。
// ---------------------------------------------------------------------------

export function validateWorldLegacyProfile(
  profile: unknown,
): ValidationResult {
  if (
    typeof profile !== 'object' ||
    profile === null ||
    Array.isArray(profile)
  ) {
    return { valid: false, errors: ['profile: 必须是普通对象'] }
  }
  const obj = profile as Record<string, unknown>
  const errors: string[] = []

  // totalLegacyPoints：非负有限 number
  const tlp = obj.totalLegacyPoints
  if (
    typeof tlp !== 'number' ||
    !Number.isFinite(tlp) ||
    (tlp as number) < 0
  ) {
    errors.push('totalLegacyPoints: 必须是非负有限数字')
  }

  // totalRuns：非负整数
  const tr = obj.totalRuns
  if (typeof tr !== 'number' || !Number.isInteger(tr) || tr < 0) {
    errors.push('totalRuns: 必须是非负整数')
  }

  // ID 数组通用校验
  const checkIdArray = (f: string, pathPrefix: string): void => {
    const v = obj[f]
    if (!Array.isArray(v)) {
      errors.push(`${pathPrefix}: 必须是数组`)
      return
    }
    for (let i = 0; i < v.length; i++) {
      if (typeof v[i] !== 'string') {
        errors.push(`${pathPrefix}[${i}]: 必须是字符串`)
      }
    }
  }
  checkIdArray('unlockedEndingIds', 'unlockedEndingIds')
  checkIdArray('unlockedIdentityIds', 'unlockedIdentityIds')
  checkIdArray('keptCardIds', 'keptCardIds')
  checkIdArray('unlockedAchievementIds', 'unlockedAchievementIds')
  checkIdArray('settledRunIds', 'settledRunIds')

  // unlockedMemes：AuthorMeme[]（每个元素必须满足 AuthorMeme 必需结构）
  if (!Array.isArray(obj.unlockedMemes)) {
    errors.push('unlockedMemes: 必须是数组')
  } else {
    for (let i = 0; i < obj.unlockedMemes.length; i++) {
      errors.push(
        ...validateAuthorMeme(obj.unlockedMemes[i], `unlockedMemes[${i}]`),
      )
    }
  }

  // lastRunSummary：可选；存在时校验 RunSummary 必需字段
  if ('lastRunSummary' in obj && obj.lastRunSummary !== undefined) {
    errors.push(...validateRunSummary(obj.lastRunSummary, 'lastRunSummary'))
  }

  return { valid: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// schemaVersion 版本兼容判定（正安全整数 & === WORLD_LEGACY_SCHEMA_VERSION）
// 模块内部使用，不对外导出
// ---------------------------------------------------------------------------

function isWorldLegacySchemaVersionCompatible(
  version: number,
): boolean {
  return version === WORLD_LEGACY_SCHEMA_VERSION
}

// ---------------------------------------------------------------------------
// 反序列化三层判定：JSON → schemaVersion 合法性 → schemaVersion 兼容性 → profile 校验
//
// 严格对齐 deserializeSave 分层原则：
//   第 1 步 JSON.parse 失败 → corrupted（错误信息含 JSON 解析失败）
//   第 2 步 顶层不是信封对象 / schemaVersion 缺失 / 非法 → corrupted
//          schemaVersion 合法但 !== 1 → incompatible
//   第 3 步 schemaVersion===1 → 调 validateWorldLegacyProfile
//          失败 → corrupted；成功 → valid
// ---------------------------------------------------------------------------

export function deserializeWorldLegacy(
  raw: string,
): WorldLegacyLoadResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      status: 'corrupted',
      error: `JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
      raw,
    }
  }

  // 第 2 步：信封顶层检查
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    !('schemaVersion' in parsed) ||
    !('profile' in parsed)
  ) {
    return {
      status: 'corrupted',
      error: '世界遗产缺少必需信封字段（schemaVersion 或 profile），格式不合法',
      raw,
    }
  }

  const envelope = parsed as Record<string, unknown>
  const rawVersion = envelope.schemaVersion
  if (
    typeof rawVersion !== 'number' ||
    !Number.isSafeInteger(rawVersion) ||
    rawVersion <= 0
  ) {
    return {
      status: 'corrupted',
      error: `schemaVersion 必须是正的安全整数，实际值: ${String(rawVersion)}`,
      raw,
    }
  }

  const schemaVersion = rawVersion
  if (!isWorldLegacySchemaVersionCompatible(schemaVersion)) {
    return {
      status: 'incompatible',
      schemaVersion,
      error: `世界遗产版本 ${schemaVersion} 不被当前版本支持`,
    }
  }

  // schemaVersion === WORLD_LEGACY_SCHEMA_VERSION(=1) → 进入第 3 步 profile 校验
  const profileResult = validateWorldLegacyProfile(envelope.profile)
  if (!profileResult.valid) {
    const msg = profileResult.errors.join('; ')
    return {
      status: 'corrupted',
      error: `profile 字段校验失败 (${profileResult.errors.length} 个错误): ${msg}`,
      raw,
    }
  }

  return { status: 'valid', profile: envelope.profile as LegacyProfile }
}

// ---------------------------------------------------------------------------
// loadWorldLegacy：主/临时完整状态分支（严格对齐 loadSave 11 条语义）
// ---------------------------------------------------------------------------

/**
 * 加载指定世界的遗产档案。
 *
 * 分支表（对齐 loadSave / loadWorldRegistry）：
 *   主 read_error          → read_error（不读临时）
 *   主 valid               → valid（不读临时）
 *   主 incompatible        → incompatible（不回退）
 *   主 corrupted + 临时 valid → 临时提升为主（先 writeRaw 成功才 removeKey），返回 valid
 *   主 corrupted + 其他临时   → corrupted（主损坏优先）
 *   主 empty + 临时 valid   → 临时提升为主（先 writeRaw 成功才 removeKey），返回 valid
 *   主 empty + 临时 incompatible → incompatible
 *   主 empty + 临时 corrupted  → corrupted
 *   主 empty + 临时 empty     → empty
 *   主 empty + 临时 read_error → read_error
 *
 * 提升时序：先 writeRaw(主, 临时raw)，成功才 removeKey(临时)；主写失败保留临时 key、返回临时 valid；临时删失败不影响主已写。
 */
export function loadWorldLegacy(
  worldId: string,
): WorldLegacyLoadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)

  // 先读主 key（read_error 短路，不继续读临时）
  const primaryResult = readRaw(keys.legacy)
  if (!primaryResult.ok) {
    return { status: 'read_error', error: primaryResult.error }
  }
  const primaryRaw = primaryResult.value

  let primaryStatus:
    | 'valid'
    | 'corrupted'
    | 'incompatible'
    | 'empty' = 'empty'
  let primaryDesResult: WorldLegacyLoadResult | null = null

  if (primaryRaw !== null) {
    primaryDesResult = deserializeWorldLegacy(primaryRaw)
    primaryStatus = primaryDesResult.status as
      | 'valid'
      | 'corrupted'
      | 'incompatible'

    if (primaryStatus === 'valid') return primaryDesResult
    if (primaryStatus === 'incompatible') return primaryDesResult
    // corrupted：继续查临时
  }

  // 主不存在或损坏 → 读临时
  const tempResult = readRaw(keys.legacyTemp)
  if (!tempResult.ok) {
    if (primaryDesResult && primaryDesResult.status === 'corrupted') {
      return {
        status: 'corrupted',
        error: `主遗产损坏，且无法读取临时遗产: ${primaryDesResult.error}`,
        raw: primaryRaw ?? undefined,
      }
    }
    return { status: 'read_error', error: tempResult.error }
  }
  const tempRaw = tempResult.value

  if (tempRaw === null) {
    if (primaryStatus === 'corrupted' && primaryDesResult) {
      return primaryDesResult
    }
    return { status: 'empty' }
  }

  const tempDesResult = deserializeWorldLegacy(tempRaw)

  if (tempDesResult.status === 'valid') {
    // 临时有效 → 尝试提升为主（仅主 empty/corrupted 时走到这里）
    const promoteErr = writeRaw(keys.legacy, tempRaw)
    if (!promoteErr) {
      removeKey(keys.legacyTemp)
    }
    return tempDesResult
  }

  if (tempDesResult.status === 'incompatible') {
    if (primaryStatus === 'corrupted') {
      return {
        status: 'corrupted',
        error: '主遗产损坏，临时遗产版本不兼容',
        raw: primaryRaw ?? undefined,
      }
    }
    return tempDesResult
  }

  // 临时 corrupted
  if (primaryStatus === 'corrupted') {
    return {
      status: 'corrupted',
      error: '主遗产和临时遗产均已损坏',
      raw: primaryRaw ?? undefined,
    }
  }

  // 主不存在，只有损坏的临时
  return {
    status: 'corrupted',
    error: '临时遗产损坏',
    raw: tempRaw,
  }
}

// ---------------------------------------------------------------------------
// writeWorldLegacy：两步写入（临时→回读验证→主→删临时，主写失败保留临时）
// ---------------------------------------------------------------------------

export function writeWorldLegacy(
  worldId: string,
  profile: LegacyProfile,
): SaveWriteResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)

  // Step 0：传入 profile 运行时校验（防御）
  const validation = validateWorldLegacyProfile(profile)
  if (!validation.valid) {
    return {
      status: 'error',
      error: `遗产档案结构校验失败：${validation.errors.join('；')}`,
    }
  }

  // Step 1：构造信封 + 序列化
  const envelope: WorldLegacyEnvelope = {
    schemaVersion: WORLD_LEGACY_SCHEMA_VERSION,
    profile,
  }
  let serialized: string
  try {
    serialized = JSON.stringify(envelope)
  } catch (e) {
    return {
      status: 'error',
      error: `序列化失败：${e instanceof Error ? e.message : String(e)}`,
    }
  }

  // Step 2：写临时 key
  const tempWriteErr = writeRaw(keys.legacyTemp, serialized)
  if (tempWriteErr) {
    return { status: 'error', error: `临时遗产写入失败：${tempWriteErr}` }
  }

  // Step 3：回读临时 + 验证
  const tempRead = readRaw(keys.legacyTemp)
  if (!tempRead.ok) {
    removeKey(keys.legacyTemp)
    return { status: 'error', error: `回读校验失败：${tempRead.error}` }
  }
  if (tempRead.value === null) {
    removeKey(keys.legacyTemp)
    return { status: 'error', error: '回读校验失败：临时 key 为空' }
  }
  if (tempRead.value !== serialized) {
    removeKey(keys.legacyTemp)
    return { status: 'error', error: '回读校验失败：数据不一致' }
  }
  const tempVerify = deserializeWorldLegacy(tempRead.value)
  if (tempVerify.status !== 'valid') {
    removeKey(keys.legacyTemp)
    return {
      status: 'error',
      error: `回读校验失败：回读数据不合法 (${tempVerify.status})`,
    }
  }

  // Step 4：写主 key（**主写失败时保留已验证临时 key**，供下次 load 自愈）
  const primaryWriteErr = writeRaw(keys.legacy, serialized)
  if (primaryWriteErr) {
    return {
      status: 'error',
      error: `主遗产写入失败：${primaryWriteErr}`,
    }
  }

  // Step 5：删临时 key（**删失败不影响主已写成功**）
  removeKey(keys.legacyTemp)

  return { status: 'success' }
}

// ---------------------------------------------------------------------------
// hasWorldLegacy：纯检查（主 valid→true；主 incompatible/read_error→false；
//                主 empty/corrupted→才查临时；临时 valid→true；不修改存储）
// ---------------------------------------------------------------------------

export function hasWorldLegacy(worldId: string): boolean {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)

  const primaryRawResult = readRaw(keys.legacy)
  if (!primaryRawResult.ok) return false // read_error → false，不回退

  if (primaryRawResult.value !== null) {
    const primaryDes = deserializeWorldLegacy(primaryRawResult.value)
    if (primaryDes.status === 'valid') return true
    if (primaryDes.status === 'incompatible') return false // 不回退
  }
  // primary 是 empty 或 corrupted → 才查临时（主 read_error / incompatible 已在前两处 return，不走到这里）
  const tempRawResult = readRaw(keys.legacyTemp)
  if (!tempRawResult.ok || tempRawResult.value === null) return false
  return deserializeWorldLegacy(tempRawResult.value).status === 'valid'
}

// ---------------------------------------------------------------------------
// deleteWorldLegacy：委托 saveStorage.ts deleteSaveByKeys（先临时后主）
// ---------------------------------------------------------------------------

export function deleteWorldLegacy(worldId: string): SaveWriteResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return deleteSaveByKeys({
    primary: keys.legacy,
    temp: keys.legacyTemp,
  })
}
