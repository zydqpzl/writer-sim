/**
 * W1-D3-A 定向修复 · Hook 层会话身份自测
 *
 * 运行：npx tsx hook-tests/useGame.session.test.ts
 *
 * 说明：项目原先没有 React Hook 测试环境。本次补充最小 jsdom + react-dom/client
 * 的 renderHook 式夹具，仅用于验证 useGame 的会话身份生命周期，不改动测试体系。
 */

import { JSDOM } from 'jsdom'

// ---------------------------------------------------------------------------
// 最小 DOM 环境（必须先于 react-dom / useGame 导入）
// ---------------------------------------------------------------------------
const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
const g = globalThis as Record<string, any>
function defineGlobal(name: string, value: unknown): void {
  Object.defineProperty(g, name, {
    value,
    configurable: true,
    writable: true,
  })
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

const React = await import('react')
const { createRoot } = await import('react-dom/client')
const { act } = await import('react-dom/test-utils')

const { useGame } = await import('../src/hooks/useGame')
const {
  saveWorldRegistry,
  writeWorldLegacy,
  writeWorldSave,
  worldSaveKeys,
  loadWorldSave,
  loadWorldLegacy,
  WORLD_REGISTRY_PRIMARY_KEY,
  WORLD_REGISTRY_TEMP_KEY,
} = await import('../src/save/index')
const { resetWorldBoot } = await import('../src/save/worldBoot')
const { ENDINGS } = await import('../src/data/endings')
const { EVENT_CHAINS } = await import('../src/data/eventChains')
const {
  PLATFORMS,
  PLATFORM_LIST,
  OPEN_PLATFORM_IDS,
  OPEN_PLATFORM_LIST,
  isPlatformOpen,
} = await import('../src/data/platforms')
const {
  createWriterProject,
  applyWriterAction,
  dailyTickWriter,
} = await import('../src/engine/careerEngine')
const {
  generateInitialNpcs,
  simulatePlatformDaily,
} = await import('../src/engine/platformEngine')
const { WRITER_ACTION_BY_ID } = await import('../src/data/writer')
const { ACTIONS } = await import('../src/data/gameData')
const { validateGameSave } = await import('../src/save/saveValidator')
const { SAVE_SCHEMA_VERSION, LEGACY_SAVE_SCHEMA_VERSION } = await import('../src/save/saveTypes')

// ---------------------------------------------------------------------------
// 断言
// ---------------------------------------------------------------------------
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

// ---------------------------------------------------------------------------
// 测试数据
// ---------------------------------------------------------------------------
const WID_A = 'world-hook-a'
const WID_B = 'world-hook-b'

function makeMeta(worldId: string) {
  return {
    worldId,
    name: `Hook 测试世界 ${worldId}`,
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt: null,
  }
}

function makeLegacy() {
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

/** 带携带卡的遗产：用于验证旧 restart 回调不得写入世界旧档数据 */
function makeLegacyWithKeptCard(cardId: string) {
  return { ...makeLegacy(), keptCardIds: [cardId] }
}

function seedWorld(worldId: string, legacy: unknown = makeLegacy()): void {
  const r = saveWorldRegistry({
    schemaVersion: 1,
    currentWorldId: worldId,
    worlds: [makeMeta(worldId)],
  })
  if (r.status !== 'success') {
    throw new Error(`写入世界索引失败: ${r.error}`)
  }
  const l = writeWorldLegacy(worldId, legacy as any)
  if (l.status !== 'success') {
    throw new Error(`写入世界遗产失败: ${l.error}`)
  }
}

function resetAll(): void {
  g.localStorage.clear()
  resetWorldBoot()
}

// ---------------------------------------------------------------------------
// W1-D3-B2 恢复测试辅助
// ---------------------------------------------------------------------------
function storageDump(): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < g.localStorage.length; i++) {
    const key = g.localStorage.key(i)
    if (key !== null) out[key] = g.localStorage.getItem(key) as string
  }
  return out
}

function sameStorage(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const ak = Object.keys(a).sort()
  const bk = Object.keys(b).sort()
  if (ak.length !== bk.length) return false
  for (let i = 0; i < ak.length; i++) {
    if (ak[i] !== bk[i]) return false
    if (a[ak[i]] !== b[bk[i]]) return false
  }
  return true
}

/** 生成一份由真实 Hook 流程产出的合法存档（不依赖手写结构） */
function generateValidSave(worldId: string): any {
  resetAll()
  seedWorld(worldId)
  const h = mountHook()
  try {
    const r = h.call((hook) => hook.restart())
    if (r?.status !== 'started') {
      throw new Error(`生成测试存档失败: ${JSON.stringify(r)}`)
    }
    const loaded = loadWorldSave(worldId)
    if (loaded.status !== 'valid') {
      throw new Error('生成测试存档失败: 世界存档不可读取')
    }
    return loaded.data
  } finally {
    h.unmount()
  }
}

function seedRestorableWorld(
  worldId: string,
  save: unknown,
  legacy: unknown = makeLegacy(),
): void {
  seedWorld(worldId, legacy)
  const r = writeWorldSave(worldId, save as any)
  if (r.status !== 'success') {
    throw new Error(`写入恢复测试存档失败: ${r.error}`)
  }
}

function makeChainState() {
  const chain = EVENT_CHAINS['boardgame_dm']
  return {
    chain,
    eventChain: {
      chainId: chain.id,
      stepId: chain.steps[1].stepId,
      stepDepth: 1,
    },
  }
}

// ---------------------------------------------------------------------------
// renderHook 夹具
// ---------------------------------------------------------------------------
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

  act(() => {
    root.render(React.createElement(Probe))
  })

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

// ---------------------------------------------------------------------------
// 1. 同世界刷新：sessionId 必须变化
// ---------------------------------------------------------------------------
section('R1 同世界刷新：worldId 不变，sessionId 必须变化')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    assert(h.current.runtimeWorldId === WID_A, '初始绑定世界 A')
    assert(typeof s1 === 'string' && s1.length > 0, '初始存在 sessionId')

    h.call((hook) => hook.refreshWorldBoot())
    const s2 = h.current.runtimeSessionId

    assert(h.current.runtimeWorldId === WID_A, '刷新后仍绑定世界 A')
    assert(typeof s2 === 'string' && s2.length > 0, '刷新后重新建立 sessionId')
    assert(s1 !== s2, '同世界刷新后 sessionId 必须变化')
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === null,
      '刷新本身不写入世界存档',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 2. 跨世界刷新：旧身份失效，新身份只绑定新世界
// ---------------------------------------------------------------------------
section('R2 跨世界刷新：新身份绑定新启动结果中的世界')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId

    // 把当前世界切换为 B，并准备 B 的遗产
    const r = saveWorldRegistry({
      schemaVersion: 1,
      currentWorldId: WID_B,
      worlds: [makeMeta(WID_A), makeMeta(WID_B)],
    })
    assert(r.status === 'success', '切换世界索引到 B')
    const l = writeWorldLegacy(WID_B, makeLegacy() as any)
    assert(l.status === 'success', '写入世界 B 遗产')

    h.call((hook) => hook.refreshWorldBoot())
    const s2 = h.current.runtimeSessionId

    assert(h.current.runtimeWorldId === WID_B, '刷新后绑定世界 B')
    assert(typeof s2 === 'string' && s2.length > 0, '世界 B 建立新 sessionId')
    assert(s1 !== s2, '跨世界刷新 sessionId 变化')
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 3. 刷新到已有有效存档：恢复并建立新身份（W1-D3-B2）
// ---------------------------------------------------------------------------
section('R3 刷新到有效存档：恢复状态并建立新身份')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    // 正常重开：产生可保存的人生（世界存档）
    h.call((hook) => hook.restart())
    const saveKey = worldSaveKeys(WID_A).primary
    assert(
      g.localStorage.getItem(saveKey) !== null,
      '重开后写入当前世界存档（用于制造 valid 存档）',
    )
    const runId = h.current.runId
    const s1 = h.current.runtimeSessionId
    assert(typeof s1 === 'string', '重开后存在会话身份')
    const rawBefore = g.localStorage.getItem(saveKey)

    // 刷新：primary registry + primary save + primary legacy → restored
    h.call((hook) => hook.refreshWorldBoot())
    assert(h.current.bootStatus === 'restored', '刷新后进入恢复状态')
    assert(h.current.runtimeWorldId === WID_A, '恢复后绑定当前世界')
    const s2 = h.current.runtimeSessionId
    assert(typeof s2 === 'string' && s2.length > 0, '恢复后建立新的 sessionId')
    assert(s1 !== s2, '恢复后的 sessionId 不复用旧会话')
    assert(h.current.runId === runId, '恢复后 runId 来自存档')
    assert(
      g.localStorage.getItem(saveKey) === rawBefore,
      '恢复本身不写入、不删除已有世界存档',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// W1-D3-B2：已有世界恢复准入与完整恢复
// ---------------------------------------------------------------------------
section('R13 稳定 primary 存档完整恢复且首次恢复不写入')
{
  const base = generateValidSave(WID_A)
  resetAll()
  const { chain, eventChain } = makeChainState()
  const pendingEvent = {
    id: 321,
    type: 'major_branch',
    title: '恢复事件',
    icon: '🌀',
    tone: 'critical',
    text: '待处理事件',
    effects: ['恢复校验'],
  }
  const save = {
    ...base,
    eventChain,
    pendingEvent,
    endingId: ENDINGS[0].id,
    logIdSeed: 5000,
    eventIdSeed: 9000,
  }
  const legacy = { ...makeLegacy(), totalLegacyPoints: 123, totalRuns: 2 }
  seedRestorableWorld(WID_A, save, legacy)

  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'restored', '稳定 primary 存档 → restored')
    assert(h.current.runtimeWorldId === WID_A, '恢复后 worldId 指向当前世界')
    assert(
      typeof h.current.runtimeSessionId === 'string' &&
        h.current.runtimeSessionId.length > 0,
      '恢复后建立新的 sessionId',
    )
    assert(h.current.runId === save.runId, 'runId 来自存档')
    assert(
      JSON.stringify(h.current.state) === JSON.stringify(save.state),
      'GameState 与原存档一致',
    )
    assert(
      JSON.stringify(h.current.logs) === JSON.stringify(save.logs),
      'logs 与原存档一致',
    )
    assert(
      JSON.stringify(h.current.pendingEvent) === JSON.stringify(pendingEvent),
      'pendingEvent 与原存档一致',
    )
    assert(h.current.currentChain?.id === chain.id, '事件链 chainId 恢复')
    assert(
      h.current.currentStep?.stepId === eventChain.stepId,
      '事件链 stepId 恢复',
    )
    assert(h.current.stepDepth === eventChain.stepDepth, '事件链 stepDepth 恢复')
    assert(h.current.ending?.id === ENDINGS[0].id, '结局对象恢复')
    assert(
      JSON.stringify(h.current.legacyProfile) === JSON.stringify(legacy),
      'legacyProfile 来自当前世界',
    )
    assert(
      sameStorage(before, storageDump()),
      '首次恢复不触发任何自动写入，原始存储字节不变',
    )

    // 通过真实动作触发自动保存，验证模块级 ID 种子与当前世界写入目标
    h.call((hook) => hook.enableWaterMode())
    const after = loadWorldSave(WID_A)
    assert(after.status === 'valid', '恢复后正常动作可写入存档')
    if (after.status === 'valid') {
      assert(after.data.runId === save.runId, '写入存档仍属于恢复的 runId')
      assert(after.data.logIdSeed === 5001, 'logIdSeed 从存档种子继续递增')
      assert(after.data.eventIdSeed === 9000, 'eventIdSeed 从存档种子恢复')
      assert(
        after.data.logs[after.data.logs.length - 1]?.id === 5000,
        '新增日志 id 使用恢复的种子',
      )
      assert(after.data.state.waterModeActive === true, '写入包含恢复后的最新状态')
    }
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_B).primary) === null,
      '自动保存只写入当前 worldId，不触碰其他世界',
    )
  } finally {
    h.unmount()
  }
}

section('R14 save 仅临时 key 有效 → 阻断恢复且不提升')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedWorld(WID_A)
  const keys = worldSaveKeys(WID_A)
  g.localStorage.setItem(keys.temp, JSON.stringify(base))
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '临时存档 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(wb?.status === 'world_blocked', '启动结果为 world_blocked')
    assert(
      wb?.status === 'world_blocked' && wb.reasons.includes('save_not_primary'),
      '阻断原因包含 save_not_primary',
    )
    assert(h.current.runtimeWorldId === null, '阻断时无有效世界身份')
    assert(h.current.runtimeSessionId === null, '阻断时无有效会话身份')
    assert(sameStorage(before, storageDump()), '阻断过程未改写任何存储')
    assert(g.localStorage.getItem(keys.primary) === null, '临时存档未被提升')
    assert(g.localStorage.getItem(keys.temp) !== null, '临时存档未被删除')
  } finally {
    h.unmount()
  }
}

section('R15 legacy 仅临时 key 有效 → 阻断恢复且不提升')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedWorld(WID_A)
  seedRestorableWorld(WID_A, base)
  const keys = worldSaveKeys(WID_A)
  const legacyRaw = JSON.stringify({ schemaVersion: 1, profile: makeLegacy() })
  g.localStorage.removeItem(keys.legacy)
  g.localStorage.setItem(keys.legacyTemp, legacyRaw)
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '临时遗产 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' && wb.reasons.includes('legacy_not_primary'),
      '阻断原因包含 legacy_not_primary',
    )
    assert(sameStorage(before, storageDump()), '阻断过程未改写任何存储')
    assert(g.localStorage.getItem(keys.legacy) === null, '临时遗产未被提升')
    assert(g.localStorage.getItem(keys.legacyTemp) === legacyRaw, '临时遗产未被删除')
  } finally {
    h.unmount()
  }
}

section('R16 registry 仅临时 key 有效 → 阻断恢复且不提升')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedRestorableWorld(WID_A, base)
  const regRaw = g.localStorage.getItem(WORLD_REGISTRY_PRIMARY_KEY)
  if (regRaw === null) throw new Error('测试准备失败：缺少世界索引')
  g.localStorage.setItem(WORLD_REGISTRY_TEMP_KEY, regRaw)
  g.localStorage.removeItem(WORLD_REGISTRY_PRIMARY_KEY)
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '临时索引 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' &&
        wb.reasons.includes('registry_not_primary'),
      '阻断原因包含 registry_not_primary',
    )
    assert(sameStorage(before, storageDump()), '阻断过程未改写任何存储')
    assert(
      g.localStorage.getItem(WORLD_REGISTRY_PRIMARY_KEY) === null,
      '临时索引未被提升',
    )
    assert(
      g.localStorage.getItem(WORLD_REGISTRY_TEMP_KEY) === regRaw,
      '临时索引未被删除',
    )
  } finally {
    h.unmount()
  }
}

section('R17 save 损坏 → 阻断恢复且保留原始字节')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedRestorableWorld(WID_A, base)
  const keys = worldSaveKeys(WID_A)
  g.localStorage.setItem(keys.primary, '{broken-save')
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '损坏存档 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' && wb.reasons.includes('save_corrupted'),
      '阻断原因包含 save_corrupted',
    )
    assert(sameStorage(before, storageDump()), '阻断过程未改写任何存储')
    assert(g.localStorage.getItem(keys.primary) === '{broken-save', '损坏存档原样保留')
  } finally {
    h.unmount()
  }
}

section('R18 endingId 无法解析 → 阻断恢复且不清空')
{
  const base = generateValidSave(WID_A)
  resetAll()
  const save = { ...base, endingId: 'ending-does-not-exist' }
  seedRestorableWorld(WID_A, save)
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '未知结局 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' && wb.reasons.includes('ending_missing'),
      '阻断原因包含 ending_missing',
    )
    assert(sameStorage(before, storageDump()), '未静默清空或改写结局字段')
    const loaded = loadWorldSave(WID_A)
    assert(
      loaded.status === 'valid' && loaded.data.endingId === 'ending-does-not-exist',
      '原始 endingId 保留',
    )
  } finally {
    h.unmount()
  }
}

section('R19 事件链字段组合不合法 → 阻断恢复')
{
  const base = generateValidSave(WID_A)
  resetAll()
  const { eventChain } = makeChainState()
  const save = {
    ...base,
    eventChain: { ...eventChain, stepDepth: eventChain.stepDepth + 5 },
  }
  seedRestorableWorld(WID_A, save)
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '非法事件链 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' &&
        wb.reasons.includes('event_chain_invalid'),
      '阻断原因包含 event_chain_invalid',
    )
    assert(sameStorage(before, storageDump()), '未重置或清空事件链原始数据')
  } finally {
    h.unmount()
  }
}

section('R20 已结算 runId → 阻断恢复，不重结算、不删除残留存档')
{
  const base = generateValidSave(WID_A)
  resetAll()
  const legacy = { ...makeLegacy(), settledRunIds: [base.runId] }
  seedRestorableWorld(WID_A, base, legacy)
  const keys = worldSaveKeys(WID_A)
  const before = storageDump()
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'world_data_error', '已结算局 → 阻断进入游戏')
    const wb = h.current.worldBoot
    assert(
      wb?.status === 'world_blocked' &&
        wb.reasons.includes('save_already_settled'),
      '阻断状态为 already_settled 等效安全阻断',
    )
    assert(h.current.runtimeSessionId === null, '阻断后不建立活动会话')

    // 任何旧入口都不得再次结算或删除残留存档
    const settleResult = h.call((hook) => hook.settleEnding(null))
    assert(
      settleResult?.status === 'save_error',
      '阻断状态下结算入口被拒绝',
    )
    assert(sameStorage(before, storageDump()), '残留存档 / 遗产 / 索引原始数据全部保留')
    assert(g.localStorage.getItem(keys.primary) !== null, '残留存档未被自动删除')
    const loadedLegacy = loadWorldLegacy(WID_A)
    assert(
      loadedLegacy.status === 'valid' &&
        loadedLegacy.profile.settledRunIds.length === 1,
      '遗产结算记录未被修改',
    )
  } finally {
    h.unmount()
  }
}

section('R21 恢复后再次刷新：建立新 session 且不改写存档')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedRestorableWorld(WID_A, base)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    const runId = h.current.runId
    assert(h.current.bootStatus === 'restored', '首次进入为 restored')
    const rawBefore = g.localStorage.getItem(worldSaveKeys(WID_A).primary)

    h.call((hook) => hook.refreshWorldBoot())
    assert(h.current.bootStatus === 'restored', '再次刷新仍为 restored')
    const s2 = h.current.runtimeSessionId
    assert(typeof s2 === 'string' && s2.length > 0, '再次恢复建立新的 sessionId')
    assert(s1 !== s2, '再次恢复不复用上一页面生命周期的身份')
    assert(h.current.runId === runId, '再次恢复 runId 仍来自同一存档')
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === rawBefore,
      '再次恢复同样不写入存档',
    )
  } finally {
    h.unmount()
  }
}

section('R22 恢复后的世界不受旧会话回调影响，新会话自动保存正常')
{
  const base = generateValidSave(WID_A)
  resetAll()
  seedWorld(WID_A) // 无存档 → new_game，用于捕获旧会话回调
  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'new_game', '初始为 new_game')
    const oldSessionId = h.current.runtimeSessionId
    const oldEnableWaterMode = h.current.enableWaterMode
    const oldRestart = h.current.restart
    const oldDismiss = h.current.dismissSaveError
    const oldSettle = h.current.settleEnding

    // 写入一份稳定 primary 存档，然后刷新到恢复态
    const writeResult = writeWorldSave(WID_A, base)
    assert(writeResult.status === 'success', '准备恢复用存档写入成功')
    h.call((hook) => hook.refreshWorldBoot())
    assert(h.current.bootStatus === 'restored', '刷新后进入恢复态')
    assert(h.current.runtimeWorldId === WID_A, '恢复后绑定当前世界')
    assert(
      typeof h.current.runtimeSessionId === 'string' &&
        h.current.runtimeSessionId !== oldSessionId,
      '恢复后建立不同于旧会话的新 sessionId',
    )
    const newSessionId = h.current.runtimeSessionId
    const newRunId = h.current.runId

    const keys = worldSaveKeys(WID_A)
    const saveBefore = g.localStorage.getItem(keys.primary)
    const legacyBefore = g.localStorage.getItem(keys.legacy)

    // 执行刷新前真实捕获的旧会话回调
    h.call(() => oldEnableWaterMode())
    const oldRestartResult = h.call(() => oldRestart())
    const oldDismissResult = h.call(() => oldDismiss())
    const oldSettleResult = h.call(() => oldSettle(null))
    assert(oldRestartResult?.status === 'save_error', '旧 restart 回调被拒绝')
    assert(oldDismissResult?.status === 'error', '旧 dismissSaveError 回调被拒绝')
    assert(oldSettleResult?.status === 'save_error', '旧 settleEnding 回调被拒绝')

    assert(
      g.localStorage.getItem(keys.primary) === saveBefore,
      '旧回调未覆盖或删除恢复后的世界存档',
    )
    assert(
      g.localStorage.getItem(keys.legacy) === legacyBefore,
      '旧回调未修改当前世界遗产',
    )
    assert(h.current.runtimeSessionId === newSessionId, '恢复后的会话身份仍有效')
    assert(h.current.runId === newRunId, '恢复后的 runId 未被旧回调修改')
    assert(h.current.bootStatus === 'restored', '恢复状态未被旧回调改变')

    // 新会话的正常动作仍可自动保存
    h.call((hook) => hook.enableWaterMode())
    const after = loadWorldSave(WID_A)
    assert(
      after.status === 'valid' && after.data.runId === newRunId,
      '恢复后的新会话自动保存仍属于当前 runId',
    )
    assert(
      g.localStorage.getItem(keys.primary) !== saveBefore,
      '恢复后的新会话自动保存正常写入',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 4. 旧会话保存回调：新会话已启用自动保存后仍不得写入
// ---------------------------------------------------------------------------
section('R4 新会话启用自动保存后，旧会话回调仍被身份校验拒绝')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    // 刷新前真实捕获旧会话的动作回调
    const oldEnableWaterMode = h.current.enableWaterMode
    assert(typeof s1 === 'string' && s1.length > 0, '旧会话存在 sessionId')

    // 同世界刷新：存档仍为空，启动结果仍为 new_game，但必须建立新会话
    h.call((hook) => hook.refreshWorldBoot())
    const s2 = h.current.runtimeSessionId
    assert(h.current.bootStatus === 'new_game', '刷新后启动结果仍为 new_game')
    assert(typeof s2 === 'string' && s2.length > 0, '刷新后建立新的 sessionId')
    assert(s1 !== s2, '刷新后旧会话身份已被新会话替换')

    // 正常重开：让新会话真正进入自动保存流程
    const restartResult = h.call((hook) => hook.restart())
    assert(restartResult?.status === 'started', '新会话已正常开始')

    // 以真实存档写入证明自动保存已启用（不依赖内部状态字段）
    const saveKey = worldSaveKeys(WID_A).primary
    const saveBefore = g.localStorage.getItem(saveKey)
    const loadedBefore = loadWorldSave(WID_A)
    assert(saveBefore !== null, '新会话已完成一次世界存档写入（证明自动保存已启用）')
    assert(
      loadedBefore.status === 'valid' && loadedBefore.data.runId === h.current.runId,
      '已写入的存档属于当前新会话 runId',
    )

    // 执行刷新前捕获的旧回调：它携带旧 sessionId 请求保存
    h.call(() => oldEnableWaterMode())

    // 旧回调确实执行并改写了运行态，排除“空回调导致假通过”
    assert(
      h.current.state.waterModeActive === true,
      '旧回调确实执行并修改了运行态（证明不是空回调）',
    )

    const saveAfter = g.localStorage.getItem(saveKey)
    assert(saveAfter !== null, '旧回调未删除新会话存档')
    assert(saveAfter === saveBefore, '旧回调未覆盖新会话存档（身份不匹配被拒绝）')

    const loadedAfter = loadWorldSave(WID_A)
    assert(
      loadedAfter.status === 'valid' && loadedAfter.data.runId === h.current.runId,
      '存档仍属于当前新会话',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 5. 刷新期间旧回调执行：新身份尚未建立时不得写入
// ---------------------------------------------------------------------------
section('R5 刷新期间执行旧回调：新身份建立前不得写入')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const oldEnableWaterMode = h.current.enableWaterMode

    act(() => {
      // 同步作废旧身份
      h.current.refreshWorldBoot()
      // 在同一批更新内立即执行旧回调（此时新启动结果尚未建立新身份）
      oldEnableWaterMode()
    })

    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === null,
      '刷新窗口内旧回调未写入世界存档',
    )
    assert(h.current.runtimeSessionId !== null, '刷新完成后仍按新结果建立身份')
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 6. 正常重开回归：轮换 sessionId 且自动存档写入新人生
// ---------------------------------------------------------------------------
section('R6 正常重开轮换 sessionId 并写入新人生存档')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    const saveKey = worldSaveKeys(WID_A).primary

    const r1 = h.call((hook) => hook.restart())
    assert(r1?.status === 'started', '第一次重开成功')
    const s2 = h.current.runtimeSessionId
    const save1 = g.localStorage.getItem(saveKey)
    const loaded1 = loadWorldSave(WID_A)
    assert(typeof s2 === 'string' && s2.length > 0, '重开后存在 sessionId')
    assert(s1 !== s2, '重开轮换 sessionId')
    assert(save1 !== null, '重开后写入世界存档')
    assert(
      loaded1.status === 'valid' && loaded1.data.runId === h.current.runId,
      '重开后的存档属于当前新人生 runId',
    )

    const r2 = h.call((hook) => hook.restart())
    assert(r2?.status === 'started', '第二次重开成功')
    const s3 = h.current.runtimeSessionId
    const save2 = g.localStorage.getItem(saveKey)
    const loaded2 = loadWorldSave(WID_A)
    assert(s2 !== s3, '第二次重开继续轮换 sessionId')
    assert(save2 !== null && save2 !== save1, '第二次重开覆盖为新的世界存档')
    assert(
      loaded2.status === 'valid' && loaded2.data.runId === h.current.runId,
      '第二次重开后的存档属于最新 runId',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 7. 结算回归：成功后当前身份失效
// ---------------------------------------------------------------------------
section('R7 结算成功后当前身份失效')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const restartResult = h.call((hook) => hook.restart())
    assert(restartResult?.status === 'started', '重开成功')
    const saveKey = worldSaveKeys(WID_A).primary
    assert(g.localStorage.getItem(saveKey) !== null, '重开后存在世界存档')

    // 跳到年末 → 推进到年度总结 → 封笔退休 → 进入结局
    h.call((hook) => hook.debugJumpToYearEnd())
    h.call((hook) => hook.advance())

    const hasSummary = Boolean(h.current.state.pendingYearSummary)
    if (!hasSummary) {
      // 无法进入结算路径必须明确失败，不得静默跳过并计入通过
      console.log(
        `  ! 年度总结未生成：day=${h.current.state.day}, slot=${h.current.state.slot}, acted=${h.current.state.actedThisSlot}`,
      )
      assert(false, 'R7 无法进入结算路径（未生成年度总结），结算场景未通过')
    } else {
      h.call((hook) => hook.retireNow())
      assert(h.current.ending !== null, '已进入结局状态')

      const settleResult = h.call((hook) => hook.settleEnding(null))
      assert(settleResult?.status === 'settled', '结算实际执行并返回 settled')
      assert(h.current.runtimeSessionId === null, '结算成功后 sessionId 失效')
      assert(
        g.localStorage.getItem(saveKey) === null,
        '结算成功后当前世界存档被删除',
      )
      assert(loadWorldLegacy(WID_A).status === 'valid', '结算后世界遗产仍可读取')
    }
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 8. 旧会话结算回调：刷新后不得影响新会话存档与遗产
// ---------------------------------------------------------------------------
section('R8 刷新后旧会话的结算回调不得影响新会话')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    // 刷新前真实捕获旧会话的结算回调
    const oldSettleEnding = h.current.settleEnding
    assert(typeof s1 === 'string' && s1.length > 0, '旧会话存在 sessionId')

    // 刷新：同步作废旧身份，等待新的启动结果建立新会话
    // （同一渲染批次内的“立即失效”由 R5 覆盖，这里验证刷新后的身份轮换）
    h.call((hook) => hook.refreshWorldBoot())
    const s2 = h.current.runtimeSessionId
    assert(typeof s2 === 'string' && s2.length > 0, '刷新后建立新的 sessionId')
    assert(s1 !== s2, '刷新后旧会话身份失效（sessionId 已轮换）')

    // 新会话正常重开，确保存在真实世界存档
    // 注意：restart 会再次轮换 sessionId，因此以重开后的身份为准
    const restartResult = h.call((hook) => hook.restart())
    assert(restartResult?.status === 'started', '新会话已正常开始')
    const s3 = h.current.runtimeSessionId
    assert(typeof s3 === 'string' && s3.length > 0, '重开后存在当前会话身份')

    const keys = worldSaveKeys(WID_A)
    const saveBefore = g.localStorage.getItem(keys.primary)
    const legacyBefore = g.localStorage.getItem(keys.legacy)
    const loadedSaveBefore = loadWorldSave(WID_A)
    assert(saveBefore !== null, '新会话存档存在')
    assert(loadedSaveBefore.status === 'valid', '新会话存档可正常读取')
    assert(loadWorldLegacy(WID_A).status === 'valid', '当前世界遗产可正常读取')

    // 执行刷新前捕获的旧结算回调（使用旧闭包携带的旧会话身份）
    const settleResult = h.call(() => oldSettleEnding(null))
    assert(
      settleResult?.status === 'save_error',
      '旧结算回调被会话身份校验拒绝（而非进入 no_ending）',
    )

    const saveAfter = g.localStorage.getItem(keys.primary)
    const legacyAfter = g.localStorage.getItem(keys.legacy)
    assert(saveAfter !== null, '旧结算回调未删除新会话存档')
    assert(saveAfter === saveBefore, '旧结算回调未修改新会话存档内容')
    assert(legacyAfter === legacyBefore, '旧结算回调未修改当前世界遗产')
    assert(
      h.current.runtimeSessionId === s3 && h.current.runtimeWorldId === WID_A,
      '新会话身份仍然有效',
    )
    const loadedSaveAfter = loadWorldSave(WID_A)
    assert(
      loadedSaveAfter.status === 'valid' &&
        loadedSaveAfter.data.runId === loadedSaveBefore.data.runId,
      '存档仍属于新会话且内容一致',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 9. 结算后合法重新开始人生
// ---------------------------------------------------------------------------
section('R9 结算后可以重新开始人生，且新人生自动存档正常')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const r0 = h.call((hook) => hook.restart())
    assert(r0?.status === 'started', '首局正常开始')

    h.call((hook) => hook.debugJumpToYearEnd())
    h.call((hook) => hook.advance())
    assert(Boolean(h.current.state.pendingYearSummary), '已进入年度总结')
    h.call((hook) => hook.retireNow())
    assert(h.current.ending !== null, '已进入结局')

    const settled = h.call((hook) => hook.settleEnding(null))
    assert(settled?.status === 'settled', '首局结算成功')
    assert(h.current.runtimeSessionId === null, '结算后会话身份已清空')
    assert(h.current.runtimeWorldId === WID_A, '结算后仍绑定当前世界')

    const saveKey = worldSaveKeys(WID_A).primary
    assert(g.localStorage.getItem(saveKey) === null, '结算后世界存档已删除')

    // 结算后的合法重新开始：使用当前渲染产生的最新 restart 闭包
    const r1 = h.call((hook) => hook.restart())
    assert(r1?.status === 'started', '结算后重新开始人生成功')
    const sNew = h.current.runtimeSessionId
    const save1 = g.localStorage.getItem(saveKey)
    const loaded1 = loadWorldSave(WID_A)
    assert(typeof sNew === 'string' && sNew.length > 0, '新人生获得新的 sessionId')
    assert(save1 !== null, '新人生写入世界存档')
    assert(
      loaded1.status === 'valid' && loaded1.data.runId === h.current.runId,
      '新人生存档 runId 正确',
    )

    // 新人生自动存档继续工作：执行会修改状态的动作后存档应更新
    h.call((hook) => hook.enableWaterMode())
    const save2 = g.localStorage.getItem(saveKey)
    const loaded2 = loadWorldSave(WID_A)
    assert(save2 !== null && save2 !== save1, '新人生后续动作触发自动存档更新')
    assert(
      loaded2.status === 'valid' &&
        loaded2.data.runId === h.current.runId &&
        loaded2.data.state.waterModeActive === true,
      '更新后的存档包含新人生最新状态',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 10. 刷新后旧 restart 回调：不得删除存档、不得写入世界旧档
// ---------------------------------------------------------------------------
section('R10 刷新后旧 restart 回调不得删除或修改新会话数据')
{
  resetAll()
  // 世界遗产带一张携带卡：若旧回调被放行，会写入“已消耗”的旧档
  seedWorld(WID_A, makeLegacyWithKeptCard('card_breakdown_vomit'))
  const h = mountHook()
  try {
    const s1 = h.current.runtimeSessionId
    const oldRestart = h.current.restart
    assert(typeof s1 === 'string', '旧会话存在 sessionId')

    // 刷新启动流程，并由当前闭包建立新人生
    h.call((hook) => hook.refreshWorldBoot())
    const rNew = h.call((hook) => hook.restart())
    assert(rNew?.status === 'started', '刷新后新人生正常开始')
    const s2 = h.current.runtimeSessionId
    const runId2 = h.current.runId
    assert(typeof s2 === 'string' && s2 !== s1, '新人生建立了不同的 sessionId')

    // 让世界旧档重新带上一张携带卡
    const reseed = writeWorldLegacy(
      WID_A,
      makeLegacyWithKeptCard('card_breakdown_vomit') as any,
    )
    assert(reseed.status === 'success', '重置世界旧档用于验证写入保护')

    const keys = worldSaveKeys(WID_A)
    const saveBefore = g.localStorage.getItem(keys.primary)
    const legacyBefore = g.localStorage.getItem(keys.legacy)
    assert(saveBefore !== null, '新会话存档存在')

    // 执行刷新前真实捕获的旧 restart 回调
    const oldResult = h.call(() => oldRestart())
    assert(oldResult?.status === 'save_error', '旧 restart 回调被拒绝')

    const saveAfter = g.localStorage.getItem(keys.primary)
    const legacyAfter = g.localStorage.getItem(keys.legacy)
    assert(saveAfter !== null, '旧 restart 回调未删除新会话存档')
    assert(saveAfter === saveBefore, '旧 restart 回调未覆盖新会话存档')
    assert(legacyAfter === legacyBefore, '旧 restart 回调未写入世界旧档数据')
    assert(h.current.runtimeSessionId === s2, '旧 restart 回调未修改当前 sessionId')
    assert(h.current.runId === runId2, '旧 restart 回调未修改当前 runId')

    const loaded = loadWorldSave(WID_A)
    const legacyLoaded = loadWorldLegacy(WID_A)
    assert(
      loaded.status === 'valid' && loaded.data.runId === runId2,
      '世界存档仍属于当前新会话',
    )
    assert(
      legacyLoaded.status === 'valid' &&
        legacyLoaded.profile.keptCardIds.length === 1,
      '世界旧档仍保留携带卡（未被旧回调消耗）',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 11. 刷新后旧 dismissSaveError 回调：不得删除新会话存档
// ---------------------------------------------------------------------------
section('R11 刷新后旧 dismissSaveError 回调不得删除新会话数据')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    const oldDismiss = h.current.dismissSaveError

    h.call((hook) => hook.refreshWorldBoot())
    const rNew = h.call((hook) => hook.restart())
    assert(rNew?.status === 'started', '刷新后新人生正常开始')
    const s2 = h.current.runtimeSessionId
    const runId2 = h.current.runId

    const keys = worldSaveKeys(WID_A)
    const saveBefore = g.localStorage.getItem(keys.primary)
    const legacyBefore = g.localStorage.getItem(keys.legacy)
    assert(saveBefore !== null, '新会话存档存在')

    // 执行刷新前真实捕获的旧 dismissSaveError 回调
    const oldResult = h.call(() => oldDismiss())
    assert(oldResult?.status === 'error', '旧 dismissSaveError 回调被拒绝')

    assert(
      g.localStorage.getItem(keys.primary) === saveBefore,
      '旧回调未删除或修改新会话存档',
    )
    assert(
      g.localStorage.getItem(keys.legacy) === legacyBefore,
      '旧回调未修改世界旧档',
    )
    assert(h.current.runtimeSessionId === s2, '旧回调未修改当前 sessionId')
    assert(h.current.runId === runId2, '旧回调未修改当前 runId')
    assert(h.current.bootStatus === 'new_game', '旧回调未改变启动状态')

    const loaded = loadWorldSave(WID_A)
    assert(
      loaded.status === 'valid' && loaded.data.runId === runId2,
      '存档仍可正常读取且属于当前会话',
    )
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 12. 代次机制：上一轮结算后的旧 restart 回调不得开启新人生
// ---------------------------------------------------------------------------
section('R12 上一轮结算后的旧 restart 回调被代次拒绝')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    // 第 1 轮：开始 → 结算
    h.call((hook) => hook.restart())
    h.call((hook) => hook.debugJumpToYearEnd())
    h.call((hook) => hook.advance())
    h.call((hook) => hook.retireNow())
    const settle1 = h.call((hook) => hook.settleEnding(null))
    assert(settle1?.status === 'settled', '第 1 轮结算成功')

    // 捕获“结算后无会话”状态下的 restart 闭包（requestIdentity 为 null）
    const oldPostSettleRestart = h.current.restart

    // 第 2 轮：重新开始 → 再次结算
    const r2 = h.call((hook) => hook.restart())
    assert(r2?.status === 'started', '第 2 轮正常开始')
    h.call((hook) => hook.debugJumpToYearEnd())
    h.call((hook) => hook.advance())
    h.call((hook) => hook.retireNow())
    const settle2 = h.call((hook) => hook.settleEnding(null))
    assert(settle2?.status === 'settled', '第 2 轮结算成功')

    const keys = worldSaveKeys(WID_A)
    const saveBefore = g.localStorage.getItem(keys.primary)
    const legacyBefore = g.localStorage.getItem(keys.legacy)
    const runIdBefore = h.current.runId
    assert(saveBefore === null, '第 2 轮结算后世界存档为空')
    assert(h.current.runtimeSessionId === null, '第 2 轮结算后无有效会话')

    // 此刻实时身份与旧闭包携带的身份都是 null，只有代次能区分
    const oldResult = h.call(() => oldPostSettleRestart())
    assert(oldResult?.status === 'save_error', '上一轮结算后的旧 restart 回调被代次拒绝')
    assert(g.localStorage.getItem(keys.primary) === saveBefore, '旧回调未写入世界存档')
    assert(g.localStorage.getItem(keys.legacy) === legacyBefore, '旧回调未修改世界旧档')
    assert(h.current.runtimeSessionId === null, '旧回调未建立新会话')
    assert(h.current.runId === runIdBefore, '旧回调未修改当前 runId')
  } finally {
    h.unmount()
  }
}

// ---------------------------------------------------------------------------
// 13. P2 五平台注册、四平台开放、封存与版本兼容
// ---------------------------------------------------------------------------
section('P2 五平台注册、四平台开放、封存与版本兼容')
{
  const allIds = ['ZHONGDIAN', 'KUAIYUE', 'SUCHUAN', 'LVJIANG', 'HEIMAO']
  const openIds = ['ZHONGDIAN', 'KUAIYUE', 'LVJIANG', 'HEIMAO']
  const openNames = ['书盟中文网', '松果小说', '南窗文学城', '黑猫文库']

  assert(
    Object.keys(PLATFORMS).join(',') === allIds.join(','),
    '全部平台注册表保留五个合法 ID 及既定顺序',
  )
  assert(
    PLATFORM_LIST.map((p: any) => p.id).join(',') === allIds.join(','),
    '完整平台配置列表语义及顺序不变',
  )
  assert(
    OPEN_PLATFORM_IDS.join(',') === openIds.join(','),
    '开放平台 ID 集合为指定四平台且顺序正确',
  )
  assert(
    OPEN_PLATFORM_LIST.map((p: any) => p.id).join(',') === openIds.join(','),
    '开放平台配置列表与开放 ID 顺序一致',
  )
  assert(
    OPEN_PLATFORM_LIST.map((p: any) => p.name).join(',') === openNames.join(','),
    '四个开放平台使用正确展示品牌',
  )
  for (const platformId of openIds) {
    assert(isPlatformOpen(platformId), `${platformId} 保持开放`)
  }
  assert(!isPlatformOpen('SUCHUAN'), '风行保留注册但关闭普通入口')
  assert(!isPlatformOpen('INVALID'), '未注册平台不被判定为开放')

  const mountFreshWriter = (): HookHandle => {
    resetAll()
    seedWorld(WID_A)
    const h = mountHook()
    const result = h.call((hook) => hook.restart({ profession: 'WRITER' }))
    assert(result?.status === 'started', 'P1 测试新局启动成功')
    return h
  }

  const defaultHook = mountFreshWriter()
  try {
    const initialCareer = defaultHook.current.state.writerCareerProfile.platformCareer
    assert(
      allIds.every((id) =>
        initialCareer[id]?.currentRankId === PLATFORMS[id].authorRanks[0].id,
      ),
      '新建游戏具有完整五平台生涯及合法初始等级',
    )
    defaultHook.call((hook) => hook.startWriterProject())
    const projects = defaultHook.current.state.careerProjects
    assert(
      projects.length === 1 && projects[0].platformId === 'ZHONGDIAN',
      '默认新书平台仍为开放列表首项 ZHONGDIAN',
    )
  } finally {
    defaultHook.unmount()
  }

  for (const platformId of openIds) {
    const h = mountFreshWriter()
    try {
      h.call((hook) => hook.startWriterProject({ platformId }))
      const projects = h.current.state.careerProjects
      assert(
        projects.length === 1 && projects[0].platformId === platformId,
        `${platformId} 新书创建未被准入误拒绝`,
      )
      assert(h.current.state.actedThisSlot === true, `${platformId} 创建后正常提交行动状态`)
    } finally {
      h.unmount()
    }
  }

  const rejectedHook = mountFreshWriter()
  try {
    const stateBefore = rejectedHook.current.state
    const logsBefore = rejectedHook.current.logs
    const storageBefore = storageDump()
    rejectedHook.call((hook) =>
      hook.startWriterProject({ platformId: 'INVALID', draft: { penName: '不应写入' } }),
    )
    assert(rejectedHook.current.state === stateBefore, '未开放新书被拒绝时状态引用不变')
    assert(rejectedHook.current.logs === logsBefore, '未开放新书被拒绝时日志不变')
    assert(sameStorage(storageBefore, storageDump()), '未开放新书被拒绝时存档零写入')
    assert(
      rejectedHook.current.state.careerProjects.length === 0 &&
        rejectedHook.current.state.actedThisSlot === false,
      '未开放新书被拒绝时不创建作品且不消耗行动',
    )
  } finally {
    rejectedHook.unmount()
  }

  const sealedHook = mountFreshWriter()
  try {
    const stateBefore = sealedHook.current.state
    const logsBefore = sealedHook.current.logs
    const storageBefore = storageDump()
    sealedHook.call((hook) => hook.startWriterProject({ platformId: 'SUCHUAN' }))
    assert(sealedHook.current.state === stateBefore, '风行新书被拒绝时状态引用不变')
    assert(sealedHook.current.logs === logsBefore, '风行新书被拒绝时日志不变')
    assert(sameStorage(storageBefore, storageDump()), '风行新书被拒绝时存档零写入')
    assert(
      sealedHook.current.state.careerProjects.length === 0 &&
        sealedHook.current.state.actedThisSlot === false,
      '风行新书被拒绝时不创建作品且不消耗行动',
    )
  } finally {
    sealedHook.unmount()
  }

  const blackProject = createWriterProject({
    day: 1,
    platformId: 'HEIMAO',
    rng: () => 0.5,
  })
  const blackAction = applyWriterAction(
    blackProject,
    WRITER_ACTION_BY_ID.writer_setup,
    1,
    PLATFORMS.HEIMAO,
    () => 0.5,
  )
  assert(
    blackAction.logs.some((text: string) =>
      text.startsWith('本章说：') && !text.includes('undefined'),
    ),
    '黑猫通用写作动作可生成合法平台本章说',
  )
  const blackTick = dailyTickWriter(
    blackAction.project,
    2,
    PLATFORMS.HEIMAO,
    undefined,
    () => 0.5,
  )
  assert(
    Number.isFinite(blackTick.project.stats.totalRevenue) &&
      Number.isFinite(blackTick.project.stats.totalFansGained) &&
      Number.isFinite(blackTick.playerDelta.savings ?? 0),
    '黑猫作品可完成通用每日收益与粉丝结算',
  )

  const initialNpcs = generateInitialNpcs(1, () => 0.5)
  assert(
    allIds.every((id) => initialNpcs.filter((npc: any) => npc.platformId === id).length === 1),
    'NPC 初始化覆盖全部五个平台',
  )
  const ecosystem = simulatePlatformDaily(initialNpcs, undefined, [], [], 2, () => 0.5)
  assert(
    ecosystem.updatedNpcs.some((npc: any) => npc.platformId === 'HEIMAO') &&
      ecosystem.updatedLeaderboards.some((board: any) => board.platformId === 'HEIMAO'),
    '无玩家创作时黑猫 NPC 与榜单仍正常生成',
  )
  assert(
    ecosystem.updatedLeaderboards.some((board: any) => board.platformId === 'SUCHUAN'),
    '风行封存后仍保留基础 NPC 生态及榜单模拟',
  )
  const ecosystemSave = loadWorldSave(WID_A)
  assert(ecosystemSave.status === 'valid', '生态校验使用有效当前世界存档')
  if (ecosystemSave.status === 'valid') {
    const candidate = {
      ...ecosystemSave.data,
      state: {
        ...ecosystemSave.data.state,
        platformEcosystem: {
          npcs: ecosystem.updatedNpcs,
          leaderboards: ecosystem.updatedLeaderboards,
          rumors: ecosystem.rumors,
          interactions: ecosystem.interactions,
          memeTrends: ecosystem.memeTrends,
        },
      },
    }
    assert(validateGameSave(candidate).valid, '五平台 NPC、榜单及生态产物通过现有存档校验')
  }

  const advanceOneSlot = (h: HookHandle): void => {
    if (!h.current.state.actedThisSlot) {
      h.call((hook) => hook.chooseAction(ACTIONS.find((action) => action.type === 'rest')!))
    }
    h.call((hook) => hook.advance())
  }

  const blackHook = mountFreshWriter()
  try {
    blackHook.call((hook) => hook.startWriterProject({ platformId: 'HEIMAO' }))
    advanceOneSlot(blackHook)
    advanceOneSlot(blackHook)
    advanceOneSlot(blackHook)
    const project = blackHook.current.state.careerProjects[0]
    assert(
      blackHook.current.state.day === 2 &&
        project?.platformId === 'HEIMAO' &&
        Number.isFinite(blackHook.current.state.writerCareerProfile.platformCareer.HEIMAO.totalRevenue),
      'Hook 跨日结算保留黑猫作品并累计平台生涯',
    )
    assert(
      blackHook.current.state.platformEcosystem.leaderboards.some(
        (board: any) => board.platformId === 'HEIMAO',
      ),
      'Hook 每日生态包含黑猫榜单',
    )
  } finally {
    blackHook.unmount()
  }

  const suHook = mountFreshWriter()
  try {
    const currentSave = loadWorldSave(WID_A)
    assert(currentSave.status === 'valid', '风行历史作品测试取得当前存档')
    if (currentSave.status === 'valid') {
      const suProject = createWriterProject({
        day: currentSave.data.state.day,
        platformId: 'SUCHUAN',
        rng: () => 0.5,
        state: currentSave.data.state,
        authorProfile: currentSave.data.state.authorProfile,
      })
      const historicalSave = {
        ...currentSave.data,
        state: {
          ...currentSave.data.state,
          careerProjects: [suProject],
          actedThisSlot: false,
        },
      }
      assert(
        writeWorldSave(WID_A, historicalSave).status === 'success',
        '风行历史作品通过正常世界存储写入',
      )
      suHook.call((hook) => hook.refreshWorldBoot())
      assert(
        suHook.current.bootStatus === 'restored' &&
          suHook.current.state.careerProjects[0]?.platformId === 'SUCHUAN',
        '封存后旧风行作品恢复且不丢失',
      )
      const beforeWords = suHook.current.state.careerProjects[0].wordCount
      suHook.call((hook) => hook.applyWriterStrategy('writer_setup'))
      assert(
        suHook.current.state.careerProjects[0].wordCount > beforeWords,
        '旧风行作品可以继续执行经营更新策略',
      )
      advanceOneSlot(suHook)
      advanceOneSlot(suHook)
      advanceOneSlot(suHook)
      const settled = suHook.current.state.careerProjects[0]
      assert(
        suHook.current.state.day === 2 &&
          settled.platformId === 'SUCHUAN' &&
          Number.isFinite(settled.stats.totalRevenue) &&
          Number.isFinite(
            suHook.current.state.writerCareerProfile.platformCareer.SUCHUAN.totalRevenue,
          ),
        '旧风行作品继续完成每日收益与平台生涯结算',
      )
      suHook.call((hook) => hook.completeActiveWriterProject())
      assert(
        suHook.current.state.careerProjects[0].stage === 'COMPLETED',
        '旧风行作品仍可正常完结',
      )
    }
  } finally {
    suHook.unmount()
  }

  const legacyHook = mountFreshWriter()
  try {
    const currentSave = loadWorldSave(WID_A)
    assert(currentSave.status === 'valid', '多世界旧档兼容测试取得当前存档')
    if (currentSave.status === 'valid') {
      const legacy = JSON.parse(JSON.stringify(currentSave.data))
      legacy.schemaVersion = LEGACY_SAVE_SCHEMA_VERSION
      const profiles = [
        legacy.state.writerCareerProfile,
        legacy.state.yearStartSnapshot.writerCareerProfile,
      ]
      if (legacy.state.pendingYearSummary) {
        profiles.push(
          legacy.state.pendingYearSummary.startWriterProfile,
          legacy.state.pendingYearSummary.endWriterProfile,
        )
      }
      for (const profile of profiles) delete profile.platformCareer.HEIMAO
      assert(
        writeWorldSave(WID_A, legacy).status === 'success',
        '真实 v1 四平台数据通过正常世界存储准备',
      )
      legacyHook.call((hook) => hook.refreshWorldBoot())
      assert(
        legacyHook.current.bootStatus === 'restored' &&
          Object.keys(legacyHook.current.state.writerCareerProfile.platformCareer).length === 5,
        '已有多世界 v1 存档恢复为完整五平台运行态',
      )
      legacyHook.call((hook) => hook.startWriterProject({ platformId: 'HEIMAO' }))
      const saved = loadWorldSave(WID_A)
      assert(
        saved.status === 'valid' &&
          saved.data.schemaVersion === SAVE_SCHEMA_VERSION &&
          saved.data.state.careerProjects[0]?.platformId === 'HEIMAO',
        '旧档恢复后的黑猫新作通过自动保存写为 v2 并可再次加载',
      )
    }
  } finally {
    legacyHook.unmount()
  }
}

console.log(`\n=== useGame 会话身份 Hook 自测：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
