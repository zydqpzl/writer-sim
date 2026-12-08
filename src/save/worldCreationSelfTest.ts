/**
 * 多世界存档底座 · W1-D2 世界创建与恢复自测
 *
 *  用法：npx tsx src/save/worldCreationSelfTest.ts
 *
 * 覆盖：
 * - 正常创建（元信息 / 存档 / 遗产 / 当前世界 / 最终验证）；
 * - 各步骤写入失败与安全重试；
 * - primary 损坏后的回退与重写；
 * - 预期内容不一致时停止；
 * - temp-only 不标记 done；
 * - 进度记录写入/回读失败时不写世界数据；
 * - verified 崩溃窗口与 completed 清理失败；
 * - meta 失效阻塞、回退记录失败不修复；
 * - 重复/并发调用、归属不明新世界停止；
 * - 旧全局 key 不被触碰。
 */

import {
  OLD_LEGACY_KEY,
  OLD_SAVE_PRIMARY_KEY,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  worldSaveKeys,
} from './index'
import type { GameSave } from './saveTypes'
import type { WorldRegistry } from './worldTypes'
import { probeWorldRegistry, probeWorldSave, probeWorldLegacy } from './worldProbe'
import { createDefaultLegacyProfile } from '../data/legacy'
import {
  WORLD_CREATION_PROGRESS_KEY,
  resetWorldCreationRuntimeForTest,
  runWorldCreation,
  runWorldCreationAsync,
  validateWorldCreationProgress,
} from './worldCreation'
import type { WorldCreationProgress } from './worldCreation'

// ========================================================================
// MockLocalStorage（支持按 key / 条件注入失败）
// ========================================================================

type FinalFaultKind =
  | 'meta-remove'
  | 'save-corrupt'
  | 'save-empty'
  | 'save-empty-meta-missing'
  | 'save-mismatch'
  | 'save-temp-only'
  | 'legacy-corrupt'
  | 'legacy-empty'
  | 'legacy-mismatch'
  | 'legacy-temp-only'
  | 'registry-temp-only'
  | 'current-null'

class MockStorage implements Storage {
  private store = new Map<string, string>()
  setKeys: string[] = []
  removeKeys: string[] = []
  failSet: ((key: string, value: string) => boolean) | null = null
  failGet: ((key: string) => boolean) | null = null
  failRemove: ((key: string) => boolean) | null = null
  corruptSet: ((key: string, value: string) => string | null) | null = null
  /** 在 current 步骤持久化 done 后注入最终验证阶段故障 */
  finalFault: FinalFaultKind | null = null
  /** 在最终验证的第 N 次 registry primary 读取时注入不稳定 */
  registryReadFaultAt: number | null = null
  registryReadCount = 0
  registryFaultTriggeredAt: number | null = null
  faultApplied = false
  /** 故障注入后发生的写入（用于确认未执行修复写入） */
  postFaultSetKeys: string[] = []

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    if (this.failGet && this.failGet(key)) {
      throw new Error(`模拟读取 ${key} 失败`)
    }
    if (
      key === WORLD_REGISTRY_PRIMARY_KEY &&
      this.registryReadFaultAt !== null
    ) {
      this.registryReadCount++
      if (this.registryReadCount === this.registryReadFaultAt) {
        this.registryFaultTriggeredAt = this.registryReadCount
        const raw = this.store.get(key)
        if (raw !== undefined) {
          this.store.delete(key)
          this.store.set(WORLD_REGISTRY_TEMP_KEY, raw)
        }
        return null
      }
    }
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys())
    return index >= 0 && index < keys.length ? keys[index] : null
  }

  removeItem(key: string): void {
    if (this.failRemove && this.failRemove(key)) {
      throw new Error(`模拟删除 ${key} 失败`)
    }
    this.removeKeys.push(key)
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.failSet && this.failSet(key, value)) {
      throw new Error(`模拟写入 ${key} 失败`)
    }
    const actual =
      this.corruptSet && this.corruptSet(key, value) !== null
        ? (this.corruptSet(key, value) as string)
        : value
    this.setKeys.push(key)
    this.store.set(key, actual)

    if (this.faultApplied) {
      this.postFaultSetKeys.push(key)
    } else if (
      key === WORLD_CREATION_PROGRESS_KEY &&
      (this.finalFault !== null || this.registryReadFaultAt !== null) &&
      actual.includes('"current":"done"')
    ) {
      this.faultApplied = true
      this.postFaultSetKeys = []
      this.registryReadCount = 0
      if (this.finalFault) this.applyFinalFault(this.finalFault)
    }
  }

  private applyFinalFault(kind: FinalFaultKind): void {
    const keys = Array.from(this.store.keys())
    const savePrimary = keys.find(isSavePrimary)
    const saveTemp = keys.find((k) => k.endsWith('-save-v1.tmp'))
    const legacyPrimary = keys.find(isLegacyPrimary)
    const legacyTemp = keys.find((k) => k.endsWith('-legacy-v1.tmp'))

    const clearRegistry = () => {
      const raw = this.store.get(WORLD_REGISTRY_PRIMARY_KEY)
      if (!raw) return
      const registry = JSON.parse(raw) as Record<string, unknown>
      registry.worlds = []
      registry.currentWorldId = null
      this.store.set(WORLD_REGISTRY_PRIMARY_KEY, JSON.stringify(registry))
    }

    switch (kind) {
      case 'meta-remove':
        clearRegistry()
        break
      case 'save-corrupt':
        if (savePrimary) this.store.set(savePrimary, '{broken-save')
        break
      case 'save-empty':
        if (savePrimary) this.store.delete(savePrimary)
        if (saveTemp) this.store.delete(saveTemp)
        break
      case 'save-empty-meta-missing':
        if (savePrimary) this.store.delete(savePrimary)
        if (saveTemp) this.store.delete(saveTemp)
        clearRegistry()
        break
      case 'save-mismatch': {
        if (!savePrimary) break
        const raw = this.store.get(savePrimary) as string
        const parsed = JSON.parse(raw) as GameSave
        parsed.savedAt = parsed.savedAt + 1
        this.store.set(savePrimary, JSON.stringify(parsed))
        break
      }
      case 'save-temp-only': {
        if (!savePrimary) break
        const raw = this.store.get(savePrimary) as string
        this.store.delete(savePrimary)
        this.store.set(
          saveTemp ?? `${savePrimary}.tmp`,
          raw,
        )
        break
      }
      case 'legacy-corrupt':
        if (legacyPrimary) this.store.set(legacyPrimary, '{broken-legacy')
        break
      case 'legacy-empty':
        if (legacyPrimary) this.store.delete(legacyPrimary)
        if (legacyTemp) this.store.delete(legacyTemp)
        break
      case 'legacy-mismatch': {
        if (!legacyPrimary) break
        const raw = this.store.get(legacyPrimary) as string
        const envelope = JSON.parse(raw) as {
          profile: { totalLegacyPoints: number }
        }
        envelope.profile.totalLegacyPoints += 1
        this.store.set(legacyPrimary, JSON.stringify(envelope))
        break
      }
      case 'legacy-temp-only': {
        if (!legacyPrimary) break
        const raw = this.store.get(legacyPrimary) as string
        this.store.delete(legacyPrimary)
        this.store.set(
          legacyTemp ?? `${legacyPrimary}.tmp`,
          raw,
        )
        break
      }
      case 'registry-temp-only': {
        const raw = this.store.get(WORLD_REGISTRY_PRIMARY_KEY)
        if (!raw) break
        this.store.delete(WORLD_REGISTRY_PRIMARY_KEY)
        this.store.set(WORLD_REGISTRY_TEMP_KEY, raw)
        break
      }
      case 'current-null': {
        const raw = this.store.get(WORLD_REGISTRY_PRIMARY_KEY)
        if (!raw) break
        const registry = JSON.parse(raw) as Record<string, unknown>
        registry.currentWorldId = null
        this.store.set(WORLD_REGISTRY_PRIMARY_KEY, JSON.stringify(registry))
        break
      }
      default:
        break
    }
  }

  _setRaw(key: string, value: string): void {
    this.store.set(key, value)
  }

  _getRaw(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }

  _dump(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of this.store.entries()) out[k] = v
    return out
  }

  _resetCounters(): void {
    this.setKeys = []
    this.removeKeys = []
  }
}

let mock = new MockStorage()

function useMock(): MockStorage {
  mock = new MockStorage()
  ;(globalThis as Record<string, unknown>).window = {
    get localStorage() {
      return mock
    },
  }
  ;(globalThis as Record<string, unknown>).localStorage = mock
  resetWorldCreationRuntimeForTest()
  return mock
}

// ========================================================================
// 断言工具
// ========================================================================

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}`)
  }
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

function readProgress(): WorldCreationProgress | null {
  const raw = mock._getRaw(WORLD_CREATION_PROGRESS_KEY)
  if (raw === null) return null
  return JSON.parse(raw) as WorldCreationProgress
}

function registryPrimary(): WorldRegistry | null {
  const probe = probeWorldRegistry()
  return probe.status === 'valid' ? probe.data : null
}

function countWorlds(): number {
  return registryPrimary()?.worlds.length ?? -1
}

/** 世界数据 key 判定（worldId 由 createWorldMeta 内部生成，测试不预设） */
const isSavePrimary = (key: string): boolean =>
  key.startsWith('freelancer-survival-world-') && key.endsWith('-save-v1')
const isLegacyPrimary = (key: string): boolean =>
  key.startsWith('freelancer-survival-world-') && key.endsWith('-legacy-v1')

// ========================================================================
// 场景
// ========================================================================

function testHappyPath(): void {
  section('S1 正常创建')
  useMock()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, '{"old":"save"}')
  mock._setRaw(OLD_LEGACY_KEY, '{"old":"legacy"}')
  const oldDump = mock._dump()

  const result = runWorldCreation({ worldName: '测试世界' })
  assert(result.status === 'created', '创建返回 created')
  if (result.status !== 'created') return
  assert(result.resumed === false, '首次创建不是恢复')
  assert(result.cleanup === 'deleted', '成功清理进度记录')

  const progress = readProgress()
  assert(progress === null, '进度记录已删除')

  const registry = registryPrimary()
  assert(registry !== null, '索引 primary 有效')
  assert(registry?.worlds.length === 1, '只产生一个世界')
  assert(registry?.currentWorldId === result.worldId, '当前世界指向新世界')
  const meta = registry?.worlds[0]
  assert(meta?.name === '测试世界', '元信息名称正确')
  assert(meta?.deletedAt === null, '元信息未软删')

  const saveProbe = probeWorldSave(result.worldId)
  assert(
    saveProbe.status === 'valid' &&
      saveProbe.source === 'primary' &&
      saveProbe.needsPromotion === false,
    '存档 primary 稳定有效',
  )
  if (saveProbe.status === 'valid') {
    const save = saveProbe.data as GameSave
    assert(typeof save.runId === 'string' && save.runId.length > 0, '存档含 runId')
    assert(Array.isArray(save.logs) && save.logs.length >= 1, '存档含初始日志')
    assert(save.state.day === 1, '初始日期为第 1 天')
  }

  const legacyProbe = probeWorldLegacy(result.worldId)
  assert(
    legacyProbe.status === 'valid' &&
      legacyProbe.source === 'primary' &&
      legacyProbe.needsPromotion === false,
    '遗产 primary 稳定有效',
  )
  if (legacyProbe.status === 'valid') {
    assert(
      JSON.stringify(legacyProbe.data) ===
        JSON.stringify(createDefaultLegacyProfile()),
      '新世界使用全新默认遗产',
    )
  }

  for (const [key, value] of Object.entries(oldDump)) {
    assert(mock._getRaw(key) === value, `旧 key 未被修改: ${key}`)
  }
  assert(
    !mock.setKeys.includes(OLD_SAVE_PRIMARY_KEY) &&
      !mock.setKeys.includes(OLD_LEGACY_KEY),
    '未写入旧全局 key',
  )

  const second = runWorldCreation()
  assert(second.status === 'blocked', '重复调用返回 blocked')
  assert(
    second.status === 'blocked' && second.code === 'worlds_exist',
    '重复调用不创建第二个世界',
  )
  assert(countWorlds() === 1, '世界数量仍为 1')
}

function testMetaWriteFailure(): void {
  section('S2 元信息创建失败（无残留，可安全重试）')
  useMock()
  mock.failSet = (key) => key === WORLD_REGISTRY_TEMP_KEY

  const first = runWorldCreation()
  assert(first.status === 'blocked', '元信息创建失败返回 blocked')
  assert(
    first.status === 'blocked' && first.code === 'meta_failed',
    '错误码为 meta_failed',
  )
  const progress = readProgress()
  assert(progress !== null, '进度记录保留现场')
  assert(progress?.targetWorldId === null, 'targetWorldId 未写入')
  assert(
    (progress?.saveExpectedSerialized.length ?? 0) > 0,
    '完整预期存档已保留',
  )
  assert(
    (progress?.legacyExpectedProfileJson.length ?? 0) > 0,
    '完整预期遗产已保留',
  )
  assert(
    mock._getRaw(worldSaveKeys('w-placeholder').primary) === null,
    '未写入任何世界存档',
  )

  mock.failSet = null
  const second = runWorldCreation()
  assert(second.status === 'created', '清除故障后可安全重试成功')
  assert(countWorlds() === 1, '重试后仅一个世界')
}

function testSaveWriteFailure(): void {
  section('S3 存档写入失败与 temp-only 恢复')
  useMock()
  mock.failSet = (key, value) => isSavePrimary(key) && value.includes('"runId"')

  const first = runWorldCreation()
  assert(first.status === 'blocked', '存档写入失败返回 blocked')
  assert(
    first.status === 'blocked' && first.code === 'save_write_failed',
    '错误码为 save_write_failed',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(typeof wid === 'string', '目标 worldId 已记录')
  assert(record?.steps.meta === 'done', 'meta 已独立验证')
  assert(record?.steps.save === 'pending', '存档步骤未标记 done')
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === null,
    '存档 primary 不存在',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).temp) !== null,
    '存档 temp 仍保留',
  )
  assert(countWorlds() === 1, '世界元信息只创建一次')

  mock.failSet = null
  const second = runWorldCreation()
  assert(second.status === 'created', 'temp-only 数据可恢复为 primary')
  const saveProbe = probeWorldSave(wid)
  assert(
    saveProbe.status === 'valid' &&
      saveProbe.source === 'primary' &&
      !saveProbe.needsPromotion,
    '恢复后存档 primary 稳定有效',
  )
  assert(countWorlds() === 1, '恢复过程未创建第二个世界')
}

function testLegacyWriteFailure(): void {
  section('S4 遗产写入失败')
  useMock()
  mock.failSet = (key) => isLegacyPrimary(key)

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'legacy_write_failed',
    '遗产写入失败被识别',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(record?.steps.save === 'done', '存档已完成')
  assert(record?.steps.legacy === 'pending', '遗产未标记 done')

  mock.failSet = null
  const second = runWorldCreation()
  assert(second.status === 'created', '重试完成创建')
  const legacyProbe = probeWorldLegacy(wid)
  assert(
    legacyProbe.status === 'valid' && legacyProbe.source === 'primary',
    '遗产 primary 有效',
  )
}

function testCurrentSetFailure(): void {
  section('S5 设置当前世界失败')
  useMock()
  let registryWrites = 0
  mock.failSet = (key) => {
    if (key !== WORLD_REGISTRY_PRIMARY_KEY) return false
    registryWrites++
    return registryWrites === 2
  }

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'current_failed',
    '设置当前世界失败被识别',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(record?.steps.legacy === 'done', '数据步骤均已完成')
  assert(record?.steps.current === 'pending', 'current 未标记 done')
  const registry = registryPrimary()
  assert(registry?.worlds.length === 1, '世界数据完整')
  assert(registry?.currentWorldId === null, '当前世界仍未设置')

  mock.failSet = null
  const second = runWorldCreation()
  assert(second.status === 'created', '重试设置当前世界成功')
  assert(registryPrimary()?.currentWorldId === wid, '当前世界指向目标')
}

function testWriteSuccessButProbeFails(): void {
  section('S6 写入成功但独立探测失败')
  useMock()
  mock.corruptSet = (key, value) => {
    if (isSavePrimary(key) && value.includes('"runId"')) {
      return '{"schemaVersion":1,"broken":true}'
    }
    return null
  }

  const result = runWorldCreation()
  assert(
    result.status === 'blocked' && result.code === 'save_write_failed',
    '写入返回成功但探测失败时阻塞',
  )
  const record = readProgress()
  assert(record?.steps.save === 'pending', '存档步骤未被提前标记 done')
  assert(record?.error !== undefined, '记录中保留明确错误')
}

function testCorruptedSaveRecovery(): void {
  section('S7 存档 primary 损坏后的安全恢复')
  useMock()
  mock.failSet = (key) => isLegacyPrimary(key)

  const first = runWorldCreation()
  assert(first.status === 'blocked', '先制造遗产失败现场')
  mock.failSet = null
  const wid = readProgress()?.targetWorldId as string

  mock._setRaw(worldSaveKeys(wid).primary, '{broken-save')
  mock._resetCounters()

  const second = runWorldCreation()
  assert(second.status === 'created', '损坏存档使用完整预期数据恢复')
  const saveProbe = probeWorldSave(wid)
  assert(
    saveProbe.status === 'valid' && saveProbe.source === 'primary',
    '恢复后存档 primary 有效',
  )
  assert(countWorlds() === 1, '未产生重复世界')
}

function testMismatchStops(): void {
  section('S8 有效数据与预期不一致时停止')
  useMock()
  mock.failSet = (key) => isLegacyPrimary(key)

  runWorldCreation()
  mock.failSet = null
  const wid = readProgress()?.targetWorldId as string

  const primaryKey = worldSaveKeys(wid).primary
  const raw = mock._getRaw(primaryKey) as string
  const parsed = JSON.parse(raw) as GameSave
  parsed.savedAt = parsed.savedAt + 1
  const foreign = JSON.stringify(parsed)
  mock._setRaw(primaryKey, foreign)
  mock._resetCounters()

  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'save_mismatch',
    '内容不一致时停止',
  )
  assert(mock._getRaw(primaryKey) === foreign, '未覆盖现有有效数据')
  assert(
    !mock.setKeys.includes(primaryKey),
    '未对不一致的 primary 执行写入',
  )
}

function testProgressWriteFailure(): void {
  section('S10 进度记录写入/回读失败')
  useMock()
  mock.failSet = (key) => key === WORLD_CREATION_PROGRESS_KEY

  const result = runWorldCreation()
  assert(
    result.status === 'blocked' && result.code === 'progress_write_failed',
    '进度记录写入失败时阻塞',
  )
  assert(probeWorldRegistry().status === 'empty', '未创建世界索引')
  assert(
    !mock.setKeys.some((k) => isSavePrimary(k) || isLegacyPrimary(k)),
    '未写入任何世界数据',
  )

  useMock()
  mock.corruptSet = (key, value) =>
    key === WORLD_CREATION_PROGRESS_KEY ? `${value} ` : null
  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'progress_write_failed',
    '进度回读不一致时阻塞',
  )
  assert(probeWorldRegistry().status === 'empty', '回读失败时零世界写入')
}

function testVerifiedCrashWindow(): void {
  section('S11 verified done 但 status in_progress')
  useMock()
  mock.failSet = (key, value) =>
    key === WORLD_CREATION_PROGRESS_KEY &&
    value.includes('"status":"completed"')

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'completed_write_failed',
    'completed 写入失败被识别',
  )
  const record = readProgress()
  assert(record?.status === 'in_progress', '记录仍为 in_progress')
  assert(record?.steps.verified === 'done', 'verified 已持久化为 done')
  assert(record?.completedAt === undefined, 'completedAt 尚未写入')
  assert(countWorlds() === 1, '世界数据已完整')

  mock.failSet = null
  const second = runWorldCreation()
  assert(second.status === 'created', '恢复后补写 completed 成功')
  assert(readProgress() === null, '进度记录已清理')
  assert(countWorlds() === 1, '未重新创建世界')
}

function testCleanupFailure(): void {
  section('S12 completed 清理失败')
  useMock()
  mock.failRemove = (key) => key === WORLD_CREATION_PROGRESS_KEY

  const first = runWorldCreation()
  assert(first.status === 'created', '创建成功')
  assert(
    first.status === 'created' && first.cleanup === 'kept',
    '清理失败时保留记录',
  )
  const record = readProgress()
  assert(record?.status === 'completed', '记录为 completed')
  assert(record?.steps.verified === 'done', '记录中 verified 为 done')
  const saveBefore = mock._getRaw(
    worldSaveKeys(record?.targetWorldId as string).primary,
  )

  mock.failRemove = null
  mock._resetCounters()
  const second = runWorldCreation()
  assert(second.status === 'created', '重试清理返回 created')
  assert(readProgress() === null, '仅重试清理，不重建世界')
  assert(
    mock._getRaw(worldSaveKeys(record?.targetWorldId as string).primary) ===
      saveBefore,
    'completed 记录不重写世界数据',
  )
  assert(countWorlds() === 1, '世界数量不变')
}

function testMetaInvalidBlocks(): void {
  section('S13 meta 失效时阻塞且不重建')
  useMock()
  mock.failSet = (key) => isSavePrimary(key)

  const first = runWorldCreation()
  assert(first.status === 'blocked', '先制造存档失败现场')
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(typeof wid === 'string', '目标世界已记录')
  mock.failSet = null

  // 手动移除世界元信息（模拟 meta 失效），保留存档/遗产现场
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify({
      schemaVersion: 1,
      currentWorldId: null,
      worlds: [],
    }),
  )

  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'meta_invalid',
    'meta 失效时阻塞',
  )
  const after = readProgress()
  assert(after?.steps.meta === 'pending', 'meta 步骤已回退')
  assert(after?.error !== undefined, '记录保留阻塞错误')
  assert(
    (after?.saveExpectedSerialized.length ?? 0) > 0,
    '完整预期数据仍保留',
  )
  assert(countWorlds() === 0, '未自动重新创建世界')

  const third = runWorldCreation()
  assert(
    third.status === 'blocked' && third.code === 'meta_invalid',
    '后续启动仍不自动重建 meta',
  )
}

function testRollbackPersistFailure(): void {
  section('S14 回退记录写入失败时不修复')
  useMock()
  mock.failSet = (key) => isLegacyPrimary(key)

  runWorldCreation()
  mock.failSet = null
  const wid = readProgress()?.targetWorldId as string

  const saveKey = worldSaveKeys(wid).primary
  mock._setRaw(saveKey, '{broken-save')
  mock._resetCounters()
  mock.failSet = (key) => key === WORLD_CREATION_PROGRESS_KEY

  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'progress_write_failed',
    '回退记录写入失败时阻塞',
  )
  assert(mock._getRaw(saveKey) === '{broken-save', '未执行任何修复写入')
  assert(!mock.setKeys.includes(saveKey), '未写入存档 primary')
}

function testAmbiguousWorld(): void {
  section('S16 targetWorldId 未记录但索引出现新世界')
  useMock()
  mock.failSet = (key, value) =>
    key === WORLD_CREATION_PROGRESS_KEY &&
    value.includes('"targetWorldId":"w-')

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'progress_write_failed',
    '目标 ID 持久化失败',
  )
  assert(countWorlds() === 1, '索引中已出现一个世界')
  const record = readProgress()
  assert(record?.targetWorldId === null, '记录的 targetWorldId 仍为空')

  mock.failSet = null
  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'ambiguous_world',
    '无法确认归属时停止自动恢复',
  )
  assert(countWorlds() === 1, '未自动认领或创建第二个世界')
}

function testInvalidProgress(): void {
  section('S17 非法进度记录')
  useMock()
  mock._setRaw(WORLD_CREATION_PROGRESS_KEY, '{not-json')

  const result = runWorldCreation()
  assert(
    result.status === 'blocked' && result.code === 'progress_invalid',
    '非法记录导致阻塞',
  )
  assert(probeWorldRegistry().status === 'empty', '非法记录时不创建世界')

  const validation = validateWorldCreationProgress({})
  assert(!validation.valid, '字段校验可识别非法记录')
}

async function testConcurrency(): Promise<void> {
  section('S15 重复与并发调用')
  useMock()
  const p1 = runWorldCreationAsync()
  const p2 = runWorldCreationAsync()
  assert(p1 === p2, '并发调用共享同一 in-flight Promise')
  const [r1, r2] = await Promise.all([p1, p2])
  assert(r1.status === 'created' && r2.status === 'created', '并发结果均为 created')
  assert(countWorlds() === 1, '并发调用只创建一个世界')
}

// ========================================================================
// 最终验证阶段故障专项（current 已 done 后注入）
// ========================================================================

function allStepsPending(record: WorldCreationProgress | null): boolean {
  return (
    record?.steps.meta === 'pending' &&
    record.steps.save === 'pending' &&
    record.steps.legacy === 'pending' &&
    record.steps.current === 'pending' &&
    record.steps.verified === 'pending'
  )
}

function testFinalMetaRemoved(): void {
  section('F1 最终验证时 meta 失效')
  useMock()
  mock.finalFault = 'meta-remove'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'meta_invalid',
    '返回 meta_invalid',
  )
  const record = readProgress()
  assert(allStepsPending(record), '五个步骤全部回退为 pending')
  assert(record?.targetWorldId !== null, '保留 targetWorldId')
  assert(record?.expectedMeta !== null, '保留 expectedMeta')
  assert(
    (record?.saveExpectedSerialized.length ?? 0) > 0 &&
      (record?.legacyExpectedProfileJson.length ?? 0) > 0,
    '保留完整预期数据',
  )
  assert(record?.error !== undefined, '持久化阻断错误')
  assert(countWorlds() === 0, '未重新创建 meta 世界')
  assert(
    !mock.postFaultSetKeys.some((k) => isSavePrimary(k) || isLegacyPrimary(k)),
    '回滚后未写入世界数据',
  )

  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'meta_invalid',
    '后续启动仍不自动重建 meta',
  )
  assert(countWorlds() === 0, '仍无世界被创建')
}

function testFinalSaveCorrupted(): void {
  section('F2 最终验证时 save primary corrupted')
  useMock()
  mock.finalFault = 'save-corrupt'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'save_corrupted',
    '返回 save_corrupted',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(record?.steps.meta === 'done', 'meta 保持 done')
  assert(
    record?.steps.save === 'pending' &&
      record?.steps.legacy === 'pending' &&
      record?.steps.current === 'pending' &&
      record?.steps.verified === 'pending',
    'save 及下游全部回退',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === '{broken-save',
    '损坏数据保留现场',
  )
  assert(
    !mock.postFaultSetKeys.some(isSavePrimary),
    '回滚后未立即重写存档',
  )

  mock.finalFault = null
  const second = runWorldCreation()
  assert(second.status === 'created', '符合条件时可用完整预期数据恢复')
  const probe = probeWorldSave(wid)
  assert(
    probe.status === 'valid' && probe.source === 'primary',
    '恢复后存档 primary 有效',
  )
  assert(countWorlds() === 1, '恢复未产生重复世界')
}

function testFinalSaveEmpty(): void {
  section('F3 最终验证时 save primary empty')
  useMock()
  mock.finalFault = 'save-empty'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'save_empty',
    '符合条件时识别为 save_empty',
  )
  const wid = readProgress()?.targetWorldId as string
  assert(
    readProgress()?.steps.save === 'pending',
    'save 及下游回退',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === null,
    '空存档保留现场',
  )
  assert(!mock.postFaultSetKeys.some(isSavePrimary), '回滚后未立即重写')

  mock.finalFault = null
  const second = runWorldCreation()
  assert(second.status === 'created', '恢复写入完整预期存档')
  assert(
    probeWorldSave(wid).status === 'valid',
    '恢复后存档有效',
  )
}

function testFinalSaveEmptyMetaMissing(): void {
  section('F3b 最终验证时 save 为空且 meta 失效（不符合恢复条件）')
  useMock()
  mock.finalFault = 'save-empty-meta-missing'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'meta_invalid',
    '优先按 meta 失效处理',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(allStepsPending(record), '五个步骤全部回退')
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === null,
    '不符合条件时未恢复存档',
  )
  assert(
    !mock.postFaultSetKeys.some(isSavePrimary),
    '未执行存档恢复写入',
  )
}

function testFinalLegacyCorrupted(): void {
  section('F4 最终验证时 legacy primary corrupted')
  useMock()
  mock.finalFault = 'legacy-corrupt'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'legacy_corrupted',
    '返回 legacy_corrupted',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(record?.steps.save === 'done', 'save 保持 done')
  assert(
    record?.steps.legacy === 'pending' &&
      record?.steps.current === 'pending' &&
      record?.steps.verified === 'pending',
    'legacy 及下游回退',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).legacy) === '{broken-legacy',
    '损坏遗产保留现场',
  )
  assert(!mock.postFaultSetKeys.some(isLegacyPrimary), '回滚后未立即重写')

  mock.finalFault = null
  const second = runWorldCreation()
  assert(second.status === 'created', '符合条件时可用完整预期数据恢复')
  assert(
    probeWorldLegacy(wid).status === 'valid',
    '恢复后遗产有效',
  )
}

function testFinalLegacyEmpty(): void {
  section('F5 最终验证时 legacy primary empty')
  useMock()
  mock.finalFault = 'legacy-empty'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'legacy_empty',
    '识别为 legacy_empty',
  )
  const wid = readProgress()?.targetWorldId as string
  assert(readProgress()?.steps.legacy === 'pending', 'legacy 及下游回退')
  assert(mock._getRaw(worldSaveKeys(wid).legacy) === null, '空遗产保留现场')
  assert(!mock.postFaultSetKeys.some(isLegacyPrimary), '回滚后未立即重写')

  mock.finalFault = null
  const second = runWorldCreation()
  assert(second.status === 'created', '恢复写入完整预期遗产')
  assert(probeWorldLegacy(wid).status === 'valid', '恢复后遗产有效')
}

function testFinalLegacyEmptyMetaMissing(): void {
  section('F5b 最终验证时 legacy 为空且 meta 失效（不符合恢复条件）')
  useMock()
  mock.finalFault = 'legacy-empty'
  // 先注入遗产为空，再移除 meta，验证 meta 优先阻断
  mock.failSet = null

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'legacy_empty',
    '先得到 legacy_empty 现场',
  )
  mock.finalFault = null
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(mock._getRaw(worldSaveKeys(wid).legacy) === null, '遗产仍为空')

  // 移除 meta，模拟不符合恢复条件
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify({ schemaVersion: 1, currentWorldId: null, worlds: [] }),
  )
  mock._resetCounters()
  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'meta_invalid',
    'meta 失效阻断恢复',
  )
  assert(
    !mock.setKeys.some(isLegacyPrimary),
    '未执行遗产恢复写入',
  )
  assert(countWorlds() === 0, '未重新创建世界')
}

function testFinalSaveMismatch(): void {
  section('F6 最终验证时 save 有效但不匹配')
  useMock()
  mock.finalFault = 'save-mismatch'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'save_mismatch',
    '返回 save_mismatch',
  )
  const wid = readProgress()?.targetWorldId as string
  const stored = mock._getRaw(worldSaveKeys(wid).primary) as string
  assert(stored.length > 0, '不匹配数据保留')
  assert(!mock.postFaultSetKeys.some(isSavePrimary), '未覆盖不匹配数据')

  mock.finalFault = null
  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'save_mismatch',
    '后续运行仍停止',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === stored,
    '原数据保持不变',
  )
}

function testFinalLegacyMismatch(): void {
  section('F7 最终验证时 legacy 有效但不匹配')
  useMock()
  mock.finalFault = 'legacy-mismatch'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'legacy_mismatch',
    '返回 legacy_mismatch',
  )
  const wid = readProgress()?.targetWorldId as string
  const stored = mock._getRaw(worldSaveKeys(wid).legacy) as string
  assert(stored.length > 0, '不匹配遗产保留')
  assert(!mock.postFaultSetKeys.some(isLegacyPrimary), '未覆盖不匹配遗产')

  mock.finalFault = null
  const second = runWorldCreation()
  assert(
    second.status === 'blocked' && second.code === 'legacy_mismatch',
    '后续运行仍停止',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).legacy) === stored,
    '原遗产保持不变',
  )
}

function testFinalTempOnly(): void {
  section('F8 最终验证时 temp-only / needsPromotion')
  useMock()
  mock.finalFault = 'save-temp-only'

  const saveResult = runWorldCreation()
  assert(
    saveResult.status === 'blocked' && saveResult.code === 'save_temp_only',
    '存档 temp-only 被识别',
  )
  const record = readProgress()
  const wid = record?.targetWorldId as string
  assert(record?.steps.save === 'pending', 'save 不保留为 done')
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === null,
    '未自动提升 temp 为 primary',
  )
  assert(
    mock._getRaw(worldSaveKeys(wid).temp) !== null,
    '临时数据保留现场',
  )

  useMock()
  mock.finalFault = 'legacy-temp-only'
  const legacyResult = runWorldCreation()
  assert(
    legacyResult.status === 'blocked' &&
      legacyResult.code === 'legacy_temp_only',
    '遗产 temp-only 被识别',
  )
  const legacyWid = readProgress()?.targetWorldId as string
  assert(
    mock._getRaw(worldSaveKeys(legacyWid).legacy) === null,
    '未自动提升遗产 temp',
  )
  assert(
    mock._getRaw(worldSaveKeys(legacyWid).legacyTemp) !== null,
    '遗产临时数据保留现场',
  )
}

function testFinalRegistryUnstable(): void {
  section('F9 最终验证时 registry 不稳定')
  useMock()
  mock.finalFault = 'registry-temp-only'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'registry_not_stable',
    '识别 registry 不稳定',
  )
  const record = readProgress()
  assert(allStepsPending(record), '五个步骤全部回退')
  assert(
    mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === null,
    '未把 temp 提升为 primary',
  )
  assert(
    mock._getRaw(WORLD_REGISTRY_TEMP_KEY) !== null,
    '临时索引保留现场',
  )
  assert(
    !mock.postFaultSetKeys.some((k) => isSavePrimary(k) || isLegacyPrimary(k)),
    '未执行 save/legacy 恢复写入',
  )
}

function testFinalRollbackPersistFailure(): void {
  section('F10 回滚进度写入失败')
  useMock()
  mock.finalFault = 'save-corrupt'
  mock.failSet = (key, value) =>
    mock.faultApplied &&
    key === WORLD_CREATION_PROGRESS_KEY &&
    value.includes('"current":"pending"')

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'progress_write_failed',
    '返回 progress_write_failed',
  )
  const record = readProgress()
  assert(
    record?.steps.save === 'done',
    '回滚未持久化，磁盘仍保留原步骤状态',
  )
  const wid = record?.targetWorldId as string
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === '{broken-save',
    '回滚未持久化时未执行修复写入',
  )
  assert(
    !mock.postFaultSetKeys.some(isSavePrimary),
    '未推进或恢复任何世界数据',
  )
}

function testFinalRollbackReadbackFailure(): void {
  section('F11 回滚进度回读校验失败')
  useMock()
  mock.finalFault = 'save-corrupt'
  mock.corruptSet = (key, value) =>
    mock.faultApplied &&
    key === WORLD_CREATION_PROGRESS_KEY &&
    value.includes('"current":"pending"')
      ? `${value} `
      : null

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'progress_write_failed',
    '回读不一致返回 progress_write_failed',
  )
  const wid = readProgress()?.targetWorldId as string
  assert(
    mock._getRaw(worldSaveKeys(wid).primary) === '{broken-save',
    '未执行修复写入',
  )
  assert(
    !mock.postFaultSetKeys.some(isSavePrimary),
    '未推进或恢复任何世界数据',
  )
}

function testFinalSecondRegistryReadUnstable(): void {
  section('F12 最终验证第二次 registry 读取不稳定')
  useMock()
  mock.registryReadFaultAt = 2

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'registry_not_stable',
    '归类为 registry 级别失败',
  )
  assert(
    mock.registryFaultTriggeredAt === 2,
    '故障精确发生在第二次 registry 读取',
  )
  const record = readProgress()
  assert(allStepsPending(record), '五个步骤全部回退为 pending')
  assert(record?.targetWorldId !== null, '保留 targetWorldId')
  assert(record?.expectedMeta !== null, '保留 expectedMeta')
  assert(
    (record?.saveExpectedSerialized.length ?? 0) > 0 &&
      (record?.legacyExpectedProfileJson.length ?? 0) > 0,
    '保留完整预期数据',
  )
  assert(record?.error !== undefined, '回滚记录已持久化阻断错误')
  assert(
    mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === null,
    '未把 temp 索引提升为 primary',
  )
  const tempRegistry = mock._getRaw(WORLD_REGISTRY_TEMP_KEY)
  assert(tempRegistry !== null, '临时索引保留现场')
  assert(
    tempRegistry !== null &&
      (JSON.parse(tempRegistry) as WorldRegistry).worlds.length === 1,
    '未调用 createWorldMeta 产生第二个世界',
  )
  assert(
    !mock.postFaultSetKeys.some((k) => isSavePrimary(k) || isLegacyPrimary(k)),
    '未执行 save/legacy 恢复写入',
  )

  const second = runWorldCreation()
  assert(
    second.status === 'blocked' &&
      (second.code === 'registry_not_stable' || second.code === 'meta_invalid'),
    '后续启动仍停止（registry 不稳定 / meta 不可验证）',
  )
  assert(
    countWorlds() === 1,
    '后续启动未创建新世界',
  )
}

function testFinalCurrentMismatchOnly(): void {
  section('F13 最终验证第二次 registry 稳定但 current 不指向目标')
  useMock()
  mock.finalFault = 'current-null'

  const first = runWorldCreation()
  assert(
    first.status === 'blocked' && first.code === 'current_failed',
    '仍按 current 失败处理',
  )
  const record = readProgress()
  assert(record?.steps.meta === 'done', 'meta 保持 done')
  assert(record?.steps.save === 'done', 'save 保持 done')
  assert(record?.steps.legacy === 'done', 'legacy 保持 done')
  assert(record?.steps.current === 'pending', '仅回滚 current')
  assert(record?.steps.verified === 'pending', '仅回滚 verified')
  const registryProbe = probeWorldRegistry()
  assert(
    registryProbe.status === 'valid' &&
      registryProbe.source === 'primary' &&
      !registryProbe.needsPromotion,
    'registry 仍为稳定 primary',
  )
  assert(
    registryProbe.status === 'valid' &&
      registryProbe.data.currentWorldId === null,
    'currentWorldId 未指向目标',
  )
  assert(
    registryProbe.status === 'valid' && registryProbe.data.worlds.length === 1,
    '未创建第二个世界',
  )
}

// ========================================================================
// 执行
// ========================================================================

async function main(): Promise<void> {
  console.log('=== W1-D2 世界创建自测 ===')

  testHappyPath()
  testMetaWriteFailure()
  testSaveWriteFailure()
  testLegacyWriteFailure()
  testCurrentSetFailure()
  testWriteSuccessButProbeFails()
  testCorruptedSaveRecovery()
  testMismatchStops()
  testProgressWriteFailure()
  testVerifiedCrashWindow()
  testCleanupFailure()
  testMetaInvalidBlocks()
  testRollbackPersistFailure()
  testAmbiguousWorld()
  testInvalidProgress()
  await testConcurrency()

  testFinalMetaRemoved()
  testFinalSaveCorrupted()
  testFinalSaveEmpty()
  testFinalSaveEmptyMetaMissing()
  testFinalLegacyCorrupted()
  testFinalLegacyEmpty()
  testFinalLegacyEmptyMetaMissing()
  testFinalSaveMismatch()
  testFinalLegacyMismatch()
  testFinalTempOnly()
  testFinalRegistryUnstable()
  testFinalRollbackPersistFailure()
  testFinalRollbackReadbackFailure()
  testFinalSecondRegistryReadUnstable()
  testFinalCurrentMismatchOnly()

  console.log(`\n=== 结果：${passed} 通过，${failed} 失败 ===`)
  if (failed > 0) process.exit(1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
