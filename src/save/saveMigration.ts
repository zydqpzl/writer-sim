/**
 * 多世界存档底座 · 旧单存档与旧遗产迁移（W1-C）
 *
 * 严格依据《W1-C 迁移模块实施方案（完整整合定稿 · 修订版）》实现：
 * - 迁移目标固定 world-migrated-v1，进度记录独立 key
 * - 旧 key 全程只读：只 getItem，永不 setItem / removeItem
 * - 不调用 loadSave / loadSaveByKeys / loadLegacyProfile / createWorldMeta /
 *   saveLegacyProfile / validateWorldLegacyProfile / loadWorldRegistry
 * - 索引探测严格只读，不提升、不删除临时 key
 * - 双路径：阶段 A（未完成，严格验证迁移预期）/ 阶段 B（已完成，只读长期检查）
 * - 首次进度记录持久化并回读成功前，不写任何目标数据
 *
 * 本模块不接入 UI、不修改启动流程、不涉及 W1-D。
 */

import type { GameSave } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import type { WorldMeta, WorldRegistry } from './worldTypes'
import {
  OLD_SAVE_PRIMARY_KEY,
  OLD_SAVE_TEMP_KEY,
  OLD_LEGACY_KEY,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  MIGRATION_TARGET_WORLD_ID,
  MIGRATION_PROGRESS_KEY,
  worldSaveKeys,
} from './saveKeys'
import { WORLD_REGISTRY_SCHEMA_VERSION } from './worldTypes'
import { serializeSave, deserializeSave } from './saveSerializer'
import { deserializeWorldRegistry, saveWorldRegistry } from './worldStorage'
import { writeWorldSave } from './worldSaveStorage'
import { deserializeWorldLegacy, writeWorldLegacy } from './worldLegacyStorage'

// ---------------------------------------------------------------------------
// 基础工具
// ---------------------------------------------------------------------------

function getLocalStorage(): Storage {
  return window.localStorage
}

function readRaw(key: string):
  | { ok: true; value: string | null }
  | { ok: false; error: string } {
  try {
    return { ok: true, value: getLocalStorage().getItem(key) }
  } catch (e) {
    return {
      ok: false,
      error: `读取失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// ---------------------------------------------------------------------------
// 二、ProgressRecord 字段与统一校验
// ---------------------------------------------------------------------------

export interface StepState {
  status: 'pending' | 'done' | 'skipped' | 'error'
  /** pending 时可记录开始时间（方案伪代码使用） */
  startedAt?: number
  /** done 时必填 */
  completedAt?: number
  /** error 时必填 */
  error?: string
}

export interface ProgressRecord {
  targetWorldId: string
  schemaVersion: number
  saveSource: 'primary' | 'temp' | 'none'
  saveSourceRawSnapshot: string | null
  saveExpectedSerialized: string | null
  legacySource: 'present' | 'absent'
  legacySourceRawSnapshot: string | null
  legacyExpectedSerialized: string
  expectedWorldMeta: WorldMeta
  saveStep: StepState
  legacyStep: StepState
  registryStep: StepState
  startedAt: number
  completedAt?: number
}

export type ProgressValidation =
  | { ok: true }
  | { ok: false; error: string }

function validateStepState(
  value: unknown,
  name: string,
  allowSkipped: boolean,
): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${name}: 必须是对象`)
    return errors
  }
  const obj = value as Record<string, unknown>
  const status = obj.status
  if (
    status !== 'pending' &&
    status !== 'done' &&
    status !== 'skipped' &&
    status !== 'error'
  ) {
    errors.push(`${name}.status: 非法状态 ${String(status)}`)
    return errors
  }
  if (status === 'skipped' && !allowSkipped) {
    errors.push(`${name}: 不允许 skipped`)
  }

  if ('startedAt' in obj && obj.startedAt !== undefined) {
    if (!isFiniteNumber(obj.startedAt)) {
      errors.push(`${name}.startedAt: 必须是有限数值`)
    }
  }

  if (status === 'done') {
    if (!isFiniteNumber(obj.completedAt)) {
      errors.push(`${name}.completedAt: done 状态必须为有限数值`)
    }
    if (obj.error !== undefined) {
      errors.push(`${name}.error: done 状态不得存在 error`)
    }
  } else if (status === 'error') {
    if (typeof obj.error !== 'string' || obj.error.length === 0) {
      errors.push(`${name}.error: error 状态必须为非空字符串`)
    }
    if (obj.completedAt !== undefined) {
      errors.push(`${name}.completedAt: error 状态不得存在 completedAt`)
    }
  } else {
    if (obj.completedAt !== undefined) {
      errors.push(`${name}.completedAt: ${status} 状态不得存在 completedAt`)
    }
    if (obj.error !== undefined) {
      errors.push(`${name}.error: ${status} 状态不得存在 error`)
    }
  }

  return errors
}

function validateExpectedWorldMeta(value: unknown): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['expectedWorldMeta: 必须是对象']
  }
  const obj = value as Record<string, unknown>
  if (obj.worldId !== MIGRATION_TARGET_WORLD_ID) {
    errors.push(`expectedWorldMeta.worldId: 必须为 ${MIGRATION_TARGET_WORLD_ID}`)
  }
  if (typeof obj.name !== 'string' || obj.name.length === 0) {
    errors.push('expectedWorldMeta.name: 必须为非空字符串')
  }
  const times = ['createdAt', 'updatedAt', 'lastPlayedAt'] as const
  for (const f of times) {
    if (!isFiniteNumber(obj[f])) {
      errors.push(`expectedWorldMeta.${f}: 必须是有限数值`)
    }
  }
  if (
    isFiniteNumber(obj.createdAt) &&
    isFiniteNumber(obj.updatedAt) &&
    isFiniteNumber(obj.lastPlayedAt) &&
    !(
      obj.createdAt === obj.updatedAt &&
      obj.updatedAt === obj.lastPlayedAt
    )
  ) {
    errors.push('expectedWorldMeta: createdAt / updatedAt / lastPlayedAt 必须相等')
  }
  if (obj.deletedAt !== null) {
    errors.push('expectedWorldMeta.deletedAt: 必须为 null')
  }
  return errors
}

/**
 * 进度记录统一校验（读取端与写入端共用）。
 */
export function validateProgressRecord(value: unknown): ProgressValidation {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, error: '进度记录必须是对象' }
  }
  const obj = value as Record<string, unknown>
  const errors: string[] = []

  if (obj.targetWorldId !== MIGRATION_TARGET_WORLD_ID) {
    errors.push(`targetWorldId: 必须为 ${MIGRATION_TARGET_WORLD_ID}`)
  }
  if (obj.schemaVersion !== 1) {
    errors.push('schemaVersion: 必须为 1')
  }

  const saveSource = obj.saveSource
  if (
    saveSource !== 'primary' &&
    saveSource !== 'temp' &&
    saveSource !== 'none'
  ) {
    errors.push('saveSource: 必须为 primary / temp / none')
  }
  const legacySource = obj.legacySource
  if (legacySource !== 'present' && legacySource !== 'absent') {
    errors.push('legacySource: 必须为 present / absent')
  }

  // 存档来源快照与预期序列化的组合约束
  if (saveSource === 'none') {
    if (obj.saveSourceRawSnapshot !== null) {
      errors.push('saveSourceRawSnapshot: saveSource=none 时必须为 null')
    }
    if (obj.saveExpectedSerialized !== null) {
      errors.push('saveExpectedSerialized: saveSource=none 时必须为 null')
    }
  } else if (saveSource === 'primary' || saveSource === 'temp') {
    if (
      typeof obj.saveSourceRawSnapshot !== 'string' ||
      obj.saveSourceRawSnapshot.length === 0
    ) {
      errors.push('saveSourceRawSnapshot: 必须为非空字符串')
    }
    if (
      typeof obj.saveExpectedSerialized !== 'string' ||
      obj.saveExpectedSerialized.length === 0
    ) {
      errors.push('saveExpectedSerialized: 必须为非空字符串')
    }
  }

  // 旧遗产来源
  if (legacySource === 'present') {
    if (
      typeof obj.legacySourceRawSnapshot !== 'string' ||
      obj.legacySourceRawSnapshot.length === 0
    ) {
      errors.push('legacySourceRawSnapshot: present 时必须为非空字符串')
    }
  } else if (legacySource === 'absent') {
    if (obj.legacySourceRawSnapshot !== null) {
      errors.push('legacySourceRawSnapshot: absent 时必须为 null')
    }
  }
  if (
    typeof obj.legacyExpectedSerialized !== 'string' ||
    obj.legacyExpectedSerialized.length === 0
  ) {
    errors.push('legacyExpectedSerialized: 必须为非空字符串')
  }

  errors.push(...validateExpectedWorldMeta(obj.expectedWorldMeta))

  errors.push(...validateStepState(obj.saveStep, 'saveStep', true))
  errors.push(...validateStepState(obj.legacyStep, 'legacyStep', false))
  errors.push(...validateStepState(obj.registryStep, 'registryStep', false))

  // K1：saveSource==='none' ⟺ saveStep.status==='skipped'
  const saveStepStatus =
    typeof obj.saveStep === 'object' && obj.saveStep !== null
      ? (obj.saveStep as Record<string, unknown>).status
      : undefined
  if (saveSource === 'none') {
    if (saveStepStatus !== 'skipped') {
      errors.push('saveStep: saveSource=none 时必须为 skipped')
    }
  } else if (saveSource === 'primary' || saveSource === 'temp') {
    if (saveStepStatus === 'skipped') {
      errors.push('saveStep: saveSource 非 none 时不得为 skipped')
    }
  }

  if (!isFiniteNumber(obj.startedAt)) {
    errors.push('startedAt: 必须是有限数值')
  }

  if (obj.completedAt !== undefined) {
    if (!isFiniteNumber(obj.completedAt)) {
      errors.push('completedAt: 存在时必须是有限数值')
    }
    const saveOk = saveStepStatus === 'done' || saveStepStatus === 'skipped'
    const legacyStatus =
      typeof obj.legacyStep === 'object' && obj.legacyStep !== null
        ? (obj.legacyStep as Record<string, unknown>).status
        : undefined
    const registryStatus =
      typeof obj.registryStep === 'object' && obj.registryStep !== null
        ? (obj.registryStep as Record<string, unknown>).status
        : undefined
    if (!saveOk) {
      errors.push('completedAt: saveStep 必须为 done 或 skipped')
    }
    if (legacyStatus !== 'done') {
      errors.push('completedAt: legacyStep 必须为 done')
    }
    if (registryStatus !== 'done') {
      errors.push('completedAt: registryStep 必须为 done')
    }
  }

  return errors.length === 0
    ? { ok: true }
    : { ok: false, error: errors.join('; ') }
}

// ---------------------------------------------------------------------------
// 进度记录加载与首次写入
// ---------------------------------------------------------------------------

export type ProgressLoadResult =
  | { status: 'absent' }
  | { status: 'valid'; record: ProgressRecord }
  | { status: 'corrupted'; error: string; raw?: string }
  | { status: 'read_error'; error: string }

export function loadProgressRecord(): ProgressLoadResult {
  const rawResult = readRaw(MIGRATION_PROGRESS_KEY)
  if (!rawResult.ok) {
    return { status: 'read_error', error: rawResult.error }
  }
  if (rawResult.value === null) {
    return { status: 'absent' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(rawResult.value)
  } catch (e) {
    return {
      status: 'corrupted',
      error: `进度记录 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
      raw: rawResult.value,
    }
  }
  const v = validateProgressRecord(parsed)
  if (!v.ok) {
    return {
      status: 'corrupted',
      error: `进度记录校验失败: ${v.error}`,
      raw: rawResult.value,
    }
  }
  return { status: 'valid', record: parsed as ProgressRecord }
}

export type ProgressWriteResult =
  | { ok: true }
  | { ok: false; error: string }

/**
 * 进度记录写入：校验 → 序列化 → setItem → 回读比对。
 * U1–U6：失败即终止、不返回 ok:true、不重试、不推断持久化状态。
 */
export function writeProgressRecord(
  record: ProgressRecord,
): ProgressWriteResult {
  const v = validateProgressRecord(record)
  if (!v.ok) {
    return { ok: false, error: `进度记录校验失败: ${v.error}` }
  }

  let serialized: string
  try {
    serialized = JSON.stringify(record)
  } catch (e) {
    return {
      ok: false,
      error: `进度记录序列化失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  try {
    getLocalStorage().setItem(MIGRATION_PROGRESS_KEY, serialized)
  } catch (e) {
    return {
      ok: false,
      error: `进度记录写入失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  let readBack: string | null
  try {
    readBack = getLocalStorage().getItem(MIGRATION_PROGRESS_KEY)
  } catch (e) {
    return {
      ok: false,
      error: `进度记录回读失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (readBack === null) {
    return { ok: false, error: '进度记录回读失败：key 为空' }
  }
  if (readBack !== serialized) {
    return { ok: false, error: '进度记录回读失败：数据不一致' }
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 三、目标四 key 快照与索引只读探测
// ---------------------------------------------------------------------------

export type TargetSnapshot =
  | {
      ok: true
      savePrimary: string | null
      saveTemp: string | null
      legacyPrimary: string | null
      legacyTemp: string | null
      anyPresent: boolean
    }
  | { ok: false; error: string }

export function snapshotTargetKeys(
  worldId: string = MIGRATION_TARGET_WORLD_ID,
): TargetSnapshot {
  const keys = worldSaveKeys(worldId)
  const p = readRaw(keys.primary)
  if (!p.ok) return { ok: false, error: p.error }
  const t = readRaw(keys.temp)
  if (!t.ok) return { ok: false, error: t.error }
  const lp = readRaw(keys.legacy)
  if (!lp.ok) return { ok: false, error: lp.error }
  const lt = readRaw(keys.legacyTemp)
  if (!lt.ok) return { ok: false, error: lt.error }
  const anyPresent =
    p.value !== null ||
    t.value !== null ||
    lp.value !== null ||
    lt.value !== null
  return {
    ok: true,
    savePrimary: p.value,
    saveTemp: t.value,
    legacyPrimary: lp.value,
    legacyTemp: lt.value,
    anyPresent,
  }
}

export type RegistryProbeErrorCode =
  | 'registry_read_error'
  | 'registry_corrupted'
  | 'registry_incompatible'
  | 'registry_conflict'
  | 'registry_intermediate'
  | 'registry_missing'

export type RegistryProbe =
  | {
      ok: true
      source: 'primary'
      registry: WorldRegistry
      targetMeta: WorldMeta | null
      tempResidual: 'absent' | 'identical'
    }
  | {
      ok: true
      source: 'temp_only'
      registry: WorldRegistry
      targetMeta: WorldMeta | null
    }
  | {
      ok: true
      source: 'empty'
      registry: WorldRegistry
      targetMeta: null
    }
  | { ok: false; code: RegistryProbeErrorCode; error: string }

function findTargetMeta(
  registry: WorldRegistry,
  worldId: string,
): WorldMeta | null {
  for (const w of registry.worlds) {
    if (w.worldId === worldId) return w
  }
  return null
}

/**
 * 索引只读探测：只 getItem + deserializeWorldRegistry，绝不 setItem / removeItem。
 */
export function probeRegistry(worldId: string): RegistryProbe {
  const p = readRaw(WORLD_REGISTRY_PRIMARY_KEY)
  if (!p.ok) {
    return { ok: false, code: 'registry_read_error', error: p.error }
  }
  const t = readRaw(WORLD_REGISTRY_TEMP_KEY)
  if (!t.ok) {
    return { ok: false, code: 'registry_read_error', error: t.error }
  }

  const primaryRaw = p.value
  const tempRaw = t.value

  // 主、临时均不存在 → 内存构造空索引（不写入）
  if (primaryRaw === null && tempRaw === null) {
    return {
      ok: true,
      source: 'empty',
      registry: {
        schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
        currentWorldId: null,
        worlds: [],
      },
      targetMeta: null,
    }
  }

  if (primaryRaw !== null) {
    const primary = deserializeWorldRegistry(primaryRaw)
    if (primary.status === 'incompatible') {
      return {
        ok: false,
        code: 'registry_incompatible',
        error: primary.error ?? '主索引版本不兼容',
      }
    }
    if (primary.status === 'corrupted') {
      return {
        ok: false,
        code: 'registry_corrupted',
        error: primary.error ?? '主索引损坏',
      }
    }
    if (primary.status !== 'valid') {
      return {
        ok: false,
        code: 'registry_corrupted',
        error: '主索引状态异常',
      }
    }

    // 主索引有效 → 检查临时残留
    if (tempRaw === null) {
      return {
        ok: true,
        source: 'primary',
        registry: primary.data,
        targetMeta: findTargetMeta(primary.data, worldId),
        tempResidual: 'absent',
      }
    }
    const temp = deserializeWorldRegistry(tempRaw)
    if (temp.status === 'valid') {
      if (tempRaw === primaryRaw) {
        return {
          ok: true,
          source: 'primary',
          registry: primary.data,
          targetMeta: findTargetMeta(primary.data, worldId),
          tempResidual: 'identical',
        }
      }
      return {
        ok: false,
        code: 'registry_conflict',
        error: '主索引与临时索引均有效但不一致',
      }
    }
    if (temp.status === 'incompatible') {
      return {
        ok: false,
        code: 'registry_incompatible',
        error: '主索引有效但临时索引版本不兼容',
      }
    }
    return {
      ok: false,
      code: 'registry_corrupted',
      error: '主索引有效但临时索引损坏',
    }
  }

  // 主索引不存在
  if (tempRaw === null) {
    // 已在上面处理，这里理论上不可达
    return {
      ok: true,
      source: 'empty',
      registry: {
        schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
        currentWorldId: null,
        worlds: [],
      },
      targetMeta: null,
    }
  }

  const temp = deserializeWorldRegistry(tempRaw)
  if (temp.status === 'incompatible') {
    return {
      ok: false,
      code: 'registry_incompatible',
      error: temp.error ?? '临时索引版本不兼容',
    }
  }
  if (temp.status === 'corrupted') {
    return {
      ok: false,
      code: 'registry_corrupted',
      error: temp.error ?? '临时索引损坏',
    }
  }
  if (temp.status !== 'valid') {
    return {
      ok: false,
      code: 'registry_corrupted',
      error: '临时索引状态异常',
    }
  }
  return {
    ok: true,
    source: 'temp_only',
    registry: temp.data,
    targetMeta: findTargetMeta(temp.data, worldId),
  }
}

// ---------------------------------------------------------------------------
// 旧来源解析（唯一权威）
// ---------------------------------------------------------------------------

export type SaveResolve =
  | { source: 'none' }
  | { source: 'primary'; save: GameSave }
  | { source: 'temp'; save: GameSave }
  | { source: 'abort'; error: string }

/**
 * 旧人生存档解析。
 * 主存档 incompatible / read_error（raw 直读无法产生 read_error）一律中止，不回退临时。
 * 主存档损坏时才允许尝试临时存档。
 */
export function resolveOldSave(
  primaryRaw: string | null,
  tempRaw: string | null,
): SaveResolve {
  if (primaryRaw !== null) {
    const primary = deserializeSave(primaryRaw)
    if (primary.status === 'valid') {
      return { source: 'primary', save: primary.data }
    }
    if (primary.status === 'incompatible') {
      return { source: 'abort', error: `旧主存档版本不兼容: ${primary.error}` }
    }
    if (primary.status === 'read_error') {
      return { source: 'abort', error: `旧主存档读取失败: ${primary.error}` }
    }
    if (primary.status !== 'corrupted') {
      // 非空 raw 不会产生 empty；此分支为类型防御
      return { source: 'abort', error: '旧主存档状态异常' }
    }
    // corrupted：允许尝试临时存档
    if (tempRaw === null) {
      return { source: 'abort', error: `旧主存档损坏且无临时存档: ${primary.error}` }
    }
    const temp = deserializeSave(tempRaw)
    if (temp.status === 'valid') {
      return { source: 'temp', save: temp.data }
    }
    if (temp.status === 'incompatible') {
      return { source: 'abort', error: `旧主存档损坏，旧临时存档版本不兼容: ${temp.error}` }
    }
    return { source: 'abort', error: `旧主存档与旧临时存档均损坏` }
  }

  if (tempRaw === null) {
    return { source: 'none' }
  }
  const temp = deserializeSave(tempRaw)
  if (temp.status === 'valid') {
    return { source: 'temp', save: temp.data }
  }
  if (temp.status === 'incompatible') {
    return { source: 'abort', error: `旧临时存档版本不兼容: ${temp.error}` }
  }
  if (temp.status === 'corrupted') {
    return { source: 'abort', error: `旧临时存档损坏: ${temp.error}` }
  }
  return { source: 'abort', error: '旧临时存档状态异常' }
}

// 枚举运行时集合（仅用于校验旧遗产字段）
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

function validateMeme(value: unknown, path: string): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [`${path}: 必须是对象`]
  }
  const obj = value as Record<string, unknown>
  for (const f of ['id', 'name', 'originBookTitle']) {
    if (typeof obj[f] !== 'string') {
      errors.push(`${path}.${f}: 必须是字符串`)
    }
  }
  if (
    typeof obj.reputation !== 'string' ||
    !VALID_MEME_REPUTATIONS.has(obj.reputation)
  ) {
    errors.push(`${path}.reputation: 必须是 LEGEND / INFAMOUS / FUNNY 之一`)
  }
  if (
    typeof obj.usageCount !== 'number' ||
    !Number.isFinite(obj.usageCount) ||
    obj.usageCount < 0
  ) {
    errors.push(`${path}.usageCount: 必须是非负有限数字`)
  }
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

function validateRunSummary(value: unknown, path: string): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return [`${path}: 必须是对象`]
  }
  const obj = value as Record<string, unknown>

  if (typeof obj.endingId !== 'string') {
    errors.push(`${path}.endingId: 必须是字符串`)
  }
  if (
    typeof obj.endingTag !== 'string' ||
    !VALID_ENDING_TAGS.has(obj.endingTag)
  ) {
    errors.push(`${path}.endingTag: 必须是合法结局标签`)
  }
  const numberFields = [
    'peakFans',
    'totalRevenue',
    'completedBooks',
    'abandonedBooks',
    'totalWordCount',
  ] as const
  for (const f of numberFields) {
    if (typeof obj[f] !== 'number' || !Number.isFinite(obj[f])) {
      errors.push(`${path}.${f}: 必须是有限数字`)
    }
  }
  if ('famousProject' in obj && obj.famousProject !== undefined) {
    const fp = obj.famousProject
    if (typeof fp !== 'object' || fp === null || Array.isArray(fp)) {
      errors.push(`${path}.famousProject: 必须是对象`)
    } else {
      const fpObj = fp as Record<string, unknown>
      if (typeof fpObj.title !== 'string') {
        errors.push(`${path}.famousProject.title: 必须是字符串`)
      }
      if (
        typeof fpObj.genre !== 'string' ||
        !VALID_MAIN_GENRES.has(fpObj.genre)
      ) {
        errors.push(`${path}.famousProject.genre: 必须是合法题材枚举值`)
      }
    }
  }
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

function validateOldLegacyProfile(value: unknown): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return ['旧遗产根: 必须是对象']
  }
  const obj = value as Record<string, unknown>
  const errors: string[] = []

  if (
    typeof obj.totalLegacyPoints !== 'number' ||
    !Number.isFinite(obj.totalLegacyPoints) ||
    obj.totalLegacyPoints < 0
  ) {
    errors.push('totalLegacyPoints: 必须是非负有限数字')
  }
  if (
    typeof obj.totalRuns !== 'number' ||
    !Number.isInteger(obj.totalRuns) ||
    obj.totalRuns < 0
  ) {
    errors.push('totalRuns: 必须是非负整数')
  }

  const checkStringArray = (field: string): void => {
    const v = obj[field]
    if (!Array.isArray(v)) {
      errors.push(`${field}: 必须是数组`)
      return
    }
    for (let i = 0; i < v.length; i++) {
      if (typeof v[i] !== 'string') {
        errors.push(`${field}[${i}]: 必须是字符串`)
      }
    }
  }
  checkStringArray('unlockedEndingIds')
  checkStringArray('unlockedIdentityIds')
  checkStringArray('keptCardIds')
  checkStringArray('unlockedAchievementIds')

  if (!Array.isArray(obj.unlockedMemes)) {
    errors.push('unlockedMemes: 必须是数组')
  } else {
    for (let i = 0; i < obj.unlockedMemes.length; i++) {
      errors.push(...validateMeme(obj.unlockedMemes[i], `unlockedMemes[${i}]`))
    }
  }

  if ('lastRunSummary' in obj && obj.lastRunSummary !== undefined) {
    errors.push(...validateRunSummary(obj.lastRunSummary, 'lastRunSummary'))
  }

  // settledRunIds 刻意不在此严格校验，由 resolveOldLegacy 兼容处理
  return errors
}

export type LegacyResolve =
  | { source: 'absent' }
  | { source: 'present'; profile: LegacyProfile }
  | { source: 'abort'; error: string }

/**
 * 旧遗产解析（旧格式为裸 LegacyProfile JSON，无信封）。
 * settledRunIds 兼容：缺失或非数组 → []；数组中仅保留字符串。
 * 其他字段严格校验；损坏一律中止，不静默替换默认档案。
 */
export function resolveOldLegacy(legacyRaw: string | null): LegacyResolve {
  if (legacyRaw === null) {
    return { source: 'absent' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(legacyRaw)
  } catch (e) {
    return {
      source: 'abort',
      error: `旧遗产 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  const errors = validateOldLegacyProfile(parsed)
  if (errors.length > 0) {
    return {
      source: 'abort',
      error: `旧遗产字段校验失败: ${errors.join('; ')}`,
    }
  }

  const obj = parsed as Record<string, unknown>
  const settledRunIds = Array.isArray(obj.settledRunIds)
    ? obj.settledRunIds.filter((id): id is string => typeof id === 'string')
    : []

  const profile = {
    ...(obj as unknown as LegacyProfile),
    settledRunIds,
  }
  return { source: 'present', profile }
}

/** 默认遗产档案：与 legacy.ts 当前真实默认值保持一致（不修改 legacy.ts）。 */
function createDefaultLegacyProfile(): LegacyProfile {
  return {
    totalLegacyPoints: 0,
    unlockedEndingIds: [],
    unlockedIdentityIds: ['default'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: [],
    totalRuns: 0,
    settledRunIds: [],
  }
}

// ---------------------------------------------------------------------------
// 四、Phase 0
// ---------------------------------------------------------------------------

export interface MigrationBackup {
  primaryRaw: string | null
  tempRaw: string | null
  legacyRaw: string | null
}

export type Phase0Outcome =
  | {
      ok: true
      mode: 'A'
      progress: ProgressRecord
      backup: MigrationBackup
      selectedSave: GameSave | null
      targetLegacyProfile: LegacyProfile
      registryProbe: RegistryProbe
    }
  | { ok: true; mode: 'B'; progress: ProgressRecord }
  | { ok: true; skipped: true; reason: string }
  | { ok: false; error: string; code?: string }

export function areAllStepsTerminal(record: ProgressRecord): boolean {
  const saveOk =
    record.saveStep.status === 'done' || record.saveStep.status === 'skipped'
  return (
    saveOk &&
    record.legacyStep.status === 'done' &&
    record.registryStep.status === 'done'
  )
}

export function isMigrationCompleted(record: ProgressRecord): boolean {
  return (
    record.completedAt !== undefined &&
    Number.isFinite(record.completedAt) &&
    areAllStepsTerminal(record)
  )
}

export function phase0(): Phase0Outcome {
  // 1) 只读进度记录
  const pr = loadProgressRecord()
  if (pr.status === 'read_error') {
    return {
      ok: false,
      code: 'record_read_error',
      error: `进度记录读取失败: ${pr.error}`,
    }
  }

  // 2) 路径 B：已完成，结构上不进入旧来源解析
  if (pr.status === 'valid' && pr.record.completedAt !== undefined) {
    if (!isMigrationCompleted(pr.record)) {
      return {
        ok: false,
        code: 'record_inconsistent',
        error: '进度记录声称完成但步骤状态不完整',
      }
    }
    return { ok: true, mode: 'B', progress: pr.record }
  }

  // ───────── 路径 A ─────────

  // A1 旧 key raw 直读（任何写入之前），并作为备份
  let primaryRaw: string | null
  let tempRaw: string | null
  let legacyRaw: string | null
  try {
    const ls = getLocalStorage()
    primaryRaw = ls.getItem(OLD_SAVE_PRIMARY_KEY)
    tempRaw = ls.getItem(OLD_SAVE_TEMP_KEY)
    legacyRaw = ls.getItem(OLD_LEGACY_KEY)
  } catch (e) {
    return {
      ok: false,
      code: 'old_read_error',
      error: `旧数据读取失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  const backup: MigrationBackup = { primaryRaw, tempRaw, legacyRaw }

  // A2 索引只读探测
  const registryProbe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!registryProbe.ok) {
    return { ok: false, code: registryProbe.code, error: registryProbe.error }
  }

  // A3 目标四 key 快照
  const snap = snapshotTargetKeys(MIGRATION_TARGET_WORLD_ID)
  if (!snap.ok) {
    return {
      ok: false,
      code: 'target_read_error',
      error: `目标 key 读取失败: ${snap.error}`,
    }
  }

  const targetFullyAbsent =
    registryProbe.targetMeta === null && !snap.anyPresent

  // ───── A4 absent 分支：先判冲突，再单次解析 ─────
  if (pr.status === 'absent') {
    if (!targetFullyAbsent) {
      return {
        ok: false,
        code: 'target_conflict',
        error: '目标世界或目标数据已存在，但无迁移进度记录',
      }
    }

    const s = resolveOldSave(primaryRaw, tempRaw)
    if (s.source === 'abort') {
      return { ok: false, code: 'old_save_abort', error: s.error }
    }

    const l = resolveOldLegacy(legacyRaw)
    if (l.source === 'abort') {
      return { ok: false, code: 'old_legacy_abort', error: l.error }
    }

    const parsed: ParsedSources = { s, l }

    if (parsed.s.source === 'none' && parsed.l.source === 'absent') {
      return {
        ok: true,
        skipped: true,
        reason: '旧人生存档与旧遗产均不存在',
      }
    }

    return buildAndPersistFromScratch('absent', backup, registryProbe, parsed)
  }

  // ───── A5 corrupted 分支：单次解析并传入 parsed ─────
  if (pr.status === 'corrupted') {
    if (!targetFullyAbsent) {
      return {
        ok: false,
        code: 'target_conflict',
        error: '进度记录损坏且目标数据已存在，冲突中止',
      }
    }

    const s = resolveOldSave(primaryRaw, tempRaw)
    if (s.source === 'abort') {
      return { ok: false, code: 'old_save_abort', error: s.error }
    }

    const l = resolveOldLegacy(legacyRaw)
    if (l.source === 'abort') {
      return { ok: false, code: 'old_legacy_abort', error: l.error }
    }

    const parsed: ParsedSources = { s, l }

    if (parsed.s.source === 'none' && parsed.l.source === 'absent') {
      return {
        ok: false,
        code: 'record_corrupted_no_source',
        error: '进度记录损坏且旧数据均不存在，无法确认迁移来源，中止并保留现场',
      }
    }

    return buildAndPersistFromScratch('corrupted', backup, registryProbe, parsed)
  }

  // ───── A6 valid 且未完成 → 来源重新验证 ─────
  const progress = pr.record
  const re = reverifySources(progress, backup)
  if (!re.ok) {
    return { ok: false, code: 'source_changed', error: re.error }
  }

  return {
    ok: true,
    mode: 'A',
    progress,
    backup,
    selectedSave: re.selectedSave,
    targetLegacyProfile: re.targetLegacyProfile,
    registryProbe,
  }
}

// ---------------------------------------------------------------------------
// 4.4 buildAndPersistFromScratch 完整契约
// ---------------------------------------------------------------------------

export interface ParsedSources {
  s: SaveResolve
  l: LegacyResolve
}

export function buildAndPersistFromScratch(
  origin: 'absent' | 'corrupted',
  backup: MigrationBackup,
  registryProbe: RegistryProbe,
  parsed?: ParsedSources,
): Phase0Outcome {
  // 职责 1：来源解析（传入 parsed 时不得重复解析）
  const s = parsed
    ? parsed.s
    : resolveOldSave(backup.primaryRaw, backup.tempRaw)
  if (s.source === 'abort') {
    return { ok: false, code: 'old_save_abort', error: s.error }
  }

  const l = parsed ? parsed.l : resolveOldLegacy(backup.legacyRaw)
  if (l.source === 'abort') {
    return { ok: false, code: 'old_legacy_abort', error: l.error }
  }

  // 双方均无：按 origin 区分语义
  if (s.source === 'none' && l.source === 'absent') {
    if (origin === 'absent') {
      return {
        ok: true,
        skipped: true,
        reason: '旧人生存档与旧遗产均不存在',
      }
    }
    return {
      ok: false,
      code: 'record_corrupted_no_source',
      error: '进度记录损坏且旧数据均不存在，不得创建迁移世界',
    }
  }

  // 来源快照必须可从 backup 取得
  let saveSourceRawSnapshot: string | null = null
  if (s.source === 'primary') {
    if (backup.primaryRaw === null) {
      return {
        ok: false,
        code: 'old_save_abort',
        error: '旧主存档来源快照缺失',
      }
    }
    saveSourceRawSnapshot = backup.primaryRaw
  } else if (s.source === 'temp') {
    if (backup.tempRaw === null) {
      return {
        ok: false,
        code: 'old_save_abort',
        error: '旧临时存档来源快照缺失',
      }
    }
    saveSourceRawSnapshot = backup.tempRaw
  }

  let legacySourceRawSnapshot: string | null = null
  if (l.source === 'present') {
    if (backup.legacyRaw === null) {
      return {
        ok: false,
        code: 'old_legacy_abort',
        error: '旧遗产来源快照缺失',
      }
    }
    legacySourceRawSnapshot = backup.legacyRaw
  }

  // 目标 WorldMeta：时间戳必须在首次持久化前确定，且三者相等
  const now = Date.now()
  const expectedWorldMeta: WorldMeta = {
    worldId: MIGRATION_TARGET_WORLD_ID,
    name: '旧世界导入',
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    deletedAt: null,
  }

  const selectedSave: GameSave | null =
    s.source === 'none' ? null : s.save
  const targetLegacyProfile: LegacyProfile =
    l.source === 'present' ? l.profile : createDefaultLegacyProfile()

  const progress: ProgressRecord = {
    targetWorldId: MIGRATION_TARGET_WORLD_ID,
    schemaVersion: 1,
    saveSource: s.source,
    saveSourceRawSnapshot,
    saveExpectedSerialized: selectedSave ? serializeSave(selectedSave) : null,
    legacySource: l.source,
    legacySourceRawSnapshot,
    legacyExpectedSerialized: JSON.stringify(targetLegacyProfile),
    expectedWorldMeta,
    saveStep: s.source === 'none' ? { status: 'skipped' } : { status: 'pending' },
    legacyStep: { status: 'pending' },
    registryStep: { status: 'pending' },
    startedAt: now,
  }

  // 构造后必须通过统一校验
  const v = validateProgressRecord(progress)
  if (!v.ok) {
    return {
      ok: false,
      code: 'record_invalid',
      error: `构造的进度记录不合法: ${v.error}`,
    }
  }

  // 首次持久化（含结构校验 → 序列化 → setItem → 回读）
  const w = writeProgressRecord(progress)
  if (!w.ok) {
    return {
      ok: false,
      code: 'record_write_failed',
      error: `首次进度记录写入失败: ${w.error}`,
    }
  }

  return {
    ok: true,
    mode: 'A',
    progress,
    backup,
    selectedSave,
    targetLegacyProfile,
    registryProbe,
  }
}

// ---------------------------------------------------------------------------
// 五、来源重新验证（仅路径 A 未完成记录）
// ---------------------------------------------------------------------------

export type ReverifyResult =
  | {
      ok: true
      selectedSave: GameSave | null
      targetLegacyProfile: LegacyProfile
    }
  | { ok: false; error: string }

export function reverifySources(
  progress: ProgressRecord,
  backup: MigrationBackup,
): ReverifyResult {
  const s = resolveOldSave(backup.primaryRaw, backup.tempRaw)
  if (s.source === 'abort') {
    return { ok: false, error: s.error }
  }
  if (s.source !== progress.saveSource) {
    return {
      ok: false,
      error: `旧人生存档来源变化: 记录为 ${progress.saveSource}，实际为 ${s.source}`,
    }
  }

  let selectedSave: GameSave | null = null
  if (s.source === 'primary') {
    if (backup.primaryRaw !== progress.saveSourceRawSnapshot) {
      return { ok: false, error: '旧主存档原始内容已变化' }
    }
    const expected = serializeSave(s.save)
    if (expected !== progress.saveExpectedSerialized) {
      return { ok: false, error: '旧主存档内容与迁移预期不一致' }
    }
    selectedSave = s.save
  } else if (s.source === 'temp') {
    if (backup.tempRaw !== progress.saveSourceRawSnapshot) {
      return { ok: false, error: '旧临时存档原始内容已变化' }
    }
    const expected = serializeSave(s.save)
    if (expected !== progress.saveExpectedSerialized) {
      return { ok: false, error: '旧临时存档内容与迁移预期不一致' }
    }
    selectedSave = s.save
  } else {
    // none
    if (
      progress.saveSourceRawSnapshot !== null ||
      progress.saveExpectedSerialized !== null
    ) {
      return { ok: false, error: '记录声称无旧存档但存在快照字段' }
    }
  }

  const l = resolveOldLegacy(backup.legacyRaw)
  if (l.source === 'abort') {
    return { ok: false, error: l.error }
  }
  if (l.source !== progress.legacySource) {
    return {
      ok: false,
      error: `旧遗产来源变化: 记录为 ${progress.legacySource}，实际为 ${l.source}`,
    }
  }

  let targetLegacyProfile: LegacyProfile
  if (l.source === 'present') {
    if (backup.legacyRaw !== progress.legacySourceRawSnapshot) {
      return { ok: false, error: '旧遗产原始内容已变化' }
    }
    if (JSON.stringify(l.profile) !== progress.legacyExpectedSerialized) {
      return { ok: false, error: '旧遗产内容与迁移预期不一致' }
    }
    targetLegacyProfile = l.profile
  } else {
    if (progress.legacySourceRawSnapshot !== null) {
      return { ok: false, error: '记录声称无旧遗产但存在快照字段' }
    }
    targetLegacyProfile = createDefaultLegacyProfile()
    if (JSON.stringify(targetLegacyProfile) !== progress.legacyExpectedSerialized) {
      return { ok: false, error: '默认遗产内容与迁移预期不一致' }
    }
  }

  return { ok: true, selectedSave, targetLegacyProfile }
}

// ---------------------------------------------------------------------------
// 七、步骤执行
// ---------------------------------------------------------------------------

export interface StepResult {
  ok: boolean
  skipped?: boolean
  error?: string
  code?: string
  targetWritten?: boolean
}

function verifyTargetSave(progress: ProgressRecord): string | null {
  const keys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
  const p = readRaw(keys.primary)
  if (!p.ok) return `读取目标主存档失败: ${p.error}`
  const t = readRaw(keys.temp)
  if (!t.ok) return `读取目标临时存档失败: ${t.error}`

  const expected = progress.saveExpectedSerialized
  if (expected === null) {
    return '进度记录缺少目标存档预期序列化'
  }

  if (p.value === null) {
    return '目标主存档不存在'
  }
  const primary = deserializeSave(p.value)
  if (primary.status !== 'valid') {
    return `目标主存档不合法 (${primary.status})`
  }
  if (serializeSave(primary.data) !== expected) {
    return '目标主存档内容与迁移预期不一致'
  }

  if (t.value !== null) {
    const temp = deserializeSave(t.value)
    if (temp.status !== 'valid') {
      return `目标临时存档不合法 (${temp.status})`
    }
    if (serializeSave(temp.data) !== expected) {
      return '目标临时存档内容与主存档不一致'
    }
  }

  return null
}

type ExistingTargetState =
  | { state: 'absent' }
  | { state: 'complete' }
  | { state: 'conflict'; error: string }

/**
 * 检查目标存档是否已在此前运行中完整写入（用于补记 done）。
 * - primary 不存在 → absent（即使 temp 存在，也不视为完成）
 * - primary 存在但损坏 / 与预期不符 → conflict
 * - primary 符合预期，temp 不存在或符合预期 → complete
 */
function inspectExistingTargetSave(
  progress: ProgressRecord,
): ExistingTargetState {
  const keys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
  const p = readRaw(keys.primary)
  if (!p.ok) {
    return { state: 'conflict', error: `读取目标主存档失败: ${p.error}` }
  }
  const t = readRaw(keys.temp)
  if (!t.ok) {
    return { state: 'conflict', error: `读取目标临时存档失败: ${t.error}` }
  }

  const expected = progress.saveExpectedSerialized
  if (expected === null) {
    return { state: 'conflict', error: '进度记录缺少目标存档预期序列化' }
  }

  if (p.value === null) {
    return { state: 'absent' }
  }

  const primary = deserializeSave(p.value)
  if (primary.status !== 'valid') {
    return {
      state: 'conflict',
      error: `目标主存档已存在但不合法 (${primary.status})，中止且不覆盖`,
    }
  }
  if (serializeSave(primary.data) !== expected) {
    return {
      state: 'conflict',
      error: '目标主存档已存在但与迁移预期不一致，中止且不覆盖',
    }
  }

  if (t.value !== null) {
    const temp = deserializeSave(t.value)
    if (temp.status !== 'valid') {
      return {
        state: 'conflict',
        error: `目标临时存档已存在但不合法 (${temp.status})，中止且不覆盖`,
      }
    }
    if (serializeSave(temp.data) !== expected) {
      return {
        state: 'conflict',
        error: '目标临时存档已存在但与迁移预期不一致，中止且不覆盖',
      }
    }
  }

  return { state: 'complete' }
}

export function executeSaveStep(
  progress: ProgressRecord,
  selectedSave: GameSave | null,
): StepResult {
  const step = progress.saveStep

  // done → 只验证
  if (step.status === 'done') {
    const err = verifyTargetSave(progress)
    if (err) return { ok: false, error: err }
    return { ok: true }
  }

  // skipped → 验证 saveSource=none 且目标存档两 key 均不存在
  if (step.status === 'skipped') {
    if (progress.saveSource !== 'none') {
      return { ok: false, error: 'saveStep 为 skipped 但 saveSource 非 none' }
    }
    const keys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
    const p = readRaw(keys.primary)
    if (!p.ok) return { ok: false, error: `读取目标主存档失败: ${p.error}` }
    const t = readRaw(keys.temp)
    if (!t.ok) return { ok: false, error: `读取目标临时存档失败: ${t.error}` }
    if (p.value !== null || t.value !== null) {
      return { ok: false, error: 'saveStep 为 skipped 但目标存档存在数据' }
    }
    return { ok: true, skipped: true }
  }

  // pending / error → 执行写入
  if (progress.saveSource === 'none') {
    return { ok: false, error: 'saveSource 为 none 时不能执行存档写入' }
  }
  if (selectedSave === null) {
    return { ok: false, error: '缺少待迁移的旧人生存档' }
  }

  // 恢复检查：目标数据可能已在上次运行写入，仅 done 记录失败
  const existing = inspectExistingTargetSave(progress)
  if (existing.state === 'conflict') {
    return { ok: false, error: existing.error }
  }
  if (existing.state === 'complete') {
    // 不得重复覆盖目标数据，只补记 done
    progress.saveStep = { status: 'done', completedAt: Date.now() }
    const w = writeProgressRecord(progress)
    if (!w.ok) {
      return {
        ok: false,
        error: `补记 saveStep.done 失败: ${w.error}`,
        targetWritten: true,
      }
    }
    return { ok: true, targetWritten: true }
  }

  progress.saveStep = { status: 'pending', startedAt: Date.now() }
  const w1 = writeProgressRecord(progress)
  if (!w1.ok) {
    return { ok: false, error: `写 saveStep.pending 失败: ${w1.error}` }
  }

  const wr = writeWorldSave(MIGRATION_TARGET_WORLD_ID, selectedSave)
  if (wr.status === 'error') {
    progress.saveStep = { status: 'error', error: wr.error }
    writeProgressRecord(progress)
    return { ok: false, error: `目标存档写入失败: ${wr.error}` }
  }

  const verifyErr = verifyTargetSave(progress)
  if (verifyErr) {
    progress.saveStep = { status: 'error', error: verifyErr }
    writeProgressRecord(progress)
    return { ok: false, error: verifyErr }
  }

  progress.saveStep = { status: 'done', completedAt: Date.now() }
  const w2 = writeProgressRecord(progress)
  if (!w2.ok) {
    return {
      ok: false,
      error: `写 saveStep.done 失败: ${w2.error}`,
      targetWritten: true,
    }
  }
  return { ok: true, targetWritten: true }
}

function verifyTargetLegacy(progress: ProgressRecord): string | null {
  const keys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
  const p = readRaw(keys.legacy)
  if (!p.ok) return `读取目标主遗产失败: ${p.error}`
  const t = readRaw(keys.legacyTemp)
  if (!t.ok) return `读取目标临时遗产失败: ${t.error}`

  const expected = progress.legacyExpectedSerialized
  if (p.value === null) {
    return '目标主遗产不存在'
  }
  const primary = deserializeWorldLegacy(p.value)
  if (primary.status !== 'valid') {
    return `目标主遗产不合法 (${primary.status})`
  }
  if (JSON.stringify(primary.profile) !== expected) {
    return '目标主遗产内容与迁移预期不一致'
  }

  if (t.value !== null) {
    const temp = deserializeWorldLegacy(t.value)
    if (temp.status !== 'valid') {
      return `目标临时遗产不合法 (${temp.status})`
    }
    if (JSON.stringify(temp.profile) !== expected) {
      return '目标临时遗产内容与主遗产不一致'
    }
  }

  return null
}

/**
 * 检查目标遗产是否已在此前运行中完整写入（用于补记 done）。
 * 语义与 inspectExistingTargetSave 一致。
 */
function inspectExistingTargetLegacy(
  progress: ProgressRecord,
): ExistingTargetState {
  const keys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
  const p = readRaw(keys.legacy)
  if (!p.ok) {
    return { state: 'conflict', error: `读取目标主遗产失败: ${p.error}` }
  }
  const t = readRaw(keys.legacyTemp)
  if (!t.ok) {
    return { state: 'conflict', error: `读取目标临时遗产失败: ${t.error}` }
  }

  const expected = progress.legacyExpectedSerialized
  if (p.value === null) {
    return { state: 'absent' }
  }

  const primary = deserializeWorldLegacy(p.value)
  if (primary.status !== 'valid') {
    return {
      state: 'conflict',
      error: `目标主遗产已存在但不合法 (${primary.status})，中止且不覆盖`,
    }
  }
  if (JSON.stringify(primary.profile) !== expected) {
    return {
      state: 'conflict',
      error: '目标主遗产已存在但与迁移预期不一致，中止且不覆盖',
    }
  }

  if (t.value !== null) {
    const temp = deserializeWorldLegacy(t.value)
    if (temp.status !== 'valid') {
      return {
        state: 'conflict',
        error: `目标临时遗产已存在但不合法 (${temp.status})，中止且不覆盖`,
      }
    }
    if (JSON.stringify(temp.profile) !== expected) {
      return {
        state: 'conflict',
        error: '目标临时遗产已存在但与迁移预期不一致，中止且不覆盖',
      }
    }
  }

  return { state: 'complete' }
}

export function executeLegacyStep(
  progress: ProgressRecord,
  targetLegacyProfile: LegacyProfile | null,
): StepResult {
  const step = progress.legacyStep

  if (step.status === 'skipped') {
    return { ok: false, error: 'legacyStep 不允许 skipped' }
  }

  if (step.status === 'done') {
    const err = verifyTargetLegacy(progress)
    if (err) return { ok: false, error: err }
    return { ok: true }
  }

  if (targetLegacyProfile === null) {
    return { ok: false, error: '缺少待迁移的目标遗产档案' }
  }

  // 恢复检查：目标遗产可能已在上次运行写入，仅 done 记录失败
  const existing = inspectExistingTargetLegacy(progress)
  if (existing.state === 'conflict') {
    return { ok: false, error: existing.error }
  }
  if (existing.state === 'complete') {
    // 不得重复覆盖目标遗产，只补记 done
    progress.legacyStep = { status: 'done', completedAt: Date.now() }
    const w = writeProgressRecord(progress)
    if (!w.ok) {
      return {
        ok: false,
        error: `补记 legacyStep.done 失败: ${w.error}`,
        targetWritten: true,
      }
    }
    return { ok: true, targetWritten: true }
  }

  progress.legacyStep = { status: 'pending', startedAt: Date.now() }
  const w1 = writeProgressRecord(progress)
  if (!w1.ok) {
    return { ok: false, error: `写 legacyStep.pending 失败: ${w1.error}` }
  }

  const wr = writeWorldLegacy(MIGRATION_TARGET_WORLD_ID, targetLegacyProfile)
  if (wr.status === 'error') {
    progress.legacyStep = { status: 'error', error: wr.error }
    writeProgressRecord(progress)
    return { ok: false, error: `目标遗产写入失败: ${wr.error}` }
  }

  const verifyErr = verifyTargetLegacy(progress)
  if (verifyErr) {
    progress.legacyStep = { status: 'error', error: verifyErr }
    writeProgressRecord(progress)
    return { ok: false, error: verifyErr }
  }

  progress.legacyStep = { status: 'done', completedAt: Date.now() }
  const w2 = writeProgressRecord(progress)
  if (!w2.ok) {
    return {
      ok: false,
      error: `写 legacyStep.done 失败: ${w2.error}`,
      targetWritten: true,
    }
  }
  return { ok: true, targetWritten: true }
}

export function executeRegistryStep(progress: ProgressRecord): StepResult {
  // 已 done → 只验证
  if (progress.registryStep.status === 'done') {
    const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
    if (!probe.ok) {
      return {
        ok: false,
        error: `索引不可读: ${probe.code}`,
        code: probe.code,
      }
    }
    if (probe.source === 'empty') {
      return {
        ok: false,
        error: 'registryStep 已 done 但索引不存在',
        code: 'registry_missing',
      }
    }
    if (probe.targetMeta === null) {
      return { ok: false, error: 'registryStep 已 done 但目标 WorldMeta 消失' }
    }
    if (
      JSON.stringify(probe.targetMeta) !==
      JSON.stringify(progress.expectedWorldMeta)
    ) {
      return {
        ok: false,
        error: 'registryStep 已 done 但 WorldMeta 与预期不一致',
      }
    }
    if (probe.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID) {
      return {
        ok: false,
        error: 'registryStep 已 done 但 currentWorldId 不正确',
      }
    }
    return { ok: true, skipped: true }
  }

  // 写 pending
  progress.registryStep = { status: 'pending', startedAt: Date.now() }
  const w1 = writeProgressRecord(progress)
  if (!w1.ok) {
    return { ok: false, error: `写 registryStep.pending 失败: ${w1.error}` }
  }

  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!probe.ok) {
    progress.registryStep = { status: 'error', error: probe.code }
    writeProgressRecord(progress)
    return {
      ok: false,
      error: `索引不可读: ${probe.code}`,
      code: probe.code,
    }
  }

  let wrote = false

  if (probe.targetMeta === null) {
    // 情况 A：目标不存在（含 source==='empty' / 'primary' / 'temp_only'）
    const base = probe.registry
    const targetRegistry: WorldRegistry = {
      schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
      currentWorldId: MIGRATION_TARGET_WORLD_ID,
      worlds: [...base.worlds, progress.expectedWorldMeta],
    }
    const wr = saveWorldRegistry(targetRegistry)
    if (wr.status === 'error') {
      progress.registryStep = { status: 'error', error: wr.error }
      writeProgressRecord(progress)
      return { ok: false, error: `索引写入失败: ${wr.error}` }
    }
    wrote = true
  } else {
    // 情况 B：目标已存在 → 不写入，只验证
    if (
      JSON.stringify(probe.targetMeta) !==
      JSON.stringify(progress.expectedWorldMeta)
    ) {
      return {
        ok: false,
        error: '已存在 WorldMeta 与预期不一致，冲突中止（不覆盖）',
      }
    }
    if (probe.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID) {
      return {
        ok: false,
        error: '已存在目标世界但 currentWorldId 未指向迁移目标，中止（不自动修正）',
      }
    }
  }

  // 回读：只读探测再验证
  const verify = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!verify.ok) {
    return {
      ok: false,
      error: `回读索引失败: ${verify.code}`,
      code: verify.code,
      targetWritten: wrote,
    }
  }
  if (verify.source === 'empty') {
    return {
      ok: false,
      error: '回读后索引不存在',
      targetWritten: wrote,
    }
  }
  if (verify.targetMeta === null) {
    return {
      ok: false,
      error: '回读后目标 WorldMeta 不存在',
      targetWritten: wrote,
    }
  }
  if (
    JSON.stringify(verify.targetMeta) !==
    JSON.stringify(progress.expectedWorldMeta)
  ) {
    return {
      ok: false,
      error: '回读后 WorldMeta 与预期不一致',
      targetWritten: wrote,
    }
  }
  if (verify.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID) {
    return {
      ok: false,
      error: '回读后 currentWorldId 未指向迁移目标',
      targetWritten: wrote,
    }
  }

  // 只有本次实际写入过，才校验原有世界条目保留
  if (wrote) {
    for (const old of probe.registry.worlds) {
      const after = verify.registry.worlds.find(
        (w) => w.worldId === old.worldId,
      )
      if (!after || JSON.stringify(after) !== JSON.stringify(old)) {
        return {
          ok: false,
          error: '写入后原有世界条目发生变化',
          targetWritten: true,
        }
      }
    }
  }

  progress.registryStep = { status: 'done', completedAt: Date.now() }
  const w2 = writeProgressRecord(progress)
  if (!w2.ok) {
    return {
      ok: false,
      error: `写 registryStep.done 失败: ${w2.error}`,
      targetWritten: true,
    }
  }
  return { ok: true, targetWritten: wrote }
}

// ---------------------------------------------------------------------------
// 7.4 阶段 B（严格只读）
// ---------------------------------------------------------------------------

export type PhaseBCheckResult =
  | { ok: true; warnings: string[] }
  | { ok: false; code: string; error: string }

export function runPhaseBCheck(
  _progress: ProgressRecord,
): PhaseBCheckResult {
  const warnings: string[] = []

  // 1) 索引只读探测
  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!probe.ok) {
    return { ok: false, code: probe.code, error: probe.error }
  }
  if (probe.source === 'empty') {
    return {
      ok: false,
      code: 'registry_missing',
      error: '迁移已完成但世界索引不存在（不自动重建）',
    }
  }
  if (probe.source === 'temp_only') {
    return {
      ok: false,
      code: 'registry_intermediate',
      error: '世界索引仅存在临时 key，处于中间状态（不提升、不改动）',
    }
  }
  if (probe.targetMeta === null) {
    return {
      ok: false,
      code: 'target_world_missing',
      error: '迁移目标世界不在索引中',
    }
  }

  // 2) 软删除仅告警，继续
  if (probe.targetMeta.deletedAt !== null) {
    warnings.push('迁移目标世界已被软删除')
  }

  // 3) 不检查 currentWorldId
  // 4) 不比对 name / updatedAt / lastPlayedAt / deletedAt

  // 5) 目标四 key 快照（只读）
  const snap = snapshotTargetKeys(MIGRATION_TARGET_WORLD_ID)
  if (!snap.ok) {
    return {
      ok: false,
      code: 'target_read_error',
      error: `目标 key 读取失败: ${snap.error}`,
    }
  }

  // 存档：primary 空允许（warning）；非空必须 valid
  if (snap.savePrimary === null) {
    warnings.push('迁移目标世界当前没有人生存档（合法缺失）')
  } else {
    const primary = deserializeSave(snap.savePrimary)
    if (primary.status !== 'valid') {
      return {
        ok: false,
        code: 'target_save_invalid',
        error: `目标主存档不合法 (${primary.status})`,
      }
    }
  }
  // temp 非空必须 valid，且与 primary 一致
  if (snap.saveTemp !== null) {
    const temp = deserializeSave(snap.saveTemp)
    if (temp.status !== 'valid') {
      return {
        ok: false,
        code: 'target_save_temp_invalid',
        error: `目标临时存档不合法 (${temp.status})`,
      }
    }
    if (snap.savePrimary === null || snap.saveTemp !== snap.savePrimary) {
      return {
        ok: false,
        code: 'target_save_temp_inconsistent',
        error: '目标临时存档与主存档不一致',
      }
    }
  }

  // 遗产：primary 必须存在且 valid
  if (snap.legacyPrimary === null) {
    return {
      ok: false,
      code: 'target_legacy_missing',
      error: '迁移目标世界遗产缺失',
    }
  }
  const legacyPrimary = deserializeWorldLegacy(snap.legacyPrimary)
  if (legacyPrimary.status !== 'valid') {
    return {
      ok: false,
      code: 'target_legacy_invalid',
      error: `目标主遗产不合法 (${legacyPrimary.status})`,
    }
  }
  if (snap.legacyTemp !== null) {
    const legacyTemp = deserializeWorldLegacy(snap.legacyTemp)
    if (legacyTemp.status !== 'valid') {
      return {
        ok: false,
        code: 'target_legacy_temp_invalid',
        error: `目标临时遗产不合法 (${legacyTemp.status})`,
      }
    }
    if (snap.legacyTemp !== snap.legacyPrimary) {
      return {
        ok: false,
        code: 'target_legacy_temp_inconsistent',
        error: '目标临时遗产与主遗产不一致',
      }
    }
  }

  // 6) 不比对 saveExpectedSerialized / legacyExpectedSerialized

  return { ok: true, warnings }
}

// ---------------------------------------------------------------------------
// 八、runMigration
// ---------------------------------------------------------------------------

export type MigrationResult =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; completed: true; phase: 'A' | 'B'; warnings?: string[] }
  | {
      ok: false
      error: string
      code?: string
      targetWritten?: boolean
    }

export function runMigration(): MigrationResult {
  const p0 = phase0()
  if ('skipped' in p0) {
    return { ok: true, skipped: true, reason: p0.reason }
  }
  if (!p0.ok) {
    return { ok: false, error: p0.error, code: p0.code }
  }

  if (p0.mode === 'B') {
    const b = runPhaseBCheck(p0.progress)
    if (!b.ok) {
      return { ok: false, code: b.code, error: b.error }
    }
    return {
      ok: true,
      completed: true,
      phase: 'B',
      warnings: b.warnings,
    }
  }

  const { progress, selectedSave, targetLegacyProfile } = p0

  {
    const r = executeSaveStep(progress, selectedSave)
    if (!r.ok) {
      return {
        ok: false,
        error: r.error ?? '目标存档步骤失败',
        code: r.code,
        targetWritten: r.targetWritten,
      }
    }
  }

  {
    const r = executeLegacyStep(progress, targetLegacyProfile)
    if (!r.ok) {
      return {
        ok: false,
        error: r.error ?? '目标遗产步骤失败',
        code: r.code,
        targetWritten: r.targetWritten,
      }
    }
  }

  {
    const r = executeRegistryStep(progress)
    if (!r.ok) {
      return {
        ok: false,
        error: r.error ?? '世界索引步骤失败',
        code: r.code,
        targetWritten: r.targetWritten,
      }
    }
  }

  if (!areAllStepsTerminal(progress)) {
    return {
      ok: false,
      code: 'record_inconsistent',
      error: '步骤未全部终态却走到收尾',
    }
  }

  if (progress.completedAt === undefined) {
    progress.completedAt = Date.now()
    const w = writeProgressRecord(progress)
    if (!w.ok) {
      return {
        ok: false,
        error: `写入 completedAt 失败: ${w.error}`,
        targetWritten: true,
      }
    }
  }

  if (!isMigrationCompleted(progress)) {
    return {
      ok: false,
      code: 'record_inconsistent',
      error: '收尾后仍不满足完成条件',
    }
  }

  return { ok: true, completed: true, phase: 'A' }
}
