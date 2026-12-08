/**
 * W1-D4 世界切换 · Hook 层运行时隔离自测
 *
 * 运行：npx tsx hook-tests/useGame.worldSwitch.test.ts
 *
 * 覆盖：
 * - 世界列表 / 软删除过滤 / setCurrentWorld 校验（数据层）
 * - A 有存档 → B 无存档：B 使用自己的遗产完整重建新局，无 A 运行态残留
 * - B 新局存档只写入 B，A 存档与遗产不受影响；B → A 正确恢复
 * - 世界切换后旧会话回调不能写入新世界
 * - saveStatus 的 idle / success / error / paused 与 retrySave 阻塞语义
 */

import { JSDOM } from 'jsdom'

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
  loadWorldLegacy,
  worldSaveKeys,
  loadWorldSave,
  listWorlds,
  getWorldMeta,
  setCurrentWorld,
} = await import('../src/save/index')
const { resetWorldBoot } = await import('../src/save/worldBoot')
const { computeStartState } = await import('../src/save/newRunSnapshot')
const { applyLegacyOpeningEffects } = await import('../src/data/legacy')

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
const WID_A = 'world-d4-a'
const WID_B = 'world-d4-b'
const WID_DELETED = 'world-d4-deleted'

function makeMeta(worldId: string, deletedAt: number | null = null) {
  return {
    worldId,
    name: `D4 测试世界 ${worldId}`,
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt,
  }
}

function makeLegacy(overrides: Record<string, unknown> = {}) {
  return {
    totalLegacyPoints: 0,
    unlockedEndingIds: [],
    unlockedIdentityIds: ['default'],
    keptCardIds: [],
    unlockedMemes: [],
    unlockedAchievementIds: [],
    totalRuns: 0,
    settledRunIds: [],
    ...overrides,
  }
}

function writeRegistry(
  currentWorldId: string | null,
  worlds: ReturnType<typeof makeMeta>[],
): void {
  const r = saveWorldRegistry({
    schemaVersion: 1,
    currentWorldId,
    worlds,
  })
  if (r.status !== 'success') throw new Error(`写入世界索引失败: ${r.error}`)
}

function seedWorld(worldId: string, legacy: unknown = makeLegacy()): void {
  writeRegistry(worldId, [makeMeta(worldId)])
  const l = writeWorldLegacy(worldId, legacy as any)
  if (l.status !== 'success') throw new Error(`写入世界遗产失败: ${l.error}`)
}

function resetAll(): void {
  g.localStorage.clear()
  resetWorldBoot()
}

function storageDump(): Record<string, string> {
  const out: Record<string, string> = {}
  for (let i = 0; i < g.localStorage.length; i++) {
    const key = g.localStorage.key(i)
    if (key !== null) out[key] = g.localStorage.getItem(key) as string
  }
  return out
}

// ---------------------------------------------------------------------------
// 模拟存储写入失败：只命中指定 key，用于验证 saveStatus / retrySave
// ---------------------------------------------------------------------------
type FailPredicate = (key: string) => boolean
let failingPredicate: FailPredicate | null = null
const storageProto = dom.window.Storage.prototype as any
const originalSetItem = storageProto.setItem
storageProto.setItem = function (key: string, value: string) {
  if (failingPredicate && failingPredicate(String(key))) {
    throw new Error('模拟存储写入失败（W1-D4 测试）')
  }
  return originalSetItem.call(this, key, value)
}
function beginFail(predicate: FailPredicate): void {
  failingPredicate = predicate
}
function endFail(): void {
  failingPredicate = null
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

// ===========================================================================
// W1 世界列表 / 软删除 / setCurrentWorld 校验
// ===========================================================================
section('W1 世界列表、软删除过滤与 setCurrentWorld 校验')
{
  resetAll()
  writeRegistry(null, [
    makeMeta(WID_A),
    makeMeta(WID_B),
    makeMeta(WID_DELETED, 12345),
  ])

  const active = listWorlds()
  assert(
    'items' in active && active.items.length === 2,
    'listWorlds 默认过滤软删除世界',
  )
  assert(
    'items' in active &&
      active.items.every((w) => w.worldId !== WID_DELETED),
    '软删除世界不在可切换列表',
  )

  const all = listWorlds(true)
  assert(
    'items' in all && all.items.length === 3,
    'includeDeleted 可列出软删除世界（仅供内部检查）',
  )

  const deletedMeta = getWorldMeta(WID_DELETED)
  assert(
    'meta' in deletedMeta && deletedMeta.meta.deletedAt !== null,
    'getWorldMeta 能读到软删除元的 deletedAt，调用方必须显式校验',
  )

  const setDeleted = setCurrentWorld(WID_DELETED)
  assert(
    'error' in setDeleted,
    'setCurrentWorld 拒绝软删除世界',
  )

  let threw = false
  try {
    setCurrentWorld('INVALID WORLD ID')
  } catch {
    threw = true
  }
  assert(threw, '非法 worldId 会抛出异常（调用方必须 try/catch）')

  const setA = setCurrentWorld(WID_A)
  assert('ok' in setA, '合法世界可设为当前世界')
}

// ===========================================================================
// W2 A（有存档）→ B（无存档）：B 用 B 的遗产完整重建；B → A 恢复
// ===========================================================================
section('W2 A 有存档 → B 无存档：运行态隔离与双向恢复')
{
  resetAll()
  // A 的遗产带 big_v（+3000），B 的遗产带 hundred_k（+1000）。
  // 若 B 误用 A 的遗产，B 初始存款会多出 3000。
  const legacyA = makeLegacy({
    totalLegacyPoints: 11,
    unlockedAchievementIds: ['big_v'],
    totalRuns: 1,
  })
  const legacyB = makeLegacy({
    totalLegacyPoints: 222,
    unlockedAchievementIds: ['hundred_k'],
    totalRuns: 7,
  })

  seedWorld(WID_A, legacyA)
  const hSeed = mountHook()
  let saveA: any
  try {
    const started = hSeed.call((hook) => hook.restart())
    if (started?.status !== 'started') {
      throw new Error(`生成 A 存档失败: ${JSON.stringify(started)}`)
    }
    // 在 A 上留下独特运行态（水群模式 + 日志），用于验证切换后不残留
    hSeed.call((hook) => hook.enableWaterMode())
    const loaded = loadWorldSave(WID_A)
    if (loaded.status !== 'valid') throw new Error('A 存档不可读取')
    saveA = loaded.data
  } finally {
    hSeed.unmount()
  }

  const baselineSavings = computeStartState(undefined, makeLegacy()).stats.savings
  assert(
    saveA.state.stats.savings === baselineSavings + 3000,
    'A 的初始存款包含 A 自己的遗产加成（big_v）',
  )
  assert(saveA.state.waterModeActive === true, 'A 在切换前已有独特运行态')

  // 在索引中加入 B，但不改变 A 的存档 / 遗产
  writeRegistry(WID_A, [makeMeta(WID_A), makeMeta(WID_B)])
  const writeB = writeWorldLegacy(WID_B, legacyB as any)
  if (writeB.status !== 'success') throw new Error('写入 B 遗产失败')
  resetWorldBoot()

  const rawABefore = g.localStorage.getItem(worldSaveKeys(WID_A).primary)
  const rawALegacyBefore = g.localStorage.getItem(worldSaveKeys(WID_A).legacy)
  const rawBLegacyBefore = g.localStorage.getItem(worldSaveKeys(WID_B).legacy)
  assert(g.localStorage.getItem(worldSaveKeys(WID_B).primary) === null, 'B 初始没有人生存档')

  const h = mountHook()
  try {
    assert(h.current.bootStatus === 'restored', '启动 A 为 restored')
    assert(h.current.runtimeWorldId === WID_A, '启动时绑定世界 A')
    const runIdA = h.current.runId
    const sessionA = h.current.runtimeSessionId
    const savedAStateJson = JSON.stringify(saveA.state)
    const savedALogsJson = JSON.stringify(saveA.logs)
    assert(
      JSON.stringify(h.current.state) === savedAStateJson,
      'A 的运行态来自 A 自己的存档',
    )
    assert(
      JSON.stringify(h.current.logs) === savedALogsJson,
      'A 的日志来自 A 自己的存档',
    )
    const oldEnableWaterMode = h.current.enableWaterMode
    const oldRestart = h.current.restart
    const oldSettle = h.current.settleEnding

    // 模拟 App 编排：先更新当前世界索引，再刷新启动解析
    const setResult = setCurrentWorld(WID_B)
    assert('ok' in setResult, 'setCurrentWorld(B) 成功')
    h.call((hook) => hook.refreshWorldBoot())

    // ---- B 的新局必须完整初始化 ----
    assert(h.current.bootStatus === 'new_game', 'B 无存档 → new_game')
    assert(h.current.runtimeWorldId === WID_B, '切换后绑定世界 B')
    assert(
      JSON.stringify(h.current.legacyProfile) === JSON.stringify(legacyB),
      'B 使用 B 自己的遗产档案（不是 A 的）',
    )
    assert(
      h.current.state.stats.savings === baselineSavings + 1000,
      'B 的初始存款包含 B 自己的遗产加成（hundred_k），未带入 A 的 big_v',
    )
    assert(h.current.state.waterModeActive === false, 'A 的水群运行态未残留到 B')
    assert(
      JSON.stringify(h.current.logs) !== savedALogsJson,
      'B 的日志不是 A 的旧日志',
    )
    assert(h.current.ending === null, 'A 的结局未残留到 B')
    assert(h.current.currentChain === null, 'A 的事件链未残留到 B')
    assert(h.current.currentStep === null, 'A 的事件步骤未残留到 B')
    assert(h.current.stepDepth === 0, 'B 的 stepDepth 重置为 0')
    assert(h.current.pendingEvent === null, 'B 的 pendingEvent 重置为空')
    assert(h.current.runId !== runIdA, 'B 的新局生成不同于 A 的 runId')
    assert(
      typeof h.current.runtimeSessionId === 'string' &&
        h.current.runtimeSessionId !== sessionA,
      'B 建立新的 sessionId',
    )
    assert(h.current.saveStatus === 'idle', 'B 新局保存状态重置为 idle')

    // 切换本身不得改写 A / B 的存档与遗产
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === rawABefore,
      '切换到 B 不会改写 A 的存档',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).legacy) === rawALegacyBefore,
      '切换到 B 不会改写 A 的遗产',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_B).legacy) === rawBLegacyBefore,
      '切换到 B 不会改写 B 的遗产',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_B).primary) === null,
      '切换本身不写入 B 的存档（等待新人生开始）',
    )

    // ---- 开始 B 的新人生 ----
    const runIdBInitial = h.current.runId
    const startB = h.call((hook) => hook.restart())
    assert(startB?.status === 'started', 'B 的新人生可以正常开始')
    const runIdB = h.current.runId
    assert(runIdB !== runIdA && runIdB !== runIdBInitial, 'B 新人生生成新的 runId')

    const loadedB = loadWorldSave(WID_B)
    assert(loadedB.status === 'valid', 'B 新人生写入 B 的存档位置')
    if (loadedB.status === 'valid') {
      assert(loadedB.data.runId === runIdB, 'B 存档 runId 与当前会话一致')
      assert(
        loadedB.data.state.stats.savings === baselineSavings + 1000,
        'B 存档使用 B 的遗产加成',
      )
    }
    const rawBAfterStart = g.localStorage.getItem(worldSaveKeys(WID_B).primary)
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === rawABefore,
      'B 开始新人生后 A 的存档仍未被覆盖',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).legacy) === rawALegacyBefore,
      'B 开始新人生后 A 的遗产仍未被修改',
    )

    // ---- 旧会话回调不能写入 B ----
    const rawBBeforeOld = g.localStorage.getItem(worldSaveKeys(WID_B).primary)
    h.call(() => oldEnableWaterMode())
    const oldRestartResult = h.call(() => oldRestart())
    const oldSettleResult = h.call(() => oldSettle(null))
    assert(oldRestartResult?.status === 'save_error', '跨世界后旧 restart 回调被拒绝')
    assert(oldSettleResult?.status === 'save_error', '跨世界后旧 settleEnding 回调被拒绝')
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_B).primary) === rawBBeforeOld,
      '旧会话回调未覆盖 B 的存档',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === rawABefore,
      '旧会话回调未改写 A 的存档',
    )
    assert(h.current.runId === runIdB, '旧会话回调未修改 B 的 runId')

    // ---- B → A：A 原有存档正确恢复 ----
    const setBack = setCurrentWorld(WID_A)
    assert('ok' in setBack, 'setCurrentWorld(A) 成功')
    h.call((hook) => hook.refreshWorldBoot())
    assert(h.current.bootStatus === 'restored', '切回 A 为 restored')
    assert(h.current.runtimeWorldId === WID_A, '切回后绑定世界 A')
    assert(h.current.runId === saveA.runId, 'A 的 runId 来自 A 的存档')
    assert(
      JSON.stringify(h.current.state) === savedAStateJson,
      'A 的 GameState 完整恢复',
    )
    assert(
      JSON.stringify(h.current.logs) === savedALogsJson,
      'A 的日志完整恢复',
    )
    assert(
      JSON.stringify(h.current.legacyProfile) === JSON.stringify(legacyA),
      'A 的遗产档案来自 A 自己',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_A).primary) === rawABefore,
      '切回 A 不会改写 A 的存档',
    )
    assert(
      g.localStorage.getItem(worldSaveKeys(WID_B).primary) === rawBAfterStart,
      '切回 A 不会改写 B 的存档',
    )
  } finally {
    h.unmount()
  }
}

// ===========================================================================
// W3 保存状态与 retrySave 阻塞语义
// ===========================================================================
section('W3 saveStatus / retrySave：error 与 paused 必须重试成功才能继续')
{
  resetAll()
  seedWorld(WID_A)
  const h = mountHook()
  try {
    assert(h.current.saveStatus === 'idle', '新局启动时 saveStatus 为 idle')
    const start = h.call((hook) => hook.restart())
    assert(start?.status === 'started', '新局开始成功')
    assert(h.current.saveStatus === 'success', '首次自动写入后 saveStatus 为 success')

    const keys = worldSaveKeys(WID_A)
    const rawSaved = g.localStorage.getItem(keys.primary)
    const failSaveKeys = (key: string) =>
      key === keys.primary || key === keys.temp

    // ---- 1 次失败：error → 重试成功 ----
    beginFail(failSaveKeys)
    h.call((hook) => hook.enableWaterMode())
    assert(h.current.saveStatus === 'error', '写入失败后 saveStatus 为 error')
    assert(
      g.localStorage.getItem(keys.primary) === rawSaved,
      '保存失败时原存档保持不变',
    )

    const retryFailed = h.call((hook) => hook.retrySave())
    assert(retryFailed?.status === 'error', '存储仍失败时 retrySave 返回 error（应阻止切换）')
    assert(h.current.saveStatus === 'error', '重试失败后仍为 error')

    endFail()
    const retryOk = h.call((hook) => hook.retrySave())
    assert(retryOk?.status === 'success', '恢复存储后 retrySave 返回 success')
    assert(h.current.saveStatus === 'success', '重试成功后 saveStatus 为 success')
    assert(
      g.localStorage.getItem(keys.primary) !== rawSaved,
      '重试成功后写入最新状态',
    )

    // ---- 连续 3 次失败：paused → 重试成功 ----
    beginFail(failSaveKeys)
    h.call((hook) => hook.enableWaterMode())
    assert(h.current.saveStatus === 'error', '第 1 次连续失败 → error')
    h.call((hook) => hook.enableWaterMode())
    assert(h.current.saveStatus === 'error', '第 2 次连续失败 → error')
    h.call((hook) => hook.enableWaterMode())
    assert(h.current.saveStatus === 'paused', '第 3 次连续失败 → paused')

    const pausedRetry = h.call((hook) => hook.retrySave())
    assert(pausedRetry?.status === 'error', 'paused 状态下存储仍失败，重试返回 error')
    assert(h.current.saveStatus === 'error', '重试失败后不进入 success')

    endFail()
    const pausedRetryOk = h.call((hook) => hook.retrySave())
    assert(pausedRetryOk?.status === 'success', 'paused 状态恢复存储后重试成功')
    assert(h.current.saveStatus === 'success', 'paused 重试成功后 saveStatus 为 success')
  } finally {
    endFail()
    h.unmount()
  }
}

// ===========================================================================
// W4 no_world / 索引错误的数据层区分
// ===========================================================================
section('W4 no_world 与索引读取失败的区分')
{
  // 索引从未创建：启动为 no_world，且 reason 为 index_empty（App 显示创建入口）
  resetAll()
  const hEmpty = mountHook()
  try {
    assert(hEmpty.current.bootStatus === 'no_world', '空索引 → no_world')
    const wb = hEmpty.current.worldBoot
    assert(
      wb?.status === 'no_world' && wb.reason === 'index_empty',
      '索引不存在时 no_world 原因为 index_empty',
    )
    const list = listWorlds()
    assert(
      'error' in list,
      '索引不存在时 listWorlds 返回 error；App 必须结合 index_empty 判定为空列表',
    )
  } finally {
    hEmpty.unmount()
  }

  // 合法但列表为空：listWorlds 返回空数组（App 显示创建入口）
  resetAll()
  writeRegistry(null, [])
  const listEmpty = listWorlds()
  assert(
    'items' in listEmpty && listEmpty.items.length === 0,
    '合法空索引的 listWorlds 返回空列表',
  )

  // 有世界但 currentWorldId 为 null：App 显示选择界面
  resetAll()
  writeRegistry(null, [makeMeta(WID_A)])
  const hNull = mountHook()
  try {
    assert(hNull.current.bootStatus === 'no_world', '未选中世界 → no_world')
    const wb = hNull.current.worldBoot
    assert(
      wb?.status === 'no_world' && wb.reason === 'current_world_null',
      '未选中世界的原因不是 index_empty',
    )
    const list = listWorlds()
    assert(
      'items' in list && list.items.length === 1 && list.items[0].worldId === WID_A,
      '非空列表可用于世界选择界面',
    )
  } finally {
    hNull.unmount()
  }

  // 索引损坏：必须报错，不能当作空列表
  resetAll()
  g.localStorage.setItem('freelancer-survival-worlds-v1', '{broken-index')
  const hBroken = mountHook()
  try {
    assert(
      hBroken.current.bootStatus === 'world_registry_error',
      '损坏索引 → world_registry_error（不是 no_world）',
    )
    assert(hBroken.current.runtimeWorldId === null, '索引错误时不建立世界身份')
    const list = listWorlds()
    assert('error' in list, '索引损坏时 listWorlds 返回 error，而非空列表')
  } finally {
    hBroken.unmount()
  }
}

console.log(`\n=== W1-D4 世界切换 Hook 自测：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) process.exit(1)
