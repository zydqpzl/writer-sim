/**
 * v3 连续保存提交协议（P3-B1-B4 第二批）
 *
 * 负责「已升级为 v3 权威的世界」的持续保存，不负责 v2 → v3 的一次性升级
 * （升级在 v3Authority.commitV3），也不负责世界发现（见 v3WorldRuntime）。
 *
 * 关键设计
 * - 单一排他锁：自动保存、手动重试、清档、遗产写入全部经由
 *   `withV3PersistenceLock`（与升级 / 回退 / 登记同一把同源 Web Lock）。
 *   锁不可用或被占用时明确拒绝，绝不回退到 localStorage 租约。
 * - 锁内校验三项：
 *   1) worldId：权威记录必须属于本次请求的世界（由 readV3Authority 保证）；
 *   2) runId：权威记录登记的 runId 必须等于调用方读档时的 runId；
 *   3) 提交版本：权威记录的 saveRevision 必须等于调用方读档时的版本。
 *   任一不一致即拒绝本次写入（过时快照绝不覆盖较新提交）。
 * - 可恢复一致性：主档（数据）与权威记录（校验信息）分两次写入。
 *   写主档之前先把「提交前主档原始字节」放到 `-save-v3.prev`；
 *   权威记录最后写入（提交点）。两者之间发生写入失败或页面中断时：
 *     主档 = 新内容（未提交），权威记录 = 旧校验和，prev = 旧内容（与权威一致）
 *   → 读取时 `readV3Save` 发现主档校验和不符，改用 prev，恢复最近一次成功提交。
 * - 幂等读取：主档校验和与权威记录一致时只读主档，prev 不参与。
 * - 清档：先把权威记录改成「无进行中存局」（提交点），再删除主档 / 上一版 /
 *   临时档；清理失败的残留不会被当作权威数据读取。
 * - 遗产：v3 独占副本 `-legacy-v3` 是升级后唯一的遗产权威来源；
 *   写入时先写副本再更新权威记录中的校验和（提交点）。
 */

import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import { worldSaveKeysV3 } from './saveKeys'
import type { WorldSaveKeysV3 } from './saveKeys'
import { validateGameSaveV3 } from './platformValidatorV3'
import {
  readV3Authority,
  rawChecksum,
  withV3PersistenceLock,
  readRaw,
  removeKey,
  writeRaw,
  writeRawTwoStep,
} from './v3Authority'
import type { V3AuthorityRecord } from './v3Authority'
import { deserializeWorldLegacy } from './worldLegacyStorage'
import type { LegacyProfile } from '../data/legacy'

/** 世界遗产信封版本（与 worldLegacyStorage 保持一致） */
const LEGACY_ENVELOPE_SCHEMA_VERSION = 1 as const

/* ============================================================
 * 读取
 * ============================================================ */

export type V3SaveReadReason =
  | 'authority_read_error'
  | 'authority_corrupted'
  | 'authority_incompatible'
  | 'save_read_error'
  | 'save_missing'
  | 'save_corrupted'
  | 'save_incompatible'
  | 'checksum_mismatch'
  | 'run_mismatch'

export type V3SaveReadResult =
  | {
      status: 'ok'
      worldId: string
      save: GameSaveV3
      raw: string
      revision: number
      runId: string
      legacyChecksum: string | null
      /** primary = 主档即最近提交；prev = 已从上一版恢复最近一次成功提交 */
      recoveredFrom: 'primary' | 'prev'
      warnings: string[]
    }
  | { status: 'no_authority' }
  /** 已升级为 v3 权威，但当前没有进行中的存局（结算 / 清档后） */
  | { status: 'empty'; revision: number }
  | { status: 'blocked'; reason: V3SaveReadReason; error: string; revision?: number }

function parseV3SaveRaw(
  raw: string,
): { ok: true; save: GameSaveV3 } | { ok: false; reason: 'save_corrupted' | 'save_incompatible'; error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      ok: false,
      reason: 'save_corrupted',
      error: `v3 存档 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (
    typeof parsed === 'object' &&
    parsed !== null &&
    'schemaVersion' in parsed &&
    typeof (parsed as { schemaVersion: unknown }).schemaVersion === 'number' &&
    (parsed as { schemaVersion: number }).schemaVersion !== CANDIDATE_V3_SCHEMA_VERSION
  ) {
    return {
      ok: false,
      reason: 'save_incompatible',
      error: `v3 存档版本 ${String((parsed as { schemaVersion: number }).schemaVersion)} 不被当前版本支持`,
    }
  }
  const validation = validateGameSaveV3(parsed)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return {
      ok: false,
      reason: 'save_corrupted',
      error: `v3 存档校验失败 (${validation.errors.length} 个错误): ${msg}`,
    }
  }
  return { ok: true, save: parsed as GameSaveV3 }
}

/**
 * 读取一个 v3 权威世界的当前存局。
 *
 * - 无权威记录 → no_authority（调用方可以继续走 v2）；
 * - 权威记录异常 → blocked，**不**回落到 v2；
 * - 主档与权威记录校验和不一致时，只在上一版字节与权威记录一致时恢复上一版，
 *   否则 blocked（不猜测、不覆盖）。
 */
export function readV3Save(worldId: string): V3SaveReadResult {
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') return { status: 'no_authority' }
  if (authority.status === 'read_error') {
    return { status: 'blocked', reason: 'authority_read_error', error: authority.error }
  }
  if (authority.status === 'incompatible') {
    return { status: 'blocked', reason: 'authority_incompatible', error: authority.error }
  }
  if (authority.status === 'corrupted') {
    return { status: 'blocked', reason: 'authority_corrupted', error: authority.error }
  }

  const record = authority.record
  if (record.saveChecksum === null) {
    return { status: 'empty', revision: record.saveRevision }
  }

  const keys = worldSaveKeysV3(worldId)
  const primary = readRaw(keys.primary)
  if (!primary.ok) {
    return { status: 'blocked', reason: 'save_read_error', error: primary.error, revision: record.saveRevision }
  }

  const warnings: string[] = []
  let raw: string | null = null
  let recoveredFrom: 'primary' | 'prev' = 'primary'

  if (primary.value !== null && rawChecksum(primary.value) === record.saveChecksum) {
    raw = primary.value
  } else {
    const prev = readRaw(keys.prev)
    if (!prev.ok) {
      return { status: 'blocked', reason: 'save_read_error', error: prev.error, revision: record.saveRevision }
    }
    if (
      prev.value !== null &&
      rawChecksum(prev.value) === record.saveChecksum
    ) {
      raw = prev.value
      recoveredFrom = 'prev'
      warnings.push(
        primary.value === null
          ? 'v3 主档缺失，已从上一版恢复最近一次成功提交'
          : 'v3 主档与校验信息不一致，已恢复最近一次成功提交（上一版）',
      )
    }
  }

  if (raw === null) {
    return {
      status: 'blocked',
      reason: primary.value === null ? 'save_missing' : 'checksum_mismatch',
      error:
        primary.value === null
          ? '权威记录存在但 v3 主档缺失，且没有可恢复的上一版；禁止回落到 v2'
          : 'v3 主档字节与权威记录不一致，且上一版也无法恢复；禁止回落到 v2',
      revision: record.saveRevision,
    }
  }

  const parsed = parseV3SaveRaw(raw)
  if (!parsed.ok) {
    return { status: 'blocked', reason: parsed.reason, error: parsed.error, revision: record.saveRevision }
  }
  if (record.saveRunId !== null && parsed.save.runId !== record.saveRunId) {
    return {
      status: 'blocked',
      reason: 'run_mismatch',
      error: `存档 runId 与权威记录不一致（记录 ${record.saveRunId}，存档 ${parsed.save.runId}）`,
      revision: record.saveRevision,
    }
  }

  return {
    status: 'ok',
    worldId,
    save: parsed.save,
    raw,
    revision: record.saveRevision,
    runId: parsed.save.runId,
    legacyChecksum: record.legacyV3Checksum,
    recoveredFrom,
    warnings,
  }
}

export type V3LegacyReadResult =
  | { status: 'ok'; profile: LegacyProfile; checksum: string }
  | { status: 'empty' }
  | { status: 'no_authority' }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 读取 v3 权威世界的遗产（只认 `-legacy-v3` 独占副本）。
 *
 * 权威记录未登记遗产时，副本必须不存在；存在未登记副本一律 blocked，
 * 不把旧版遗产或未登记内容当作权威。
 */
export function readV3Legacy(worldId: string): V3LegacyReadResult {
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') return { status: 'no_authority' }
  if (authority.status !== 'valid') {
    return {
      status: 'blocked',
      reason: `authority_${authority.status}`,
      error: 'error' in authority ? authority.error : '权威记录不可用',
    }
  }
  const keys = worldSaveKeysV3(worldId)
  const raw = readRaw(keys.legacy)
  if (!raw.ok) return { status: 'blocked', reason: 'legacy_read_error', error: raw.error }

  const registered = authority.record.legacyV3Checksum
  if (registered === null) {
    if (raw.value !== null) {
      return {
        status: 'blocked',
        reason: 'legacy_unregistered',
        error: '权威记录未登记遗产，但存在 v3 遗产副本；拒绝把未登记内容当作权威',
      }
    }
    return { status: 'empty' }
  }
  if (raw.value === null) {
    return {
      status: 'blocked',
      reason: 'legacy_missing',
      error: '权威记录已登记遗产，但 v3 遗产副本缺失；禁止回落到旧版遗产',
    }
  }
  const checksum = rawChecksum(raw.value)
  if (checksum !== registered) {
    return {
      status: 'blocked',
      reason: 'legacy_checksum_mismatch',
      error: 'v3 遗产副本字节与权威记录不一致；禁止回落到旧版遗产',
    }
  }
  const legacy = deserializeWorldLegacy(raw.value)
  if (legacy.status !== 'valid') {
    return { status: 'blocked', reason: 'legacy_corrupted', error: `v3 遗产副本不可用: ${legacy.status}` }
  }
  return { status: 'ok', profile: legacy.profile, checksum }
}

/* ============================================================
 * 提交
 * ============================================================ */

export type V3SaveCommitStep =
  | 'authority_check'
  | 'snapshot_read'
  | 'validation'
  | 'prev_write'
  | 'temp_write'
  | 'primary_write'
  | 'authority_write'
  | 'cleanup'

export type V3SaveCommitFailureReason =
  | 'lock_held'
  | 'locks_unavailable'
  | 'not_authority'
  | 'authority_read_error'
  | 'authority_corrupted'
  | 'authority_incompatible'
  | 'invalid_save'
  | 'snapshot_unreadable'
  | 'prev_write_failed'
  | 'temp_write_failed'
  | 'primary_write_failed'
  | 'authority_write_failed'

export type V3SaveCommitResult =
  | { status: 'success'; revision: number; checksum: string; warnings: string[] }
  | {
      status: 'stale'
      reason: 'stale_revision' | 'stale_run'
      error: string
      revision: number
      storageRevision: number
    }
  | {
      status: 'blocked'
      step: V3SaveCommitStep
      reason: V3SaveCommitFailureReason
      error: string
      revision: number
      /** true 表示存储仍可恢复到最近一次成功提交 */
      recoverable: boolean
    }

export interface V3SaveCommitOptions {
  /** 调用方读档 / 上次成功提交时拿到的提交版本 */
  baseRevision: number
  /** 调用方读档时的 runId（权威记录登记值） */
  baseRunId: string | null
  /** 本次提交的 runId；提供时必须与快照 runId 一致 */
  runId?: string
  now?: number
  /** 仅测试使用：在指定步骤注入写入失败（不产生半提交之外的任何副作用） */
  failAt?: 'prev_write' | 'temp_write' | 'primary_write' | 'authority_write'
}

/**
 * 解析「当前已提交的主档原始字节」。
 *
 * 主档与权威记录一致 → 主档；
 * 主档不一致但上一版与权威记录一致 → 上一版（最近一次成功提交）；
 * 其他情况 → 不可读。
 */
function resolveCommittedRaw(
  keys: WorldSaveKeysV3,
  record: V3AuthorityRecord,
): { ok: true; raw: string | null } | { ok: false; error: string } {
  if (record.saveChecksum === null) return { ok: true, raw: null }
  const primary = readRaw(keys.primary)
  if (!primary.ok) return { ok: false, error: primary.error }
  if (primary.value !== null && rawChecksum(primary.value) === record.saveChecksum) {
    return { ok: true, raw: primary.value }
  }
  const prev = readRaw(keys.prev)
  if (!prev.ok) return { ok: false, error: prev.error }
  if (
    prev.value !== null &&
    record.prevSaveChecksum !== null &&
    rawChecksum(prev.value) === record.saveChecksum
  ) {
    return { ok: true, raw: prev.value }
  }
  return {
    ok: false,
    error: '主档与权威记录不一致，且上一版无法恢复；拒绝在不可信基线上继续提交',
  }
}

/**
 * 提交一版 v3 存档。
 *
 * 自动保存与手动重试必须调用同一入口；锁内依次校验 worldId / runId / 提交版本。
 */
export async function commitV3Save(
  worldId: string,
  save: GameSaveV3,
  options: V3SaveCommitOptions,
): Promise<V3SaveCommitResult> {
  const locked = await withV3PersistenceLock(() =>
    commitV3SaveLocked(worldId, save, options),
  )
  if (!locked.ok) {
    return {
      status: 'blocked',
      step: 'authority_check',
      reason: locked.reason,
      error: locked.error,
      revision: options.baseRevision,
      recoverable: true,
    }
  }
  return locked.value
}

function commitV3SaveLocked(
  worldId: string,
  save: GameSaveV3,
  options: V3SaveCommitOptions,
): V3SaveCommitResult {
  const now = options.now ?? Date.now()
  const keys = worldSaveKeysV3(worldId)
  const warnings: string[] = []

  const fail = (
    step: V3SaveCommitStep,
    reason: V3SaveCommitFailureReason,
    error: string,
    revision: number,
    recoverable = true,
  ): V3SaveCommitResult => ({
    status: 'blocked',
    step,
    reason,
    error,
    revision,
    recoverable,
  })

  // 1. 权威记录：v3 必须是该世界的权威版本，且 worldId 一致
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return fail(
      'authority_check',
      'not_authority',
      '该世界尚未升级为 v3 权威，拒绝写入 v3 存档',
      options.baseRevision,
    )
  }
  if (authority.status !== 'valid') {
    return fail(
      'authority_check',
      authority.status === 'read_error'
        ? 'authority_read_error'
        : authority.status === 'incompatible'
          ? 'authority_incompatible'
          : 'authority_corrupted',
      authority.error,
      options.baseRevision,
    )
  }
  const record = authority.record

  // 2. 锁内校验：提交版本与 runId
  if (record.saveRevision !== options.baseRevision) {
    return {
      status: 'stale',
      reason: 'stale_revision',
      error: `提交版本已变化（读档 ${options.baseRevision}，当前 ${record.saveRevision}）；本次过时快照已拒绝`,
      revision: options.baseRevision,
      storageRevision: record.saveRevision,
    }
  }
  if (record.saveRunId !== options.baseRunId) {
    return {
      status: 'stale',
      reason: 'stale_run',
      error: `当前存局已更换（读档 ${String(options.baseRunId)}，当前 ${String(record.saveRunId)}）；本次过时快照已拒绝`,
      revision: options.baseRevision,
      storageRevision: record.saveRevision,
    }
  }
  if (options.runId !== undefined && save.runId !== options.runId) {
    return fail(
      'validation',
      'invalid_save',
      '快照 runId 与本次请求身份不一致，已拒绝写入',
      record.saveRevision,
    )
  }

  // 3. 校验 v3 存档（失败不写任何 key）
  if (save.schemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    return fail('validation', 'invalid_save', '提交的存档不是 v3 结构', record.saveRevision)
  }
  const validation = validateGameSaveV3(save)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return fail(
      'validation',
      'invalid_save',
      `v3 存档校验失败 (${validation.errors.length} 个错误): ${msg}`,
      record.saveRevision,
    )
  }

  // 4. 当前已提交基线（主档或上一版）
  const current = resolveCommittedRaw(keys, record)
  if (!current.ok) {
    return fail('snapshot_read', 'snapshot_unreadable', current.error, record.saveRevision)
  }

  const serialized = JSON.stringify(save)
  const newChecksum = rawChecksum(serialized)

  // 5. 上一版备份：先保住可恢复基线，再改主档
  if (current.raw !== null) {
    if (options.failAt === 'prev_write') {
      return fail('prev_write', 'prev_write_failed', '注入失败：上一版备份写入失败', record.saveRevision)
    }
    const prevErr = writeRaw(keys.prev, current.raw)
    if (prevErr) {
      return fail('prev_write', 'prev_write_failed', `上一版备份写入失败：${prevErr}`, record.saveRevision)
    }
    const prevRead = readRaw(keys.prev)
    if (!prevRead.ok || prevRead.value !== current.raw) {
      return fail(
        'prev_write',
        'prev_write_failed',
        prevRead.ok ? '上一版备份回读不一致' : prevRead.error,
        record.saveRevision,
      )
    }
  } else {
    // 无进行中存局：清掉可能残留的上一版，避免误当作可恢复基线
    removeKey(keys.prev)
  }

  // 6. 临时档
  if (options.failAt === 'temp_write') {
    return fail('temp_write', 'temp_write_failed', '注入失败：临时档写入失败', record.saveRevision)
  }
  const tempErr = writeRaw(keys.temp, serialized)
  if (tempErr) {
    return fail('temp_write', 'temp_write_failed', `临时档写入失败：${tempErr}`, record.saveRevision)
  }
  const tempRead = readRaw(keys.temp)
  if (!tempRead.ok || tempRead.value !== serialized) {
    removeKey(keys.temp)
    return fail(
      'temp_write',
      'temp_write_failed',
      tempRead.ok ? '临时档回读不一致' : tempRead.error,
      record.saveRevision,
    )
  }

  // 7. 主档（数据）
  if (options.failAt === 'primary_write') {
    removeKey(keys.temp)
    return fail('primary_write', 'primary_write_failed', '注入失败：主档写入失败', record.saveRevision)
  }
  const primaryErr = writeRaw(keys.primary, serialized)
  if (primaryErr) {
    removeKey(keys.temp)
    return fail('primary_write', 'primary_write_failed', `主档写入失败：${primaryErr}`, record.saveRevision)
  }
  const primaryRead = readRaw(keys.primary)
  if (!primaryRead.ok || primaryRead.value !== serialized) {
    removeKey(keys.temp)
    return fail(
      'primary_write',
      'primary_write_failed',
      primaryRead.ok ? '主档回读不一致' : primaryRead.error,
      record.saveRevision,
    )
  }

  // 8. 权威记录（校验信息 / 提交点）
  const nextRecord: V3AuthorityRecord = {
    ...record,
    saveBytes: serialized.length,
    saveChecksum: newChecksum,
    saveRevision: record.saveRevision + 1,
    saveRunId: save.runId,
    prevSaveChecksum: current.raw === null ? null : rawChecksum(current.raw),
    prevSaveBytes: current.raw === null ? null : current.raw.length,
    committedAt: now,
  }
  if (options.failAt === 'authority_write') {
    // 主档已是新内容、权威记录仍是旧校验和：读取时会从上一版恢复最近一次成功提交
    return fail(
      'authority_write',
      'authority_write_failed',
      '注入失败：校验信息写入失败（主档与校验信息不一致，重启后会恢复到最近一次成功提交）',
      record.saveRevision,
    )
  }
  const authorityWrite = writeRawTwoStep(
    keys.authority,
    keys.authorityTemp,
    JSON.stringify(nextRecord),
  )
  if (!authorityWrite.ok) {
    return fail(
      'authority_write',
      'authority_write_failed',
      `校验信息写入失败（${authorityWrite.stage}）：${authorityWrite.error}；重启后会恢复到最近一次成功提交`,
      record.saveRevision,
    )
  }
  const readBack = readV3Authority(worldId)
  if (readBack.status !== 'valid' || readBack.record.saveRevision !== nextRecord.saveRevision) {
    return fail(
      'authority_write',
      'authority_write_failed',
      '校验信息回读不一致；重启后会恢复到最近一次成功提交',
      record.saveRevision,
    )
  }

  // 9. 清理临时档（失败只产生警告，不回滚已提交版本）
  const cleanupErr = removeKey(keys.temp)
  if (cleanupErr) warnings.push(`v3 临时档清理失败，可在下次保存时清理：${cleanupErr}`)

  return {
    status: 'success',
    revision: nextRecord.saveRevision,
    checksum: newChecksum,
    warnings,
  }
}

/* ============================================================
 * 清档与遗产
 * ============================================================ */

export type V3ClearSaveResult =
  | { status: 'success'; revision: number; warnings: string[] }
  | { status: 'stale'; reason: 'stale_revision'; error: string; storageRevision: number }
  | { status: 'blocked'; reason: string; error: string; revision: number }

/**
 * 清除 v3 当前存局（结算 / 清档 / 准备重新开局）。
 *
 * 提交点是把权威记录改成「无进行中存局」，之后才删除主档与上一版；
 * 清理失败只产生警告，残留不会被当作权威数据读取。
 */
export async function clearV3Save(
  worldId: string,
  baseRevision: number,
  now: number = Date.now(),
): Promise<V3ClearSaveResult> {
  const locked = await withV3PersistenceLock(() =>
    clearV3SaveLocked(worldId, baseRevision, now),
  )
  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error, revision: baseRevision }
  }
  return locked.value
}

function clearV3SaveLocked(
  worldId: string,
  baseRevision: number,
  now: number,
): V3ClearSaveResult {
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return { status: 'blocked', reason: 'not_authority', error: '该世界不是 v3 权威世界，无法清档', revision: baseRevision }
  }
  if (authority.status !== 'valid') {
    return { status: 'blocked', reason: `authority_${authority.status}`, error: authority.error, revision: baseRevision }
  }
  const record = authority.record
  if (record.saveRevision !== baseRevision) {
    return {
      status: 'stale',
      reason: 'stale_revision',
      error: `提交版本已变化（读档 ${baseRevision}，当前 ${record.saveRevision}）；拒绝清档`,
      storageRevision: record.saveRevision,
    }
  }

  const keys = worldSaveKeysV3(worldId)
  const nextRecord: V3AuthorityRecord = {
    ...record,
    saveBytes: 0,
    saveChecksum: null,
    saveRevision: record.saveRevision + 1,
    saveRunId: null,
    prevSaveChecksum: null,
    prevSaveBytes: null,
    committedAt: now,
  }
  const write = writeRawTwoStep(keys.authority, keys.authorityTemp, JSON.stringify(nextRecord))
  if (!write.ok) {
    return {
      status: 'blocked',
      reason: 'authority_write_failed',
      error: `清档校验信息写入失败（${write.stage}）：${write.error}`,
      revision: record.saveRevision,
    }
  }
  const warnings: string[] = []
  for (const key of [keys.primary, keys.prev, keys.temp]) {
    const err = removeKey(key)
    if (err) warnings.push(`清理残留失败（不会作为权威读取）：${err}`)
  }
  return { status: 'success', revision: nextRecord.saveRevision, warnings }
}

export type V3LegacyWriteResult =
  | { status: 'success'; checksum: string; warnings: string[] }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 写入 v3 权威世界的遗产。
 *
 * 先写 `-legacy-v3` 独占副本（两步写入 + 回读 + 校验），
 * 再更新权威记录中的遗产校验和（提交点）。锁不可用或被占用时明确拒绝。
 */
export async function writeV3Legacy(
  worldId: string,
  profile: LegacyProfile,
): Promise<V3LegacyWriteResult> {
  const locked = await withV3PersistenceLock(() => writeV3LegacyLocked(worldId, profile))
  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error }
  }
  return locked.value
}

function writeV3LegacyLocked(
  worldId: string,
  profile: LegacyProfile,
): V3LegacyWriteResult {
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return { status: 'blocked', reason: 'not_authority', error: '该世界不是 v3 权威世界，拒绝写入 v3 遗产' }
  }
  if (authority.status !== 'valid') {
    return { status: 'blocked', reason: `authority_${authority.status}`, error: authority.error }
  }
  const keys = worldSaveKeysV3(worldId)
  const raw = JSON.stringify({ schemaVersion: LEGACY_ENVELOPE_SCHEMA_VERSION, profile })
  const write = writeRawTwoStep(keys.legacy, keys.legacyTemp, raw)
  if (!write.ok) {
    return { status: 'blocked', reason: `legacy_${write.stage}`, error: write.error }
  }
  const readBack = readRaw(keys.legacy)
  if (!readBack.ok || readBack.value !== raw) {
    return { status: 'blocked', reason: 'legacy_readback_failed', error: 'v3 遗产副本回读不一致' }
  }
  const checksum = rawChecksum(raw)
  const nextRecord: V3AuthorityRecord = {
    ...authority.record,
    legacySource: 'primary',
    legacyV3Checksum: checksum,
    committedAt: Date.now(),
  }
  const authorityWrite = writeRawTwoStep(
    keys.authority,
    keys.authorityTemp,
    JSON.stringify(nextRecord),
  )
  if (!authorityWrite.ok) {
    return {
      status: 'blocked',
      reason: 'authority_write_failed',
      error: `遗产校验信息写入失败（${authorityWrite.stage}）：${authorityWrite.error}；重试同一写入可修复`,
    }
  }
  const readBackAuthority = readV3Authority(worldId)
  if (readBackAuthority.status !== 'valid' || readBackAuthority.record.legacyV3Checksum !== checksum) {
    return {
      status: 'blocked',
      reason: 'authority_write_failed',
      error: '遗产校验信息回读不一致；重试同一写入可修复',
    }
  }
  return { status: 'success', checksum, warnings: [] }
}