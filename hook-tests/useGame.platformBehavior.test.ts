/**
 * P3-B1-B1：真实 useGame 日结中的平台生态行为。
 *
 * 运行：npx tsx hook-tests/useGame.platformBehavior.test.ts
 * 不复制生产结算公式；通过相同输入的对照 Hook 分离互动实际效果。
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
defineGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0))
defineGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
defineGlobal('IS_REACT_ACT_ENVIRONMENT', true)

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
const {
  clone,
  makeInitialFixture,
  makePlayerProject,
} = await import('../src/engine/platformBehaviorTestKit')
const { INITIAL_NPCS } = await import('../src/engine/platformBehaviorBaseline')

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
function close(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) < 1e-10
}

const WORLD_ID = 'world-hook-platform-behavior'
function makeMeta() {
  return {
    worldId: WORLD_ID,
    name: '平台行为 Hook 测试世界',
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt: null,
  }
}

interface HookHandle {
  readonly current: any
  call<T>(fn: (hook: any) => T): T
  unmount(): void
}
function mountHook(): HookHandle {
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  let current: any = null
  function Probe() {
    current = useGame()
    return null
  }
  act(() => root.render(React.createElement(Probe)))
  return {
    get current() { return current },
    call<T>(fn: (hook: any) => T): T {
      let result!: T
      act(() => { result = fn(current) })
      return result
    },
    unmount() {
      act(() => root.unmount())
      container.remove()
    },
  }
}

function withConstantMathRandom<T>(value: number, run: () => T): T {
  const original = Math.random
  Math.random = () => value
  try {
    return run()
  } finally {
    Math.random = original
  }
}

type InteractionKind = 'CHAPTER_REC' | 'ROAST' | 'PRAISE'
function targetRelationship(kind: InteractionKind): number {
  if (kind === 'CHAPTER_REC') return 20
  if (kind === 'ROAST') return -20
  return 0
}

function makeNpcs(kind: InteractionKind, eligible: boolean): any[] {
  const initial = makeInitialFixture(INITIAL_NPCS).map((npc) => ({
    ...npc,
    style: 'SPEED_RUN' as const,
    wordCount: 10_000,
    quality: 90,
    commerciality: 90,
    memeValue: 80,
    hype: 50,
    readerRetention: 0.5,
    status: 'ACTIVE' as const,
    bookAgeDays: 1,
    hasMetPlayer: true,
    relationship: 50,
  }))
  const targetIndex = initial.findIndex((npc) => npc.platformId === 'ZHONGDIAN')
  initial[targetIndex] = {
    ...initial[targetIndex],
    id: 'npc_hook_target',
    hasMetPlayer: !eligible,
    relationship: eligible ? targetRelationship(kind) : 50,
  }
  return initial
}

function makeSave(kind: InteractionKind, eligible: boolean): any {
  const { save } = buildNewRunSnapshot(
    createDefaultLegacyProfile(),
    { profession: 'WRITER' },
    123456,
  )
  const project = makePlayerProject({
    quality: 5,
    commerciality: 5,
    memeValue: 0,
    readerRetention: 0.6,
    metrics: {
      viewsOrReaders: 1000,
      fanConversionRate: 0.05,
      hypeDecay: 0.08,
      currentHype: 40,
    },
    stats: {
      totalRevenue: 0,
      totalFansGained: 0,
      bugOrControversy: 5,
      ipValue: 0,
    },
  })
  save.runId = `run-hook-${kind}-${eligible ? 'eligible' : 'control'}`
  save.state = {
    ...save.state,
    day: 1,
    slot: 'evening',
    actedThisSlot: true,
    careerProjects: [project],
    unlockedMemes: [],
    pendingYearSummary: null,
    platformEcosystem: {
      npcs: makeNpcs(kind, eligible),
      leaderboards: [],
      rumors: [],
      interactions: [],
      memeTrends: [],
    },
  }
  save.pendingEvent = null
  save.endingId = null
  return save
}

function seedAndMount(save: any): HookHandle {
  g.localStorage.clear()
  resetWorldBoot()
  const registry = saveWorldRegistry({ schemaVersion: 1, currentWorldId: WORLD_ID, worlds: [makeMeta()] })
  const legacy = writeWorldLegacy(WORLD_ID, createDefaultLegacyProfile())
  const written = writeWorldSave(WORLD_ID, save)
  if (registry.status !== 'success' || legacy.status !== 'success' || written.status !== 'success') {
    throw new Error('Hook 平台行为夹具写入失败')
  }
  const hook = mountHook()
  if (hook.current.bootStatus !== 'restored') {
    hook.unmount()
    throw new Error(`Hook 平台行为夹具未恢复: ${hook.current.bootStatus}`)
  }
  return hook
}

function runDaily(kind: InteractionKind, eligible: boolean) {
  const save = makeSave(kind, eligible)
  const hook = seedAndMount(save)
  try {
    const before = clone(hook.current.state.careerProjects[0])
    withConstantMathRandom(0.9, () => hook.call((current) => current.advance()))
    const stored = loadWorldSave(WORLD_ID)
    if (stored.status !== 'valid') throw new Error('日结后的真实世界存档不可读取')
    return {
      before,
      after: clone(hook.current.state.careerProjects[0]),
      state: clone(hook.current.state),
      stored: clone(stored.data),
    }
  } finally {
    hook.unmount()
  }
}

section('D5 真实 Hook 对玩家热度、留存、争议的应用')
for (const kind of ['CHAPTER_REC', 'ROAST', 'PRAISE'] as const) {
  const control = runDaily(kind, false)
  const experiment = runDaily(kind, true)
  const interactions = experiment.state.platformEcosystem.interactions
  const effect = interactions[0]?.effect ?? {}
  const actual = {
    hype: experiment.after.metrics.currentHype - control.after.metrics.currentHype,
    retention: experiment.after.readerRetention - control.after.readerRetention,
    controversy: experiment.after.stats.bugOrControversy - control.after.stats.bugOrControversy,
  }
  const expected = {
    hype: effect.hype ?? 0,
    retention: effect.retention ?? 0,
    controversy: effect.controversy ?? 0,
  }
  assert(
    control.state.day === 2 && experiment.state.day === 2 &&
      control.state.platformEcosystem.interactions.length === 0 &&
      interactions.length === 1 && interactions[0].type === kind &&
      close(actual.hype, expected.hype) &&
      close(actual.retention, expected.retention) &&
      close(actual.controversy, expected.controversy),
    `D5 ${kind} 在真实日结中对玩家作品的实际增量为 ${JSON.stringify(actual)}`,
  )
  const target = experiment.state.platformEcosystem.npcs.find((npc: any) => npc.id === 'npc_hook_target')
  assert(
    target?.hasMetPlayer === true &&
      target.relationship === targetRelationship(kind) + (effect.relationshipDelta ?? 0),
    `D2/D5 ${kind} 的真实目标 NPC 关系及见面标记同步更新`,
  )
  assert(
    experiment.stored.state.platformEcosystem.interactions.length === 1 &&
      close(experiment.stored.state.careerProjects[0].metrics.currentHype, experiment.after.metrics.currentHype) &&
      close(experiment.stored.state.careerProjects[0].readerRetention, experiment.after.readerRetention) &&
      close(experiment.stored.state.careerProjects[0].stats.bugOrControversy, experiment.after.stats.bugOrControversy),
    `F1/D5 ${kind} 日结后的互动与玩家经营结果已真实保存`,
  )
  if (kind === 'CHAPTER_REC') {
    assert(
      JSON.stringify(control.before) !== JSON.stringify(control.after) &&
        control.after.dailyWordCount === 0 &&
        control.after.metrics.currentHype !== control.before.metrics.currentHype,
      'G 有玩家对照组证明真实 Hook 会先执行玩家 dailyTickWriter；纯平台365日组不伪称包含此推进',
    )
  }
}

section('D6 最近 20 条传闻与 30 条互动的真实保存及顺序')
{
  const save = makeSave('CHAPTER_REC', true)
  save.state.platformEcosystem.interactions = Array.from({ length: 30 }, (_, index) => ({
    id: `interaction_${index + 1}`,
    day: 1,
    platformId: 'ZHONGDIAN',
    npcId: `npc_old_${index + 1}`,
    npcName: `旧作者${index + 1}`,
    type: 'PRAISE',
    text: `旧互动${index + 1}`,
    effect: { hype: 4, retention: 0.01, relationshipDelta: 5 },
  }))
  save.state.platformEcosystem.rumors = Array.from({ length: 20 }, (_, index) => ({
    id: `rumor_${index + 1}`,
    day: 1,
    platformId: 'ZHONGDIAN',
    text: `旧传闻${index + 1}`,
    involvesPlayer: false,
  }))
  const hook = seedAndMount(save)
  try {
    withConstantMathRandom(0.9, () => hook.call((current) => current.advance()))
    const ecosystem = hook.current.state.platformEcosystem
    const stored = loadWorldSave(WORLD_ID)
    const interactionIds = ecosystem.interactions.map((record: any) => record.id)
    const rumorIds = ecosystem.rumors.map((record: any) => record.id)
    assert(
      interactionIds.length === 30 &&
        interactionIds[0] === 'interaction_2' &&
        interactionIds[28] === 'interaction_30' &&
        interactionIds[29] === 'interaction_31',
      'D6 互动保留最近 30 条，旧首条移除且新记录追加到末尾',
    )
    assert(
      rumorIds.length === 20 && rumorIds[0] === 'rumor_2' &&
        rumorIds[18] === 'rumor_20' && rumorIds[19] === 'rumor_21',
      'D6 传闻保留最近 20 条，旧首条移除且新记录追加到末尾',
    )
    assert(
      stored.status === 'valid' &&
        JSON.stringify(stored.data.state.platformEcosystem.interactions) === JSON.stringify(ecosystem.interactions) &&
        JSON.stringify(stored.data.state.platformEcosystem.rumors) === JSON.stringify(ecosystem.rumors),
      'F1/D6 截断后的记录顺序与真实持久化内容完全一致',
    )
  } finally {
    hook.unmount()
  }
}

console.log(`\n=== P3-B1-B1 Hook 平台行为：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
