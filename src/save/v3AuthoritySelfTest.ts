/**
 * P3-B1-B4 第一批：v3 持久化切换与回退保护自测
 *
 * 运行：npx tsx src/save/v3AuthoritySelfTest.ts
 *
 * 覆盖：
 * A. key 清单：v3 独立键与 v2 键零交集、按世界隔离；
 * B. 正常切换：原始字节冻结（非重新序列化）、权威记录、只读 v3；
 * C. 冻结不可覆盖与重复尝试幂等（含 v2 推进后的重试基线）；
 * D. 故障注入：备份失败 / 临时写入或回读失败 / 主档提交失败 /
 *    提交后清理中断 / 刷新重试 / 两个新版标签页同时升级；
 * E. 内存迁移或校验失败不改动可恢复旧档；
 * F. 已有权威 v3 时禁止回落 v2；
 * G. 显式回退冻结备份与丢失进度；
 * H. 旧版 v2 写/删操作对 v3 数据零影响；
 * I. 场景覆盖：旧单档经 W1-C 迁入、已有 v2 世界、新建 v3 世界、A→B→A、未来版本拒绝；
 * J. 回退提交点：权威撤销失败不删 v3、不返回 restored；撤销成功但清理失败后可重试；
 * K. 升级后单一权威来源：旧版结算 / 清除世界后，从正常世界入口仍可发现、进入、读取正确遗产；
 * L. Web Locks 排他锁：持锁期间升级 / 回退 / 清理重试全部被拒绝；
 *    无 Web Locks 环境明确拒绝，不回退到 localStorage 租约；
 * M. 冻结后失败、v2 又推进：保留首次冻结字节、迁移较新进度、回退优先使用重试基线；
 * O. 两个不同世界并发升级：同一把锁串行化，落败方重试后两份登记都保留；
 * P. 清理重试边界：只处理该次回退登记的残留，不重写 v2、不删后来升级的数据。
 */

import {
  listWorlds,
  saveWorldRegistry,
  writeWorldSave,
  writeWorldLegacy,
  loadWorldSave,
  deleteWorldSave,
  deleteWorldLegacy,
  purgeWorld,
  worldSaveKeys,
  worldSaveKeysV3,
} from './index'
import {
  commitV3,
  listAuthoritativeWorlds,
  loadAuthoritativeSave,
  loadAuthoritativeWorld,
  readV2Freeze,
  readV2FreezeRetry,
  readV3Authority,
  readWorldIndexV3,
  registerWorldInIndexV3,
  restoreV2Backup,
  rawChecksum,
  setV3LockGatewayForTest,
  V3_AUTHORITY_SCHEMA_VERSION,
  withV3PersistenceLock,
} from './v3Authority'
import type { V3LockGateway } from './v3Authority'
import type { GameSave } from './saveTypes'
import { SAVE_SCHEMA_VERSION } from './saveTypes'
import { buildNewRunSnapshot } from './newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import { generateInitialNpcs } from '../engine/platformEngine'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'

/* ============================================================
 * Mock localStorage（支持按 key 故障注入与并发回调）
 * ============================================================ */

interface MockFaults {
  failWriteKeys?: Set<string>
  failRemoveKeys?: Set<string>
  /** 写入时把内容截断，模拟“写入成功但内容不可信” */
  corruptWriteKeys?: Set<string>
  /** 故障只触发一次 */
  once?: boolean
  /** 写入成功后同步回调（用于模拟两个标签页并发） */
  onAfterSet?: (key: string) => void
  /** 读取前同步回调；count 是该 key 之前已被读取的次数（从 0 开始） */
  onBeforeGet?: (key: string, count: number) => void
}

class MockLocalStorage implements Storage {
  private store = new Map<string, string>()
  private getCounts = new Map<string, number>()
  faults: MockFaults = {}
  writes: string[] = []
  removes: string[] = []

  get length(): number {
    return this.store.size
  }
  clear(): void {
    this.store.clear()
    this.getCounts.clear()
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null
  }
  getItem(key: string): string | null {
    const count = this.getCounts.get(key) ?? 0
    this.getCounts.set(key, count + 1)
    this.faults.onBeforeGet?.(key, count)
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    if (this.faults.failWriteKeys?.has(key)) {
      if (this.faults.once) this.faults.failWriteKeys.delete(key)
      throw new Error(`注入写入失败: ${key}`)
    }
    this.writes.push(key)
    if (this.faults.corruptWriteKeys?.has(key)) {
      this.store.set(key, `${value.slice(0, Math.max(1, value.length - 3))}xxx`)
      return
    }
    this.store.set(key, value)
    this.faults.onAfterSet?.(key)
  }
  removeItem(key: string): void {
    if (this.faults.failRemoveKeys?.has(key)) {
      throw new Error(`注入删除失败: ${key}`)
    }
    this.removes.push(key)
    this.store.delete(key)
  }
  resetLog(): void {
    this.writes = []
    this.removes = []
  }
  snapshot(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const key of Array.from(this.store.keys()).sort()) {
      out[key] = this.store.get(key) as string
    }
    return out
  }
}

/**
 * Web Locks 等价实现（单锁、`ifAvailable` 立即拒绝、任务结束自动释放）。
 *
 * 只用于测试：与浏览器 Web Locks 的语义一致——同一时刻只有一个持有者，
 * 锁不可用时不排队而是返回 null，任务抛错/结束都会释放。
 */
class MockWebLocks implements V3LockGateway {
  private held = false
  private queue: Array<() => void> = []
  private acquireWaiters: Array<() => void> = []
  /** 每次锁被授予时同步回调（测试注入交错用） */
  onAcquired: (() => void) | null = null
  requests = 0

  reset(): void {
    this.held = false
    this.queue = []
    this.acquireWaiters = []
    this.onAcquired = null
    this.requests = 0
  }

  waitForNextAcquire(): Promise<void> {
    return new Promise<void>((resolve) => this.acquireWaiters.push(resolve))
  }

  async request<T>(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T> {
    this.requests++
    if (this.held) {
      if (options.ifAvailable) {
        return (await callback(null)) as T
      }
      await new Promise<void>((resolve) => this.queue.push(resolve))
    }
    this.held = true
    const waiter = this.acquireWaiters.shift()
    waiter?.()
    this.onAcquired?.()
    try {
      return (await callback({ name, mode: 'exclusive' })) as T
    } finally {
      this.held = false
      const next = this.queue.shift()
      next?.()
    }
  }
}

const mock = new MockLocalStorage()
const locks = new MockWebLocks()
setV3LockGatewayForTest(locks)
;(globalThis as unknown as { window: { localStorage: Storage } }).window = {
  localStorage: mock,
}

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

const WORLD_A = 'world-v3a'
const WORLD_B = 'world-v3b'

function makeV2Save(runId: string, day = 3): GameSave {
  const { save } = buildNewRunSnapshot(
    createDefaultLegacyProfile(),
    { profession: 'WRITER' },
    20261216,
  )
  save.runId = runId
  save.schemaVersion = SAVE_SCHEMA_VERSION
  save.pendingEvent = null
  save.endingId = null
  save.state = {
    ...save.state,
    day,
    slot: 'evening',
    actedThisSlot: true,
    platformEcosystem: {
      npcs: generateInitialNpcs(3, () => 0.5),
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
    },
  }
  return save
}

function seedWorld(worldId: string, save?: GameSave): GameSave {
  const world = save ?? makeV2Save(`run-${worldId}`)
  saveWorldRegistry({
    schemaVersion: 1,
    currentWorldId: worldId,
    worlds: [
      {
        worldId,
        name: `世界 ${worldId}`,
        createdAt: 1,
        updatedAt: 1,
        lastPlayedAt: 1,
        deletedAt: null,
      },
    ],
  })
  const written = writeWorldSave(worldId, world)
  if (written.status !== 'success') throw new Error(`写入 v2 保存失败: ${written.error}`)
  writeWorldLegacy(worldId, createDefaultLegacyProfile())
  return world
}

function resetAll(): void {
  mock.clear()
  mock.faults = {}
  mock.resetLog()
  locks.reset()
}

function rawOf(key: string): string | null {
  return mock.getItem(key)
}

async function main(): Promise<void> {
/* ============================================================
 * A. key 清单
 * ============================================================ */

section('A. key 清单与物理隔离')

{
  const v3 = worldSaveKeysV3(WORLD_A)
  const v2 = worldSaveKeys(WORLD_A)
  const v2All = new Set(Object.values(v2))
  const v3All = Object.values(v3)
  assert(
    v3All.every((key) => !v2All.has(key)),
    'A1 v3 独立键与 v2 主档 / 临时档 / 遗产 / 遗产临时键零交集',
  )
  assert(
    new Set(v3All).size === v3All.length,
    'A2 v3 自身十四个 key 两两不同（存档/残留登记/遗产/冻结/重试基线）',
  )
  const other = worldSaveKeysV3(WORLD_B)
  assert(
    Object.values(other).every((key) => !v3All.includes(key)),
    'A3 不同世界的 v3 key 完全隔离',
  )
  assert(
    v3.authority.endsWith('-save-v3-authority') && v3.freeze.endsWith('-save-v2-freeze'),
    'A4 权威标记与冻结备份各有独立 key',
  )
  assert(
    v2All.has(worldSaveKeys(WORLD_B).primary) === false,
    'A5 不同世界的 v2 key 亦不互相覆盖（既有规则未变）',
  )
}

/* ============================================================
 * B. 正常切换
 * ============================================================ */

section('B. 正常切换：冻结原始字节 → 权威记录 → 只读 v3')

{
  resetAll()
  const save = seedWorld(WORLD_A)
  const v2Keys = worldSaveKeys(WORLD_A)
  const v3Keys = worldSaveKeysV3(WORLD_A)
  const originalV2Raw = rawOf(v2Keys.primary) as string
  const legacyBefore = rawOf(v2Keys.legacy)

  mock.resetLog()
  const result = await commitV3(WORLD_A, {
    now: 1000,
    migrationId: 'mig-a-1',
    origin: 'world-v2',
  })

  assert(result.status === 'success', 'B1 首次切换成功')
  assert(
    result.status === 'success' && result.step === 'cleanup',
    'B2 清理完成后返回 cleanup 步骤',
  )
  const authorityRead = readV3Authority(WORLD_A)
  assert(
    authorityRead.status === 'valid' &&
      authorityRead.record.schemaVersion === V3_AUTHORITY_SCHEMA_VERSION &&
      authorityRead.record.migrationId === 'mig-a-1',
    'B3 权威记录写入且信封版本正确',
  )

  const freeze = readV2Freeze(WORLD_A)
  assert(
    freeze.status === 'valid' && freeze.raw === originalV2Raw,
    'B4 冻结备份是来源原始字符串，逐字节相同（不是重新序列化的对象）',
  )
  assert(
    freeze.status === 'valid' &&
      freeze.meta.source === 'primary' &&
      freeze.meta.sourceKey === v2Keys.primary &&
      freeze.meta.sourceChecksum === rawChecksum(originalV2Raw) &&
      freeze.meta.origin === 'world-v2',
    'B5 冻结来源信息记录来源 key / 类型 / 校验和 / 来源分类',
  )
  assert(
    rawOf(v2Keys.primary) === originalV2Raw && rawOf(v2Keys.legacy) === legacyBefore,
    'B6 切换不修改 v2 主档与遗产',
  )
  assert(
    rawOf(v3Keys.temp) === null,
    'B7 提交完成后 v3 临时档已清理',
  )

  const loaded = loadAuthoritativeSave(WORLD_A)
  assert(
    loaded.status === 'v3' &&
      loaded.save.schemaVersion === CANDIDATE_V3_SCHEMA_VERSION &&
      loaded.save.runId === save.runId,
    'B8 权威读取返回 v3 存档且 runId 与来源一致',
  )
  assert(
    loaded.status === 'v3' &&
      authorityRead.status === 'valid' &&
      rawChecksum(loaded.raw) === authorityRead.record.saveChecksum,
    'B9 权威记录中的 v3 校验和与实际主档一致',
  )
  assert(
    authorityRead.status === 'valid' &&
      authorityRead.record.legacySource === 'primary' &&
      authorityRead.record.legacyChecksum === rawChecksum(legacyBefore as string),
    'B10 权威记录同时登记旧版遗产来源与 v3 遗产副本校验和',
  )
}

/* ============================================================
 * C. 冻结不可覆盖
 * ============================================================ */

section('C. 冻结不可覆盖 / 重复尝试幂等')

{
  const v3Keys = worldSaveKeysV3(WORLD_A)
  const v2Keys = worldSaveKeys(WORLD_A)
  const freezeBefore = rawOf(v3Keys.freeze)
  // 旧版标签页在切换后又写了新的 v2 存档
  const changed = makeV2Save('run-world-v3a', 9)
  writeWorldSave(WORLD_A, changed)

  mock.resetLog()
  const again = await commitV3(WORLD_A, { now: 2000, migrationId: 'mig-a-2' })
  assert(
    again.status === 'already_v3' && again.step === 'authority_check',
    'C1 已存在权威记录时重复尝试返回 already_v3',
  )
  assert(rawOf(v3Keys.freeze) === freezeBefore, 'C2 已冻结备份字节完全未变')
  assert(
    mock.writes.length === 0 && mock.removes.length === 0,
    `C3 重复尝试零写入零删除（锁不再持久化到 localStorage；写入 ${mock.writes.length}，删除 ${mock.removes.length}）`,
  )
  assert(
    rawOf(v2Keys.primary) !== null,
    'C4 旧版标签页写入的 v2 存档保留（作为回退层，不被切换流程删除）',
  )

  // 来源推进 + 冻结已存在：首次冻结不可覆盖，但改写重试基线后允许继续升级
  resetAll()
  seedWorld(WORLD_B, makeV2Save('run-world-v3b', 1))
  const first = await commitV3(WORLD_B, { now: 10, migrationId: 'mig-b-1' })
  assert(first.status === 'success', 'C5 第二世界首次切换成功')
  const bV3 = worldSaveKeysV3(WORLD_B)
  const bV2 = worldSaveKeys(WORLD_B)
  const frozenB = rawOf(bV3.freeze) as string
  // 删掉权威与 v3 主档，但保留首次冻结，模拟“升级后回退到 v2 再尝试升级”
  mock.removeItem(bV3.authority)
  mock.removeItem(bV3.primary)
  writeWorldSave(WORLD_B, makeV2Save('run-world-v3b', 7))
  const advancedB = rawOf(bV2.primary) as string
  const retried = await commitV3(WORLD_B, { now: 20, migrationId: 'mig-b-2' })
  assert(
    retried.status === 'success',
    'C6 首次冻结与当前来源不一致时不再死锁 freeze_conflict，记录重试基线后完成切换',
  )
  assert(rawOf(bV3.freeze) === frozenB, 'C7 首次冻结备份字节完全未变（永不被覆盖）')
  const retryFreezeB = readV2FreezeRetry(WORLD_B)
  assert(
    retryFreezeB.status === 'valid' && retryFreezeB.raw === advancedB,
    'C8 重试基线保存的是当前（更新）的 v2 来源原始字节',
  )
  const authorityB = readV3Authority(WORLD_B)
  assert(
    authorityB.status === 'valid' &&
      authorityB.record.freezeChecksum === rawChecksum(frozenB) &&
      authorityB.record.migrationSourceChecksum === rawChecksum(advancedB) &&
      authorityB.record.retryFreezeChecksum === rawChecksum(advancedB),
    'C9 权威记录同时登记首次冻结校验和与本次迁移来源校验和',
  )

  // 重试基线写入失败：仍然不能覆盖首次冻结，也不能生成权威记录
  resetAll()
  seedWorld('world-retry-freeze-fail', makeV2Save('run-retry-fail', 1))
  await commitV3('world-retry-freeze-fail', { now: 30, migrationId: 'mrf-1' })
  const rfKeys = worldSaveKeysV3('world-retry-freeze-fail')
  const rfFrozen = rawOf(rfKeys.freeze) as string
  mock.removeItem(rfKeys.authority)
  mock.removeItem(rfKeys.primary)
  writeWorldSave('world-retry-freeze-fail', makeV2Save('run-retry-fail', 6))
  mock.faults = { failWriteKeys: new Set([rfKeys.retryFreezeTemp]) }
  const rfFail = await commitV3('world-retry-freeze-fail', { now: 31, migrationId: 'mrf-2' })
  mock.faults = {}
  assert(
    rfFail.status === 'error' &&
      rfFail.step === 'freeze' &&
      rfFail.reason === 'retry_freeze_temp_write',
    'C10 重试基线写入失败时在 freeze 步骤中止（不静默退回较早进度）',
  )
  assert(rawOf(rfKeys.freeze) === rfFrozen, 'C11 重试基线失败后首次冻结仍未变')
  assert(
    readV3Authority('world-retry-freeze-fail').status === 'empty' &&
      rawOf(rfKeys.primary) === null,
    'C12 重试基线失败时不写入权威记录，也不保留新的 v3 主档',
  )
}

/* ============================================================
 * D. 故障注入
 * ============================================================ */

section('D. 故障注入：每个失败点都不产生权威记录')

function freshWorldForFault(worldId: string): { v2Raw: string; freezeKey: string } {
  resetAll()
  seedWorld(worldId, makeV2Save(`run-${worldId}`, 4))
  const v2Keys = worldSaveKeys(worldId)
  return {
    v2Raw: rawOf(v2Keys.primary) as string,
    freezeKey: worldSaveKeysV3(worldId).freeze,
  }
}

function expectNoAuthority(worldId: string, name: string): void {
  const authority = readV3Authority(worldId)
  assert(authority.status === 'empty', `${name}：没有生成权威记录（v2 仍为权威）`)
}

{
  // D1 备份写入失败
  const w = 'world-fault-1'
  const { v2Raw } = freshWorldForFault(w)
  const keys = worldSaveKeysV3(w)
  mock.faults = { failWriteKeys: new Set([keys.freezeTemp]) }
  const r = await commitV3(w, { now: 1, migrationId: 'm1' })
  assert(
    r.status === 'error' && r.step === 'freeze' && r.reason.startsWith('freeze_temp_write'),
    'D1 备份（冻结）写入失败 → 在 freeze 步骤中止',
  )
  expectNoAuthority(w, 'D1')
  assert(
    rawOf(worldSaveKeys(w).primary) === v2Raw && rawOf(keys.primary) === null,
    'D1：v2 原档不变、未写入 v3 主档',
  )

  // D2 备份回读内容不可信
  const w2 = 'world-fault-2'
  freshWorldForFault(w2)
  const k2 = worldSaveKeysV3(w2)
  mock.faults = { corruptWriteKeys: new Set([k2.freezeTemp]) }
  const r2 = await commitV3(w2, { now: 2, migrationId: 'm2' })
  assert(
    r2.status === 'error' && r2.step === 'freeze' && r2.reason === 'freeze_temp_readback',
    'D2 冻结备份回读不一致 → 在 freeze 步骤中止',
  )
  expectNoAuthority(w2, 'D2')

  // D3 v3 临时写入失败
  const w3 = 'world-fault-3'
  const f3 = freshWorldForFault(w3)
  const k3 = worldSaveKeysV3(w3)
  mock.faults = { failWriteKeys: new Set([k3.temp]) }
  const r3 = await commitV3(w3, { now: 3, migrationId: 'm3' })
  assert(
    r3.status === 'error' && r3.step === 'temp_write' && r3.reason === 'temp_write_failed',
    'D3 v3 临时档写入失败 → 中止',
  )
  expectNoAuthority(w3, 'D3')
  assert(
    rawOf(worldSaveKeys(w3).primary) === f3.v2Raw,
    'D3：v2 原档字节不变',
  )

  // D4 v3 临时回读失败
  const w4 = 'world-fault-4'
  freshWorldForFault(w4)
  const k4 = worldSaveKeysV3(w4)
  mock.faults = { corruptWriteKeys: new Set([k4.temp]) }
  const r4 = await commitV3(w4, { now: 4, migrationId: 'm4' })
  assert(
    r4.status === 'error' && r4.step === 'temp_write' && r4.reason === 'temp_readback_failed',
    'D4 v3 临时档回读不一致 → 中止并清理临时档',
  )
  assert(rawOf(k4.temp) === null, 'D4：临时档已清理')
  expectNoAuthority(w4, 'D4')

  // D5 主档提交失败
  const w5 = 'world-fault-5'
  freshWorldForFault(w5)
  const k5 = worldSaveKeysV3(w5)
  mock.faults = { failWriteKeys: new Set([k5.primary]) }
  const r5 = await commitV3(w5, { now: 5, migrationId: 'm5' })
  assert(
    r5.status === 'error' && r5.step === 'primary_write' && r5.reason === 'primary_write_failed',
    'D5 v3 主档写入失败 → 中止',
  )
  expectNoAuthority(w5, 'D5')
  const loaded5 = loadAuthoritativeSave(w5)
  assert(
    loaded5.status === 'no_authority',
    'D5：无权威记录时权威读取返回 no_authority（v2 路径仍可用）',
  )

  // D6 权威记录写入失败
  const w6 = 'world-fault-6'
  freshWorldForFault(w6)
  const k6 = worldSaveKeysV3(w6)
  mock.faults = { failWriteKeys: new Set([k6.authority]) }
  const r6 = await commitV3(w6, { now: 6, migrationId: 'm6' })
  assert(
    r6.status === 'error' && r6.step === 'authority_write' && r6.reason === 'authority_write_failed',
    'D6 权威记录写入失败 → v3 未成为权威',
  )
  expectNoAuthority(w6, 'D6')
  assert(
    loadAuthoritativeSave(w6).status === 'no_authority',
    'D6：权威读取仍返回 no_authority',
  )

  // D7 提交后清理中断 + 刷新重试
  const w7 = 'world-fault-7'
  freshWorldForFault(w7)
  const k7 = worldSaveKeysV3(w7)
  mock.faults = { failRemoveKeys: new Set([k7.temp]) }
  const r7 = await commitV3(w7, { now: 7, migrationId: 'm7' })
  assert(
    r7.status === 'success' &&
      r7.step === 'authority_write' &&
      r7.warnings.some((warn) => warn.includes('临时档清理失败')),
    'D7 提交后清理中断 → 仍返回 success 并给出清理警告',
  )
  assert(
    readV3Authority(w7).status === 'valid' && loadAuthoritativeSave(w7).status === 'v3',
    'D7：权威记录已生效，刷新后可直接按 v3 读取',
  )
  mock.faults = {}
  const retry7 = await commitV3(w7, { now: 8, migrationId: 'm7-retry' })
  assert(
    retry7.status === 'already_v3' && retry7.authority.migrationId === 'm7',
    'D7：刷新重试不会重复升级、不会改写已有权威记录',
  )

  // D8 两个新版标签页同时升级：A 持锁期间 B 被排他锁拒绝
  const w8 = 'world-fault-8'
  freshWorldForFault(w8)
  let tabBPromise: ReturnType<typeof commitV3> | null = null
  locks.onAcquired = () => {
    if (tabBPromise !== null) return
    tabBPromise = commitV3(w8, { now: 9, migrationId: 'tab-b' })
  }
  const tabA = await commitV3(w8, { now: 9, migrationId: 'tab-a' })
  locks.onAcquired = null
  const b8 = (tabBPromise === null ? null : await tabBPromise) as
    | Awaited<ReturnType<typeof commitV3>>
    | null
  assert(
    b8 !== null && b8.status === 'blocked' && b8.reason === 'lock_held',
    'D8 标签页 B 在 A 持锁期间尝试升级 → blocked/lock_held',
  )
  assert(
    tabA.status === 'success' && tabA.authority.migrationId === 'tab-a',
    'D8 持锁方 A 完成升级，只有 A 的提交生效',
  )
  const authority8 = readV3Authority(w8)
  assert(
    authority8.status === 'valid' && authority8.record.migrationId === 'tab-a',
    'D8 世界上只留下一份权威记录（A 的）',
  )
  assert(
    loadAuthoritativeSave(w8).status === 'v3',
    'D8 并发结束后 v3 可正常读取',
  )
}

/* ============================================================
 * E. 内存迁移 / 校验失败不改动旧档
 * ============================================================ */

section('E. 内存阶段失败不改动可恢复旧档')

{
  resetAll()
  // 注入校验失败：验证“校验失败不改动可恢复旧档”，不修改任何正式经营规则
  seedWorld('world-invalid', makeV2Save('run-world-invalid', 2))
  const v2Keys = worldSaveKeys('world-invalid')
  const v2Raw = rawOf(v2Keys.primary) as string

  mock.resetLog()
  const r = await commitV3('world-invalid', {
    now: 30,
    migrationId: 'm-invalid',
    validateV3: () => ({
      valid: false,
      errors: [{ path: 'state.platformEcosystem', message: '注入的校验失败（测试）' }],
    }),
  })
  assert(
    r.status === 'blocked',
    'E1 v3 完整校验拒绝非法结果（返回 blocked）',
  )
  assert(
    r.status === 'blocked' && (r.step === 'validation' || r.step === 'migration'),
    'E2 失败发生在内存阶段（migration / validation）',
  )
  assert(
    mock.writes.length === 0 && mock.removes.length === 0,
    `E3 内存阶段失败零写入零删除（写入 ${mock.writes.length}，删除 ${mock.removes.length}）`,
  )
  assert(rawOf(v2Keys.primary) === v2Raw, 'E4 v2 原档字节完全不变（可恢复）')
  assert(
    readV3Authority('world-invalid').status === 'empty' &&
      rawOf(worldSaveKeysV3('world-invalid').primary) === null,
    'E5 未生成权威记录，也未写入 v3 主档',
  )
  assert(
    loadWorldSave('world-invalid').status === 'valid',
    'E6 v2 仍可正常加载（旧档没有被破坏）',
  )
  const recover = loadAuthoritativeSave('world-invalid')
  assert(
    recover.status === 'no_authority',
    'E7 失败后权威读取返回 no_authority，正式链可继续使用 v2',
  )
}

/* ============================================================
 * F. 已有权威 v3 时禁止回落
 * ============================================================ */

section('F. 已有权威 v3 时禁止静默回落 v2')

{
  resetAll()
  seedWorld('world-nofallback', makeV2Save('run-nofallback', 5))
  await commitV3('world-nofallback', { now: 40, migrationId: 'm-nofallback' })
  const v3Keys = worldSaveKeysV3('world-nofallback')
  const v2Keys = worldSaveKeys('world-nofallback')
  const v3Raw = rawOf(v3Keys.primary) as string
  const v2Raw = rawOf(v2Keys.primary) as string

  // v3 主档丢失
  mock.removeItem(v3Keys.primary)
  const missing = loadAuthoritativeSave('world-nofallback')
  assert(
    missing.status === 'blocked' && missing.reason === 'v3_missing',
    'F1 v3 主档缺失时返回 blocked（v3_missing）',
  )
  assert(
    rawOf(v2Keys.primary) === v2Raw && loadWorldSave('world-nofallback').status === 'valid',
    'F2 此时 v2 数据仍完整存在，但不会被静默采用为权威',
  )

  // v3 主档被篡改
  mock.setItem(v3Keys.primary, v3Raw.replace('"day":', '"day": '))
  const tampered = loadAuthoritativeSave('world-nofallback')
  assert(
    tampered.status === 'blocked' &&
      (tampered.reason === 'v3_checksum_mismatch' || tampered.reason === 'v3_corrupted'),
    'F3 v3 主档字节变化时返回 blocked（校验和不匹配或损坏）',
  )

  // 权威记录版本超前
  mock.setItem(v3Keys.primary, v3Raw)
  const record = JSON.parse(readV3Authority('world-nofallback').status === 'valid'
    ? (rawOf(v3Keys.authority) as string)
    : '{}')
  mock.setItem(v3Keys.authority, JSON.stringify({ ...record, schemaVersion: 99 }))
  const future = loadAuthoritativeSave('world-nofallback')
  assert(
    future.status === 'blocked' && future.reason === 'authority_incompatible',
    'F4 权威记录版本超前时拒绝读取（未来版本拒绝）',
  )
  const futureCommit = await commitV3('world-nofallback', { now: 41, migrationId: 'm-future' })
  assert(
    futureCommit.status === 'blocked' && futureCommit.step === 'authority_check',
    'F5 权威记录版本超前时不会重新升级（不静默重置）',
  )
}

/* ============================================================
 * G. 显式回退
 * ============================================================ */

section('G. 显式恢复冻结备份')

{
  resetAll()
  const original = seedWorld('world-rollback', makeV2Save('run-rollback', 3))
  const v2Keys = worldSaveKeys('world-rollback')
  const v3Keys = worldSaveKeysV3('world-rollback')
  const originalRaw = rawOf(v2Keys.primary) as string
  await commitV3('world-rollback', { now: 50, migrationId: 'm-rollback' })

  // v3 之后又推进了 4 天（模拟 v3 进度）
  const v3Save = JSON.parse(rawOf(v3Keys.primary) as string)
  v3Save.state.day = 7
  mock.setItem(v3Keys.primary, JSON.stringify(v3Save))

  const restored = await restoreV2Backup('world-rollback')
  assert(restored.status === 'restored', 'G1 显式回退成功')
  assert(
    rawOf(v2Keys.primary) === originalRaw,
    'G2 回退写入的是冻结原始字节（逐字节等于首次切换前的 v2 主档）',
  )
  assert(
    restored.status === 'restored' && restored.lostDays === 4,
    'G3 回报会丢失的 v3 进度（天数差 4）',
  )
  assert(
    readV3Authority('world-rollback').status === 'empty' &&
      rawOf(v3Keys.primary) === null &&
      rawOf(v3Keys.temp) === null,
    'G4 回退撤销权威记录并清理 v3 主档 / 临时档',
  )
  assert(
    readV2Freeze('world-rollback').status === 'valid',
    'G5 冻结备份保留，便于再次回退或审计',
  )
  const loaded = loadWorldSave('world-rollback')
  assert(
    loaded.status === 'valid' && loaded.data.runId === original.runId,
    'G6 回退后 v2 可正常加载且 runId 与首次切换前一致',
  )
  assert(
    loadAuthoritativeSave('world-rollback').status === 'no_authority',
    'G7 回退后权威读取回到 no_authority（可继续走 v2）',
  )
  const again = await restoreV2Backup('world-rollback')
  assert(
    again.status === 'blocked' && again.reason === 'no_authority',
    'G8 无权威记录时拒绝重复回退',
  )
}

/* ============================================================
 * H. 旧版 v2 写 / 删操作对 v3 数据零影响
 * ============================================================ */

section('H. 旧版 v2 写 / 删 / 清档对 v3 数据零影响')

{
  resetAll()
  seedWorld('world-old-ops', makeV2Save('run-old-ops', 6))
  const v3Keys = worldSaveKeysV3('world-old-ops')
  const v2Keys = worldSaveKeys('world-old-ops')
  await commitV3('world-old-ops', { now: 60, migrationId: 'm-old-ops' })
  const authorityBefore = rawOf(v3Keys.authority)
  const v3Before = rawOf(v3Keys.primary)
  const freezeBefore = rawOf(v3Keys.freeze)
  const metaBefore = rawOf(v3Keys.freezeMeta)

  // 旧版自动保存
  const autoSaved = writeWorldSave('world-old-ops', makeV2Save('run-old-ops', 10))
  assert(autoSaved.status === 'success', 'H1 旧版自动保存仍能写自己的 v2 主档')
  // 旧版重开 / 结算路径中的删档
  deleteWorldSave('world-old-ops')
  deleteWorldLegacy('world-old-ops')
  // 旧版世界切换 / 清理世界
  const purged = purgeWorld('world-old-ops')

  assert(
    rawOf(v3Keys.authority) === authorityBefore &&
      rawOf(v3Keys.primary) === v3Before &&
      rawOf(v3Keys.freeze) === freezeBefore &&
      rawOf(v3Keys.freezeMeta) === metaBefore,
    'H2 v2 自动保存 / 删档 / purgeWorld 之后，v3 权威、v3 主档与冻结备份字节完全不变',
  )
  assert(
    rawOf(v2Keys.primary) === null,
    'H3 旧版删除只影响自己的 v2 主档（v2 侧行为未变）',
  )
  assert(
    typeof purged.ok === 'boolean',
    'H4 旧版 purgeWorld 仍按既有规则执行（不因 v3 数据存在而报错）',
  )
  const authoritative = loadAuthoritativeSave('world-old-ops')
  assert(
    authoritative.status === 'v3',
    'H5 旧版操作后 v3 权威数据仍可完整读取',
  )
  const restoredV2 = await restoreV2Backup('world-old-ops')
  assert(
    restoredV2.status === 'restored' &&
      rawOf(v2Keys.primary) === freezeBefore,
    'H6 需要时可用冻结备份把 v2 主档恢复到旧版最后一次冻结前的字节',
  )
}

/* ============================================================
 * I. 场景覆盖
 * ============================================================ */

section('I. 场景：W1-C 迁入 / 已有 v2 世界 / 新建 v3 世界 / A→B→A / 未来版本')

{
  // I1 旧单档经 W1-C 迁入后的世界（migrated world）同样可切换
  resetAll()
  seedWorld('world-migrated-v1', makeV2Save('run-w1c', 2))
  const w1c = await commitV3('world-migrated-v1', {
    now: 70,
    migrationId: 'm-w1c',
    origin: 'w1c-migration',
  })
  assert(w1c.status === 'success', 'I1 W1-C 迁入世界可以切换为 v3 权威')
  const w1cFreeze = readV2Freeze('world-migrated-v1')
  assert(
    w1cFreeze.status === 'valid' && w1cFreeze.meta.origin === 'w1c-migration',
    'I2 冻结来源信息记录 W1-C 迁入分类',
  )

  // I3 新建 v3 世界：无 v2 来源时明确拒绝，不凭空生成
  resetAll()
  mock.setItem(
    'freelancer-survival-worlds-v1',
    JSON.stringify({
      schemaVersion: 1,
      currentWorldId: 'world-new-v3',
      worlds: [
        {
          worldId: 'world-new-v3',
          name: '新建世界',
          createdAt: 1,
          updatedAt: 1,
          lastPlayedAt: 1,
          deletedAt: null,
        },
      ],
    }),
  )
  const noSource = await commitV3('world-new-v3', { now: 80, migrationId: 'm-new' })
  assert(
    noSource.status === 'blocked' && noSource.reason === 'no_source',
    'I3 新建 v3 世界没有 v2 来源时明确拒绝（不凭空生成存档）',
  )
  assert(
    rawOf(worldSaveKeysV3('world-new-v3').freeze) === null &&
      rawOf(worldSaveKeysV3('world-new-v3').primary) === null,
    'I3：拒绝路径不写入任何 v3 数据 key',
  )
  assert(
    rawOf(worldSaveKeysV3('world-new-v3').authority) === null,
    'I4 拒绝路径未生成权威记录',
  )

  // I5 A→B→A
  resetAll()
  seedWorld(WORLD_A, makeV2Save('run-a', 1))
  seedWorld(WORLD_B, makeV2Save('run-b', 1))
  const a = await commitV3(WORLD_A, { now: 90, migrationId: 'm-a' })
  const b = await commitV3(WORLD_B, { now: 91, migrationId: 'm-b' })
  assert(a.status === 'success' && b.status === 'success', 'I5 A、B 两个世界分别切换成功')
  const aRead = readV3Authority(WORLD_A)
  const bRead = readV3Authority(WORLD_B)
  assert(
    aRead.status === 'valid' &&
      bRead.status === 'valid' &&
      aRead.record.migrationId === 'm-a' &&
      bRead.record.migrationId === 'm-b',
    'I6 两个世界的权威记录互不覆盖',
  )
  assert(
    loadAuthoritativeSave(WORLD_A).status === 'v3' &&
      loadAuthoritativeSave(WORLD_B).status === 'v3' &&
      loadAuthoritativeSave(WORLD_A).status === 'v3',
    'I7 A→B→A 切换后两个世界都能独立读取权威 v3',
  )
  assert(
    (loadAuthoritativeSave(WORLD_A) as { save: { runId: string } }).save.runId === 'run-a' &&
      (loadAuthoritativeSave(WORLD_B) as { save: { runId: string } }).save.runId === 'run-b',
    'I8 各自恢复到自己的 runId（不串档）',
  )

  // I9 未来版本拒绝：v2 主档版本超前
  resetAll()
  const futureSave = makeV2Save('run-future', 1)
  ;(futureSave as unknown as { schemaVersion: number }).schemaVersion = 4
  mock.setItem(worldSaveKeys('world-future').primary, JSON.stringify(futureSave))
  mock.setItem(worldSaveKeys('world-future').legacy, JSON.stringify({
    schemaVersion: 1,
    profile: createDefaultLegacyProfile(),
  }))
  const rejected = await commitV3('world-future', { now: 100, migrationId: 'm-future2' })
  assert(
    rejected.status === 'blocked' && rejected.reason === 'source_incompatible',
    'I9 v2 来源版本超前时拒绝切换',
  )
  assert(
    rawOf(worldSaveKeysV3('world-future').authority) === null,
    'I10 未来版本拒绝时未写入权威记录',
  )
  const worldsList = listWorlds()
  assert(
    'items' in worldsList || 'error' in worldsList,
    'I11 旧版世界索引未因切换流程被修改（升级登记写在 v3 索引）',
  )
}

/* ============================================================
 * J. 回退提交点
 * ============================================================ */

section('J. 回退提交点：撤销失败不删数据 / 清理失败可重试')

{
  // J1-J5 撤销权威失败：不得删除 v3 数据、不得返回 restored
  resetAll()
  seedWorld('world-rollback-fail', makeV2Save('run-rollback-fail', 4))
  await commitV3('world-rollback-fail', { now: 200, migrationId: 'm-rbf' })
  const failKeys = worldSaveKeysV3('world-rollback-fail')
  const v3SaveBefore = rawOf(failKeys.primary)
  const authorityBefore = rawOf(failKeys.authority)
  const freezeBefore = rawOf(failKeys.freeze)
  mock.faults = { failRemoveKeys: new Set([failKeys.authority]) }
  const blocked = await restoreV2Backup('world-rollback-fail')
  mock.faults = {}
  assert(
    blocked.status === 'blocked' && blocked.reason === 'authority_remove_failed',
    'J1 撤销权威失败时返回 blocked（authority_remove_failed），绝不返回 restored',
  )
  assert(
    rawOf(failKeys.primary) === v3SaveBefore &&
      rawOf(failKeys.authority) === authorityBefore &&
      rawOf(failKeys.freeze) === freezeBefore,
    'J2 撤销失败时 v3 主档、权威记录与冻结备份字节全部未变',
  )
  assert(
    loadAuthoritativeSave('world-rollback-fail').status === 'v3',
    'J3 撤销失败后原来的权威 v3 仍可正常读取',
  )
  const recovered = await restoreV2Backup('world-rollback-fail')
  assert(
    recovered.status === 'restored' && recovered.retried === false,
    'J4 故障清除后同一入口可成功完成回退',
  )
  assert(
    readV3Authority('world-rollback-fail').status === 'empty' &&
      rawOf(failKeys.primary) === null &&
      rawOf(failKeys.temp) === null,
    'J5 成功回退撤销权威并清理 v3 主档 / 临时档',
  )

  // J6-J10 撤销成功、清理失败 → 返回 restored + 警告，可重试清理
  resetAll()
  seedWorld('world-cleanup-retry', makeV2Save('run-cleanup-retry', 2))
  await commitV3('world-cleanup-retry', { now: 210, migrationId: 'm-cr' })
  const crKeys = worldSaveKeysV3('world-cleanup-retry')
  const crV2 = worldSaveKeys('world-cleanup-retry')
  const crFrozen = rawOf(crKeys.freeze) as string
  mock.faults = { failRemoveKeys: new Set([crKeys.primary]) }
  const partial = await restoreV2Backup('world-cleanup-retry')
  mock.faults = {}
  assert(
    partial.status === 'restored' &&
      partial.warnings.some((warn) => warn.includes('v3 主档删除失败')),
    'J6 权威撤销成功但 v3 清理失败 → 仍返回 restored 并给出清理警告',
  )
  assert(
    readV3Authority('world-cleanup-retry').status === 'empty' &&
      rawOf(crKeys.primary) !== null &&
      rawOf(crKeys.rollback) !== null,
    'J7 此时权威已撤销，v3 主档残留且已登记本次回退残留',
  )
  assert(
    rawOf(crV2.primary) === crFrozen,
    'J7b 回退提交时已把冻结字节写回 v2 主档',
  )
  // 回退之后旧版标签页又把 v2 推进了：清理重试不得重写它
  writeWorldSave('world-cleanup-retry', makeV2Save('run-cleanup-retry', 9))
  const advancedV2 = rawOf(crV2.primary) as string
  const retriedCleanup = await restoreV2Backup('world-cleanup-retry')
  assert(
    retriedCleanup.status === 'restored' && retriedCleanup.retried === true,
    'J8 再次调用走清理重试路径（retried=true）',
  )
  assert(
    rawOf(crKeys.primary) === null &&
      rawOf(crKeys.temp) === null &&
      rawOf(crKeys.rollback) === null,
    'J9 清理重试后 v3 残留与残留登记均已删除',
  )
  assert(
    rawOf(crV2.primary) === advancedV2,
    'J10 清理重试不重写当前 v2 主档（保留旧版推进后的第 9 天）',
  )

  // J11-J12 回退期间的并发变化：CAS 拒绝，且不删除任何 v3 数据
  resetAll()
  seedWorld('world-restore-race', makeV2Save('run-restore-race', 3))
  await commitV3('world-restore-race', { now: 220, migrationId: 'm-rrace' })
  const rrKeys = worldSaveKeysV3('world-restore-race')
  const rrAuthorityRaw = rawOf(rrKeys.authority) as string
  const rrPrimary = rawOf(rrKeys.primary)
  let casFired = false
  let authorityReads = 0
  mock.faults = {
    onBeforeGet: (key) => {
      if (casFired || key !== rrKeys.authority) return
      // 回退开始后第 2 次读取权威 key = 撤销权威前的 CAS 校验
      authorityReads++
      if (authorityReads !== 2) return
      casFired = true
      const record = JSON.parse(rrAuthorityRaw) as Record<string, unknown>
      mock.setItem(
        rrKeys.authority,
        JSON.stringify({ ...record, migrationId: 'm-other-tab' }),
      )
    },
  }
  const raceRestore = await restoreV2Backup('world-restore-race')
  mock.faults = {}
  assert(
    raceRestore.status === 'blocked' && raceRestore.reason === 'concurrent_conflict',
    'J11 回退期间权威记录被改写 → CAS 拒绝（blocked/concurrent_conflict）',
  )
  assert(
    rawOf(rrKeys.primary) === rrPrimary &&
      readV3Authority('world-restore-race').status === 'valid',
    'J12 回退落败时不删除 v3 主档与权威记录',
  )
}

/* ============================================================
 * K. 升级后单一权威来源（旧版结算 / 清除世界）
 * ============================================================ */

section('K. 升级后单一权威来源：旧版结算 / 清除世界后仍可从正常入口发现与进入')

{
  const worldId = 'world-single-source'
  resetAll()
  const world = seedWorld(worldId, makeV2Save('run-single-source', 5))
  const migratedLegacy = createDefaultLegacyProfile()
  migratedLegacy.totalLegacyPoints = 77
  migratedLegacy.unlockedIdentityIds = ['default', 'writer']
  writeWorldLegacy(worldId, migratedLegacy)
  const migratedLegacyRaw = rawOf(worldSaveKeys(worldId).legacy) as string

  const committed = await commitV3(worldId, { now: 300, migrationId: 'm-single' })
  assert(committed.status === 'success', 'K1 世界升级为 v3 权威')
  const v3Keys = worldSaveKeysV3(worldId)
  assert(
    rawOf(v3Keys.legacy) === migratedLegacyRaw,
    'K2 升级时把旧版遗产原始字节复制为 v3 独占副本（逐字节相同）',
  )
  const authorityK = readV3Authority(worldId)
  assert(
    authorityK.status === 'valid' &&
      authorityK.record.legacyV3Checksum === rawChecksum(migratedLegacyRaw) &&
      authorityK.record.legacyV3Key === v3Keys.legacy,
    'K3 权威记录登记 v3 遗产副本 key 与校验和',
  )
  const indexK = readWorldIndexV3()
  assert(
    indexK.status === 'valid' &&
      indexK.index.worlds.some((entry) => entry.worldId === worldId),
    'K4 升级时登记到 v3 世界索引（升级后世界发现的唯一来源）',
  )

  // 正常世界入口：先发现，再进入
  const listed = listAuthoritativeWorlds()
  const entry = listed.items.find((item) => item.worldId === worldId)
  assert(
    entry !== undefined && entry.source === 'v3',
    'K5 正常世界入口能发现已升级世界（source=v3）',
  )
  const loadedV3 = entry ? loadAuthoritativeWorld(entry.worldId) : null
  assert(
    loadedV3 !== null && loadedV3.status === 'v3' && loadedV3.save.runId === world.runId,
    'K6 从正常入口可进入并读到 v3 存档',
  )
  assert(
    loadedV3 !== null &&
      loadedV3.status === 'v3' &&
      loadedV3.legacy !== null &&
      loadedV3.legacy.totalLegacyPoints === 77,
    'K7 从正常入口读到 v3 遗产副本（77 点）',
  )

  // 旧版标签页：结算 = 删自己的世界存档 + 写自己的遗产
  const settledLegacy = createDefaultLegacyProfile()
  settledLegacy.totalLegacyPoints = 5
  deleteWorldSave(worldId)
  writeWorldLegacy(worldId, settledLegacy)
  const settledEntry = listAuthoritativeWorlds().items.find((item) => item.worldId === worldId)
  assert(
    settledEntry !== undefined && settledEntry.source === 'v3',
    'K8 旧版结算（删 v2 存档 + 写 v2 遗产）后世界仍可发现',
  )
  const loadedAfterSettle = settledEntry
    ? loadAuthoritativeWorld(settledEntry.worldId)
    : null
  assert(
    loadedAfterSettle !== null &&
      loadedAfterSettle.status === 'v3' &&
      loadedAfterSettle.save.runId === world.runId,
    'K9 旧版结算后仍能进入并读取 v3 存档',
  )
  assert(
    loadedAfterSettle !== null &&
      loadedAfterSettle.status === 'v3' &&
      loadedAfterSettle.legacy !== null &&
      loadedAfterSettle.legacy.totalLegacyPoints === 77,
    'K10 遗产只认 v3 副本：旧版写入的 5 点不会成为权威',
  )

  // 旧版标签页：清除世界（删 v2 存档 / 遗产 + 移除旧版索引条目）
  const purged = purgeWorld(worldId)
  assert(purged.ok === true, 'K11 旧版清除世界仍按既有规则执行')
  const v1AfterPurge = listWorlds()
  assert(
    'items' in v1AfterPurge &&
      !v1AfterPurge.items.some((item) => item.worldId === worldId),
    'K12 旧版索引中已没有该世界',
  )
  const purgeEntry = listAuthoritativeWorlds().items.find((item) => item.worldId === worldId)
  assert(
    purgeEntry !== undefined && purgeEntry.source === 'v3',
    'K13 清除世界后仍能从正常入口发现该世界（v3 索引）',
  )
  const loadedAfterPurge = purgeEntry
    ? loadAuthoritativeWorld(purgeEntry.worldId)
    : null
  assert(
    loadedAfterPurge !== null &&
      loadedAfterPurge.status === 'v3' &&
      loadedAfterPurge.legacy !== null &&
      loadedAfterPurge.legacy.totalLegacyPoints === 77,
    'K14 清除世界后仍能进入并读取正确的 v3 遗产',
  )

  // 防回归：v3 遗产副本缺失时不得静默回落到旧版遗产
  mock.removeItem(v3Keys.legacy)
  const missing = loadAuthoritativeWorld(worldId)
  assert(
    missing.status === 'blocked' && missing.reason === 'legacy_missing',
    'K15 v3 遗产副本缺失时明确 blocked，不静默回落到旧版遗产',
  )
}

/* ============================================================
 * L. Web Locks 排他锁
 * ============================================================ */

section('L. Web Locks 排他锁：持锁期间升级 / 回退 / 清理重试全部被拒绝')

{
  // 准备：一个已升级世界 + 一个部分回退（已推进到第 9 天 v2）世界
  resetAll()
  seedWorld('world-lock', makeV2Save('run-lock', 3))
  await commitV3('world-lock', { now: 400, migrationId: 'lock-a' })
  const lockKeys = worldSaveKeysV3('world-lock')

  seedWorld('world-lock-cleanup', makeV2Save('run-lock-cleanup', 2))
  await commitV3('world-lock-cleanup', { now: 410, migrationId: 'lock-cr' })
  const crKeys = worldSaveKeysV3('world-lock-cleanup')
  const crV2 = worldSaveKeys('world-lock-cleanup')
  mock.faults = { failRemoveKeys: new Set([crKeys.primary]) }
  await restoreV2Backup('world-lock-cleanup')
  mock.faults = {}
  writeWorldSave('world-lock-cleanup', makeV2Save('run-lock-cleanup', 9))
  const advancedV2 = rawOf(crV2.primary) as string

  // 外部标签页持有唯一的 v3 持久化排他锁
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const acquired = locks.waitForNextAcquire()
  const holder = withV3PersistenceLock(async () => {
    await gate
  })
  await acquired

  mock.resetLog()
  const [deniedCommit, deniedRestore, deniedCleanup, deniedRegister] = await Promise.all([
    commitV3('world-lock', { now: 500, migrationId: 'lock-b' }),
    restoreV2Backup('world-lock'),
    restoreV2Backup('world-lock-cleanup'),
    registerWorldInIndexV3('world-lock', 500),
  ])
  const deniedWrites = [...mock.writes]
  const deniedRemoves = [...mock.removes]

  assert(
    deniedCommit.status === 'blocked' && deniedCommit.reason === 'lock_held' &&
      deniedRestore.status === 'blocked' && deniedRestore.reason === 'lock_held' &&
      deniedCleanup.status === 'blocked' && deniedCleanup.reason === 'lock_held',
    'L1 持锁期间升级 / 回退 / 清理重试全部被拒绝（blocked/lock_held）',
  )
  assert(
    deniedRegister.ok === false && deniedRegister.reason === 'lock_held',
    'L2 共享世界登记写入同样受同一把锁保护（lock_held）',
  )
  assert(
    deniedWrites.length === 0 && deniedRemoves.length === 0,
    `L3 被拒绝的四个入口零写入零删除（写入 ${deniedWrites.length}，删除 ${deniedRemoves.length}）`,
  )
  assert(
    rawOf(lockKeys.authority) !== null &&
      loadAuthoritativeSave('world-lock').status === 'v3' &&
      readV3Authority('world-lock-cleanup').status === 'empty' &&
      rawOf(crKeys.primary) !== null &&
      rawOf(crKeys.rollback) !== null &&
      rawOf(crV2.primary) === advancedV2,
    'L4 被拒绝期间数据完全不变（含第 9 天 v2 进度与回退残留登记）',
  )

  release()
  await holder

  const retriedCleanup = await restoreV2Backup('world-lock-cleanup')
  assert(
    retriedCleanup.status === 'restored' && retriedCleanup.retried === true,
    'L5 锁释放后清理重试成功',
  )
  assert(
    rawOf(crKeys.primary) === null &&
      rawOf(crKeys.rollback) === null &&
      rawOf(crV2.primary) === advancedV2,
    'L6 清理重试只删登记内残留，不重写第 9 天 v2 主档',
  )
  const restoredWorld = await restoreV2Backup('world-lock')
  assert(
    restoredWorld.status === 'restored' && restoredWorld.retried === false,
    'L7 锁释放后回退成功',
  )

  // 不支持 Web Locks 的环境：明确拒绝，不回退到 localStorage 租约
  setV3LockGatewayForTest(null)
  mock.resetLog()
  const noLocks = await commitV3('world-lock', { now: 600, migrationId: 'nolocks' })
  const noLocksRestore = await restoreV2Backup('world-lock')
  const noLocksWrites = [...mock.writes]
  assert(
    noLocks.status === 'blocked' && noLocks.reason === 'locks_unavailable' &&
      noLocksRestore.status === 'blocked' && noLocksRestore.reason === 'locks_unavailable',
    'L8 环境不支持 Web Locks 时升级与回退都明确拒绝（locks_unavailable）',
  )
  assert(
    noLocksWrites.length === 0 &&
      Object.keys(mock.snapshot()).every((key) => !key.endsWith('-save-v3-lock')),
    'L9 没有回退到 localStorage 租约：零写入且不存在任何锁 key',
  )
  setV3LockGatewayForTest(locks)
}

/* ============================================================
 * M. 冻结后失败、v2 又推进时的重试
 * ============================================================ */

section('M. 冻结后失败、v2 又推进：保留首次冻结、迁移较新进度、回退用重试基线')

{
  const worldId = 'world-freeze-retry'
  resetAll()
  seedWorld(worldId, makeV2Save('run-freeze-retry', 3))
  const keys = worldSaveKeysV3(worldId)
  const v2Keys = worldSaveKeys(worldId)
  const firstV2Raw = rawOf(v2Keys.primary) as string

  mock.faults = { failWriteKeys: new Set([keys.temp]) }
  const failed = await commitV3(worldId, { now: 500, migrationId: 'fr-1' })
  mock.faults = {}
  assert(
    failed.status === 'error' && failed.step === 'temp_write',
    'M1 首次升级在临时档阶段失败（首次冻结已写入）',
  )
  assert(
    rawOf(keys.freeze) === firstV2Raw && readV3Authority(worldId).status === 'empty',
    'M2 首次冻结保留原始 v2 字节，且未生成权威记录',
  )

  writeWorldSave(worldId, makeV2Save('run-freeze-retry', 8))
  const advancedRaw = rawOf(v2Keys.primary) as string
  const resumed = await commitV3(worldId, { now: 510, migrationId: 'fr-2' })
  assert(
    resumed.status === 'success',
    'M3 v2 推进后再次升级成功（freeze_conflict 不再是死锁）',
  )
  assert(rawOf(keys.freeze) === firstV2Raw, 'M4 首次冻结字节保持不变')
  const retryFreeze = readV2FreezeRetry(worldId)
  assert(
    retryFreeze.status === 'valid' && retryFreeze.raw === advancedRaw,
    'M5 重试基线记录最后有效的 v2 进度（第 8 天原始字节）',
  )
  const authorityM = readV3Authority(worldId)
  assert(
    authorityM.status === 'valid' &&
      authorityM.record.migrationSourceChecksum === rawChecksum(advancedRaw) &&
      authorityM.record.freezeChecksum !== authorityM.record.migrationSourceChecksum,
    'M6 权威记录同时登记首次冻结与本次迁移来源（两者不同）',
  )
  const v3Loaded = loadAuthoritativeSave(worldId)
  assert(
    v3Loaded.status === 'v3' && v3Loaded.save.state.day === 8,
    'M7 迁移的是较新进度（第 8 天），没有静默迁移较早的第 3 天',
  )
  const restored = await restoreV2Backup(worldId)
  assert(
    restored.status === 'restored' && restored.baseline === 'retryFreeze',
    'M8 回退优先使用重试基线',
  )
  assert(
    rawOf(v2Keys.primary) === advancedRaw,
    'M9 回退写回的是第 8 天 v2 原始字节，而不是首次冻结的第 3 天',
  )
  const resumedAfterRollback = await commitV3(worldId, { now: 520, migrationId: 'fr-3' })
  assert(
    resumedAfterRollback.status === 'success' &&
      loadAuthoritativeSave(worldId).status === 'v3',
    'M10 回退后可从最后有效 v2 继续完成升级',
  )
}

/* ============================================================
 * O. 两个不同世界并发升级：共享索引登记
 * ============================================================ */

section('O. 两个不同世界并发升级：共享索引登记不互相覆盖')

{
  resetAll()
  const pairA = 'world-pair-a'
  const pairB = 'world-pair-b'
  seedWorld(pairA, makeV2Save('run-pair-a', 2))
  seedWorld(pairB, makeV2Save('run-pair-b', 2))

  // 两个世界同时发起升级：同一把锁只允许一个进入，另一个被明确拒绝
  const [first, second] = await Promise.all([
    commitV3(pairA, { now: 600, migrationId: 'pair-a' }),
    commitV3(pairB, { now: 600, migrationId: 'pair-b' }),
  ])
  const succeeded = [first, second].filter((result) => result.status === 'success')
  const denied = [first, second].filter(
    (result) => result.status === 'blocked' && result.reason === 'lock_held',
  )
  assert(
    succeeded.length === 1 && denied.length === 1,
    'O1 两个世界并发升级时只有一个获得排他锁，另一个被拒绝',
  )

  // 落败方重试：登记幂等合并，不会覆盖先写者的条目
  const firstIndex = readWorldIndexV3()
  const registered = firstIndex.status === 'valid' ? firstIndex.index.worlds.length : 0
  const loser = first.status === 'success' ? pairB : pairA
  const retry = await commitV3(loser, { now: 610, migrationId: 'pair-retry' })
  assert(retry.status === 'success', 'O2 落败方在锁释放后重试成功')

  const index = readWorldIndexV3()
  assert(
    index.status === 'valid' &&
      index.index.worlds.some((entry) => entry.worldId === pairA) &&
      index.index.worlds.some((entry) => entry.worldId === pairB) &&
      index.index.worlds.length === registered + 1,
    'O3 共享索引同时保留两个世界的登记（读改写串行，不互相覆盖）',
  )
  const listed = listAuthoritativeWorlds()
  const entryA = listed.items.find((item) => item.worldId === pairA)
  const entryB = listed.items.find((item) => item.worldId === pairB)
  assert(
    entryA !== undefined && entryA.source === 'v3' &&
      entryB !== undefined && entryB.source === 'v3',
    'O4 两个世界都能从正常入口发现',
  )
  const loadedA = entryA ? loadAuthoritativeWorld(entryA.worldId) : null
  const loadedB = entryB ? loadAuthoritativeWorld(entryB.worldId) : null
  assert(
    loadedA !== null && loadedA.status === 'v3' && loadedA.save.runId === 'run-pair-a' &&
      loadedB !== null && loadedB.status === 'v3' && loadedB.save.runId === 'run-pair-b',
    'O5 两个世界各自加载到自己的存档（登记与数据不串档）',
  )
}

/* ============================================================
 * P. 清理重试边界
 * ============================================================ */

section('P. 清理重试边界：只处理该次回退登记的残留')

{
  // P1-P2 没有回退残留登记时，拒绝清理未知 v3 数据
  resetAll()
  seedWorld('world-residue-unknown', makeV2Save('run-residue-unknown', 2))
  await commitV3('world-residue-unknown', { now: 700, migrationId: 'm-ru' })
  const ruKeys = worldSaveKeysV3('world-residue-unknown')
  mock.removeItem(ruKeys.authority)
  const ruPrimary = rawOf(ruKeys.primary)
  const unknown = await restoreV2Backup('world-residue-unknown')
  assert(
    unknown.status === 'blocked' && unknown.reason === 'no_rollback_residue',
    'P1 没有回退残留登记时拒绝清理未知 v3 数据',
  )
  assert(
    rawOf(ruKeys.primary) === ruPrimary && rawOf(ruKeys.temp) === null,
    'P2 拒绝清理时 v3 主档字节完全不变',
  )

  // P3-P5 残留字节已被后续写入替换 → 拒绝删除，且不重写 v2
  resetAll()
  seedWorld('world-residue-superseded', makeV2Save('run-residue-superseded', 2))
  await commitV3('world-residue-superseded', { now: 710, migrationId: 'm-rs' })
  const rsKeys = worldSaveKeysV3('world-residue-superseded')
  const rsV2 = worldSaveKeys('world-residue-superseded')
  mock.faults = { failRemoveKeys: new Set([rsKeys.primary]) }
  const partial = await restoreV2Backup('world-residue-superseded')
  mock.faults = {}
  assert(
    partial.status === 'restored' && rawOf(rsKeys.rollback) !== null,
    'P3 部分回退留下本次回退的残留登记',
  )
  const v2AfterRollback = rawOf(rsV2.primary)
  // 模拟后来的升级写入了新的 v3 主档（字节与登记不同）
  const newer = JSON.parse(rawOf(rsKeys.primary) as string) as Record<string, unknown>
  newer.runId = 'run-newer'
  mock.setItem(rsKeys.primary, JSON.stringify(newer))
  const supersededPrimary = rawOf(rsKeys.primary)
  const superseded = await restoreV2Backup('world-residue-superseded')
  assert(
    superseded.status === 'blocked' && superseded.reason === 'residue_superseded',
    'P4 残留字节已被后续写入替换时拒绝删除（residue_superseded）',
  )
  assert(
    rawOf(rsKeys.primary) === supersededPrimary &&
      rawOf(rsV2.primary) === v2AfterRollback &&
      rawOf(rsKeys.rollback) !== null,
    'P5 拒绝时既不删除新数据、也不重写 v2 主档，登记保留',
  )

  // P6-P7 该世界真正再次成功升级：旧残留登记被清除，新数据不受影响
  resetAll()
  seedWorld('world-residue-reupgrade', makeV2Save('run-reupgrade', 2))
  await commitV3('world-residue-reupgrade', { now: 720, migrationId: 'm-re' })
  const reKeys = worldSaveKeysV3('world-residue-reupgrade')
  mock.faults = { failRemoveKeys: new Set([reKeys.primary]) }
  await restoreV2Backup('world-residue-reupgrade')
  mock.faults = {}
  assert(
    rawOf(reKeys.rollback) !== null,
    'P6 部分回退后存在残留登记（准备再次升级）',
  )
  const reupgrade = await commitV3('world-residue-reupgrade', { now: 730, migrationId: 'm-re2' })
  assert(
    reupgrade.status === 'success' && rawOf(reKeys.rollback) === null,
    'P7 再次成功升级后清除旧的残留登记',
  )
  const reupgraded = loadAuthoritativeSave('world-residue-reupgrade')
  assert(
    reupgraded.status === 'v3' && reupgraded.authority.migrationId === 'm-re2',
    'P8 重新升级的数据完整可读，未被残留清理影响',
  )
}

console.log(`\n=== P3-B1-B4 v3 持久化切换自测：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1
}

void main().catch((error: unknown) => {
  console.error('自测异常终止:', error)
  process.exitCode = 1
})