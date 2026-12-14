/**
 * P3-B1-A：NPC、传闻及互动实体 ID 稳定性专项自测
 *
 * 运行：npx tsx src/engine/platformIdSelfTest.ts
 */

import {
  createPlatformEntityIdAllocator,
  generateInitialNpcs,
  generateNPC,
  processNPCInteractions,
  simulatePlatformDaily,
} from './platformEngine'
import type {
  Leaderboard,
  NPCCreator,
  NPCInteraction,
  PlatformRumor,
} from '../types/platform'
import type { WriterProject } from '../types/career'
import type { GameSave } from '../save/saveTypes'
import {
  LEGACY_SAVE_SCHEMA_VERSION,
  SAVE_KEY_PRIMARY,
  SAVE_KEY_TEMP,
  SAVE_SCHEMA_VERSION,
} from '../save/saveTypes'
import { deserializeSave, serializeSave } from '../save/saveSerializer'
import { loadSave, writeSave } from '../save/saveStorage'
import { loadWorldSave, writeWorldSave } from '../save/worldSaveStorage'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'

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

function sameIds(actual: string[], expected: string[]): boolean {
  return JSON.stringify(actual) === JSON.stringify(expected)
}

function createSeededRandom(seed: number): () => number {
  let value = seed >>> 0
  return () => {
    value = (value + 0x6d2b79f5) | 0
    let t = value
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 当前引擎的少数风格分支仍直接读取 Math.random，因此同步替换以保证可复现。 */
function withSeededRandom<T>(seed: number, run: (rng: () => number) => T): T {
  const original = Math.random
  const rng = createSeededRandom(seed)
  Math.random = rng
  try {
    return run(rng)
  } finally {
    Math.random = original
  }
}

function withConstantRandom<T>(value: number, run: (rng: () => number) => T): T {
  const original = Math.random
  const rng = () => value
  Math.random = rng
  try {
    return run(rng)
  } finally {
    Math.random = original
  }
}

function makeStableInitialNpcs(): NPCCreator[] {
  return withSeededRandom(100, (rng) => generateInitialNpcs(4, rng)).map((npc) => ({
    ...npc,
    style: 'SPEED_RUN',
    status: 'ACTIVE',
    wordCount: 10_000,
    hype: 50,
    bookAgeDays: 1,
  }))
}

function makeSave(npcs: NPCCreator[] = makeStableInitialNpcs()): GameSave {
  const { save } = buildNewRunSnapshot(
    createDefaultLegacyProfile(),
    { profession: 'WRITER' },
    1,
  )
  save.state.platformEcosystem = {
    ...save.state.platformEcosystem,
    npcs,
    leaderboards: [],
    rumors: [],
    interactions: [],
    memeTrends: [],
  }
  return save
}

function makePlayerProject(): WriterProject {
  return {
    id: 'player-book',
    title: '玩家测试作品',
    platformId: 'ZHONGDIAN',
    stage: 'SERIALIZING',
    quality: 95,
    commerciality: 95,
    memeValue: 0,
    readerRetention: 0.9,
    wordCount: 100_000,
    dayCreated: 1,
    metrics: { currentHype: 95 },
  } as WriterProject
}

function makePlayerLeaderboard(): Leaderboard {
  return {
    platformId: 'ZHONGDIAN',
    boardType: 'NEW_BOOK',
    updatedDay: 2,
    entries: [
      {
        type: 'player',
        id: 'player-book',
        rank: 1,
        score: 999,
        title: '玩家测试作品',
        author: '你',
      },
    ],
  }
}

function applyDailyResult(save: GameSave, result: ReturnType<typeof simulatePlatformDaily>): GameSave {
  save.state.platformEcosystem = {
    npcs: result.updatedNpcs,
    leaderboards: result.updatedLeaderboards,
    rumors: [...save.state.platformEcosystem.rumors, ...result.rumors].slice(-20),
    interactions: [
      ...save.state.platformEcosystem.interactions,
      ...result.interactions,
    ].slice(-30),
    memeTrends: result.memeTrends,
  }
  return save
}

function markActiveForRespawn(save: GameSave, count = 1): void {
  let remaining = count
  save.state.platformEcosystem.npcs = save.state.platformEcosystem.npcs.map((npc) => {
    if (remaining > 0 && npc.platformId === 'ZHONGDIAN' && npc.status === 'ACTIVE') {
      remaining--
      return { ...npc, status: 'ABANDONED' }
    }
    return npc
  })
  if (remaining !== 0) throw new Error('测试夹具缺少可补位的活跃 NPC')
}

class MemoryStorage implements Storage {
  private store = new Map<string, string>()

  get length(): number {
    return this.store.size
  }

  clear(): void {
    this.store.clear()
  }

  getItem(key: string): string | null {
    return this.store.get(key) ?? null
  }

  key(index: number): string | null {
    return [...this.store.keys()][index] ?? null
  }

  removeItem(key: string): void {
    this.store.delete(key)
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value)
  }
}

const memoryStorage = new MemoryStorage()
;(globalThis as any).window = { localStorage: memoryStorage }
;(globalThis as any).localStorage = memoryStorage

// ============================================================================
// A. ID 生成
// ============================================================================
section('A. ID 生成')

const initialNpcs = makeStableInitialNpcs()
assert(
  initialNpcs.length === 20 && new Set(initialNpcs.map((npc) => npc.id)).size === 20,
  'A1 新游戏初始化 20 名 NPC 的 ID 互不重复',
)

{
  const restored = makeStableInitialNpcs()
  restored[0] = { ...restored[0], status: 'ABANDONED' }
  const result = withSeededRandom(101, (rng) =>
    simulatePlatformDaily(restored, undefined, [], [], 2, rng),
  )
  const newNpcs = result.updatedNpcs.filter((npc) => !restored.some((old) => old.id === npc.id))
  assert(
    result.updatedNpcs.length === 21 &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === 21 &&
      sameIds(newNpcs.map((npc) => npc.id), ['npc_21']),
    'A2 恢复 npc_1 至 npc_20 后补位从 npc_21 开始且不重复',
  )
}

{
  const allocate = createPlatformEntityIdAllocator('npc', ['npc_1', 'npc_3', 'npc_20'])
  assert(
    sameIds([allocate(), allocate(), allocate()], ['npc_21', 'npc_22', 'npc_23']),
    'A3 编号存在缺口时不覆盖既有 ID',
  )
}

{
  const allocate = createPlatformEntityIdAllocator('npc', ['npc_2', 'npc_4'])
  const generated = withSeededRandom(102, (rng) => [
    generateNPC('ZHONGDIAN', allocate, rng),
    generateNPC('ZHONGDIAN', allocate, rng),
    generateNPC('ZHONGDIAN', allocate, rng),
  ])
  assert(
    sameIds(generated.map((npc) => npc.id), ['npc_5', 'npc_6', 'npc_7']),
    'A4 同批次连续生成多名 NPC 时 ID 唯一',
  )
}

{
  const restored = makeStableInitialNpcs()
  let markedKuaiyue = false
  restored[0] = { ...restored[0], status: 'ABANDONED' }
  for (let i = 1; i < restored.length; i++) {
    if (!markedKuaiyue && restored[i].platformId === 'KUAIYUE') {
      restored[i] = { ...restored[i], status: 'ABANDONED' }
      markedKuaiyue = true
    }
  }
  const result = withSeededRandom(103, (rng) =>
    simulatePlatformDaily(restored, undefined, [], [], 2, rng),
  )
  const newNpcs = result.updatedNpcs.filter((npc) => !restored.some((old) => old.id === npc.id))
  assert(
    newNpcs.length === 2 &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === result.updatedNpcs.length &&
      new Set(newNpcs.map((npc) => npc.platformId)).size === 2,
    'A5 多平台同次补位不会出现跨平台 ID 重复',
  )
}

{
  const allocate = createPlatformEntityIdAllocator('npc', [
    'legacy-author',
    'npc_0',
    'npc_0007',
    'npc_2',
  ])
  assert(
    sameIds([allocate(), allocate()], ['npc_3', 'npc_4']),
    'A6 非标准旧 ID 被保留且不会导致生成器异常',
  )
}

{
  const maximum = 900719925474099312345678901234567890n
  const allocate = createPlatformEntityIdAllocator('npc', [`npc_${maximum}`])
  assert(
    sameIds(
      [allocate(), allocate()],
      [`npc_${maximum + 1n}`, `npc_${maximum + 2n}`],
    ),
    'A7 超大编号使用 BigInt 递增，无精度碰撞或无限循环',
  )
}

{
  memoryStorage.clear()
  let save = makeSave()
  const newIds: string[] = []
  let allRestoresValid = true
  for (let cycle = 0; cycle < 5; cycle++) {
    markActiveForRespawn(save)
    if (writeSave(save).status !== 'success') allRestoresValid = false
    const restored = loadSave()
    if (restored.status !== 'valid') {
      allRestoresValid = false
      break
    }
    const result = withSeededRandom(200 + cycle, (rng) =>
      simulatePlatformDaily(
        restored.data.state.platformEcosystem.npcs,
        undefined,
        [],
        restored.data.state.platformEcosystem.memeTrends,
        2 + cycle,
        rng,
        {
          interactions: restored.data.state.platformEcosystem.interactions,
          rumors: restored.data.state.platformEcosystem.rumors,
        },
      ),
    )
    newIds.push(
      ...result.updatedNpcs
        .filter((npc) => !restored.data.state.platformEcosystem.npcs.some((old) => old.id === npc.id))
        .map((npc) => npc.id),
    )
    save = applyDailyResult(restored.data, result)
  }
  assert(
    allRestoresValid &&
      sameIds(newIds, ['npc_21', 'npc_22', 'npc_23', 'npc_24', 'npc_25']) &&
      new Set(save.state.platformEcosystem.npcs.map((npc) => npc.id)).size ===
        save.state.platformEcosystem.npcs.length,
    'A8 连续五次真实保存及主存档恢复后 ID 稳定递增',
  )

  markActiveForRespawn(save)
  memoryStorage.setItem(SAVE_KEY_PRIMARY, '{broken')
  memoryStorage.setItem(SAVE_KEY_TEMP, serializeSave(save))
  const tempRestored = loadSave()
  const tempResult = tempRestored.status === 'valid'
    ? withSeededRandom(206, (rng) =>
        simulatePlatformDaily(
          tempRestored.data.state.platformEcosystem.npcs,
          undefined,
          [],
          [],
          7,
          rng,
        ),
      )
    : null
  assert(
    tempRestored.status === 'valid' &&
      tempResult !== null &&
      tempResult.updatedNpcs.some((npc) => npc.id === 'npc_26') &&
      new Set(tempResult.updatedNpcs.map((npc) => npc.id)).size === tempResult.updatedNpcs.length,
    'A8b 临时备份恢复后从当前最大编号继续分配',
  )
}

// ============================================================================
// B. 已有身份保护
// ============================================================================
section('B. 已有身份保护')

{
  const before = makeStableInitialNpcs()
  const result = withSeededRandom(300, (rng) =>
    simulatePlatformDaily(before, undefined, [], [], 2, rng),
  )
  assert(
    sameIds(result.updatedNpcs.map((npc) => npc.id), before.map((npc) => npc.id)),
    'B9 已存在唯一 ID 的 NPC 编号保持不变',
  )
}

{
  const npcs = makeStableInitialNpcs()
  npcs[0] = { ...npcs[0], name: '同名作者' }
  npcs[1] = { ...npcs[1], name: '同名作者' }
  const result = withSeededRandom(301, (rng) =>
    simulatePlatformDaily(npcs, undefined, [], [], 2, rng),
  )
  assert(
    result.updatedNpcs.filter((npc) => npc.name === '同名作者').length === 2 &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === 20,
    'B10 重名作者不会被误认成同一作者',
  )
}

{
  const npcs = makeStableInitialNpcs()
  npcs[0] = { ...npcs[0], currentBookTitle: '同名作品' }
  npcs[1] = { ...npcs[1], currentBookTitle: '同名作品' }
  const result = withSeededRandom(302, (rng) =>
    simulatePlatformDaily(npcs, undefined, [], [], 2, rng),
  )
  assert(
    result.updatedNpcs.filter((npc) => npc.currentBookTitle === '同名作品').length === 2 &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === 20,
    'B11 同名作品不会造成 NPC 身份混淆',
  )
}

{
  const npcs = makeStableInitialNpcs().slice(0, 2)
  npcs[0] = { ...npcs[0], id: 'npc_unique_target', relationship: 0, hasMetPlayer: false }
  npcs[1] = { ...npcs[1], id: 'npc_unique_other', relationship: 50, hasMetPlayer: true }
  const allocate = createPlatformEntityIdAllocator('interaction', ['interaction_4'])
  const result = withSeededRandom(303, (rng) =>
    processNPCInteractions(
      makePlayerProject(),
      npcs,
      [makePlayerLeaderboard()],
      2,
      allocate,
      rng,
    ),
  )
  const target = result.updatedNpcs.find((npc) => npc.id === 'npc_unique_target')
  const other = result.updatedNpcs.find((npc) => npc.id === 'npc_unique_other')
  assert(
    result.interactions.length === 1 &&
      result.interactions[0].id === 'interaction_5' &&
      target?.hasMetPlayer === true &&
      target.relationship !== 0 &&
      other?.hasMetPlayer === true &&
      other.relationship === 50,
    'B12 互动只更新实际目标 NPC，并使用未占用的互动 ID',
  )
}

{
  const first = makeStableInitialNpcs()[0]
  const duplicateNpcs = [
    { ...first, id: 'npc_duplicate', name: '重复甲', relationship: 0, hasMetPlayer: false },
    { ...first, id: 'npc_duplicate', name: '重复乙', relationship: 40, hasMetPlayer: false },
  ]
  const before = JSON.stringify(duplicateNpcs)
  const result = withConstantRandom(0, (rng) =>
    processNPCInteractions(
      makePlayerProject(),
      duplicateNpcs,
      [makePlayerLeaderboard()],
      2,
      createPlatformEntityIdAllocator('interaction', []),
      rng,
    ),
  )
  const duplicateSave = makeSave(duplicateNpcs)
  const restored = deserializeSave(serializeSave(duplicateSave))
  assert(
    result.interactions.length === 0 &&
      result.updatedNpcs.length === 2 &&
      JSON.stringify(result.updatedNpcs) === before &&
      restored.status === 'valid',
    'B13 重复 ID 旧档不删除、不合并、不批量改关系，也不误判整档损坏',
  )
}

// ============================================================================
// C. 传闻及互动
// ============================================================================
section('C. 传闻及互动')

const retainedInteractions: NPCInteraction[] = [
  {
    id: 'interaction_2',
    day: 1,
    platformId: 'ZHONGDIAN',
    npcId: 'npc_1',
    npcName: '旧作者',
    type: 'PRAISE',
    text: '旧互动',
  },
]
const retainedRumors: PlatformRumor[] = [
  { id: 'rumor_4', day: 1, platformId: 'ZHONGDIAN', text: '旧传闻', involvesPlayer: false },
]
const restoredRecordSave = makeSave()
restoredRecordSave.state.platformEcosystem.interactions = [...retainedInteractions]
restoredRecordSave.state.platformEcosystem.rumors = [...retainedRumors]
const restoredRecords = deserializeSave(serializeSave(restoredRecordSave))
const recordResult = restoredRecords.status === 'valid'
  ? withConstantRandom(0.9, (rng) =>
      simulatePlatformDaily(
        restoredRecords.data.state.platformEcosystem.npcs,
        makePlayerProject(),
        [],
        [],
        2,
        rng,
        {
          interactions: restoredRecords.data.state.platformEcosystem.interactions,
          rumors: restoredRecords.data.state.platformEcosystem.rumors,
        },
      ),
    )
  : null

assert(
  recordResult !== null &&
    recordResult.interactions.length === 2 &&
    recordResult.rumors.length === 2 &&
    [...recordResult.interactions, ...recordResult.rumors].every(
      (record) =>
        ![...retainedInteractions, ...retainedRumors].some((old) => old.id === record.id),
    ),
  'C14 恢复保留记录后，新传闻及互动 ID 不与旧记录冲突',
)
assert(
  recordResult !== null &&
    sameIds(recordResult.interactions.map((record) => record.id), ['interaction_3', 'interaction_4']) &&
    sameIds(recordResult.rumors.map((record) => record.id), ['rumor_5', 'rumor_6']),
  'C15 同批次传闻和互动编号各自唯一且连续',
)

// ============================================================================
// D. 实际恢复场景（真实浏览器刷新见 tests/platform-id-stability.spec.ts）
// ============================================================================
section('D. 实际恢复场景')

{
  memoryStorage.clear()
  const worldA = makeSave()
  markActiveForRespawn(worldA)
  const worldB = makeSave()
  markActiveForRespawn(worldB, 2)
  const writesValid =
    writeWorldSave('world-id-a', worldA).status === 'success' &&
    writeWorldSave('world-id-b', worldB).status === 'success'

  const loadedA = loadWorldSave('world-id-a')
  const resultA = loadedA.status === 'valid'
    ? withSeededRandom(400, (rng) =>
        simulatePlatformDaily(loadedA.data.state.platformEcosystem.npcs, undefined, [], [], 2, rng),
      )
    : null
  if (loadedA.status === 'valid' && resultA) {
    writeWorldSave('world-id-a', applyDailyResult(loadedA.data, resultA))
  }

  const loadedB = loadWorldSave('world-id-b')
  const resultB = loadedB.status === 'valid'
    ? withSeededRandom(401, (rng) =>
        simulatePlatformDaily(loadedB.data.state.platformEcosystem.npcs, undefined, [], [], 2, rng),
      )
    : null

  const loadedAAgain = loadWorldSave('world-id-a')
  if (loadedAAgain.status === 'valid') markActiveForRespawn(loadedAAgain.data)
  const resultAAgain = loadedAAgain.status === 'valid'
    ? withSeededRandom(402, (rng) =>
        simulatePlatformDaily(
          loadedAAgain.data.state.platformEcosystem.npcs,
          undefined,
          [],
          [],
          3,
          rng,
          {
            interactions: loadedAAgain.data.state.platformEcosystem.interactions,
            rumors: loadedAAgain.data.state.platformEcosystem.rumors,
          },
        ),
      )
    : null

  const newIdsA = resultA?.updatedNpcs
    .filter((npc) => !worldA.state.platformEcosystem.npcs.some((old) => old.id === npc.id))
    .map((npc) => npc.id)
  const newIdsB = resultB?.updatedNpcs
    .filter((npc) => !worldB.state.platformEcosystem.npcs.some((old) => old.id === npc.id))
    .map((npc) => npc.id)
  const newIdsAAgain = resultAAgain && loadedAAgain.status === 'valid'
    ? resultAAgain.updatedNpcs
        .filter((npc) => !loadedAAgain.data.state.platformEcosystem.npcs.some((old) => old.id === npc.id))
        .map((npc) => npc.id)
    : []
  assert(
    writesValid &&
      sameIds(newIdsA ?? [], ['npc_21']) &&
      sameIds(newIdsB ?? [], ['npc_21', 'npc_22']) &&
      sameIds(newIdsAAgain, ['npc_22']),
    'D17 多世界 A→B→A 恢复后，各世界按自身生态独立分配 ID',
  )
}

function makeLegacySave(): GameSave {
  const save = makeSave()
  save.schemaVersion = LEGACY_SAVE_SCHEMA_VERSION
  delete (save.state.writerCareerProfile.platformCareer as any).HEIMAO
  delete (save.state.yearStartSnapshot.writerCareerProfile.platformCareer as any).HEIMAO
  return save
}

{
  const legacy = makeLegacySave()
  markActiveForRespawn(legacy)
  const restored = deserializeSave(serializeSave(legacy))
  const result = restored.status === 'valid'
    ? withSeededRandom(410, (rng) =>
        simulatePlatformDaily(restored.data.state.platformEcosystem.npcs, undefined, [], [], 2, rng),
      )
    : null
  assert(
    restored.status === 'valid' &&
      restored.data.schemaVersion === SAVE_SCHEMA_VERSION &&
      result?.updatedNpcs.some((npc) => npc.id === 'npc_21') === true &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === result.updatedNpcs.length,
    'D18 真实 v1→v2 恢复后正常分配新 NPC ID',
  )
}

{
  const current = makeSave()
  markActiveForRespawn(current)
  const restored = deserializeSave(serializeSave(current))
  const result = restored.status === 'valid'
    ? withSeededRandom(411, (rng) =>
        simulatePlatformDaily(restored.data.state.platformEcosystem.npcs, undefined, [], [], 2, rng),
      )
    : null
  assert(
    restored.status === 'valid' &&
      restored.data.schemaVersion === SAVE_SCHEMA_VERSION &&
      result?.updatedNpcs.some((npc) => npc.id === 'npc_21') === true &&
      new Set(result.updatedNpcs.map((npc) => npc.id)).size === result.updatedNpcs.length,
    'D19 真实 v2 恢复后正常分配新 NPC ID',
  )
}

{
  const allocate = createPlatformEntityIdAllocator('npc', ['npc_1'])
  const actualRng = createSeededRandom(500)
  const expectedRng = createSeededRandom(500)
  allocate()
  allocate()
  const allocationDidNotConsumeRandom = actualRng() === expectedRng()

  const fixedIdRng = createSeededRandom(501)
  const allocatedIdRng = createSeededRandom(501)
  const fixed = generateNPC('ZHONGDIAN', () => 'npc_fixed', fixedIdRng)
  const allocated = generateNPC(
    'ZHONGDIAN',
    createPlatformEntityIdAllocator('npc', []),
    allocatedIdRng,
  )
  const { id: fixedId, ...fixedAttributes } = fixed
  const { id: allocatedId, ...allocatedAttributes } = allocated
  const generationDidNotConsumeExtraRandom =
    JSON.stringify(fixedAttributes) === JSON.stringify(allocatedAttributes) &&
    fixedIdRng() === allocatedIdRng()

  const repeatableInput = makeStableInitialNpcs()
  repeatableInput[0] = { ...repeatableInput[0], status: 'ABANDONED' }
  const runOnce = withSeededRandom(502, (rng) =>
    simulatePlatformDaily(repeatableInput, undefined, [], [], 2, rng),
  )
  const runAgain = withSeededRandom(502, (rng) =>
    simulatePlatformDaily(repeatableInput, undefined, [], [], 2, rng),
  )
  assert(
    allocationDidNotConsumeRandom &&
      generationDidNotConsumeExtraRandom &&
      fixedId === 'npc_fixed' &&
      allocatedId === 'npc_1' &&
      JSON.stringify(runOnce) === JSON.stringify(runAgain),
    'D20 ID 分配不消耗随机序列，相同输入与随机序列下结果可重复',
  )
}

// ============================================================================
// E. 可复现 365 日生态模拟（只记录，不调整生态规则）
// ============================================================================
section('E. 365 日平台生态模拟')

const simulation = withSeededRandom(20261215, (rng) => {
  let npcs = generateInitialNpcs(4, rng)
  let rumors: PlatformRumor[] = []
  let interactions: NPCInteraction[] = []
  let memeTrends: ReturnType<typeof simulatePlatformDaily>['memeTrends'] = []
  let leaderboards: Leaderboard[] = []
  const initialNpcs = npcs.map((npc) => ({ ...npc }))
  const initialIds = new Set(npcs.map((npc) => npc.id))
  const initialBytes = Buffer.byteLength(
    JSON.stringify({ npcs, leaderboards: [], rumors, interactions, memeTrends }),
    'utf8',
  )
  let duplicateDetected = false

  for (let day = 2; day <= 366; day++) {
    const result = simulatePlatformDaily(
      npcs,
      undefined,
      [],
      memeTrends,
      day,
      rng,
      { interactions, rumors },
    )
    npcs = result.updatedNpcs
    leaderboards = result.updatedLeaderboards
    rumors = [...rumors, ...result.rumors].slice(-20)
    interactions = [...interactions, ...result.interactions].slice(-30)
    memeTrends = result.memeTrends
    if (new Set(npcs.map((npc) => npc.id)).size !== npcs.length) duplicateDetected = true
  }

  const finalBytes = Buffer.byteLength(
    JSON.stringify({
      npcs,
      leaderboards,
      rumors,
      interactions,
      memeTrends,
    }),
    'utf8',
  )
  return {
    seed: 20261215,
    simulatedDays: 365,
    initialNpcCount: initialNpcs.length,
    finalNpcCount: npcs.length,
    uniqueNpcIdCount: new Set(npcs.map((npc) => npc.id)).size,
    addedNpcCount: npcs.filter((npc) => !initialIds.has(npc.id)).length,
    completedCount: npcs.filter((npc) => npc.status === 'COMPLETED').length,
    abandonedCount: npcs.filter((npc) => npc.status === 'ABANDONED').length,
    duplicateDetected,
    ecosystemBytesInitial: initialBytes,
    ecosystemBytesFinal: finalBytes,
    ecosystemBytesDelta: finalBytes - initialBytes,
  }
})

assert(
  simulation.simulatedDays === 365 &&
    simulation.initialNpcCount === 20 &&
    simulation.uniqueNpcIdCount === simulation.finalNpcCount &&
    !simulation.duplicateDetected,
  'E1 可复现 365 日模拟未产生重复 NPC ID',
)
console.log(`P3_B1_A_365_DAY_SIMULATION ${JSON.stringify(simulation)}`)

console.log(`\n=== P3-B1-A 专项结果：${passed} 通过，${failed} 失败 ===\n`)
if (failed > 0) process.exit(1)
