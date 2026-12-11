/**
 * 多世界存档底座 · W1-D1 启动编排与只读探测自测
 *
 *  用法：npx tsx src/save/worldBootSelfTest.ts
 *
 * 覆盖：
 * - 三个只读探测入口的来源标记、五态与“零写入”性质；
 * - 启动编排的迁移失败 / 无世界 / 索引异常 / 数据组合 / 过渡状态；
 * - 单飞缓存、并发复用、StrictMode 式重复调用；
 * - 临时数据有效但未提升时不被误报、不被提升、不被删除。
 */

import {
  OLD_SAVE_PRIMARY_KEY,
  OLD_LEGACY_KEY,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  MIGRATION_TARGET_WORLD_ID,
  worldSaveKeys,
} from './index'
import type { GameSave } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import type { WorldMeta, WorldRegistry } from './worldTypes'
import { ENDINGS } from '../data/endings'
import { EVENT_CHAINS } from '../data/eventChains'
import type { EventChain } from '../types/event'
import {
  probeWorldRegistry,
  probeWorldSave,
  probeWorldLegacy,
} from './worldProbe'
import {
  runWorldBootSync,
  runWorldBoot,
  resetWorldBoot,
} from './worldBoot'

// ========================================================================
// MockLocalStorage
// ========================================================================

class MockStorage implements Storage {
  private store = new Map<string, string>()
  writeCalls = 0
  removeCalls = 0
  readErrorKeys = new Set<string>()

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    if (this.readErrorKeys.has(key)) {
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
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    this.writeCalls++
    this.store.set(key, value)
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
    this.writeCalls = 0
    this.removeCalls = 0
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
  resetWorldBoot()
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

function sameDump(a: Record<string, string>, b: Record<string, string>): boolean {
  const ak = Object.keys(a).sort()
  const bk = Object.keys(b).sort()
  if (ak.length !== bk.length) return false
  for (let i = 0; i < ak.length; i++) {
    if (ak[i] !== bk[i]) return false
    if (a[ak[i]] !== b[bk[i]]) return false
  }
  return true
}

// ========================================================================
// 测试数据
// ========================================================================

const WID = 'w-test-1'

function makeStats() {
  return {
    savings: 1000,
    health: 80,
    energy: 100,
    stress: 10,
    familyApproval: 60,
    influence: 0,
    fans: 0,
  }
}

function makeWriterProfile() {
  return {
    totalCompletedBooks: 0,
    totalAbandonedBooks: 0,
    genreMastery: {
      XUANHUAN: { genre: 'XUANHUAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
      URBAN: { genre: 'URBAN', completedCount: 0, totalWordCount: 0, proficiency: 0 },
      SCI_FI: { genre: 'SCI_FI', completedCount: 0, totalWordCount: 0, proficiency: 0 },
      SUSPENSE: { genre: 'SUSPENSE', completedCount: 0, totalWordCount: 0, proficiency: 0 },
      GAME: { genre: 'GAME', completedCount: 0, totalWordCount: 0, proficiency: 0 },
      HISTORY: { genre: 'HISTORY', completedCount: 0, totalWordCount: 0, proficiency: 0 },
    },
    unlockedStyleTraits: [],
    platformCareer: {
      ZHONGDIAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
      KUAIYUE: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
      SUCHUAN: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
      LVJIANG: { totalRevenue: 0, totalFans: 0, currentRankId: 'rookie' },
      HEIMAO: { totalRevenue: 0, totalFans: 0, currentRankId: 'hm_rookie' },
    },
  }
}

function makeValidSave(runId = 'run-test-1'): GameSave {
  const save = {
    schemaVersion: 2,
    gameVersion: '0.1.0',
    savedAt: 1700000000000,
    runId,
    state: {
      day: 1,
      slot: 'morning',
      professionType: 'WRITER',
      location: 'city',
      stats: makeStats(),
      actedThisSlot: false,
      partTimeLock: false,
      workedToday: false,
      realityPunchTriggered: false,
      leaveUsedToday: false,
      waterModeActive: false,
      routineLeaveActive: false,
      consecutivePartTimeDays: 0,
      totalPartTimeDays: 0,
      subcultureReputation: 0,
      examProgress: 0,
      leaveTokens: 0,
      waterWordsUsedToday: 0,
      storedDrafts: 0,
      draftsStoredToday: 0,
      leaveDelaySlots: 0,
      availableEncounter: null,
      authorRank: 'COLT',
      housingId: 'dorm',
      inventory: [],
      activeTraits: [],
      inspirations: [],
      unlockedMemes: [],
      ownedEquipmentIds: [],
      activeInsuranceIds: [],
      unlockedAuthorTitleIds: [],
      newUnlockedAchievementIds: [],
      pathScores: {
        BIG_CITY_CREATOR: 0,
        HOMETOWN_KOL: 0,
        SUBCULTURE_GURU: 0,
        REALITY_COMPROMISE: 0,
        BALANCED: 0,
      },
      marketTrend: {
        id: 'trend-test',
        name: '测试趋势',
        hotGenres: [],
        hotTags: [],
        hotGimmicks: [],
        decayDays: 0,
        saturation: {},
      },
      careerProjects: [],
      platformEcosystem: {
        npcs: [],
        leaderboards: [],
        rumors: [],
        interactions: [],
        memeTrends: [],
      },
      authorProfile: {
        penName: '测试作者',
        skills: {
          prose: 1,
          pacing: 1,
          structure: 1,
          marketInsight: 1,
          domainKnowledge: {},
        },
        backgrounds: [],
        evolutionStage: 'NEWBIE',
      },
      writerCareerProfile: makeWriterProfile(),
      pendingYearSummary: null,
      yearStartSnapshot: {
        day: 1,
        stats: makeStats(),
        writerCareerProfile: makeWriterProfile(),
        totalWordCount: 0,
      },
    },
    logs: [],
    eventChain: { chainId: null, stepId: null, stepDepth: 0 },
    pendingEvent: null,
    endingId: null,
    logIdSeed: 1,
    eventIdSeed: 1,
  }
  return save as unknown as GameSave
}

function makeValidLegacy(): LegacyProfile {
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

function makeMeta(deletedAt: number | null = null): WorldMeta {
  return {
    worldId: WID,
    name: '测试世界',
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt,
  }
}

function makeRegistry(currentWorldId: string | null = WID): WorldRegistry {
  return {
    schemaVersion: 1,
    currentWorldId,
    worlds: [makeMeta()],
  }
}

function legacyEnvelope(profile: LegacyProfile): string {
  return JSON.stringify({ schemaVersion: 1, profile })
}

function seedRegistry(registry: WorldRegistry): void {
  mock._setRaw(WORLD_REGISTRY_PRIMARY_KEY, JSON.stringify(registry))
}

function seedSave(save: GameSave = makeValidSave()): void {
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.primary, JSON.stringify(save))
}

function seedLegacy(profile: LegacyProfile = makeValidLegacy()): void {
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.legacy, legacyEnvelope(profile))
}

function seedFullWorld(): void {
  seedRegistry(makeRegistry())
  seedSave()
  seedLegacy()
}

// ========================================================================
// 一、只读探测：来源与零写入
// ========================================================================

section('P1 世界索引：主有效')
{
  useMock()
  seedRegistry(makeRegistry())
  const before = mock._dump()
  const r = probeWorldRegistry()
  assert(r.status === 'valid', '主索引有效 → valid')
  assert(r.status === 'valid' && r.source === 'primary', '来源标记为 primary')
  assert(r.status === 'valid' && r.needsPromotion === false, '无需提升')
  assert(sameDump(before, mock._dump()), '探测前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('P2 世界索引：临时有效但主缺失')
{
  useMock()
  mock._setRaw(WORLD_REGISTRY_TEMP_KEY, JSON.stringify(makeRegistry()))
  const before = mock._dump()
  const r = probeWorldRegistry()
  assert(r.status === 'valid', '临时索引有效 → valid（不误报损坏）')
  assert(r.status === 'valid' && r.source === 'temp', '来源标记为 temp')
  assert(r.status === 'valid' && r.needsPromotion === true, '标记 needsPromotion=true')
  assert(mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === null, '未写入主索引')
  assert(mock._getRaw(WORLD_REGISTRY_TEMP_KEY) !== null, '临时索引未被删除')
  assert(sameDump(before, mock._dump()), '探测前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('P3 世界索引：双 key 均不存在')
{
  useMock()
  const r = probeWorldRegistry()
  assert(r.status === 'empty', '双 key 不存在 → empty')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('P4 世界存档：主损坏 + 临时有效')
{
  useMock()
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.primary, '{broken-save')
  mock._setRaw(keys.temp, JSON.stringify(makeValidSave()))
  const before = mock._dump()
  const r = probeWorldSave(WID)
  assert(r.status === 'valid', '临时存档有效 → valid（不误报损坏）')
  assert(r.status === 'valid' && r.source === 'temp', '来源标记为 temp')
  assert(r.status === 'valid' && r.needsPromotion === true, '标记 needsPromotion=true')
  assert(mock._getRaw(keys.primary) === '{broken-save', '主存档保持损坏原样')
  assert(mock._getRaw(keys.temp) !== null, '临时存档未被删除')
  assert(sameDump(before, mock._dump()), '探测前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('P5 世界遗产：主有效')
{
  useMock()
  seedLegacy()
  const keys = worldSaveKeys(WID)
  const before = mock._dump()
  const r = probeWorldLegacy(WID)
  assert(r.status === 'valid', '主遗产有效 → valid')
  assert(r.status === 'valid' && r.source === 'primary', '来源标记为 primary')
  assert(sameDump(before, mock._dump()), '探测前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
  assert(mock._getRaw(keys.legacy) !== null, '主遗产未被改动')
}

section('P6 世界遗产：主损坏 + 临时有效')
{
  useMock()
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.legacy, '{broken-legacy')
  mock._setRaw(keys.legacyTemp, legacyEnvelope(makeValidLegacy()))
  const before = mock._dump()
  const r = probeWorldLegacy(WID)
  assert(r.status === 'valid' && r.source === 'temp', '临时遗产有效且来源为 temp')
  assert(mock._getRaw(keys.legacy) === '{broken-legacy', '主遗产保持损坏原样')
  assert(mock._getRaw(keys.legacyTemp) !== null, '临时遗产未被删除')
  assert(sameDump(before, mock._dump()), '探测前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('P7 读取失败')
{
  useMock()
  const keys = worldSaveKeys(WID)
  mock.readErrorKeys.add(keys.primary)
  const r = probeWorldSave(WID)
  assert(r.status === 'read_error', '主存档读取异常 → read_error')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '读取失败不产生写入')
}

// ========================================================================
// 二、启动编排
// ========================================================================

section('B1 无旧数据 + 无索引 → no_world')
{
  useMock()
  const r = runWorldBootSync()
  assert(r.status === 'no_world', '迁移跳过后索引为空 → no_world')
  assert(r.status === 'no_world' && r.reason === 'index_empty', '原因为 index_empty')
  assert(r.status !== ('new_game' as string), '绝不退化为 new_game')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '整个启动零写入')
}

section('B2 迁移失败 → migration_failed')
{
  useMock()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, '{broken-old-save')
  const r = runWorldBootSync()
  assert(r.status === 'migration_failed', '旧存档损坏 → 迁移失败')
  assert(
    r.status === 'migration_failed' && r.code === 'old_save_abort',
    '错误码为 old_save_abort',
  )
  assert(mock._getRaw(OLD_SAVE_PRIMARY_KEY) === '{broken-old-save', '旧 key 原样保留')
}

section('B3 迁移完成 → 进入迁移目标世界恢复态')
{
  useMock()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, JSON.stringify(makeValidSave('run-old-1')))
  // 旧遗产为裸 LegacyProfile JSON（无信封），与 W1-C resolveOldLegacy 一致
  mock._setRaw(OLD_LEGACY_KEY, JSON.stringify(makeValidLegacy()))
  const r = runWorldBootSync()
  assert(r.status === 'restored', '迁移完成后可直接恢复迁移目标世界')
  assert(
    r.status === 'restored' && r.worldId === MIGRATION_TARGET_WORLD_ID,
    '当前世界为迁移目标世界',
  )
  assert(
    r.status === 'restored' &&
      r.save.source === 'primary' &&
      r.legacy.source === 'primary',
    '恢复数据来自主 key',
  )
  assert(mock._getRaw(OLD_SAVE_PRIMARY_KEY) !== null, '旧存档未被删除')
  assert(mock._getRaw(OLD_LEGACY_KEY) !== null, '旧遗产未被删除')
}

section('B4 索引有世界但 currentWorldId 为 null → no_world')
{
  useMock()
  seedRegistry(makeRegistry(null))
  seedSave()
  seedLegacy()
  const r = runWorldBootSync()
  assert(r.status === 'no_world', '无当前世界 → no_world')
  assert(
    r.status === 'no_world' && r.reason === 'current_world_null',
    '原因为 current_world_null',
  )
}

section('B5 currentWorldId 悬空 → 索引损坏')
{
  useMock()
  seedRegistry({
    schemaVersion: 1,
    currentWorldId: 'w-missing',
    worlds: [makeMeta()],
  })
  const r = runWorldBootSync()
  assert(r.status === 'registry_error', '悬空指针 → registry_error')
  assert(
    r.status === 'registry_error' && r.registryStatus === 'corrupted',
    '按索引损坏处理',
  )
}

section('B6 currentWorldId 指向软删世界 → 索引损坏')
{
  useMock()
  seedRegistry({
    schemaVersion: 1,
    currentWorldId: WID,
    worlds: [makeMeta(123)],
  })
  const r = runWorldBootSync()
  assert(r.status === 'registry_error', '指向软删世界 → registry_error')
  assert(
    r.status === 'registry_error' && r.registryStatus === 'corrupted',
    '按索引损坏处理',
  )
}

section('B7 存档与遗产均有效（primary）→ restored')
{
  useMock()
  seedFullWorld()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'restored', '两数据均为主 key 有效 → 可恢复')
  assert(
    r.status === 'restored' && r.save.data.runId === 'run-test-1',
    '交接存档数据',
  )
  assert(
    r.status === 'restored' && r.legacy.data.totalRuns === 0,
    '交接遗产数据',
  )
  assert(
    r.status === 'restored' &&
      r.chainState.chain === null &&
      r.chainState.stepId === null &&
      r.chainState.depth === 0 &&
      r.ending === null,
    '无事件链、无结局状态正确交接',
  )
  assert(sameDump(before, mock._dump()), '启动读取阶段存储无变化')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '启动读取零写入')
}

section('B8 存档损坏 + 遗产有效 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  mock._setRaw(worldSaveKeys(WID).primary, '{broken-save')
  seedLegacy()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '存档损坏 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('save_corrupted'),
    '原因包含 save_corrupted',
  )
  assert(
    mock._getRaw(worldSaveKeys(WID).primary) === '{broken-save',
    '损坏存档原样保留',
  )
}

section('B9 存档有效 + 遗产损坏 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSave()
  mock._setRaw(worldSaveKeys(WID).legacy, '{broken-legacy')
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产损坏 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_corrupted'),
    '原因包含 legacy_corrupted',
  )
  assert(
    mock._getRaw(worldSaveKeys(WID).legacy) === '{broken-legacy',
    '损坏遗产原样保留',
  )
}

section('B10 存档与遗产均为空 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '两者均空 → 阻止进入')
  assert(
    r.status === 'world_blocked' &&
      r.reasons.includes('save_empty') &&
      r.reasons.includes('legacy_empty'),
    '同时包含 save_empty 与 legacy_empty',
  )
}

section('B11 存档有效 + 遗产为空 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSave()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产为空 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_empty'),
    '原因包含 legacy_empty',
  )
}

section('B12 存档版本不兼容 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  const save = makeValidSave() as unknown as Record<string, unknown>
  save.schemaVersion = 999
  mock._setRaw(worldSaveKeys(WID).primary, JSON.stringify(save))
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '存档不兼容 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('save_incompatible'),
    '原因包含 save_incompatible',
  )
  assert(sameDump(before, mock._dump()), '不兼容存档原始字节保留')
}

section('B13 遗产读取失败 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSave()
  mock.readErrorKeys.add(worldSaveKeys(WID).legacy)
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产读取失败 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_read_error'),
    '原因包含 legacy_read_error',
  )
  assert(sameDump(before, mock._dump()), '读取失败不产生写入或删除')
}

section('B14 索引临时有效 + 数据有效 → 阻断恢复且不提升')
{
  useMock()
  mock._setRaw(WORLD_REGISTRY_TEMP_KEY, JSON.stringify(makeRegistry()))
  seedSave()
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '索引来自临时 key → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('registry_not_primary'),
    '原因包含 registry_not_primary',
  )
  assert(mock._getRaw(WORLD_REGISTRY_PRIMARY_KEY) === null, '未提升索引主 key')
  assert(mock._getRaw(WORLD_REGISTRY_TEMP_KEY) !== null, '索引临时 key 保留')
  assert(sameDump(before, mock._dump()), '启动前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('B15 存档临时有效 + 遗产有效 → 阻断恢复且不提升')
{
  useMock()
  seedRegistry(makeRegistry())
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.primary, '{broken-save')
  mock._setRaw(keys.temp, JSON.stringify(makeValidSave()))
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '临时存档有效但未提升 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('save_not_primary'),
    '原因包含 save_not_primary',
  )
  assert(
    r.status === 'world_blocked' &&
      r.save.status === 'valid' &&
      r.save.source === 'temp' &&
      r.save.needsPromotion,
    '阻断结果保留 temp 来源与未提升标记',
  )
  assert(mock._getRaw(keys.primary) === '{broken-save', '主存档未被覆盖')
  assert(mock._getRaw(keys.temp) !== null, '临时存档未被删除')
  assert(sameDump(before, mock._dump()), '启动前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('B16 索引版本不兼容 → registry_error')
{
  useMock()
  mock._setRaw(
    WORLD_REGISTRY_PRIMARY_KEY,
    JSON.stringify({ schemaVersion: 999, currentWorldId: null, worlds: [] }),
  )
  const r = runWorldBootSync()
  assert(r.status === 'registry_error', '索引不兼容 → registry_error')
  assert(
    r.status === 'registry_error' && r.registryStatus === 'incompatible',
    'registryStatus 为 incompatible',
  )
}

section('B17 索引读取失败 → registry_error')
{
  useMock()
  mock.readErrorKeys.add(WORLD_REGISTRY_PRIMARY_KEY)
  const r = runWorldBootSync()
  assert(r.status === 'registry_error', '索引读取失败 → registry_error')
  assert(
    r.status === 'registry_error' && r.registryStatus === 'read_error',
    'registryStatus 为 read_error',
  )
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '索引读取失败零写入')
}

section('B18 存档读取失败 + 遗产有效 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  seedLegacy()
  mock.readErrorKeys.add(worldSaveKeys(WID).primary)
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '存档读取失败 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('save_read_error'),
    '原因包含 save_read_error',
  )
  assert(sameDump(before, mock._dump()), '读取失败不产生写入或删除')
}

section('B19 存档有效 + 遗产版本不兼容 → world_blocked')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSave()
  mock._setRaw(
    worldSaveKeys(WID).legacy,
    JSON.stringify({ schemaVersion: 999, profile: makeValidLegacy() }),
  )
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产不兼容 → 阻止进入')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_incompatible'),
    '原因包含 legacy_incompatible',
  )
  assert(mock._getRaw(worldSaveKeys(WID).legacy) !== null, '不兼容遗产原样保留')
}

section('B20 存档为空 + 遗产主 key 有效 → new_game（W1-D3-A 规则变更）')
{
  // 规则变更说明：W1-D1 阶段该组合返回 world_blocked；
  // W1-D3-A 起，人生存档为空且当前世界主遗产有效，是唯一允许进入 new_game 的组合。
  useMock()
  seedRegistry(makeRegistry())
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'new_game', '存档为空 + 主遗产有效 → new_game')
  assert(r.status === 'new_game' && r.worldId === WID, '绑定当前世界')
  assert(
    r.status === 'new_game' && r.legacy.source === 'primary',
    '使用主 key 遗产',
  )
  assert(
    r.status === 'new_game' && r.legacy.data.totalRuns === 0,
    '交接当前世界遗产数据',
  )
  assert(sameDump(before, mock._dump()), '启动前后存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('B20b 存档为空 + 遗产仅临时 key 有效 → 阻断且不提升')
{
  useMock()
  seedRegistry(makeRegistry())
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.legacyTemp, legacyEnvelope(makeValidLegacy()))
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '临时遗产 → 阻断新生命')
  assert(
    r.status === 'world_blocked' &&
      r.reasons.includes('legacy_temp_not_promoted'),
    '原因包含 legacy_temp_not_promoted',
  )
  assert(mock._getRaw(keys.legacy) === null, '未把临时遗产提升为主 key')
  assert(mock._getRaw(keys.legacyTemp) !== null, '临时遗产未被删除')
  assert(sameDump(before, mock._dump()), '存储完全一致')
}

section('B20c 存档为空 + 遗产为空 → 阻断')
{
  useMock()
  seedRegistry(makeRegistry())
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产为空 → 阻断')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_empty'),
    '原因包含 legacy_empty',
  )
}

section('B20d 存档为空 + 遗产损坏 → 阻断')
{
  useMock()
  seedRegistry(makeRegistry())
  mock._setRaw(worldSaveKeys(WID).legacy, '{broken-legacy')
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产损坏 → 阻断')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_corrupted'),
    '原因包含 legacy_corrupted',
  )
}

section('B20e 存档为空 + 遗产不兼容 → 阻断')
{
  useMock()
  seedRegistry(makeRegistry())
  mock._setRaw(
    worldSaveKeys(WID).legacy,
    JSON.stringify({ schemaVersion: 999, profile: makeValidLegacy() }),
  )
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产不兼容 → 阻断')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_incompatible'),
    '原因包含 legacy_incompatible',
  )
}

section('B20f 存档为空 + 遗产读取失败 → 阻断')
{
  useMock()
  seedRegistry(makeRegistry())
  mock.readErrorKeys.add(worldSaveKeys(WID).legacy)
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '遗产读取失败 → 阻断')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_read_error'),
    '原因包含 legacy_read_error',
  )
}

// ========================================================================
// 二-2、W1-D3-B2：已有世界恢复准入
// ========================================================================

function makeSaveWith(overrides: Partial<GameSave>): GameSave {
  return { ...(makeValidSave() as unknown as Record<string, unknown>), ...overrides } as unknown as GameSave
}

function seedSaveWith(overrides: Partial<GameSave>): void {
  seedSave(makeSaveWith(overrides))
}

const VALID_CHAIN = EVENT_CHAINS['boardgame_dm']
const SECOND_STEP_ID = VALID_CHAIN.steps[1].stepId
const VALID_ENDING_ID = ENDINGS[0].id

section('B21 已结算 runId → 阻断恢复且保留数据')
{
  useMock()
  const legacy = makeValidLegacy()
  legacy.settledRunIds = ['run-test-1']
  seedRegistry(makeRegistry())
  seedSave()
  seedLegacy(legacy)
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '已结算局 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('save_already_settled'),
    '原因包含 save_already_settled',
  )
  assert(sameDump(before, mock._dump()), '存档 / 遗产 / 索引原始字节完全保留')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('B22 结局 id 无法解析 → 阻断恢复且不清空')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSaveWith({ endingId: 'ending-not-exist' })
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '未知结局 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('ending_missing'),
    '原因包含 ending_missing',
  )
  assert(sameDump(before, mock._dump()), '原始存档未被清空或改写')
}

section('B23 事件链配置不存在 → 阻断恢复')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSaveWith({
    eventChain: { chainId: 'chain-not-exist', stepId: 'start', stepDepth: 0 },
  })
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '未知事件链 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('event_chain_invalid'),
    '原因包含 event_chain_invalid',
  )
  assert(sameDump(before, mock._dump()), '原始存档未被清空或改写')
}

section('B24 事件链步骤不存在 → 阻断恢复')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSaveWith({
    eventChain: { chainId: 'boardgame_dm', stepId: 'no-such-step', stepDepth: 1 },
  })
  seedLegacy()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '步骤不存在 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('event_chain_invalid'),
    '原因包含 event_chain_invalid',
  )
}

section('B25 事件链 stepDepth 与定义不一致 → 阻断恢复')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSaveWith({
    eventChain: { chainId: 'boardgame_dm', stepId: SECOND_STEP_ID, stepDepth: 0 },
  })
  seedLegacy()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '深度不一致 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('event_chain_invalid'),
    '原因包含 event_chain_invalid',
  )
}

section('B26 合法事件链与结局 → restored 并交接对象')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSaveWith({
    eventChain: {
      chainId: 'boardgame_dm',
      stepId: SECOND_STEP_ID,
      stepDepth: 1,
    },
    endingId: VALID_ENDING_ID,
  })
  seedLegacy()
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'restored', '合法事件链与结局 → restored')
  assert(
    r.status === 'restored' &&
      r.chainState.chain?.id === 'boardgame_dm' &&
      r.chainState.stepId === SECOND_STEP_ID &&
      r.chainState.depth === 1,
    '交接已校验的事件链进度',
  )
  assert(
    r.status === 'restored' && r.ending?.id === VALID_ENDING_ID,
    '交接结局对象',
  )
  assert(sameDump(before, mock._dump()), '恢复判定不产生任何写入')
}

section('B27 遗产临时有效 + 存档主有效 → 阻断恢复且不提升')
{
  useMock()
  seedRegistry(makeRegistry())
  seedSave()
  const keys = worldSaveKeys(WID)
  mock._setRaw(keys.legacy, '{broken-legacy')
  mock._setRaw(keys.legacyTemp, legacyEnvelope(makeValidLegacy()))
  const before = mock._dump()
  const r = runWorldBootSync()
  assert(r.status === 'world_blocked', '临时遗产 → 阻断恢复')
  assert(
    r.status === 'world_blocked' && r.reasons.includes('legacy_not_primary'),
    '原因包含 legacy_not_primary',
  )
  assert(mock._getRaw(keys.legacy) === '{broken-legacy', '主遗产未被覆盖')
  assert(mock._getRaw(keys.legacyTemp) !== null, '临时遗产未被删除')
  assert(sameDump(before, mock._dump()), '存储完全一致')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
}

section('B28 事件链内部悬空 nextStepId → 阻断恢复')
{
  useMock()
  const DANGLE_CHAIN_ID = '__d3b2_test_dangling_chain__'
  const DANGLE_STEP_ID = '__d3b2_dangling_step__'
  const testChain: EventChain = {
    id: DANGLE_CHAIN_ID,
    title: '测试悬空链',
    icon: '🧪',
    maxDepth: 1,
    steps: [
      {
        stepId: 'start',
        title: '起点',
        text: '测试用起点步骤',
        options: [{ text: '指向不存在的步骤', nextStepId: DANGLE_STEP_ID }],
      },
    ],
  }

  // 仅在本次测试期间注册异常链，结束后清理，不污染正式配置
  EVENT_CHAINS[DANGLE_CHAIN_ID] = testChain
  try {
    seedRegistry(makeRegistry())
    seedSaveWith({
      eventChain: {
        chainId: DANGLE_CHAIN_ID,
        stepId: DANGLE_STEP_ID,
        stepDepth: 1,
      },
    })
    seedLegacy()
    const before = mock._dump()
    const r = runWorldBootSync()
    assert(r.status === 'world_blocked', '悬空 nextStepId → 阻断恢复')
    assert(
      r.status === 'world_blocked' && r.reasons.includes('event_chain_invalid'),
      '原因包含 event_chain_invalid',
    )
    assert(sameDump(before, mock._dump()), '存档 / 遗产 / 索引原始字节完全不变')
    assert(mock.writeCalls === 0 && mock.removeCalls === 0, '零写入、零删除')
  } finally {
    delete EVENT_CHAINS[DANGLE_CHAIN_ID]
  }
  assert(
    EVENT_CHAINS[DANGLE_CHAIN_ID] === undefined,
    '测试专用异常链已清理，未污染正式配置',
  )
}
// ========================================================================
// 三、单飞 / 并发 / 重复挂载
// ========================================================================

section('C1 同步重复调用复用同一结果')
{
  useMock()
  seedFullWorld()
  const r1 = runWorldBootSync()
  const r2 = runWorldBootSync()
  assert(r1 === r2, '两次同步启动返回同一对象')
  assert(r1.status === 'restored', '结果仍为可恢复状态')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '重复调用不产生写入')
}

section('C2 异步并发共享 in-flight 结果')
{
  useMock()
  seedFullWorld()
  const [r1, r2] = await Promise.all([runWorldBoot(), runWorldBoot()])
  assert(r1 === r2, '并发启动返回同一结果对象')
  assert(r1.status === 'restored', '并发结果仍为可恢复状态')
}

section('C3 reset 后可按新数据重新解析')
{
  useMock()
  seedFullWorld()
  const r1 = runWorldBootSync()
  // 模拟新一轮启动：清空索引并重置缓存
  mock._setRaw(WORLD_REGISTRY_PRIMARY_KEY, '')
  mock.removeItem(WORLD_REGISTRY_PRIMARY_KEY)
  resetWorldBoot()
  const r2 = runWorldBootSync()
  assert(r1 !== r2, 'reset 后不复用旧结果')
  assert(r2.status === 'no_world', '按新的空索引解析为 no_world')
}

section('C4 StrictMode 式重复挂载不触发重复写入')
{
  useMock()
  seedFullWorld()
  const r1 = runWorldBootSync()
  const r2 = runWorldBootSync()
  const r3 = runWorldBootSync()
  assert(r1 === r2 && r2 === r3, '三次调用共享同一结果')
  assert(mock.writeCalls === 0 && mock.removeCalls === 0, '无任何写入或删除')
}

// ========================================================================
// 汇总
// ========================================================================

console.log(`\n=== worldBootSelfTest 结果：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
