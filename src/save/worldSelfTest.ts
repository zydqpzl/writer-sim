/**
 * 多世界存档底座 · 世界层独立自测（W1-B 任务 6）
 *
 *  用法：npx tsx src/save/worldSelfTest.ts
 *
 *  独立实现 MockLocalStorage（不 import selfTest.ts）。
 *  覆盖 saveKeys / 世界索引 / 世界存档 / 世界遗产 / 生命周期 / purgeWorld / 隔离回归。
 */

import {
  OLD_SAVE_PRIMARY_KEY,
  OLD_SAVE_TEMP_KEY,
  OLD_LEGACY_KEY,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  assertValidWorldId,
  worldSaveKeys,
  MIGRATION_TARGET_WORLD_ID,
  MIGRATION_PROGRESS_KEY,
  WORLD_REGISTRY_SCHEMA_VERSION,
  loadWorldRegistry,
  saveWorldRegistry,
  deserializeWorldRegistry,
  loadWorldSave,
  writeWorldSave,
  deleteWorldSave,
  hasWorldSave,
  deserializeWorldLegacy,
  loadWorldLegacy,
  writeWorldLegacy,
  deleteWorldLegacy,
  createWorldMeta,
  listWorlds,
  getWorldMeta,
  updateWorldMeta,
  setCurrentWorld,
  softDeleteWorld,
  restoreWorld,
  purgeWorld,
} from './index'
import type { GameSave, SaveLoadResult } from './saveTypes'
import type { WorldRegistry } from './worldTypes'

// ========================================================================
// MockLocalStorage（独立实现，含按读取次数触发的故障注入）
// ========================================================================

interface MockStorageConfig {
  readThrows?: boolean
  writeThrows?: boolean
  removeThrows?: boolean
  writeCorrupts?: boolean
  readErrorKeys?: Set<string>
  writeErrorKeys?: Set<string>
  removeErrorKeys?: Set<string>
  /**
   * 按读取次数触发的故障：key → { triggerAfter: number }
   * Mock 内部会记录每个 key 已被读取的次数，
   * 当读取次数 >= triggerAfter 时，该 key 的下一次 getItem 会抛错。
   * 用于覆盖 purgeWorld Step 3 的"Step 0 成功、Step 3 重读失败"场景。
   */
  readErrorKeyAfterNReads?: Map<string, { triggerAfter: number }>
}

class MockLocalStorage implements Storage {
  private store = new Map<string, string>()
  private readCount = new Map<string, number>()
  config: MockStorageConfig = {}

  get length(): number { return this.store.size }
  clear(): void { this.store.clear() }

  getItem(key: string): string | null {
    // 按 key 按次数触发（先于静态 readErrorKeys 检查）
    const nReads = (this.readCount.get(key) ?? 0) + 1
    this.readCount.set(key, nReads)

    const afterN = this.config.readErrorKeyAfterNReads?.get(key)
    if (afterN && nReads >= afterN.triggerAfter) {
      throw new Error(`模拟读取 ${key} 第 ${nReads} 次失败（按次数触发）`)
    }

    if (this.config.readThrows) {
      throw new Error('模拟读取失败（全局）')
    }
    if (this.config.readErrorKeys?.has(key)) {
      throw new Error(`模拟读取 ${key} 失败（按 key 静态触发）`)
    }
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys())
    return index >= 0 && index < keys.length ? keys[index] : null
  }

  removeItem(key: string): void {
    if (this.config.removeThrows) {
      throw new Error('模拟删除失败（全局）')
    }
    if (this.config.removeErrorKeys?.has(key)) {
      throw new Error(`模拟删除 ${key} 失败`)
    }
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.config.writeThrows) {
      throw new Error('模拟写入失败（全局）')
    }
    if (this.config.writeErrorKeys?.has(key)) {
      throw new Error(`模拟写入 ${key} 失败`)
    }
    if (this.config.writeCorrupts) {
      this.store.set(key, value.slice(0, Math.max(0, Math.floor(value.length / 2))))
      return
    }
    this.store.set(key, value)
  }

  // 测试辅助（绕过故障注入）
  _getRaw(key: string): string | null { return this.store.has(key) ? (this.store.get(key) as string) : null }
  _setRaw(key: string, value: string): void { this.store.set(key, value) }
  _has(key: string): boolean { return this.store.has(key) }
  _getReadCount(key: string): number { return this.readCount.get(key) ?? 0 }

  _clear(): void {
    this.store.clear()
    this.readCount.clear()
    this.config = {}
  }
}

// 挂到全局
const mockLs = new MockLocalStorage()
;(globalThis as Record<string, unknown>).window = {
  get localStorage() { return mockLs },
}
;(globalThis as Record<string, unknown>).localStorage = mockLs

// ========================================================================
// 断言工具
// ========================================================================

let passed = 0
let failed = 0

function assert(cond: boolean, name: string): void {
  if (cond) { passed++; console.log(`  ✓ ${name}`) }
  else      { failed++; console.log(`  ✗ ${name}`) }
}
function assertEq<T>(actual: T, expected: T, name: string): void {
  const ok = actual === expected
  if (ok) { passed++; console.log(`  ✓ ${name}`) }
  else    { failed++; console.log(`  ✗ ${name}（实际: ${JSON.stringify(actual)}，预期: ${JSON.stringify(expected)}）`) }
}
function assertStrEq(actual: string, expected: string, name: string): void { assertEq(actual, expected, name) }
function assertNotNull<T>(v: T | null | undefined, name: string): void {
  assert(v !== null && v !== undefined, name)
}
function assertKeyError<T extends { status: string }>(result: T, expected: string, name: string): void {
  assertEq(result.status as string, expected, name)
}

// ========================================================================
// 测试数据构造
// ========================================================================

function makeValidSave(): GameSave {
  return {
    schemaVersion: 2,
    gameVersion: '0.1.0',
    savedAt: Date.now(),
    runId: 'run-test-001',
    state: {
      day: 1, slot: 'morning', professionType: 'WRITER', location: 'city',
      stats: {
        savings: 5000, health: 80, energy: 100, stress: 30,
        familyApproval: 60, influence: 5, fans: 0,
      },
      actedThisSlot: false, partTimeLock: false, workedToday: false,
      consecutivePartTimeDays: 0, totalPartTimeDays: 0,
      realityPunchTriggered: false, availableEncounter: null, inventory: [], activeTraits: [],
      pathScores: { BIG_CITY_CREATOR: 0, HOMETOWN_KOL: 0, SUBCULTURE_GURU: 0, REALITY_COMPROMISE: 0, BALANCED: 0 },
      subcultureReputation: 0, examProgress: 0, careerProjects: [], inspirations: [], unlockedMemes: [],
      authorRank: 'COLT',
      platformEcosystem: { npcs: [], leaderboards: [], rumors: [], interactions: [], memeTrends: [] },
      marketTrend: { id: 'balanced', name: '平稳期', hotGenres: [], hotTags: [], hotGimmicks: [], decayDays: 30, saturation: {} },
      authorProfile: {
        penName: '测试',
        skills: { prose: 10, pacing: 10, structure: 10, marketInsight: 10, domainKnowledge: {} },
        backgrounds: [], evolutionStage: 'NEWBIE',
      },
      writerCareerProfile: {
        genreMastery: {
          XUANHUAN: { genre: 'XUANHUAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          URBAN: { genre: 'URBAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          SCI_FI: { genre: 'SCI_FI', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          SUSPENSE: { genre: 'SUSPENSE', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          GAME: { genre: 'GAME', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          HISTORY: { genre: 'HISTORY', completedCount: 0, totalWordCount: 0, proficiency: 0 },
        },
        unlockedStyleTraits: [], totalCompletedBooks: 0, totalAbandonedBooks: 0,
        platformCareer: {
          ZHONGDIAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          KUAIYUE: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          SUCHUAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          LVJIANG: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          HEIMAO: { totalRevenue: 0, totalFans: 0, currentRankId: 'hm_rookie' },
        },
      },
      housingId: 'dorm', ownedEquipmentIds: [], activeInsuranceIds: [],
      unlockedAuthorTitleIds: [], newUnlockedAchievementIds: [],
      leaveTokens: 0, leaveUsedToday: false, waterModeActive: false,
      waterWordsUsedToday: 0, storedDrafts: 0, draftsStoredToday: 0,
      routineLeaveActive: false, leaveDelaySlots: 0, pendingYearSummary: null,
      yearStartSnapshot: {
        day: 1,
        stats: {
          savings: 5000, health: 80, energy: 100, stress: 30,
          familyApproval: 60, influence: 5, fans: 0,
        },
        writerCareerProfile: {
          genreMastery: {
            XUANHUAN: { genre: 'XUANHUAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
            URBAN: { genre: 'URBAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
            SCI_FI: { genre: 'SCI_FI', completedCount: 0, totalWordCount: 0, proficiency: 0 },
            SUSPENSE: { genre: 'SUSPENSE', completedCount: 0, totalWordCount: 0, proficiency: 0 },
            GAME: { genre: 'GAME', completedCount: 0, totalWordCount: 0, proficiency: 0 },
            HISTORY: { genre: 'HISTORY', completedCount: 0, totalWordCount: 0, proficiency: 0 },
          },
          unlockedStyleTraits: [], totalCompletedBooks: 0, totalAbandonedBooks: 0,
          platformCareer: {
            ZHONGDIAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
            KUAIYUE: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
            SUCHUAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
            LVJIANG: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          HEIMAO: { totalRevenue: 0, totalFans: 0, currentRankId: 'hm_rookie' },
          },
        },
        totalWordCount: 0,
      },
    },
    logs: [{ id: 1, day: 1, slot: 'morning', kind: 'system', text: '开始' }],
    eventChain: { chainId: null, stepId: null, stepDepth: 0 },
    pendingEvent: null, endingId: null, logIdSeed: 2, eventIdSeed: 1,
  }
}

// 最小合法 LegacyProfile（任务 4 已封存）
function makeMinimalLegacyProfile() {
  return {
    totalLegacyPoints: 100,
    unlockedEndingIds: ['FINANCIAL_FREEDOM'],
    unlockedIdentityIds: ['default'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: ['achv-1'],
    totalRuns: 1,
    settledRunIds: ['run-001'],
  }
}

function wrapLegacyEnvelope<T>(schemaVersion: number, profile: T): string {
  return JSON.stringify({ schemaVersion, profile })
}

// ========================================================================
// A. saveKeys 与世界类型
// ========================================================================

console.log('\n=== A. saveKeys 常量与 worldId 校验 ===\n')

{
  mockLs._clear()
  assertStrEq(OLD_SAVE_PRIMARY_KEY, 'freelancer-survival-save-v1', '旧单存档主 key 字面量')
  assertStrEq(OLD_SAVE_TEMP_KEY, 'freelancer-survival-save-v1.tmp', '旧单存档临时 key 字面量')
  assertStrEq(OLD_LEGACY_KEY, 'freelancer-survival-legacy-v1', '旧单遗产 key 字面量')
  assertStrEq(WORLD_REGISTRY_PRIMARY_KEY, 'freelancer-survival-worlds-v1', '世界索引主 key 字面量')
  assertStrEq(WORLD_REGISTRY_TEMP_KEY, 'freelancer-survival-worlds-v1.tmp', '世界索引临时 key 字面量')
  assertStrEq(MIGRATION_TARGET_WORLD_ID, 'world-migrated-v1', '固定迁移目标 ID')
  assertStrEq(MIGRATION_PROGRESS_KEY, 'freelancer-survival-migration-v1', '迁移进度 key')
  assert(MIGRATION_TARGET_WORLD_ID.includes('-'), '迁移目标 ID 含连字符')
}

console.log('\n--- worldSaveKeys 确定性与两两互异 ---\n')

{
  mockLs._clear()
  const k1 = worldSaveKeys('w-test-001')
  const k2 = worldSaveKeys('w-test-001')
  assert(JSON.stringify(k1) === JSON.stringify(k2), '同一 worldId 多次调用结果一致')
  const keysArr = [k1.primary, k1.temp, k1.legacy, k1.legacyTemp]
  assert(new Set(keysArr).size === 4, '四个 key 两两互异')

  const kOther = worldSaveKeys('w-test-002')
  const all = new Set([...keysArr, kOther.primary, kOther.temp, kOther.legacy, kOther.legacyTemp])
  assert(all.size === 8, '两个 worldId 的 key 完全不冲突')

  assertStrEq(k1.primary, 'freelancer-survival-world-w-test-001-save-v1', '主存档 key 拼接正确')
  assertStrEq(k1.temp, 'freelancer-survival-world-w-test-001-save-v1.tmp', '临时存档 key 拼接正确')
  assertStrEq(k1.legacy, 'freelancer-survival-world-w-test-001-legacy-v1', '主遗产 key 拼接正确')
  assertStrEq(k1.legacyTemp, 'freelancer-survival-world-w-test-001-legacy-v1.tmp', '临时遗产 key 拼接正确')
}

console.log('\n--- assertValidWorldId 合法与非法 ---\n')

{
  mockLs._clear()
  const valid = ['w-abc', 'w-123', 'a', 'w-a1b2c3d4e5', 'x'.repeat(64)]
  for (const v of valid) {
    let threw = false
    try { assertValidWorldId(v) } catch { threw = true }
    assert(!threw, `合法 worldId 通过: ${v}`)
  }
  const invalid: unknown[] = [
    'W-abc', 'w_abc', 'w ab', '', 'x'.repeat(65),
    123, null, undefined, { id: 'w-abc' },
  ]
  for (const v of invalid) {
    let threw = false
    try { assertValidWorldId(v) } catch { threw = true }
    assert(threw, `非法 worldId 被拦截: ${JSON.stringify(v)}`)
  }
}

// ========================================================================
// B. 世界索引
// ========================================================================

console.log('\n=== B. 世界索引（load/save/deserialize）===\n')

// --- deserializeWorldRegistry 纯逻辑 ---
console.log('\n--- deserializeWorldRegistry 纯逻辑 ---\n')

{
  mockLs._clear()
  // 非法 JSON
  const r1 = deserializeWorldRegistry('{invalid!')
  assertKeyError(r1 as SaveLoadResult, 'corrupted', '非法 JSON → corrupted')

  // schemaVersion 不兼容
  const badVer = JSON.stringify({ schemaVersion: 999, currentWorldId: null, worlds: [] })
  const r2 = deserializeWorldRegistry(badVer)
  assertKeyError(r2 as SaveLoadResult, 'incompatible', '高版本 → incompatible')

  // 缺少 worlds 字段
  const missWorlds = JSON.stringify({ schemaVersion: 1, currentWorldId: null })
  const r3 = deserializeWorldRegistry(missWorlds)
  assertKeyError(r3 as SaveLoadResult, 'corrupted', '缺 worlds 字段 → corrupted')

  // worlds 不是数组
  const badWorlds = JSON.stringify({ schemaVersion: 1, currentWorldId: null, worlds: 'oops' })
  const r4 = deserializeWorldRegistry(badWorlds)
  assertKeyError(r4 as SaveLoadResult, 'corrupted', 'worlds 非数组 → corrupted')

  // WorldMeta 字段类型错误
  const badMeta = JSON.stringify({
    schemaVersion: 1, currentWorldId: null,
    worlds: [{ worldId: 123, name: 'x', createdAt: 1, updatedAt: 1, lastPlayedAt: 1, deletedAt: null }],
  })
  const r5 = deserializeWorldRegistry(badMeta)
  assertKeyError(r5 as SaveLoadResult, 'corrupted', 'WorldMeta.worldId 非字符串 → corrupted')

  // 合法空索引
  const good = JSON.stringify({ schemaVersion: 1, currentWorldId: null, worlds: [] })
  const r6 = deserializeWorldRegistry(good)
  assertKeyError(r6 as SaveLoadResult, 'valid', '合法空索引 → valid')
}

// --- loadWorldRegistry 五态状态机 ---
console.log('\n--- loadWorldRegistry 五态状态机 ---\n')

{
  mockLs._clear()

  // 1. 两个 key 都不存在
  const r1 = loadWorldRegistry()
  assertKeyError(r1 as SaveLoadResult, 'empty', '主+临时均空 → empty')

  // 2. 主 valid → 直接返回
  const goodReg = JSON.stringify({
    schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION, currentWorldId: null, worlds: [],
  })
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, goodReg)
  const r2 = loadWorldRegistry()
  assertKeyError(r2 as SaveLoadResult, 'valid', '主 valid → valid')

  // 3. 主 incompatible → 不回退临时
  mockLs._clear()
  const badVerReg = JSON.stringify({ schemaVersion: 999, currentWorldId: null, worlds: [] })
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, badVerReg)
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, goodReg)
  const r3 = loadWorldRegistry()
  assertKeyError(r3 as SaveLoadResult, 'incompatible', '主 incompatible + 临时 valid → 仍返回 incompatible（不回退）')

  // 4. 主 corrupted + 临时 valid → 临时提升
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, '{half-broken')
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, goodReg)
  const r4 = loadWorldRegistry()
  assertKeyError(r4 as SaveLoadResult, 'valid', '主 corrupted + 临时 valid → 临时提升成功（返回 valid）')
  // 验证临时已提升为主
  assert(mockLs._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === goodReg, '主 key 已被提升为临时内容')

  // 5. 主 corrupted + 临时 corrupted + 临时 null → 主损坏
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, '{broken-primary')
  // 临时 key 不写入
  const r5 = loadWorldRegistry()
  assertKeyError(r5 as SaveLoadResult, 'corrupted', '主 corrupted + 临时 null → 主损坏优先')

  // 6. 主 empty + 临时 valid → 临时提升
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, goodReg)
  const r6 = loadWorldRegistry()
  assertKeyError(r6 as SaveLoadResult, 'valid', '主 empty + 临时 valid → 提升为主，返回 valid')
  assert(mockLs._has(WORLD_REGISTRY_PRIMARY_KEY), '临时已被提升为主')

  // 7. 主 empty + 临时 incompatible
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, badVerReg)
  const r7 = loadWorldRegistry()
  assertKeyError(r7 as SaveLoadResult, 'incompatible', '主 empty + 临时 incompatible → 返回 incompatible')

  // 8. 主 empty + 临时 corrupted
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, '{broken-temp')
  const r8 = loadWorldRegistry()
  assertKeyError(r8 as SaveLoadResult, 'corrupted', '主 empty + 临时 corrupted → 返回 corrupted')

  // 9. 主 read_error → 不回退
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, goodReg)
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, goodReg)
  mockLs.config = { readErrorKeys: new Set([WORLD_REGISTRY_PRIMARY_KEY]) }
  const r9 = loadWorldRegistry()
  assertKeyError(r9 as SaveLoadResult, 'read_error', '主 read_error + 临时 valid → 仍返回 read_error（不回退）')

  // 10. 主 corrupted + 临时 read_error → 主损坏优先
  mockLs._clear()
  mockLs._setRaw(WORLD_REGISTRY_PRIMARY_KEY, '{broken-primary')
  mockLs._setRaw(WORLD_REGISTRY_TEMP_KEY, goodReg)
  mockLs.config = { readErrorKeys: new Set([WORLD_REGISTRY_TEMP_KEY]) }
  const r10 = loadWorldRegistry()
  assertKeyError(r10 as SaveLoadResult, 'corrupted', '主 corrupted + 临时 read_error → 返回 corrupted（主损坏优先）')
}

// --- saveWorldRegistry 两步写入 ---
console.log('\n--- saveWorldRegistry 两步写入 ---\n')

{
  mockLs._clear()
  const reg: WorldRegistry = {
    schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
    currentWorldId: null,
    worlds: [
      { worldId: 'w-001', name: '测试', createdAt: 1, updatedAt: 1, lastPlayedAt: 1, deletedAt: null },
    ],
  }

  // 1. 正常写入
  const r1 = saveWorldRegistry(reg)
  assertKeyError(r1, 'success', '正常两步写入 → success')
  assertNotNull(mockLs._getRaw(WORLD_REGISTRY_PRIMARY_KEY), '主 key 已写入')
  assert(!mockLs._has(WORLD_REGISTRY_TEMP_KEY), '临时 key 已删除')

  // 2. 临时写失败
  mockLs._clear()
  mockLs.config = { writeErrorKeys: new Set([WORLD_REGISTRY_TEMP_KEY]) }
  const r2 = saveWorldRegistry(reg)
  assertKeyError(r2, 'error', '临时写失败 → 返回 error')
  assert(!mockLs._has(WORLD_REGISTRY_PRIMARY_KEY), '主 key 未写入（不受临时失败影响）')
  assert(!mockLs._has(WORLD_REGISTRY_TEMP_KEY), '临时 key 不存在（没写入成功）')

  // 3. 主 key 写失败（Step 4）→ 临时 key 应保留
  mockLs._clear()
  // 先让临时 key 成功写入（Step 2-3），然后主 key（Step 4）注入失败
  mockLs.config = { writeErrorKeys: new Set([WORLD_REGISTRY_PRIMARY_KEY]) }
  const r3 = saveWorldRegistry(reg)
  assertKeyError(r3, 'error', '主 key 写失败 → 返回 error')
  assert(mockLs._has(WORLD_REGISTRY_TEMP_KEY), '主写失败后临时 key 保留（供下次提升）')
  assert(!mockLs._has(WORLD_REGISTRY_PRIMARY_KEY), '主 key 未写入')

  // 4. 验证：下次 loadWorldRegistry 应把保留的临时 key 提升为主
  mockLs.config = {}
  const r4 = loadWorldRegistry()
  assertKeyError(r4 as SaveLoadResult, 'valid', '主写失败后 → 临时提升 → valid')
  assert(mockLs._has(WORLD_REGISTRY_PRIMARY_KEY), '临时已成功提升为主')

  // 5. 临时删除失败 → 仍返回 success
  mockLs._clear()
  mockLs.config = { removeErrorKeys: new Set([WORLD_REGISTRY_TEMP_KEY]) }
  const r5 = saveWorldRegistry(reg)
  assertKeyError(r5, 'success', '临时删除失败 → 仍返回 success（主已写入）')
  assert(mockLs._has(WORLD_REGISTRY_PRIMARY_KEY), '主 key 写入成功')
  // 临时 key 仍存在（删除失败）
  assert(mockLs._has(WORLD_REGISTRY_TEMP_KEY), '临时 key 仍存在（删除失败）')
}

// ========================================================================
// C. 世界存档
// ========================================================================

console.log('\n=== C. 世界存档 ===\n')

{
  mockLs._clear()
  const worldA = 'w-save-a'
  const worldB = 'w-save-b'
  const saveA = makeValidSave()
  const saveB = makeValidSave()
  saveB.runId = 'run-B-002'

  // 写入两个世界
  writeWorldSave(worldA, saveA)
  writeWorldSave(worldB, saveB)

  const loadA = loadWorldSave(worldA)
  const loadB = loadWorldSave(worldB)
  assertKeyError(loadA, 'valid', '世界 A 存档 → valid')
  assertKeyError(loadB, 'valid', '世界 B 存档 → valid')
  if (loadA.status === 'valid') assertStrEq(loadA.data.runId, 'run-test-001', '世界 A runId 正确')
  if (loadB.status === 'valid') assertStrEq(loadB.data.runId, 'run-B-002', '世界 B runId 正确')

  // 隔离：删除世界 A 不影响世界 B
  const r1 = deleteWorldSave(worldA)
  assertKeyError(r1, 'success', 'deleteWorldSave(worldA) → success')
  assert(!hasWorldSave(worldA), '世界 A 存档已删除')
  assert(hasWorldSave(worldB), '世界 B 存档不受影响')

  // 主存档 corrupted + 临时 valid → 提升
  mockLs._clear()
  writeWorldSave(worldA, saveA)
  // writeWorldSave 完成后临时 key 已被删除，需要手动构造 corrupted + valid 场景：
  const keysA = worldSaveKeys(worldA)
  // 手动把主 key 改成半截 JSON（损坏），并手动把临时 key 写成完整 JSON
  mockLs._setRaw(keysA.primary, '{broken-primary-corrupted')
  mockLs._setRaw(keysA.temp, JSON.stringify(saveA))
  const corruptR = loadWorldSave(worldA)
  assertKeyError(corruptR, 'valid', '主 corrupted + 临时 valid → 提升成功（返回 valid）')
  // 提升后主 key 应该已经被更新为临时 key 的内容
  assert(mockLs._has(keysA.primary), '提升后主 key 存在')

  // 主 incompatible → 不回退临时
  mockLs._clear()
  writeWorldSave(worldA, saveA)
  mockLs._setRaw(keysA.primary, JSON.stringify({ schemaVersion: 999, gameVersion: 'x' }))
  mockLs._setRaw(keysA.temp, JSON.stringify(saveA))
  const incompR = loadWorldSave(worldA)
  assertKeyError(incompR, 'incompatible', '主 incompatible + 临时 valid → 仍返回 incompatible（不回退）')

  // 主 read_error → 不回退临时
  mockLs._clear()
  writeWorldSave(worldA, saveA)
  mockLs.config = { readErrorKeys: new Set([keysA.primary]) }
  const rerrR = loadWorldSave(worldA)
  assertKeyError(rerrR, 'read_error', '主 read_error + 临时 valid → 仍返回 read_error（不回退）')

  // 删除顺序：先临时后主，临时删失败即停
  mockLs._clear()
  writeWorldSave(worldA, saveA)
  // writeWorldSave 正常收尾后临时 key 已被删，手动写回让场景成立
  mockLs._setRaw(keysA.temp, JSON.stringify(saveA))
  mockLs.config = { removeErrorKeys: new Set([keysA.temp]) }
  const delR = deleteWorldSave(worldA)
  assertKeyError(delR, 'error', '临时删失败 → 返回 error（主 key 未触碰）')
  assert(mockLs._has(keysA.primary), '主 key 仍存在（未被触碰）')
  assert(mockLs._has(keysA.temp), '临时 key 仍存在（删除失败）')

  // 清理
  mockLs._clear()
}

// ========================================================================
// D. 世界遗产
// ========================================================================

console.log('\n=== D. 世界遗产 ===\n')

{
  mockLs._clear()

  // --- deserializeWorldLegacy 纯逻辑（5 条）---
  const profile = makeMinimalLegacyProfile()
  const goodEnvelope = wrapLegacyEnvelope(1, profile)
  const badVerEnvelope = wrapLegacyEnvelope(999, profile)

  assertKeyError(deserializeWorldLegacy('{bad json!!!'), 'corrupted' as any,
    'D1 非法 JSON → corrupted')
  assertKeyError(deserializeWorldLegacy(badVerEnvelope), 'incompatible' as any,
    'D2 高版本 schemaVersion → incompatible')
  assertKeyError(deserializeWorldLegacy(wrapLegacyEnvelope(1,
    { ...profile, totalLegacyPoints: -50 })), 'corrupted' as any,
    'D3 totalLegacyPoints 负数 → corrupted（非负校验）')
  assertKeyError(deserializeWorldLegacy(wrapLegacyEnvelope(1, {
    ...profile, lastRunSummary: {
      endingId: 'END-1', endingTag: 'fail',
      peakFans: -100, totalRevenue: -50, completedBooks: 2,
      abandonedBooks: 1, totalWordCount: 10000,
    },
  })), 'valid' as any,
    'D4 RunSummary 数值负数 → accepted（任务 4 移除非负约束）')
  assertKeyError(deserializeWorldLegacy(goodEnvelope), 'valid' as any,
    'D5 合法 LegacyProfile → valid')

  // --- 加载状态机（参照 saveStorage loadSaveByKeys 完整五态）---
  mockLs._clear()
  const worldL = 'w-legacy-load'
  const k = worldSaveKeys(worldL)

  // D6 主+临时均空
  const r6 = loadWorldLegacy(worldL)
  assertKeyError(r6, 'empty' as any, 'D6 主+临时均空 → empty')

  // D7 主 valid → 直接返回
  mockLs._setRaw(k.legacy, goodEnvelope)
  const r7 = loadWorldLegacy(worldL)
  assertKeyError(r7, 'valid' as any, 'D7 主 valid → valid')

  // D8 主 incompatible + 临时 valid → **不回退临时**（与存档层一致）
  mockLs._clear()
  mockLs._setRaw(k.legacy, badVerEnvelope)
  mockLs._setRaw(k.legacyTemp, goodEnvelope)
  const r8 = loadWorldLegacy(worldL)
  assertKeyError(r8, 'incompatible' as any,
    'D8 主 incompatible + 临时 valid → 仍返回 incompatible（不回退）')

  // D9 主 corrupted + 临时 valid → 临时提升
  mockLs._clear()
  mockLs._setRaw(k.legacy, '{broken-legacy-primary-corrupted')
  mockLs._setRaw(k.legacyTemp, goodEnvelope)
  const r9 = loadWorldLegacy(worldL)
  assertKeyError(r9, 'valid' as any,
    'D9 主 corrupted + 临时 valid → 临时提升成功（返回 valid）')
  assert(mockLs._getRaw(k.legacy) === goodEnvelope,
    'D9 临时内容已提升为主')

  // D10 主 corrupted + 临时 null → 主损坏优先
  mockLs._clear()
  mockLs._setRaw(k.legacy, '{broken-only-primary')
  const r10 = loadWorldLegacy(worldL)
  assertKeyError(r10, 'corrupted' as any,
    'D10 主 corrupted + 临时 null → 返回 corrupted（主损坏优先）')

  // D11 主 empty + 临时 valid → 提升
  mockLs._clear()
  mockLs._setRaw(k.legacyTemp, goodEnvelope)
  const r11 = loadWorldLegacy(worldL)
  assertKeyError(r11, 'valid' as any, 'D11 主 empty + 临时 valid → 提升为主，返回 valid')

  // D12 主 empty + 临时 incompatible
  mockLs._clear()
  mockLs._setRaw(k.legacyTemp, badVerEnvelope)
  const r12 = loadWorldLegacy(worldL)
  assertKeyError(r12, 'incompatible' as any,
    'D12 主 empty + 临时 incompatible → 返回 incompatible')

  // D13 主 empty + 临时 corrupted
  mockLs._clear()
  mockLs._setRaw(k.legacyTemp, '{broken-temp-only')
  const r13 = loadWorldLegacy(worldL)
  assertKeyError(r13, 'corrupted' as any,
    'D13 主 empty + 临时 corrupted → 返回 corrupted')

  // D14 主 empty + 临时 read_error
  mockLs._clear()
  mockLs.config = { readErrorKeys: new Set([k.legacyTemp]) }
  const r14 = loadWorldLegacy(worldL)
  assertKeyError(r14, 'read_error' as any,
    'D14 主 empty + 临时 read_error → 返回 read_error')
  mockLs.config = {}

  // D15 主 read_error → 不回退临时
  mockLs._clear()
  mockLs._setRaw(k.legacy, goodEnvelope)
  mockLs._setRaw(k.legacyTemp, goodEnvelope)
  mockLs.config = { readErrorKeys: new Set([k.legacy]) }
  const r15 = loadWorldLegacy(worldL)
  assertKeyError(r15, 'read_error' as any,
    'D15 主 read_error + 临时 valid → 仍返回 read_error（不回退）')
  mockLs.config = {}

  // D16 主 corrupted + 临时 read_error → 主损坏优先
  mockLs._clear()
  mockLs._setRaw(k.legacy, '{broken-legacy-main')
  mockLs._setRaw(k.legacyTemp, goodEnvelope)
  mockLs.config = { readErrorKeys: new Set([k.legacyTemp]) }
  const r16 = loadWorldLegacy(worldL)
  assertKeyError(r16, 'corrupted' as any,
    'D16 主 corrupted + 临时 read_error → 返回 corrupted（主损坏优先）')
  mockLs.config = {}

  // --- writeWorldLegacy 两步写入异常（委托 saveStorage writeSaveByKeys）---
  {
    mockLs._clear()
    const _wl = 'w-legacy-write'
    const _k = worldSaveKeys(_wl)
    const _p = makeMinimalLegacyProfile()

    // D17 临时写失败 → 返回 error，主 key 不动
    mockLs.config = { writeErrorKeys: new Set([_k.legacyTemp]) }
    const d17 = writeWorldLegacy(_wl, _p)
    assertKeyError(d17, 'error', 'D17 临时写失败 → error')
    assert(!mockLs._has(_k.legacy), 'D17 主 key 未写入')
    mockLs.config = {}

    // D18 主 key 写失败（Step 4）→ 返回 error，**保留临时 key供下一次提升**
    // 手动写一次让临时 key 存在（Step 2-3 会成功，Step 4 主 key 注入失败）
    mockLs.config = { writeErrorKeys: new Set([_k.legacy]) }
    const d18 = writeWorldLegacy(_wl, _p)
    assertKeyError(d18, 'error', 'D18 主 key 写失败 → error')
    assert(mockLs._has(_k.legacyTemp), 'D18 主写失败后临时 key 保留（供下次提升）')
    assert(!mockLs._has(_k.legacy), 'D18 主 key 未写入')
    mockLs.config = {}  // ★ 关键：清掉主 key 写失败注入，让 D19 提升时写主 key 能成功
    // 后续 load 应把保留的临时 key 提升为主
    const d19load = loadWorldLegacy(_wl)
    assertKeyError(d19load, 'valid' as any,
      'D19 主写失败后 → 临时提升 → valid')
    assert(mockLs._has(_k.legacy), 'D19 临时已成功提升为主')

    // D20 临时删除失败 → 仍返回 success（主 key 已写入）
    mockLs._clear()
    mockLs.config = { removeErrorKeys: new Set([_k.legacyTemp]) }
    const d20 = writeWorldLegacy(_wl, _p)
    assertKeyError(d20, 'success', 'D20 临时删除失败 → 仍返回 success（主已写入）')
    assert(mockLs._has(_k.legacy), 'D20 主 key 写入成功')
    assert(mockLs._has(_k.legacyTemp), 'D20 临时 key 仍存在（删除失败被吞）')
    mockLs.config = {}
  }

  // --- deleteWorldLegacy 删除顺序与异常 ---
  {
    const _wl = 'w-legacy-del'
    const _k = worldSaveKeys(_wl)
    const _p = makeMinimalLegacyProfile()

    // D21 正常删除
    mockLs._clear()
    writeWorldLegacy(_wl, _p)
    const d21 = deleteWorldLegacy(_wl)
    assertKeyError(d21, 'success', 'D21 正常删除 → success')
    assert(!mockLs._has(_k.legacy), 'D21 主 key 已删')
    assert(!mockLs._has(_k.legacyTemp), 'D21 临时 key 已删')

    // D22 临时删失败 → 返回 error，主 key 不被删除
    mockLs._clear()
    writeWorldLegacy(_wl, _p)
    // writeWorldLegacy 正常收尾后临时 key 已被删，手动写回让场景成立
    mockLs._setRaw(_k.legacyTemp, wrapLegacyEnvelope(1, _p))
    mockLs.config = { removeErrorKeys: new Set([_k.legacyTemp]) }
    const d22 = deleteWorldLegacy(_wl)
    assertKeyError(d22, 'error', 'D22 临时删失败 → error（主 key 未触碰）')
    assert(mockLs._has(_k.legacy), 'D22 主 key 仍存在（未被触碰）')
    assert(mockLs._has(_k.legacyTemp), 'D22 临时 key 仍存在（删除失败）')
    mockLs.config = {}
  }

  mockLs._clear()
}

// ========================================================================
// E. 生命周期
// ========================================================================

console.log('\n=== E. 生命周期 ===\n')

{
  mockLs._clear()

  // 1. 空索引首次创建世界
  const r1 = createWorldMeta('第一个世界')
  assert('worldId' in r1, '空索引首次 createWorldMeta → 返回 worldId')
  if (!('worldId' in r1)) { console.log('  原因:', JSON.stringify(r1)) }
  const w1 = 'worldId' in r1 ? r1.worldId : ''
  assert(w1.startsWith('w-'), 'worldId 以 w- 开头')
  assert(loadWorldRegistry().status === 'valid', '创建后 loadWorldRegistry → valid')

  // 2. 创建只写索引，不创建存档/遗产 key
  const keys = worldSaveKeys(w1)
  assert(!mockLs._has(keys.primary), 'createWorldMeta 后存档 key 未创建')
  assert(!mockLs._has(keys.temp), 'createWorldMeta 后存档临时 key 未创建')
  assert(!mockLs._has(keys.legacy), 'createWorldMeta 后遗产 key 未创建')
  assert(!mockLs._has(keys.legacyTemp), 'createWorldMeta 后遗产临时 key 未创建')

  // 3. 连续创建，worldId 不重复
  const r2 = createWorldMeta('第二个世界')
  const r3 = createWorldMeta('第三个世界')
  const ids: string[] = []
  if ('worldId' in r1) ids.push(r1.worldId)
  if ('worldId' in r2) ids.push(r2.worldId)
  if ('worldId' in r3) ids.push(r3.worldId)
  assert(new Set(ids).size === ids.length, `连续创建 ${ids.length} 次，worldId 均不重复`)

  // 4. listWorlds 过滤软删
  assert('worldId' in r1, 'r1 有效')
  assert('worldId' in r2, 'r2 有效')
  const w2Id = 'worldId' in r2 ? r2.worldId : ''
  const sdR = softDeleteWorld(w2Id)
  assert('ok' in sdR, 'softDeleteWorld(w2) → ok:true')
  const list1 = listWorlds()
  assert('items' in list1 && list1.items.length === 2, 'listWorlds() 默认排除软删 → 2 个活跃世界')
  const list2 = listWorlds(true)
  assert('items' in list2 && list2.items.length === 3, 'listWorlds(true) 包含软删 → 3 个世界')

  // 5. getWorldMeta 可查软删世界
  const gmR = getWorldMeta(w2Id)
  assert('meta' in gmR, 'getWorldMeta(软删世界) → 返回 meta')
  if ('meta' in gmR) assertEq(gmR.meta.deletedAt === null, false, '软删世界 deletedAt !== null')

  // 6. updateWorldMeta 只允许 name
  const updateErr1 = updateWorldMeta(w2Id, {} as any)
  assert('error' in updateErr1, '空 patch → 返回 error')
  const updateErr2 = updateWorldMeta(w2Id, { worldId: 'hack' } as any)
  assert('error' in updateErr2, 'patch 额外字段 → 返回 error')
  const updateErr3 = updateWorldMeta(w2Id, { name: 123 } as any)
  assert('error' in updateErr3, 'patch.name 非字符串 → 返回 error')
  const updateOk = updateWorldMeta(w1, { name: '更新后的名字' })
  assert('ok' in updateOk, 'updateWorldMeta(w1, {name}) → ok:true')
  if ('meta' in getWorldMeta(w1)) {
    const updated = (getWorldMeta(w1) as { meta: { name: string } }).meta
    assertEq(updated.name, '更新后的名字', '名称已更新')
  }

  // 7. setCurrentWorld 拒绝软删
  const setErr = setCurrentWorld(w2Id)
  assert('error' in setErr, 'setCurrentWorld(软删世界) → error')
  const setOk = setCurrentWorld(w1)
  assert('ok' in setOk, 'setCurrentWorld(w1) → ok:true')

  // 8. softDelete 当前世界 → currentWorldId 清空
  const reg = loadWorldRegistry()
  assert('data' in reg && reg.data.currentWorldId === w1, 'currentWorldId === w1')
  const sdCurrent = softDeleteWorld(w1)
  assert('ok' in sdCurrent, 'softDeleteWorld(w1) → ok:true')
  const reg2 = loadWorldRegistry()
  assert('data' in reg2 && reg2.data.currentWorldId === null, '软删当前世界后 currentWorldId 已清空')

  // 9. restoreWorld 不自动设置 currentWorldId
  const rstd = restoreWorld(w1)
  assert('ok' in rstd, 'restoreWorld(w1) → ok:true')
  const reg3 = loadWorldRegistry()
  assert('data' in reg3 && reg3.data.currentWorldId === null, 'restore 后 currentWorldId 仍为 null（不自动恢复）')

  // 10. 软删与恢复不删除存档和遗产数据
  mockLs._clear()
  // 先创建一个世界 + 存档 + 遗产
  const setup = createWorldMeta('完整世界')
  if ('worldId' in setup) {
    const wid = setup.worldId
    const sk = worldSaveKeys(wid)
    writeWorldSave(wid, makeValidSave())
    writeWorldLegacy(wid, makeMinimalLegacyProfile())
    assert(mockLs._has(sk.primary), '存档 key 存在')
    assert(mockLs._has(sk.legacy), '遗产 key 存在')
    // 软删
    softDeleteWorld(wid)
    assert(mockLs._has(sk.primary), '软删后存档 key 仍存在')
    assert(mockLs._has(sk.legacy), '软删后遗产 key 仍存在')
    // 恢复
    restoreWorld(wid)
    assert(mockLs._has(sk.primary), '恢复后存档 key 仍存在')
    assert(mockLs._has(sk.legacy), '恢复后遗产 key 仍存在')
  }

  // 清理
  mockLs._clear()
}

// ========================================================================
// F. purgeWorld
// ========================================================================

console.log('\n=== F. purgeWorld 五阶段失败 + 重试 + 幂等 ===\n')

// 通用 setup：创建一个有存档+遗产的世界，返回 {worldId, keys}
function setupPurgableWorld(): { worldId: string; keys: ReturnType<typeof worldSaveKeys> } {
  const r = createWorldMeta('purge测试世界')
  if (!('worldId' in r)) throw new Error('createWorldMeta 失败')
  const wid = r.worldId
  writeWorldSave(wid, makeValidSave())
  writeWorldLegacy(wid, makeMinimalLegacyProfile())
  return { worldId: wid, keys: worldSaveKeys(wid) }
}

{
  // --- F1: registry_read（Step 0 读索引失败）---
  mockLs._clear()
  mockLs.config = { readErrorKeys: new Set([WORLD_REGISTRY_PRIMARY_KEY]) }
  const r1 = purgeWorld('w-anything-001')
  assert('failedAt' in r1, 'Step 0 读索引失败 → failedAt 存在')
  assertEq((r1 as any).failedAt, 'registry_read', 'F1 failedAt === registry_read')
  assertEq((r1 as any).purgedSteps.length, 0, 'F1 purgedSteps 为空')
  mockLs.config = {}

  // --- F2: lookup（目标不存在）---
  mockLs._clear()
  // 创建一个空索引
  saveWorldRegistry({
    schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION, currentWorldId: null, worlds: [],
  })
  const r2 = purgeWorld('w-nonexistent')
  assertEq((r2 as any).failedAt, 'lookup', 'F2 failedAt === lookup')
  assertEq((r2 as any).purgedSteps.length, 0, 'F2 purgedSteps 为空')

  // --- F3: save（存档删除失败）---
  mockLs._clear()
  const setup3 = setupPurgableWorld()
  mockLs.config = { removeErrorKeys: new Set([setup3.keys.temp]) } // deleteSaveByKeys 先删临时
  const r3 = purgeWorld(setup3.worldId)
  assertEq((r3 as any).failedAt, 'save', 'F3 failedAt === save')
  assertEq((r3 as any).purgedSteps.length, 0, 'F3 purgedSteps 为空（存档删失败，遗产未碰）')
  // 存档 key 仍存在
  assert(mockLs._has(setup3.keys.primary), 'F3 存档主 key 仍存在')
  mockLs.config = {}

  // --- F4: legacy（存档删除成功，遗产删除失败）---
  mockLs._clear()
  const setup4 = setupPurgableWorld()
  mockLs.config = { removeErrorKeys: new Set([setup4.keys.legacyTemp]) }
  const r4 = purgeWorld(setup4.worldId)
  assertEq((r4 as any).failedAt, 'legacy', 'F4 failedAt === legacy')
  const p4Steps = (r4 as any).purgedSteps as string[]
  assert(p4Steps.length === 1 && p4Steps[0] === 'save', 'F4 purgedSteps === ["save"]（存档已删）')
  // 存档 key 已删除
  assert(!mockLs._has(setup4.keys.primary), 'F4 存档主 key 已删除')
  // 遗产主 key 仍存在（遗产删失败先在临时）
  assert(mockLs._has(setup4.keys.legacy), 'F4 遗产主 key 仍存在')
  mockLs.config = {}

  // --- F5: registry_read（Step 1+2 成功，Step 3 重读索引失败）---
  mockLs._clear()
  const setup5 = setupPurgableWorld()
  // createWorldMeta 内部先读了 1 次主 key（检查 empty），
  // purgeWorld Step 0 第 2 次，Step 3 第 3 次 → triggerAfter: 3
  mockLs.config = {
    readErrorKeyAfterNReads: new Map([
      [WORLD_REGISTRY_PRIMARY_KEY, { triggerAfter: 3 }],
    ]),
  }
  const r5 = purgeWorld(setup5.worldId)
  assertEq((r5 as any).failedAt, 'registry_read', 'F5 failedAt === registry_read（Step 3 重读失败）')
  const p5Steps = (r5 as any).purgedSteps as string[]
  assert(p5Steps.length === 2 && p5Steps.includes('save') && p5Steps.includes('legacy'),
    'F5 purgedSteps === ["save","legacy"]（Step 1+2 成功）')
  // 存档和遗产 key 都已删除
  assert(!mockLs._has(setup5.keys.primary), 'F5 存档主 key 已删除')
  assert(!mockLs._has(setup5.keys.legacy), 'F5 遗产主 key 已删除')
  mockLs.config = {}

  // --- F6: registry_write（存档、遗产、重读都成功，索引最终写入失败）---
  mockLs._clear()
  const setup6 = setupPurgableWorld()
  mockLs.config = { writeErrorKeys: new Set([WORLD_REGISTRY_TEMP_KEY]) } // saveWorldRegistry Step 2 写临时失败... 
  // 注意：saveWorldRegistry 在 Step 2 写临时 key 时就会失败，我们需要的是 Step 4 主 key 写失败
  // Step 4 失败时临时 key 已存在，主 key 写失败；所以这里注入主 key 写失败
  mockLs.config = { writeErrorKeys: new Set([WORLD_REGISTRY_PRIMARY_KEY]) }
  const r6 = purgeWorld(setup6.worldId)
  assertEq((r6 as any).failedAt, 'registry_write', 'F6 failedAt === registry_write')
  const p6Steps = (r6 as any).purgedSteps as string[]
  assert(p6Steps.length === 2 && p6Steps.includes('save') && p6Steps.includes('legacy'),
    'F6 purgedSteps === ["save","legacy"]（存档、遗产都已删）')
  mockLs.config = {}

  // --- F7: 中断重试（从 registry_write 失败 → 清理故障后重试 → 成功）---
  const setup7Id = setup6.worldId // 复用 F6 的世界（存档/遗产已删，索引条目还在）
  const r7 = purgeWorld(setup7Id)
  assert((r7 as any).ok === true, 'F7 故障清理后重试 purge → ok:true')
  const p7Steps = (r7 as any).purgedSteps as string[]
  assert(p7Steps.length === 3, 'F7 重试后 purgedSteps 完整（3 步都完成）')
  // 验证索引条目已删除
  const regAfter = loadWorldRegistry()
  assert('data' in regAfter && !regAfter.data.worlds.some((w) => w.worldId === setup7Id),
    'F7 重试后索引条目已移除')

  // --- F8: 幂等重试（存档/遗产已删、索引还在 → purgeWorld 应能成功）---
  // 单独 setup 一个世界 → 手动删存档 + 手动删遗产（模拟 purgeWorld Step 1+2 已完成）
  // 索引条目还在 → purgeWorld 重试应该能成功
  mockLs._clear()
  const setup8 = setupPurgableWorld()
  // 手动删存档和遗产 key（模拟 F6 场景），config 此时为空，removeItem 正常执行
  mockLs.removeItem(setup8.keys.temp)
  mockLs.removeItem(setup8.keys.primary)
  mockLs.removeItem(setup8.keys.legacyTemp)
  mockLs.removeItem(setup8.keys.legacy)
  assert(!mockLs._has(setup8.keys.primary), 'F8 setup 存档 key 已手动删除')
  assert(!mockLs._has(setup8.keys.legacy), 'F8 setup 遗产 key 已手动删除')
  // 索引条目还在
  const reg8 = loadWorldRegistry()
  assert('data' in reg8 && reg8.data.worlds.some((w) => w.worldId === setup8.worldId),
    'F8 setup 索引条目还在')
  // 现在调 purgeWorld（正常 config）→ 存档/遗产不存在时 deleteSaveByKeys 静默成功
  // → Step 3 重读 → saveWorldRegistry → ok:true
  const r8 = purgeWorld(setup8.worldId)
  assert((r8 as any).ok === true, 'F8 存档/遗产已删但索引还在 → purgeWorld 重试成功')
  const p8Steps = (r8 as any).purgedSteps as string[]
  assert(p8Steps.length === 3, 'F8 幂等重试 purgedSteps === 3 步全满')
  // 再调一次 purgeWorld（完全清理后）→ Step 0 找不到条目 → failedAt:'lookup'（非幂等但不报错）
  const r8b = purgeWorld(setup8.worldId)
  assert(!(r8b as any).ok && (r8b as any).failedAt === 'lookup',
    'F8 完全清理后再调 → failedAt === lookup（找不到条目）')

  mockLs._clear()
}

// ========================================================================
// G. 隔离与回归
// ========================================================================

console.log('\n=== G. 隔离与回归 ===\n')

{
  mockLs._clear()

  // 世界 A / 世界 B 隔离
  const createA = createWorldMeta('世界A')
  const createB = createWorldMeta('世界B')
  if (!('worldId' in createA) || !('worldId' in createB)) throw new Error('createWorldMeta 失败')
  const a = createA.worldId, b = createB.worldId

  const keysA = worldSaveKeys(a), keysB = worldSaveKeys(b)
  writeWorldSave(a, makeValidSave())
  writeWorldSave(b, makeValidSave())
  writeWorldLegacy(a, makeMinimalLegacyProfile())
  writeWorldLegacy(b, makeMinimalLegacyProfile())

  // 删除世界 A 不影响世界 B
  purgeWorld(a)
  assert(!mockLs._has(keysA.primary), 'G1 世界 A 存档已删')
  assert(!mockLs._has(keysA.legacy), 'G1 世界 A 遗产已删')
  assert(mockLs._has(keysB.primary), 'G1 世界 B 存档仍在')
  assert(mockLs._has(keysB.legacy), 'G1 世界 B 遗产仍在')

  // 四个世界 key 两两互异（世界 A）
  const allWorldKeysA = [keysA.primary, keysA.temp, keysA.legacy, keysA.legacyTemp]
  assert(new Set(allWorldKeysA).size === 4, 'G2 世界 A 四 key 两两互异')
  const allWorldKeysB = [keysB.primary, keysB.temp, keysB.legacy, keysB.legacyTemp]
  assert(new Set(allWorldKeysB).size === 4, 'G2 世界 B 四 key 两两互异')

  // 隔离红线：旧单存档主 key / 旧单存档临时 key / 旧单遗产 key 逐字节不变
  mockLs._clear()
  const OLD_SAVE_PRIM_BACKUP = 'old-save-primary-backup-content-ABC'
  const OLD_SAVE_TEMP_BACKUP = 'old-save-temp-backup-content-XYZ'
  const OLD_LEGACY_BACKUP = 'old-legacy-backup-content-123'
  mockLs._setRaw(OLD_SAVE_PRIMARY_KEY, OLD_SAVE_PRIM_BACKUP)
  mockLs._setRaw(OLD_SAVE_TEMP_KEY, OLD_SAVE_TEMP_BACKUP)
  mockLs._setRaw(OLD_LEGACY_KEY, OLD_LEGACY_BACKUP)
  // 执行世界层操作（创建 + 软删 + 恢复 + 读写）
  const setup = createWorldMeta('隔离红线测试世界')
  if ('worldId' in setup) {
    softDeleteWorld(setup.worldId)
    restoreWorld(setup.worldId)
    // 读写世界存档和遗产（世界层操作，应不碰旧 key）
    writeWorldSave(setup.worldId, makeValidSave())
    writeWorldLegacy(setup.worldId, makeMinimalLegacyProfile())
    loadWorldSave(setup.worldId)
    loadWorldLegacy(setup.worldId)
  }
  assertStrEq(mockLs._getRaw(OLD_SAVE_PRIMARY_KEY)!, OLD_SAVE_PRIM_BACKUP,
    'G3 旧单存档主 key 逐字节不变')
  assertStrEq(mockLs._getRaw(OLD_SAVE_TEMP_KEY)!, OLD_SAVE_TEMP_BACKUP,
    'G3 旧单存档临时 key 逐字节不变')
  assertStrEq(mockLs._getRaw(OLD_LEGACY_KEY)!, OLD_LEGACY_BACKUP,
    'G3 旧单遗产 key 逐字节不变')

  // 固定迁移目标 ID / 进度 key 不变
  assertStrEq(MIGRATION_TARGET_WORLD_ID, 'world-migrated-v1', 'G4 固定迁移目标 ID 不变')
  assertStrEq(MIGRATION_PROGRESS_KEY, 'freelancer-survival-migration-v1', 'G4 迁移进度 key 不变')
}

// ========================================================================
// 汇总
// ========================================================================

console.log(`\n=== 结果：${passed} 通过，${failed} 失败 ===`)

// 测试有失败时令 Node 以非零状态退出，让 CI/脚本能够检测失败
if (failed > 0) {
  console.error(`\n存在测试失败（${failed}），进程以退出码 1 结束`)
  process.exit(1)
}
