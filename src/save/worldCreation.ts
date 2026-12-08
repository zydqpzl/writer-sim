/**
 * 多世界创建编排（W1-D2）
 *
 * 职责：
 * - 在“索引有效且为空”的前提下创建世界元信息；
 * - 为新世界初始化首局人生存档与独立默认遗产；
 * - 设置当前世界；
 * - 使用独立创建进度记录支持刷新 / 异常退出后的安全恢复；
 * - 每一步的 done 都必须由只读探测独立验证，而不是写入函数返回成功。
 *
 * 边界：
 * - 不修改 W1-A/B/C、D1 封存实现；
 * - 不修改 createWorldMeta 语义、不调用 purgeWorld；
 * - 不开放正常可写游戏状态（D3 前门禁不变）。
 */

import type { GameSave } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import { createDefaultLegacyProfile } from '../data/legacy'
import { deserializeSave } from './saveSerializer'
import { validateWorldLegacyProfile } from './worldLegacyStorage'
import { createWorldMeta, setCurrentWorld } from './worldLifecycle'
import { writeWorldSave } from './worldSaveStorage'
import { writeWorldLegacy } from './worldLegacyStorage'
import {
  probeWorldLegacy,
  probeWorldRegistry,
  probeWorldSave,
} from './worldProbe'
import { buildNewRunSnapshot } from './newRunSnapshot'
import { assertValidWorldId } from './saveKeys'
import type { WorldMeta, WorldRegistry } from './worldTypes'

/** 创建进度 key：与 W1-C 迁移进度 key 完全独立 */
export const WORLD_CREATION_PROGRESS_KEY =
  'freelancer-survival-world-creation-v1'

const PROGRESS_SCHEMA_VERSION = 1 as const
const DEFAULT_WORLD_NAME = '新世界'

export type CreationStepStatus = 'pending' | 'done'

/** 创建进度记录 */
export interface WorldCreationProgress {
  schemaVersion: 1
  taskId: string
  status: 'in_progress' | 'completed'
  targetWorldId: string | null
  expectedMeta: {
    worldId: string
    name: string
    createdAt: number
  } | null
  /** 仅用于诊断，禁止用于自动认领世界 */
  knownWorldIds: string[]
  worldName: string
  /** 完整预期存档序列化，创建期间始终保留 */
  saveExpectedSerialized: string
  saveHash: string
  /** 完整预期遗产档案 JSON，创建期间始终保留 */
  legacyExpectedProfileJson: string
  legacyHash: string
  steps: {
    meta: CreationStepStatus
    save: CreationStepStatus
    legacy: CreationStepStatus
    current: CreationStepStatus
    verified: CreationStepStatus
  }
  error?: string
  startedAt: number
  updatedAt: number
  completedAt?: number
}

export type WorldCreationFailureCode =
  | 'already_running'
  | 'not_eligible'
  | 'registry_not_stable'
  | 'registry_invalid'
  | 'worlds_exist'
  | 'ambiguous_world'
  | 'progress_invalid'
  | 'progress_read_error'
  | 'progress_write_failed'
  | 'meta_failed'
  | 'meta_invalid'
  | 'save_mismatch'
  | 'save_incompatible'
  | 'save_read_error'
  | 'save_corrupted'
  | 'save_empty'
  | 'save_temp_only'
  | 'save_write_failed'
  | 'legacy_mismatch'
  | 'legacy_incompatible'
  | 'legacy_read_error'
  | 'legacy_corrupted'
  | 'legacy_empty'
  | 'legacy_temp_only'
  | 'legacy_write_failed'
  | 'current_failed'
  | 'completed_write_failed'
  | 'verify_failed'

export interface WorldCreationOptions {
  worldName?: string
}

export type WorldCreationResult =
  | {
      status: 'created'
      worldId: string
      resumed: boolean
      cleanup: 'deleted' | 'kept'
      warnings: string[]
    }
  | {
      status: 'blocked'
      code: WorldCreationFailureCode
      error: string
      worldId?: string
    }

/* ============================================================
 * 基础工具
 * ============================================================ */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(value).sort()) {
      out[key] = canonicalize(value[key])
    }
    return out
  }
  return value
}

function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value))
}

/** FNV-1a 32 位摘要，仅作辅助校验，不替代完整预期数据 */
function hashString(input: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

function createTaskId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `task-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function isFinitePositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function isValidWorldIdString(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    assertValidWorldId(value)
    return true
  } catch {
    return false
  }
}

function blocked(
  code: WorldCreationFailureCode,
  error: string,
  worldId?: string,
): WorldCreationResult {
  return { status: 'blocked', code, error, ...(worldId ? { worldId } : {}) }
}

/* ============================================================
 * 进度记录读写与字段校验
 * ============================================================ */

export interface ProgressValidationResult {
  valid: boolean
  errors: string[]
}

/**
 * 创建进度记录字段组合校验。
 * 规则与《W1-D2 最终方案》一致，可直接用于读取后的防御。
 */
export function validateWorldCreationProgress(
  value: unknown,
): ProgressValidationResult {
  if (!isPlainObject(value)) {
    return { valid: false, errors: ['进度记录必须是普通对象'] }
  }
  const errors: string[] = []
  const record = value as Record<string, unknown>

  if (record.schemaVersion !== PROGRESS_SCHEMA_VERSION) {
    errors.push(`schemaVersion 必须为 ${PROGRESS_SCHEMA_VERSION}`)
  }
  if (typeof record.taskId !== 'string' || record.taskId.length === 0) {
    errors.push('taskId 必须是非空字符串')
  }
  if (record.status !== 'in_progress' && record.status !== 'completed') {
    errors.push('status 必须是 in_progress 或 completed')
  }
  if (typeof record.worldName !== 'string' || record.worldName.length === 0) {
    errors.push('worldName 必须是非空字符串')
  }

  const targetWorldId = record.targetWorldId
  if (targetWorldId !== null && !isValidWorldIdString(targetWorldId)) {
    errors.push('targetWorldId 必须是 null 或合法 worldId')
  }

  const expectedMeta = record.expectedMeta
  if (targetWorldId === null) {
    if (expectedMeta !== null) {
      errors.push('targetWorldId 为 null 时 expectedMeta 必须为 null')
    }
  } else {
    if (!isPlainObject(expectedMeta)) {
      errors.push('targetWorldId 非空时 expectedMeta 必须是对象')
    } else {
      if (expectedMeta.worldId !== targetWorldId) {
        errors.push('expectedMeta.worldId 必须等于 targetWorldId')
      }
      if (expectedMeta.name !== record.worldName) {
        errors.push('expectedMeta.name 必须等于 worldName')
      }
      if (!isFinitePositive(expectedMeta.createdAt)) {
        errors.push('expectedMeta.createdAt 必须是有限正数')
      }
    }
  }

  const knownWorldIds = record.knownWorldIds
  if (!Array.isArray(knownWorldIds)) {
    errors.push('knownWorldIds 必须是数组')
  } else {
    const seen = new Set<string>()
    knownWorldIds.forEach((id, index) => {
      if (!isValidWorldIdString(id)) {
        errors.push(`knownWorldIds[${index}] 必须是合法 worldId`)
      } else if (seen.has(id)) {
        errors.push(`knownWorldIds[${index}] 重复`)
      } else {
        seen.add(id)
      }
    })
  }

  const saveRaw = record.saveExpectedSerialized
  if (typeof saveRaw !== 'string' || saveRaw.length === 0) {
    errors.push('saveExpectedSerialized 必须是非空字符串')
  } else {
    const saveResult = deserializeSave(saveRaw)
    if (saveResult.status !== 'valid') {
      errors.push('saveExpectedSerialized 必须是可反序列化的合法存档')
    } else if (record.saveHash !== hashString(canonicalJson(saveResult.data))) {
      errors.push('saveHash 与 saveExpectedSerialized 不一致')
    }
  }

  const legacyRaw = record.legacyExpectedProfileJson
  if (typeof legacyRaw !== 'string' || legacyRaw.length === 0) {
    errors.push('legacyExpectedProfileJson 必须是非空字符串')
  } else {
    let parsedLegacy: unknown = null
    try {
      parsedLegacy = JSON.parse(legacyRaw)
    } catch {
      errors.push('legacyExpectedProfileJson 必须是合法 JSON')
    }
    if (parsedLegacy !== null) {
      const legacyValidation = validateWorldLegacyProfile(parsedLegacy)
      if (!legacyValidation.valid) {
        errors.push('legacyExpectedProfileJson 必须是合法遗产档案')
      } else if (
        record.legacyHash !== hashString(canonicalJson(parsedLegacy))
      ) {
        errors.push('legacyHash 与 legacyExpectedProfileJson 不一致')
      }
    }
  }

  const steps = record.steps
  if (!isPlainObject(steps)) {
    errors.push('steps 必须是对象')
  } else {
    const stepNames = [
      'meta',
      'save',
      'legacy',
      'current',
      'verified',
    ] as const
    for (const name of stepNames) {
      const status = steps[name]
      if (status !== 'pending' && status !== 'done') {
        errors.push(`steps.${name} 必须是 pending 或 done`)
      }
    }

    const stepDone = (name: (typeof stepNames)[number]) =>
      steps[name] === 'done'

    if (stepDone('meta') && targetWorldId === null) {
      errors.push('steps.meta 为 done 时 targetWorldId 不能为 null')
    }
    if (stepDone('save') && !stepDone('meta')) {
      errors.push('steps.save 为 done 时 steps.meta 必须为 done')
    }
    if (stepDone('legacy') && !stepDone('save')) {
      errors.push('steps.legacy 为 done 时 steps.save 必须为 done')
    }
    if (stepDone('current') && !stepDone('legacy')) {
      errors.push('steps.current 为 done 时 steps.legacy 必须为 done')
    }
    if (stepDone('verified') && !stepDone('current')) {
      errors.push('steps.verified 为 done 时 steps.current 必须为 done')
    }
  }

  if (record.status === 'completed') {
    if (!isPlainObject(steps) || steps.verified !== 'done') {
      errors.push('status 为 completed 时 steps.verified 必须为 done')
    }
    if (!isFinitePositive(record.completedAt)) {
      errors.push('status 为 completed 时 completedAt 必须是有限正数')
    }
  } else if (record.completedAt !== undefined) {
    errors.push('status 为 in_progress 时不允许存在 completedAt')
  }

  if (!isFinitePositive(record.startedAt)) {
    errors.push('startedAt 必须是有限正数')
  }
  if (!isFinitePositive(record.updatedAt)) {
    errors.push('updatedAt 必须是有限正数')
  }
  if (
    isFinitePositive(record.startedAt) &&
    isFinitePositive(record.updatedAt) &&
    record.updatedAt < record.startedAt
  ) {
    errors.push('updatedAt 不能早于 startedAt')
  }
  if (
    isFinitePositive(record.completedAt) &&
    isFinitePositive(record.updatedAt) &&
    record.completedAt < record.updatedAt
  ) {
    errors.push('completedAt 不能早于 updatedAt')
  }

  if (record.error !== undefined) {
    if (typeof record.error !== 'string' || record.error.length === 0) {
      errors.push('error 存在时必须是非空字符串')
    }
  }

  // 目标已记录但 meta 未完成，意味着 meta 验证失败后进入阻塞态，必须留下错误信息
  if (
    targetWorldId !== null &&
    isPlainObject(steps) &&
    steps.meta === 'pending' &&
    (typeof record.error !== 'string' || record.error.length === 0)
  ) {
    errors.push('targetWorldId 已记录但 steps.meta 为 pending 时必须提供 error')
  }

  return { valid: errors.length === 0, errors }
}

type ProgressReadResult =
  | { status: 'absent' }
  | { status: 'valid'; record: WorldCreationProgress }
  | { status: 'invalid'; error: string }
  | { status: 'read_error'; error: string }

function readProgress(): ProgressReadResult {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(WORLD_CREATION_PROGRESS_KEY)
  } catch (e) {
    return {
      status: 'read_error',
      error: `创建进度读取失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (raw === null) return { status: 'absent' }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      status: 'invalid',
      error: `创建进度 JSON 解析失败: ${
        e instanceof Error ? e.message : String(e)
      }`,
    }
  }

  const validation = validateWorldCreationProgress(parsed)
  if (!validation.valid) {
    return {
      status: 'invalid',
      error: `创建进度记录非法: ${validation.errors.join('；')}`,
    }
  }
  return { status: 'valid', record: parsed as WorldCreationProgress }
}

function writeProgress(
  record: WorldCreationProgress,
): { ok: true } | { ok: false; error: string } {
  record.updatedAt =
    record.completedAt !== undefined ? record.completedAt : Date.now()
  let raw: string
  try {
    raw = JSON.stringify(record)
  } catch (e) {
    return {
      ok: false,
      error: `创建进度序列化失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  try {
    window.localStorage.setItem(WORLD_CREATION_PROGRESS_KEY, raw)
  } catch (e) {
    return {
      ok: false,
      error: `创建进度写入失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  let readBack: string | null
  try {
    readBack = window.localStorage.getItem(WORLD_CREATION_PROGRESS_KEY)
  } catch (e) {
    return {
      ok: false,
      error: `创建进度回读失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (readBack !== raw) {
    return { ok: false, error: '创建进度回读不一致' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(readBack)
  } catch {
    return { ok: false, error: '创建进度回读后 JSON 解析失败' }
  }
  const validation = validateWorldCreationProgress(parsed)
  if (!validation.valid) {
    return {
      ok: false,
      error: `创建进度回读校验失败: ${validation.errors.join('；')}`,
    }
  }
  return { ok: true }
}

function removeProgress(): { ok: true } | { ok: false; error: string } {
  try {
    window.localStorage.removeItem(WORLD_CREATION_PROGRESS_KEY)
    return { ok: true }
  } catch (e) {
    return {
      ok: false,
      error: `创建进度清理失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
}

/* ============================================================
 * 只读探测与验证辅助
 * ============================================================ */

type StableRegistryResult =
  | { ok: true; registry: WorldRegistry }
  | { ok: false; code: WorldCreationFailureCode; error: string }

function readStableRegistry(): StableRegistryResult {
  const probe = probeWorldRegistry()
  if (probe.status !== 'valid') {
    if (probe.status === 'empty') {
      return {
        ok: false,
        code: 'registry_invalid',
        error: '世界索引为空，无法继续创建',
      }
    }
    return {
      ok: false,
      code:
        probe.status === 'read_error'
          ? 'registry_invalid'
          : 'registry_invalid',
      error: `世界索引不可用（${probe.status}）：${probe.error}`,
    }
  }
  if (probe.source !== 'primary' || probe.needsPromotion) {
    return {
      ok: false,
      code: 'registry_not_stable',
      error: '世界索引来自临时 key 或需要提升，已停止自动推进',
    }
  }
  return { ok: true, registry: probe.data }
}

type DataCheck =
  | { kind: 'match' }
  | { kind: 'temp_match' }
  | { kind: 'empty' }
  | { kind: 'corrupted' }
  | { kind: 'incompatible'; error: string }
  | { kind: 'read_error'; error: string }
  | { kind: 'mismatch'; error: string }
  | { kind: 'not_ready'; error: string }

function checkSave(record: WorldCreationProgress): DataCheck {
  if (!record.targetWorldId) {
    return { kind: 'not_ready', error: '目标世界尚未确定' }
  }
  const expected = JSON.parse(record.saveExpectedSerialized) as GameSave
  const probe = probeWorldSave(record.targetWorldId)
  if (probe.status === 'valid') {
    if (canonicalJson(probe.data) !== canonicalJson(expected)) {
      return { kind: 'mismatch', error: '现有存档与本次创建预期不一致' }
    }
    if (probe.source === 'primary' && !probe.needsPromotion) {
      return { kind: 'match' }
    }
    return { kind: 'temp_match' }
  }
  if (probe.status === 'empty') return { kind: 'empty' }
  if (probe.status === 'corrupted') return { kind: 'corrupted' }
  if (probe.status === 'incompatible') {
    return { kind: 'incompatible', error: probe.error }
  }
  return { kind: 'read_error', error: probe.error }
}

function checkLegacy(record: WorldCreationProgress): DataCheck {
  if (!record.targetWorldId) {
    return { kind: 'not_ready', error: '目标世界尚未确定' }
  }
  const expected = JSON.parse(
    record.legacyExpectedProfileJson,
  ) as LegacyProfile
  const probe = probeWorldLegacy(record.targetWorldId)
  if (probe.status === 'valid') {
    if (canonicalJson(probe.data) !== canonicalJson(expected)) {
      return { kind: 'mismatch', error: '现有遗产与本次创建预期不一致' }
    }
    if (probe.source === 'primary' && !probe.needsPromotion) {
      return { kind: 'match' }
    }
    return { kind: 'temp_match' }
  }
  if (probe.status === 'empty') return { kind: 'empty' }
  if (probe.status === 'corrupted') return { kind: 'corrupted' }
  if (probe.status === 'incompatible') {
    return { kind: 'incompatible', error: probe.error }
  }
  return { kind: 'read_error', error: probe.error }
}

function checkMeta(
  record: WorldCreationProgress,
): { ok: true; meta: WorldMeta; registry: WorldRegistry } | { ok: false; error: string } {
  if (!record.expectedMeta || !record.targetWorldId) {
    return { ok: false, error: '目标元信息尚未记录' }
  }
  const registryResult = readStableRegistry()
  if (!registryResult.ok) {
    return { ok: false, error: registryResult.error }
  }
  const meta = registryResult.registry.worlds.find(
    (w) => w.worldId === record.targetWorldId,
  )
  if (!meta) {
    return { ok: false, error: `目标世界 ${record.targetWorldId} 不存在` }
  }
  if (meta.deletedAt !== null) {
    return { ok: false, error: `目标世界 ${record.targetWorldId} 已被软删除` }
  }
  if (meta.name !== record.expectedMeta.name) {
    return { ok: false, error: '目标世界名称与预期不一致' }
  }
  if (meta.createdAt !== record.expectedMeta.createdAt) {
    return { ok: false, error: '目标世界创建时间与预期不一致' }
  }
  return { ok: true, meta, registry: registryResult.registry }
}

type CurrentCheckResult =
  | { ok: true }
  | { ok: false; reason: 'no_target'; error: string }
  | {
      ok: false
      reason: 'registry'
      code: WorldCreationFailureCode
      error: string
    }
  | { ok: false; reason: 'current_mismatch'; error: string }

function checkCurrent(record: WorldCreationProgress): CurrentCheckResult {
  if (!record.targetWorldId) {
    return { ok: false, reason: 'no_target', error: '目标世界尚未确定' }
  }
  const registryResult = readStableRegistry()
  if (!registryResult.ok) {
    return {
      ok: false,
      reason: 'registry',
      code: registryResult.code,
      error: registryResult.error,
    }
  }
  if (registryResult.registry.currentWorldId !== record.targetWorldId) {
    return {
      ok: false,
      reason: 'current_mismatch',
      error: '当前世界尚未指向目标世界',
    }
  }
  return { ok: true }
}

/* ============================================================
 * 状态机
 * ============================================================ */

type StepResult = { ok: true } | { ok: false; result: WorldCreationResult }

function persistOrBlock(
  record: WorldCreationProgress,
  _code: WorldCreationFailureCode,
): StepResult {
  const written = writeProgress(record)
  if (!written.ok) {
    return {
      ok: false,
      result: blocked('progress_write_failed', written.error, record.targetWorldId ?? undefined),
    }
  }
  return { ok: true }
}

function rollbackFrom(
  record: WorldCreationProgress,
  from: 'save' | 'legacy' | 'current' | 'verified',
): void {
  if (from === 'save') {
    record.steps.save = 'pending'
    record.steps.legacy = 'pending'
    record.steps.current = 'pending'
    record.steps.verified = 'pending'
  } else if (from === 'legacy') {
    record.steps.legacy = 'pending'
    record.steps.current = 'pending'
    record.steps.verified = 'pending'
  } else if (from === 'current') {
    record.steps.current = 'pending'
    record.steps.verified = 'pending'
  } else {
    record.steps.verified = 'pending'
  }
}

function stepMeta(record: WorldCreationProgress): StepResult {
  if (record.targetWorldId && record.expectedMeta) {
    const metaCheck = checkMeta(record)
    if (!metaCheck.ok) {
      // meta 失效：回退所有步骤，保留目标与完整预期数据，停止自动推进
      record.steps = {
        meta: 'pending',
        save: 'pending',
        legacy: 'pending',
        current: 'pending',
        verified: 'pending',
      }
      record.error = `元信息验证失败：${metaCheck.error}；已停止，不会重新创建替代世界`
      const persisted = persistOrBlock(record, 'meta_invalid')
      if (!persisted.ok) return persisted
      return {
        ok: false,
        result: blocked(
          'meta_invalid',
          record.error,
          record.targetWorldId,
        ),
      }
    }
    if (record.steps.meta !== 'done') {
      record.steps.meta = 'done'
      record.error = undefined
      const persisted = persistOrBlock(record, 'progress_write_failed')
      if (!persisted.ok) return persisted
    }
    return { ok: true }
  }

  // 目标尚未确定：只允许在索引为空且无归属不明新世界时创建
  const probe = probeWorldRegistry()
  if (probe.status === 'empty') {
    // 允许继续
  } else if (probe.status === 'valid') {
    if (probe.source !== 'primary' || probe.needsPromotion) {
      record.error = '世界索引来自临时 key 或需要提升，已停止自动推进'
      persistOrBlock(record, 'registry_not_stable')
      return {
        ok: false,
        result: blocked('registry_not_stable', record.error),
      }
    }
    const known = new Set(record.knownWorldIds)
    const unknownWorlds = probe.data.worlds.filter(
      (w) => !known.has(w.worldId),
    )
    if (unknownWorlds.length > 0) {
      record.error = `索引中出现无法确认归属的新世界（${unknownWorlds
        .map((w) => w.worldId)
        .join(', ')}），已停止自动恢复`
      persistOrBlock(record, 'ambiguous_world')
      return {
        ok: false,
        result: blocked('ambiguous_world', record.error),
      }
    }
    if (probe.data.worlds.length > 0) {
      record.error = '世界索引已存在世界，不符合首次创建条件'
      persistOrBlock(record, 'worlds_exist')
      return { ok: false, result: blocked('worlds_exist', record.error) }
    }
  } else {
    record.error = `世界索引不可用（${probe.status}），无法创建`
    persistOrBlock(record, 'registry_invalid')
    return { ok: false, result: blocked('registry_invalid', record.error) }
  }

  const created = createWorldMeta(record.worldName)
  if ('error' in created) {
    record.error = `创建世界元信息失败：${created.error}`
    persistOrBlock(record, 'meta_failed')
    return { ok: false, result: blocked('meta_failed', record.error) }
  }

  // 独立验证元信息
  const after = probeWorldRegistry()
  if (after.status !== 'valid' || after.source !== 'primary' || after.needsPromotion) {
    record.error = '元信息写入后索引未处于 primary 稳定状态，已停止'
    persistOrBlock(record, 'meta_invalid')
    return {
      ok: false,
      result: blocked('meta_invalid', record.error, created.worldId),
    }
  }
  const meta = after.data.worlds.find((w) => w.worldId === created.worldId)
  if (!meta || meta.deletedAt !== null || meta.name !== record.worldName) {
    record.error = '元信息写入后独立验证失败，已停止'
    persistOrBlock(record, 'meta_invalid')
    return {
      ok: false,
      result: blocked('meta_invalid', record.error, created.worldId),
    }
  }

  record.targetWorldId = created.worldId
  record.expectedMeta = {
    worldId: created.worldId,
    name: meta.name,
    createdAt: meta.createdAt,
  }
  record.steps.meta = 'done'
  record.error = undefined
  const persisted = persistOrBlock(record, 'progress_write_failed')
  if (!persisted.ok) return persisted
  return { ok: true }
}

function stepSave(record: WorldCreationProgress): StepResult {
  const targetId = record.targetWorldId
  if (!targetId) {
    return { ok: false, result: blocked('save_write_failed', '目标世界尚未确定') }
  }

  const check = checkSave(record)
  if (check.kind === 'match') {
    if (record.steps.save !== 'done') {
      record.steps.save = 'done'
      record.error = undefined
      const persisted = persistOrBlock(record, 'progress_write_failed')
      if (!persisted.ok) return persisted
    }
    return { ok: true }
  }

  if (check.kind === 'mismatch') {
    rollbackFrom(record, 'save')
    record.error = check.error
    persistOrBlock(record, 'save_mismatch')
    return { ok: false, result: blocked('save_mismatch', check.error, targetId) }
  }
  if (check.kind === 'incompatible') {
    rollbackFrom(record, 'save')
    record.error = check.error
    persistOrBlock(record, 'save_incompatible')
    return {
      ok: false,
      result: blocked('save_incompatible', check.error, targetId),
    }
  }
  if (check.kind === 'read_error') {
    rollbackFrom(record, 'save')
    record.error = check.error
    persistOrBlock(record, 'save_read_error')
    return { ok: false, result: blocked('save_read_error', check.error, targetId) }
  }
  if (check.kind === 'not_ready') {
    return { ok: false, result: blocked('save_write_failed', check.error, targetId) }
  }

  // empty / corrupted / temp_match：先持久化回退，再用完整预期数据重写
  const needsRollback =
    record.steps.save !== 'pending' ||
    record.steps.legacy !== 'pending' ||
    record.steps.current !== 'pending' ||
    record.steps.verified !== 'pending'
  if (needsRollback) {
    rollbackFrom(record, 'save')
    record.error = '存档需要重写，已先回退步骤'
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) return persisted
  }

  const expected = JSON.parse(record.saveExpectedSerialized) as GameSave
  const writeResult = writeWorldSave(targetId, expected)
  if (writeResult.status === 'error') {
    record.error = `存档写入失败：${writeResult.error}`
    persistOrBlock(record, 'save_write_failed')
    return {
      ok: false,
      result: blocked('save_write_failed', record.error, targetId),
    }
  }

  const after = checkSave(record)
  if (after.kind !== 'match') {
    record.error = `存档写入后独立验证未通过（${after.kind}）`
    persistOrBlock(record, 'save_write_failed')
    return {
      ok: false,
      result: blocked('save_write_failed', record.error, targetId),
    }
  }

  record.steps.save = 'done'
  record.error = undefined
  const persisted = persistOrBlock(record, 'progress_write_failed')
  if (!persisted.ok) return persisted
  return { ok: true }
}

function stepLegacy(record: WorldCreationProgress): StepResult {
  const targetId = record.targetWorldId
  if (!targetId) {
    return {
      ok: false,
      result: blocked('legacy_write_failed', '目标世界尚未确定'),
    }
  }

  const check = checkLegacy(record)
  if (check.kind === 'match') {
    if (record.steps.legacy !== 'done') {
      record.steps.legacy = 'done'
      record.error = undefined
      const persisted = persistOrBlock(record, 'progress_write_failed')
      if (!persisted.ok) return persisted
    }
    return { ok: true }
  }

  if (check.kind === 'mismatch') {
    rollbackFrom(record, 'legacy')
    record.error = check.error
    persistOrBlock(record, 'legacy_mismatch')
    return {
      ok: false,
      result: blocked('legacy_mismatch', check.error, targetId),
    }
  }
  if (check.kind === 'incompatible') {
    rollbackFrom(record, 'legacy')
    record.error = check.error
    persistOrBlock(record, 'legacy_incompatible')
    return {
      ok: false,
      result: blocked('legacy_incompatible', check.error, targetId),
    }
  }
  if (check.kind === 'read_error') {
    rollbackFrom(record, 'legacy')
    record.error = check.error
    persistOrBlock(record, 'legacy_read_error')
    return {
      ok: false,
      result: blocked('legacy_read_error', check.error, targetId),
    }
  }
  if (check.kind === 'not_ready') {
    return {
      ok: false,
      result: blocked('legacy_write_failed', check.error, targetId),
    }
  }

  const needsRollback =
    record.steps.legacy !== 'pending' ||
    record.steps.current !== 'pending' ||
    record.steps.verified !== 'pending'
  if (needsRollback) {
    rollbackFrom(record, 'legacy')
    record.error = '遗产需要重写，已先回退步骤'
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) return persisted
  }

  const expected = JSON.parse(
    record.legacyExpectedProfileJson,
  ) as LegacyProfile
  const writeResult = writeWorldLegacy(targetId, expected)
  if (writeResult.status === 'error') {
    record.error = `遗产写入失败：${writeResult.error}`
    persistOrBlock(record, 'legacy_write_failed')
    return {
      ok: false,
      result: blocked('legacy_write_failed', record.error, targetId),
    }
  }

  const after = checkLegacy(record)
  if (after.kind !== 'match') {
    record.error = `遗产写入后独立验证未通过（${after.kind}）`
    persistOrBlock(record, 'legacy_write_failed')
    return {
      ok: false,
      result: blocked('legacy_write_failed', record.error, targetId),
    }
  }

  record.steps.legacy = 'done'
  record.error = undefined
  const persisted = persistOrBlock(record, 'progress_write_failed')
  if (!persisted.ok) return persisted
  return { ok: true }
}

function stepCurrent(record: WorldCreationProgress): StepResult {
  const targetId = record.targetWorldId
  if (!targetId) {
    return { ok: false, result: blocked('current_failed', '目标世界尚未确定') }
  }

  const check = checkCurrent(record)
  if (check.ok) {
    if (record.steps.current !== 'done') {
      record.steps.current = 'done'
      record.error = undefined
      const persisted = persistOrBlock(record, 'progress_write_failed')
      if (!persisted.ok) return persisted
    }
    return { ok: true }
  }

  const needsRollback =
    record.steps.current !== 'pending' || record.steps.verified !== 'pending'
  if (needsRollback) {
    rollbackFrom(record, 'current')
    record.error = '当前世界需要重设，已先回退步骤'
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) return persisted
  }

  const metaCheck = checkMeta(record)
  if (!metaCheck.ok) {
    record.error = `元信息验证失败：${metaCheck.error}`
    persistOrBlock(record, 'meta_invalid')
    return {
      ok: false,
      result: blocked('meta_invalid', record.error, targetId),
    }
  }

  const setResult = setCurrentWorld(targetId)
  if ('error' in setResult) {
    record.error = `设置当前世界失败：${setResult.error}`
    persistOrBlock(record, 'current_failed')
    return {
      ok: false,
      result: blocked('current_failed', record.error, targetId),
    }
  }

  const after = checkCurrent(record)
  if (!after.ok) {
    record.error = `当前世界独立验证失败：${after.error}`
    persistOrBlock(record, 'current_failed')
    return {
      ok: false,
      result: blocked('current_failed', record.error, targetId),
    }
  }

  record.steps.current = 'done'
  record.error = undefined
  const persisted = persistOrBlock(record, 'progress_write_failed')
  if (!persisted.ok) return persisted
  return { ok: true }
}

interface FinalVerifyFailure {
  ok: false
  scope: 'meta' | 'save' | 'legacy' | 'current'
  code: WorldCreationFailureCode
  error: string
}

function saveFailureFromCheck(
  check: DataCheck,
): { code: WorldCreationFailureCode; error: string } {
  switch (check.kind) {
    case 'mismatch':
      return { code: 'save_mismatch', error: check.error }
    case 'incompatible':
      return { code: 'save_incompatible', error: check.error }
    case 'read_error':
      return { code: 'save_read_error', error: check.error }
    case 'corrupted':
      return { code: 'save_corrupted', error: '存档 primary 已损坏' }
    case 'empty':
      return { code: 'save_empty', error: '存档 primary 为空' }
    case 'temp_match':
      return {
        code: 'save_temp_only',
        error: '存档仅存在于临时 key，未达到 primary 稳定状态',
      }
    default:
      return { code: 'verify_failed', error: '存档独立验证未通过' }
  }
}

function legacyFailureFromCheck(
  check: DataCheck,
): { code: WorldCreationFailureCode; error: string } {
  switch (check.kind) {
    case 'mismatch':
      return { code: 'legacy_mismatch', error: check.error }
    case 'incompatible':
      return { code: 'legacy_incompatible', error: check.error }
    case 'read_error':
      return { code: 'legacy_read_error', error: check.error }
    case 'corrupted':
      return { code: 'legacy_corrupted', error: '遗产 primary 已损坏' }
    case 'empty':
      return { code: 'legacy_empty', error: '遗产 primary 为空' }
    case 'temp_match':
      return {
        code: 'legacy_temp_only',
        error: '遗产仅存在于临时 key，未达到 primary 稳定状态',
      }
    default:
      return { code: 'verify_failed', error: '遗产独立验证未通过' }
  }
}

function finalVerify(
  record: WorldCreationProgress,
): { ok: true } | FinalVerifyFailure {
  // 索引稳定性问题优先按 meta 依赖处理，避免误判为 save/legacy 失效
  const registryResult = readStableRegistry()
  if (!registryResult.ok) {
    return {
      ok: false,
      scope: 'meta',
      code: registryResult.code,
      error: registryResult.error,
    }
  }
  if (!record.targetWorldId || !record.expectedMeta) {
    return {
      ok: false,
      scope: 'meta',
      code: 'meta_invalid',
      error: '目标元信息尚未记录',
    }
  }
  const meta = registryResult.registry.worlds.find(
    (w) => w.worldId === record.targetWorldId,
  )
  if (!meta) {
    return {
      ok: false,
      scope: 'meta',
      code: 'meta_invalid',
      error: `目标世界 ${record.targetWorldId} 不存在`,
    }
  }
  if (meta.deletedAt !== null) {
    return {
      ok: false,
      scope: 'meta',
      code: 'meta_invalid',
      error: `目标世界 ${record.targetWorldId} 已被软删除`,
    }
  }
  if (meta.name !== record.expectedMeta.name) {
    return {
      ok: false,
      scope: 'meta',
      code: 'meta_invalid',
      error: '目标世界名称与预期不一致',
    }
  }
  if (meta.createdAt !== record.expectedMeta.createdAt) {
    return {
      ok: false,
      scope: 'meta',
      code: 'meta_invalid',
      error: '目标世界创建时间与预期不一致',
    }
  }

  const saveCheck = checkSave(record)
  if (saveCheck.kind !== 'match') {
    const failure = saveFailureFromCheck(saveCheck)
    return { ok: false, scope: 'save', ...failure }
  }

  const legacyCheck = checkLegacy(record)
  if (legacyCheck.kind !== 'match') {
    const failure = legacyFailureFromCheck(legacyCheck)
    return { ok: false, scope: 'legacy', ...failure }
  }

  const currentCheck = checkCurrent(record)
  if (!currentCheck.ok) {
    if (currentCheck.reason === 'registry') {
      // 第二次 registry 读取失败：按 registry/meta 级别处理，完整回滚五个步骤
      return {
        ok: false,
        scope: 'meta',
        code: currentCheck.code,
        error: currentCheck.error,
      }
    }
    return {
      ok: false,
      scope: 'current',
      code: 'current_failed',
      error: currentCheck.error,
    }
  }
  return { ok: true }
}

function stepVerify(
  record: WorldCreationProgress,
  resumed: boolean,
): StepResult {
  // 无论记录是否已标记 verified，都重新执行最终只读验证
  const verified = finalVerify(record)
  if (!verified.ok) {
    // 按实际失效对象回滚；meta 失效回滚全部五个步骤
    if (verified.scope === 'meta') {
      record.steps = {
        meta: 'pending',
        save: 'pending',
        legacy: 'pending',
        current: 'pending',
        verified: 'pending',
      }
    } else {
      rollbackFrom(record, verified.scope)
    }
    record.error = `最终验证失败：${verified.error}`
    // 回滚状态必须先持久化并回读成功，才能返回或继续任何处理
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) return persisted
    return {
      ok: false,
      result: blocked(
        verified.code,
        record.error,
        record.targetWorldId ?? undefined,
      ),
    }
  }

  if (record.steps.verified !== 'done') {
    record.steps.verified = 'done'
    record.error = undefined
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) return persisted
  }

  record.status = 'completed'
  record.completedAt = Date.now()
  record.error = undefined
  const completedWrite = writeProgress(record)
  if (!completedWrite.ok) {
    return {
      ok: false,
      result: blocked(
        'completed_write_failed',
        completedWrite.error,
        record.targetWorldId ?? undefined,
      ),
    }
  }

  const cleanup = removeProgress()
  return {
    ok: false,
    result: {
      status: 'created',
      worldId: record.targetWorldId!,
      resumed,
      cleanup: cleanup.ok ? 'deleted' : 'kept',
      warnings: cleanup.ok ? [] : [cleanup.error],
    },
  }
}

function drive(
  record: WorldCreationProgress,
  resumed: boolean,
): WorldCreationResult {
  const steps: Array<(r: WorldCreationProgress) => StepResult> = [
    stepMeta,
    stepSave,
    stepLegacy,
    stepCurrent,
  ]
  for (const step of steps) {
    const result = step(record)
    if (!result.ok) return result.result
  }
  const verifyResult = stepVerify(record, resumed)
  if (!verifyResult.ok) return verifyResult.result
  // stepVerify 正常路径直接返回 created；理论上不会到达
  return {
    status: 'created',
    worldId: record.targetWorldId!,
    resumed,
    cleanup: 'kept',
    warnings: ['创建流程完成但未返回结果'],
  }
}

/* ============================================================
 * 恢复与入口
 * ============================================================ */

function normalizeForResume(
  record: WorldCreationProgress,
): { ok: true } | { ok: false; result: WorldCreationResult } {
  // 目标尚未确定：交给 stepMeta 处理“空索引/归属不明新世界”的预检
  if (record.targetWorldId === null || record.expectedMeta === null) {
    return { ok: true }
  }

  const metaCheck = checkMeta(record)
  if (!metaCheck.ok) {
    record.steps = {
      meta: 'pending',
      save: 'pending',
      legacy: 'pending',
      current: 'pending',
      verified: 'pending',
    }
    record.error = `元信息验证失败：${metaCheck.error}；已停止，不会重新创建替代世界`
    const persisted = persistOrBlock(record, 'meta_invalid')
    if (!persisted.ok) return persisted as { ok: false; result: WorldCreationResult }
    return {
      ok: false,
      result: blocked('meta_invalid', record.error, record.targetWorldId ?? undefined),
    }
  }

  const saveCheck = checkSave(record)
  if (saveCheck.kind === 'mismatch') {
    rollbackFrom(record, 'save')
    record.error = saveCheck.error
    persistOrBlock(record, 'save_mismatch')
    return {
      ok: false,
      result: blocked('save_mismatch', saveCheck.error, record.targetWorldId ?? undefined),
    }
  }
  if (saveCheck.kind === 'incompatible' || saveCheck.kind === 'read_error') {
    rollbackFrom(record, 'save')
    record.error = saveCheck.error
    persistOrBlock(
      record,
      saveCheck.kind === 'incompatible'
        ? 'save_incompatible'
        : 'save_read_error',
    )
    return {
      ok: false,
      result: blocked(
        saveCheck.kind === 'incompatible'
          ? 'save_incompatible'
          : 'save_read_error',
        saveCheck.error,
        record.targetWorldId ?? undefined,
      ),
    }
  }

  const legacyCheck = checkLegacy(record)
  if (legacyCheck.kind === 'mismatch') {
    rollbackFrom(record, 'legacy')
    record.error = legacyCheck.error
    persistOrBlock(record, 'legacy_mismatch')
    return {
      ok: false,
      result: blocked('legacy_mismatch', legacyCheck.error, record.targetWorldId ?? undefined),
    }
  }
  if (
    legacyCheck.kind === 'incompatible' ||
    legacyCheck.kind === 'read_error'
  ) {
    rollbackFrom(record, 'legacy')
    record.error = legacyCheck.error
    persistOrBlock(
      record,
      legacyCheck.kind === 'incompatible'
        ? 'legacy_incompatible'
        : 'legacy_read_error',
    )
    return {
      ok: false,
      result: blocked(
        legacyCheck.kind === 'incompatible'
          ? 'legacy_incompatible'
          : 'legacy_read_error',
        legacyCheck.error,
        record.targetWorldId ?? undefined,
      ),
    }
  }

  const currentCheck = checkCurrent(record)
  if (!currentCheck.ok) {
    // 索引读取/稳定性问题：回退 current 及下游后停止
    const stable = readStableRegistry()
    if (!stable.ok) {
      rollbackFrom(record, 'current')
      record.error = stable.error
      persistOrBlock(record, stable.code)
      return {
        ok: false,
        result: blocked(stable.code, stable.error, record.targetWorldId ?? undefined),
      }
    }
  }

  const saveDone = saveCheck.kind === 'match'
  const legacyDone = saveDone && legacyCheck.kind === 'match'
  const currentDone = legacyDone && currentCheck.ok
  const verifiedDone = currentDone

  const nextSteps = {
    meta: 'done' as const,
    save: saveDone ? ('done' as const) : ('pending' as const),
    legacy: legacyDone ? ('done' as const) : ('pending' as const),
    current: currentDone ? ('done' as const) : ('pending' as const),
    verified: verifiedDone ? ('done' as const) : ('pending' as const),
  }

  const changed =
    record.steps.meta !== nextSteps.meta ||
    record.steps.save !== nextSteps.save ||
    record.steps.legacy !== nextSteps.legacy ||
    record.steps.current !== nextSteps.current ||
    record.steps.verified !== nextSteps.verified

  if (changed) {
    // 先持久化回退/归一化结果，再执行任何修复
    record.steps = nextSteps
    record.error = '恢复时检测到步骤状态需要回退，已先持久化'
    const persisted = persistOrBlock(record, 'progress_write_failed')
    if (!persisted.ok) {
      return persisted as { ok: false; result: WorldCreationResult }
    }
  }

  return { ok: true }
}

function resumeCreation(record: WorldCreationProgress): WorldCreationResult {
  if (record.status === 'completed') {
    const verified = finalVerify(record)
    if (!verified.ok) {
      return blocked(
        'verify_failed',
        `已完成记录复核失败：${verified.error}`,
        record.targetWorldId ?? undefined,
      )
    }
    const cleanup = removeProgress()
    return {
      status: 'created',
      worldId: record.targetWorldId!,
      resumed: true,
      cleanup: cleanup.ok ? 'deleted' : 'kept',
      warnings: cleanup.ok ? [] : [cleanup.error],
    }
  }

  const normalized = normalizeForResume(record)
  if (!normalized.ok) return normalized.result
  return drive(record, true)
}

function startFresh(options: WorldCreationOptions): WorldCreationResult {
  const probe = probeWorldRegistry()
  if (probe.status === 'empty') {
    // 首次创建，继续
  } else if (probe.status === 'valid') {
    if (probe.source !== 'primary' || probe.needsPromotion) {
      return blocked(
        'registry_not_stable',
        '世界索引来自临时 key 或需要提升，拒绝创建',
      )
    }
    if (
      probe.data.worlds.length > 0 ||
      probe.data.currentWorldId !== null
    ) {
      return blocked(
        'worlds_exist',
        '世界索引已存在世界，仅允许在有效空索引下首次创建',
      )
    }
  } else {
    return blocked(
      'registry_invalid',
      `世界索引不可用（${probe.status}）：${
        'error' in probe ? probe.error : ''
      }`,
    )
  }

  const worldName = (options.worldName ?? DEFAULT_WORLD_NAME).trim()
  if (worldName.length === 0) {
    return blocked('not_eligible', '世界名称不能为空')
  }

  const profile = createDefaultLegacyProfile()
  const snapshot = buildNewRunSnapshot(profile)
  const now = Date.now()

  const record: WorldCreationProgress = {
    schemaVersion: PROGRESS_SCHEMA_VERSION,
    taskId: createTaskId(),
    status: 'in_progress',
    targetWorldId: null,
    expectedMeta: null,
    knownWorldIds:
      probe.status === 'valid'
        ? probe.data.worlds.map((w) => w.worldId)
        : [],
    worldName,
    saveExpectedSerialized: snapshot.serialized,
    saveHash: hashString(canonicalJson(snapshot.save)),
    legacyExpectedProfileJson: JSON.stringify(profile),
    legacyHash: hashString(canonicalJson(profile)),
    steps: {
      meta: 'pending',
      save: 'pending',
      legacy: 'pending',
      current: 'pending',
      verified: 'pending',
    },
    startedAt: now,
    updatedAt: now,
  }

  // 完整预期数据必须先落盘，再写世界数据
  const persisted = writeProgress(record)
  if (!persisted.ok) {
    return blocked('progress_write_failed', persisted.error)
  }

  return drive(record, false)
}

/* ============================================================
 * 单飞与对外入口
 * ============================================================ */

let running = false
let asyncInFlight: Promise<WorldCreationResult> | null = null

/**
 * 执行一次世界创建（同步）。
 *
 * 同一时刻只允许一个创建任务；重复调用返回 already_running。
 */
export function runWorldCreation(
  options: WorldCreationOptions = {},
): WorldCreationResult {
  if (running) {
    return blocked('already_running', '世界创建正在进行中')
  }
  running = true
  try {
    const progress = readProgress()
    if (progress.status === 'read_error') {
      return blocked('progress_read_error', progress.error)
    }
    if (progress.status === 'invalid') {
      return blocked('progress_invalid', progress.error)
    }
    if (progress.status === 'valid') {
      return resumeCreation(progress.record)
    }
    return startFresh(options)
  } finally {
    running = false
  }
}

/** 异步入口：并发调用共享同一 in-flight Promise */
export function runWorldCreationAsync(
  options: WorldCreationOptions = {},
): Promise<WorldCreationResult> {
  if (asyncInFlight) return asyncInFlight
  asyncInFlight = Promise.resolve()
    .then(() => runWorldCreation(options))
    .finally(() => {
      asyncInFlight = null
    })
  return asyncInFlight
}

/** 读取当前创建进度（只读，不触发任何写入） */
export function getWorldCreationProgress():
  | { status: 'absent' }
  | { status: 'valid'; record: WorldCreationProgress }
  | { status: 'invalid'; error: string }
  | { status: 'read_error'; error: string } {
  return readProgress()
}

/** 测试专用：重置模块级单飞状态，不清除存储 */
export function resetWorldCreationRuntimeForTest(): void {
  running = false
  asyncInFlight = null
}
