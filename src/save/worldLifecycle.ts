/**
 * 多世界存档底座 · 世界索引底层生命周期接口（W1-B 任务 5）
 *
 * 本模块职责：
 * - createWorldMeta：创建世界元信息（只写索引，不创建存档和遗产 key）
 * - listWorlds：列出世界（可包含软删）
 * - getWorldMeta：查询单个世界（允许查软删）
 * - updateWorldMeta：更新世界元信息（只允许改 name）
 * - setCurrentWorld：设置当前世界
 * - softDeleteWorld / restoreWorld：软删 / 恢复
 * - purgeWorld：永久删除（分阶段删除存档、遗产、索引，每步失败即停）
 *
 * 编排现有存储模块：
 *   worldStorage.ts         —— 世界索引读写
 *   worldSaveStorage.ts     —— deleteWorldSave（委托 saveStorage.deleteSaveByKeys）
 *   worldLegacyStorage.ts   —— deleteWorldLegacy（委托 saveStorage.deleteSaveByKeys）
 *
 * 禁止：
 * - 直接操作 localStorage、自行拼接存储 key。
 * - 重复实现世界索引校验、两步安全写入。
 * - 调用 loadLegacyProfile / saveLegacyProfile / settleLegacy。
 * - 调用旧单存档接口、创建初始 GameSave、创建默认 LegacyProfile。
 * - 修改 useGame / App / 接入 UI。
 */

import type { WorldMeta, WorldRegistry } from './worldTypes'
import { WORLD_REGISTRY_SCHEMA_VERSION } from './worldTypes'

import { loadWorldRegistry, saveWorldRegistry } from './worldStorage'
import { deleteWorldSave } from './worldSaveStorage'
import { deleteWorldLegacy } from './worldLegacyStorage'
import { assertValidWorldId } from './saveKeys'

// ---------------------------------------------------------------------------
// worldId 生成（私有；最大重试 5 次）
// ---------------------------------------------------------------------------

const MAX_WORLD_ID_RETRIES = 5

function generateWorldId(existingIds: Set<string>): string {
  for (let attempt = 0; attempt < MAX_WORLD_ID_RETRIES; attempt++) {
    const ts = Date.now().toString(36)
    const rand = Math.random().toString(36).slice(2, 8)
    const id = `w-${ts}-${rand}`
    assertValidWorldId(id)
    if (!existingIds.has(id)) return id
  }
  throw new Error('worldId 生成重试次数超限')
}

// ---------------------------------------------------------------------------
// 统一错误消息生成
// ---------------------------------------------------------------------------

function registryReadError(
  status: 'corrupted' | 'incompatible' | 'read_error',
): string {
  switch (status) {
    case 'corrupted':
      return '世界索引已损坏，无法读取'
    case 'incompatible':
      return '世界索引版本不兼容'
    case 'read_error':
      return '世界索引读取失败'
  }
}

function getValidRegistry():
  | { registry: WorldRegistry }
  | { error: string } {
  const loadResult = loadWorldRegistry()
  switch (loadResult.status) {
    case 'valid':
      return { registry: loadResult.data }
    case 'empty':
      return { error: '世界索引不存在，请先创建世界' }
    case 'corrupted':
    case 'incompatible':
    case 'read_error':
      return { error: registryReadError(loadResult.status) }
  }
}

// ---------------------------------------------------------------------------
// 5.1 createWorldMeta
// ---------------------------------------------------------------------------

export function createWorldMeta(
  name: string,
): { worldId: string } | { error: string } {
  // 运行时防御 name 类型（不依赖 TS 编译期）
  if (typeof name !== 'string') {
    return { error: 'name 必须是字符串' }
  }

  const loadResult = loadWorldRegistry()
  let registry: WorldRegistry

  if (loadResult.status === 'valid') {
    registry = loadResult.data
  } else if (loadResult.status === 'empty') {
    // 首次启动：内存中初始化空索引（不修改 loadWorldRegistry，只在本次写入时生效）
    registry = {
      schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
      currentWorldId: null,
      worlds: [],
    }
  } else {
    // corrupted / incompatible / read_error —— 一律返回 error，不覆盖
    return { error: registryReadError(loadResult.status) }
  }

  // 生成唯一 worldId（读取现有 worldId 列表做查重）
  const existingIds = new Set(registry.worlds.map((w) => w.worldId))
  let worldId: string
  try {
    worldId = generateWorldId(existingIds)
  } catch (e) {
    return {
      error: `worldId 生成失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  const now = Date.now()
  const newMeta: WorldMeta = {
    worldId,
    name,
    createdAt: now,
    updatedAt: now,
    lastPlayedAt: now,
    deletedAt: null,
  }

  // 创建新 registry 对象（不直接污染读取到的原对象）
  const newRegistry: WorldRegistry = {
    ...registry,
    worlds: [...registry.worlds, newMeta],
  }

  const writeResult = saveWorldRegistry(newRegistry)
  if (writeResult.status === 'error') {
    return { error: `索引写入失败：${writeResult.error}` }
  }

  // 只返回 worldId；存档 key 和遗产 key **未被创建**（本任务约束）
  return { worldId }
}

// ---------------------------------------------------------------------------
// 5.2 listWorlds
// ---------------------------------------------------------------------------

export function listWorlds(
  includeDeleted = false,
): { items: WorldMeta[] } | { error: string } {
  const result = getValidRegistry()
  if ('error' in result) return result

  // 不污染原数组
  const all = [...result.registry.worlds]
  const items = includeDeleted
    ? all
    : all.filter((w) => w.deletedAt === null)

  return { items }
}

// ---------------------------------------------------------------------------
// 5.3 getWorldMeta（允许查软删）
// ---------------------------------------------------------------------------

export function getWorldMeta(
  worldId: string,
): { meta: WorldMeta } | { error: string } {
  // 运行时防御：assertValidWorldId 会先做类型检查再做格式校验
  if (typeof worldId !== 'string') {
    return { error: 'worldId 必须是字符串' }
  }
  assertValidWorldId(worldId)
  const result = getValidRegistry()
  if ('error' in result) return result

  const meta = result.registry.worlds.find((w) => w.worldId === worldId)
  if (!meta) return { error: `世界 ${worldId} 不存在` }

  return { meta }
}

// ---------------------------------------------------------------------------
// 5.4 updateWorldMeta（只允许改 name，不允许改其他字段）
// ---------------------------------------------------------------------------

export function updateWorldMeta(
  worldId: string,
  patch: Partial<Pick<WorldMeta, 'name'>>,
): { ok: true } | { error: string } {
  assertValidWorldId(worldId)

  // 运行时防御 patch 本身
  if (
    patch === null ||
    typeof patch !== 'object' ||
    Array.isArray(patch)
  ) {
    return { error: 'patch 必须是合法对象' }
  }

  // 只允许 name 字段（防御传入额外字段）
  const allowedFields = new Set<string>(['name'])
  const extraFields = Object.keys(patch).filter((k) => !allowedFields.has(k))
  if (extraFields.length > 0) {
    return {
      error: `patch 不允许修改字段: ${extraFields.join(', ')}`,
    }
  }

  // 必须有有效的 name 更新
  if (Object.keys(patch).length === 0) {
    return { error: 'patch 不能为空，必须提供 name 更新' }
  }
  if (typeof patch.name !== 'string') {
    return { error: 'patch.name 必须是字符串' }
  }

  const result = getValidRegistry()
  if ('error' in result) return result
  const { registry } = result

  const idx = registry.worlds.findIndex((w) => w.worldId === worldId)
  if (idx === -1) {
    return { error: `世界 ${worldId} 不存在` }
  }

  // 不允许更新已软删除世界（软删世界不存在于活跃集合）
  const existing = registry.worlds[idx]
  if (existing.deletedAt !== null) {
    return { error: `世界 ${worldId} 已软删除，不能更新` }
  }

  const now = Date.now()
  const newWorlds = registry.worlds.map((w, i) =>
    i === idx
      ? {
          ...w,
          name: patch.name as string,
          updatedAt: now,
        }
      : w,
  )

  const writeResult = saveWorldRegistry({ ...registry, worlds: newWorlds })
  if (writeResult.status === 'error') {
    return { error: `索引写入失败：${writeResult.error}` }
  }

  return { ok: true }
}

// ---------------------------------------------------------------------------
// 5.5 setCurrentWorld
// ---------------------------------------------------------------------------

export function setCurrentWorld(
  worldId: string,
): { ok: true } | { error: string } {
  assertValidWorldId(worldId)

  const result = getValidRegistry()
  if ('error' in result) return result
  const { registry } = result

  const target = registry.worlds.find((w) => w.worldId === worldId)
  if (!target) return { error: `世界 ${worldId} 不存在` }
  if (target.deletedAt !== null) {
    return { error: `世界 ${worldId} 已软删除，不能设为当前` }
  }

  const writeResult = saveWorldRegistry({
    ...registry,
    currentWorldId: worldId,
  })
  if (writeResult.status === 'error') {
    return { error: `索引写入失败：${writeResult.error}` }
  }

  return { ok: true }
}

// ---------------------------------------------------------------------------
// 5.6 softDeleteWorld
// ---------------------------------------------------------------------------

export function softDeleteWorld(
  worldId: string,
): { ok: true } | { error: string } {
  assertValidWorldId(worldId)

  const result = getValidRegistry()
  if ('error' in result) return result
  const { registry } = result

  const idx = registry.worlds.findIndex((w) => w.worldId === worldId)
  if (idx === -1) return { error: `世界 ${worldId} 不存在` }

  const existing = registry.worlds[idx]
  if (existing.deletedAt !== null) {
    return { error: `世界 ${worldId} 已经是软删除状态` }
  }

  const now = Date.now()
  const newWorlds = registry.worlds.map((w, i) =>
    i === idx
      ? { ...w, deletedAt: now, updatedAt: now }
      : w,
  )

  let newCurrent = registry.currentWorldId
  if (newCurrent === worldId) {
    newCurrent = null
  }

  const writeResult = saveWorldRegistry({
    ...registry,
    currentWorldId: newCurrent,
    worlds: newWorlds,
  })
  if (writeResult.status === 'error') {
    return { error: `索引写入失败：${writeResult.error}` }
  }

  return { ok: true }
}

// ---------------------------------------------------------------------------
// 5.7 restoreWorld
// ---------------------------------------------------------------------------

export function restoreWorld(
  worldId: string,
): { ok: true } | { error: string } {
  assertValidWorldId(worldId)

  const result = getValidRegistry()
  if ('error' in result) return result
  const { registry } = result

  const idx = registry.worlds.findIndex((w) => w.worldId === worldId)
  if (idx === -1) return { error: `世界 ${worldId} 不存在` }

  const existing = registry.worlds[idx]
  if (existing.deletedAt === null) {
    return { error: `世界 ${worldId} 尚未软删除，无需恢复` }
  }

  const now = Date.now()
  const newWorlds = registry.worlds.map((w, i) =>
    i === idx
      ? { ...w, deletedAt: null, updatedAt: now }
      : w,
  )

  const writeResult = saveWorldRegistry({
    ...registry,
    worlds: newWorlds,
  })
  if (writeResult.status === 'error') {
    return { error: `索引写入失败：${writeResult.error}` }
  }

  // 不自动设置 currentWorldId
  return { ok: true }
}

// ---------------------------------------------------------------------------
// 5.8 purgeWorld（永久删除）
// ---------------------------------------------------------------------------

export type PurgeFailedAt =
  | 'registry_read'
  | 'lookup'
  | 'save'
  | 'legacy'
  | 'registry_write'

export type PurgeResult =
  | {
      ok: true
      purgedSteps: Array<'save' | 'legacy' | 'registry'>
    }
  | {
      ok: false
      failedAt: PurgeFailedAt
      purgedSteps: Array<'save' | 'legacy' | 'registry'>
    }

export function purgeWorld(worldId: string): PurgeResult {
  assertValidWorldId(worldId)

  // Step 0：读索引前置（失败 → 不触碰任何数据 key）
  const load0 = loadWorldRegistry()
  if (load0.status !== 'valid') {
    return { ok: false, failedAt: 'registry_read', purgedSteps: [] }
  }
  const registry0 = load0.data
  const idx0 = registry0.worlds.findIndex((w) => w.worldId === worldId)
  if (idx0 === -1) {
    return { ok: false, failedAt: 'lookup', purgedSteps: [] }
  }

  // Step 1：删存档
  const saveResult = deleteWorldSave(worldId)
  if (saveResult.status === 'error') {
    return { ok: false, failedAt: 'save', purgedSteps: [] }
  }

  // Step 2：删遗产
  const legacyResult = deleteWorldLegacy(worldId)
  if (legacyResult.status === 'error') {
    return { ok: false, failedAt: 'legacy', purgedSteps: ['save'] }
  }

  // Step 3：重新读索引（不使用 Step 0 的旧数据，避免陈旧引用）
  const load3 = loadWorldRegistry()
  if (load3.status !== 'valid') {
    return {
      ok: false,
      failedAt: 'registry_read',
      purgedSteps: ['save', 'legacy'],
    }
  }
  const registry3 = load3.data
  const idx3 = registry3.worlds.findIndex((w) => w.worldId === worldId)

  // 已经不存在（幂等：另一 purge 或并发已完成）→ 视为成功
  if (idx3 === -1) {
    return { ok: true, purgedSteps: ['save', 'legacy', 'registry'] }
  }

  // 移除条目
  const newWorlds = registry3.worlds.filter((_, i) => i !== idx3)
  const newCurrent =
    registry3.currentWorldId === worldId ? null : registry3.currentWorldId

  const writeResult = saveWorldRegistry({
    ...registry3,
    worlds: newWorlds,
    currentWorldId: newCurrent,
  })
  if (writeResult.status === 'error') {
    return {
      ok: false,
      failedAt: 'registry_write',
      purgedSteps: ['save', 'legacy'],
    }
  }

  return { ok: true, purgedSteps: ['save', 'legacy', 'registry'] }
}
