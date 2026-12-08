/**
 * 多世界存档底座 · 启动只读探测（W1-D1）
 *
 * 职责：
 * - 以严格只读方式探测世界索引 / 世界人生存档 / 世界遗产；
 * - 复用现有 key 生成函数与 deserialize* 校验逻辑；
 * - 不调用既有 loadWorldRegistry / loadWorldSave / loadWorldLegacy，
 *   避免触发“临时 key 提升为主 key”的隐式写入；
 * - 不执行任何 setItem / removeItem。
 *
 * 判定优先级与现有 loader 保持一致：
 *   主读取失败 → read_error（不读临时）
 *   主 valid → valid(primary)
 *   主 incompatible → incompatible（不回退）
 *   主 empty/corrupted → 读临时：
 *       临时 valid → valid(temp, needsPromotion=true)，但不提升
 *       临时 incompatible → 主损坏时 corrupted，否则 incompatible
 *       临时 corrupted → corrupted
 *       临时不存在 → 主损坏时 corrupted，否则 empty
 */

import type { GameSave } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import type { WorldRegistry } from './worldTypes'
import {
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  worldSaveKeys,
  assertValidWorldId,
} from './saveKeys'
import { deserializeSave } from './saveSerializer'
import { deserializeWorldRegistry } from './worldStorage'
import { deserializeWorldLegacy } from './worldLegacyStorage'

/** 只读探测结果（五态 + 来源标记） */
export type WorldProbeResult<T> =
  | {
      status: 'valid'
      data: T
      /** 数据来自主 key 还是临时 key */
      source: 'primary' | 'temp'
      /** true 表示临时 key 有效但尚未提升为主 key */
      needsPromotion: boolean
    }
  | { status: 'empty' }
  | { status: 'corrupted'; error: string; raw?: string }
  | { status: 'incompatible'; error: string; schemaVersion: number }
  | { status: 'read_error'; error: string }

/** 反序列化统一结果（不含 empty/read_error） */
type DeserializeOutcome<T> =
  | { status: 'valid'; data: T }
  | { status: 'corrupted'; error: string; raw?: string }
  | { status: 'incompatible'; error: string; schemaVersion: number }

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

function deserializeSaveOutcome(raw: string): DeserializeOutcome<GameSave> {
  const r = deserializeSave(raw)
  if (r.status === 'valid') return { status: 'valid', data: r.data }
  if (r.status === 'incompatible') {
    return {
      status: 'incompatible',
      error: r.error,
      schemaVersion: r.schemaVersion,
    }
  }
  if (r.status === 'corrupted') {
    return { status: 'corrupted', error: r.error, raw: r.raw }
  }
  // deserializeSave 只可能返回 valid/corrupted/incompatible
  return { status: 'corrupted', error: '存档反序列化返回非预期状态' }
}

function deserializeRegistryOutcome(
  raw: string,
): DeserializeOutcome<WorldRegistry> {
  const r = deserializeWorldRegistry(raw)
  if (r.status === 'valid') return { status: 'valid', data: r.data }
  if (r.status === 'incompatible') {
    return {
      status: 'incompatible',
      error: r.error,
      schemaVersion: r.schemaVersion,
    }
  }
  if (r.status === 'corrupted') {
    return { status: 'corrupted', error: r.error, raw: r.raw }
  }
  return { status: 'corrupted', error: '世界索引反序列化返回非预期状态' }
}

function deserializeLegacyOutcome(
  raw: string,
): DeserializeOutcome<LegacyProfile> {
  const r = deserializeWorldLegacy(raw)
  if (r.status === 'valid') return { status: 'valid', data: r.profile }
  if (r.status === 'incompatible') {
    return {
      status: 'incompatible',
      error: r.error ?? '世界遗产版本不兼容',
      schemaVersion: r.schemaVersion,
    }
  }
  if (r.status === 'corrupted') {
    return { status: 'corrupted', error: r.error ?? '世界遗产已损坏', raw: r.raw }
  }
  return { status: 'corrupted', error: '世界遗产反序列化返回非预期状态' }
}

/** 通用只读探测：完整复刻 loader 分支，但不提升、不删除 */
function probeWith<T>(
  primaryKey: string,
  tempKey: string,
  deserialize: (raw: string) => DeserializeOutcome<T>,
): WorldProbeResult<T> {
  const primaryResult = readRaw(primaryKey)
  if (!primaryResult.ok) {
    return { status: 'read_error', error: primaryResult.error }
  }
  const primaryRaw = primaryResult.value

  let primaryStatus: 'valid' | 'corrupted' | 'incompatible' | 'empty' = 'empty'
  let primaryOutcome: DeserializeOutcome<T> | null = null

  if (primaryRaw !== null) {
    primaryOutcome = deserialize(primaryRaw)
    primaryStatus = primaryOutcome.status

    if (primaryOutcome.status === 'valid') {
      return {
        status: 'valid',
        data: primaryOutcome.data,
        source: 'primary',
        needsPromotion: false,
      }
    }
    if (primaryOutcome.status === 'incompatible') {
      return primaryOutcome
    }
    // corrupted：继续读临时
  }

  const tempResult = readRaw(tempKey)
  if (!tempResult.ok) {
    if (primaryOutcome && primaryOutcome.status === 'corrupted') {
      return {
        status: 'corrupted',
        error: `主数据损坏，且无法读取临时数据: ${primaryOutcome.error}`,
        raw: primaryRaw ?? undefined,
      }
    }
    return { status: 'read_error', error: tempResult.error }
  }
  const tempRaw = tempResult.value

  if (tempRaw === null) {
    if (primaryStatus === 'corrupted' && primaryOutcome) return primaryOutcome
    return { status: 'empty' }
  }

  const tempOutcome = deserialize(tempRaw)
  if (tempOutcome.status === 'valid') {
    return {
      status: 'valid',
      data: tempOutcome.data,
      source: 'temp',
      needsPromotion: true,
    }
  }

  if (tempOutcome.status === 'incompatible') {
    if (primaryStatus === 'corrupted') {
      return {
        status: 'corrupted',
        error: '主数据损坏，临时数据版本不兼容',
        raw: primaryRaw ?? undefined,
      }
    }
    return tempOutcome
  }

  if (primaryStatus === 'corrupted') {
    return {
      status: 'corrupted',
      error: '主数据和临时数据均损坏',
      raw: primaryRaw ?? undefined,
    }
  }
  return { status: 'corrupted', error: '临时数据损坏', raw: tempRaw }
}

/** 只读探测世界索引 */
export function probeWorldRegistry(): WorldProbeResult<WorldRegistry> {
  return probeWith(
    WORLD_REGISTRY_PRIMARY_KEY,
    WORLD_REGISTRY_TEMP_KEY,
    deserializeRegistryOutcome,
  )
}

/** 只读探测指定世界的人生存档 */
export function probeWorldSave(worldId: string): WorldProbeResult<GameSave> {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return probeWith(keys.primary, keys.temp, deserializeSaveOutcome)
}

/** 只读探测指定世界的遗产档案 */
export function probeWorldLegacy(
  worldId: string,
): WorldProbeResult<LegacyProfile> {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return probeWith(keys.legacy, keys.legacyTemp, deserializeLegacyOutcome)
}
