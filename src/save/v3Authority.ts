/**
 * v3 持久化切换与回退保护（P3-B1-B4 第一批）
 *
 * 本模块只负责「v2 世界存档 → v3 独立键」的一次性切换，不接入正式 App：
 * 正式 App 仍只运行 v2，本模块仅供自测与后续正式接入使用。
 *
 * 关键设计
 * - 物理隔离：v3 使用 `worldSaveKeysV3` 的独立 key，与 v2 的
 *   `-save-v1` / `-save-v1.tmp` / `-legacy-v1` / `-legacy-v1.tmp` 零交集。
 *   旧版构建（自动保存 / 重开 / 结算 / 删档 / 世界切换）只会操作 v2 key，
 *   因此不可能覆盖或删除 v3 数据。
 * - 冻结备份：首次持久化 v3 之前，把**实际来源 key 的原始字符串**原样冻结，
 *   并用 meta 记录来源 key / 来源类型 / 字节数 / 校验和。不做重新序列化，
 *   冻结后不再覆盖。
 * - 权威判定：authority 记录的写入成功是唯一的「v3 成为权威版本」标志。
 *   在它之前 v2 仍是权威；在它之后 `loadAuthoritativeSave` 只读 v3，
 *   即使 v3 损坏也**不会**静默回落到 v2。
 * - 显式回退：`restoreV2Backup` 用冻结原始字节恢复 v2 主档，
 *   并按固定顺序撤销 authority 与 v3 key，返回会丢失的 v3 进度。
 *
 * 本模块不修改任何 v2 行为，不读写世界索引，不创建/删除世界。
 */

import type { GameSave } from './saveTypes'
import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import { worldSaveKeys, worldSaveKeysV3, assertValidWorldId } from './saveKeys'
import type { WorldSaveKeysV3 } from './saveKeys'
import { deserializeSave } from './saveSerializer'
import { validateGameSaveV3 } from './platformValidatorV3'
import { migrateV2ToV3 } from './platformMigrationV3'
import { deserializeWorldLegacy } from './worldLegacyStorage'

/** 权威记录信封版本（与 GameSave 的 schemaVersion 无关） */
export const V3_AUTHORITY_SCHEMA_VERSION = 1 as const

/** 冻结备份来源信息的信封版本 */
export const V2_FREEZE_META_SCHEMA_VERSION = 1 as const

/** 唯一标志 v3 成为权威版本的提交步骤名 */
export const V3_AUTHORITY_COMMIT_STEP = 'authority_write' as const

/* ============================================================
 * 存储原语
 * ============================================================ */

function readRaw(
  key: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  try {
    return { ok: true, value: window.localStorage.getItem(key) }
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

/** 稳定校验和：FNV-1a 32 位 + 字节长度（不依赖 crypto，跨环境一致） */
export function rawChecksum(raw: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < raw.length; i++) {
    hash ^= raw.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return `fnv1a:${hash.toString(16)}:${raw.length}`
}

/* ============================================================
 * 记录类型与校验
 * ============================================================ */

export interface V3AuthorityRecord {
  schemaVersion: typeof V3_AUTHORITY_SCHEMA_VERSION
  worldId: string
  /** v3 主档 key */
  saveKey: string
  saveSchemaVersion: number
  saveBytes: number
  saveChecksum: string
  /** 遗产仍使用 v2 key（v3 不改变 LegacyProfile） */
  legacyKey: string
  legacySource: 'primary' | 'temp' | 'none'
  legacyChecksum: string | null
  /** 冻结备份 key 与校验信息 */
  freezeKey: string
  freezeSourceKey: string
  freezeSource: 'primary' | 'temp'
  freezeBytes: number
  freezeChecksum: string
  migratedAt: number
  migrationId: string
}

export interface V2FreezeMeta {
  schemaVersion: typeof V2_FREEZE_META_SCHEMA_VERSION
  worldId: string
  sourceKey: string
  source: 'primary' | 'temp'
  sourceSchemaVersion: number
  sourceBytes: number
  sourceChecksum: string
  frozenAt: number
  origin: 'w1c-migration' | 'world-v2'
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function parseEnvelope(
  raw: string,
  keyName: string,
): { ok: true; value: Record<string, unknown> } | { ok: false; status: 'corrupted' | 'incompatible'; error: string; schemaVersion?: number } {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (e) {
    return {
      ok: false,
      status: 'corrupted',
      error: `${keyName} JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (!isPlainObject(parsed) || !('schemaVersion' in parsed)) {
    return { ok: false, status: 'corrupted', error: `${keyName} 缺少 schemaVersion` }
  }
  if (!Number.isSafeInteger(parsed.schemaVersion) || (parsed.schemaVersion as number) <= 0) {
    return { ok: false, status: 'corrupted', error: `${keyName} schemaVersion 非法` }
  }
  return { ok: true, value: parsed }
}

export type V3AuthorityReadResult =
  | { status: 'valid'; record: V3AuthorityRecord; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string; raw?: string }
  | { status: 'incompatible'; schemaVersion: number; error: string }
  | { status: 'read_error'; error: string }

/** 读取并校验权威记录；不修改存储 */
export function readV3Authority(worldId: string): V3AuthorityReadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  const read = readRaw(keys.authority)
  if (!read.ok) return { status: 'read_error', error: read.error }
  if (read.value === null) return { status: 'empty' }

  const parsed = parseEnvelope(read.value, 'v3 权威记录')
  if (!parsed.ok) {
    if (parsed.status === 'incompatible') {
      return { status: 'incompatible', schemaVersion: 0, error: parsed.error }
    }
    return { status: 'corrupted', error: parsed.error, raw: read.value }
  }
  const value = parsed.value
  if (value.schemaVersion !== V3_AUTHORITY_SCHEMA_VERSION) {
    return {
      status: 'incompatible',
      schemaVersion: value.schemaVersion as number,
      error: `权威记录版本 ${value.schemaVersion} 不被当前版本支持`,
    }
  }

  const requiredStrings = [
    'worldId',
    'saveKey',
    'saveChecksum',
    'legacyKey',
    'freezeKey',
    'freezeSourceKey',
    'freezeChecksum',
    'migrationId',
  ] as const
  for (const field of requiredStrings) {
    if (typeof value[field] !== 'string') {
      return { status: 'corrupted', error: `权威记录字段 ${field} 必须是字符串`, raw: read.value }
    }
  }
  for (const field of ['saveSchemaVersion', 'saveBytes', 'freezeBytes', 'migratedAt'] as const) {
    if (!isFiniteNumber(value[field])) {
      return { status: 'corrupted', error: `权威记录字段 ${field} 必须是有效数字`, raw: read.value }
    }
  }
  if (value.worldId !== worldId) {
    return { status: 'corrupted', error: `权威记录的世界 ${String(value.worldId)} 与请求世界不符`, raw: read.value }
  }
  if (
    value.saveKey !== keys.primary ||
    value.freezeKey !== keys.freeze ||
    value.legacyKey !== worldSaveKeys(worldId).legacy
  ) {
    return { status: 'corrupted', error: '权威记录的 key 指向与当前世界 key 不一致', raw: read.value }
  }
  if (value.freezeSource !== 'primary' && value.freezeSource !== 'temp') {
    return { status: 'corrupted', error: '权威记录 freezeSource 非法', raw: read.value }
  }
  if (
    value.legacySource !== 'primary' &&
    value.legacySource !== 'temp' &&
    value.legacySource !== 'none'
  ) {
    return { status: 'corrupted', error: '权威记录 legacySource 非法', raw: read.value }
  }
  if (value.legacyChecksum !== null && typeof value.legacyChecksum !== 'string') {
    return { status: 'corrupted', error: '权威记录 legacyChecksum 非法', raw: read.value }
  }
  if (value.saveSchemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    return {
      status: 'incompatible',
      schemaVersion: value.saveSchemaVersion as number,
      error: `权威记录声明的存档版本 ${String(value.saveSchemaVersion)} 不是 v3`,
    }
  }

  return { status: 'valid', record: value as unknown as V3AuthorityRecord, raw: read.value }
}

export type V2FreezeReadResult =
  | { status: 'valid'; meta: V2FreezeMeta; raw: string }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string }

/** 读取并校验冻结备份（原始字节 + meta）；不修改存储 */
export function readV2Freeze(worldId: string): V2FreezeReadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  const freezeRaw = readRaw(keys.freeze)
  if (!freezeRaw.ok) return { status: 'corrupted', error: freezeRaw.error }
  if (freezeRaw.value === null) return { status: 'empty' }

  const metaRaw = readRaw(keys.freezeMeta)
  if (!metaRaw.ok) return { status: 'corrupted', error: metaRaw.error }
  if (metaRaw.value === null) {
    return { status: 'corrupted', error: '冻结备份存在但缺少来源信息（meta）' }
  }
  const parsed = parseEnvelope(metaRaw.value, '冻结备份来源信息')
  if (!parsed.ok) return { status: 'corrupted', error: parsed.error }
  const value = parsed.value
  if (value.schemaVersion !== V2_FREEZE_META_SCHEMA_VERSION) {
    return { status: 'corrupted', error: `冻结来源信息版本 ${String(value.schemaVersion)} 不支持` }
  }
  if (value.worldId !== worldId) {
    return { status: 'corrupted', error: '冻结来源信息的世界与请求世界不符' }
  }
  if (value.source !== 'primary' && value.source !== 'temp') {
    return { status: 'corrupted', error: '冻结来源类型非法' }
  }
  if (value.origin !== 'w1c-migration' && value.origin !== 'world-v2') {
    return { status: 'corrupted', error: '冻结来源分类非法' }
  }
  if (value.sourceChecksum !== rawChecksum(freezeRaw.value)) {
    return { status: 'corrupted', error: '冻结备份字节与来源信息记录不一致' }
  }
  return { status: 'valid', meta: value as unknown as V2FreezeMeta, raw: freezeRaw.value }
}

/* ============================================================
 * 权威读取（只读 v3，禁止回落 v2）
 * ============================================================ */

export type AuthoritativeSaveLoadResult =
  | { status: 'v3'; save: GameSaveV3; raw: string; authority: V3AuthorityRecord }
  | { status: 'no_authority' }
  | {
      status: 'blocked'
      reason:
        | 'authority_read_error'
        | 'authority_corrupted'
        | 'authority_incompatible'
        | 'v3_read_error'
        | 'v3_missing'
        | 'v3_corrupted'
        | 'v3_incompatible'
        | 'v3_checksum_mismatch'
      error: string
    }

/**
 * 读取当前权威存档。
 *
 * - 无权威记录 → no_authority（调用方可以继续走 v2 恢复）；
 * - 有权威记录 → 只接受 v3；任何异常都返回 blocked，
 *   **不会**读取或回落到 v2（禁止静默回退）。
 */
export function loadAuthoritativeSave(
  worldId: string,
  careerProjects?: readonly unknown[],
): AuthoritativeSaveLoadResult {
  const authorityRead = readV3Authority(worldId)
  if (authorityRead.status === 'empty') return { status: 'no_authority' }
  if (authorityRead.status === 'read_error') {
    return { status: 'blocked', reason: 'authority_read_error', error: authorityRead.error }
  }
  if (authorityRead.status === 'incompatible') {
    return { status: 'blocked', reason: 'authority_incompatible', error: authorityRead.error }
  }
  if (authorityRead.status === 'corrupted') {
    return { status: 'blocked', reason: 'authority_corrupted', error: authorityRead.error }
  }

  const keys = worldSaveKeysV3(worldId)
  const read = readRaw(keys.primary)
  if (!read.ok) {
    return { status: 'blocked', reason: 'v3_read_error', error: read.error }
  }
  if (read.value === null) {
    return {
      status: 'blocked',
      reason: 'v3_missing',
      error: '权威记录存在但 v3 主档缺失；已禁止回落到 v2，请显式恢复备份',
    }
  }
  const checksum = rawChecksum(read.value)
  if (checksum !== authorityRead.record.saveChecksum) {
    return {
      status: 'blocked',
      reason: 'v3_checksum_mismatch',
      error: 'v3 主档字节与权威记录不一致；已禁止回落到 v2',
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(read.value)
  } catch (e) {
    return {
      status: 'blocked',
      reason: 'v3_corrupted',
      error: `v3 主档 JSON 解析失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }
  if (isPlainObject(parsed) && typeof parsed.schemaVersion === 'number' && parsed.schemaVersion !== CANDIDATE_V3_SCHEMA_VERSION) {
    return {
      status: 'blocked',
      reason: 'v3_incompatible',
      error: `v3 主档版本 ${parsed.schemaVersion} 不被当前版本支持`,
    }
  }
  const validation = validateGameSaveV3(parsed)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return {
      status: 'blocked',
      reason: 'v3_corrupted',
      error: `v3 主档校验失败 (${validation.errors.length} 个错误): ${msg}`,
    }
  }
  // careerProjects 只影响玩家榜单条目提示，不参与判定
  void careerProjects

  return {
    status: 'v3',
    save: parsed as GameSaveV3,
    raw: read.value,
    authority: authorityRead.record,
  }
}

/* ============================================================
 * 切换提交
 * ============================================================ */

export type V3CommitStep =
  | 'authority_check'
  | 'source_probe'
  | 'migration'
  | 'validation'
  | 'freeze'
  | 'temp_write'
  | 'primary_write'
  | 'authority_write'
  | 'cleanup'

export type V3CommitResult =
  | {
      status: 'success'
      step: 'cleanup' | 'authority_write'
      authority: V3AuthorityRecord
      warnings: string[]
    }
  | {
      status: 'already_v3'
      step: 'authority_check'
      authority: V3AuthorityRecord
      warnings: string[]
    }
  | {
      status: 'blocked' | 'error'
      step: V3CommitStep
      reason: string
      error: string
      warnings: string[]
    }

export interface V3CommitOptions {
  /** 来源分类，仅写入冻结 meta 供审计 */
  origin?: 'w1c-migration' | 'world-v2'
  /** 固定时间戳（测试用） */
  now?: number
  /** 固定迁移 ID（测试用） */
  migrationId?: string
  /**
   * 可选 v3 校验函数；默认正式 `validateGameSaveV3`。
   *
   * 仅供隔离测试注入「校验失败」，用于验证失败发生在任何写入之前；
   * 正式接入不会设置该字段，也不会因此放宽校验。
   */
  validateV3?: (value: unknown) => { valid: boolean; errors: Array<{ path: string; message: string }> }
}

function makeMigrationId(now: number): string {
  const rand = Math.random().toString(36).slice(2, 10)
  return `v3m-${now.toString(36)}-${rand}`
}

/** 读取 v2 来源：主档优先，主档损坏/为空时才看临时档（全部只读） */
function probeV2Source(worldId: string):
  | {
      ok: true
      source: 'primary' | 'temp'
      sourceKey: string
      raw: string
      save: GameSave
      schemaVersion: number
    }
  | { ok: false; reason: 'no_source' | 'source_unreadable' | 'source_incompatible'; error: string } {
  const v2Keys = worldSaveKeys(worldId)
  const primary = readRaw(v2Keys.primary)
  if (!primary.ok) {
    return { ok: false, reason: 'source_unreadable', error: primary.error }
  }
  if (primary.value !== null) {
    const des = deserializeSave(primary.value)
    if (des.status === 'valid') {
      return {
        ok: true,
        source: 'primary',
        sourceKey: v2Keys.primary,
        raw: primary.value,
        save: des.data,
        schemaVersion: des.data.schemaVersion,
      }
    }
    if (des.status === 'incompatible') {
      return {
        ok: false,
        reason: 'source_incompatible',
        error: `v2 来源版本 ${String((des as { schemaVersion?: number }).schemaVersion)} 不被当前版本支持`,
      }
    }
    // corrupted：继续看临时档
  }

  const temp = readRaw(v2Keys.temp)
  if (!temp.ok) {
    return { ok: false, reason: 'source_unreadable', error: temp.error }
  }
  if (temp.value === null) {
    return {
      ok: false,
      reason: 'no_source',
      error: '没有可切换的 v2 世界存档（主档与临时档均不可用）',
    }
  }
  const tempDes = deserializeSave(temp.value)
  if (tempDes.status === 'valid') {
    return {
      ok: true,
      source: 'temp',
      sourceKey: v2Keys.temp,
      raw: temp.value,
      save: tempDes.data,
      schemaVersion: tempDes.data.schemaVersion,
    }
  }
  if (tempDes.status === 'incompatible') {
    return {
      ok: false,
      reason: 'source_incompatible',
      error: `v2 临时来源版本 ${String((tempDes as { schemaVersion?: number }).schemaVersion)} 不被当前版本支持`,
    }
  }
  return {
    ok: false,
    reason: 'no_source',
    error: 'v2 世界存档主档与临时档均损坏，无法切换',
  }
}

/** 两步写入原始字符串（写临时 → 回读比对 → 写主 → 删临时） */
function writeRawTwoStep(
  primaryKey: string,
  tempKey: string,
  value: string,
): { ok: true } | { ok: false; stage: 'temp_write' | 'temp_readback' | 'primary_write' | 'primary_readback'; error: string } {
  const tempErr = writeRaw(tempKey, value)
  if (tempErr) return { ok: false, stage: 'temp_write', error: tempErr }
  const tempRead = readRaw(tempKey)
  if (!tempRead.ok || tempRead.value !== value) {
    removeKey(tempKey)
    return {
      ok: false,
      stage: 'temp_readback',
      error: tempRead.ok ? '临时 key 回读不一致' : tempRead.error,
    }
  }
  const primaryErr = writeRaw(primaryKey, value)
  if (primaryErr) {
    return { ok: false, stage: 'primary_write', error: primaryErr }
  }
  const primaryRead = readRaw(primaryKey)
  if (!primaryRead.ok || primaryRead.value !== value) {
    return {
      ok: false,
      stage: 'primary_readback',
      error: primaryRead.ok ? '主 key 回读不一致' : primaryRead.error,
    }
  }
  removeKey(tempKey)
  return { ok: true }
}

/**
 * 首次把指定世界的 v2 存档切换为 v3 权威版本。
 *
 * 步骤与失败语义：
 *  1. authority_check：已有权威记录 → already_v3，绝不重写冻结备份；
 *  2. source_probe：只读探测 v2 主/临时档；
 *  3. migration + validation：内存 v2→v3 并完整校验，失败不写任何 key；
 *  4. freeze：冻结来源原始字节与来源信息；字节与已冻结不一致 → blocked，不覆盖；
 *  5. temp_write：v3 临时档写入 + 回读 + 校验；
 *  6. primary_write：v3 主档写入 + 回读；失败时权威仍属 v2；
 *  7. authority_write：写入权威记录 = **v3 成为权威版本的唯一标志**；
 *  8. cleanup：删除 v3 临时档（失败只产生警告，不回滚权威）。
 */
export function commitV3(
  worldId: string,
  options: V3CommitOptions = {},
): V3CommitResult {
  assertValidWorldId(worldId)
  const keys: WorldSaveKeysV3 = worldSaveKeysV3(worldId)
  const warnings: string[] = []
  const now = options.now ?? Date.now()
  const origin = options.origin ?? 'world-v2'

  // 1. 已有权威 → 幂等返回
  const existing = readV3Authority(worldId)
  if (existing.status === 'valid') {
    return { status: 'already_v3', step: 'authority_check', authority: existing.record, warnings }
  }
  if (existing.status !== 'empty') {
    return {
      status: 'blocked',
      step: 'authority_check',
      reason: `authority_${existing.status}`,
      error: existing.error,
      warnings,
    }
  }

  // 2. 只读探测 v2 来源
  const source = probeV2Source(worldId)
  if (!source.ok) {
    return {
      status: 'blocked',
      step: 'source_probe',
      reason: source.reason,
      error: source.error,
      warnings,
    }
  }

  // 3. 内存迁移 + 完整校验（失败不写任何 key）
  const migrated = migrateV2ToV3(source.save)
  if (!migrated.ok) {
    const msg = migrated.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return {
      status: 'blocked',
      step: 'migration',
      reason: 'migration_failed',
      error: `v2→v3 迁移失败 (${migrated.errors.length} 个错误): ${msg}`,
      warnings,
    }
  }
  const validation = (options.validateV3 ?? validateGameSaveV3)(migrated.save)
  if (!validation.valid) {
    const msg = validation.errors
      .slice(0, 3)
      .map((error) => `${error.path}: ${error.message}`)
      .join('; ')
    return {
      status: 'blocked',
      step: 'validation',
      reason: 'validation_failed',
      error: `v3 校验失败 (${validation.errors.length} 个错误): ${msg}`,
      warnings,
    }
  }
  const v3Raw = JSON.stringify(migrated.save)
  const v3Checksum = rawChecksum(v3Raw)

  // 4. 冻结来源原始字节与来源信息（同一世界只冻结一次）
  const freezeExisting = readRaw(keys.freeze)
  if (!freezeExisting.ok) {
    return {
      status: 'error',
      step: 'freeze',
      reason: 'freeze_read_error',
      error: freezeExisting.error,
      warnings,
    }
  }
  if (freezeExisting.value !== null) {
    if (rawChecksum(freezeExisting.value) !== rawChecksum(source.raw)) {
      return {
        status: 'blocked',
        step: 'freeze',
        reason: 'freeze_conflict',
        error:
          '该世界已存在冻结备份且与当前来源字节不一致；冻结备份受保护，不会被覆盖',
        warnings,
      }
    }
    const existingMeta = readV2Freeze(worldId)
    if (existingMeta.status !== 'valid') {
      const metaWrite = writeRawTwoStep(keys.freezeMeta, keys.freezeMetaTemp, JSON.stringify({
        schemaVersion: V2_FREEZE_META_SCHEMA_VERSION,
        worldId,
        sourceKey: source.sourceKey,
        source: source.source,
        sourceSchemaVersion: source.schemaVersion,
        sourceBytes: source.raw.length,
        sourceChecksum: rawChecksum(source.raw),
        frozenAt: now,
        origin,
      } satisfies V2FreezeMeta))
      if (!metaWrite.ok) {
        return {
          status: 'error',
          step: 'freeze',
          reason: `freeze_meta_${metaWrite.stage}`,
          error: metaWrite.error,
          warnings,
        }
      }
    }
  } else {
    const freezeWrite = writeRawTwoStep(keys.freeze, keys.freezeTemp, source.raw)
    if (!freezeWrite.ok) {
      if (freezeWrite.stage === 'primary_readback') {
        // 主档回读不一致说明冻结内容不可信，清掉以便下次重试；绝不覆盖已冻结内容
        removeKey(keys.freeze)
      }
      return {
        status: 'error',
        step: 'freeze',
        reason: `freeze_${freezeWrite.stage}`,
        error: freezeWrite.error,
        warnings,
      }
    }
    const metaWrite = writeRawTwoStep(
      keys.freezeMeta,
      keys.freezeMetaTemp,
      JSON.stringify({
        schemaVersion: V2_FREEZE_META_SCHEMA_VERSION,
        worldId,
        sourceKey: source.sourceKey,
        source: source.source,
        sourceSchemaVersion: source.schemaVersion,
        sourceBytes: source.raw.length,
        sourceChecksum: rawChecksum(source.raw),
        frozenAt: now,
        origin,
      } satisfies V2FreezeMeta),
    )
    if (!metaWrite.ok) {
      return {
        status: 'error',
        step: 'freeze',
        reason: `freeze_meta_${metaWrite.stage}`,
        error: metaWrite.error,
        warnings,
      }
    }
  }
  const frozen = readV2Freeze(worldId)
  if (frozen.status !== 'valid') {
    return {
      status: 'error',
      step: 'freeze',
      reason: 'freeze_verify_failed',
      error: frozen.status === 'empty' ? '冻结备份缺失' : frozen.error,
      warnings,
    }
  }

  // 5. v3 临时档：写入 + 回读 + 校验
  const tempErr = writeRaw(keys.temp, v3Raw)
  if (tempErr) {
    return {
      status: 'error',
      step: 'temp_write',
      reason: 'temp_write_failed',
      error: tempErr,
      warnings,
    }
  }
  const tempRead = readRaw(keys.temp)
  if (!tempRead.ok || tempRead.value !== v3Raw) {
    removeKey(keys.temp)
    return {
      status: 'error',
      step: 'temp_write',
      reason: 'temp_readback_failed',
      error: tempRead.ok ? 'v3 临时档回读不一致' : tempRead.error,
      warnings,
    }
  }
  const tempValidation = (options.validateV3 ?? validateGameSaveV3)(JSON.parse(tempRead.value))
  if (!tempValidation.valid) {
    removeKey(keys.temp)
    return {
      status: 'error',
      step: 'temp_write',
      reason: 'temp_validation_failed',
      error: `v3 临时档校验失败 (${tempValidation.errors.length} 个错误)`,
      warnings,
    }
  }

  // 5b. 并发升级保护：临时档就绪后复查权威记录
  const concurrent = readV3Authority(worldId)
  if (concurrent.status === 'valid') {
    removeKey(keys.temp)
    return {
      status: 'already_v3',
      step: 'authority_check',
      authority: concurrent.record,
      warnings,
    }
  }
  if (concurrent.status !== 'empty') {
    removeKey(keys.temp)
    return {
      status: 'blocked',
      step: 'authority_check',
      reason: `authority_${concurrent.status}`,
      error: concurrent.error,
      warnings,
    }
  }

  // 6. v3 主档：写入 + 回读
  const primaryErr = writeRaw(keys.primary, v3Raw)
  if (primaryErr) {
    // 保留已验证临时档，权威仍属 v2
    return {
      status: 'error',
      step: 'primary_write',
      reason: 'primary_write_failed',
      error: primaryErr,
      warnings,
    }
  }
  const primaryRead = readRaw(keys.primary)
  if (!primaryRead.ok || primaryRead.value !== v3Raw) {
    return {
      status: 'error',
      step: 'primary_write',
      reason: 'primary_readback_failed',
      error: primaryRead.ok ? 'v3 主档回读不一致' : primaryRead.error,
      warnings,
    }
  }

  // 7. 权威记录：唯一提交点。
  //    写前最后复查一次：若另一个标签页已完成升级，放弃本次提交（不覆盖对方权威）。
  const beforeAuthority = readV3Authority(worldId)
  if (beforeAuthority.status === 'valid') {
    removeKey(keys.temp)
    return {
      status: 'already_v3',
      step: 'authority_check',
      authority: beforeAuthority.record,
      warnings,
    }
  }
  if (beforeAuthority.status !== 'empty') {
    removeKey(keys.temp)
    return {
      status: 'blocked',
      step: 'authority_check',
      reason: `authority_${beforeAuthority.status}`,
      error: beforeAuthority.error,
      warnings,
    }
  }

  const legacyProbe = probeLegacyForAuthority(worldId)
  const authority: V3AuthorityRecord = {
    schemaVersion: V3_AUTHORITY_SCHEMA_VERSION,
    worldId,
    saveKey: keys.primary,
    saveSchemaVersion: CANDIDATE_V3_SCHEMA_VERSION,
    saveBytes: v3Raw.length,
    saveChecksum: v3Checksum,
    legacyKey: worldSaveKeys(worldId).legacy,
    legacySource: legacyProbe.source,
    legacyChecksum: legacyProbe.checksum,
    freezeKey: keys.freeze,
    freezeSourceKey: frozen.meta.sourceKey,
    freezeSource: frozen.meta.source,
    freezeBytes: frozen.raw.length,
    freezeChecksum: rawChecksum(frozen.raw),
    migratedAt: now,
    migrationId: options.migrationId ?? makeMigrationId(now),
  }
  const authorityRaw = JSON.stringify(authority)
  const authorityErr = writeRaw(keys.authority, authorityRaw)
  if (authorityErr) {
    return {
      status: 'error',
      step: 'authority_write',
      reason: 'authority_write_failed',
      error: authorityErr,
      warnings,
    }
  }
  const authorityReadBack = readV3Authority(worldId)
  if (authorityReadBack.status !== 'valid') {
    // 权威记录不可信：撤销它，保持 v2 仍为权威
    removeKey(keys.authority)
    return {
      status: 'error',
      step: 'authority_write',
      reason: 'authority_readback_failed',
      error: '权威记录回读校验失败，已撤销该权威记录（v2 仍为权威）',
      warnings,
    }
  }

  // 8. 清理 v3 临时档（失败只警告）
  const cleanupErr = removeKey(keys.temp)
  if (cleanupErr) warnings.push(`v3 临时档清理失败，可在下次启动时清理：${cleanupErr}`)

  return {
    status: 'success',
    step: cleanupErr ? 'authority_write' : 'cleanup',
    authority: authorityReadBack.record,
    warnings,
  }
}

/** 权威记录里的遗产登记：只记录当时可读的遗产来源与校验和，不复制第二份遗产 */
function probeLegacyForAuthority(worldId: string): {
  source: 'primary' | 'temp' | 'none'
  checksum: string | null
} {
  const keys = worldSaveKeys(worldId)
  const primary = readRaw(keys.legacy)
  if (primary.ok && primary.value !== null) {
    const des = deserializeWorldLegacy(primary.value)
    if (des.status === 'valid') {
      return { source: 'primary', checksum: rawChecksum(primary.value) }
    }
  }
  const temp = readRaw(keys.legacyTemp)
  if (temp.ok && temp.value !== null) {
    const des = deserializeWorldLegacy(temp.value)
    if (des.status === 'valid') {
      return { source: 'temp', checksum: rawChecksum(temp.value) }
    }
  }
  return { source: 'none', checksum: null }
}

/* ============================================================
 * 显式回退
 * ============================================================ */

export type V2RestoreResult =
  | {
      status: 'restored'
      raw: string
      /** 相对冻结备份丢失的 v3 天数（无法读取 v3 时为 null） */
      lostDays: number | null
      warnings: string[]
    }
  | { status: 'blocked'; reason: string; error: string }

/**
 * 用冻结的原始字节显式恢复 v2 存档。
 *
 * 顺序：写回 v2 主档（回读校验）→ 删除权威记录 → 删除 v3 主档/临时档。
 * 冻结备份保留，便于再次回退或审计。
 * 会丢失的 v3 进度：冻结之后产生的全部 v3 变更（日期推进、平台生态、日志等），
 * 因为 v2 主档被恢复为冻结时的原始字节。
 */
export function restoreV2Backup(worldId: string): V2RestoreResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeysV3(worldId)
  const v2Keys = worldSaveKeys(worldId)

  const authority = readV3Authority(worldId)
  if (authority.status === 'empty') {
    return {
      status: 'blocked',
      reason: 'no_authority',
      error: '该世界尚无 v3 权威记录，无需回退',
    }
  }
  if (authority.status !== 'valid') {
    return {
      status: 'blocked',
      reason: `authority_${authority.status}`,
      error: authority.error,
    }
  }

  const frozen = readV2Freeze(worldId)
  if (frozen.status !== 'valid') {
    return {
      status: 'blocked',
      reason: 'freeze_unusable',
      error: frozen.status === 'empty' ? '冻结备份缺失，拒绝回退' : frozen.error,
    }
  }
  if (rawChecksum(frozen.raw) !== authority.record.freezeChecksum) {
    return {
      status: 'blocked',
      reason: 'freeze_mismatch',
      error: '冻结备份与权威记录不一致，拒绝回退',
    }
  }

  const v3Read = readRaw(keys.primary)
  let lostDays: number | null = null
  if (v3Read.ok && v3Read.value !== null) {
    try {
      const parsed = JSON.parse(v3Read.value) as { state?: { day?: unknown } }
      const frozenParsed = JSON.parse(frozen.raw) as { state?: { day?: unknown } }
      const v3Day = parsed.state?.day
      const v2Day = frozenParsed.state?.day
      if (typeof v3Day === 'number' && typeof v2Day === 'number') {
        lostDays = Math.max(0, v3Day - v2Day)
      }
    } catch {
      lostDays = null
    }
  }

  const writeBack = writeRaw(v2Keys.primary, frozen.raw)
  if (writeBack) {
    return { status: 'blocked', reason: 'v2_write_failed', error: writeBack }
  }
  const writeBackRead = readRaw(v2Keys.primary)
  if (!writeBackRead.ok || writeBackRead.value !== frozen.raw) {
    return {
      status: 'blocked',
      reason: 'v2_readback_failed',
      error: writeBackRead.ok ? 'v2 主档回读不一致' : writeBackRead.error,
    }
  }

  // 撤销权威（回退的提交点），再清理 v3 数据
  const warnings: string[] = []
  const authorityRemove = removeKey(keys.authority)
  if (authorityRemove) warnings.push(`权威记录删除失败：${authorityRemove}`)
  const primaryRemove = removeKey(keys.primary)
  if (primaryRemove) warnings.push(`v3 主档删除失败：${primaryRemove}`)
  const tempRemove = removeKey(keys.temp)
  if (tempRemove) warnings.push(`v3 临时档删除失败：${tempRemove}`)

  return { status: 'restored', raw: frozen.raw, lostDays, warnings }
}