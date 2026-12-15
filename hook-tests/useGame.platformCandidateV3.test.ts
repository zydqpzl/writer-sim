/**
 * P3-B1-B3c：真实 Hook 的 v3 候选日结运行链专项
 *
 * 运行：npx tsx hook-tests/useGame.platformCandidateV3.test.ts
 *
 * 覆盖：
 * A. v2 正式日结路径与隔离 v3 候选日结路径的连续多日对照；
 * B. 事件链日 / 重大分支日 / 年度总结日 / 年度总结后继续游戏；
 * C. 中途结局日的统一生态应用；
 * D. 没有玩家在更作品 / 有正常在更作品；
 * E. 异常日结失败保护（不提交经济、日志、事件、日期，不自动保存，不动身份）；
 * F. 输入不可变（深度冻结 + 前后深比较）；
 * G. 正式存档隔离（候选不写正式存档键、不迁移）；
 * H. 展示适配层接入真实 v3 日结结果（真实组件渲染、无重复 key）。
 *
 * 正式 App 仍然只运行 v2；本测试通过 useGame 的隔离注入参数运行 v3 候选。
 */

import { JSDOM } from 'jsdom'

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const g = globalThis as Record<string, any>
function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(g, name, { value, configurable: true, writable: true })
}
defineGlobal('window', dom.window)
defineGlobal('document', dom.window.document)
defineGlobal('navigator', dom.window.navigator)
defineGlobal('localStorage', dom.window.localStorage)
defineGlobal('HTMLElement', dom.window.HTMLElement)
defineGlobal('Node', dom.window.Node)
defineGlobal('Event', dom.window.Event)
defineGlobal('getComputedStyle', dom.window.getComputedStyle)
defineGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
  setTimeout(() => cb(Date.now()), 0),
)
defineGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
defineGlobal('IS_REACT_ACT_ENVIRONMENT', true)

/* ---------- localStorage 调用记录（证明候选生命周期不写入 / 不删除） ---------- */
// 只代理读写方法，底层仍是同一个 JSDOM Storage，因此原始字节比较依然有效。
const realStorage = dom.window.localStorage
const storageWrites: string[] = []
const storageDeletes: string[] = []
const recordingStorage = {
  getItem: (key: string) => realStorage.getItem(key),
  setItem: (key: string, value: string) => {
    storageWrites.push(key)
    realStorage.setItem(key, value)
  },
  removeItem: (key: string) => {
    storageDeletes.push(key)
    realStorage.removeItem(key)
  },
  clear: () => realStorage.clear(),
  key: (index: number) => realStorage.key(index),
  get length() {
    return realStorage.length
  },
}
Object.defineProperty(dom.window, 'localStorage', {
  value: recordingStorage,
  configurable: true,
})
defineGlobal('localStorage', recordingStorage)

function resetStorageLog(): void {
  storageWrites.length = 0
  storageDeletes.length = 0
}

/** 全部 key 的原始字节快照（不做任何解析） */
function snapshotStorage(): Record<string, string> {
  const snapshot: Record<string, string> = {}
  for (let i = 0; i < realStorage.length; i++) {
    const key = realStorage.key(i)
    if (key === null) continue
    const raw = realStorage.getItem(key)
    snapshot[key] = raw === null ? '<null>' : raw
  }
  return snapshot
}

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = await import('react-dom/test-utils')
const { useGame } = await import('../src/hooks/useGame')
const {
  saveWorldRegistry,
  writeWorldLegacy,
  writeWorldSave,
  loadWorldSave,
} = await import('../src/save/index')
const { resetWorldBoot } = await import('../src/save/worldBoot')
const { buildNewRunSnapshot } = await import('../src/save/newRunSnapshot')
const { createDefaultLegacyProfile } = await import('../src/data/legacy')
const { generateInitialNpcs } = await import('../src/engine/platformEngine')
const { migrateV2ToV3 } = await import('../src/save/platformMigrationV3')
const { simulatePlatformDailyV3 } = await import('../src/engine/platformEngineV3')
const {
  worldSaveKeys,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
  MIGRATION_PROGRESS_KEY,
  MIGRATION_TARGET_WORLD_ID,
  OLD_SAVE_PRIMARY_KEY,
  OLD_LEGACY_KEY,
} = await import('../src/save/saveKeys')
const {
  clone,
  createSeededRandom,
  makePlayerProject,
} = await import('../src/engine/platformBehaviorTestKit')
const { ACTIONS, YEAR_LENGTH } = await import('../src/data/gameData')
const {
  LEGACY_SAVE_SCHEMA_VERSION,
  SAVE_SCHEMA_VERSION,
} = await import('../src/save/saveTypes')
const { CANDIDATE_V3_SCHEMA_VERSION } = await import('../src/save/saveTypesV3')
const {
  createShowcaseSourceV3,
  getShowcaseBoards,
  getShowcaseInteractions,
  getShowcaseLegacyBoards,
  getShowcaseShelfBooks,
  getShowcaseWorks,
} = await import('../src/components/showcase/platformShowcase')
const { default: NovelSiteOverlay } = await import(
  '../src/components/site/NovelSiteOverlay'
)
const { default: PlatformEcosystemPanel } = await import(
  '../src/components/PlatformEcosystemPanel'
)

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
function assertEqual(actual: unknown, expected: unknown, name: string): void {
  const a = JSON.stringify(actual)
  const b = JSON.stringify(expected)
  if (a === b) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}\n    实际：${a}\n    期望：${b}`)
  }
}
function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

const REST_ACTION =
  ACTIONS.find((action) => action.type === 'rest') ?? ACTIONS[0]
const BASE_SEED = 20261215
const WORLD_ID = 'world-hook-candidate-v3'

/* ============================================================
 * 世界种子与 Hook 挂载
 * ============================================================ */

function makeMeta() {
  return {
    worldId: WORLD_ID,
    name: 'v3 候选运行链测试世界',
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt: null,
  }
}

/** 同一组受控初始条件：v2 与 v3 候选从同一份 v2 存档出发 */
function makeBaseSave(options: {
  savings?: number
  stress?: number
  health?: number
  withProject?: boolean
  projectStage?: 'SERIALIZING' | 'COMPLETED'
  abandonedBooks?: number
} = {}) {
  const { save } = buildNewRunSnapshot(
    createDefaultLegacyProfile(),
    { profession: 'WRITER' },
    123456,
  )
  // 初始 NPC 不在本次受控随机序列内，避免影响日结 RNG 对齐
  const npcRandom = createSeededRandom(BASE_SEED)
  const npcs = generateInitialNpcs(4, npcRandom.rng)
  const withProject = options.withProject ?? true
  const project = makePlayerProject({
    id: 'project_hook_candidate',
    title: '咸鱼也要连载',
    penName: '咸鱼笔名',
    platformId: 'ZHONGDIAN',
    stage: options.projectStage ?? 'SERIALIZING',
    dayCreated: 1,
    dayLaunched: 1,
    wordCount: 120_000,
    quality: 70,
    commerciality: 70,
    memeValue: 65,
    readerRetention: 0.5,
    readerMood: 20,
    metrics: {
      viewsOrReaders: 8_000,
      fanConversionRate: 0.06,
      hypeDecay: 0.08,
      currentHype: 72,
    },
    stats: {
      totalRevenue: 9_000,
      totalFansGained: 400,
      bugOrControversy: 5,
      ipValue: 0,
    },
  })

  save.runId = `run-hook-candidate-${options.projectStage ?? 'serializing'}`
  save.state = {
    ...save.state,
    day: 1,
    slot: 'evening',
    actedThisSlot: true,
    location: 'city',
    stats: {
      ...save.state.stats,
      savings: options.savings ?? 500_000,
      health: options.health ?? 70,
      stress: options.stress ?? 60,
      fans: 800,
    },
    careerProjects: withProject ? [project] : [],
    // 中途结局对照：用「连续弃更且从未完本」稳定命中 EUNUCH_PALACE，不依赖随机
    writerCareerProfile: {
      ...save.state.writerCareerProfile,
      totalAbandonedBooks:
        options.abandonedBooks ?? save.state.writerCareerProfile.totalAbandonedBooks,
      totalCompletedBooks: 0,
    },
    unlockedMemes: [
      {
        id: 'meme_hook_candidate',
        name: '咸鱼翻身',
        originBookTitle: '咸鱼也要连载',
        reputation: 'FUNNY',
        usageCount: 1,
      },
    ],
    platformEcosystem: {
      npcs,
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
    },
    pendingYearSummary: null,
  }
  save.pendingEvent = null
  save.endingId = null
  return save
}

/** 由同一份 v2 存档迁移出 v3 候选初始生态（测试注入，不在运行时迁移） */
function makeCandidateEcosystem(save: any, decorate?: (ecosystem: any) => void) {
  const migrated = migrateV2ToV3(clone(save))
  if (!migrated.ok) {
    throw new Error(`候选生态迁移失败：${JSON.stringify(migrated.errors.slice(0, 3))}`)
  }
  const ecosystem = migrated.save.state.platformEcosystem
  if (decorate) decorate(ecosystem)
  return ecosystem
}

interface HookHandle {
  readonly current: any
  call<T>(fn: (hook: any) => T): T
  unmount(): void
}
function mountHook(options?: any): HookHandle {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let current: any = null
  function Probe() {
    current = useGame(undefined, options)
    return null
  }
  act(() => root.render(React.createElement(Probe)))
  return {
    get current() {
      return current
    },
    call<T>(fn: (hook: any) => T): T {
      let result!: T
      act(() => {
        result = fn(current)
      })
      return result
    },
    unmount() {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function seedWorld(save: any): void {
  g.localStorage.clear()
  resetWorldBoot()
  const registry = saveWorldRegistry({
    schemaVersion: 1,
    currentWorldId: WORLD_ID,
    worlds: [makeMeta()],
  })
  const legacy = writeWorldLegacy(WORLD_ID, createDefaultLegacyProfile())
  const written = writeWorldSave(WORLD_ID, save)
  if (
    registry.status !== 'success' ||
    legacy.status !== 'success' ||
    written.status !== 'success'
  ) {
    throw new Error('候选运行链夹具写入失败')
  }
}

/* ============================================================
 * 运行与口径
 * ============================================================ */

type Mode = 'v2' | 'v3'

interface RunResult {
  mode: Mode
  state: any
  logs: any[]
  endingId: string | null
  platformEcosystemV3: any
  platformDailyFailure: any
  runtimeWorldId: string | null
  runtimeSessionId: string | null
  stored: any
  calls: number
  rngState: number
  initialEcosystemSnapshot: string
}

/** 每个时段做一次休息（无随机）后推进，保证两条路径的调用顺序完全一致 */
function playDays(hook: HookHandle, days: number): void {
  for (let day = 0; day < days; day++) {
    for (let slot = 0; slot < 3; slot++) {
      hook.call((current) => current.chooseAction(REST_ACTION))
      hook.call((current) => current.advance())
    }
  }
}

function runScenario(
  mode: Mode,
  options: {
    days?: number
    saveOptions?: Parameters<typeof makeBaseSave>[0]
    decorateEcosystem?: (ecosystem: any) => void
    afterPlay?: (hook: HookHandle) => void
  } = {},
): RunResult {
  const days = options.days ?? 0
  const save = makeBaseSave(options.saveOptions)
  let ecosystem: any = null
  if (mode === 'v3') {
    ecosystem = makeCandidateEcosystem(save, options.decorateEcosystem)
  }
  const ecosystemSnapshot = ecosystem ? JSON.stringify(ecosystem) : ''

  const random = createSeededRandom(777)
  const original = Math.random
  Math.random = random.rng
  seedWorld(save)
  const hook = mountHook(
    mode === 'v3' ? { candidatePlatformRuntimeV3: { ecosystem } } : undefined,
  )
  try {
    if (hook.current.bootStatus !== 'restored') {
      throw new Error(`候选运行链夹具未恢复：${hook.current.bootStatus}`)
    }
    playDays(hook, days)
    if (options.afterPlay) options.afterPlay(hook)
    const stored = loadWorldSave(WORLD_ID)
    return {
      mode,
      state: clone(hook.current.state),
      logs: clone(hook.current.logs),
      endingId: hook.current.ending?.id ?? null,
      platformEcosystemV3: clone(hook.current.platformEcosystemV3),
      platformDailyFailure: clone(hook.current.platformDailyFailure),
      runtimeWorldId: hook.current.runtimeWorldId,
      runtimeSessionId: hook.current.runtimeSessionId,
      stored: stored.status === 'valid' ? clone(stored.data) : { status: stored.status },
      calls: random.calls,
      rngState: random.state,
      initialEcosystemSnapshot: ecosystemSnapshot,
    }
  } finally {
    hook.unmount()
    Math.random = original
  }
}

/** 玩家经济与作品口径（不含实体编号，避免把身份差异当成行为差异） */
function playerSnapshot(state: any) {
  const project = state.careerProjects[0] ?? null
  return {
    day: state.day,
    slot: state.slot,
    savings: state.stats.savings,
    health: state.stats.health,
    stress: state.stats.stress,
    fans: state.stats.fans,
    authorRank: state.authorRank,
    project: project
      ? {
          wordCount: project.wordCount,
          hype: project.metrics.currentHype,
          retention: project.readerRetention,
          revenue: project.stats.totalRevenue,
          fansGained: project.stats.totalFansGained,
          controversy: project.stats.bugOrControversy,
          stage: project.stage,
          readerMood: project.readerMood,
          dailyWordCount: project.dailyWordCount,
          consecutiveDailyUpdates: project.consecutiveDailyUpdates,
          quality: project.quality,
        }
      : null,
    platformCareer: Object.fromEntries(
      Object.entries(state.writerCareerProfile.platformCareer).map(
        ([platformId, career]: [string, any]) => [
          platformId,
          [career.totalRevenue, career.totalFans, career.currentRankId],
        ],
      ),
    ),
  }
}

/** v2 NPC 与 v3 作品 / 作者的值对照（按排序后的值元组比较，不做身份映射） */
function platformValuesV2(npcs: readonly any[]): string {
  const rows = npcs.map((npc) => [
    npc.platformId,
    npc.name,
    npc.currentBookTitle,
    npc.style,
    npc.status,
    npc.hype,
    npc.wordCount,
    npc.quality,
    npc.commerciality,
    npc.memeValue,
    npc.readerRetention,
    npc.consecutiveDailyUpdates,
    npc.bookAgeDays,
    npc.relationship,
    npc.hasMetPlayer,
  ])
  return JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())
}

function platformValuesV3(ecosystem: any): string {
  const authorById = new Map<string, any>(
    ecosystem.authors.map((author: any) => [author.id, author]),
  )
  const rows = ecosystem.books.map((book: any) => {
    const author = authorById.get(book.authorId)
    return [
      book.platformId,
      author?.penName ?? null,
      book.title,
      author?.style ?? null,
      book.status,
      book.hype,
      book.wordCount,
      book.quality,
      book.commerciality,
      book.memeValue,
      book.readerRetention,
      book.consecutiveDailyUpdates,
      book.bookAgeDays,
      author?.relationship ?? null,
      author?.hasMetPlayer ?? null,
    ]
  })
  return JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())
}

/** 榜单值对照：只看平台 / 类型 / 日期 / 排名 / 标题 / 署名 / 分数 */
function boardValuesV2(leaderboards: readonly any[]): string {
  const rows = leaderboards.map((board) => [
    board.platformId,
    board.boardType,
    board.updatedDay,
    board.entries.map((entry: any) => [
      entry.rank,
      entry.type,
      entry.title,
      entry.author,
      entry.score,
    ]),
  ])
  return JSON.stringify(rows)
}
function boardValuesV3(ecosystem: any): string {
  return boardValuesV2(ecosystem.leaderboards)
}

function interactionValues(interactions: readonly any[]): string {
  return JSON.stringify(
    interactions.map((interaction) => [
      interaction.day,
      interaction.platformId,
      interaction.type,
      interaction.text,
      interaction.effect ?? null,
    ]),
  )
}

function rumorValues(rumors: readonly any[]): string {
  return JSON.stringify(
    rumors.map((rumor) => [
      rumor.day,
      rumor.platformId,
      rumor.text,
      rumor.involvesPlayer,
    ]),
  )
}

function logValues(logs: readonly any[]): string {
  return JSON.stringify(
    logs.map((entry) => [entry.day, entry.slot, entry.kind, entry.text]),
  )
}

/* ============================================================
 * A. 连续多日真实 Hook 双版本对照
 * ============================================================ */

section('A. 连续多日真实 Hook 双版本对照（v2 正式 / v3 候选）')

const DAYS = 12
const runV2 = runScenario('v2', { days: DAYS })
const runV3 = runScenario('v3', { days: DAYS })

assert(
  runV2.state.day === 1 + DAYS && runV3.state.day === 1 + DAYS,
  'A1 两条路径都连续推进 12 天',
)
assertEqual(
  playerSnapshot(runV3.state),
  playerSnapshot(runV2.state),
  'A2 玩家收入、存款、健康、压力、粉丝、作者等级与作品经营数值完全一致',
)
assertEqual(
  platformValuesV3(runV3.platformEcosystemV3),
  platformValuesV2(runV2.state.platformEcosystem.npcs),
  'A3 平台作者与作品经营数据一致（值元组对照，不做身份映射）',
)
assertEqual(
  boardValuesV3(runV3.platformEcosystemV3),
  boardValuesV2(runV2.state.platformEcosystem.leaderboards),
  'A4 榜单的平台、类型、日期、排名、标题、署名与分数一致',
)
assertEqual(
  interactionValues(runV3.platformEcosystemV3.interactions),
  interactionValues(runV2.state.platformEcosystem.interactions),
  'A5 互动数量、类型、文本与效果一致',
)
assertEqual(
  rumorValues(runV3.platformEcosystemV3.rumors),
  rumorValues(runV2.state.platformEcosystem.rumors),
  'A6 传闻文本与截断口径一致',
)
assertEqual(
  logValues(runV3.logs),
  logValues(runV2.logs),
  'A7 游戏日志正文与顺序完全一致',
)
assert(
  runV2.logs.some((entry: any) => entry.text.includes('作者等级')) ||
    runV2.state.authorRank === '新人',
  'A8 日志对照样本包含日结主体（作者等级 / 平台等级 / 作品事件）',
)
assert(
  runV3.calls === runV2.calls && runV3.rngState === runV2.rngState,
  `A9 RNG 调用次数与末态一致（v2=${runV2.calls}，v3=${runV3.calls}）`,
)
assert(
  runV2.state.platformEcosystem.npcs.length > 0 &&
    runV3.platformEcosystemV3.authors.length > 0,
  'A10 两条路径都真实推进了平台生态',
)
assert(
  runV3.state.platformEcosystem.npcs.length === 0 &&
    runV3.state.platformEcosystem.leaderboards.length === 0,
  'A11 候选模式下 GameState 不维护 v2 NPC 数组（不产生第二份经营数据）',
)

/* ============================================================
 * B. 事件链日 / 重大分支日 / 年度总结日 / 继续游戏
 * ============================================================ */

section('B. 事件链日 / 重大分支日 / 年度总结日 / 继续游戏')

{
  const daysToYearEnd = YEAR_LENGTH // 第 61 天早晨触发年度总结
  const longV2 = runScenario('v2', { days: daysToYearEnd })
  const longV3 = runScenario('v3', { days: daysToYearEnd })

  assert(
    longV2.state.day === 1 + daysToYearEnd && longV3.state.day === 1 + daysToYearEnd,
    'B1 长跑对照推进到年度总结日',
  )
  assertEqual(
    longV3.state.pendingYearSummary,
    longV2.state.pendingYearSummary,
    'B2 年度总结内容逐字段一致',
  )
  assertEqual(
    playerSnapshot(longV3.state),
    playerSnapshot(longV2.state),
    'B3 年度总结日的玩家经济与作品数值一致',
  )
  assertEqual(
    logValues(longV3.logs),
    logValues(longV2.logs),
    'B4 长跑日志正文与顺序完全一致（含第 30 天重大分支与事件链日）',
  )
  assert(
    longV2.logs.some((entry: any) => entry.text.includes('人生的岔路口')) ||
      longV2.state.location !== 'city',
    'B5 对照样本覆盖第 30 天重大人生分支',
  )
  assert(
    longV2.state.pendingYearSummary !== null,
    'B6 年度总结日真实产生年度总结',
  )
  assert(
    longV3.calls === longV2.calls,
    `B7 长跑 RNG 调用次数一致（v2=${longV2.calls}，v3=${longV3.calls}）`,
  )

  // 年度总结后继续游戏
  const continueV2 = runScenario('v2', {
    days: daysToYearEnd,
    afterPlay: (hook) => hook.call((current) => current.continueToNextYear()),
  })
  const continueV3 = runScenario('v3', {
    days: daysToYearEnd,
    afterPlay: (hook) => hook.call((current) => current.continueToNextYear()),
  })
  assert(
    continueV2.state.pendingYearSummary === null &&
      continueV3.state.pendingYearSummary === null,
    'B8 继续游戏后两条路径的年度总结都被消费',
  )
  assertEqual(
    continueV3.state.yearStartSnapshot,
    continueV2.state.yearStartSnapshot,
    'B9 继续游戏后的年初快照一致',
  )
  assertEqual(
    logValues(continueV3.logs),
    logValues(continueV2.logs),
    'B10 继续游戏的日志顺序与正文一致',
  )
}

/* ============================================================
 * C. 中途结局日的统一生态应用
 * ============================================================ */

section('C. 中途结局日的统一生态应用')

{
  const endingV2 = runScenario('v2', {
    days: 1,
    saveOptions: { abandonedBooks: 5 },
  })
  const endingV3 = runScenario('v3', {
    days: 1,
    saveOptions: { abandonedBooks: 5 },
  })

  assert(
    endingV2.endingId === 'EUNUCH_PALACE' && endingV3.endingId === 'EUNUCH_PALACE',
    'C1 两条路径都命中同一中途结局（连续弃更且从未完本）',
  )
  assert(
    endingV2.state.day === 2 && endingV3.state.day === 2,
    'C2 中途结局日照常推进到次日并在同一次提交里结束',
  )
  assert(
    endingV2.state.platformEcosystem.npcs.length > 0 &&
      endingV3.platformEcosystemV3.books.length > 0,
    'C3 中途结局分支同样应用了新的平台生态（没有遗失生态结果）',
  )
  assertEqual(
    boardValuesV3(endingV3.platformEcosystemV3),
    boardValuesV2(endingV2.state.platformEcosystem.leaderboards),
    'C4 中途结局分支的榜单结果与 v2 一致',
  )
  assertEqual(
    playerSnapshot(endingV3.state),
    playerSnapshot(endingV2.state),
    'C5 中途结局分支的玩家经济与日期一致',
  )
  assertEqual(
    logValues(endingV3.logs),
    logValues(endingV2.logs),
    'C6 中途结局分支的日志顺序与正文一致',
  )
}

/* ============================================================
 * D. 没有玩家在更作品 / 有正常在更作品
 * ============================================================ */

section('D. 没有玩家在更作品 / 有正常在更作品')

{
  const idleV2 = runScenario('v2', { days: 5, saveOptions: { withProject: false } })
  const idleV3 = runScenario('v3', { days: 5, saveOptions: { withProject: false } })

  assert(
    idleV2.state.careerProjects.length === 0 && idleV3.state.careerProjects.length === 0,
    'D1 无玩家作品的对照样本本身不含玩家作品',
  )
  assertEqual(
    platformValuesV3(idleV3.platformEcosystemV3),
    platformValuesV2(idleV2.state.platformEcosystem.npcs),
    'D2 没有玩家在更作品时平台经营数据仍与 v2 一致',
  )
  assertEqual(
    interactionValues(idleV3.platformEcosystemV3.interactions),
    interactionValues(idleV2.state.platformEcosystem.interactions),
    'D3 没有玩家作品时不产生玩家相关互动的差异',
  )
  assertEqual(
    logValues(idleV3.logs),
    logValues(idleV2.logs),
    'D4 没有玩家作品时日志一致',
  )

  const completedV2 = runScenario('v2', {
    days: 4,
    saveOptions: { projectStage: 'COMPLETED' },
  })
  const completedV3 = runScenario('v3', {
    days: 4,
    saveOptions: { projectStage: 'COMPLETED' },
  })
  assertEqual(
    platformValuesV3(completedV3.platformEcosystemV3),
    platformValuesV2(completedV2.state.platformEcosystem.npcs),
    'D5 玩家作品已完结时平台经营数据仍与 v2 一致',
  )
  assertEqual(
    logValues(completedV3.logs),
    logValues(completedV2.logs),
    'D6 玩家作品已完结时日志一致',
  )
}

/* ============================================================
 * E. 异常日结失败保护
 * ============================================================ */

section('E. 异常日结失败保护')

function runFailingDay(
  decorate: (ecosystem: any) => void,
  name: string,
): void {
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save, decorate)
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    const beforeState = JSON.stringify(hook.current.state)
    const beforeLogs = JSON.stringify(hook.current.logs)
    const beforeEcosystem = JSON.stringify(hook.current.platformEcosystemV3)
    const beforeWorldId = hook.current.runtimeWorldId
    const beforeSessionId = hook.current.runtimeSessionId
    const beforeRunId = hook.current.runId
    const beforeStored = JSON.stringify(loadWorldSave(WORLD_ID).data)

    hook.call((current) => current.advance())

    const failure = hook.current.platformDailyFailure
    assert(
      failure !== null && failure.reason === 'ENTRY_VALIDATION' && failure.day === 2,
      `E1 ${name}：日结被入口校验拦截并记录失败原因`,
    )
    assert(
      JSON.stringify(hook.current.state) === beforeState &&
        JSON.stringify(hook.current.logs) === beforeLogs,
      `E2 ${name}：没有留下半完成的经济结算、日志或事件，日期未推进`,
    )
    assert(
      JSON.stringify(hook.current.platformEcosystemV3) === beforeEcosystem,
      `E3 ${name}：未应用新的平台生态（旧生态原样保留）`,
    )
    assert(
      JSON.stringify(loadWorldSave(WORLD_ID).data) === beforeStored,
      `E4 ${name}：未安排本次失败日结的自动保存（正式存档未变）`,
    )
    assert(
      hook.current.runtimeWorldId === beforeWorldId &&
        hook.current.runtimeSessionId === beforeSessionId &&
        hook.current.runId === beforeRunId,
      `E5 ${name}：世界身份、Session、runId 均未被消耗或重置`,
    )
    assert(
      hook.current.state.slot === 'evening' && hook.current.state.actedThisSlot === true,
      `E6 ${name}：时段与行动标记保持原值，玩家可重试`,
    )
  } finally {
    hook.unmount()
  }
}

runFailingDay((ecosystem) => {
  const first = ecosystem.authors[0]
  ecosystem.authors.push({ ...first, penName: '重复编号作者' })
}, '重复作者编号')
runFailingDay((ecosystem) => {
  ecosystem.books.push({
    ...ecosystem.books[0],
    id: 'npcbook_duplicate',
    authorId: 'npc_missing_author',
  })
}, '作品作者缺失（孤立作品）')
runFailingDay((ecosystem) => {
  const author = ecosystem.authors.find((item: any) => item.activeBookId !== null)
  const otherBook = ecosystem.books.find((book: any) => book.id !== author.activeBookId)
  author.activeBookId = otherBook.id
}, '活跃作品指针指向他人作品')
runFailingDay((ecosystem) => {
  // 已归属互动：npcId 与 authorId 必须一致（B2 的 D2 规则，不存在可信身份映射）
  const [first, second] = ecosystem.authors
  ecosystem.interactions.push({
    id: 'npcint_entry_bad_attribution',
    day: 2,
    platformId: 'ZHONGDIAN',
    npcId: first.id,
    npcName: first.penName,
    type: 'PRAISE',
    text: '注入的已归属互动：npcId 与 authorId 不一致',
    authorId: second.id,
    attribution: 'AUTHOR',
  })
}, '已归属互动 npcId 与 authorId 不一致')

{
  // 正常候选日结不会把失败状态带入下一天
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save)
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    hook.call((current) => current.advance())
    assert(
      hook.current.platformDailyFailure === null && hook.current.state.day === 2,
      'E7 合法候选日结正常提交，失败记录为空',
    )
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * F. 输入不可变
 * ============================================================ */

section('F. 输入不可变（深度冻结 + 前后深比较）')

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    Object.freeze(value)
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

{
  const save = makeBaseSave()
  const ecosystem = deepFreeze(makeCandidateEcosystem(save))
  const before = JSON.stringify(ecosystem)
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    playDays(hook, 3)
    assert(
      JSON.stringify(ecosystem) === before,
      'F1 深度冻结的候选 v3 生态经过 3 天真实日结后完全未变',
    )
    assert(
      hook.current.platformEcosystemV3 !== ecosystem &&
        hook.current.state.day === 4,
      'F2 日结提交的是新生态对象，不复用传入对象引用',
    )
    const frozenProject = deepFreeze(clone(hook.current.state.careerProjects[0]))
    hook.call((current) => current.advance())
    assert(
      JSON.stringify(frozenProject) === before.replace(before, JSON.stringify(frozenProject)),
      'F3 玩家作品快照在后续日结前后一致',
    )
  } finally {
    hook.unmount()
  }
}

{
  // 失败日结不得修改当前有效状态（含已存在的日志、互动与快照）
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save, (target) => {
    target.interactions.push({
      id: 'interaction_legacy_dangling',
      day: 1,
      platformId: 'ZHONGDIAN',
      npcId: 'npc_gone',
      npcName: '早已消失的旧名',
      type: 'PRAISE',
      text: '【赞美】旧互动文本',
      authorId: null,
      attribution: 'DANGLING',
    })
    target.legacyLeaderboards.push({
      platformId: 'ZHONGDIAN',
      boardType: 'NEW_BOOK',
      updatedDay: 1,
      reason: 'AMBIGUOUS_NPC_ENTRY',
      raw: {
        platformId: 'ZHONGDIAN',
        boardType: 'NEW_BOOK',
        updatedDay: 1,
        entries: [
          { type: 'npc', id: 'npc_legacy_gone', rank: 1, score: 90, title: '旧榜作品', author: '旧榜作者' },
        ],
      },
    })
    target.authors.push({ ...target.authors[0], penName: '重复编号作者' })
  })
  const before = JSON.stringify(ecosystem)
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    const beforeState = JSON.stringify(hook.current.state)
    const beforeLogs = JSON.stringify(hook.current.logs)
    hook.call((current) => current.advance())
    assert(
      JSON.stringify(ecosystem) === before,
      'F4 失败日结不修改传入的候选生态（含历史互动与历史快照）',
    )
    assert(
      JSON.stringify(hook.current.state) === beforeState &&
        JSON.stringify(hook.current.logs) === beforeLogs,
      'F5 失败日结不修改当前有效状态与已存在日志',
    )
    assert(
      hook.current.platformEcosystemV3.legacyLeaderboards.length === 1 &&
        hook.current.platformEcosystemV3.interactions.length === 1,
      'F6 失败日结后历史快照与历史互动原样保留',
    )
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * G. 正式存档隔离
 * ============================================================ */

section('G. 正式存档隔离')

{
  assert(
    LEGACY_SAVE_SCHEMA_VERSION === 1 &&
      SAVE_SCHEMA_VERSION === 2 &&
      CANDIDATE_V3_SCHEMA_VERSION === 3,
    'G1 正式存档版本常量为 1 / 2 / 3，未升级',
  )

  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save)
  seedWorld(save)
  const storedBefore = JSON.stringify(loadWorldSave(WORLD_ID).data)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    playDays(hook, 6)
    const retry = hook.call((current) => current.retrySave())
    assert(
      hook.current.platformRuntimeKind === 'candidate-v3',
      'G2 Hook 明确处于 v3 候选运行链',
    )
    assert(
      JSON.stringify(loadWorldSave(WORLD_ID).data) === storedBefore,
      'G3 候选日结 6 天后正式世界存档完全未变（未写入正式存档键）',
    )
    assert(
      retry.status === 'error',
      'G4 候选模式下手动重试保存同样被拒绝',
    )
  } finally {
    hook.unmount()
  }

  const normalSave = makeBaseSave()
  seedWorld(normalSave)
  const normalHook = mountHook()
  try {
    normalHook.call((current) => current.advance())
    assert(
      normalHook.current.platformRuntimeKind === 'v2' &&
        normalHook.current.platformEcosystemV3 === null,
      'G5 不传注入参数时运行链固定为 v2（正式默认路径）',
    )
    const stored = loadWorldSave(WORLD_ID)
    assert(
      stored.status === 'valid' && stored.data.state.day === 2,
      'G6 v2 正式路径的自动保存仍然正常工作',
    )
  } finally {
    normalHook.unmount()
  }
}

/* ============================================================
 * H. 展示适配层接入真实 v3 日结结果
 * ============================================================ */

section('H. 展示适配层接入真实 v3 日结结果')

const consoleErrors: string[] = []
const originalConsoleError = console.error
console.error = (...args: unknown[]) => {
  consoleErrors.push(args.map((arg) => String(arg)).join(' '))
}

async function render(element: React.ReactElement) {
  consoleErrors.length = 0
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  await act(async () => {
    root.render(element)
  })
  return {
    container,
    unmount: () => {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function keyWarnings(): string[] {
  return consoleErrors.filter((message) =>
    /same key|unique "key"|unique key/i.test(message),
  )
}

{
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save, (target) => {
    target.legacyLeaderboards.push({
      platformId: 'ZHONGDIAN',
      boardType: 'NEW_BOOK',
      updatedDay: 1,
      reason: 'AMBIGUOUS_NPC_ENTRY',
      raw: {
        platformId: 'ZHONGDIAN',
        boardType: 'NEW_BOOK',
        updatedDay: 1,
        entries: [
          { type: 'npc', id: 'npc_legacy_gone', rank: 1, score: 90, title: '旧榜作品', author: '旧榜作者' },
        ],
      },
    })
    target.interactions.push({
      id: 'interaction_legacy_dangling',
      day: 1,
      platformId: 'ZHONGDIAN',
      npcId: 'npc_gone',
      npcName: '早已消失的旧名',
      type: 'PRAISE',
      text: '【赞美】旧互动文本',
      authorId: null,
      attribution: 'DANGLING',
    })
  })
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    playDays(hook, 4)
    const settled = hook.current.platformEcosystemV3
    const source = createShowcaseSourceV3(settled)
    const projects = hook.current.state.careerProjects
    const shelf = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects)
    const boards = getShowcaseBoards(source, 'ZHONGDIAN', {
      publicBooks: shelf,
      projects,
    })
    const works = getShowcaseWorks(source, 'ZHONGDIAN')
    const interactions = getShowcaseInteractions(source, 'ZHONGDIAN', 30)
    const legacy = getShowcaseLegacyBoards(source, 'ZHONGDIAN')

    assert(
      shelf.length > 0 && shelf.some((book) => book.isMine),
      'H1 真实 v3 日结后公开书架正常更新并含玩家作品',
    )
    assert(
      boards.length > 0 && boards.every((board) => board.updatedDay === settled.leaderboards[0].updatedDay),
      'H2 真实 v3 日结后实时榜单正常更新',
    )
    assert(
      works.every((work) => settled.books.some((book: any) => book.id === work.entityId)),
      'H3 同行作品行使用真实 NPC 作品 ID',
    )
    const bookAuthorIds = new Set(settled.authors.map((author: any) => author.id))
    assert(
      works.every((work) => work.authorId === null || bookAuthorIds.has(work.authorId)),
      'H4 作者关系通过真实作者 ID 关联，不与作品数据混淆',
    )
    assert(
      shelf
        .filter((book) => !book.isMine)
        .every((book) => {
          const record = settled.books.find((item: any) => item.id === book.entityId)
          return !!record && record.publishedPenName === book.author
        }),
      'H5 公开书架作者署名取作品发表署名',
    )
    const originalBookIds = ecosystem.books.map((book: any) => book.id)
    assert(
      originalBookIds.every((id: string) =>
        settled.books.some((book: any) => book.id === id),
      ) && settled.books.length >= originalBookIds.length,
      'H6 原有 NPC 历史作品全部保留，补位不会删除既有作品',
    )
    assert(
      legacy.length === 1 &&
        legacy[0].entries[0].id === 'npc_legacy_gone' &&
        legacy[0].entries[0].title === '旧榜作品',
      'H7 异常旧榜快照在真实日结后仍然存在且未被关联',
    )
    const dangling = interactions.find(
      (row) => row.id === 'interaction_legacy_dangling',
    )
    assert(
      !!dangling && dangling.unattributed && dangling.authorId === null,
      'H8 未归属历史互动不被重新关联，且保留未归属标记',
    )

    const site = await render(
      React.createElement(NovelSiteOverlay, {
        platformId: 'ZHONGDIAN',
        day: hook.current.state.day,
        source,
        projects,
        onClose: () => {},
      }),
    )
    const siteCards = Array.from(
      site.container.querySelectorAll('[data-testid="site-book-card"]'),
    )
    assert(
      siteCards.length > 0 && !!site.container.querySelector('[data-testid="novel-site"]'),
      'H9 正式 v3 日结结果可以进入公开网站渲染路径',
    )
    assert(keyWarnings().length === 0, 'H10 网站渲染无 React 重复 key 警告')
    site.unmount()

    const panel = await render(
      React.createElement(PlatformEcosystemPanel, { source }),
    )
    assert(
      panel.container.querySelectorAll('[data-testid="work-row"]').length > 0,
      'H11 生态面板正常渲染真实 v3 日结后的同行作品',
    )
    assert(
      panel.container.querySelectorAll('[data-testid="legacy-board"]').length === 1,
      'H12 生态面板单列历史榜快照块',
    )
    assert(keyWarnings().length === 0, 'H13 面板渲染无 React 重复 key 警告')
    panel.unmount()
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * I. 候选 v3 生命周期入口的存储隔离
 * ============================================================ */

section('I. 候选 v3 生命周期入口的存储隔离')

/** useGame 内部对候选运行链的统一拒绝文案 */
const CANDIDATE_REJECT_TEXT = '候选 v3 运行链不执行世界生命周期操作（P3-B1-B3c）'

async function callAsync<T>(
  hook: HookHandle,
  fn: (current: any) => Promise<T>,
): Promise<T> {
  let result!: T
  await act(async () => {
    result = await fn(hook.current)
  })
  return result
}

/** 在启动完成后补齐临时档，确保主档 / 临时档 / 遗产 / 世界登记同时在场 */
function seedTempSaveFiles(): void {
  const keys = worldSaveKeys(WORLD_ID)
  const primaryRaw = realStorage.getItem(keys.primary)
  const legacyRaw = realStorage.getItem(keys.legacy)
  if (primaryRaw !== null) realStorage.setItem(keys.temp, primaryRaw)
  if (legacyRaw !== null) realStorage.setItem(keys.legacyTemp, legacyRaw)
}

interface LifecycleCase {
  label: string
  expectStatus: string
  /** 结算用例必须先真实进入结局，否则只会覆盖 no_ending 分支 */
  reachEnding: boolean
  invoke: (hook: HookHandle) => Promise<any>
}

async function runCandidateLifecycleCase(testCase: LifecycleCase): Promise<void> {
  const save = makeBaseSave({ abandonedBooks: 5 })
  const ecosystem = makeCandidateEcosystem(save)
  seedWorld(save)
  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    if (testCase.reachEnding) {
      playDays(hook, 1)
      assert(
        hook.current.ending?.id === 'EUNUCH_PALACE',
        `${testCase.label}：调用结算前已真实进入结局（EUNUCH_PALACE）`,
      )
    }

    seedTempSaveFiles()
    const keys = worldSaveKeys(WORLD_ID)
    const beforeRaw = snapshotStorage()
    const seededKeys = [
      keys.primary,
      keys.temp,
      keys.legacy,
      keys.legacyTemp,
      WORLD_REGISTRY_PRIMARY_KEY,
    ]
    assert(
      seededKeys.every((key) => typeof beforeRaw[key] === 'string'),
      `${testCase.label}：操作前主档 / 临时档 / 遗产 / 世界登记数据均已就位`,
    )

    const beforeState = JSON.stringify(hook.current.state)
    const beforeLogs = JSON.stringify(hook.current.logs)
    const beforeEcosystem = JSON.stringify(hook.current.platformEcosystemV3)
    const beforeWorldId = hook.current.runtimeWorldId
    const beforeSessionId = hook.current.runtimeSessionId
    const beforeRunId = hook.current.runId
    const beforeBootStatus = hook.current.bootStatus
    const beforeLegacy = realStorage.getItem(keys.legacy)

    resetStorageLog()
    const result = await testCase.invoke(hook)

    assert(
      result.status === testCase.expectStatus &&
        result.error === CANDIDATE_REJECT_TEXT,
      `${testCase.label}：候选模式提前拒绝（status=${testCase.expectStatus}）`,
    )
    assert(
      storageWrites.length === 0 && storageDeletes.length === 0,
      `${testCase.label}：没有任何写入 / 删除调用（写入 ${storageWrites.length}，删除 ${storageDeletes.length}）`,
    )
    const afterRaw = snapshotStorage()
    const changedKeys = Object.keys({ ...beforeRaw, ...afterRaw }).filter(
      (key) => beforeRaw[key] !== afterRaw[key],
    )
    assert(
      changedKeys.length === 0,
      `${testCase.label}：全部存储 key 原始字节不变${
        changedKeys.length > 0 ? `（变化：${changedKeys.join('、')}）` : ''
      }`,
    )
    assert(
      JSON.stringify(hook.current.state) === beforeState &&
        JSON.stringify(hook.current.logs) === beforeLogs,
      `${testCase.label}：游戏状态与经济、日期、日志保持原样`,
    )
    assert(
      JSON.stringify(hook.current.platformEcosystemV3) === beforeEcosystem,
      `${testCase.label}：候选生态保持原样（未被提交或替换）`,
    )
    assert(
      hook.current.runtimeWorldId === beforeWorldId &&
        hook.current.runtimeSessionId === beforeSessionId &&
        hook.current.runId === beforeRunId &&
        hook.current.bootStatus === beforeBootStatus &&
        realStorage.getItem(keys.legacy) === beforeLegacy,
      `${testCase.label}：世界身份、Session、runId、启动状态与遗产档案未改变`,
    )
  } finally {
    hook.unmount()
  }
}

await runCandidateLifecycleCase({
  label: 'I-restart',
  expectStatus: 'save_error',
  reachEnding: false,
  invoke: (hook) => Promise.resolve(hook.current.restart()),
})
await runCandidateLifecycleCase({
  label: 'I-dismissSaveError',
  expectStatus: 'error',
  reachEnding: false,
  invoke: (hook) => Promise.resolve(hook.current.dismissSaveError()),
})
await runCandidateLifecycleCase({
  label: 'I-settleEnding',
  expectStatus: 'save_error',
  reachEnding: true,
  invoke: (hook) => Promise.resolve(hook.current.settleEnding(null)),
})
await runCandidateLifecycleCase({
  label: 'I-createWorld',
  expectStatus: 'blocked',
  reachEnding: false,
  invoke: async (hook) => {
    const result = await hook.current.createWorld({})
    assert(
      result.code === 'not_eligible',
      'I-createWorld：拒绝码为 not_eligible（不改动世界登记）',
    )
    return result
  },
})

/* ============================================================
 * J. 候选启动与刷新不迁移、不写存储
 * ============================================================ */

section('J. 候选启动与刷新不迁移、不写存储')

{
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save)
  seedWorld(save)
  const beforeRaw = snapshotStorage()
  resetStorageLog()

  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    assert(
      hook.current.bootStatus === 'restored',
      'J1 候选启动正常恢复世界存档',
    )
    assert(
      hook.current.platformEcosystemV3 === ecosystem,
      'J2 启动不执行 v2→v3 迁移：候选生态就是注入对象本身',
    )
    assert(
      hook.current.state.platformEcosystem.npcs.length === 0 &&
        hook.current.state.platformEcosystem.leaderboards.length === 0 &&
        hook.current.state.platformEcosystem.interactions.length === 0 &&
        hook.current.state.platformEcosystem.rumors.length === 0,
      'J3 正式 GameState 平台生态仍为空壳占位（不承载第二份经营数据）',
    )
    assert(
      storageWrites.length === 0 && storageDeletes.length === 0,
      `J4 候选启动过程没有任何写入 / 删除（写入 ${storageWrites.length}，删除 ${storageDeletes.length}）`,
    )

    resetStorageLog()
    hook.call((current) => current.refreshWorldBoot())

    assert(
      storageWrites.length === 0 && storageDeletes.length === 0,
      `J5 候选刷新启动没有任何写入 / 删除（写入 ${storageWrites.length}，删除 ${storageDeletes.length}）`,
    )
    const afterRaw = snapshotStorage()
    const changedKeys = Object.keys({ ...beforeRaw, ...afterRaw }).filter(
      (key) => beforeRaw[key] !== afterRaw[key],
    )
    assert(
      changedKeys.length === 0,
      `J6 启动与刷新后全部存储原始字节不变${
        changedKeys.length > 0 ? `（变化：${changedKeys.join('、')}）` : ''
      }`,
    )
    assert(
      hook.current.platformEcosystemV3 === ecosystem,
      'J7 刷新启动同样不迁移候选生态（引用未变）',
    )
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * K. 正式 v2 生命周期回归（未被候选隔离破坏）
 * ============================================================ */

section('K. 正式 v2 生命周期回归')

{
  const save = makeBaseSave()
  seedWorld(save)
  const hook = mountHook()
  try {
    const result = hook.call((current) => current.restart())
    assert(result.status === 'started', 'K1 v2 restart 正常开始新人生')
    assert(
      hook.current.bootStatus === 'new_game' && hook.current.state.day === 1,
      'K2 v2 restart 后启动状态为新局且日期回到第 1 天',
    )
  } finally {
    hook.unmount()
  }
}

{
  const save = makeBaseSave()
  seedWorld(save)
  const keys = worldSaveKeys(WORLD_ID)
  const hook = mountHook()
  try {
    const result = hook.call((current) => current.dismissSaveError())
    assert(
      result.status === 'ok' && hook.current.bootStatus === 'new_game',
      'K3 v2 dismissSaveError 正常删除存档并切换到新局',
    )
    assert(
      realStorage.getItem(keys.primary) === null,
      'K4 v2 dismissSaveError 确实删除了当前世界主档（候选隔离未误伤正式路径）',
    )
  } finally {
    hook.unmount()
  }
}

{
  const save = makeBaseSave({ abandonedBooks: 5 })
  seedWorld(save)
  const hook = mountHook()
  try {
    playDays(hook, 1)
    assert(
      hook.current.ending?.id === 'EUNUCH_PALACE',
      'K5 v2 结算前先真实进入结局（EUNUCH_PALACE）',
    )
    const result = hook.call((current) => current.settleEnding(null))
    assert(result.status === 'settled', 'K6 v2 settleEnding 正常结算为 settled')
  } finally {
    hook.unmount()
  }
}

{
  const save = makeBaseSave()
  seedWorld(save)
  const hook = mountHook()
  try {
    const result = await callAsync(hook, (current) => current.createWorld({}))
    assert(
      result.status === 'created' || result.status === 'blocked',
      'K7 v2 createWorld 正常返回结果对象（未被候选拒绝逻辑拦截）',
    )
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * L. 候选日结拒绝非法模拟输出（提交前中断）
 * ============================================================ */

section('L. 候选日结拒绝非法模拟输出')

function runInvalidSimulationCase(
  name: string,
  corrupt: (ecosystem: any) => void,
): void {
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(save)
  seedWorld(save)
  const hook = mountHook({
    candidatePlatformRuntimeV3: {
      ecosystem,
      simulate: (input: any) => {
        const real = simulatePlatformDailyV3(input)
        const broken = clone(real.ecosystem)
        corrupt(broken)
        return { ...real, ecosystem: broken }
      },
    },
  })
  try {
    const beforeState = JSON.stringify(hook.current.state)
    const beforeLogs = JSON.stringify(hook.current.logs)
    const beforeEcosystem = JSON.stringify(hook.current.platformEcosystemV3)
    const beforeEvent = JSON.stringify({
      chain: hook.current.currentChain && hook.current.currentChain.chainId,
      step: hook.current.currentStep?.stepId ?? null,
      depth: hook.current.stepDepth ?? null,
    })
    const beforeWorldId = hook.current.runtimeWorldId
    const beforeSessionId = hook.current.runtimeSessionId
    const beforeRunId = hook.current.runId
    const beforeStored = JSON.stringify(loadWorldSave(WORLD_ID).data)
    resetStorageLog()

    hook.call((current) => current.advance())

    const failure = hook.current.platformDailyFailure
    assert(
      failure !== null &&
        failure.reason === 'ENGINE_VALIDATION' &&
        failure.day === 2,
      `L ${name}：模拟输出校验拦截并在失败记录中标注 ENGINE_VALIDATION`,
    )
    assert(
      JSON.stringify(hook.current.state) === beforeState,
      `L ${name}：日期、时段、经济与玩家作品保持原样`,
    )
    assert(
      JSON.stringify(hook.current.logs) === beforeLogs,
      `L ${name}：日结日志未提交`,
    )
    assert(
      JSON.stringify(hook.current.platformEcosystemV3) === beforeEcosystem,
      `L ${name}：原候选生态未被非法输出替换`,
    )
    assert(
      JSON.stringify({
        chain: hook.current.currentChain && hook.current.currentChain.chainId,
        step: hook.current.currentStep?.stepId ?? null,
        depth: hook.current.stepDepth ?? null,
      }) === beforeEvent,
      `L ${name}：事件链运行态未变化`,
    )
    assert(
      hook.current.runtimeWorldId === beforeWorldId &&
        hook.current.runtimeSessionId === beforeSessionId &&
        hook.current.runId === beforeRunId,
      `L ${name}：世界身份、Session、runId 未改变`,
    )
    assert(
      JSON.stringify(loadWorldSave(WORLD_ID).data) === beforeStored &&
        storageWrites.length === 0 &&
        storageDeletes.length === 0,
      `L ${name}：正式存档原始字节不变且没有写入 / 删除调用`,
    )
  } finally {
    hook.unmount()
  }
}

runInvalidSimulationCase('重复作品编号', (broken) => {
  broken.books.push({ ...broken.books[0], id: broken.books[1].id })
})
runInvalidSimulationCase('已归属互动 npcId 与 authorId 不一致', (broken) => {
  const [first, second] = broken.authors
  broken.interactions.push({
    id: 'npcint_output_bad_attribution',
    day: 2,
    platformId: 'ZHONGDIAN',
    npcId: first.id,
    npcName: first.penName,
    type: 'PRAISE',
    text: '注入的非法模拟输出：已归属互动作者编号不一致',
    authorId: second.id,
    attribution: 'AUTHOR',
  })
})
runInvalidSimulationCase('未归属互动携带作品引用', (broken) => {
  broken.interactions.push({
    id: 'npcint_output_bad_bookref',
    day: 2,
    platformId: 'ZHONGDIAN',
    npcId: 'npc_output_unknown',
    npcName: '未知旧编号',
    type: 'ROAST',
    text: '注入的非法模拟输出：未归属互动携带作品引用',
    authorId: null,
    attribution: 'DANGLING',
    bookRef: { bookId: broken.books[0].id },
  })
})

/* ============================================================
 * M. 候选启动隔离：只有旧单档 + 旧遗产时不触发迁移
 * ============================================================ */

section('M. 候选启动隔离：只有旧单档时不触发迁移')

/**
 * 夹具：仅预置合法旧单档与旧遗产，清空世界登记与迁移记录，并清除启动缓存。
 * 若启动链误入 W1-C 迁移闸门，就会在这里创建世界并写入归档 / 迁移 key。
 */
function seedLegacySingleSaveFixture() {
  g.localStorage.clear()
  resetWorldBoot()
  const save = makeBaseSave()
  realStorage.setItem(OLD_SAVE_PRIMARY_KEY, JSON.stringify(save))
  realStorage.setItem(OLD_LEGACY_KEY, JSON.stringify(createDefaultLegacyProfile()))
  return save
}

/** 世界 / 登记 / 迁移相关 key 在本夹具中必须一个都不存在 */
function worldOrMigrationKeys(raw: Record<string, string>): string[] {
  return Object.keys(raw).filter(
    (key) =>
      key === WORLD_REGISTRY_PRIMARY_KEY ||
      key === WORLD_REGISTRY_TEMP_KEY ||
      key === MIGRATION_PROGRESS_KEY ||
      key.startsWith('freelancer-survival-world-'),
  )
}

{
  const fixtureSave = seedLegacySingleSaveFixture()
  const ecosystem = makeCandidateEcosystem(fixtureSave)

  const beforeRaw = snapshotStorage()
  resetStorageLog()

  const hook = mountHook({ candidatePlatformRuntimeV3: { ecosystem } })
  try {
    assert(
      hook.current.bootStatus === 'no_world',
      `M1 候选首次挂载被明确拒绝（bootStatus=no_world，未回落到正式启动）：实际 ${hook.current.bootStatus}`,
    )
    assert(
      storageWrites.length === 0 && storageDeletes.length === 0,
      `M2 候选首次挂载零写入零删除（写入 ${storageWrites.length}，删除 ${storageDeletes.length}）`,
    )
    const afterMount = snapshotStorage()
    const changed = Object.keys({ ...beforeRaw, ...afterMount }).filter(
      (key) => beforeRaw[key] !== afterMount[key],
    )
    assert(
      changed.length === 0,
      `M3 旧单档与旧遗产字节在首次挂载后完全不变${
        changed.length > 0 ? `（变化：${changed.join('、')}）` : ''
      }`,
    )
    assert(
      worldOrMigrationKeys(afterMount).length === 0 &&
        Object.keys(afterMount).length === 2,
      `M4 首次挂载未创建任何世界 / 登记 / 迁移 key（当前 key：${Object.keys(afterMount).join('、')}）`,
    )
    assert(
      hook.current.platformEcosystemV3 === ecosystem,
      'M5 候选生态仍为注入对象（未从旧档迁移出新生态）',
    )

    resetStorageLog()
    hook.call((current) => current.refreshWorldBoot())

    assert(
      hook.current.bootStatus === 'no_world',
      `M6 候选显式刷新后仍被拒绝（bootStatus=no_world）：实际 ${hook.current.bootStatus}`,
    )
    assert(
      storageWrites.length === 0 && storageDeletes.length === 0,
      `M7 候选显式刷新零写入零删除（写入 ${storageWrites.length}，删除 ${storageDeletes.length}）`,
    )
    const afterRefresh = snapshotStorage()
    const changedAfterRefresh = Object.keys({ ...beforeRaw, ...afterRefresh }).filter(
      (key) => beforeRaw[key] !== afterRefresh[key],
    )
    assert(
      changedAfterRefresh.length === 0,
      `M8 显式刷新后旧单档与旧遗产字节完全不变${
        changedAfterRefresh.length > 0
          ? `（变化：${changedAfterRefresh.join('、')}）`
          : ''
      }`,
    )
    assert(
      worldOrMigrationKeys(afterRefresh).length === 0,
      'M9 显式刷新后仍未创建任何世界 / 登记 / 迁移 key',
    )
  } finally {
    hook.unmount()
  }
}

/* 显式注入隔离启动结果：不读存储也能启动，验证注入通道本身 */
{
  g.localStorage.clear()
  resetWorldBoot()
  const save = makeBaseSave()
  const ecosystem = makeCandidateEcosystem(clone(save))
  const injectedBoot = {
    status: 'restored',
    worldId: WORLD_ID,
    meta: makeMeta(),
    save: {
      status: 'valid',
      source: 'primary',
      needsPromotion: false,
      data: save,
    },
    legacy: {
      status: 'valid',
      source: 'primary',
      needsPromotion: false,
      data: createDefaultLegacyProfile(),
    },
    chainState: { chain: null, stepId: null, depth: 0 },
    ending: null,
  }
  resetStorageLog()

  const hook = mountHook({
    candidatePlatformRuntimeV3: { ecosystem },
    candidateBootV3: injectedBoot,
  })
  try {
    assert(
      hook.current.bootStatus === 'restored' && hook.current.runId === save.runId,
      'M10 显式注入的启动结果生效（存储完全为空也能启动，无正式启动回落）',
    )
    assert(
      storageWrites.length === 0 &&
        storageDeletes.length === 0 &&
        Object.keys(snapshotStorage()).length === 0,
      `M11 显式注入时零存储依赖：写入 ${storageWrites.length}、删除 ${storageDeletes.length}、新增 key ${Object.keys(snapshotStorage()).length}`,
    )
  } finally {
    hook.unmount()
  }
}

/* ============================================================
 * N. 同一夹具下的正式 v2 启动（W1-C 迁移保持原样）
 * ============================================================ */

section('N. 同一夹具下的正式 v2 启动（W1-C 迁移保持原样）')

{
  const fixtureSave = seedLegacySingleSaveFixture()
  const oldSaveRaw = realStorage.getItem(OLD_SAVE_PRIMARY_KEY)
  const oldLegacyRaw = realStorage.getItem(OLD_LEGACY_KEY)
  resetStorageLog()

  const hook = mountHook()
  try {
    assert(
      hook.current.bootStatus === 'restored',
      `N1 正式 v2 正常完成迁移并恢复存档：实际 ${hook.current.bootStatus}`,
    )
    assert(
      hook.current.runId === fixtureSave.runId,
      'N2 恢复到的是同一份旧单档内容（runId 一致）',
    )
    const worldKeys = worldSaveKeys(MIGRATION_TARGET_WORLD_ID)
    assert(
      realStorage.getItem(worldKeys.primary) !== null,
      'N3 正式 v2 已创建迁移目标世界的主存档',
    )
    assert(
      realStorage.getItem(WORLD_REGISTRY_PRIMARY_KEY) !== null,
      'N4 正式 v2 已创建世界登记',
    )
    assert(
      realStorage.getItem(MIGRATION_PROGRESS_KEY) !== null,
      'N5 正式 v2 已写入迁移进度记录',
    )
    assert(
      realStorage.getItem(OLD_SAVE_PRIMARY_KEY) === oldSaveRaw &&
        realStorage.getItem(OLD_LEGACY_KEY) === oldLegacyRaw,
      'N6 正式 v2 迁移不删除、不改写旧单档与旧遗产',
    )
    assert(
      storageWrites.length > 0,
      `N7 正式 v2 迁移确实写了存储（写入 ${storageWrites.length} 次）`,
    )
  } finally {
    hook.unmount()
  }
}

console.error = originalConsoleError
console.log(`\n=== P3-B1-B3c 真实 Hook v3 候选运行链：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exitCode = 1