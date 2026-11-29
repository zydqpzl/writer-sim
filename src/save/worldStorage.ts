/**
 * 多世界存档底座 · 世界索引存储与校验（W1-B 任务 1 + 任务 2）
 *
 * 本模块职责：
 * - 世界索引纯结构校验（validateWorldRegistry）
 * - 世界索引反序列化 + schemaVersion 合法性/兼容性判定（deserializeWorldRegistry）
 * - 世界索引主/临时 key 加载及临时索引自愈（loadWorldRegistry）
 * - 世界索引两步安全写入（saveWorldRegistry）
 *
 * 严格对齐 saveStorage.ts loadSave / writeSave 的安全策略与 saveSerializer.ts
 * deserializeSave 的三层判定原则。
 *
 * 与现有模块的边界：
 * - 零 import 现有存档读写流程，不触碰 useGame / App / GameState / LegacyProfile。
 * - 不负责世界创建、切换、软删除、永久删除等生命周期接口（留待后续任务）。
 * - 不负责主动创建或重建索引；loadWorldRegistry 仅在主 empty/corrupted + 临时 valid
 *   时尝试临时→主自愈提升。
 */

import type {
  WorldRegistry,
  WorldRegistryLoadResult,
  WorldRegistryWriteResult,
} from './worldTypes'
import { WORLD_REGISTRY_SCHEMA_VERSION } from './worldTypes'
import { WORLD_REGISTRY_PRIMARY_KEY, WORLD_REGISTRY_TEMP_KEY } from './saveKeys'
import { assertValidWorldId } from './saveKeys'

// ---------------------------------------------------------------------------
// 本地 Storage 封装（复制 saveStorage.ts 私有函数的安全实现，避免导出私有函数）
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
// WorldMeta 结构校验辅助
// ---------------------------------------------------------------------------

function validateWorldMeta(
  value: unknown,
  pathPrefix: string,
): string[] {
  const errors: string[] = []
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    errors.push(`${pathPrefix}: 必须是普通对象`)
    return errors
  }
  const obj = value as Record<string, unknown>

  // worldId：必须通过 assertValidWorldId；此函数抛错，包在 try/catch 里
  if (typeof obj.worldId !== 'string') {
    errors.push(`${pathPrefix}.worldId: 必须是字符串`)
  } else {
    try {
      assertValidWorldId(obj.worldId)
    } catch (e) {
      errors.push(
        `${pathPrefix}.worldId: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  // name：必须是字符串（允许空串）
  if (typeof obj.name !== 'string') {
    errors.push(`${pathPrefix}.name: 必须是字符串`)
  }

  // createdAt / updatedAt / lastPlayedAt：非负有限 number
  const numberFields = ['createdAt', 'updatedAt', 'lastPlayedAt'] as const
  for (const f of numberFields) {
    const v = obj[f]
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      errors.push(`${pathPrefix}.${f}: 必须是非负的有限数字`)
    }
  }

  // deletedAt：有限 number（≥0）或 null
  if (obj.deletedAt !== null) {
    if (
      typeof obj.deletedAt !== 'number' ||
      !Number.isFinite(obj.deletedAt as number) ||
      (obj.deletedAt as number) < 0
    ) {
      errors.push(`${pathPrefix}.deletedAt: 必须是非负的有限数字或 null`)
    }
  }

  return errors
}

// ---------------------------------------------------------------------------
// 纯结构校验（只对兼容版本执行，不负责 schemaVersion 校验）
// ---------------------------------------------------------------------------

export interface ValidationResult {
  valid: boolean
  errors: string[]
}

export function validateWorldRegistry(value: unknown): ValidationResult {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { valid: false, errors: ['根: 必须是普通对象'] }
  }
  const obj = value as Record<string, unknown>
  const errors: string[] = []

  // currentWorldId
  if (obj.currentWorldId === null) {
    // 合法
  } else if (typeof obj.currentWorldId === 'string') {
    try {
      assertValidWorldId(obj.currentWorldId)
    } catch (e) {
      errors.push(
        `currentWorldId: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  } else {
    errors.push('currentWorldId: 必须是字符串或 null')
  }

  // worlds 数组
  if (!Array.isArray(obj.worlds)) {
    errors.push('worlds: 必须是数组')
    return { valid: errors.length === 0, errors }
  }

  // 每个 WorldMeta
  const worldIds = new Set<string>()
  for (let i = 0; i < obj.worlds.length; i++) {
    const item = obj.worlds[i]
    errors.push(...validateWorldMeta(item, `worlds[${i}]`))
    if (
      typeof item === 'object' &&
      item !== null &&
      'worldId' in item &&
      typeof (item as { worldId: unknown }).worldId === 'string'
    ) {
      const wid = (item as { worldId: string }).worldId
      if (worldIds.has(wid)) {
        errors.push(`worlds[${i}].worldId: 与其他条目重复 (${wid})`)
      } else {
        worldIds.add(wid)
      }
    }
  }

  // currentWorldId 若非 null，必须存在于 worlds 且未被软删
  if (typeof obj.currentWorldId === 'string') {
    const found = (obj.worlds as unknown[]).find(
      (w) =>
        w !== null &&
        typeof w === 'object' &&
        (w as { worldId?: unknown }).worldId === obj.currentWorldId,
    )
    if (!found) {
      errors.push(
        `currentWorldId: 指向的世界 ${obj.currentWorldId} 不存在`,
      )
    } else if (
      (found as { deletedAt?: unknown }).deletedAt !== null &&
      (found as { deletedAt?: unknown }).deletedAt !== undefined
    ) {
      errors.push(
        `currentWorldId: 指向已软删除的世界 ${obj.currentWorldId}`,
      )
    }
  }

  return { valid: errors.length === 0, errors }
}

// ---------------------------------------------------------------------------
// schemaVersion 版本兼容判定
// ---------------------------------------------------------------------------

export function isWorldRegistrySchemaVersionCompatible(
  version: number,
): boolean {
  return version === WORLD_REGISTRY_SCHEMA_VERSION
}

// ---------------------------------------------------------------------------
// 反序列化（三层判定：JSON → schemaVersion → 结构）
// ---------------------------------------------------------------------------

export function deserializeWorldRegistry(
  raw: string,
): WorldRegistryLoadResult {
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

  // 第 2 步：schemaVersion 合法性 + 兼容性
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    !('schemaVersion' in parsed)
  ) {
    return {
      status: 'corrupted',
      error: '世界索引缺少 schemaVersion 字段，格式不合法',
      raw,
    }
  }

  const rawVersion = (parsed as Record<string, unknown>).schemaVersion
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
  if (!isWorldRegistrySchemaVersionCompatible(schemaVersion)) {
    return {
      status: 'incompatible',
      error: `世界索引版本 ${schemaVersion} 不被当前版本支持`,
      schemaVersion,
    }
  }

  // 第 3 步：对兼容版本执行完整结构校验
  const validation = validateWorldRegistry(parsed)
  if (!validation.valid) {
    const msg = validation.errors.join('; ')
    return {
      status: 'corrupted',
      error: `世界索引结构校验失败 (${validation.errors.length} 个错误): ${msg}`,
      raw,
    }
  }

  return { status: 'valid', data: parsed as WorldRegistry }
}

// ---------------------------------------------------------------------------
// 世界索引只读加载（完整状态分支，对齐 loadSave）
// ---------------------------------------------------------------------------

/**
 * 加载世界索引（主/临时 key 完整状态分支）。
 *
 * 分支表（严格对齐 saveStorage.ts loadSave 注释表与实现）：
 *
 *  主 key 读取失败 → read_error（不读取临时 key）
 *  主 valid        → valid（不读取临时 key）
 *  主 incompatible → incompatible（不回退临时）
 *  主 corrupted    → 读取临时：
 *      临时 valid        → 临时提升为主（先写主成功才删临时），返回 valid
 *      临时 incompatible → corrupted（主损坏优先）
 *      临时 corrupted    → corrupted
 *      临时 empty        → corrupted（仅主损坏）
 *      临时 读取失败     → corrupted + 附带主损坏 error
 *  主 empty        → 读取临时：
 *      临时 valid        → 临时提升为主（先写主成功才删临时），返回 valid
 *      临时 incompatible → incompatible（仅临时不兼容）
 *      临时 corrupted    → corrupted
 *      临时 empty        → empty（无索引）
 *      临时 读取失败     → read_error
 *
 *  提升时序（与 loadSave L210-L214 一致）：
 *    1. writeRaw(主, 临时raw)
 *       成功 → removeKey(临时)
 *       失败 → 保留临时 key，返回临时 valid 数据（下次 load 可再次尝试提升）
 *    2. removeKey(临时)
 *       失败 → 不影响已成功写入的主索引；返回 valid（主已在）
 */
export function loadWorldRegistry(): WorldRegistryLoadResult {
  // 读取主 key（先做，若失败短路）
  const primaryResult = readRaw(WORLD_REGISTRY_PRIMARY_KEY)
  if (!primaryResult.ok) {
    return { status: 'read_error', error: primaryResult.error }
  }
  const primaryRaw = primaryResult.value

  // 主 key 存在 → 先解析判断状态
  let primaryStatus: 'valid' | 'corrupted' | 'incompatible' | 'empty' = 'empty'
  let primaryDesResult: WorldRegistryLoadResult | null = null

  if (primaryRaw !== null) {
    primaryDesResult = deserializeWorldRegistry(primaryRaw)
    primaryStatus = primaryDesResult.status as
      | 'valid'
      | 'corrupted'
      | 'incompatible'

    if (primaryStatus === 'valid') {
      return primaryDesResult // 主有效，直接返回
    }
    if (primaryStatus === 'incompatible') {
      return primaryDesResult // 主不兼容，直接返回不回退
    }
    // corrupted：继续尝试临时 key
  }

  // 主不存在或损坏 → 读临时 key
  const tempResult = readRaw(WORLD_REGISTRY_TEMP_KEY)
  if (!tempResult.ok) {
    // 临时 key 读取失败
    if (primaryDesResult && primaryDesResult.status === 'corrupted') {
      return {
        status: 'corrupted',
        error: `主索引损坏，且无法读取临时索引: ${primaryDesResult.error}`,
        raw: primaryRaw ?? undefined,
      }
    }
    // 主 empty + 临时读取失败
    return { status: 'read_error', error: tempResult.error }
  }
  const tempRaw = tempResult.value

  if (tempRaw === null) {
    // 临时 key 不存在
    if (primaryStatus === 'corrupted' && primaryDesResult) {
      return primaryDesResult // 主损坏、临时不存在 → 返回主损坏
    }
    return { status: 'empty' } // 都不存在
  }

  // 临时 key 有数据 → 解析
  const tempDesResult = deserializeWorldRegistry(tempRaw)

  if (tempDesResult.status === 'valid') {
    // 临时有效，将其提升为主索引
    // 安全保证：只有当主不存在或损坏时才走到这里，不会覆盖有效主索引
    const promoteErr = writeRaw(WORLD_REGISTRY_PRIMARY_KEY, tempRaw)
    if (!promoteErr) {
      // 主 key 写成功 → 尝试删除临时 key；删失败不影响主已写成功
      removeKey(WORLD_REGISTRY_TEMP_KEY)
    }
    // 主 key 写失败 → 临时 key 保留，返回临时 valid 数据
    // （下次 load 时主仍是 corrupted/empty，临时还是 valid，可再次尝试提升）
    return tempDesResult
  }

  if (tempDesResult.status === 'incompatible') {
    if (primaryStatus === 'corrupted') {
      // 主损坏 + 临时不兼容 → 报告 corrupted（主损坏优先）
      return {
        status: 'corrupted',
        error: '主索引损坏，临时索引版本不兼容',
        raw: primaryRaw ?? undefined,
      }
    }
    // 主不存在，只有临时不兼容 → 返回 incompatible
    return tempDesResult
  }

  // 临时损坏
  if (primaryStatus === 'corrupted') {
    return {
      status: 'corrupted',
      error: '主索引和临时索引均已损坏',
      raw: primaryRaw ?? undefined,
    }
  }

  // 主不存在，只有损坏的临时索引 → 返回 corrupted
  return {
    status: 'corrupted',
    error: '临时索引损坏',
    raw: tempRaw,
  }
}

// ---------------------------------------------------------------------------
// saveWorldRegistry 两步写入（任务 2）
//
// 严格复刻 saveStorage.ts writeSave 的安全策略：
//   Step 0：运行时结构校验 + schemaVersion 兼容确认（防御 TypeScript 编译期之外的异常）
//   Step 1：JSON 序列化
//   Step 2：写入临时 key —— 失败直接返回，主 key 不动
//   Step 3：回读临时 → 字符串比对 → deserializeWorldRegistry 验证 valid ——
//           任何一步失败都尝试清理临时 key，保证主 key 不受影响
//   Step 4：写入主 key —— 失败返回错误，**保留已验证的临时 key** 供下次 loadWorldRegistry 提升
//   Step 5：删除临时 key —— 失败不影响主已写成功；不检查返回值
// ---------------------------------------------------------------------------

/**
 * 写入世界索引（两步法）。
 *
 * 任何步骤失败都不会删除已有主索引。
 * 验证失败（步骤 3）时会清理临时 key，保证主索引不受影响。
 * 主索引写入失败（步骤 4）时**保留临时 key**，供下次 loadWorldRegistry 自愈提升。
 * 临时 key 删除失败（步骤 5）不影响主索引已成功写入这一事实，仍返回 success。
 */
export function saveWorldRegistry(
  registry: WorldRegistry,
): WorldRegistryWriteResult {
  // Step 0：运行时结构校验（防御 TypeScript 编译期之外的异常）
  // saveStorage.ts writeSave 也先调 validateGameSave；此处用 validateWorldRegistry
  // + schemaVersion 兼容检查双重保险，确保只有合法且兼容版本才能写入
  const validation = validateWorldRegistry(registry)
  if (!validation.valid) {
    const msg = validation.errors.join('；')
    return {
      status: 'error',
      error: `世界索引结构校验失败：${msg}`,
    }
  }
  // schemaVersion 兼容检查（运行时防御：绕过类型系统直接构造的对象可能版本不对）
  if (
    registry.schemaVersion !== WORLD_REGISTRY_SCHEMA_VERSION ||
    !isWorldRegistrySchemaVersionCompatible(registry.schemaVersion)
  ) {
    return {
      status: 'error',
      error: `世界索引 schemaVersion ${registry.schemaVersion} 不兼容当前版本`,
    }
  }

  // Step 1：序列化
  let serialized: string
  try {
    serialized = JSON.stringify(registry)
  } catch (e) {
    return {
      status: 'error',
      error: `序列化失败：${e instanceof Error ? e.message : String(e)}`,
    }
  }

  // Step 2：写入临时 key
  const tempWriteErr = writeRaw(WORLD_REGISTRY_TEMP_KEY, serialized)
  if (tempWriteErr) {
    // 临时写入失败，主索引不受影响
    return { status: 'error', error: `临时索引写入失败：${tempWriteErr}` }
  }

  // Step 3：回读临时 key + 验证（失败时清理临时 key）
  const tempReadResult = readRaw(WORLD_REGISTRY_TEMP_KEY)
  if (!tempReadResult.ok) {
    // 回读失败：尝试清理临时 key（不覆盖主要错误原因）
    removeKey(WORLD_REGISTRY_TEMP_KEY)
    return {
      status: 'error',
      error: `回读校验失败：${tempReadResult.error}`,
    }
  }
  const tempReadBack = tempReadResult.value
  if (tempReadBack === null) {
    // 写后即空，属于异常
    removeKey(WORLD_REGISTRY_TEMP_KEY)
    return { status: 'error', error: '回读校验失败：临时 key 为空' }
  }
  // 字符串比对（确保写入的数据和读回的数据完全一致）
  if (tempReadBack !== serialized) {
    removeKey(WORLD_REGISTRY_TEMP_KEY)
    return { status: 'error', error: '回读校验失败：数据不一致' }
  }
  // 反序列化验证（确保回读的数据确实是合法世界索引）
  const tempVerifyResult = deserializeWorldRegistry(tempReadBack)
  if (tempVerifyResult.status !== 'valid') {
    removeKey(WORLD_REGISTRY_TEMP_KEY)
    return {
      status: 'error',
      error: `回读校验失败：回读数据不合法 (${tempVerifyResult.status})`,
    }
  }

  // Step 4：写入主 key —— 只有临时 key 已验证有效才走到这里
  const primaryWriteErr = writeRaw(WORLD_REGISTRY_PRIMARY_KEY, serialized)
  if (primaryWriteErr) {
    // 主索引写入失败：保留已验证的临时 key（供下次 loadWorldRegistry 自愈提升）
    // 不得删除临时 key，不得主动破坏原有主索引
    return {
      status: 'error',
      error: `主索引写入失败：${primaryWriteErr}`,
    }
  }

  // Step 5：删除临时 key —— 主索引已成功写入，删临时失败不影响这一事实
  removeKey(WORLD_REGISTRY_TEMP_KEY)

  return { status: 'success' }
}
