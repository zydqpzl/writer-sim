/**
 * 多世界存档底座 · 世界存档按 worldId 隔离（W1-B 任务 3）
 *
 * 所有读写委托给 saveStorage.ts 参数化后的 *ByKeys 函数，
 * 保留两步写入、临时→主提升、回读校验等全部安全机制。
 *
 * 边界：
 * - 零 import 旧单存档 key（SAVE_KEY_PRIMARY / SAVE_KEY_TEMP）
 * - 零 import 旧遗产 key
 * - 零 import 世界索引模块；不创建世界条目、不自动初始化
 * - 不在本模块重复实现序列化、校验或两步写入
 */

import type { GameSave, SaveLoadResult, SaveWriteResult } from './saveTypes'
import { worldSaveKeys, assertValidWorldId } from './saveKeys'
import {
  loadSaveByKeys,
  writeSaveByKeys,
  deleteSaveByKeys,
  hasSaveByKeys,
} from './saveStorage'

/** 加载指定世界的存档 */
export function loadWorldSave(worldId: string): SaveLoadResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return loadSaveByKeys(keys.primary, keys.temp)
}

/** 写入指定世界的存档（两步法，完整复用 saveStorage 安全策略） */
export function writeWorldSave(
  worldId: string,
  save: GameSave,
): SaveWriteResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return writeSaveByKeys({ primary: keys.primary, temp: keys.temp }, save)
}

/** 删除指定世界的存档（先临时后主，完整复用 saveStorage 删除语义） */
export function deleteWorldSave(
  worldId: string,
): SaveWriteResult {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return deleteSaveByKeys({ primary: keys.primary, temp: keys.temp })
}

/** 检查指定世界是否有可正常加载的有效存档 */
export function hasWorldSave(worldId: string): boolean {
  assertValidWorldId(worldId)
  const keys = worldSaveKeys(worldId)
  return hasSaveByKeys(keys.primary, keys.temp)
}
