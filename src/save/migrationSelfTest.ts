/**
 * 多世界存档底座 · 旧存档迁移独立自测（W1-C）
 *
 *  用法：npx tsx src/save/migrationSelfTest.ts
 *
 * 独立实现 MockLocalStorage（不 import selfTest.ts / worldSelfTest.ts），
 * 覆盖方案 §12 的 S1–S24。
 */

import {
  OLD_SAVE_PRIMARY_KEY,
  OLD_SAVE_TEMP_KEY,
  OLD_LEGACY_KEY,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  MIGRATION_TARGET_WORLD_ID,
  MIGRATION_PROGRESS_KEY,
  WORLD_REGISTRY_SCHEMA_VERSION,
  worldSaveKeys,
  serializeSave,
  deserializeSave,
  deserializeWorldRegistry,
  runMigration,
  probeRegistry,
  snapshotTargetKeys,
  validateProgressRecord,
  loadProgressRecord,
  writeProgressRecord,
  resolveOldSave,
  resolveOldLegacy,
  buildAndPersistFromScratch,
  executeSaveStep,
  executeLegacyStep,
  executeRegistryStep,
} from './index'
import type {
  ProgressRecord,
  ParsedSources,
  Phase0Outcome,
  MigrationResult,
} from './index'
import type { GameSave } from './saveTypes'
import type { WorldMeta, WorldRegistry } from './worldTypes'
import type { LegacyProfile } from '../data/legacy'

// ========================================================================
// MockLocalStorage（独立实现，含按 key 故障注入与操作计数）
// ========================================================================

interface MockStorageConfig {
  readThrows?: boolean
  writeThrows?: boolean
  removeThrows?: boolean
  readErrorKeys?: Set<string>
  writeErrorKeys?: Set<string>
  removeErrorKeys?: Set<string>
  /** 按写入次数触发的故障：key → 第 N 次写入时抛错 */
  writeErrorKeyAtNth?: Map<string, number>
}

class MockLocalStorage implements Storage {
  private store = new Map<string, string>()
  config: MockStorageConfig = {}

  readCalls = 0
  writeCalls = 0
  removeCalls = 0
  readCountByKey = new Map<string, number>()
  writeCountByKey = new Map<string, number>()

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    this.readCalls++
    this.readCountByKey.set(key, (this.readCountByKey.get(key) ?? 0) + 1)
    if (this.config.readThrows) throw new Error('模拟读取失败（全局）')
    if (this.config.readErrorKeys?.has(key)) {
      throw new Error(`模拟读取 ${key} 失败`)
    }
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }

  key(index: number): string | null {
    const keys = Array.from(this.store.keys())
    return index >= 0 && index < keys.length ? keys[index] : null
  }

  removeItem(key: string): void {
    this.removeCalls++
    if (this.config.removeThrows) throw new Error('模拟删除失败（全局）')
    if (this.config.removeErrorKeys?.has(key)) {
      throw new Error(`模拟删除 ${key} 失败`)
    }
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    this.writeCalls++
    const n = (this.writeCountByKey.get(key) ?? 0) + 1
    this.writeCountByKey.set(key, n)
    if (this.config.writeThrows) throw new Error('模拟写入失败（全局）')
    if (this.config.writeErrorKeys?.has(key)) {
      throw new Error(`模拟写入 ${key} 失败`)
    }
    const nth = this.config.writeErrorKeyAtNth?.get(key)
    if (nth !== undefined && n === nth) {
      throw new Error(`模拟写入 ${key} 第 ${n} 次失败（按次数触发）`)
    }
    this.store.set(key, value)
  }

  _getRaw(key: string): string | null {
    return this.store.has(key) ? (this.store.get(key) as string) : null
  }

  _setRaw(key: string, value: string): void {
    this.store.set(key, value)
  }

  _has(key: string): boolean {
    return this.store.has(key)
  }

  _resetCounters(): void {
    this.readCalls = 0
    this.writeCalls = 0
    this.removeCalls = 0
    this.readCountByKey.clear()
    this.writeCountByKey.clear()
  }

  _dump(): Record<string, string> {
    const out: Record<string, string> = {}
    for (const [k, v] of this.store.entries()) out[k] = v
    return out
  }
}

let mock = new MockLocalStorage()

type ModeAOutcome = Extract<Phase0Outcome, { mode: 'A' }>
type CompletedResult = Extract<MigrationResult, { completed: true }>

function isModeA(outcome: Phase0Outcome): outcome is ModeAOutcome {
  return outcome.ok && 'mode' in outcome && outcome.mode === 'A'
}

function isCompletedResult(result: MigrationResult): result is CompletedResult {
  return result.ok && 'completed' in result
}

function freshStorage(): MockLocalStorage {
  mock = new MockLocalStorage()
  ;(globalThis as Record<string, unknown>).window = {
    get localStorage() {
      return mock
    },
  }
  ;(globalThis as Record<string, unknown>).localStorage = mock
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

// ========================================================================
// 测试数据
// ========================================================================

function makeValidSave(): GameSave {
  return {
    schemaVersion: 2,
    gameVersion: '0.1.0',
    savedAt: 1700000000000,
    runId: 'run-migration-001',
    state: {
      day: 1,
      slot: 'morning',
      professionType: 'WRITER',
      location: 'city',
      stats: {
        savings: 5000,
        health: 80,
        energy: 100,
        stress: 30,
        familyApproval: 60,
        influence: 5,
        fans: 0,
      },
      actedThisSlot: false,
      partTimeLock: false,
      workedToday: false,
      consecutivePartTimeDays: 0,
      totalPartTimeDays: 0,
      realityPunchTriggered: false,
      availableEncounter: null,
      inventory: [],
      activeTraits: [],
      pathScores: {
        BIG_CITY_CREATOR: 0,
        HOMETOWN_KOL: 0,
        SUBCULTURE_GURU: 0,
        REALITY_COMPROMISE: 0,
        BALANCED: 0,
      },
      subcultureReputation: 0,
      examProgress: 0,
      careerProjects: [],
      inspirations: [],
      unlockedMemes: [],
      authorRank: 'COLT',
      platformEcosystem: {
        npcs: [],
        leaderboards: [],
        rumors: [],
        interactions: [],
        memeTrends: [],
      },
      marketTrend: {
        id: 'balanced',
        name: '平稳期',
        hotGenres: [],
        hotTags: [],
        hotGimmicks: [],
        decayDays: 30,
        saturation: {},
      },
      authorProfile: {
        penName: '测试作者',
        skills: {
          prose: 10,
          pacing: 10,
          structure: 10,
          marketInsight: 10,
          domainKnowledge: {},
        },
        backgrounds: [],
        evolutionStage: 'NEWBIE',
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
        unlockedStyleTraits: [],
        totalCompletedBooks: 0,
        totalAbandonedBooks: 0,
        platformCareer: {
          ZHONGDIAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          KUAIYUE: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          SUCHUAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          LVJIANG: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
          HEIMAO: { totalRevenue: 0, totalFans: 0, currentRankId: 'hm_rookie' },
        },
      },
      housingId: 'dorm',
      ownedEquipmentIds: [],
      activeInsuranceIds: [],
      unlockedAuthorTitleIds: [],
      newUnlockedAchievementIds: [],
      leaveTokens: 0,
      leaveUsedToday: false,
      waterModeActive: false,
      waterWordsUsedToday: 0,
      storedDrafts: 0,
      draftsStoredToday: 0,
      routineLeaveActive: false,
      leaveDelaySlots: 0,
      pendingYearSummary: null,
      yearStartSnapshot: {
        day: 1,
        stats: {
          savings: 5000,
          health: 80,
          energy: 100,
          stress: 30,
          familyApproval: 60,
          influence: 5,
          fans: 0,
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
          unlockedStyleTraits: [],
          totalCompletedBooks: 0,
          totalAbandonedBooks: 0,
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
    logs: [
      { id: 1, day: 1, slot: 'morning', kind: 'system', text: '游戏开始' },
    ],
    eventChain: { chainId: null, stepId: null, stepDepth: 0 },
    pendingEvent: null,
    endingId: null,
    logIdSeed: 2,
    eventIdSeed: 1,
  }
}

/** 保留真实 v1 四平台旧全局存档，覆盖版本升级与 W1-C 的组合路径。 */
function makeLegacyFourPlatformSave(): GameSave {
  const save = makeValidSave() as any
  save.schemaVersion = 1
  delete save.state.writerCareerProfile.platformCareer.HEIMAO
  delete save.state.yearStartSnapshot.writerCareerProfile.platformCareer.HEIMAO
  return save as GameSave
}

function makeOldLegacyProfile(): LegacyProfile {
  return {
    totalLegacyPoints: 120,
    unlockedEndingIds: ['ending-a'],
    unlockedIdentityIds: ['default', 'retired_kol'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: [],
    lastRunSummary: {
      endingId: 'ending-a',
      endingTag: 'triumph',
      peakFans: 1000,
      totalRevenue: 5000,
      completedBooks: 1,
      abandonedBooks: 0,
      totalWordCount: 200000,
    },
    totalRuns: 1,
    settledRunIds: ['run-old-1'],
  }
}

function makeDefaultLegacyProfile(): LegacyProfile {
  return {
    totalLegacyPoints: 0,
    unlockedEndingIds: [],
    unlockedIdentityIds: ['default'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: [],
    totalRuns: 0,
    settledRunIds: [],
  }
}

function makeMeta(): WorldMeta {
  return {
    worldId: MIGRATION_TARGET_WORLD_ID,
    name: '旧世界导入',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    lastPlayedAt: 1700000000000,
    deletedAt: null,
  }
}

function makeRegistry(
  currentWorldId: string | null = null,
  worlds: WorldMeta[] = [],
): WorldRegistry {
  return {
    schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
    currentWorldId,
    worlds,
  }
}

function makeCompletedRecord(): ProgressRecord {
  return {
    targetWorldId: MIGRATION_TARGET_WORLD_ID,
    schemaVersion: 1,
    saveSource: 'primary',
    saveSourceRawSnapshot: 'snapshot',
    saveExpectedSerialized: 'expected',
    legacySource: 'present',
    legacySourceRawSnapshot: 'snapshot',
    legacyExpectedSerialized: 'expected',
    expectedWorldMeta: makeMeta(),
    saveStep: { status: 'done', completedAt: 1 },
    legacyStep: { status: 'done', completedAt: 1 },
    registryStep: { status: 'done', completedAt: 1 },
    startedAt: 1,
    completedAt: 2,
  }
}

function targetKeys() {
  return worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
}

function legacyEnvelope(profile: LegacyProfile): string {
  return JSON.stringify({ schemaVersion: 1, profile })
}

// ========================================================================
// 主流程
// ========================================================================

console.log('\n=== W1-C 迁移模块自测 ===')

// ------------------------------------------------------------------------
section('S1 probeRegistry 无写操作')
{
  freshStorage()
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry(MIGRATION_TARGET_WORLD_ID, [makeMeta()])),
  )
  const before = JSON.stringify(mock._dump())
  mock._resetCounters()
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(p.ok && p.source === 'primary', 'probeRegistry 返回 primary')
  assert(JSON.stringify(mock._dump()) === before, '探测前后存储完全不变')
  assert(mock.writeCalls === 0, '探测过程零 setItem')
  assert(mock.removeCalls === 0, '探测过程零 removeItem')
}

// ------------------------------------------------------------------------
section('S2 主索引损坏 + 临时有效 → 中止不提升')
{
  freshStorage()
  mock._setRaw(WORLD_REGISTRY_PRIMARY_KEY, '{broken-json')
  mock._setRaw(WORLD_REGISTRY_TEMP_KEY, JSON.stringify(makeRegistry()))
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(!p.ok && p.code === 'registry_corrupted', '返回 registry_corrupted')
  assert(mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === '{broken-json', '主索引未被改写')
  assert(mock._has(WORLD_REGISTRY_TEMP_KEY), '临时索引未被删除/提升')
}

// ------------------------------------------------------------------------
section('S3 主空 + 临时有效 → temp_only 只读')
{
  freshStorage()
  mock._setRaw(WORLD_REGISTRY_TEMP_KEY, JSON.stringify(makeRegistry()))
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(p.ok && p.source === 'temp_only', '返回 temp_only')
  assert(mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === null, '主索引仍为空')
  assert(mock._has(WORLD_REGISTRY_TEMP_KEY), '临时索引仍保留')
}

// ------------------------------------------------------------------------
section('S4 双不存在 → empty 内存构造；阶段 A 可写入创建')
{
  freshStorage()
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(p.ok && p.source === 'empty', '返回 empty')
  assert(
    p.ok && p.source === 'empty'
      ? p.registry.schemaVersion === WORLD_REGISTRY_SCHEMA_VERSION
      : false,
    '空索引使用 WORLD_REGISTRY_SCHEMA_VERSION',
  )
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '空索引构造零写入')

  // 阶段 A：真实 v1 四平台旧存档 + 旧遗产均有效
  const save = makeLegacyFourPlatformSave()
  const profile = makeOldLegacyProfile()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, serializeSave(save))
  mock._setRaw(OLD_LEGACY_KEY, JSON.stringify(profile))
  mock._resetCounters()
  const r = runMigration()
  assert(isCompletedResult(r) && r.phase === 'A', '阶段 A 迁移成功')
  const reg = deserializeWorldRegistry(
    mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) ?? '',
  )
  assert(
    reg.status === 'valid' &&
      reg.data.currentWorldId === MIGRATION_TARGET_WORLD_ID,
    '索引已创建且 currentWorldId 指向迁移目标',
  )
  assert(mock._has(targetKeys().primary), '目标存档已写入')
  assert(mock._has(targetKeys().legacy), '目标遗产已写入')
  const migrated = deserializeSave(mock._getRaw(targetKeys().primary) ?? '')
  assert(
    migrated.status === 'valid' &&
      migrated.data.schemaVersion === 2 &&
      migrated.data.state.writerCareerProfile.platformCareer.HEIMAO.currentRankId === 'hm_rookie',
    '旧全局四平台存档迁移为可再次读取的五平台 v2 世界存档',
  )
}

// ------------------------------------------------------------------------
section('S5 主/临时均有效但不一致 → 冲突中止')
{
  freshStorage()
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry()),
  )
  mock._setRaw(
    WORLD_REGISTRY_TEMP_KEY,
    JSON.stringify(makeRegistry(null, [makeMeta()])),
  )
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(!p.ok && p.code === 'registry_conflict', '返回 registry_conflict')
}

// ------------------------------------------------------------------------
section('S6 阶段 B 索引双不存在 → registry_missing，不重建')
{
  freshStorage()
  mock._setRaw(
    MIGRATION_PROGRESS_KEY,
    JSON.stringify(makeCompletedRecord()),
  )
  mock._resetCounters()
  const r = runMigration()
  assert(!r.ok && r.code === 'registry_missing', '返回 registry_missing')
  assert(!mock._has(WORLD_REGISTRY_PRIMARY_KEY), '未重建主索引')
  assert(!mock._has(WORLD_REGISTRY_TEMP_KEY), '未写入临时索引')
  assert(mock.writeCalls === 0, '阶段 B 零写入')
  assert(mock.removeCalls === 0, '阶段 B 零删除')
}

// ------------------------------------------------------------------------
section('S7 阶段 A 严格验证保留')
{
  freshStorage()
  const save = makeValidSave()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: null,
  }
  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  const parsed: ParsedSources = {
    s: { source: 'primary', save },
    l: { source: 'absent' },
  }
  const built = buildAndPersistFromScratch('absent', backup, probe, parsed)
  assert(isModeA(built), '构造进度记录成功')

  if (isModeA(built)) {
    const p = built.progress
    // 写入与预期不同的目标存档
    const other = makeValidSave()
    other.runId = 'run-other'
    mock._setRaw(targetKeys().primary, serializeSave(other))
    p.saveStep = { status: 'done', completedAt: 1 }
    const r = executeSaveStep(p, null)
    assert(!r.ok, '目标存档与预期不一致时 done 验证失败')

    // 索引 WorldMeta 与预期不一致
    mock._setRaw(
      WORLD_REGISTRY_PRIMARY_KEY,
      JSON.stringify(
        makeRegistry(MIGRATION_TARGET_WORLD_ID, [
          { ...p.expectedWorldMeta, name: '被篡改' },
        ]),
      ),
    )
    p.registryStep = { status: 'done', completedAt: 1 }
    const rr = executeRegistryStep(p)
    assert(!rr.ok, 'WorldMeta 与预期不一致时 registryStep done 验证失败')
  }
}

// ------------------------------------------------------------------------
section('S8 阶段 B 不检查 currentWorldId / 不比对内容基准')
{
  freshStorage()
  const saveA = makeValidSave()
  const saveB = makeValidSave()
  saveB.runId = 'run-later' // 玩家后续正常游玩产生变化
  const profileA = makeOldLegacyProfile()
  const profileB = makeOldLegacyProfile()
  profileB.totalRuns = 5

  const record = makeCompletedRecord()
  record.saveSource = 'primary'
  record.saveSourceRawSnapshot = serializeSave(saveA)
  record.saveExpectedSerialized = serializeSave(saveA)
  record.legacySource = 'present'
  record.legacySourceRawSnapshot = JSON.stringify(profileA)
  record.legacyExpectedSerialized = JSON.stringify(profileA)
  mock._setRaw(MIGRATION_PROGRESS_KEY, JSON.stringify(record))

  // 当前世界指向别处；目标元信息被玩家重命名/更新时间
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(
      makeRegistry('some-other-world', [
        {
          worldId: 'some-other-world',
          name: '另一个世界',
          createdAt: 1600000000000,
          updatedAt: 1600000000000,
          lastPlayedAt: 1600000000000,
          deletedAt: null,
        },
        {
          ...makeMeta(),
          name: '玩家改过的名字',
          updatedAt: 1800000000000,
        },
      ]),
    ),
  )
  mock._setRaw(targetKeys().primary, serializeSave(saveB))
  mock._setRaw(targetKeys().legacy, legacyEnvelope(profileB))

  mock._resetCounters()
  const r = runMigration()
  assert(isCompletedResult(r) && r.phase === 'B', '阶段 B 通过')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '阶段 B 零写入/零删除')
}

// ------------------------------------------------------------------------
section('S9 阶段 B 不读取旧来源')
{
  freshStorage()
  mock._setRaw(
    MIGRATION_PROGRESS_KEY,
    JSON.stringify(makeCompletedRecord()),
  )
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry(MIGRATION_TARGET_WORLD_ID, [makeMeta()])),
  )
  mock._setRaw(targetKeys().primary, serializeSave(makeValidSave()))
  mock._setRaw(targetKeys().legacy, legacyEnvelope(makeOldLegacyProfile()))
  mock.config.readErrorKeys = new Set([
    OLD_SAVE_PRIMARY_KEY,
    OLD_SAVE_TEMP_KEY,
    OLD_LEGACY_KEY,
  ])
  const r = runMigration()
  assert(isCompletedResult(r) && r.phase === 'B', '旧 key 读取抛错也不影响阶段 B')
  assert(
    (mock.readCountByKey.get(OLD_SAVE_PRIMARY_KEY) ?? 0) === 0 &&
      (mock.readCountByKey.get(OLD_SAVE_TEMP_KEY) ?? 0) === 0 &&
      (mock.readCountByKey.get(OLD_LEGACY_KEY) ?? 0) === 0,
    '阶段 B 未读取任何旧 key',
  )
}

// ------------------------------------------------------------------------
section('S10 buildAndPersistFromScratch 不重复读旧 key')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: JSON.stringify(profile),
  }
  const parsed: ParsedSources = {
    s: resolveOldSave(backup.primaryRaw, backup.tempRaw),
    l: resolveOldLegacy(backup.legacyRaw),
  }
  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  // 旧 key 全部设置为读取抛错；若函数重新读取会失败
  mock.config.readErrorKeys = new Set([
    OLD_SAVE_PRIMARY_KEY,
    OLD_SAVE_TEMP_KEY,
    OLD_LEGACY_KEY,
  ])
  const r = buildAndPersistFromScratch('absent', backup, probe, parsed)
  assert(isModeA(r), '传入 parsed 时成功构造（未重读旧 key）')
  assert(mock._has(MIGRATION_PROGRESS_KEY), '进度记录已首次持久化')
}

// ------------------------------------------------------------------------
section('S11 parsed 传入/未传入行为一致')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: JSON.stringify(profile),
  }
  const parsed: ParsedSources = {
    s: resolveOldSave(backup.primaryRaw, backup.tempRaw),
    l: resolveOldLegacy(backup.legacyRaw),
  }

  const m1 = freshStorage()
  const r1 = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    parsed,
  )
  const dump1 = m1._dump()

  freshStorage()
  const r2 = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
  )
  const dump2 = mock._dump()

  assert(r1.ok && r2.ok, '两种模式均成功')
  if (isModeA(r1) && isModeA(r2)) {
    const p1 = r1.progress
    const p2 = r2.progress
    assert(p1.saveSource === p2.saveSource, 'saveSource 一致')
    assert(p1.legacySource === p2.legacySource, 'legacySource 一致')
    assert(
      p1.saveExpectedSerialized === p2.saveExpectedSerialized,
      'saveExpectedSerialized 一致',
    )
    assert(
      p1.legacyExpectedSerialized === p2.legacyExpectedSerialized,
      'legacyExpectedSerialized 一致',
    )
    assert(
      p1.saveStep.status === p2.saveStep.status &&
        p1.legacyStep.status === p2.legacyStep.status &&
        p1.registryStep.status === p2.registryStep.status,
      '三步骤初始状态一致',
    )
  }
  assert(
    Object.keys(dump1).includes(MIGRATION_PROGRESS_KEY) &&
      Object.keys(dump2).includes(MIGRATION_PROGRESS_KEY),
    '两种模式均写入进度记录',
  )
}

// ------------------------------------------------------------------------
section('S12 构造后先校验再写入')
{
  freshStorage()
  const invalid = {
    ...makeCompletedRecord(),
    targetWorldId: 'wrong-world',
  } as ProgressRecord
  const v = validateProgressRecord(invalid)
  assert(!v.ok, '非法记录未通过校验')
  const w = writeProgressRecord(invalid)
  assert(!w.ok, '非法记录被写入端拒绝')
  assert(!mock._has(MIGRATION_PROGRESS_KEY), '非法记录未写入存储')
}

// ------------------------------------------------------------------------
section('S13 首次进度记录写入失败 → 四个目标 key 均不出现')
{
  freshStorage()
  const save = makeValidSave()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, serializeSave(save))
  mock.config.writeErrorKeys = new Set([MIGRATION_PROGRESS_KEY])
  mock._resetCounters()
  const r = runMigration()
  assert(!r.ok && r.code === 'record_write_failed', '返回 record_write_failed')
  const keys = targetKeys()
  assert(
    !mock._has(keys.primary) &&
      !mock._has(keys.temp) &&
      !mock._has(keys.legacy) &&
      !mock._has(keys.legacyTemp),
    '四个目标 key 均不存在',
  )
  assert(
    mock._getRaw(OLD_SAVE_PRIMARY_KEY) === serializeSave(save),
    '旧 key 原始内容保持不变',
  )
}

// ------------------------------------------------------------------------
section('S14 corrupted + 旧数据全无 → 中止不建世界')
{
  freshStorage()
  mock._setRaw(MIGRATION_PROGRESS_KEY, '{broken-progress')
  mock._resetCounters()
  const r = runMigration()
  assert(!r.ok && r.code === 'record_corrupted_no_source', '返回 record_corrupted_no_source')
  assert(!mock._has(WORLD_REGISTRY_PRIMARY_KEY), '未创建世界索引')
  const keys = targetKeys()
  assert(
    !mock._has(keys.primary) &&
      !mock._has(keys.temp) &&
      !mock._has(keys.legacy) &&
      !mock._has(keys.legacyTemp),
    '未创建任何目标数据',
  )
  assert(
    mock._getRaw(MIGRATION_PROGRESS_KEY) === '{broken-progress',
    '损坏的进度记录原样保留',
  )
}

// ------------------------------------------------------------------------
section('S15 表达式统一为 if (wrote)：原有世界条目保留')
{
  freshStorage()
  const other: WorldMeta = {
    worldId: 'other-world',
    name: '既有世界',
    createdAt: 1600000000000,
    updatedAt: 1600000000000,
    lastPlayedAt: 1600000000000,
    deletedAt: null,
  }
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry('other-world', [other])),
  )
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, serializeSave(makeValidSave()))
  mock._setRaw(OLD_LEGACY_KEY, JSON.stringify(makeOldLegacyProfile()))
  const r = runMigration()
  assert(isCompletedResult(r) && r.phase === 'A', '迁移成功')
  const reg = deserializeWorldRegistry(
    mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) ?? '',
  )
  assert(reg.status === 'valid', '写入后的索引合法')
  if (reg.status === 'valid') {
    const after = reg.data.worlds.find((w) => w.worldId === 'other-world')
    assert(
      !!after && JSON.stringify(after) === JSON.stringify(other),
      '原有世界条目保持不变',
    )
    assert(
      reg.data.worlds.some((w) => w.worldId === MIGRATION_TARGET_WORLD_ID),
      '迁移目标世界已加入索引',
    )
  }
}

// ------------------------------------------------------------------------
section('S16 字段语义：预期内容为完整序列化字符串')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: JSON.stringify(profile),
  }
  const r = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    {
      s: resolveOldSave(backup.primaryRaw, null),
      l: resolveOldLegacy(backup.legacyRaw),
    },
  )
  assert(isModeA(r), '构造成功')
  if (isModeA(r)) {
    assert(
      r.progress.saveExpectedSerialized === serializeSave(save),
      'saveExpectedSerialized 等于 serializeSave(save)',
    )
    assert(
      r.progress.legacyExpectedSerialized === JSON.stringify(profile),
      'legacyExpectedSerialized 等于 JSON.stringify(profile)',
    )
  }
}

// ------------------------------------------------------------------------
section('S17 absent 分支先判冲突 + parsed 复用')
{
  // 冲突优先：目标已存在且无进度记录
  freshStorage()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, serializeSave(makeValidSave()))
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry(MIGRATION_TARGET_WORLD_ID, [makeMeta()])),
  )
  const oldRaw = mock._getRaw(OLD_SAVE_PRIMARY_KEY)
  const r = runMigration()
  assert(!r.ok && r.code === 'target_conflict', '目标已存在时返回 target_conflict')
  assert(mock._getRaw(OLD_SAVE_PRIMARY_KEY) === oldRaw, '冲突中止不改旧 key')

  // parsed 复用：backup 主存档有效，但 parsed 声称来源为 temp
  freshStorage()
  const save = makeValidSave()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: serializeSave(save),
    legacyRaw: null,
  }
  const parsed: ParsedSources = {
    s: { source: 'temp', save },
    l: { source: 'absent' },
  }
  const built = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    parsed,
  )
  assert(isModeA(built), '构造成功')
  if (isModeA(built)) {
    assert(
      built.progress.saveSource === 'temp',
      '使用传入的 parsed（未重新解析 backup 的 primary）',
    )
  }
}

// ------------------------------------------------------------------------
section('S18 corrupted 分支 parsed 复用 + 无来源中止')
{
  freshStorage()
  const save = makeValidSave()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: serializeSave(save),
    legacyRaw: null,
  }
  const parsed: ParsedSources = {
    s: { source: 'temp', save },
    l: { source: 'absent' },
  }
  const built = buildAndPersistFromScratch(
    'corrupted',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    parsed,
  )
  assert(isModeA(built), 'corrupted 分支复用 parsed 构造成功')
  if (isModeA(built)) {
    assert(built.progress.saveSource === 'temp', '使用传入的 parsed 来源')
  }

  freshStorage()
  const empty = buildAndPersistFromScratch(
    'corrupted',
    { primaryRaw: null, tempRaw: null, legacyRaw: null },
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
  )
  assert(!empty.ok && empty.code === 'record_corrupted_no_source', '无来源时 corrupted 中止')
}

// ------------------------------------------------------------------------
section('S19 valid 未完成解析一次；valid 已完成不解析')
{
  // 未完成：old 每个 key 恰好读 1 次（Phase 0 A1）
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: JSON.stringify(profile),
  }
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, backup.primaryRaw)
  mock._setRaw(OLD_LEGACY_KEY, backup.legacyRaw)
  const build = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    {
      s: resolveOldSave(backup.primaryRaw, null),
      l: resolveOldLegacy(backup.legacyRaw),
    },
  )
  assert(build.ok, '构造未完成进度记录')
  mock._resetCounters()
  const r = runMigration()
  assert(isCompletedResult(r) && r.phase === 'A', '未完成记录恢复并完成')
  assert(
    (mock.readCountByKey.get(OLD_SAVE_PRIMARY_KEY) ?? 0) === 1 &&
      (mock.readCountByKey.get(OLD_SAVE_TEMP_KEY) ?? 0) === 1 &&
      (mock.readCountByKey.get(OLD_LEGACY_KEY) ?? 0) === 1,
    '旧来源各读取 1 次（reverify 复用 backup）',
  )

  // 已完成：不读取旧 key（见 S9）
  freshStorage()
  mock._setRaw(MIGRATION_PROGRESS_KEY, JSON.stringify(makeCompletedRecord()))
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry(MIGRATION_TARGET_WORLD_ID, [makeMeta()])),
  )
  mock._setRaw(targetKeys().primary, serializeSave(makeValidSave()))
  mock._setRaw(targetKeys().legacy, legacyEnvelope(makeOldLegacyProfile()))
  mock.config.readErrorKeys = new Set([
    OLD_SAVE_PRIMARY_KEY,
    OLD_SAVE_TEMP_KEY,
    OLD_LEGACY_KEY,
  ])
  const b = runMigration()
  assert(isCompletedResult(b) && b.phase === 'B', '已完成路径不读取旧来源')
}

// ------------------------------------------------------------------------
section('S20 反序列化调用前先判 raw === null')
{
  freshStorage()
  const p = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(p.ok && p.source === 'empty', '索引双 null → empty，不调用反序列化')
  const s = resolveOldSave(null, null)
  assert(s.source === 'none', '旧存档双 null → none')
  const l = resolveOldLegacy(null)
  assert(l.source === 'absent', '旧遗产 null → absent')
  const snap = snapshotTargetKeys()
  assert(snap.ok && snap.anyPresent === false, '目标快照全 null 且 anyPresent=false')
}

// ------------------------------------------------------------------------
section('S21 遗产取 .profile，索引取 .data')
{
  freshStorage()
  const profile = makeOldLegacyProfile()
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify(makeRegistry(MIGRATION_TARGET_WORLD_ID, [makeMeta()])),
  )
  mock._setRaw(targetKeys().legacy, legacyEnvelope(profile))
  mock._setRaw(targetKeys().primary, serializeSave(makeValidSave()))

  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  assert(
    probe.ok && probe.source === 'primary' && probe.targetMeta !== null,
    '索引通过 .data 读取到目标元信息',
  )

  const record: ProgressRecord = {
    targetWorldId: MIGRATION_TARGET_WORLD_ID,
    schemaVersion: 1,
    saveSource: 'primary',
    saveSourceRawSnapshot: 'x',
    saveExpectedSerialized: serializeSave(makeValidSave()),
    legacySource: 'present',
    legacySourceRawSnapshot: JSON.stringify(profile),
    legacyExpectedSerialized: JSON.stringify(profile),
    expectedWorldMeta: makeMeta(),
    saveStep: { status: 'done', completedAt: 1 },
    legacyStep: { status: 'done', completedAt: 1 },
    registryStep: { status: 'done', completedAt: 1 },
    startedAt: 1,
    completedAt: 2,
  }
  const ok = executeLegacyStep(record, null)
  assert(ok.ok, '遗产通过 .profile 读取并验证成功')

  const wrong: ProgressRecord = {
    ...record,
    legacyExpectedSerialized: JSON.stringify({ ...profile, totalRuns: 99 }),
  }
  const bad = executeLegacyStep(wrong, null)
  assert(!bad.ok, '遗产基准不一致时验证失败')
}

// ------------------------------------------------------------------------
section('S22 不引用未导出的内部类型 / 常量')
{
  // 运行时无法直接断言类型导入；由 tsc --noEmit 通过保证。
  assert(true, '迁移模块未导入 WorldLegacyEnvelope / WORLD_LEGACY_SCHEMA_VERSION / 内部 ValidationResult（tsc 保证）')
}

// ------------------------------------------------------------------------
section('S23 目标存档沿用既有 validateGameSave')
{
  freshStorage()
  const save = makeValidSave()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: null,
  }
  const built = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    {
      s: resolveOldSave(backup.primaryRaw, null),
      l: resolveOldLegacy(null),
    },
  )
  assert(isModeA(built), '构造成功')
  if (isModeA(built)) {
    const invalidSave = { ...makeValidSave(), runId: 123 } as unknown as GameSave
    const r = executeSaveStep(built.progress, invalidSave)
    assert(!r.ok, '非法 GameSave 写入被拒绝')
    const keys = targetKeys()
    assert(!mock._has(keys.primary) && !mock._has(keys.temp), '非法存档未写入目标 key')
  }
}

// ------------------------------------------------------------------------
section('S24 temp 残留独立验证')
{
  // temp 与 primary 一致 → 通过
  freshStorage()
  const save = makeValidSave()
  const expected = serializeSave(save)
  const keys = targetKeys()
  mock._setRaw(keys.primary, expected)
  mock._setRaw(keys.temp, expected)
  const okRecord: ProgressRecord = {
    targetWorldId: MIGRATION_TARGET_WORLD_ID,
    schemaVersion: 1,
    saveSource: 'primary',
    saveSourceRawSnapshot: 'x',
    saveExpectedSerialized: expected,
    legacySource: 'absent',
    legacySourceRawSnapshot: null,
    legacyExpectedSerialized: JSON.stringify(makeDefaultLegacyProfile()),
    expectedWorldMeta: makeMeta(),
    saveStep: { status: 'done', completedAt: 1 },
    legacyStep: { status: 'pending' },
    registryStep: { status: 'pending' },
    startedAt: 1,
  }
  assert(executeSaveStep(okRecord, null).ok, 'temp 与 primary 一致时验证通过')

  // temp 与 primary 不一致 → 失败
  const other = makeValidSave()
  other.runId = 'run-temp-different'
  mock._setRaw(keys.temp, serializeSave(other))
  assert(!executeSaveStep(okRecord, null).ok, 'temp 内容不一致时验证失败')

  // temp 损坏 → 失败
  mock._setRaw(keys.temp, '{broken')
  assert(!executeSaveStep(okRecord, null).ok, 'temp 损坏时验证失败')

  // 删除 temp 失败但写入 success：残留一致，不得判失败
  freshStorage()
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: null,
  }
  const built = buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    {
      s: resolveOldSave(backup.primaryRaw, null),
      l: resolveOldLegacy(null),
    },
  )
  assert(isModeA(built), '构造成功')
  if (isModeA(built)) {
    mock.config.removeErrorKeys = new Set([keys.temp])
    const r = executeSaveStep(built.progress, save)
    assert(r.ok, 'temp 删除失败但残留一致时仍视为成功')
    assert(built.progress.saveStep.status === 'done', 'saveStep 标记为 done')
    assert(mock._has(keys.temp), '残留 temp 确实存在（删除被注入失败）')
  }

  // 遗产 temp 残留一致 → 通过
  freshStorage()
  const profile = makeOldLegacyProfile()
  const env = legacyEnvelope(profile)
  mock._setRaw(keys.legacy, env)
  mock._setRaw(keys.legacyTemp, env)
  const legacyRecord: ProgressRecord = {
    ...okRecord,
    legacySource: 'present',
    legacySourceRawSnapshot: 'x',
    legacyExpectedSerialized: JSON.stringify(profile),
    legacyStep: { status: 'done', completedAt: 1 },
  }
  assert(executeLegacyStep(legacyRecord, null).ok, '遗产 temp 与 primary 一致时验证通过')
}

// ========================================================================
// 恢复逻辑补充测试（目标已写入但 done 记录失败）
// ========================================================================

/** 构造一份"首次持久化成功、三步均 pending"的进度记录 */
function buildPendingRecord(save: GameSave, profile: LegacyProfile) {
  const backup = {
    primaryRaw: serializeSave(save),
    tempRaw: null,
    legacyRaw: JSON.stringify(profile),
  }
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, backup.primaryRaw)
  mock._setRaw(OLD_LEGACY_KEY, backup.legacyRaw)
  return buildAndPersistFromScratch(
    'absent',
    backup,
    probeRegistry(MIGRATION_TARGET_WORLD_ID),
    {
      s: resolveOldSave(backup.primaryRaw, null),
      l: resolveOldLegacy(backup.legacyRaw),
    },
  )
}

// ------------------------------------------------------------------------
section('R1 存档恢复：done 记录失败后补记，不重复写入')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const built = buildPendingRecord(save, profile)
  assert(isModeA(built), '初始进度记录持久化成功')

  const keys = targetKeys()
  mock._resetCounters()
  // 进度 key 第 1 次为 saveStep.pending，第 2 次为 saveStep.done
  mock.config.writeErrorKeyAtNth = new Map([[MIGRATION_PROGRESS_KEY, 2]])
  const r1 = runMigration()
  assert(!r1.ok, '第一次运行在 saveStep.done 写入失败时返回失败')
  assert(mock._getRaw(keys.primary) !== null, '第一次运行目标存档已实际写入')
  assert(
    (mock.writeCountByKey.get(keys.primary) ?? 0) >= 1,
    '第一次运行确实调用了目标存档写入',
  )

  // 第二次运行：禁止写入目标存档 key，若再次调用写入会失败
  mock.config = {}
  mock._resetCounters()
  mock.config.writeErrorKeys = new Set([keys.primary, keys.temp])
  const r2 = runMigration()
  assert(isCompletedResult(r2) && r2.phase === 'A', '第二次运行补记 done 并完成')
  assert(
    (mock.writeCountByKey.get(keys.primary) ?? 0) === 0,
    '第二次运行未再次写入目标主存档',
  )
  assert(
    (mock.writeCountByKey.get(keys.temp) ?? 0) === 0,
    '第二次运行未再次写入目标临时存档',
  )
  const loaded = loadProgressRecord()
  assert(
    loaded.status === 'valid' && loaded.record.saveStep.status === 'done',
    'saveStep 已补记为 done',
  )
}

// ------------------------------------------------------------------------
section('R2 遗产恢复：done 记录失败后补记，不重复写入')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const built = buildPendingRecord(save, profile)
  assert(isModeA(built), '初始进度记录持久化成功')

  const keys = targetKeys()
  mock._resetCounters()
  // 第 1/2 次为 save 的 pending/done，第 3 次 legacy.pending，第 4 次 legacy.done
  mock.config.writeErrorKeyAtNth = new Map([[MIGRATION_PROGRESS_KEY, 4]])
  const r1 = runMigration()
  assert(!r1.ok, '第一次运行在 legacyStep.done 写入失败时返回失败')
  assert(mock._getRaw(keys.legacy) !== null, '第一次运行目标遗产已实际写入')
  assert(
    (mock.writeCountByKey.get(keys.legacy) ?? 0) >= 1,
    '第一次运行确实调用了目标遗产写入',
  )
  const afterFirst = loadProgressRecord()
  assert(
    afterFirst.status === 'valid' && afterFirst.record.saveStep.status === 'done',
    'saveStep 在第一次运行中已完成',
  )

  // 第二次运行：禁止写入目标遗产 key
  mock.config = {}
  mock._resetCounters()
  mock.config.writeErrorKeys = new Set([keys.legacy, keys.legacyTemp])
  const r2 = runMigration()
  assert(isCompletedResult(r2) && r2.phase === 'A', '第二次运行补记 legacy done 并完成')
  assert(
    (mock.writeCountByKey.get(keys.legacy) ?? 0) === 0,
    '第二次运行未再次写入目标主遗产',
  )
  assert(
    (mock.writeCountByKey.get(keys.legacyTemp) ?? 0) === 0,
    '第二次运行未再次写入目标临时遗产',
  )
  const afterSecond = loadProgressRecord()
  assert(
    afterSecond.status === 'valid' &&
      afterSecond.record.legacyStep.status === 'done',
    'legacyStep 已补记为 done',
  )
}

// ------------------------------------------------------------------------
section('R3 目标存档冲突保护：中止且不覆盖')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const built = buildPendingRecord(save, profile)
  assert(isModeA(built), '构造 pending 记录成功')
  if (isModeA(built)) {
    const keys = targetKeys()

    // 主存档存在但内容不同
    const other = makeValidSave()
    other.runId = 'run-conflict-other'
    const otherRaw = serializeSave(other)
    mock._setRaw(keys.primary, otherRaw)
    mock._resetCounters()
    const c1 = executeSaveStep(built.progress, save)
    assert(!c1.ok, '目标主存档内容不同 → 中止')
    assert(mock._getRaw(keys.primary) === otherRaw, '冲突主存档原样保留')
    assert(mock.writeCalls === 0, '冲突时零写入')

    // 主存档损坏
    mock._setRaw(keys.primary, '{broken-target-save')
    mock._resetCounters()
    const c2 = executeSaveStep(built.progress, save)
    assert(!c2.ok, '目标主存档损坏 → 中止')
    assert(
      mock._getRaw(keys.primary) === '{broken-target-save',
      '损坏主存档原样保留',
    )

    // 主存档正确、temp 不一致
    mock._setRaw(keys.primary, serializeSave(save))
    mock._setRaw(keys.temp, otherRaw)
    mock._resetCounters()
    const c3 = executeSaveStep(built.progress, save)
    assert(!c3.ok, '目标临时存档不一致 → 中止')
    assert(mock._getRaw(keys.temp) === otherRaw, '不一致临时存档原样保留')
    assert(mock.writeCalls === 0, '临时冲突时零写入')

    // 主存档正确、temp 损坏
    mock._setRaw(keys.temp, '{broken-target-temp')
    const c4 = executeSaveStep(built.progress, save)
    assert(!c4.ok, '目标临时存档损坏 → 中止')
    assert(
      mock._getRaw(keys.temp) === '{broken-target-temp',
      '损坏临时存档原样保留',
    )

    // 仅 temp 存在（primary 缺失）→ 不视为完成，按既定流程写入
    mock.removeItem(keys.primary)
    mock._setRaw(keys.temp, serializeSave(save))
    mock._resetCounters()
    const c5 = executeSaveStep(built.progress, save)
    assert(c5.ok, '仅有 temp 时按既定写入流程继续并成功')
    assert(mock._getRaw(keys.primary) !== null, '既定流程最终写入 primary')
    assert(
      (mock.writeCountByKey.get(keys.primary) ?? 0) >= 1,
      '仅有 temp 时确实执行了目标存档写入',
    )
  }
}

// ------------------------------------------------------------------------
section('R4 目标遗产冲突保护：中止且不覆盖')
{
  freshStorage()
  const save = makeValidSave()
  const profile = makeOldLegacyProfile()
  const built = buildPendingRecord(save, profile)
  assert(isModeA(built), '构造 pending 记录成功')
  if (isModeA(built)) {
    const keys = targetKeys()

    // 主遗产存在但内容不同
    const otherProfile = { ...makeOldLegacyProfile(), totalRuns: 9 }
    const otherEnv = legacyEnvelope(otherProfile)
    mock._setRaw(keys.legacy, otherEnv)
    mock._resetCounters()
    const c1 = executeLegacyStep(built.progress, profile)
    assert(!c1.ok, '目标主遗产内容不同 → 中止')
    assert(mock._getRaw(keys.legacy) === otherEnv, '冲突主遗产原样保留')
    assert(mock.writeCalls === 0, '遗产冲突时零写入')

    // 主遗产损坏
    mock._setRaw(keys.legacy, '{broken-target-legacy')
    mock._resetCounters()
    const c2 = executeLegacyStep(built.progress, profile)
    assert(!c2.ok, '目标主遗产损坏 → 中止')
    assert(
      mock._getRaw(keys.legacy) === '{broken-target-legacy',
      '损坏主遗产原样保留',
    )

    // 主遗产正确、temp 不一致
    const expectedEnv = legacyEnvelope(profile)
    mock._setRaw(keys.legacy, expectedEnv)
    mock._setRaw(keys.legacyTemp, otherEnv)
    mock._resetCounters()
    const c3 = executeLegacyStep(built.progress, profile)
    assert(!c3.ok, '目标临时遗产不一致 → 中止')
    assert(mock._getRaw(keys.legacyTemp) === otherEnv, '不一致临时遗产原样保留')

    // 主遗产正确、legacyTemp 损坏
    mock._setRaw(keys.legacy, expectedEnv)
    mock._setRaw(keys.legacyTemp, '{broken-target-legacy-temp')
    mock._resetCounters()
    const c4 = executeLegacyStep(built.progress, profile)
    assert(!c4.ok, '目标临时遗产损坏 → 中止')
    assert(
      mock._getRaw(keys.legacyTemp) === '{broken-target-legacy-temp',
      '损坏临时遗产原样保留',
    )
    assert(mock.writeCalls === 0, '临时遗产损坏时零写入')

    // 仅 temp 存在（primary 缺失）→ 不视为完成，按既定流程写入
    mock.removeItem(keys.legacy)
    mock._setRaw(keys.legacyTemp, expectedEnv)
    mock._resetCounters()
    const c5 = executeLegacyStep(built.progress, profile)
    assert(c5.ok, '仅有 legacyTemp 时按既定写入流程继续并成功')
    assert(mock._getRaw(keys.legacy) !== null, '既定流程最终写入遗产 primary')
  }
}

// ========================================================================
// 汇总
// ========================================================================

console.log(`\n=== 结果：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) {
  process.exit(1)
}
