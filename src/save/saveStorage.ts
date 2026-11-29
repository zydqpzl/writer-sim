/**
 * 存档 localStorage 安全读写
 *
 *  写入策略（两步法）：
 *  1. 先写入临时 key (SAVE_KEY_TEMP)
 *  2. 读取临时 key 并校验（确保写入成功且数据完整）
 *  3. 写入主 key (SAVE_KEY_PRIMARY)
 *  4. 删除临时 key
 *
 *  读取策略：
 *  1. 先尝试读主 key
 *  2. 如果主 key 不存在或损坏，尝试读临时 key（上次写入中断时的备份）
 *  3. 都失败返回 empty / corrupted / incompatible / read_error
 *
 *  注意：localStorage 不提供跨 key 原子事务，本模块尽量降低数据丢失风险，
 *        但不宣称实现了真正的原子提交。
 *
 *  W1-B 参数化改造：新增 checkKeyStatusByKeys / hasSaveByKeys / loadSaveByKeys /
 *  writeSaveByKeys / deleteSaveByKeys 五个参数化导出函数。现有 loadSave / writeSave /
 *  deleteSave / hasSave 改为委托调用，签名、返回类型与行为逐字不变。
 */

import type { GameSave, SaveLoadResult, SaveWriteResult } from './saveTypes'
import { SAVE_KEY_PRIMARY, SAVE_KEY_TEMP } from './saveTypes'
import { serializeSave, deserializeSave } from './saveSerializer'
import { validateGameSave } from './saveValidator'

/** key 状态五态（与 SaveLoadResult.status 对齐） */
export type KeyStatus =
  | 'valid'
  | 'corrupted'
  | 'incompatible'
  | 'empty'
  | 'read_error'

/** 检测 localStorage 读取是否可用
 *
 *  某些环境（隐私模式、SSR、浏览器禁用存储）下 localStorage 不可用。
 *  这里只测试读取能力。写入失败不等于读取也失败（例如配额已满但仍可读）。
 */
function canReadLocalStorage(): boolean {
  try {
    window.localStorage.getItem('__ls_read_test__')
    return true
  } catch {
    return false
  }
}

/** 检测 localStorage 写入是否可用
 *
 *  执行一次写入 + 删除测试。
 *  读取失败时写入一定也失败，所以先检查读取能力。
 *  使用带时间戳的唯一 key，避免与业务数据或并行测试冲突。
 */
function canWriteLocalStorage(): boolean {
  if (!canReadLocalStorage()) return false
  const testKey = `__ls_write_test_${Date.now()}_${Math.random().toString(36).slice(2, 8)}__`
  try {
    window.localStorage.setItem(testKey, '1')
    return true
  } catch {
    return false
  } finally {
    // 清理放在 finally 中，即使 setItem 成功但 removeItem 失败
    // （极罕见），也不会影响可用性判断本身
    try {
      window.localStorage.removeItem(testKey)
    } catch {
      // 清理失败不影响可用性判断结果
    }
  }
}

/** 对外导出的可用性检测（保留原函数名，用于 UI 层快速判断）
 *
 *  返回 true 表示读写均可用。
 *  内部读写函数不再依赖此函数做前置检查，而是各自独立处理异常。
 */
export function isLocalStorageAvailable(): boolean {
  return canWriteLocalStorage()
}

/** 从 localStorage 读取原始字符串
 *
 *  返回：
 *  - { ok: true, value: string | null } 成功，value 为 null 表示 key 不存在
 *  - { ok: false, error: string } 失败
 */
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

/** 写入原始字符串到 localStorage
 *
 *  返回 null 表示成功，否则返回错误信息。
 */
function writeRaw(key: string, value: string): string | null {
  try {
    window.localStorage.setItem(key, value)
    return null
  } catch (e) {
    return `写入失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** 删除指定 key */
function removeKey(key: string): string | null {
  try {
    window.localStorage.removeItem(key)
    return null
  } catch (e) {
    return `删除失败: ${e instanceof Error ? e.message : String(e)}`
  }
}

/** 检查某个 key 中的存档状态（只读，不修改存储）
 *
 *  返回：
 *  - 'valid'：该 key 下有有效存档
 *  - 'corrupted'：该 key 下有数据但已损坏
 *  - 'incompatible'：该 key 下有数据但版本不兼容
 *  - 'empty'：该 key 不存在
 *  - 'read_error'：读取失败
 */
function checkKeyStatus(key: string): KeyStatus {
  const rawResult = readRaw(key)
  if (!rawResult.ok) return 'read_error'
  if (rawResult.value === null) return 'empty'
  const desResult = deserializeSave(rawResult.value)
  return desResult.status as KeyStatus
}

// ---------------------------------------------------------------------------
// W1-B 参数化函数（五个）：保留所有安全语义，把常量 key 换成参数
// ---------------------------------------------------------------------------

/** 分别检查传入的主 key 和临时 key 的状态（只读、不修改存储）
 *
 *  两个 key 独立检查，互不影响。只做状态判定，不执行临时→主提升。
 */
export function checkKeyStatusByKeys(
  primaryKey: string,
  tempKey: string,
): { primary: KeyStatus; temp: KeyStatus } {
  return {
    primary: checkKeyStatus(primaryKey),
    temp: checkKeyStatus(tempKey),
  }
}

/** 只做有效性检查，不修改存储。必要时读取临时 key，但不写入、不删除、不提升临时 key。
 *
 *  严格复刻现有 hasSave 的主/临时检查顺序与状态分支：
 *   - 主 key valid → true；
 *   - 主 key incompatible / read_error → 一律 false（不回退）；
 *   - 主 key corrupted / empty → 才检查临时 key，仅返回临时检查结果。
 */
export function hasSaveByKeys(
  primaryKey: string,
  tempKey: string,
): boolean {
  const primaryStatus = checkKeyStatus(primaryKey)
  if (primaryStatus === 'valid') return true
  if (primaryStatus === 'incompatible') return false
  if (primaryStatus === 'read_error') return false
  // 主不存在或损坏 → 检查临时
  const tempStatus = checkKeyStatus(tempKey)
  return tempStatus === 'valid'
}

/** 加载指定主/临时 key 下的存档（完整复刻 loadSave 的 11 条状态分支）
 *
 *  提升时序（主 empty/corrupted + 临时 valid）：
 *    1. writeRaw(主, 临时raw) 成功 → removeKey(临时)
 *    2. writeRaw 失败 → 保留临时 key，返回临时 valid 数据
 *  与原 loadSave 逐字保持一致。
 */
export function loadSaveByKeys(
  primaryKey: string,
  tempKey: string,
): SaveLoadResult {
  // 读取失败直接返回，不做可用性预判断（读和写的可用性可能不同）
  const primaryResult = readRaw(primaryKey)
  if (!primaryResult.ok) {
    return { status: 'read_error', error: primaryResult.error }
  }
  const primaryRaw = primaryResult.value

  // 主存档存在 → 先解析并判断状态
  let primaryStatus: 'valid' | 'corrupted' | 'incompatible' | 'empty' = 'empty'
  let primaryDesResult: SaveLoadResult | null = null

  if (primaryRaw !== null) {
    primaryDesResult = deserializeSave(primaryRaw)
    primaryStatus = primaryDesResult.status as 'valid' | 'corrupted' | 'incompatible'

    if (primaryStatus === 'valid') {
      return primaryDesResult // 主存档有效，直接返回
    }
    if (primaryStatus === 'incompatible') {
      return primaryDesResult // 主存档版本不兼容，直接返回不回退
    }
    // corrupted：继续尝试临时 key
  }

  // 主存档不存在或损坏 → 尝试临时 key
  const tempResult = readRaw(tempKey)
  if (!tempResult.ok) {
    // 临时 key 读取失败
    if (primaryDesResult && primaryDesResult.status === 'corrupted') {
      return {
        status: 'corrupted',
        error: `主存档损坏，且无法读取临时存档: ${primaryDesResult.error}`,
        raw: primaryRaw ?? undefined,
      }
    }
    return { status: 'read_error', error: tempResult.error }
  }
  const tempRaw = tempResult.value

  if (tempRaw === null) {
    // 临时 key 不存在
    if (primaryStatus === 'corrupted' && primaryDesResult) {
      return primaryDesResult // 主存档损坏、临时不存在 → 返回主存档损坏
    }
    return { status: 'empty' } // 都不存在
  }

  // 临时 key 有数据 → 解析
  const tempDesResult = deserializeSave(tempRaw)

  if (tempDesResult.status === 'valid') {
    // 临时存档有效，将其提升为主存档
    // 安全保证：只有当主存档不存在或损坏时才会走到这里，
    //         不会用临时存档覆盖一个有效的主存档
    const promoteErr = writeRaw(primaryKey, tempRaw)
    if (!promoteErr) {
      removeKey(tempKey)
    }
    return tempDesResult
  }

  if (tempDesResult.status === 'incompatible') {
    if (primaryStatus === 'corrupted') {
      // 主存档损坏 + 临时存档不兼容 → 报告 corrupted（主存档优先级更高）
      // 不删除任何数据，两份原始内容都保留
      return {
        status: 'corrupted',
        error: '主存档损坏，临时存档版本不兼容',
        raw: primaryRaw ?? undefined,
      }
    }
    // 主存档不存在，只有临时不兼容 → 返回 incompatible
    return tempDesResult
  }

  // 临时存档损坏
  if (primaryStatus === 'corrupted') {
    return {
      status: 'corrupted',
      error: '主存档和临时存档均已损坏',
      raw: primaryRaw ?? undefined,
    }
  }

  // 主存档不存在，只有损坏的临时存档 → 返回 corrupted
  // 注意：即使可能是首次写入中断产生的碎片，也不应误判为空档，
  //      以免自动保存逻辑覆盖掉可能有价值的数据
  return {
    status: 'corrupted',
    error: '临时存档损坏',
    raw: tempRaw,
  }
}

/** 两步写入指定主/临时 key（完整复刻 writeSave 安全策略）
 *
 *  主 key 写入失败时**保留已验证的临时 key**，供下次 loadSave 提升。
 *  主 key 写入成功后删除临时 key；删失败不改变返回 success 行为。
 */
export function writeSaveByKeys(
  keys: { primary: string; temp: string },
  save: GameSave,
): SaveWriteResult {
  // 步骤 0：运行时结构校验（防御性检查）
  // TypeScript 在编译期保证类型，但运行时可能因 bug 或外部注入导致数据异常
  const validation = validateGameSave(save)
  if (!validation.valid) {
    const msg = validation.errors
      .map((e) => `${e.path}: ${e.message}`)
      .join('; ')
    return {
      status: 'error',
      error: `存档结构校验失败，拒绝写入: ${msg}`,
    }
  }

  // 步骤 1：序列化
  let serialized: string
  try {
    serialized = serializeSave(save)
  } catch (e) {
    return {
      status: 'error',
      error: `序列化失败: ${e instanceof Error ? e.message : String(e)}`,
    }
  }

  // 步骤 2：写入临时 key
  const tempWriteErr = writeRaw(keys.temp, serialized)
  if (tempWriteErr) {
    // 临时写入失败，主存档不受影响
    return { status: 'error', error: tempWriteErr }
  }

  // 步骤 3：回读校验
  // 3a. 确认能读回来
  const tempReadResult = readRaw(keys.temp)
  if (!tempReadResult.ok) {
    // 回读失败，尝试清理临时 key，主存档不受影响
    removeKey(keys.temp)
    return { status: 'error', error: `回读校验失败: ${tempReadResult.error}` }
  }
  const tempReadBack = tempReadResult.value
  if (tempReadBack === null) {
    removeKey(keys.temp)
    return { status: 'error', error: '回读校验失败：临时 key 为空' }
  }

  // 3b. 字符串比对（确保写入的数据和读回的数据完全一致）
  if (tempReadBack !== serialized) {
    removeKey(keys.temp)
    return { status: 'error', error: '回读校验失败：数据不一致' }
  }

  // 3c. 反序列化验证（确保回读的数据确实是合法存档）
  const tempVerifyResult = deserializeSave(tempReadBack)
  if (tempVerifyResult.status !== 'valid') {
    removeKey(keys.temp)
    return {
      status: 'error',
      error: `回读校验失败：回读数据不合法 (${tempVerifyResult.status})`,
    }
  }

  // 步骤 4：写入主 key
  const primaryWriteErr = writeRaw(keys.primary, serialized)
  if (primaryWriteErr) {
    // 主 key 写入失败，但临时 key 里有有效数据
    // 不删除临时 key，下次读取时会自动提升为主存档
    return { status: 'error', error: primaryWriteErr }
  }

  // 步骤 5：删除临时 key
  removeKey(keys.temp)

  return { status: 'success' }
}

/** 删除指定主/临时 key（先临时后主，第一步失败即停）
 *
 *  严格复刻 deleteSave 的错误消息格式（中文冒号）与返回类型 SaveWriteResult。
 *  临时 key 删除失败 → 返回 error，主 key 未触碰。
 *  主 key 删除失败 → 返回 error，临时已删。
 */
export function deleteSaveByKeys(
  keys: { primary: string; temp: string },
): SaveWriteResult {
  // 第一步：删除临时存档
  const tempError = removeKey(keys.temp)
  if (tempError) {
    return {
      status: 'error',
      error: `删除临时存档失败：${tempError}`,
    }
  }

  // 第二步：删除主存档
  const primaryError = removeKey(keys.primary)
  if (primaryError) {
    return {
      status: 'error',
      error: `删除主存档失败：${primaryError}`,
    }
  }

  return { status: 'success' }
}

// ---------------------------------------------------------------------------
// 现有公开函数：保留签名与行为，委托给参数化函数
// ---------------------------------------------------------------------------

/** 读取本局存档
 *
 *  委托给 loadSaveByKeys(SAVE_KEY_PRIMARY, SAVE_KEY_TEMP)。
 *  签名、返回类型、行为与 W1-B 改造前逐字保持一致。
 */
export function loadSave(): SaveLoadResult {
  return loadSaveByKeys(SAVE_KEY_PRIMARY, SAVE_KEY_TEMP)
}

/** 写入本局存档（两步法）
 *
 *  委托给 writeSaveByKeys({primary: SAVE_KEY_PRIMARY, temp: SAVE_KEY_TEMP}, save)。
 *  签名、返回类型、行为与 W1-B 改造前逐字保持一致。
 */
export function writeSave(save: GameSave): SaveWriteResult {
  return writeSaveByKeys(
    { primary: SAVE_KEY_PRIMARY, temp: SAVE_KEY_TEMP },
    save,
  )
}

/** 删除本局存档（先临时后主）
 *
 *  委托给 deleteSaveByKeys({primary: SAVE_KEY_PRIMARY, temp: SAVE_KEY_TEMP})。
 *  签名、返回类型、行为与 W1-B 改造前逐字保持一致。
 */
export function deleteSave(): SaveWriteResult {
  return deleteSaveByKeys({
    primary: SAVE_KEY_PRIMARY,
    temp: SAVE_KEY_TEMP,
  })
}

/** 检查是否存在可正常加载的有效存档
 *
 *  委托给 hasSaveByKeys(SAVE_KEY_PRIMARY, SAVE_KEY_TEMP)。
 *  签名、返回类型、行为与 W1-B 改造前逐字保持一致。
 */
export function hasSave(): boolean {
  return hasSaveByKeys(SAVE_KEY_PRIMARY, SAVE_KEY_TEMP)
}
