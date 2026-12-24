/**
 * P3-B1-B1：v2 平台生态行为基线专项。
 *
 * 运行：npx tsx src/engine/platformBehaviorSelfTest.ts
 * 预期全部固定在 platformBehaviorBaseline.ts / platformBehaviorLongBaseline.ts。
 * 本测试没有快照更新模式，也不会写入仓库文件。
 */

import {
  computeAlgorithmMatchScore,
  computeLeaderboard,
  computePlatformLeaderboards,
  createPlatformEntityIdAllocator,
  generateInitialNpcs,
  generateNPC,
  processMemeSpread,
  processNPCInteractions,
  simulateNPCDaily,
  simulatePlatformDaily,
} from './platformEngine'
import type { PlatformDailyResult } from '../types/platform'
import { NOVEL_PLATFORM_IDS } from '../types/platform'
import type {
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NPCInteraction,
  PlatformRumor,
} from '../types/platform'
import type { MarketTrend } from '../types/career'
import { PLATFORMS } from '../data/platforms'
import { tickMarketTrend } from '../data/marketTrends'
import { getSiteBooks, getSiteLeaderboards } from '../components/site/siteData'
import {
  BASELINE_SEED,
  INITIAL_FIRST_NPC_RANDOM_VALUES,
  INITIAL_NEXT_RANDOM,
  INITIAL_NPCS,
  INITIAL_NPC_RNG_CALLS,
  INITIAL_RAW_DIGEST,
  INITIAL_SEMANTIC_DIGEST,
  ALL_LEADERBOARD_TUPLES,
  NO_PLAYER_DAILY,
  PLAYER_DAILY,
  MULTI_PLATFORM_RESPAWN,
  SAME_PLATFORM_RESPAWN,
  NATURAL_ABANDONED,
  NATURAL_COMPLETED,
  INTERACTION_TYPE_GOLDEN,
  INTERACTION_SELECTION_GOLDEN,
  MEME_SPREAD_GOLDEN,
  MARKET_TREND_GOLDEN,
} from './platformBehaviorBaseline'
import {
  clone,
  dailyCountTuple,
  decodeDailyDigests,
  digest,
  encodeDailyDigests,
  ecosystemState,
  leaderboardTuples,
  makeHighRankedNpcs,
  makeInitialFixture,
  makeMixedStatusFixture,
  makeNpc,
  makePlayerProject,
  makeUnlockedMeme,
  projectSemanticInteractions,
  projectSemanticLeaderboards,
  projectSemanticNpcs,
  stableStringify,
  runLongPlatformSimulation,
  withRandomSequence,
  withSeededRandom,
} from './platformBehaviorTestKit'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import type { GameSave } from '../save/saveTypes'
import { deserializeSave, serializeSave } from '../save/saveSerializer'
import { loadSave, writeSave } from '../save/saveStorage'
import {
  loadWorldSave,
  writeWorldSave,
  loadWorldLegacy,
  writeWorldLegacy,
  saveWorldRegistry,
  setCurrentWorld,
  worldSaveKeys,
} from '../save/index'
import { resetWorldBoot, runWorldBootSync } from '../save/worldBoot'
import type { LongSimulationResult } from './platformBehaviorTestKit'
import type { LongSimulationGolden } from './platformBehaviorBaseline'
import { LONG_SIMULATION_GOLDENS } from './platformBehaviorLongBaseline'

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

function firstDifference(actual: unknown, expected: unknown, path = '$'): string {
  if (Object.is(actual, expected)) return ''
  if (typeof actual !== typeof expected || actual === null || expected === null) return path
  if (typeof actual !== 'object') return path
  if (Array.isArray(actual) !== Array.isArray(expected)) return path
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (actual.length !== expected.length) return `${path}.length (${actual.length} != ${expected.length})`
    for (let i = 0; i < actual.length; i++) {
      const difference = firstDifference(actual[i], expected[i], `${path}[${i}]`)
      if (difference) return difference
    }
    return path
  }
  const a = actual as Record<string, unknown>
  const e = expected as Record<string, unknown>
  const keys = [...new Set([...Object.keys(a), ...Object.keys(e)])].sort()
  for (const key of keys) {
    const difference = firstDifference(a[key], e[key], `${path}.${key}`)
    if (difference) return difference
  }
  return path
}

function assertEqual(actual: unknown, expected: unknown, name: string): void {
  const equal = stableStringify(actual) === stableStringify(expected)
  if (!equal) {
    console.log(`    首个差异：${firstDifference(actual, expected)}`)
  }
  assert(equal, name)
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

function semanticDaily(result: PlatformDailyResult) {
  return {
    npcs: projectSemanticNpcs(result.updatedNpcs),
    leaderboards: projectSemanticLeaderboards(result.updatedLeaderboards),
    interactions: projectSemanticInteractions(result.interactions),
    rumors: result.rumors,
    memeTrends: result.memeTrends,
  }
}

function playerBoard(rank: number): Leaderboard[] {
  return [
    {
      platformId: 'ZHONGDIAN',
      boardType: 'NEW_BOOK',
      updatedDay: 2,
      entries: [
        {
          type: 'player',
          id: 'project-baseline',
          rank,
          score: 1,
          title: '稳定玩家作品',
          author: '你',
        },
      ],
    },
  ]
}

// ============================================================================
// A. 初始化、身份与随机调用顺序
// ============================================================================
section('A. 初始化、身份与随机调用顺序')

const initialized = withSeededRandom(BASELINE_SEED, (random) => {
  const npcs = generateInitialNpcs(4, random.rng)
  return {
    npcs,
    calls: random.calls,
    values: [...random.values],
    next: random.nextValues(1)[0],
  }
})
assertEqual(initialized.npcs, INITIAL_NPCS, 'A1/A2 固定种子按五平台生成 20 名 NPC 的全部 v2 字段')
assertEqual(
  initialized.npcs.map((npc) => npc.id),
  Array.from({ length: 20 }, (_, i) => `npc_${i + 1}`),
  'A3 初始 NPC ID 按生成顺序分配 npc_1 至 npc_20',
)
assertEqual(
  initialized.npcs.map((npc) => npc.platformId),
  NOVEL_PLATFORM_IDS.flatMap((platformId) => Array(4).fill(platformId)),
  'A1 平台及生成顺序固定为注册表顺序、每平台四名',
)
assert(
  initialized.calls === INITIAL_NPC_RNG_CALLS &&
    initialized.values.slice(0, 11).every((value, i) => value === INITIAL_FIRST_NPC_RANDOM_VALUES[i]) &&
    initialized.next === INITIAL_NEXT_RANDOM,
  'A4 初始化每名 NPC 消耗 11 次随机输入，总次数与后续随机值固定',
)
assert(
  digest(initialized.npcs) === INITIAL_RAW_DIGEST &&
    digest(projectSemanticNpcs(initialized.npcs)) === INITIAL_SEMANTIC_DIGEST,
  'A2 v2 原始结构与作者—作品语义投影分别匹配固定摘要',
)

{
  const fixedIdRng = withSeededRandom(4101, (random) => {
    const npc = generateNPC('ZHONGDIAN', () => 'npc_fixed', random.rng)
    return { npc, calls: random.calls, next: random.nextValues(1)[0] }
  })
  const allocatedIdRng = withSeededRandom(4101, (random) => {
    const allocate = createPlatformEntityIdAllocator('npc', [])
    const npc = generateNPC('ZHONGDIAN', allocate, random.rng)
    return { npc, calls: random.calls, next: random.nextValues(1)[0] }
  })
  const { id: fixedId, ...fixedFields } = fixedIdRng.npc
  const { id: allocatedId, ...allocatedFields } = allocatedIdRng.npc
  assert(
    fixedId === 'npc_fixed' &&
      allocatedId === 'npc_1' &&
      fixedIdRng.calls === 11 &&
      allocatedIdRng.calls === 11 &&
      fixedIdRng.next === allocatedIdRng.next,
    'E5 实体编号分配本身不消耗游戏随机数',
  )
  assertEqual(fixedFields, allocatedFields, 'E5 固定 ID 与分配 ID 不改变 NPC 生成属性')
}

{
  const original = Math.random
  let threw = false
  try {
    withRandomSequence([0.25], () => {
      throw new Error('测试全局恢复')
    })
  } catch {
    threw = true
  }
  assert(threw && Math.random === original, 'E2 受控 Math.random 在异常路径也通过 finally 恢复')
}

// ============================================================================
// B. 每日生态模拟
// ============================================================================
section('B. 每日生态模拟')

const noPlayerDaily = withSeededRandom(NO_PLAYER_DAILY.seed, (random) => {
  const result = simulatePlatformDaily(makeInitialFixture(INITIAL_NPCS), undefined, [], [], 2, random.rng)
  return { result, calls: random.calls, next: random.nextValues(4) }
})
assert(
  digest(noPlayerDaily.result) === NO_PLAYER_DAILY.rawDigest &&
    digest(semanticDaily(noPlayerDaily.result)) === NO_PLAYER_DAILY.semanticDigest &&
    digest(noPlayerDaily.result.updatedNpcs) === NO_PLAYER_DAILY.npcDigest &&
    digest(noPlayerDaily.result.updatedLeaderboards) === NO_PLAYER_DAILY.leaderboardDigest,
  'B1 无玩家作品日结的原始与语义结果匹配固定摘要',
)
assertEqual(noPlayerDaily.result.updatedNpcs[0], NO_PLAYER_DAILY.firstNpc, 'B1 无玩家日结首个 NPC 全字段固定')
assertEqual(noPlayerDaily.result.logs, NO_PLAYER_DAILY.logs, 'B1 无玩家首日没有互动、传闻来源日志或梗日志')
assert(
  noPlayerDaily.calls === NO_PLAYER_DAILY.calls &&
    stableStringify(noPlayerDaily.next) === stableStringify(NO_PLAYER_DAILY.next) &&
    noPlayerDaily.result.interactions.length === 0 &&
    noPlayerDaily.result.rumors.length === 0,
  'B1/E3 无玩家日结随机次数、后续值及空记录固定',
)

const playerDaily = withSeededRandom(PLAYER_DAILY.seed, (random) => {
  const player = makePlayerProject()
  const before = stableStringify(player)
  const result = simulatePlatformDaily(
    makeInitialFixture(INITIAL_NPCS),
    player,
    [makeUnlockedMeme()],
    [],
    2,
    random.rng,
  )
  return {
    result,
    playerUnchanged: stableStringify(player) === before,
    calls: random.calls,
    next: random.nextValues(4),
  }
})
assert(
  digest(playerDaily.result) === PLAYER_DAILY.rawDigest &&
    digest(semanticDaily(playerDaily.result)) === PLAYER_DAILY.semanticDigest &&
    playerDaily.playerUnchanged,
  'B2 有玩家活跃作品日结匹配固定结果，纯平台引擎不推进玩家作品',
)
assertEqual(playerDaily.result.interactions, PLAYER_DAILY.interactions, 'D6 玩家日结互动 ID、顺序、文本和效果固定')
assertEqual(playerDaily.result.rumors, PLAYER_DAILY.rumors, 'D6 传闻 ID、平台识别和保存前生成顺序固定')
assertEqual(playerDaily.result.updatedNpcs[0], PLAYER_DAILY.firstNpc, 'D2 互动实际目标的关系及见面标记固定')
assert(
  playerDaily.result.updatedLeaderboards
    .filter((board) => board.platformId === 'ZHONGDIAN')
    .every((board) => board.entries.some((entry) => entry.type === 'player' && entry.rank === 1)) &&
    playerDaily.calls === PLAYER_DAILY.calls &&
    stableStringify(playerDaily.next) === stableStringify(PLAYER_DAILY.next),
  'B2/E3 玩家进入四个榜单并锁定随机调用次数及后续值',
)

{
  const lowPlayer = makePlayerProject({
    quality: 5,
    commerciality: 5,
    memeValue: 0,
    wordCount: 1000,
    readerRetention: 0.01,
    metrics: { viewsOrReaders: 0, fanConversionRate: 0, hypeDecay: 0.1, currentHype: 5 },
  })
  const stableInitial = makeInitialFixture(INITIAL_NPCS).map((npc) => ({ ...npc, style: 'SPEED_RUN' as const }))
  const input = [...stableInitial, ...makeHighRankedNpcs()]
  const result = withSeededRandom(3103, (random) =>
    simulatePlatformDaily(input, lowPlayer, [], [], 2, random.rng),
  )
  const ranks = result.updatedLeaderboards
    .filter((board) => board.platformId === 'ZHONGDIAN')
    .map((board) => board.entries.find((entry) => entry.type === 'player')?.rank)
  assertEqual(ranks, [21, 21, 21, 21], 'B3 玩家作品排在互动范围外时四个原始榜单均为第 21 名')
  assert(
    result.interactions.length === 0 &&
      result.updatedNpcs.filter((npc) => npc.hasMetPlayer).length === 0,
    'B3 最佳排名大于 15 不产生互动或关系更新',
  )
}

{
  const input = makeInitialFixture(INITIAL_NPCS)
  input[0] = { ...input[0], status: 'ABANDONED' }
  input[4] = { ...input[4], status: 'COMPLETED' }
  const run = withSeededRandom(MULTI_PLATFORM_RESPAWN.seed, (random) => {
    const result = simulatePlatformDaily(input, undefined, [], [], 2, random.rng)
    return { result, calls: random.calls, next: random.nextValues(4) }
  })
  assertEqual(run.result.updatedNpcs.slice(20), MULTI_PLATFORM_RESPAWN.added, 'B4 多平台同时补位的完整新 NPC 字段固定')
  assert(
    digest(run.result) === MULTI_PLATFORM_RESPAWN.rawDigest &&
      run.calls === MULTI_PLATFORM_RESPAWN.calls &&
      stableStringify(run.next) === stableStringify(MULTI_PLATFORM_RESPAWN.next),
    'B4/E3 多平台补位顺序、整日结果及随机序列固定',
  )
  assertEqual(run.result.updatedNpcs[0], input[0], 'B7 日前已弃更记录原样保留且不会被当日再次更新')
}

{
  const input = makeInitialFixture(INITIAL_NPCS)
  input[0] = { ...input[0], status: 'ABANDONED' }
  input[1] = { ...input[1], status: 'COMPLETED' }
  input[2] = { ...input[2], status: 'HIATUS' }
  const run = withSeededRandom(SAME_PLATFORM_RESPAWN.seed, (random) => {
    const result = simulatePlatformDaily(input, undefined, [], [], 2, random.rng)
    return { result, calls: random.calls, next: random.nextValues(4) }
  })
  assertEqual(run.result.updatedNpcs.slice(20), SAME_PLATFORM_RESPAWN.added, 'B5 同平台连续补充三名 NPC 的顺序和全字段固定')
  assertEqual(run.result.updatedNpcs.slice(0, 3), input.slice(0, 3), 'B6/B9 四种状态夹具中的非活跃记录保持原字段和原顺序')
  assert(
    digest(run.result) === SAME_PLATFORM_RESPAWN.rawDigest &&
      run.calls === SAME_PLATFORM_RESPAWN.calls &&
      stableStringify(run.next) === stableStringify(SAME_PLATFORM_RESPAWN.next),
    'B5/E3 同平台连续补位不额外消耗 ID 随机数且整日结果固定',
  )
}

assert(
  playerDaily.result.updatedNpcs.length === 20 &&
    playerDaily.result.updatedNpcs.some((npc) => npc.id === 'npc_19' && npc.status === 'ABANDONED') &&
    !playerDaily.result.updatedNpcs.some((npc) => npc.id === 'npc_21'),
  'B7 当次模拟中自然弃更不会立即补位，证明补位位于 NPC 更新之前',
)

{
  const abandoned = withRandomSequence([0.1, 0.1], (rng) =>
    simulateNPCDaily(
      makeNpc({ style: 'TURTLE', bookAgeDays: 11, hype: 34 }),
      PLATFORMS.ZHONGDIAN,
      rng,
    ),
  )
  const completed = withRandomSequence([0.5, 0.5, 0.01], (rng) =>
    simulateNPCDaily(
      makeNpc({ style: 'SLACKER', wordCount: 300001, hype: 61 }),
      PLATFORMS.ZHONGDIAN,
      rng,
    ),
  )
  assertEqual(abandoned, NATURAL_ABANDONED, 'B8 受控随机输入触发既有自然弃更分支，不修改概率')
  assertEqual(completed, NATURAL_COMPLETED, 'B8 受控随机输入触发既有自然完结分支，不修改概率')
}

{
  const mixed = makeMixedStatusFixture(INITIAL_NPCS)
  const beforeNonActive = mixed.filter((npc) => npc.status !== 'ACTIVE')
  const result = withSeededRandom(3106, (random) =>
    simulatePlatformDaily(mixed, undefined, [], [], 2, random.rng),
  )
  assert(
    new Set(mixed.map((npc) => npc.status)).size === 4 &&
      new Set(mixed.map((npc) => npc.id)).size === mixed.length,
    'B6 ACTIVE、COMPLETED、ABANDONED、HIATUS 混合夹具状态及 ID 合法',
  )
  assertEqual(
    result.updatedNpcs.filter((npc) => npc.status !== 'ACTIVE'),
    beforeNonActive,
    'B9 未活跃记录不被日结更新且原始相对顺序不变',
  )
  assertEqual(
    result.updatedNpcs.map((npc) => npc.id),
    mixed.map((npc) => npc.id),
    'B9 活跃数已足时不补位，完整 NPC 数组顺序保持不变',
  )
}

// ============================================================================
// C. 榜单、作品引用与公开网站过滤
// ============================================================================
section('C. 榜单、作品引用与公开网站过滤')

const allBoards = NOVEL_PLATFORM_IDS.flatMap((platformId) =>
  computePlatformLeaderboards(platformId, 2, makeInitialFixture(INITIAL_NPCS), makePlayerProject()),
)
assertEqual(leaderboardTuples(allBoards), ALL_LEADERBOARD_TUPLES, 'C1/C2 五平台四榜单全部条目的类型、ID、排名、分数、标题和作者固定')
assert(
  allBoards.length === 20 &&
    NOVEL_PLATFORM_IDS.every((platformId) =>
      ['NEW_BOOK', 'MONTHLY_TICKET', 'RECOMMEND', 'READING'].every((boardType) =>
        allBoards.some((board) => board.platformId === platformId && board.boardType === boardType),
      ),
    ),
  'C1 当前所有平台及所有榜单类型均被实际覆盖',
)

{
  const shared = makeNpc({ id: 'npc_same_a', bookAgeDays: 1 })
  const npcs = [shared, { ...shared, id: 'npc_same_b' }]
  const player = makePlayerProject({
    id: 'project_same',
    quality: shared.quality,
    commerciality: shared.commerciality,
    memeValue: shared.memeValue,
    wordCount: shared.wordCount,
    readerRetention: shared.readerRetention,
    dayCreated: 1,
    metrics: { viewsOrReaders: 0, fanConversionRate: 0, hypeDecay: 0, currentHype: shared.hype },
  })
  const board = computeLeaderboard('ZHONGDIAN', 'READING', 2, npcs, player)
  assertEqual(
    board.entries.map((entry) => [entry.id, entry.rank]),
    [['npc_same_a', 1], ['npc_same_b', 2], ['project_same', 3]],
    'C3 同分时保持当前稳定排序：按 NPC 原数组顺序，玩家追加项随后',
  )
  assert(board.entries.every((entry) => entry.score === board.entries[0].score), 'C3 夹具三条榜单分数确实相同')
}

{
  const sameNameNpcs = [
    makeNpc({ id: 'npc_same_name_a', name: '同名作者', currentBookTitle: '同名作品' }),
    makeNpc({ id: 'npc_same_name_b', name: '同名作者', currentBookTitle: '同名作品', wordCount: 110000 }),
  ]
  const board = computeLeaderboard('ZHONGDIAN', 'READING', 2, sameNameNpcs)
  assertEqual(
    board.entries.map((entry) => [entry.id, entry.title, entry.author]),
    [['npc_same_name_b', '同名作品', '同名作者'], ['npc_same_name_a', '同名作品', '同名作者']],
    'C4 同名作者和同名作品仍按不同 NPC ID 形成独立条目',
  )
}

{
  const npc = makeNpc({ id: 'npc_1', name: 'NPC 本名', currentBookTitle: 'NPC 作品' })
  const project = makePlayerProject({ id: 'npc_1', title: '玩家作品', penName: '玩家笔名' })
  const rawBoard = computeLeaderboard('ZHONGDIAN', 'READING', 2, [npc], project)
  const books = getSiteBooks('ZHONGDIAN', [npc], [project])
  const siteBoard = getSiteLeaderboards([rawBoard], 'ZHONGDIAN', books)[0]
  assert(
    rawBoard.entries.length === 2 && project.id === npc.id &&
      rawBoard.entries.some((entry) => entry.type === 'player' && entry.id === project.id) &&
      rawBoard.entries.some((entry) => entry.type === 'npc' && entry.id === npc.id),
    'C5/C6 v2 原始榜单玩家使用 project.id、NPC 使用 npc.id，撞号仍由 type 区分',
  )
  assertEqual(
    books.map((book) => book.key).sort(),
    ['npc-npc_1', 'project-npc_1'],
    'C5 公开书架列表键使用类型前缀，玩家项目与 NPC 撞号不互相覆盖',
  )
  assert(
    siteBoard.entries.length === 2 &&
      siteBoard.entries.find((entry) => entry.type === 'player')?.author === '玩家笔名' &&
      siteBoard.entries.find((entry) => entry.type === 'npc')?.author === 'NPC 本名',
    'C5/C7 撞号时公开榜单反查和作者展示仍按条目类型隔离',
  )
}

{
  const npcs = [
    makeNpc({ id: 'npc_active', status: 'ACTIVE', wordCount: 100 }),
    makeNpc({ id: 'npc_hiatus', status: 'HIATUS', wordCount: 200 }),
    makeNpc({ id: 'npc_completed', status: 'COMPLETED', wordCount: 300 }),
    makeNpc({ id: 'npc_abandoned', status: 'ABANDONED', wordCount: 400 }),
  ]
  const launched = makePlayerProject({ id: 'project_launched', title: '已上架', penName: '公开笔名' })
  const unlaunched = makePlayerProject({ id: 'project_unlaunched', stage: 'SIGNED', dayLaunched: undefined })
  const abandoned = makePlayerProject({ id: 'project_abandoned', stage: 'ABANDONED', phase: 'ABANDONED' })
  const completed = makePlayerProject({ id: 'project_completed', stage: 'COMPLETED', phase: 'COMPLETED' })
  const projects = [unlaunched, abandoned, launched, completed]
  const books = getSiteBooks('ZHONGDIAN', npcs, projects)
  assertEqual(
    books.map((book) => book.key),
    ['project-project_launched', 'project-project_completed', 'npc-npc_hiatus', 'npc-npc_active'],
    'C7 公开书架仅含已上架玩家及 ACTIVE/HIATUS NPC，保留既有排序',
  )

  const rawEntries: LeaderboardEntry[] = [
    ...npcs.map((npc, index) => ({ type: 'npc' as const, id: npc.id, rank: index + 1, score: 100 - index, title: npc.currentBookTitle, author: npc.name })),
    ...projects.map((project, index) => ({ type: 'player' as const, id: project.id, rank: index + 5, score: 90 - index, title: project.title, author: '你' })),
  ]
  const raw: Leaderboard[] = [{ platformId: 'ZHONGDIAN', boardType: 'READING', updatedDay: 2, entries: rawEntries }]
  const rawBefore = stableStringify(raw)
  const site = getSiteLeaderboards(raw, 'ZHONGDIAN', books)[0]
  assertEqual(
    site.entries.map((entry) => [entry.type, entry.id, entry.rank]),
    [['npc', 'npc_active', 1], ['npc', 'npc_hiatus', 2], ['player', 'project_launched', 7], ['player', 'project_completed', 8]],
    'C7 网站榜单过滤未上架/弃更/完结 NPC，保留公开条目的原始顺序和不连续 rank',
  )
  assert(
    stableStringify(raw) === rawBefore &&
      site.entries.find((entry) => entry.id === 'project_launched')?.author === '公开笔名',
    'C7 网站过滤不改原始榜单，并将玩家占位作者替换为真实笔名',
  )
}

// ============================================================================
// C8. 跨版本身份映射语义（玩家与 NPC 独立）
// ============================================================================
section('C8. 跨版本身份映射语义（玩家与 NPC 独立）')

{
  const sharedBoard: Leaderboard[] = [
    {
      platformId: 'ZHONGDIAN',
      boardType: 'READING',
      updatedDay: 2,
      entries: [
        { type: 'npc', id: 'npc_1', rank: 1, score: 90, title: 'NPC 作品', author: 'NPC 作者' },
        { type: 'player', id: 'npc_1', rank: 2, score: 80, title: '玩家作品', author: '你' },
      ],
    },
  ]
  assertEqual(
    projectSemanticLeaderboards(sharedBoard, { npc: { npc_1: 'old7' } })[0].entries.map((entry) => entry.key),
    ['npc:old7', 'player:npc_1'],
    'C8 玩家与 NPC 同 ID 且存在 NPC 映射时，玩家条目不被 NPC 映射改写',
  )
  assertEqual(
    projectSemanticLeaderboards(sharedBoard, {
      npc: { npc_1: 'old7' },
      player: { npc_1: 'p_old' },
    })[0].entries.map((entry) => entry.key),
    ['npc:old7', 'player:p_old'],
    'C8 玩家映射与 NPC 映射各自独立生效',
  )
  assertEqual(
    projectSemanticLeaderboards(sharedBoard)[0].entries.map((entry) => entry.key),
    ['npc:npc_1', 'player:npc_1'],
    'C8 玩家与 NPC 同 ID 且不存在映射时，两类条目都保留原 ID',
  )
  assertEqual(
    projectSemanticLeaderboards(sharedBoard, {
      npc: new Map([['npc_1', 'old7']]),
    })[0].entries.map((entry) => entry.key),
    ['npc:old7', 'player:npc_1'],
    'C8 Map 形式映射与普通对象形式映射结果一致',
  )
}

{
  const riskyIds = ['constructor', '__proto__', 'toString', '作者甲', '9007199254740993', 'npc_0007']
  for (const id of riskyIds) {
    const boards: Leaderboard[] = [
      {
        platformId: 'ZHONGDIAN',
        boardType: 'READING',
        updatedDay: 2,
        entries: [
          { type: 'npc', id, rank: 1, score: 90, title: '作品', author: '作者' },
          { type: 'player', id, rank: 2, score: 80, title: '玩家作品', author: '你' },
        ],
      },
    ]
    const interactions: NPCInteraction[] = [
      { id: 'interaction_1', day: 2, platformId: 'ZHONGDIAN', npcId: id, npcName: '作者', type: 'PRAISE', text: '互动文本' },
    ]
    const npcKeys = projectSemanticNpcs([makeNpc({ id })], { npc: { npc_other: 'old' } }).map((npc) => npc.key)
    const boardKeys = projectSemanticLeaderboards(boards, { npc: { npc_other: 'old' } })[0].entries.map((entry) => entry.key)
    const interactionKeys = projectSemanticInteractions(interactions, { npc: { npc_other: 'old' } }).map((item) => item.npcKey)
    assertEqual(
      { npcKeys, boardKeys, interactionKeys },
      { npcKeys: [id], boardKeys: [`npc:${id}`, `player:${id}`], interactionKeys: [id] },
      `C8 特殊 ID「${id}」在 NPC、榜单、互动三类投影中均原样保留，不命中原型链`,
    )
  }
}

{
  const npcs = [
    makeNpc({ id: 'npc_1', name: '作者一', currentBookTitle: '作品一' }),
    makeNpc({ id: 'npc_2', name: '作者二', currentBookTitle: '作品二' }),
  ]
  const boards: Leaderboard[] = [
    {
      platformId: 'ZHONGDIAN',
      boardType: 'READING',
      updatedDay: 2,
      entries: [
        { type: 'npc', id: 'npc_1', rank: 1, score: 90, title: '作品一', author: '作者一' },
        { type: 'npc', id: 'npc_2', rank: 2, score: 80, title: '作品二', author: '作者二' },
      ],
    },
  ]
  const interactions: NPCInteraction[] = [
    { id: 'interaction_1', day: 2, platformId: 'ZHONGDIAN', npcId: 'npc_1', npcName: '作者一', type: 'PRAISE', text: '互动一' },
    { id: 'interaction_2', day: 2, platformId: 'ZHONGDIAN', npcId: 'npc_2', npcName: '作者二', type: 'PRAISE', text: '互动二' },
  ]
  const maps = { npc: { npc_1: 'old7' } }
  assertEqual(
    projectSemanticNpcs(npcs, maps).map((npc) => npc.key),
    ['old7', 'npc_2'],
    'C8 身份映射只改写目标实体，非目标 NPC 键保持不变',
  )
  assertEqual(
    projectSemanticLeaderboards(boards, maps)[0].entries.map((entry) => entry.key),
    ['npc:old7', 'npc:npc_2'],
    'C8 身份映射不改写非目标榜单条目',
  )
  assertEqual(
    projectSemanticInteractions(interactions, maps).map((item) => item.npcKey),
    ['old7', 'npc_2'],
    'C8 身份映射不改写非目标互动',
  )
  assertEqual(
    projectSemanticNpcs(npcs, maps).map((npc) => [npc.author.name, npc.work.title]),
    [['作者一', '作品一'], ['作者二', '作品二']],
    'C8 身份映射不依据笔名、书名改写归属，也不影响展示字段',
  )
}

{
  const none = projectSemanticNpcs(INITIAL_NPCS)
  assert(
    digest(none) === INITIAL_SEMANTIC_DIGEST &&
      digest(projectSemanticNpcs(INITIAL_NPCS, {})) === INITIAL_SEMANTIC_DIGEST &&
      digest(projectSemanticNpcs(INITIAL_NPCS, { npc: {} })) === INITIAL_SEMANTIC_DIGEST &&
      digest(projectSemanticNpcs(INITIAL_NPCS, { npc: new Map() })) === INITIAL_SEMANTIC_DIGEST,
    'C8 不传映射、空对象映射、空 Map 映射均不改变原有正常档语义摘要',
  )
}

// ============================================================================
// D. 互动、传闻、梗传播及文本来源
// ============================================================================
section('D. 互动、传闻、梗传播及文本来源')

function runInteractionType(type: keyof typeof INTERACTION_TYPE_GOLDEN) {
  const setup = {
    CHAPTER_REC: { relationship: 20, rank: 4, sequence: [0, 0] },
    ROAST: { relationship: -20, rank: 1, sequence: [0, 0] },
    PRAISE: { relationship: 0, rank: 4, sequence: [0, 0.9, 0] },
  }[type]
  return withRandomSequence(setup.sequence, (rng) =>
    processNPCInteractions(
      makePlayerProject(),
      [makeNpc({ id: 'npc_target', relationship: setup.relationship })],
      playerBoard(setup.rank),
      2,
      () => 'interaction_41',
      rng,
    ),
  )
}
for (const type of ['CHAPTER_REC', 'ROAST', 'PRAISE'] as const) {
  const result = runInteractionType(type)
  const golden = INTERACTION_TYPE_GOLDEN[type]
  assert(
    result.interactions.length === 1 &&
      result.interactions[0].id === golden.id &&
      result.interactions[0].type === type &&
      result.interactions[0].text === golden.text &&
      stableStringify(result.interactions[0].effect) === stableStringify(golden.effect) &&
      result.updatedNpcs[0].relationship === golden.relationship &&
      result.updatedNpcs[0].hasMetPlayer,
    `D1/D2 ${type} 互动文本、效果、编号及关系变化固定`,
  )
}

{
  const npcs = [1, 2, 3].map((i) => makeNpc({ id: `npc_${i}`, name: '同名作者', currentBookTitle: '同名作品' }))
  let id = 40
  const result = withSeededRandom(3204, (random) =>
    processNPCInteractions(makePlayerProject(), npcs, playerBoard(4), 2, () => `interaction_${++id}`, random.rng),
  )
  const interaction = result.interactions[0]
  assert(
    result.interactions.length === 1 &&
      interaction.npcId === INTERACTION_SELECTION_GOLDEN.selectedNpcId &&
      interaction.id === INTERACTION_SELECTION_GOLDEN.interactionId &&
      interaction.text === INTERACTION_SELECTION_GOLDEN.text,
    'D2 当前候选洗牌、互动数量、选择顺序及编号固定',
  )
  assertEqual(
    Object.fromEntries(result.updatedNpcs.map((npc) => [npc.id, npc.relationship])),
    INTERACTION_SELECTION_GOLDEN.relationshipById,
    'D3 同名作者只更新实际选中的唯一 ID，不因名称相同共同更新',
  )
}

{
  const npcs = [
    makeNpc({ id: 'npc_duplicate', relationship: 0 }),
    makeNpc({ id: 'npc_duplicate', relationship: 50 }),
    makeNpc({ id: 'npc_unique', relationship: 0 }),
  ]
  const result = withSeededRandom(3205, (random) =>
    processNPCInteractions(makePlayerProject(), npcs, playerBoard(4), 2, () => 'interaction_1', random.rng),
  )
  assert(
    result.interactions.length === 1 &&
      result.interactions[0].npcId === 'npc_unique' &&
      result.updatedNpcs[0].relationship === 0 &&
      result.updatedNpcs[1].relationship === 50 &&
      !result.updatedNpcs[0].hasMetPlayer &&
      !result.updatedNpcs[1].hasMetPlayer,
    'D4 重复 ID 作者不进入新互动候选且两条原始关系均不被更新',
  )
}

{
  const retainedInteractions: NPCInteraction[] = [
    { id: 'interaction_40', day: 1, platformId: 'ZHONGDIAN', npcId: 'npc_99', npcName: '已不存在作者', type: 'PRAISE', text: '只有旧文本的互动', effect: { hype: 4 } },
  ]
  const retainedRumors: PlatformRumor[] = [
    { id: 'rumor_30', day: 1, platformId: 'ZHONGDIAN', text: '只有文本来源的旧传闻', involvesPlayer: false },
  ]
  const result = withSeededRandom(PLAYER_DAILY.seed, (random) =>
    simulatePlatformDaily(
      makeInitialFixture(INITIAL_NPCS),
      makePlayerProject(),
      [makeUnlockedMeme()],
      [],
      2,
      random.rng,
      { interactions: retainedInteractions, rumors: retainedRumors },
    ),
  )
  assertEqual(
    result.interactions.map((interaction) => interaction.id),
    ['interaction_41', 'interaction_42'],
    'D6 互动编号从保留记录最大编号继续，不因截断或旧悬空引用重号',
  )
  assertEqual(result.rumors.map((rumor) => rumor.id), ['rumor_31', 'rumor_32', 'rumor_33'], 'D6 传闻编号及当日生成顺序固定')
  assertEqual(retainedInteractions[0].npcId, 'npc_99', 'D8 无法反查的旧互动保留原始 npcId 和文本，不猜测归属')
}

{
  const currentTrends = [
    { memeId: 'meme-baseline', memeName: '基准名场面', originBookTitle: '仅有文本来源的旧作品', heat: 50, references: 4, platformId: 'ZHONGDIAN' as const },
  ]
  const npcs = [0, 1, 2, 3].map((i) => makeNpc({ id: `npc_${i + 1}`, style: 'DRAMA_QUEEN' }))
  const result = withRandomSequence([0.9, 0, 0.01], (rng) =>
    processMemeSpread(makePlayerProject(), npcs, currentTrends, [makeUnlockedMeme()], 2, rng),
  )
  assertEqual(result, MEME_SPREAD_GOLDEN, 'D7 梗自然衰减、NPC 引用、新梗诞生、玩家热度返回值及日志固定')
  assert(
    result.updatedTrends[0].originBookTitle === '仅有文本来源的旧作品' &&
      !npcs.some((npc) => npc.currentBookTitle === result.updatedTrends[0].originBookTitle),
    'D8 只有书名来源的梗保留原始文本，不推断到当前 NPC 或玩家作品',
  )
  const empty = withSeededRandom(3206, (random) => {
    const result = processMemeSpread(undefined, npcs, currentTrends, [], 2, random.rng)
    return { result, calls: random.calls }
  })
  assert(empty.result.updatedTrends.length === 1 && empty.result.playerHypeBoost === 0 && empty.calls === 0, 'D7 无已解锁梗时不传播且不消耗随机输入')
}

{
  const trend: MarketTrend = {
    id: 'market-baseline',
    name: '基准风向',
    hotGenres: ['URBAN'],
    hotTags: ['system'],
    hotGimmicks: ['identity'],
    decayDays: 5,
    saturation: { system: 2 },
  }
  const ticked = tickMarketTrend(trend, [makePlayerProject()])
  assertEqual(ticked, MARKET_TREND_GOLDEN.ticked, 'D7 市场趋势天数、标签与噱头饱和度日推进固定')
  assert(
    computeAlgorithmMatchScore(makePlayerProject(), PLATFORMS.ZHONGDIAN, trend) === MARKET_TREND_GOLDEN.match,
    'D7 平台算法与市场趋势匹配分固定',
  )
}

// ============================================================================
// E. 可重复性与随机序列保护
// ============================================================================
section('E. 可重复性与随机序列保护')

{
  const run = () => withSeededRandom(4201, (random) => {
    const result = simulatePlatformDaily(makeInitialFixture(INITIAL_NPCS), makePlayerProject(), [], [], 2, random.rng)
    return { result, next: random.nextValues(4) }
  })
  const first = run()
  const second = run()
  assertEqual(second, first, 'E4 相同种子和相同合法输入产生完全相同的日结及后续随机值')
  assert(digest(first.result) !== NO_PLAYER_DAILY.rawDigest, 'E1 有玩家夹具与无玩家场景使用独立固定输入')
}

// ============================================================================
// F. 真实序列化、旧版恢复、多世界与主备策略
// ============================================================================
section('F. 真实序列化、旧版恢复、多世界与主备策略')

class MemoryStorage implements Storage {
  private store = new Map<string, string>()
  get length(): number { return this.store.size }
  clear(): void { this.store.clear() }
  getItem(key: string): string | null { return this.store.get(key) ?? null }
  key(index: number): string | null { return [...this.store.keys()][index] ?? null }
  removeItem(key: string): void { this.store.delete(key) }
  setItem(key: string, value: string): void { this.store.set(key, value) }
}
const memoryStorage = new MemoryStorage()
;(globalThis as any).window = { localStorage: memoryStorage }
;(globalThis as any).localStorage = memoryStorage

function makeSave(npcs: NPCCreator[] = makeInitialFixture(INITIAL_NPCS), runId = 'run-platform-baseline'): GameSave {
  const { save } = withSeededRandom(7101, () =>
    buildNewRunSnapshot(createDefaultLegacyProfile(), { profession: 'WRITER' }, 123456),
  )
  save.runId = runId
  save.state.platformEcosystem = ecosystemState(clone(npcs))
  return save
}

{
  const save = makeSave(makeMixedStatusFixture(INITIAL_NPCS))
  save.state.platformEcosystem.interactions = [
    { id: 'interaction_9', day: 1, platformId: 'ZHONGDIAN', npcId: 'npc_99', npcName: '旧作者', type: 'PRAISE', text: '保留原文' },
  ]
  const raw = serializeSave(save)
  const restored = deserializeSave(raw)
  assert(
    restored.status === 'valid' &&
      stableStringify(restored.status === 'valid' ? restored.data.state.platformEcosystem : null) ===
        stableStringify(save.state.platformEcosystem) &&
      restored.status === 'valid' && serializeSave(restored.data) === raw,
    'F1/B9 真实 v2 序列化与反序列化完整保留五类生态、混合状态和原始顺序',
  )
}

{
  const current = makeSave()
  const v1 = clone(current) as any
  v1.schemaVersion = 1
  delete v1.state.writerCareerProfile.platformCareer.HEIMAO
  delete v1.state.yearStartSnapshot.writerCareerProfile.HEIMAO
  const restored = deserializeSave(serializeSave(v1))
  assert(
    restored.status === 'valid' &&
      restored.data.schemaVersion === 2 &&
      stableStringify(restored.data.state.platformEcosystem) === stableStringify(current.state.platformEcosystem),
    'F2 合法 v1 四平台旧档经真实 v1→v2 路径恢复且生态不变',
  )
  if (restored.status === 'valid') {
    const fromV1 = withSeededRandom(7201, (random) => simulatePlatformDaily(restored.data.state.platformEcosystem.npcs, undefined, [], [], 2, random.rng))
    const fromV2 = withSeededRandom(7201, (random) => simulatePlatformDaily(current.state.platformEcosystem.npcs, undefined, [], [], 2, random.rng))
    assertEqual(fromV1, fromV2, 'F2 v1→v2 恢复后的首次生态日结与同源 v2 完全一致')
  }
}

{
  memoryStorage.clear()
  const save = makeSave()
  const write = writeSave(save)
  const loaded = loadSave()
  assert(
    write.status === 'success' && loaded.status === 'valid' &&
      stableStringify(loaded.status === 'valid' ? loaded.data.state.platformEcosystem : null) === stableStringify(save.state.platformEcosystem),
    'F3 旧全局存档走真实 writeSave/loadSave 并保留完整生态',
  )
}

const WORLD_A = 'world-platform-baseline-a'
const WORLD_B = 'world-platform-baseline-b'
function worldMeta(worldId: string) {
  return { worldId, name: worldId, createdAt: 1, updatedAt: 1, lastPlayedAt: 1, deletedAt: null }
}
function seedWorld(worldId: string, save: GameSave): void {
  const registry = saveWorldRegistry({ schemaVersion: 1, currentWorldId: worldId, worlds: [worldMeta(worldId)] })
  const legacy = writeWorldLegacy(worldId, createDefaultLegacyProfile())
  const stored = writeWorldSave(worldId, save)
  if (registry.status !== 'success' || legacy.status !== 'success' || stored.status !== 'success') {
    throw new Error(`世界测试夹具写入失败: ${worldId}`)
  }
}

{
  memoryStorage.clear()
  resetWorldBoot()
  const saveA = makeSave(makeInitialFixture(INITIAL_NPCS), 'run-world-a')
  const changedB = makeInitialFixture(INITIAL_NPCS).reverse()
  const saveB = makeSave(changedB, 'run-world-b')
  seedWorld(WORLD_A, saveA)
  const rawA = memoryStorage.getItem(worldSaveKeys(WORLD_A).primary)
  const bootA = runWorldBootSync()
  assert(bootA.status === 'restored' && stableStringify(bootA.save.data.state.platformEcosystem) === stableStringify(saveA.state.platformEcosystem), 'F3/F4 多世界启动真实恢复世界 A 的完整生态')

  const registryBoth = saveWorldRegistry({ schemaVersion: 1, currentWorldId: WORLD_A, worlds: [worldMeta(WORLD_A), worldMeta(WORLD_B)] })
  const legacyB = writeWorldLegacy(WORLD_B, createDefaultLegacyProfile())
  const storedB = writeWorldSave(WORLD_B, saveB)
  assert(registryBoth.status === 'success' && legacyB.status === 'success' && storedB.status === 'success', 'F3 世界 B 使用独立存档与遗产键')
  const switchedB = setCurrentWorld(WORLD_B)
  resetWorldBoot()
  const bootB = runWorldBootSync()
  assert('ok' in switchedB && bootB.status === 'restored' && stableStringify(bootB.save.data.state.platformEcosystem) === stableStringify(saveB.state.platformEcosystem), 'F4 世界 A→B 后恢复 B 的独立生态及 NPC 顺序')

  const switchedA = setCurrentWorld(WORLD_A)
  resetWorldBoot()
  const bootBackA = runWorldBootSync()
  assert(
    'ok' in switchedA && bootBackA.status === 'restored' &&
      stableStringify(bootBackA.save.data.state.platformEcosystem) === stableStringify(saveA.state.platformEcosystem) &&
      memoryStorage.getItem(worldSaveKeys(WORLD_A).primary) === rawA,
    'F4 世界 A→B→A 后 A 生态与原始存档字节保持，不被 B 覆盖',
  )
}

{
  memoryStorage.clear()
  resetWorldBoot()
  const save = makeSave()
  seedWorld(WORLD_A, save)
  const keys = worldSaveKeys(WORLD_A)
  const serialized = serializeSave(save)
  memoryStorage.setItem(keys.primary, '{broken')
  memoryStorage.setItem(keys.temp, serialized)
  const lowLevel = loadWorldSave(WORLD_A)
  assert(
    lowLevel.status === 'valid' && memoryStorage.getItem(keys.primary) === serialized && memoryStorage.getItem(keys.temp) === null &&
      loadWorldLegacy(WORLD_A).status === 'valid',
    'F5 低层 loader 在主档损坏且临时档有效时实际提升临时档并保留生态',
  )

  memoryStorage.setItem(keys.primary, '{broken')
  memoryStorage.setItem(keys.temp, serialized)
  resetWorldBoot()
  const before = { primary: memoryStorage.getItem(keys.primary), temp: memoryStorage.getItem(keys.temp) }
  const boot = runWorldBootSync()
  assert(
    boot.status === 'world_blocked' && boot.reasons.includes('save_not_primary') &&
      memoryStorage.getItem(keys.primary) === before.primary && memoryStorage.getItem(keys.temp) === before.temp,
    'F5 应用启动采用 primary-only，阻断同一临时恢复场景且不提升、不删除、不覆盖',
  )
}

// ============================================================================
// G. 365 日固定 golden：主组、有玩家组及两个辅助种子
// ============================================================================
section('G. 365 日固定 golden：主组、有玩家组及两个辅助种子')

type LongComparable = LongSimulationResult | LongSimulationGolden
function longSummary(source: LongComparable) {
  return {
    seed: source.seed,
    simulatedDays: source.simulatedDays,
    hasPlayerProject: source.hasPlayerProject,
    playerProjectUpdatedByPlatformEngine: source.playerProjectUpdatedByPlatformEngine,
    playerProjectUnchanged: source.playerProjectUnchanged,
    initialNpcCount: source.initialNpcCount,
    finalNpcCount: source.finalNpcCount,
    uniqueNpcIdCount: source.uniqueNpcIdCount,
    addedNpcCount: source.addedNpcCount,
    completedCount: source.completedCount,
    abandonedCount: source.abandonedCount,
    hiatusCount: source.hiatusCount,
    activeCount: source.activeCount,
    duplicateNpcIds: source.duplicateNpcIds,
    interactionsGenerated: source.interactionsGenerated,
    rumorsGenerated: source.rumorsGenerated,
    retainedInteractions: source.retainedInteractions,
    retainedRumors: source.retainedRumors,
    ecosystemBytesInitial: source.ecosystemBytesInitial,
    ecosystemBytesFinal: source.ecosystemBytesFinal,
    ecosystemBytesDelta: source.ecosystemBytesDelta,
    initialRngCalls: source.initialRngCalls,
    finalRngCallsBeforeProbe: source.finalRngCallsBeforeProbe,
    finalRngStateBeforeProbe: source.finalRngStateBeforeProbe,
    nextRandomValues: source.nextRandomValues,
    initialRawDigest: source.initialRawDigest,
    finalRawDigest: source.finalRawDigest,
    initialSemanticDigest: source.initialSemanticDigest,
    finalSemanticDigest: source.finalSemanticDigest,
    finalPlayerRankings: source.finalPlayerRankings,
  }
}

const digestCategories = ['npcs', 'leaderboards', 'interactions', 'rumors', 'memeTrends', 'semantic'] as const
for (const golden of LONG_SIMULATION_GOLDENS) {
  const actual = runLongPlatformSimulation({
    seed: golden.seed,
    playerProject: golden.hasPlayerProject ? makePlayerProject() : undefined,
    unlockedMemes: golden.hasPlayerProject ? [makeUnlockedMeme()] : [],
  })
  assertEqual(longSummary(actual), longSummary(golden), `G ${golden.label} 固定汇总、体积、玩家排名及 RNG 后续状态`)
  assertEqual(actual.daily.map(dailyCountTuple), golden.dailyCounts, `G ${golden.label} 每日 NPC 状态、补位、完结弃更、互动传闻、保留数及随机次数`)

  // 日期优先：先求每类最早差异日，再取六类中的最早一天，
  // 避免先检查的类别在后期出现差异时掩盖其他类别更早的差异。
  const firstMismatchByCategory: Array<{
    category: typeof digestCategories[number]
    day: number
    actual: string
    expected: string
  }> = []
  for (const category of digestCategories) {
    const actualHashes = decodeDailyDigests(encodeDailyDigests(actual.daily, category), 365)
    const expectedHashes = decodeDailyDigests(golden.dailyDigests[category], 365)
    for (let index = 0; index < expectedHashes.length; index++) {
      if (actualHashes[index] !== expectedHashes[index]) {
        firstMismatchByCategory.push({
          category,
          day: actual.daily[index].day,
          actual: actualHashes[index],
          expected: expectedHashes[index],
        })
        break
      }
    }
  }
  let earliestMismatch: (typeof firstMismatchByCategory)[number] | null = null
  for (const mismatch of firstMismatchByCategory) {
    if (!earliestMismatch || mismatch.day < earliestMismatch.day) earliestMismatch = mismatch
  }
  if (earliestMismatch) {
    console.log(`    各类别最早差异日：${firstMismatchByCategory
      .map((item) => `${item.category}@day${item.day}`)
      .join('、')}`)
    const mismatchIndex = actual.daily.findIndex((summary) => summary.day === earliestMismatch!.day)
    console.log(`    最早差异日实际摘要：${JSON.stringify(actual.daily[mismatchIndex])}`)
    console.log(`    最早差异日固定计数：${JSON.stringify(golden.dailyCounts[mismatchIndex])}`)
  }
  assert(
    earliestMismatch === null,
    `G ${golden.label} 六类逐日摘要固定${
      earliestMismatch
        ? `；最早差异 day${earliestMismatch.day} 类别 ${earliestMismatch.category}：${earliestMismatch.actual} != ${earliestMismatch.expected}`
        : ''
    }`,
  )
  assertEqual(
    actual.milestones.map((summary) => ({
      day: summary.day,
      counts: dailyCountTuple(summary),
      digests: summary.digests,
    })),
    golden.milestones,
    `G ${golden.label} 第 2/61/122/183/244/305/366 日关键节点完整摘要`,
  )
  console.log(`P3_B1_B1_365 ${golden.label} ${JSON.stringify(longSummary(actual))}`)
}

{
  const main = LONG_SIMULATION_GOLDENS.find((golden) => golden.seed === BASELINE_SEED && !golden.hasPlayerProject)
  assert(
    main !== undefined && main.initialNpcCount === 20 && main.finalNpcCount === 26 &&
      main.addedNpcCount === 6 && main.completedCount === 0 && main.abandonedCount === 6 &&
      main.uniqueNpcIdCount === 26 && main.ecosystemBytesInitial === 9510 &&
      main.ecosystemBytesFinal === 24371,
    'G 主种子逐项保留 P3-B1-A 已验收的 20→26、6 新增、6 弃更及 9510→24371 字节（S3-B1 松果、S4-B 南窗、S5-B 黑猫新增作品分类与简介后重新捕获）',
  )
  const player = LONG_SIMULATION_GOLDENS.find((golden) => golden.hasPlayerProject)
  assert(
    player?.playerProjectUpdatedByPlatformEngine === false && player.playerProjectUnchanged,
    'G 有玩家 365 日组明确为纯平台模拟；玩家作品不随该引擎同步推进，真实 Hook 推进另测',
  )
  assert(LONG_SIMULATION_GOLDENS.length === 4, 'G 两个主场景之外另含两个辅助固定种子，验证基线工具通用性')
}

console.log(`\n=== P3-B1-B1 平台行为基线：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
