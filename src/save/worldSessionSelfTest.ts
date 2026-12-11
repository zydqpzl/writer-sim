/**
 * 多世界存档底座 · 会话身份与世界隔离自测（W1-D3-A）
 *
 *  用法：npx tsx src/save/worldSessionSelfTest.ts
 *
 * 覆盖：
 * - `{ worldId, sessionId, runId }` 一致性判断的边界；
 * - 旧会话请求在新会话下被判定为不一致；
 * - 身份校验失败时调用方不产生存储写入；
 * - 自动存档/重开/结算使用的世界存档与遗产接口只命中目标世界；
 * - 旧全局 key 在世界写入/删除路径中保持零改动。
 */

import {
  OLD_SAVE_PRIMARY_KEY,
  OLD_SAVE_TEMP_KEY,
  OLD_LEGACY_KEY,
  worldSaveKeys,
  writeWorldSave,
  deleteWorldSave,
  writeWorldLegacy,
} from './index'
import type { GameSave } from './saveTypes'
import type { LegacyProfile } from '../data/legacy'
import {
  createSessionId,
  isSameSaveIdentity,
} from './worldSession'
import type { SaveRequestIdentity } from './worldSession'

// ========================================================================
// MockLocalStorage
// ========================================================================

class MockStorage implements Storage {
  private store = new Map<string, string>()
  writeCalls = 0
  removeCalls = 0

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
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

const WID_A = 'w-session-a'
const WID_B = 'w-session-b'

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

function makeValidSave(runId: string): GameSave {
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

function makeValidLegacy(totalRuns = 0): LegacyProfile {
  return {
    totalLegacyPoints: 0,
    unlockedEndingIds: [],
    unlockedIdentityIds: ['default'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: [],
    totalRuns,
    settledRunIds: [],
  }
}

/** 复刻 useGame 写入前的身份保护：不一致直接丢弃，不触碰存储 */
function guardedWrite(
  request: SaveRequestIdentity | null,
  current: SaveRequestIdentity | null,
  save: GameSave,
): boolean {
  if (!isSameSaveIdentity(request, current)) return false
  return writeWorldSave(request!.worldId, save).status === 'success'
}

// ========================================================================
// 一、身份一致性
// ========================================================================

section('I1 身份一致')
{
  const a: SaveRequestIdentity = {
    worldId: WID_A,
    sessionId: 's-a',
    runId: 'run-a',
  }
  assert(isSameSaveIdentity(a, { ...a }) === true, '三字段一致 → true')
  assert(
    isSameSaveIdentity(a, { ...a, sessionId: 's-b' }) === false,
    'sessionId 不一致 → false',
  )
  assert(
    isSameSaveIdentity(a, { ...a, worldId: WID_B }) === false,
    'worldId 不一致 → false',
  )
  assert(
    isSameSaveIdentity(a, { ...a, runId: 'run-b' }) === false,
    'runId 不一致 → false',
  )
  assert(isSameSaveIdentity(a, null) === false, '当前身份为 null → false')
  assert(isSameSaveIdentity(null, a) === false, '请求身份为 null → false')
  assert(isSameSaveIdentity(null, null) === false, '双 null → false')
}

section('I2 sessionId 生成')
{
  const a = createSessionId()
  const b = createSessionId()
  assert(typeof a === 'string' && a.length > 0, '生成非空字符串')
  assert(a !== b, '连续生成不相同')
}

// ========================================================================
// 二、世界隔离：存档写入 / 删除
// ========================================================================

section('W1 写入世界 A 不影响世界 B 与旧全局 key')
{
  useMock()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, 'OLD_PRIMARY')
  mock._setRaw(OLD_SAVE_TEMP_KEY, 'OLD_TEMP')
  mock._setRaw(OLD_LEGACY_KEY, 'OLD_LEGACY')

  const keysA = worldSaveKeys(WID_A)
  const keysB = worldSaveKeys(WID_B)

  const rB = writeWorldSave(WID_B, makeValidSave('run-b'))
  const bPrimaryBefore = mock._getRaw(keysB.primary)
  assert(rB.status === 'success', '先写入世界 B 存档成功')

  const rA = writeWorldSave(WID_A, makeValidSave('run-a'))
  assert(rA.status === 'success', '写入世界 A 存档成功')
  assert(mock._getRaw(keysA.primary) !== null, '世界 A 主存档存在')
  assert(
    mock._getRaw(keysB.primary) === bPrimaryBefore,
    '世界 B 主存档内容未被改动',
  )
  assert(mock._getRaw(OLD_SAVE_PRIMARY_KEY) === 'OLD_PRIMARY', '旧主存档 key 未变')
  assert(mock._getRaw(OLD_SAVE_TEMP_KEY) === 'OLD_TEMP', '旧临时存档 key 未变')
  assert(mock._getRaw(OLD_LEGACY_KEY) === 'OLD_LEGACY', '旧遗产 key 未变')
}

section('W2 删除世界 A 存档不影响世界 B 与旧全局 key')
{
  useMock()
  mock._setRaw(OLD_SAVE_PRIMARY_KEY, 'OLD_PRIMARY')
  mock._setRaw(OLD_SAVE_TEMP_KEY, 'OLD_TEMP')
  const keysA = worldSaveKeys(WID_A)
  const keysB = worldSaveKeys(WID_B)
  writeWorldSave(WID_A, makeValidSave('run-a'))
  writeWorldSave(WID_B, makeValidSave('run-b'))
  const bPrimary = mock._getRaw(keysB.primary)
  const bTemp = mock._getRaw(keysB.temp)

  const del = deleteWorldSave(WID_A)
  assert(del.status === 'success', '删除世界 A 存档成功')
  assert(mock._getRaw(keysA.primary) === null, '世界 A 主存档已删除')
  assert(mock._getRaw(keysA.temp) === null, '世界 A 临时存档已删除')
  assert(mock._getRaw(keysB.primary) === bPrimary, '世界 B 主存档保留')
  assert(mock._getRaw(keysB.temp) === bTemp, '世界 B 临时存档保留')
  assert(mock._getRaw(OLD_SAVE_PRIMARY_KEY) === 'OLD_PRIMARY', '旧主存档 key 未删除')
  assert(mock._getRaw(OLD_SAVE_TEMP_KEY) === 'OLD_TEMP', '旧临时存档 key 未删除')
}

// ========================================================================
// 三、世界隔离：遗产写入
// ========================================================================

section('L1 写入世界 A 遗产不影响世界 B 遗产与旧全局遗产 key')
{
  useMock()
  mock._setRaw(OLD_LEGACY_KEY, 'OLD_LEGACY')
  const keysA = worldSaveKeys(WID_A)
  const keysB = worldSaveKeys(WID_B)
  const legacyB = { schemaVersion: 1, profile: makeValidLegacy(7) }
  mock._setRaw(keysB.legacy, JSON.stringify(legacyB))
  const bBefore = mock._getRaw(keysB.legacy)

  const r = writeWorldLegacy(WID_A, makeValidLegacy(3))
  assert(r.status === 'success', '写入世界 A 遗产成功')
  assert(mock._getRaw(keysA.legacy) !== null, '世界 A 遗产存在')
  assert(mock._getRaw(keysB.legacy) === bBefore, '世界 B 遗产未被改动')
  assert(mock._getRaw(OLD_LEGACY_KEY) === 'OLD_LEGACY', '旧全局遗产 key 未变')
}

// ========================================================================
// 四、会话隔离：旧请求不写入新会话
// ========================================================================

section('S1 旧会话请求在新会话下被丢弃且零写入')
{
  useMock()
  const keysA = worldSaveKeys(WID_A)
  const keysB = worldSaveKeys(WID_B)
  writeWorldSave(WID_B, makeValidSave('run-b'))
  const bBefore = mock._getRaw(keysB.primary)

  const oldRequest: SaveRequestIdentity = {
    worldId: WID_A,
    sessionId: 'session-old',
    runId: 'run-a',
  }
  const currentB: SaveRequestIdentity = {
    worldId: WID_B,
    sessionId: 'session-new',
    runId: 'run-b',
  }
  const wrote = guardedWrite(oldRequest, currentB, makeValidSave('run-a'))
  assert(wrote === false, '旧会话请求被拒绝')
  assert(mock._getRaw(keysA.primary) === null, '未写入旧会话所属世界')
  assert(mock._getRaw(keysB.primary) === bBefore, '未写入当前世界')
}

section('S2 同世界旧 runId 请求被丢弃')
{
  useMock()
  const keysA = worldSaveKeys(WID_A)
  const wrote = guardedWrite(
    { worldId: WID_A, sessionId: 'session-2', runId: 'run-old' },
    { worldId: WID_A, sessionId: 'session-2', runId: 'run-new' },
    makeValidSave('run-old'),
  )
  assert(wrote === false, '旧 runId 请求被拒绝')
  assert(mock._getRaw(keysA.primary) === null, '身份失败不触发存储写入')
}

section('S3 世界 A 请求不能写入世界 B')
{
  useMock()
  const keysB = worldSaveKeys(WID_B)
  const wrote = guardedWrite(
    { worldId: WID_A, sessionId: 'session-a', runId: 'run-a' },
    { worldId: WID_B, sessionId: 'session-b', runId: 'run-b' },
    makeValidSave('run-a'),
  )
  assert(wrote === false, '跨世界请求被拒绝')
  assert(mock._getRaw(keysB.primary) === null, '世界 B 未被写入')
}

section('S4 身份一致的请求正常写入当前世界')
{
  useMock()
  const keysA = worldSaveKeys(WID_A)
  const identity: SaveRequestIdentity = {
    worldId: WID_A,
    sessionId: 'session-a',
    runId: 'run-a',
  }
  const wrote = guardedWrite(identity, { ...identity }, makeValidSave('run-a'))
  assert(wrote === true, '身份一致 → 写入成功')
  assert(mock._getRaw(keysA.primary) !== null, '当前世界主存档存在')
}

// ========================================================================
// 汇总
// ========================================================================

console.log(`\n=== worldSessionSelfTest 结果：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
