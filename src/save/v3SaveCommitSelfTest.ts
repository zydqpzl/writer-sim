/**
 * P3-B1-B4 第二批：v3 连续保存与正式运行入口自测
 *
 * 运行：npx tsx src/save/v3SaveCommitSelfTest.ts
 *
 * 覆盖：
 * A. 首次保存与连续保存：提交版本递增、上一版基线、读取始终是最近提交；
 * B. 锁内校验：worldId / runId / 提交版本；落后页面不能覆盖较新提交；
 * C. 故障注入：上一版备份 / 临时档 / 主档 / 校验信息写入失败后的可恢复状态；
 * D. Web Locks 不可用或锁被占用：明确拒绝、零写入；
 * E. 清档：提交点先撤销进行中存局，残留不参与权威读取；
 * F. 遗产：v3 独占副本 + 权威校验和，旧版遗产字节不变；
 * G. 新建 v3 世界：独立创建路径（无任何 v2 主档 / 遗产 / 旧版登记）、可发现、可进入；
 * H. 升级入口：回读成功才算可进入；旧版标签页改写或删档不影响 v3；
 * I. 主档被外部篡改：阻断且不回落到 v2；
 * J. A→B→A：两个 v3 世界互不串档，当前指针写在 v3 索引；
 * K. 统一已提交基线：失败恢复后读档与保存使用同一判定；
 * L. 遗产提交可恢复：失败后读取回到上一份已提交遗产；
 * M. 重开 / 结算：整单锁内校验、失败重试不重复发卡 / 发奖；
 * N. 单提交点：候选遗产已写入而权威未提交时的失败、提交成功后旧页面重试、携带卡可恢复。
 */

import {
  saveWorldRegistry,
  worldSaveKeys,
  worldSaveKeysV3,
  writeWorldSave,
  writeWorldLegacy,
  loadWorldRegistry,
  WORLD_INDEX_V3_KEY,
} from './index'
import {
  commitV3,
  readV3Authority,
  readWorldIndexV3,
  setCurrentWorldV3,
  setV3LockGatewayForTest,
  rawChecksum,
  withV3PersistenceLock,
} from './v3Authority'
import type { V3AuthorityRecord, V3LockGateway } from './v3Authority'
import {
  clearV3Save,
  commitV3Save,
  readV3Legacy,
  readV3Save,
  restartV3Run,
  settleV3Run,
  writeV3Legacy,
} from './v3SaveCommit'
import {
  createV3World,
  hasActiveV3Run,
  listRuntimeWorlds,
  resolveV3Boot,
  selectRuntimeWorld,
  upgradeWorldToV3,
} from './v3WorldRuntime'
import { migrateV2ToV3 } from './platformMigrationV3'
import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import type { GameSave } from './saveTypes'
import { buildNewRunSnapshot } from './newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'

/* ============================================================
 * Mock 环境
 * ============================================================ */

class MockLocalStorage implements Storage {
  private store = new Map<string, string>()
  failWriteKeys = new Set<string>()
  writes: string[] = []

  get length(): number {
    return this.store.size
  }
  clear(): void {
    this.store.clear()
  }
  key(index: number): string | null {
    return Array.from(this.store.keys())[index] ?? null
  }
  getItem(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    if (this.failWriteKeys.has(key)) throw new Error(`注入写入失败: ${key}`)
    this.writes.push(key)
    this.store.set(key, value)
  }
  removeItem(key: string): void {
    this.store.delete(key)
  }
  resetFaults(): void {
    this.failWriteKeys.clear()
    this.writes = []
  }
  has(key: string): boolean {
    return this.store.has(key)
  }
  keys(): string[] {
    return Array.from(this.store.keys())
  }
}

/** 单锁 Web Locks 等价实现：ifAvailable 立即拒绝，不排队 */
class MockWebLocks implements V3LockGateway {
  held = false
  async request<T>(
    name: string,
    options: { ifAvailable: boolean },
    callback: (lock: unknown) => T | Promise<T>,
  ): Promise<T> {
    if (this.held) {
      if (options.ifAvailable) return (await callback(null)) as T
      throw new Error('测试锁不支持排队等待')
    }
    this.held = true
    try {
      return (await callback({ name })) as T
    } finally {
      this.held = false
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

const WORLD_A = 'world-commit-a'
const WORLD_B = 'world-commit-b'

function resetAll(): void {
  mock.clear()
  mock.resetFaults()
  locks.held = false
}

function makeV2Save(runId: string, day = 3): GameSave {
  const { save } = buildNewRunSnapshot(
    createDefaultLegacyProfile(),
    { profession: 'WRITER' },
    20261217,
  )
  save.runId = runId
  save.state = { ...save.state, day }
  return save
}

function seedV2World(worldId: string, runId: string): GameSave {
  const save = makeV2Save(runId)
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
  const written = writeWorldSave(worldId, save)
  if (written.status !== 'success') throw new Error(written.error)
  writeWorldLegacy(worldId, createDefaultLegacyProfile())
  return save
}

/** 以升级方式建立一个 v3 权威世界，返回初始 v3 存档 */
async function upgrade(worldId: string): Promise<GameSaveV3> {
  const v2 = seedV2World(worldId, `run-${worldId}`)
  const result = await commitV3(worldId, { now: 1000 })
  if (result.status !== 'success' && result.status !== 'already_v3') {
    throw new Error(`升级失败: ${result.status} ${'error' in result ? result.error : ''}`)
  }
  const loaded = readV3Save(worldId)
  if (loaded.status !== 'ok') throw new Error('升级后无法读取 v3 存档')
  assert(
    loaded.save.runId === v2.runId,
    `${worldId} 升级产出的 v3 存档沿用原 runId`,
  )
  return loaded.save
}

function clonedSave(save: GameSaveV3, day: number): GameSaveV3 {
  return {
    ...save,
    savedAt: 900000 + day,
    state: { ...save.state, day },
  }
}

/** 构造一份合法的 v3 存档（新建 v3 世界的首份提交用） */
function makeV3Save(runId: string, day = 1): GameSaveV3 {
  const migrated = migrateV2ToV3(makeV2Save(runId, day))
  if (!migrated.ok) throw new Error('构造 v3 存档失败')
  return migrated.save
}

/** 快照一个世界的全部 v3 存储字节（用于「零写入」断言） */
function v3KeySnapshot(worldId: string): Record<string, string | null> {
  const keys = worldSaveKeysV3(worldId)
  const out: Record<string, string | null> = {}
  for (const key of [
    keys.primary,
    keys.temp,
    keys.prev,
    keys.prevTemp,
    keys.legacy,
    keys.legacyTemp,
    keys.legacyPrev,
    keys.authority,
    keys.authorityTemp,
  ]) {
    out[key] = mock.getItem(key)
  }
  return out
}

function sameSnapshot(
  a: Record<string, string | null>,
  b: Record<string, string | null>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) {
    if (a[key] !== b[key]) return false
  }
  return true
}

/**
 * 只包含「权威可读数据」的字节快照：人生档主档 / 上一版 / 权威记录。
 * 故障注入时允许出现 `-legacy-v3.prev` 与未提交的遗产副本，
 * 但它们的可见性由权威记录登记的校验和决定，不属于已提交数据。
 */
function authoritativeV3Snapshot(worldId: string): Record<string, string | null> {
  const keys = worldSaveKeysV3(worldId)
  const out: Record<string, string | null> = {}
  for (const key of [keys.primary, keys.prev, keys.authority]) {
    out[key] = mock.getItem(key)
  }
  return out
}

/** 读取当前提交版本（权威记录不可用时返回 -1） */
function revisionOf(worldId: string): number {
  const authority = readV3Authority(worldId)
  return authority.status === 'valid' ? authority.record.saveRevision : -1
}

/** 读取权威记录（不可用时返回 null） */
function authorityRecord(worldId: string): V3AuthorityRecord | null {
  const authority = readV3Authority(worldId)
  return authority.status === 'valid' ? authority.record : null
}

async function main(): Promise<void> {
  /* ============================================================
   * A. 首次保存与连续保存
   * ============================================================ */
  section('A. 连续保存：提交版本、上一版基线与读取')

  resetAll()
  const initial = await upgrade(WORLD_A)
  const authority0 = readV3Authority(WORLD_A)
  assert(
    authority0.status === 'valid' && authority0.record.saveRevision === 0,
    'A1 升级即第 0 版提交，runId 登记为当前存局',
  )

  const first = await commitV3Save(WORLD_A, clonedSave(initial, 4), {
    baseRevision: 0,
    baseRunId: initial.runId,
    runId: initial.runId,
    now: 2000,
  })
  assert(first.status === 'success' && first.revision === 1, 'A2 首次保存成功且提交版本推进到 1')
  const afterFirst = readV3Save(WORLD_A)
  assert(
    afterFirst.status === 'ok' && afterFirst.save.state.day === 4,
    'A3 保存后读取到最新内容',
  )
  assert(
    afterFirst.status === 'ok' && afterFirst.recoveredFrom === 'primary',
    'A4 正常状态只读主档，不使用上一版',
  )

  const second = await commitV3Save(WORLD_A, clonedSave(initial, 5), {
    baseRevision: 1,
    baseRunId: initial.runId,
    runId: initial.runId,
    now: 3000,
  })
  assert(second.status === 'success' && second.revision === 2, 'A5 连续保存提交版本递增')
  const authority2 = readV3Authority(WORLD_A)
  assert(
    authority2.status === 'valid' &&
      authority2.record.prevSaveChecksum === rawChecksum(mock.getItem(worldSaveKeysV3(WORLD_A).prev) ?? ''),
    'A6 上一版备份的校验和与权威记录一致',
  )
  const afterSecond = readV3Save(WORLD_A)
  assert(
    afterSecond.status === 'ok' && afterSecond.save.state.day === 5 && afterSecond.revision === 2,
    'A7 读取到第 2 版提交（第 5 天）',
  )

  /* ============================================================
   * B. 锁内校验
   * ============================================================ */
  section('B. 锁内校验：worldId / runId / 提交版本')

  const staleRevision = await commitV3Save(WORLD_A, clonedSave(initial, 6), {
    baseRevision: 1,
    baseRunId: initial.runId,
    runId: initial.runId,
  })
  assert(
    staleRevision.status === 'stale' && staleRevision.reason === 'stale_revision',
    'B1 读档版本落后（1 < 2）时拒绝提交',
  )
  const staleRun = await commitV3Save(WORLD_A, clonedSave(initial, 6), {
    baseRevision: 2,
    baseRunId: 'run-other-tab',
    runId: initial.runId,
  })
  assert(staleRun.status === 'stale' && staleRun.reason === 'stale_run', 'B2 runId 不符时拒绝提交')
  const stillDay5 = readV3Save(WORLD_A)
  assert(
    stillDay5.status === 'ok' && stillDay5.save.state.day === 5,
    'B3 被拒绝的过时快照没有覆盖较新提交',
  )

  // 两个页面从同一快照出发：先到者成功，后到者被拒
  const tabA = commitV3Save(WORLD_A, clonedSave(initial, 7), {
    baseRevision: 2,
    baseRunId: initial.runId,
    runId: initial.runId,
  })
  const tabB = commitV3Save(WORLD_A, clonedSave(initial, 8), {
    baseRevision: 2,
    baseRunId: initial.runId,
    runId: initial.runId,
  })
  const [resultA, resultB] = await Promise.all([tabA, tabB])
  const outcomes = [resultA.status, resultB.status]
  assert(
    outcomes.filter((status) => status === 'success').length === 1,
    'B4 同版本的两个页面只有一个提交成功（另一个被锁或版本校验拒绝）',
  )
  const loser = resultA.status === 'success' ? resultB : resultA
  assert(
    loser.status === 'stale' || (loser.status === 'blocked' && loser.reason === 'lock_held'),
    'B5 落败方要么在锁上被拒、要么因版本落后被拒',
  )
  // 落后页面在锁释放后重试：版本已被推进，仍然不能覆盖
  const retryLoser = await commitV3Save(
    WORLD_A,
    clonedSave(initial, resultA.status === 'success' ? 9 : 10),
    { baseRevision: 2, baseRunId: initial.runId, runId: initial.runId },
  )
  assert(
    retryLoser.status === 'stale' && retryLoser.reason === 'stale_revision',
    'B6 落后页面在锁释放后重试仍被版本校验拒绝',
  )
  const winner = resultA.status === 'success' ? 7 : 8
  const afterRace = readV3Save(WORLD_A)
  assert(
    afterRace.status === 'ok' && afterRace.save.state.day === winner,
    'B7 最终存局与成功提交者一致，落败方后续重试也没有写入',
  )

  /* ============================================================
   * C. 故障注入
   * ============================================================ */
  section('C. 写入失败：主档与校验信息之间的可恢复性')

  const baseRevision = afterRace.status === 'ok' ? afterRace.revision : 0
  const runId = initial.runId

  for (const step of ['prev_write', 'temp_write', 'primary_write'] as const) {
    const before = readV3Save(WORLD_A)
    const result = await commitV3Save(WORLD_A, clonedSave(initial, 20), {
      baseRevision,
      baseRunId: runId,
      runId,
      failAt: step,
    })
    const after = readV3Save(WORLD_A)
    assert(
      result.status === 'blocked' && result.recoverable,
      `C1 ${step} 失败返回可恢复的阻断结果`,
    )
    assert(
      before.status === 'ok' &&
        after.status === 'ok' &&
        after.raw === before.raw &&
        after.revision === before.revision,
      `C2 ${step} 失败后已提交版本与字节完全不变`,
    )
  }

  const beforeAuthorityFail = readV3Save(WORLD_A)
  const authorityFail = await commitV3Save(WORLD_A, clonedSave(initial, 33), {
    baseRevision,
    baseRunId: runId,
    runId,
    failAt: 'authority_write',
  })
  assert(
    authorityFail.status === 'blocked' && authorityFail.step === 'authority_write',
    'C3 校验信息写入失败：提交点未完成',
  )
  const recovered = readV3Save(WORLD_A)
  assert(
    recovered.status === 'ok' &&
      recovered.recoveredFrom === 'prev' &&
      recovered.save.state.day === (beforeAuthorityFail.status === 'ok' ? beforeAuthorityFail.save.state.day : -1),
    'C4 重启读取恢复最近一次成功提交（不是新写入但未提交的内容）',
  )

  // 恢复后的状态仍可继续提交：基线是旧版本，不是被注入的新内容
  const resume = await commitV3Save(WORLD_A, clonedSave(initial, 34), {
    baseRevision: recovered.status === 'ok' ? recovered.revision : baseRevision,
    baseRunId: runId,
    runId,
  })
  assert(resume.status === 'success', 'C5 恢复后可继续正常提交')

  // 主档被外部篡改：阻断，不回落到 v2
  const keysA = worldSaveKeysV3(WORLD_A)
  const goodBeforeTamper = readV3Save(WORLD_A)
  mock.setItem(keysA.primary, '{"schemaVersion":3,"tampered":true}')
  const tampered = readV3Save(WORLD_A)
  assert(
    tampered.status === 'blocked' && tampered.reason === 'checksum_mismatch',
    'C6 主档被篡改时阻断（不回落到 v2、也不猜测内容）',
  )
  // 还原被篡改的主档，继续后续用例
  if (goodBeforeTamper.status === 'ok') mock.setItem(keysA.primary, goodBeforeTamper.raw)

  /* ============================================================
   * D. 锁不可用 / 被占用
   * ============================================================ */
  section('D. Web Locks 不可用或锁被占用：明确拒绝、零写入')

  const stable = readV3Save(WORLD_A)
  const stableRaw = stable.status === 'ok' ? stable.raw : null
  const stableRevision = stable.status === 'ok' ? stable.revision : 0

  setV3LockGatewayForTest(null)
  const unavailable = await commitV3Save(WORLD_A, clonedSave(initial, 40), {
    baseRevision: stableRevision,
    baseRunId: runId,
    runId,
  })
  assert(
    unavailable.status === 'blocked' && unavailable.reason === 'locks_unavailable',
    'D1 Web Locks 不可用时明确拒绝（不回退 localStorage 租约）',
  )
  const afterUnavailable = readV3Save(WORLD_A)
  assert(
    afterUnavailable.status === 'ok' && afterUnavailable.raw === stableRaw,
    'D2 拒绝时没有产生任何写入',
  )
  setV3LockGatewayForTest(locks)

  let release: (() => void) | null = null
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const holding = withV3PersistenceLock(async () => {
    await gate
    return 'done'
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  const held = await commitV3Save(WORLD_A, clonedSave(initial, 41), {
    baseRevision: stableRevision,
    baseRunId: runId,
    runId,
  })
  assert(held.status === 'blocked' && held.reason === 'lock_held', 'D3 锁被其他页面持有时拒绝保存')
  release!()
  await holding
  const afterHeld = readV3Save(WORLD_A)
  assert(afterHeld.status === 'ok' && afterHeld.raw === stableRaw, 'D4 锁占用期间同样零写入')

  /* ============================================================
   * E. 清档
   * ============================================================ */
  section('E. 清档：提交点先撤销进行中存局')

  const beforeClear = readV3Save(WORLD_A)
  const clearBase = beforeClear.status === 'ok' ? beforeClear.revision : 0
  const cleared = await clearV3Save(WORLD_A, clearBase, 5000)
  assert(cleared.status === 'success' && cleared.revision === clearBase + 1, 'E1 清档成功并推进提交版本')
  const emptyAfterClear = readV3Save(WORLD_A)
  assert(emptyAfterClear.status === 'empty', 'E2 清档后读取为「无进行中存局」')
  const legacyAfterClear = readV3Legacy(WORLD_A)
  assert(legacyAfterClear.status === 'ok', 'E3 清档不影响 v3 遗产')
  const newRun = await commitV3Save(WORLD_A, { ...clonedSave(initial, 1), runId: 'run-after-clear' }, {
    baseRevision: cleared.status === 'success' ? cleared.revision : 0,
    baseRunId: null,
    runId: 'run-after-clear',
  })
  assert(newRun.status === 'success', 'E4 清档后可以以新 runId 建立新局')

  /* ============================================================
   * F. 遗产
   * ============================================================ */
  section('F. 遗产：v3 独占副本与旧版隔离')

  const legacyBefore = readV3Legacy(WORLD_A)
  const v2LegacyRawBefore = mock.getItem(worldSaveKeys(WORLD_A).legacy)
  const upgraded = createDefaultLegacyProfile()
  upgraded.totalLegacyPoints = 321
  upgraded.keptCardIds = []
  const legacyWrite = await writeV3Legacy(WORLD_A, upgraded)
  assert(legacyWrite.status === 'success', 'F1 v3 遗产写入成功')
  const legacyAfter = readV3Legacy(WORLD_A)
  assert(
    legacyAfter.status === 'ok' && legacyAfter.profile.totalLegacyPoints === 321,
    'F2 读取到新遗产（只认 v3 独占副本）',
  )
  assert(
    legacyBefore.status === 'ok' && legacyBefore.profile.totalLegacyPoints !== 321,
    'F3 写入前遗产与写入后不同（确认确实更新）',
  )
  assert(
    mock.getItem(worldSaveKeys(WORLD_A).legacy) === v2LegacyRawBefore,
    'F4 旧版遗产 key 字节完全未变',
  )

  /* ============================================================
   * G. 新建 v3 世界
   * ============================================================ */
  section('G. 新建 v3 世界：独立创建路径')

  resetAll()
  const created = await createV3World({ worldName: '新 v3 世界' })
  assert(created.status === 'created', 'G1 新建 v3 世界成功')
  const createdId = created.status === 'created' ? created.worldId : ''
  const createdKeys = worldSaveKeysV3(createdId)
  assert(
    mock.has(createdKeys.authority) && mock.has(createdKeys.legacy),
    'G2 写入 v3 权威记录与独占遗产',
  )
  assert(
    !mock.has(createdKeys.primary) && !mock.has(createdKeys.temp),
    'G2b 不预写首局存档（启动后是 v3_new_game，由玩家选完职业再提交）',
  )
  assert(
    !mock.has(worldSaveKeys(createdId).primary) &&
      !mock.has(worldSaveKeys(createdId).legacy) &&
      !mock.has(worldSaveKeys(createdId).temp),
    'G3 没有写入任何 v2 人生档或遗产（不伪造 v2 来源）',
  )
  assert(loadWorldRegistry().status === 'empty', 'G4 旧版世界索引未被改写')
  const createdIndex = readWorldIndexV3()
  assert(
    createdIndex.status === 'valid' && createdIndex.index.currentWorldId === createdId,
    'G5 v3 索引登记并指向新世界',
  )
  const createdBoot = resolveV3Boot()
  assert(
    createdBoot.status === 'v3_new_game' && createdBoot.worldId === createdId,
    'G6 启动解析进入新建 v3 世界的新局（等待职业选择）',
  )
  assert(!hasActiveV3Run(createdId), 'G6b 新建世界当前没有进行中的存局')
  const firstCommit = await commitV3Save(createdId, makeV3Save('run-created', 1), {
    baseRevision: createdBoot.status === 'v3_new_game' ? createdBoot.revision : 0,
    baseRunId: null,
  })
  assert(firstCommit.status === 'success', 'G6c 新局首份存档走正式 v3 提交协议')
  const createdBootAfterFirst = resolveV3Boot()
  assert(
    createdBootAfterFirst.status === 'v3_restored' &&
      createdBootAfterFirst.save.runId === 'run-created',
    'G6d 首份存档提交后启动解析走 v3 恢复',
  )
  const listed = listRuntimeWorlds()
  assert(
    listed.items.some((item) => item.worldId === createdId && item.source === 'v3'),
    'G7 新世界在正常世界入口可发现且标记为 v3',
  )

  /* ============================================================
   * H. 升级入口与旧版隔离
   * ============================================================ */
  section('H. 升级入口：回读成功才可进入；旧版操作不影响 v3')

  resetAll()
  seedV2World(WORLD_B, 'run-upgrade-b')
  const upgradedResult = await upgradeWorldToV3(WORLD_B)
  assert(
    upgradedResult.status === 'upgraded' || upgradedResult.status === 'already_v3',
    'H1 旧世界升级为 v3 并回读成功',
  )
  const bootAfterUpgrade = resolveV3Boot()
  assert(
    bootAfterUpgrade.status === 'v3_restored' && bootAfterUpgrade.worldId === WORLD_B,
    'H2 升级后启动解析走 v3（不再走 v2 日结）',
  )
  const v3RawBeforeOldOps = mock.getItem(worldSaveKeysV3(WORLD_B).primary)
  const v3LegacyBeforeOldOps = mock.getItem(worldSaveKeysV3(WORLD_B).legacy)
  // 旧版标签页继续自动保存 + 清除世界
  writeWorldSave(WORLD_B, makeV2Save('run-old-tab', 99))
  writeWorldLegacy(WORLD_B, { ...createDefaultLegacyProfile(), totalLegacyPoints: 999 })
  saveWorldRegistry({ schemaVersion: 1, currentWorldId: null, worlds: [] })
  assert(
    mock.getItem(worldSaveKeysV3(WORLD_B).primary) === v3RawBeforeOldOps &&
      mock.getItem(worldSaveKeysV3(WORLD_B).legacy) === v3LegacyBeforeOldOps,
    'H3 旧版自动保存 / 改写遗产 / 清除世界后 v3 数据字节不变',
  )
  const discovered = listRuntimeWorlds()
  assert(
    discovered.items.some((item) => item.worldId === WORLD_B && item.source === 'v3'),
    'H4 旧版清档后世界仍从正常入口可发现',
  )
  const reloadedAfterOldOps = resolveV3Boot()
  assert(
    reloadedAfterOldOps.status === 'v3_restored' && reloadedAfterOldOps.worldId === WORLD_B,
    'H5 旧版清档后仍可进入并读取 v3 存档',
  )

  /* ============================================================
   * I. A→B→A
   * ============================================================ */
  section('I. A→B→A：两个 v3 世界不串档')

  resetAll()
  const a = await createV3World({ worldName: '世界A' })
  const b = await createV3World({ worldName: '世界B' })
  assert(a.status === 'created' && b.status === 'created', 'I1 两个 v3 世界创建成功')
  const worldA = a.status === 'created' ? a.worldId : ''
  const worldB = b.status === 'created' ? b.worldId : ''

  const bootB1 = resolveV3Boot()
  assert(
    bootB1.status === 'v3_new_game' && bootB1.worldId === worldB,
    'I2 创建后当前世界是 B（新局，等待职业选择）',
  )
  const bBase = bootB1.status === 'v3_new_game' ? bootB1.revision : 0
  const bSave = makeV3Save('run-world-b', 12)
  const bCommit = await commitV3Save(worldB, bSave, {
    baseRevision: bBase,
    baseRunId: null,
  })
  assert(bCommit.status === 'success', 'I3 B 世界首份保存成功')

  const bootA1 = resolveV3Boot()
  const aBase = bootA1.status === 'v3_new_game' ? bootA1.revision : 0
  const aSave = makeV3Save('run-world-a', 21)
  const aFirstCommit = await commitV3Save(worldA, aSave, {
    baseRevision: aBase,
    baseRunId: null,
  })
  assert(aFirstCommit.status === 'success', 'I4 A 世界首份保存成功')

  const selectA = await selectRuntimeWorld(worldA)
  assert(selectA.status === 'ok' && selectA.source === 'v3', 'I5 切换到 A（v3 指针写在同一把锁内）')
  const bootA = resolveV3Boot()
  assert(
    bootA.status === 'v3_restored' && bootA.worldId === worldA && bootA.save.state.day === 21,
    'I6 切到 A 后启动解析读取 A 的第 21 天',
  )
  assert(
    bootA.status === 'v3_restored' && bootA.runId !== bSave.runId,
    'I7 A 的 runId 与 B 不同（不串档）',
  )
  const aCommit =
    bootA.status === 'v3_restored'
      ? await commitV3Save(worldA, clonedSave(bootA.save, 22), {
          baseRevision: bootA.revision,
          baseRunId: bootA.runId,
        })
      : null
  assert(aCommit !== null && aCommit.status === 'success', 'I8 A 世界继续保存成功')

  const selectB = await selectRuntimeWorld(worldB)
  assert(selectB.status === 'ok', 'I9 切回 B')
  const bootB2 = resolveV3Boot()
  assert(
    bootB2.status === 'v3_restored' && bootB2.save.state.day === 12,
    'I10 B 恢复到自己的第 12 天进度，未被 A 覆盖',
  )
  assert(
    bootB2.status === 'v3_restored' && bootB2.worldId === worldB,
    'I11 当前世界回到 B',
  )
  assert(mock.getItem(worldSaveKeys(worldA).primary) === null, 'I12 两个 v3 世界都没有产生 v2 主档')

  const indexNow = readWorldIndexV3()
  assert(
    indexNow.status === 'valid' &&
      indexNow.index.currentWorldId === worldB &&
      indexNow.index.worlds.length === 2,
    'I13 v3 索引保留两个世界登记，当前指针为 B',
  )

  /* ============================================================
   * J. 提交版本与 v2 权威无关
   * ============================================================ */
  section('J. v3 保存不使用也不改写 v2 权威数据')

  const v1RegistryBefore = mock.getItem('freelancer-survival-worlds-v1')
  await setCurrentWorldV3(worldA)
  assert(
    mock.getItem('freelancer-survival-worlds-v1') === v1RegistryBefore,
    'J1 v3 世界切换不改写旧版世界索引',
  )
  const indexRawBefore = mock.getItem(WORLD_INDEX_V3_KEY)
  assert(
    indexRawBefore !== null && JSON.parse(indexRawBefore).schemaVersion === 1,
    'J2 v3 索引仍是 schemaVersion 1（新增字段可选）',
  )
  const finalSave = readV3Save(worldA)
  assert(
    finalSave.status === 'ok' && finalSave.save.schemaVersion === CANDIDATE_V3_SCHEMA_VERSION,
    'J3 v3 主档版本为候选 v3',
  )

  /* ============================================================
   * K. 统一已提交基线：读档与保存使用同一判定
   * ============================================================ */
  section('K. 统一已提交基线：失败恢复后读档与保存一致')

  // K.1 旧档升级至 revision 0 → 首份保存的权威写入失败
  resetAll()
  const upgradeInitial = await upgrade(WORLD_A)
  const firstFail = await commitV3Save(WORLD_A, clonedSave(upgradeInitial, 9), {
    baseRevision: 0,
    baseRunId: upgradeInitial.runId,
    runId: upgradeInitial.runId,
    failAt: 'authority_write',
  })
  assert(
    firstFail.status === 'blocked' && firstFail.step === 'authority_write',
    'K1 升级后首份保存的权威写入被注入失败',
  )
  const recoveredAfterFail = readV3Save(WORLD_A)
  assert(
    recoveredAfterFail.status === 'ok' &&
      recoveredAfterFail.recoveredFrom === 'prev' &&
      recoveredAfterFail.save.state.day === upgradeInitial.state.day &&
      recoveredAfterFail.revision === 0,
    'K2 刷新读档恢复到升级时的已提交进度（revision 0，从上一版恢复）',
  )
  assert(revisionOf(WORLD_A) === 0, 'K3 失败的提交没有推进提交版本')
  const retryAfterFail = await commitV3Save(
    WORLD_A,
    clonedSave(recoveredAfterFail.status === 'ok' ? recoveredAfterFail.save : upgradeInitial, 10),
    { baseRevision: 0, baseRunId: upgradeInitial.runId, runId: upgradeInitial.runId },
  )
  assert(
    retryAfterFail.status === 'success' && retryAfterFail.revision === 1,
    'K4 解除故障后重试成功（辅助字段为空时同一基线判定仍可用）',
  )

  // K.2 新建 v3 世界：首份存档成功后的下一次提交失败
  resetAll()
  const createdK = await createV3World({ worldName: '基线测试世界' })
  const worldK = createdK.status === 'created' ? createdK.worldId : ''
  const firstOk = await commitV3Save(worldK, makeV3Save('run-k', 3), {
    baseRevision: 0,
    baseRunId: null,
  })
  assert(firstOk.status === 'success' && firstOk.revision === 1, 'K5 新建世界首份存档提交成功')
  const secondFail = await commitV3Save(worldK, makeV3Save('run-k', 4), {
    baseRevision: 1,
    baseRunId: 'run-k',
    failAt: 'authority_write',
  })
  assert(
    secondFail.status === 'blocked' && secondFail.step === 'authority_write',
    'K6 第二次提交的权威写入被注入失败',
  )
  const recoveredSecond = readV3Save(worldK)
  assert(
    recoveredSecond.status === 'ok' &&
      recoveredSecond.recoveredFrom === 'prev' &&
      recoveredSecond.save.state.day === 3 &&
      recoveredSecond.revision === 1,
    'K7 刷新读档恢复到首份已提交存档（第 3 天 / revision 1）',
  )
  const retrySecond = await commitV3Save(worldK, makeV3Save('run-k', 5), {
    baseRevision: 1,
    baseRunId: 'run-k',
  })
  assert(
    retrySecond.status === 'success' && retrySecond.revision === 2,
    'K8 解除故障后重试成功并推进到 revision 2',
  )

  /* ============================================================
   * L. 遗产提交可恢复
   * ============================================================ */
  section('L. 遗产提交：上一份已提交遗产可恢复')

  resetAll()
  await upgrade(WORLD_A)
  const legacyCommitted0 = readV3Legacy(WORLD_A)
  assert(legacyCommitted0.status === 'ok', 'L0 升级后存在已提交遗产')
  const p1 = { ...createDefaultLegacyProfile(), totalLegacyPoints: 88, totalRuns: 1 }
  const legacyFail = await writeV3Legacy(WORLD_A, p1, { failAt: 'authority_write' })
  assert(
    legacyFail.status === 'blocked' && legacyFail.reason === 'authority_write_failed',
    'L1 遗产副本写入后、权威记录提交前失败',
  )
  const legacyAfterFail = readV3Legacy(WORLD_A)
  assert(
    legacyAfterFail.status === 'ok' &&
      legacyAfterFail.recoveredFrom === 'prev' &&
      legacyAfterFail.profile.totalLegacyPoints === 0,
    'L2 读取恢复到上一份已提交遗产',
  )
  const saveAfterLegacyFail = readV3Save(WORLD_A)
  assert(saveAfterLegacyFail.status === 'ok', 'L3 人生档不受影响，仍可读取')
  const bootAfterLegacyFail = resolveV3Boot()
  assert(
    bootAfterLegacyFail.status === 'v3_restored' &&
      bootAfterLegacyFail.legacy.totalLegacyPoints === 0 &&
      bootAfterLegacyFail.legacyRecoveredFrom === 'prev',
    'L4 启动解析不阻断，使用上一份已提交遗产',
  )
  assert(
    bootAfterLegacyFail.status === 'v3_restored' && bootAfterLegacyFail.warnings.length > 0,
    'L5 恢复事件以警告上报，不静默隐藏',
  )
  const legacyRetry = await writeV3Legacy(WORLD_A, p1)
  assert(legacyRetry.status === 'success', 'L6 继续操作：重试遗产提交成功')
  const legacyAfterRetry = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRetry.status === 'ok' &&
      legacyAfterRetry.profile.totalLegacyPoints === 88 &&
      legacyAfterRetry.recoveredFrom === 'primary',
    'L7 重试后读取到新遗产',
  )
  const legacyEarlyFail = await writeV3Legacy(
    WORLD_A,
    { ...p1, totalLegacyPoints: 999 },
    { failAt: 'legacy_write' },
  )
  const legacyAfterEarlyFail = readV3Legacy(WORLD_A)
  assert(
    legacyEarlyFail.status === 'blocked' &&
      legacyAfterEarlyFail.status === 'ok' &&
      legacyAfterEarlyFail.profile.totalLegacyPoints === 88,
    'L8 副本写入阶段失败时遗产完全不变',
  )

  /* ============================================================
   * M. 重开 / 结算：整单锁内校验与失败重试
   * ============================================================ */
  section('M. 重开 / 结算：整单锁内校验 worldId / runId / 提交版本')

  resetAll()
  const seededM = await upgrade(WORLD_A)
  const mBase = { baseRevision: 0, baseRunId: seededM.runId }
  const consumedProfile = {
    ...createDefaultLegacyProfile(),
    keptCardIds: ['card-1'],
    totalLegacyPoints: 40,
  }
  // 先把「持有携带卡」的遗产提交为已提交状态，便于验证失败重试不消耗携带卡
  const cardLegacy = await writeV3Legacy(WORLD_A, consumedProfile)
  assert(cardLegacy.status === 'success', 'M0 已提交一份带有携带卡的遗产')
  const baselineSnapshot = v3KeySnapshot(WORLD_A)
  const authoritativeBaseline = authoritativeV3Snapshot(WORLD_A)

  const staleRestart = await restartV3Run(WORLD_A, {
    baseRevision: 3,
    baseRunId: seededM.runId,
    legacy: { ...consumedProfile, keptCardIds: [] },
  })
  assert(
    staleRestart.status === 'stale' && staleRestart.reason === 'stale_revision',
    'M1 过时重开（提交版本不符）在第一次写入前失败',
  )
  assert(
    sameSnapshot(v3KeySnapshot(WORLD_A), baselineSnapshot),
    'M2 过时重开：人生档 / 遗产 / 权威记录字节均未变化',
  )
  const staleSettle = await settleV3Run(WORLD_A, {
    baseRevision: 0,
    baseRunId: 'run-from-other-tab',
    legacy: { ...createDefaultLegacyProfile(), totalRuns: 1 },
  })
  assert(
    staleSettle.status === 'stale' && staleSettle.reason === 'stale_run',
    'M3 过时结算（runId 不符）在第一次写入前失败',
  )
  assert(
    sameSnapshot(v3KeySnapshot(WORLD_A), baselineSnapshot),
    'M4 过时结算：人生档 / 遗产 / 权威记录字节均未变化',
  )

  // 失败重试：遗产提交点失败 → 不消耗携带卡，也不推进提交版本
  const failedRestart = await restartV3Run(WORLD_A, {
    ...mBase,
    legacy: { ...consumedProfile, keptCardIds: [] },
    failAt: 'authority_write',
  })
  assert(
    failedRestart.status === 'blocked' && failedRestart.step === 'commit',
    'M5 重开时权威记录提交失败 → 操作被阻断',
  )
  assert(
    sameSnapshot(authoritativeV3Snapshot(WORLD_A), authoritativeBaseline),
    'M6 失败后人生档与权威记录字节均未变化（未提交的遗产副本不可见）',
  )
  const legacyAfterRestartFail = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRestartFail.status === 'ok' &&
      legacyAfterRestartFail.profile.keptCardIds.length === 1,
    'M7 携带卡未被消耗（遗产仍是上一份已提交）',
  )
  const restarted = await restartV3Run(WORLD_A, {
    ...mBase,
    legacy: { ...consumedProfile, keptCardIds: [] },
  })
  assert(
    restarted.status === 'success' && restarted.revision === 1,
    'M8 重试重开成功并推进提交版本',
  )
  assert(readV3Save(WORLD_A).status === 'empty', 'M9 重开后没有进行中的存局')
  const legacyAfterRestart = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRestart.status === 'ok' &&
      legacyAfterRestart.profile.keptCardIds.length === 0,
    'M10 携带卡只消耗一次',
  )
  const settleWithoutSave = await settleV3Run(WORLD_A, {
    baseRevision: 1,
    baseRunId: null,
    legacy: { ...createDefaultLegacyProfile(), totalRuns: 1 },
  })
  assert(
    settleWithoutSave.status === 'blocked' && settleWithoutSave.reason === 'no_active_save',
    'M11 没有进行中的存局时拒绝结算',
  )

  const settleRunSave = { ...clonedSave(seededM, 7), runId: 'run-settle-1' }
  const newRunSave = await commitV3Save(WORLD_A, settleRunSave, {
    baseRevision: 1,
    baseRunId: null,
    runId: 'run-settle-1',
  })
  assert(newRunSave.status === 'success' && newRunSave.revision === 2, 'M12 新局存档提交成功')
  const awardProfile = {
    ...createDefaultLegacyProfile(),
    totalLegacyPoints: 12,
    totalRuns: 1,
    settledRunIds: ['run-settle-1'],
  }
  const failedSettle = await settleV3Run(WORLD_A, {
    baseRevision: 2,
    baseRunId: 'run-settle-1',
    legacy: awardProfile,
    failAt: 'authority_write',
  })
  assert(
    failedSettle.status === 'blocked' && failedSettle.step === 'commit',
    'M13 结算时权威记录提交失败 → 操作被阻断',
  )
  const legacyAfterSettleFail = readV3Legacy(WORLD_A)
  assert(
    legacyAfterSettleFail.status === 'ok' &&
      legacyAfterSettleFail.profile.totalLegacyPoints === consumedProfile.totalLegacyPoints &&
      legacyAfterSettleFail.profile.settledRunIds.length === 0,
    'M14 回响未发放、本局未标记为已结算',
  )
  assert(readV3Save(WORLD_A).status === 'ok', 'M15 旧存局仍可读取，可再次结算')
  const settled = await settleV3Run(WORLD_A, {
    baseRevision: 2,
    baseRunId: 'run-settle-1',
    legacy: awardProfile,
  })
  assert(settled.status === 'success' && settled.revision === 3, 'M16 重试结算成功')
  const legacyAfterSettle = readV3Legacy(WORLD_A)
  assert(
    legacyAfterSettle.status === 'ok' &&
      legacyAfterSettle.profile.totalLegacyPoints === 12 &&
      legacyAfterSettle.profile.settledRunIds.length === 1 &&
      legacyAfterSettle.profile.totalRuns === 1,
    'M17 回响只发放一次（重试不重复发放）',
  )
  assert(readV3Save(WORLD_A).status === 'empty', 'M18 结算后存局已清空')
  const settleAgain = await settleV3Run(WORLD_A, {
    baseRevision: 3,
    baseRunId: 'run-settle-1',
    legacy: awardProfile,
  })
  assert(
    settleAgain.status === 'stale' && settleAgain.reason === 'stale_run',
    'M19 重复结算被拒绝（runId 已清空）',
  )
  const legacyAfterRepeat = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRepeat.status === 'ok' &&
      legacyAfterRepeat.profile.totalLegacyPoints === 12,
    'M20 重复结算不重复发放',
  )

  /* ============================================================
   * N. 单提交点：候选遗产已写入而权威未提交、提交成功后旧页面重试、携带卡可恢复
   * ============================================================ */
  section('N. 单提交点：候选遗产 / 权威记录之间的失败、旧页面重试、携带卡可恢复')

  resetAll()
  const seededN = await upgrade(WORLD_A)
  const nodeKeys = worldSaveKeysV3(WORLD_A)
  const cardProfileN = {
    ...createDefaultLegacyProfile(),
    keptCardIds: ['card-1'],
    totalLegacyPoints: 60,
    totalRuns: 1,
  }
  const cardLegacyN = await writeV3Legacy(WORLD_A, cardProfileN)
  assert(cardLegacyN.status === 'success', 'N0 已提交一份带携带卡的遗产')
  const committedLegacyRaw = mock.getItem(nodeKeys.legacy)
  const baselineSaveN = readV3Save(WORLD_A)
  const consumedN = { ...cardProfileN, keptCardIds: [] }
  const nBase = { baseRevision: 0, baseRunId: seededN.runId }

  // N.1 重开：候选遗产已写入、权威记录尚未提交时失败
  const restartStagedFail = await restartV3Run(WORLD_A, {
    ...nBase,
    legacy: consumedN,
    carryCardIds: ['card-1'],
    failAt: 'authority_write',
  })
  assert(
    restartStagedFail.status === 'blocked' && restartStagedFail.step === 'commit',
    'N1 重开：候选遗产已写入而权威记录提交失败 → 操作被阻断',
  )
  assert(
    mock.getItem(nodeKeys.legacy) !== committedLegacyRaw,
    'N2 候选遗产确实写入了副本（未提交内容已落地）',
  )
  assert(
    mock.getItem(nodeKeys.legacyPrev) === committedLegacyRaw,
    'N3 上一份已提交遗产保存在 -legacy-v3.prev',
  )
  const saveAfterRestartFailN = readV3Save(WORLD_A)
  assert(
    saveAfterRestartFailN.status === 'ok' &&
      baselineSaveN.status === 'ok' &&
      saveAfterRestartFailN.raw === baselineSaveN.raw &&
      saveAfterRestartFailN.revision === 0,
    'N4 刷新仍读取旧存局（字节与提交版本都不变）',
  )
  const legacyAfterRestartFailN = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRestartFailN.status === 'ok' &&
      legacyAfterRestartFailN.recoveredFrom === 'prev' &&
      legacyAfterRestartFailN.profile.keptCardIds.length === 1,
    'N5 刷新仍读取旧遗产（携带卡未被消耗）',
  )
  const bootAfterRestartFailN = resolveV3Boot()
  assert(
    bootAfterRestartFailN.status === 'v3_restored' &&
      bootAfterRestartFailN.legacyRecoveredFrom === 'prev' &&
      bootAfterRestartFailN.legacy.totalLegacyPoints === 60,
    'N6 启动解析进入旧局并恢复旧遗产（不阻断）',
  )
  const recordAfterRestartFailN = authorityRecord(WORLD_A)
  assert(
    recordAfterRestartFailN !== null && recordAfterRestartFailN.pendingCarryCardIds === null,
    'N7 失败提交没有登记待接收携带卡',
  )

  // N.2 结算：候选遗产已写入、权威记录尚未提交时失败
  const awardN = {
    ...createDefaultLegacyProfile(),
    totalLegacyPoints: 160,
    totalRuns: 2,
    settledRunIds: [seededN.runId],
  }
  const settleStagedFail = await settleV3Run(WORLD_A, {
    ...nBase,
    legacy: awardN,
    failAt: 'authority_write',
  })
  assert(
    settleStagedFail.status === 'blocked' && settleStagedFail.step === 'commit',
    'N8 结算：候选遗产已写入而权威记录提交失败 → 操作被阻断',
  )
  const legacyAfterSettleFailN = readV3Legacy(WORLD_A)
  assert(
    legacyAfterSettleFailN.status === 'ok' &&
      legacyAfterSettleFailN.profile.totalLegacyPoints === 60 &&
      legacyAfterSettleFailN.profile.settledRunIds.length === 0,
    'N9 回响未发放、本局未标记为已结算',
  )
  const saveAfterSettleFailN = readV3Save(WORLD_A)
  assert(
    saveAfterSettleFailN.status === 'ok' && revisionOf(WORLD_A) === 0,
    'N10 旧存局仍可读取且提交版本未推进',
  )

  // N.3 重试重开：单一提交点（一次权威记录写入）完成清档与遗产登记
  mock.writes = []
  const restartedN = await restartV3Run(WORLD_A, {
    ...nBase,
    legacy: consumedN,
    carryCardIds: ['card-1'],
  })
  const authorityWrites = mock.writes.filter((key) => key === nodeKeys.authority).length
  assert(restartedN.status === 'success', 'N11 解除故障后重试重开成功')
  assert(authorityWrites === 1, 'N12 单提交点：整单只写一次权威记录')
  assert(
    restartedN.status === 'success' && restartedN.revision === 1,
    'N13 提交版本只推进一版（候选遗产与清档合并为同一次提交）',
  )
  assert(readV3Save(WORLD_A).status === 'empty', 'N14 提交成功后存局状态为「无进行中存局」')
  assert(
    mock.getItem(nodeKeys.primary) === null &&
      mock.getItem(nodeKeys.prev) === null &&
      mock.getItem(nodeKeys.temp) === null,
    'N15 提交成功后才清理旧存局残留（主档 / 上一版 / 临时档）',
  )
  const legacyAfterRestartN = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRestartN.status === 'ok' &&
      legacyAfterRestartN.profile.keptCardIds.length === 0,
    'N16 提交后携带卡已从遗产消耗',
  )
  const recordAfterRestartN = authorityRecord(WORLD_A)
  assert(
    recordAfterRestartN !== null &&
      JSON.stringify(recordAfterRestartN.pendingCarryCardIds) === JSON.stringify(['card-1']),
    'N17 权威记录登记新局待接收的携带卡',
  )

  // N.4 旧局已清理、首份新局存档提交前刷新：卡必须交回新局
  const bootNewN = resolveV3Boot()
  assert(
    bootNewN.status === 'v3_new_game' &&
      bootNewN.pendingCarryCardIds.length === 1 &&
      bootNewN.pendingCarryCardIds[0] === 'card-1' &&
      bootNewN.legacy.keptCardIds.length === 0,
    'N18 旧局清理后、首份新局存档前刷新：启动把待接收卡交回新局（不丢卡）',
  )

  // N.5 提交成功后的旧页面重试：过时且零写入
  const beforeOldPageRetry = authoritativeV3Snapshot(WORLD_A)
  mock.writes = []
  const oldPageRetryN = await restartV3Run(WORLD_A, {
    ...nBase,
    legacy: consumedN,
    carryCardIds: ['card-1'],
  })
  assert(
    oldPageRetryN.status === 'stale' && oldPageRetryN.reason === 'stale_revision',
    'N19 提交成功后旧页面用旧 base 重试 → stale',
  )
  assert(
    mock.writes.length === 0 &&
      sameSnapshot(authoritativeV3Snapshot(WORLD_A), beforeOldPageRetry),
    'N20 旧页面重试零写入，已提交状态完全不变',
  )
  const legacyAfterOldPageRetry = readV3Legacy(WORLD_A)
  assert(
    legacyAfterOldPageRetry.status === 'ok' &&
      legacyAfterOldPageRetry.profile.keptCardIds.length === 0,
    'N21 旧页面重试不会把已消耗的卡再写回遗产',
  )

  // N.6 新局首份存档落地：待接收卡登记被清空
  const firstSaveN = await commitV3Save(
    WORLD_A,
    { ...clonedSave(seededN, 2), runId: 'run-after-restart' },
    { baseRevision: 1, baseRunId: null, runId: 'run-after-restart' },
  )
  assert(firstSaveN.status === 'success' && firstSaveN.revision === 2, 'N22 新局首份存档提交成功')
  const recordAfterFirstSave = authorityRecord(WORLD_A)
  assert(
    recordAfterFirstSave !== null && recordAfterFirstSave.pendingCarryCardIds === null,
    'N23 首份新局存档落地后清空待接收携带卡',
  )
  const bootAfterFirstSave = resolveV3Boot()
  assert(
    bootAfterFirstSave.status === 'v3_restored' &&
      bootAfterFirstSave.save.runId === 'run-after-restart',
    'N24 之后刷新进入新局（不再重复提供待接收卡）',
  )
  const legacyAfterFirstSave = readV3Legacy(WORLD_A)
  assert(
    legacyAfterFirstSave.status === 'ok' &&
      legacyAfterFirstSave.profile.keptCardIds.length === 0,
    'N25 携带卡不会被重复发放',
  )

  // N.7 结算成功：单提交点推进版本，刷新进入下一局，奖励只发一次
  const settleAwardN = {
    ...createDefaultLegacyProfile(),
    totalLegacyPoints: 60 + 200,
    totalRuns: 2,
    settledRunIds: ['run-after-restart'],
  }
  mock.writes = []
  const settledN = await settleV3Run(WORLD_A, {
    baseRevision: 2,
    baseRunId: 'run-after-restart',
    legacy: settleAwardN,
  })
  const settleAuthorityWrites = mock.writes.filter((key) => key === nodeKeys.authority).length
  assert(settledN.status === 'success' && settledN.revision === 3, 'N26 结算成功且提交版本只推进一版')
  assert(settleAuthorityWrites === 1, 'N27 单提交点：结算也只写一次权威记录')
  const bootAfterSettleN = resolveV3Boot()
  assert(
    bootAfterSettleN.status === 'v3_new_game' && bootAfterSettleN.pendingCarryCardIds.length === 0,
    'N28 结算后刷新进入下一局（没有待接收卡）',
  )
  const legacyAfterSettleN = readV3Legacy(WORLD_A)
  assert(
    legacyAfterSettleN.status === 'ok' &&
      legacyAfterSettleN.profile.totalLegacyPoints === 260 &&
      legacyAfterSettleN.profile.settledRunIds.length === 1,
    'N29 奖励只发放一次',
  )
  const repeatSettleN = await settleV3Run(WORLD_A, {
    baseRevision: 3,
    baseRunId: 'run-after-restart',
    legacy: settleAwardN,
  })
  assert(repeatSettleN.status === 'stale', 'N30 结算后旧页面重复结算被拒（不重复发奖）')
  const legacyAfterRepeatN = readV3Legacy(WORLD_A)
  assert(
    legacyAfterRepeatN.status === 'ok' && legacyAfterRepeatN.profile.totalLegacyPoints === 260,
    'N31 重复结算不改变遗产',
  )
}

main()
  .then(() => {
    console.log(`\n=== P3-B1-B4 v3 连续保存自测：${passed} 通过，${failed} 失败 ===`)
    if (failed > 0) process.exitCode = 1
  })
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })