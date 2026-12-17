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
 * - 统一基线判定：读档、保存、清档、重开、结算、遗产提交全部经由
 *   `resolveCommittedBaseline` / `resolveCommittedLegacy` 这一组判定：
 *   只看「字节校验和是否等于权威记录登记值」，不依赖 prevSaveChecksum 等辅助字段，
 *   因此升级后（revision 0、辅助字段为空）与新建世界首份提交后的失败恢复使用同一规则。
 * - 遗产可恢复：写 `-legacy-v3` 之前把「提交前已提交遗产原始字节」复制到
 *   `-legacy-v3.prev`；遗产副本与权威记录之间失败或中断时，重启读取会回到上一份已提交遗产。
 * - 生命周期单提交点：重开 / 结算在同一把排他锁内先核对 worldId、runId、提交版本，
 *   再把新遗产写成**候选副本**（不含权威登记），最后由**一次**权威记录写入同时登记
 *   新遗产校验和、无进行中存局、revision+1 与待接收携带卡。
 *   提交前失败时刷新仍读到旧存局与旧遗产；提交成功后才清理旧存局残留。
 *   过时调用在任何写入之前返回 stale；提交是幂等的（相同档案 → 相同字节），
 *   重试不会重复发放遗产或重复消耗携带卡。
 * - 携带卡可恢复：重开消耗的携带卡登记在权威记录的 `pendingCarryCardIds`。
 *   旧局已清理、首份新局存档尚未提交时关闭页面，下一次启动会把这些卡重新并入
 *   遗产的可携带卡列表，新局仍能接收卡的效果；首份新局存档提交成功时清空登记。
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

/* ============================================================
 * 统一「已提交基线」判定（读档 / 保存 / 清档 / 生命周期 / 遗产共用）
 * ============================================================ */

/** 最近一次成功提交的存局基线 */
export interface V3CommittedBaseline {
  /** 最近一次成功提交的主档原始字节；null 表示权威记录声明「无进行中存局」 */
  raw: string | null
  /** primary = 主档即最近提交；prev = 已从上一版恢复；none = 无进行中存局 */
  source: 'primary' | 'prev' | 'none'
  warnings: string[]
}

export type V3BaselineResult =
  | { ok: true; baseline: V3CommittedBaseline }
  | {
      ok: false
      reason: 'save_read_error' | 'save_missing' | 'checksum_mismatch'
      error: string
    }

/**
 * 已提交存局基线判定（唯一入口）。
 *
 * 规则（读取与写入完全一致）：
 * 1. 权威记录声明无进行中存局（saveChecksum 为 null）→ 基线为 null；
 * 2. 主档字节校验和 === 权威记录的 saveChecksum → 基线 = 主档；
 * 3. 否则，上一版字节校验和 === 权威记录的 saveChecksum → 基线 = 上一版；
 * 4. 其余情况 → 不可读：读档阻断、保存 / 清档 / 生命周期操作拒绝在不可信基线上继续。
 *
 * 判定只看「字节是否等于权威记录登记的校验和」，不依赖 prevSaveChecksum 等辅助字段，
 * 因此升级后（revision 0、辅助字段为空）与新建世界首份提交后的失败恢复用的是同一规则。
 */
export function resolveCommittedBaseline(
  keys: WorldSaveKeysV3,
  record: V3AuthorityRecord,
): V3BaselineResult {
  if (record.saveChecksum === null) {
    return { ok: true, baseline: { raw: null, source: 'none', warnings: [] } }
  }
  const primary = readRaw(keys.primary)
  if (!primary.ok) return { ok: false, reason: 'save_read_error', error: primary.error }
  if (primary.value !== null && rawChecksum(primary.value) === record.saveChecksum) {
    return { ok: true, baseline: { raw: primary.value, source: 'primary', warnings: [] } }
  }
  const prev = readRaw(keys.prev)
  if (!prev.ok) return { ok: false, reason: 'save_read_error', error: prev.error }
  if (prev.value !== null && rawChecksum(prev.value) === record.saveChecksum) {
    return {
      ok: true,
      baseline: {
        raw: prev.value,
        source: 'prev',
        warnings: [
          primary.value === null
            ? 'v3 主档缺失，已从上一版恢复最近一次成功提交'
            : 'v3 主档与校验信息不一致，已恢复最近一次成功提交（上一版）',
        ],
      },
    }
  }
  return {
    ok: false,
    reason: primary.value === null ? 'save_missing' : 'checksum_mismatch',
    error:
      primary.value === null
        ? '权威记录存在但 v3 主档缺失，且没有可恢复的上一版；禁止回落到 v2'
        : 'v3 主档字节与权威记录不一致，且上一版也无法恢复；禁止回落到 v2',
  }
}

export type V3LegacyBaselineResult =
  | {
      ok: true
      raw: string | null
      source: 'primary' | 'prev' | 'none'
      checksum: string | null
      warnings: string[]
    }
  | {
      ok: false
      reason:
        | 'legacy_read_error'
        | 'legacy_missing'
        | 'legacy_checksum_mismatch'
        | 'legacy_unregistered'
      error: string
    }

/**
 * 已提交遗产基线判定（读取与写入共用）。
 *
 * 与存局基线同样的三条规则：登记值为空 → 无已提交遗产；主副本一致 → 主副本；
 * 主副本不一致但上一版与登记值一致 → 上一版；其余 → 不可读。
 */
export function resolveCommittedLegacy(
  keys: WorldSaveKeysV3,
  record: V3AuthorityRecord,
): V3LegacyBaselineResult {
  const legacy = readRaw(keys.legacy)
  if (!legacy.ok) return { ok: false, reason: 'legacy_read_error', error: legacy.error }
  const prev = readRaw(keys.legacyPrev)
  if (!prev.ok) return { ok: false, reason: 'legacy_read_error', error: prev.error }

  const registered = record.legacyV3Checksum
  if (registered === null) {
    if (legacy.value !== null || prev.value !== null) {
      return {
        ok: false,
        reason: 'legacy_unregistered',
        error: '权威记录未登记遗产，但存在 v3 遗产副本或上一版；拒绝把未登记内容当作权威基线',
      }
    }
    return { ok: true, raw: null, source: 'none', checksum: null, warnings: [] }
  }

  if (legacy.value !== null && rawChecksum(legacy.value) === registered) {
    return {
      ok: true,
      raw: legacy.value,
      source: 'primary',
      checksum: registered,
      warnings: [],
    }
  }
  if (prev.value !== null && rawChecksum(prev.value) === registered) {
    return {
      ok: true,
      raw: prev.value,
      source: 'prev',
      checksum: registered,
      warnings: [
        legacy.value === null
          ? 'v3 遗产副本缺失，已从上一份已提交遗产恢复'
          : 'v3 遗产副本与校验信息不一致，已恢复上一份已提交遗产',
      ],
    }
  }
  return {
    ok: false,
    reason: legacy.value === null ? 'legacy_missing' : 'legacy_checksum_mismatch',
    error:
      legacy.value === null
        ? '权威记录已登记遗产，但 v3 遗产副本缺失且没有可恢复的上一版；禁止回落到旧版遗产'
        : 'v3 遗产副本字节与权威记录不一致，且上一版无法恢复；禁止回落到旧版遗产',
  }
}

/** 锁内基线核对结果：worldId 由权威记录校验保证，这里核对提交版本与 runId */
type V3BaseCheckResult =
  | { ok: true }
  | {
      ok: false
      reason: 'stale_revision' | 'stale_run'
      error: string
      storageRevision: number
    }

function checkCommittedBase(
  record: V3AuthorityRecord,
  baseRevision: number,
  baseRunId: string | null,
): V3BaseCheckResult {
  if (record.saveRevision !== baseRevision) {
    return {
      ok: false,
      reason: 'stale_revision',
      error: `提交版本已变化（读档 ${baseRevision}，当前 ${record.saveRevision}）；本次过时快照已拒绝`,
      storageRevision: record.saveRevision,
    }
  }
  if (record.saveRunId !== baseRunId) {
    return {
      ok: false,
      reason: 'stale_run',
      error: `当前存局已更换（读档 ${String(baseRunId)}，当前 ${String(record.saveRunId)}）；本次过时快照已拒绝`,
      storageRevision: record.saveRevision,
    }
  }
  return { ok: true }
}

/**
 * 读取一个 v3 权威世界的当前存局。
 *
 * - 无权威记录 → no_authority（调用方可以继续走 v2）；
 * - 权威记录异常 → blocked，**不**回落到 v2；
 * - 主档与权威记录校验和不一致时，只在上一版字节与权威记录一致时恢复上一版，
 *   否则 blocked（不猜测、不覆盖）。
 * - 基线判定与保存共用 `resolveCommittedBaseline`（见该函数说明）。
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
  const keys = worldSaveKeysV3(worldId)
  const baseline = resolveCommittedBaseline(keys, record)
  if (!baseline.ok) {
    return {
      status: 'blocked',
      reason: baseline.reason,
      error: baseline.error,
      revision: record.saveRevision,
    }
  }

  const raw = baseline.baseline.raw
  if (raw === null) {
    return { status: 'empty', revision: record.saveRevision }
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
    recoveredFrom: baseline.baseline.source === 'prev' ? 'prev' : 'primary',
    warnings: [...baseline.baseline.warnings],
  }
}

export type V3LegacyReadResult =
  | {
      status: 'ok'
      profile: LegacyProfile
      checksum: string
      /** primary = 主副本即最近提交；prev = 已从上一份已提交遗产恢复 */
      recoveredFrom: 'primary' | 'prev'
      warnings: string[]
    }
  | { status: 'empty' }
  | { status: 'no_authority' }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 读取 v3 权威世界的遗产（只认 `-legacy-v3` 独占副本）。
 *
 * 基线判定与遗产提交共用 `resolveCommittedLegacy`：
 * - 权威记录未登记遗产时，副本与上一版都必须不存在，否则一律 blocked；
 * - 副本校验和与登记值一致 → 直接使用；
 * - 副本不一致时，只有上一版校验和与登记值一致才恢复上一份已提交遗产，
 *   否则 blocked（不猜测、不回落到旧版遗产）。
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
  const current = resolveCommittedLegacy(keys, authority.record)
  if (!current.ok) {
    return { status: 'blocked', reason: current.reason, error: current.error }
  }
  if (current.raw === null) return { status: 'empty' }

  const legacy = deserializeWorldLegacy(current.raw)
  if (legacy.status !== 'valid') {
    return { status: 'blocked', reason: 'legacy_corrupted', error: `v3 遗产副本不可用: ${legacy.status}` }
  }
  return {
    status: 'ok',
    profile: legacy.profile,
    // 有已提交副本时 checksum 必有值（与权威记录登记值一致）
    checksum: current.checksum ?? rawChecksum(current.raw),
    recoveredFrom: current.source === 'prev' ? 'prev' : 'primary',
    warnings: [...current.warnings],
  }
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
 * 提交一版 v3 存档。
 *
 * 自动保存与手动重试必须调用同一入口；锁内依次校验 worldId / runId / 提交版本，
 * 基线判定与读取共用 `resolveCommittedBaseline`。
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

  // 2. 锁内校验：提交版本与 runId（与清档 / 生命周期操作共用同一判定）
  const base = checkCommittedBase(record, options.baseRevision, options.baseRunId)
  if (!base.ok) {
    return {
      status: 'stale',
      reason: base.reason,
      error: base.error,
      revision: options.baseRevision,
      storageRevision: base.storageRevision,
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

  // 4. 当前已提交基线（主档或上一版，与读档同一判定）
  const current = resolveCommittedBaseline(keys, record)
  if (!current.ok) {
    return fail('snapshot_read', 'snapshot_unreadable', current.error, record.saveRevision)
  }
  const currentRaw = current.baseline.raw

  const serialized = JSON.stringify(save)
  const newChecksum = rawChecksum(serialized)

  // 5. 上一版备份：先保住可恢复基线，再改主档
  if (currentRaw !== null) {
    if (options.failAt === 'prev_write') {
      return fail('prev_write', 'prev_write_failed', '注入失败：上一版备份写入失败', record.saveRevision)
    }
    const prevErr = writeRaw(keys.prev, currentRaw)
    if (prevErr) {
      return fail('prev_write', 'prev_write_failed', `上一版备份写入失败：${prevErr}`, record.saveRevision)
    }
    const prevRead = readRaw(keys.prev)
    if (!prevRead.ok || prevRead.value !== currentRaw) {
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
    prevSaveChecksum: currentRaw === null ? null : rawChecksum(currentRaw),
    prevSaveBytes: currentRaw === null ? null : currentRaw.length,
    // 新局首份存档落地即代表重开时消耗的携带卡已由本局接收
    pendingCarryCardIds: null,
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
  | { status: 'stale'; reason: 'stale_revision' | 'stale_run'; error: string; storageRevision: number }
  | { status: 'blocked'; reason: string; error: string; revision: number }

/**
 * 清除 v3 当前存局（清档 / 结算后的收尾）。
 *
 * 规则（与保存共用同一套判定）：
 * 1. 锁内先核对提交版本与 runId，并确认已提交基线可读；
 *    过时调用或基线不可读时在第一次写入之前拒绝；
 * 2. 提交点是把权威记录改成「无进行中存局」；
 * 3. 之后才删除主档 / 上一版 / 临时档，清理失败只产生警告，
 *    残留不会被当作权威数据读取。
 */
export async function clearV3Save(
  worldId: string,
  baseRevision: number,
  now: number = Date.now(),
  baseRunId?: string | null,
): Promise<V3ClearSaveResult> {
  const locked = await withV3PersistenceLock(() =>
    clearV3SaveLocked(worldId, baseRevision, baseRunId, now),
  )
  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error, revision: baseRevision }
  }
  return locked.value
}

function clearV3SaveLocked(
  worldId: string,
  baseRevision: number,
  baseRunId: string | null | undefined,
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
  const base = checkCommittedBase(
    record,
    baseRevision,
    baseRunId === undefined ? record.saveRunId : baseRunId,
  )
  if (!base.ok) {
    return {
      status: 'stale',
      reason: base.reason,
      error: `${base.error}（拒绝清档）`,
      storageRevision: base.storageRevision,
    }
  }

  const keys = worldSaveKeysV3(worldId)
  const baseline = resolveCommittedBaseline(keys, record)
  if (!baseline.ok) {
    return {
      status: 'blocked',
      reason: 'snapshot_unreadable',
      error: `已提交基线不可读，拒绝清档：${baseline.error}`,
      revision: record.saveRevision,
    }
  }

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
  for (const key of [keys.primary, keys.prev, keys.temp, keys.prevTemp]) {
    const err = removeKey(key)
    if (err) warnings.push(`清理残留失败（不会作为权威读取）：${err}`)
  }
  return { status: 'success', revision: nextRecord.saveRevision, warnings }
}

export type V3LegacyWriteResult =
  | { status: 'success'; checksum: string; warnings: string[] }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 写入 v3 权威世界的遗产（单步入口，供测试与升级后修复使用）。
 *
 * 提交协议见 `commitLegacyLocked`：先保住上一份已提交遗产，再写副本，最后写权威记录。
 * 重开 / 结算请使用 `restartV3Run` / `settleV3Run`（同一把锁内完成遗产与人生档）。 */
export async function writeV3Legacy(
  worldId: string,
  profile: LegacyProfile,
  options: { failAt?: 'legacy_write' | 'authority_write' } = {},
): Promise<V3LegacyWriteResult> {
  const locked = await withV3PersistenceLock(() => {
    const authority = readV3Authority(worldId)
    if (authority.status === 'empty') {
      return { status: 'blocked' as const, reason: 'not_authority', error: '该世界不是 v3 权威世界，拒绝写入 v3 遗产' }
    }
    if (authority.status !== 'valid') {
      return { status: 'blocked' as const, reason: `authority_${authority.status}`, error: authority.error }
    }
    const keys = worldSaveKeysV3(worldId)
    const committed = commitLegacyLocked(keys, authority.record, profile, options.failAt)
    if (!committed.ok) {
      return { status: 'blocked' as const, reason: committed.reason, error: committed.error }
    }
    return { status: 'success' as const, checksum: committed.checksum, warnings: committed.warnings }
  })
  if (!locked.ok) {
    return { status: 'blocked', reason: locked.reason, error: locked.error }
  }
  return locked.value
}

type V3LegacyCommitResult =
  | { ok: true; checksum: string; warnings: string[]; record: V3AuthorityRecord }
  | { ok: false; reason: string; error: string; committed: boolean }

type V3LegacyStageResult =
  | { ok: true; raw: string; checksum: string }
  | { ok: false; reason: string; error: string }

/**
 * 把遗产写成**候选副本**（调用方必须已持有 v3 持久化排他锁）。
 *
 * 顺序：
 * 1. 判定当前已提交遗产（主副本或上一版），不可读则不做任何写入；
 * 2. 把「提交前已提交遗产原始字节」写入 `-legacy-v3.prev`（保住可恢复基线）；
 * 3. 两步写入 `-legacy-v3` 并回读校验。
 *
 * 该步骤**不**登记权威记录：在权威记录提交之前，候选副本对读取不可见
 * （`resolveCommittedLegacy` 只认登记校验和，不一致时回到上一版）。
 * 单独写遗产（`writeV3Legacy`）与生命周期单提交点（重开 / 结算）共用本函数。
 */
function stageLegacyCandidate(
  keys: WorldSaveKeysV3,
  record: V3AuthorityRecord,
  profile: LegacyProfile,
  failBeforeWrite = false,
): V3LegacyStageResult {
  const committed = resolveCommittedLegacy(keys, record)
  if (!committed.ok) {
    return {
      ok: false,
      reason: committed.reason,
      error: `已提交遗产基线不可读，拒绝写入：${committed.error}`,
    }
  }
  if (failBeforeWrite) {
    return { ok: false, reason: 'legacy_write_failed', error: '注入失败：遗产副本写入失败' }
  }

  const currentRaw = committed.raw
  if (currentRaw !== null) {
    const prevErr = writeRaw(keys.legacyPrev, currentRaw)
    if (prevErr) {
      return {
        ok: false,
        reason: 'legacy_prev_write_failed',
        error: `上一份已提交遗产备份失败：${prevErr}`,
      }
    }
    const prevRead = readRaw(keys.legacyPrev)
    if (!prevRead.ok || prevRead.value !== currentRaw) {
      return {
        ok: false,
        reason: 'legacy_prev_write_failed',
        error: prevRead.ok ? '上一份已提交遗产备份回读不一致' : prevRead.error,
      }
    }
  } else {
    removeKey(keys.legacyPrev)
  }

  const raw = JSON.stringify({ schemaVersion: LEGACY_ENVELOPE_SCHEMA_VERSION, profile })
  const write = writeRawTwoStep(keys.legacy, keys.legacyTemp, raw)
  if (!write.ok) {
    return {
      ok: false,
      reason: `legacy_${write.stage}`,
      error: `v3 遗产副本写入失败：${write.error}`,
    }
  }
  const readBack = readRaw(keys.legacy)
  if (!readBack.ok || readBack.value !== raw) {
    return { ok: false, reason: 'legacy_readback_failed', error: 'v3 遗产副本回读不一致' }
  }
  return { ok: true, raw, checksum: rawChecksum(raw) }
}

/**
 * 遗产提交（单独入口，调用方必须已持有 v3 持久化排他锁）。
 *
 * 顺序 = `stageLegacyCandidate`（上一版备份 + 候选副本）→ 权威记录写入新校验和（提交点）。
 * 第 3 步之后、第 4 步之前失败或页面中断时：副本是新内容、权威记录仍是旧校验和，
 * 读取会从上一版恢复到最近一次已提交遗产；重试同一档案会得到相同字节（幂等）。
 */
function commitLegacyLocked(
  keys: WorldSaveKeysV3,
  record: V3AuthorityRecord,
  profile: LegacyProfile,
  failAt?: 'legacy_write' | 'authority_write',
): V3LegacyCommitResult {
  const staged = stageLegacyCandidate(keys, record, profile, failAt === 'legacy_write')
  if (!staged.ok) {
    return { ok: false, reason: staged.reason, error: staged.error, committed: false }
  }

  if (failAt === 'authority_write') {
    return {
      ok: false,
      reason: 'authority_write_failed',
      error:
        '注入失败：遗产校验信息写入失败（遗产副本与校验信息不一致，重启后会恢复到上一份已提交遗产）',
      committed: false,
    }
  }

  const checksum = staged.checksum
  const nextRecord: V3AuthorityRecord = {
    ...record,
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
      ok: false,
      reason: 'authority_write_failed',
      error: `遗产校验信息写入失败（${authorityWrite.stage}）：${authorityWrite.error}；重启后会恢复到上一份已提交遗产`,
      committed: false,
    }
  }
  const readBackAuthority = readV3Authority(record.worldId)
  if (readBackAuthority.status !== 'valid' || readBackAuthority.record.legacyV3Checksum !== checksum) {
    return {
      ok: false,
      reason: 'authority_write_failed',
      error: '遗产校验信息回读不一致；重启后会恢复到上一份已提交遗产',
      committed: false,
    }
  }
  return {
    ok: true,
    checksum,
    warnings: [],
    record: readBackAuthority.record,
  }
}

/* ============================================================
 * 生命周期整单操作：重开 / 结算（单一提交点）
 * ============================================================ */

export type V3LifecycleStage =
  | 'authority_check'
  | 'base_check'
  | 'baseline_check'
  | 'legacy_stage'
  | 'commit'

export type V3LifecycleResult =
  | { status: 'success'; revision: number; legacyChecksum: string | null; warnings: string[] }
  | {
      status: 'stale'
      reason: 'stale_revision' | 'stale_run'
      error: string
      revision: number
      storageRevision: number
    }
  | {
      status: 'blocked'
      step: V3LifecycleStage
      reason: string
      error: string
      revision: number
      /** true 表示存储仍可恢复到最近一次成功提交 */
      recoverable: boolean
    }

export interface V3LifecycleOptions {
  /** 调用方读档 / 上次成功提交时拿到的提交版本 */
  baseRevision: number
  /** 调用方读档时的 runId（权威记录登记值） */
  baseRunId: string | null
  /** 本次操作要提交的遗产；null / 省略表示不改动遗产 */
  legacy?: LegacyProfile | null
  /**
   * 重开时已被新局接收的携带卡 id。
   *
   * 写入权威记录的 `pendingCarryCardIds`：旧局已清理、首份新局存档尚未提交时
   * 关闭页面，下一次启动仍会把这些卡重新交回新局（首份存档提交成功即清空）。
   * 结算不使用该字段——结算的携带卡登记在遗产档案的 `keptCardIds` 里。
   */
  carryCardIds?: string[] | null
  now?: number
  /** 仅测试使用：注入候选遗产写入失败，或候选遗产已写入、权威记录提交前失败 */
  failAt?: 'legacy_write' | 'authority_write'
}

/**
 * 重开一局：同一把锁内核对 worldId / runId / 提交版本，
 * 把遗产（消耗携带卡后的档案）写成候选副本，再用**一次**权威记录写入
 * 同时登记新遗产校验和、无进行中存局、新 revision 与待接收携带卡。
 */
export async function restartV3Run(
  worldId: string,
  options: V3LifecycleOptions,
): Promise<V3LifecycleResult> {
  return runV3Lifecycle(worldId, options, 'restart')
}

/**
 * 结算一局：同一把锁内核对 worldId / runId / 提交版本，
 * 把遗产（发放回响后的档案）写成候选副本，再用**一次**权威记录写入
 * 同时登记新遗产校验和、无进行中存局与新 revision。
 *
 * 恢复规则：
 * - 候选遗产已写入、权威记录未提交时失败 / 中断：遗产与存局都回到上一份已提交数据，
 *   结算视为未发生（不重复发放），可直接重试；
 * - 提交成功后刷新：进入下一局设置，回响只发放一次（`settledRunIds` + 遗产字节幂等）。
 */
export async function settleV3Run(
  worldId: string,
  options: V3LifecycleOptions,
): Promise<V3LifecycleResult> {
  return runV3Lifecycle(worldId, options, 'settle')
}

async function runV3Lifecycle(
  worldId: string,
  options: V3LifecycleOptions,
  op: 'restart' | 'settle',
): Promise<V3LifecycleResult> {
  const locked = await withV3PersistenceLock(() =>
    runV3LifecycleLocked(worldId, options, op),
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

function runV3LifecycleLocked(
  worldId: string,
  options: V3LifecycleOptions,
  op: 'restart' | 'settle',
): V3LifecycleResult {
  const now = options.now ?? Date.now()
  const keys = worldSaveKeysV3(worldId)
  const warnings: string[] = []

  const fail = (
    step: V3LifecycleStage,
    reason: string,
    error: string,
    revision: number,
    recoverable = true,
  ): V3LifecycleResult => ({ status: 'blocked', step, reason, error, revision, recoverable })

  // 1. 权威记录（worldId 由权威记录自校验保证）
  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return fail('authority_check', 'not_authority', '该世界尚未升级为 v3 权威，拒绝执行生命周期操作', options.baseRevision)
  }
  if (authority.status !== 'valid') {
    return fail('authority_check', `authority_${authority.status}`, authority.error, options.baseRevision)
  }
  const record = authority.record

  // 2. 锁内核对提交版本与 runId：不匹配时在任何写入之前返回 stale
  const base = checkCommittedBase(record, options.baseRevision, options.baseRunId)
  if (!base.ok) {
    return {
      status: 'stale',
      reason: base.reason,
      error: base.error,
      revision: options.baseRevision,
      storageRevision: base.storageRevision,
    }
  }

  // 3. 已提交基线必须可读；结算要求确实存在进行中的存局
  const baseline = resolveCommittedBaseline(keys, record)
  if (!baseline.ok) {
    return fail('baseline_check', 'snapshot_unreadable', baseline.error, record.saveRevision)
  }
  if (op === 'settle' && baseline.baseline.raw === null) {
    return fail('baseline_check', 'no_active_save', '当前没有进行中的 v3 存局，拒绝结算', record.saveRevision)
  }

  // 4. 候选遗产（可选）：只写成未提交的副本，权威记录保持旧校验和
  let legacyChecksum = record.legacyV3Checksum
  if (options.legacy) {
    const staged = stageLegacyCandidate(
      keys,
      record,
      options.legacy,
      options.failAt === 'legacy_write',
    )
    if (!staged.ok) {
      return fail('legacy_stage', staged.reason, staged.error, record.saveRevision)
    }
    legacyChecksum = staged.checksum
  }

  // 5. 候选遗产已写入、权威尚未提交时中断：旧存局与旧遗产对读取仍然可见
  if (options.failAt === 'authority_write') {
    return fail(
      'commit',
      'authority_write_failed',
      '注入失败：权威记录提交失败（候选遗产未登记，刷新后仍读取旧存局与旧遗产；重试同一操作可完成）',
      record.saveRevision,
    )
  }

  // 6. 唯一提交点：一次写入同时登记新遗产校验和、存局状态、新 revision 与待接收携带卡
  const pendingCarryCardIds =
    op === 'restart'
      ? Array.from(
          new Set(
            (options.carryCardIds ?? []).filter(
              (id): id is string => typeof id === 'string' && id.length > 0,
            ),
          ),
        )
      : []
  const nextRecord: V3AuthorityRecord = {
    ...record,
    saveBytes: 0,
    saveChecksum: null,
    saveRevision: record.saveRevision + 1,
    saveRunId: null,
    prevSaveChecksum: null,
    prevSaveBytes: null,
    legacySource: options.legacy ? 'primary' : record.legacySource,
    legacyV3Checksum: legacyChecksum,
    pendingCarryCardIds: pendingCarryCardIds.length > 0 ? pendingCarryCardIds : null,
    committedAt: now,
  }
  const write = writeRawTwoStep(keys.authority, keys.authorityTemp, JSON.stringify(nextRecord))
  if (!write.ok) {
    return fail(
      'commit',
      'authority_write_failed',
      `校验信息写入失败（${write.stage}）：${write.error}；旧存局与旧遗产仍可恢复，重试同一操作可完成`,
      record.saveRevision,
    )
  }
  const readBack = readV3Authority(worldId)
  if (
    readBack.status !== 'valid' ||
    readBack.record.saveRevision !== nextRecord.saveRevision ||
    readBack.record.legacyV3Checksum !== legacyChecksum
  ) {
    return fail(
      'commit',
      'authority_write_failed',
      '校验信息回读不一致；旧存局与旧遗产仍可恢复，重试同一操作可完成',
      record.saveRevision,
    )
  }

  // 7. 提交成功后才清理旧存局残留（清理失败只产生警告，残留不会被当作权威数据读取）
  for (const key of [keys.primary, keys.prev, keys.temp, keys.prevTemp]) {
    const err = removeKey(key)
    if (err) warnings.push(`清理残留失败（不会作为权威读取）：${err}`)
  }

  return { status: 'success', revision: nextRecord.saveRevision, legacyChecksum, warnings }
}