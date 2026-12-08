import { test, expect, type Page } from '@playwright/test'

// ============================================================================
// W1-D4 世界管理入口 E2E
// - 两个世界的 A → B → A 真实浏览器切换与恢复
// - 空世界列表创建入口
// - 有世界但未选中时的世界选择入口
// - 世界索引损坏时不得展示创建入口
// ============================================================================

const REGISTRY_KEY = 'freelancer-survival-worlds-v1'

const WID_A = 'world-e2e-d4-a'
const WID_B = 'world-e2e-d4-b'
const WID_DELETED = 'world-e2e-d4-deleted'

function saveKey(worldId: string): string {
  return `freelancer-survival-world-${worldId}-save-v1`
}
function legacyKey(worldId: string): string {
  return `freelancer-survival-world-${worldId}-legacy-v1`
}

function meta(worldId: string, name: string, deletedAt: number | null = null) {
  return {
    worldId,
    name,
    createdAt: 1,
    updatedAt: 1,
    lastPlayedAt: 1,
    deletedAt,
  }
}

function legacy(overrides: Record<string, unknown> = {}) {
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

interface StoredSave {
  runId: string
  state: {
    day: number
    slot: string
    actedThisSlot: boolean
    waterModeActive?: boolean
    stats: { savings: number }
  }
  logs: Array<{ text: string; day?: number; slot?: string }>
}

async function readSave(page: Page, worldId: string): Promise<StoredSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), saveKey(worldId))
  if (!raw) return null
  try {
    return JSON.parse(raw) as StoredSave
  } catch {
    return null
  }
}

async function waitForSave(
  page: Page,
  worldId: string,
  predicate: (save: StoredSave) => boolean,
  timeoutMs = 15000,
): Promise<StoredSave> {
  await expect
    .poll(
      async () => {
        const save = await readSave(page, worldId)
        return save ? predicate(save) : false
      },
      { timeout: timeoutMs, message: `等待世界 ${worldId} 的存档满足条件` },
    )
    .toBe(true)
  const save = await readSave(page, worldId)
  if (!save) throw new Error('存档条件已满足但读取失败')
  return save
}

const careerDialog = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })

async function startCareer(page: Page): Promise<void> {
  const dialog = careerDialog(page)
  await dialog.waitFor({ state: 'visible', timeout: 15000 })
  await dialog.getByRole('button', { name: '选择此路线' }).click()
  await dialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
}

async function openWorldSelect(page: Page): Promise<void> {
  await page.getByRole('button', { name: /切换世界/ }).click()
  await page
    .getByRole('heading', { name: '选择世界' })
    .waitFor({ state: 'visible', timeout: 10000 })
}

async function pickWorld(page: Page, name: RegExp): Promise<void> {
  await page.getByRole('button', { name }).click()
}

// ============================================================================
// 1. A → B → A：两个世界互不覆盖，切回后 A 完整恢复
// ============================================================================
test('世界切换 A → B → A：B 使用自己的遗产，A 存档不被覆盖且可恢复（D4）', async ({
  page,
}) => {
  await page.addInitScript(
    ({ registryKey, worlds, legacyAKey, legacyBKey, legacyA, legacyB }) => {
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({ schemaVersion: 1, currentWorldId: worlds[0].worldId, worlds }),
      )
      window.localStorage.setItem(legacyAKey, JSON.stringify({ schemaVersion: 1, profile: legacyA }))
      window.localStorage.setItem(legacyBKey, JSON.stringify({ schemaVersion: 1, profile: legacyB }))
    },
    {
      registryKey: REGISTRY_KEY,
      worlds: [
        meta(WID_A, '测试世界A'),
        meta(WID_B, '测试世界B'),
        meta(WID_DELETED, '已删除世界', 999),
      ],
      legacyAKey: legacyKey(WID_A),
      legacyBKey: legacyKey(WID_B),
      legacyA: legacy(),
      // B 的遗产带 big_v：若错误使用 A 的遗产，B 初始存款会少 3000
      legacyB: legacy({ unlockedAchievementIds: ['big_v'], totalLegacyPoints: 300 }),
    },
  )

  await page.goto('/')
  await startCareer(page)

  // A 的初始存档：记录存款基线
  const aBaseline = await waitForSave(
    page,
    WID_A,
    (s) => typeof s.runId === 'string' && s.state.actedThisSlot === false,
  )
  const savingsBaseline = aBaseline.state.stats.savings

  // 在 A 上留下独特运行态
  const restButton = page.getByRole('button', { name: /摆烂\s*\/\s*休息/ })
  await expect(restButton).toHaveCount(1)
  await restButton.click()
  const aAfterAction = await waitForSave(
    page,
    WID_A,
    (s) => s.state.actedThisSlot === true,
  )
  expect(aAfterAction.runId).toBe(aBaseline.runId)
  expect(aAfterAction.logs.some((l) => l.text.includes('摆烂 / 休息'))).toBe(true)

  const rawAAfterAction = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    saveKey(WID_A),
  )

  // 打开世界选择：当前世界标记、软删除世界不可见
  await openWorldSelect(page)
  await expect(page.getByText('当前世界', { exact: true })).toHaveCount(1)
  await expect(page.getByRole('button', { name: /测试世界A/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /测试世界B/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /已删除世界/ })).toHaveCount(0)

  // 选择当前世界：直接关闭，不刷新、不重置运行态
  await pickWorld(page, /测试世界A/)
  await page.getByRole('heading', { name: '选择世界' }).waitFor({ state: 'hidden' })
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_A)),
  ).toBe(rawAAfterAction)

  // 重新打开并切换到 B（无人生存档）
  await openWorldSelect(page)
  await pickWorld(page, /测试世界B/)

  // B 进入新人生职业选择，且 A 的存档未被触碰
  await careerDialog(page).waitFor({ state: 'visible', timeout: 15000 })
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_A)),
  ).toBe(rawAAfterAction)

  await startCareer(page)
  const bSave = await waitForSave(
    page,
    WID_B,
    (s) => typeof s.runId === 'string' && s.logs.length > 0,
  )

  // B 的 runId 与 A 不同；B 使用自己的遗产（big_v +3000）
  expect(bSave.runId).not.toBe(aAfterAction.runId)
  expect(bSave.state.stats.savings).toBe(savingsBaseline + 3000)
  // B 的日志不包含 A 的摆烂记录
  expect(bSave.logs.some((l) => l.text.includes('摆烂 / 休息'))).toBe(false)

  const rawBAfterStart = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    saveKey(WID_B),
  )
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_A)),
  ).toBe(rawAAfterAction)

  // 切回 A：恢复 A 的原有人生，不重新开始
  await openWorldSelect(page)
  await expect(page.getByText('当前世界', { exact: true })).toHaveCount(1)
  await pickWorld(page, /测试世界A/)

  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  await expect(careerDialog(page)).toHaveCount(0)

  const aRestored = await waitForSave(page, WID_A, (s) => s.runId === aAfterAction.runId)
  expect(aRestored.state.actedThisSlot).toBe(true)
  expect(aRestored.state.stats.savings).toBe(aAfterAction.state.stats.savings)
  expect(aRestored.logs.some((l) => l.text.includes('摆烂 / 休息'))).toBe(true)

  // 恢复不写入：A、B 的主存档字节均保持不变
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_A)),
  ).toBe(rawAAfterAction)
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_B)),
  ).toBe(rawBAfterStart)
})

// ============================================================================
// 2. 世界列表为空：显示创建入口并调用现有创建流程
// ============================================================================
test('空世界列表显示创建入口，创建后进入新世界（D4）', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByText('暂无可用世界')).toBeVisible()
  await expect(page.getByLabel('世界名称')).toBeVisible()
  const createBtn = page.getByRole('button', { name: '创建世界' })
  await expect(createBtn).toBeVisible()

  await page.getByLabel('世界名称').fill('第一个世界')
  await createBtn.click()

  // D2 创建流程会初始化首个人生存档 → 直接进入游戏，而不是再次显示创建入口
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('暂无可用世界')).toHaveCount(0)

  const registry = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as {
      currentWorldId: string | null
      worlds: Array<{ worldId: string; name: string }>
    }) : null
  }, REGISTRY_KEY)
  expect(registry).not.toBeNull()
  expect(registry!.worlds.length).toBe(1)
  expect(registry!.worlds[0].name).toBe('第一个世界')
  expect(registry!.currentWorldId).toBe(registry!.worlds[0].worldId)

  const worldId = registry!.worlds[0].worldId
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(worldId)),
  ).not.toBeNull()
})

// ============================================================================
// 3. 世界列表非空但当前未选中：显示世界选择而非创建入口
// ============================================================================
test('世界列表非空但未选中当前世界时显示选择界面（D4）', async ({ page }) => {
  await page.addInitScript(
    ({ registryKey, worlds, legacyAKey, legacyA }) => {
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({ schemaVersion: 1, currentWorldId: null, worlds }),
      )
      window.localStorage.setItem(legacyAKey, JSON.stringify({ schemaVersion: 1, profile: legacyA }))
    },
    {
      registryKey: REGISTRY_KEY,
      worlds: [meta(WID_A, '测试世界A')],
      legacyAKey: legacyKey(WID_A),
      legacyA: legacy(),
    },
  )

  await page.goto('/')

  await expect(page.getByText('世界索引中没有当前选中的世界。')).toBeVisible()
  await expect(page.getByLabel('世界名称')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '创建世界' })).toHaveCount(0)

  const worldBtn = page.getByRole('button', { name: /测试世界A/ })
  await expect(worldBtn).toBeVisible()
  await worldBtn.click()

  // 世界 A 没有人生存档 → 进入目标世界自己的新人生职业选择
  await careerDialog(page).waitFor({ state: 'visible', timeout: 15000 })
  await expect(page.getByLabel('世界名称')).toHaveCount(0)
})

// ============================================================================
// 5. 保存失败：阻止切换；重试成功后恢复切换
// ============================================================================
test('保存失败时阻止切换，重试成功后继续切换（D4）', async ({ page }) => {
  await page.addInitScript(
    ({ registryKey, worlds, legacyAKey, legacyBKey, legacyA, legacyB }) => {
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({ schemaVersion: 1, currentWorldId: worlds[0].worldId, worlds }),
      )
      window.localStorage.setItem(legacyAKey, JSON.stringify({ schemaVersion: 1, profile: legacyA }))
      window.localStorage.setItem(legacyBKey, JSON.stringify({ schemaVersion: 1, profile: legacyB }))
    },
    {
      registryKey: REGISTRY_KEY,
      worlds: [meta(WID_A, '测试世界A'), meta(WID_B, '测试世界B')],
      legacyAKey: legacyKey(WID_A),
      legacyBKey: legacyKey(WID_B),
      legacyA: legacy(),
      legacyB: legacy(),
    },
  )
  // 可开关的存档写入失败注入
  await page.addInitScript((mark: string) => {
    const proto = window.Storage.prototype
    const original = proto.setItem
    proto.setItem = function (key: string, value: string) {
      const w = window as unknown as {
        __d4FailSave?: boolean
        __d4FailCount?: number
      }
      if (w.__d4FailSave && String(key).includes(mark)) {
        w.__d4FailCount = (w.__d4FailCount ?? 0) + 1
        throw new Error('模拟存档写入失败（W1-D4 E2E）')
      }
      return original.call(this, key, value)
    }
  }, `${WID_A}-save-v1`)

  await page.goto('/')
  await startCareer(page)
  await waitForSave(page, WID_A, (s) => typeof s.runId === 'string')
  const rawA = await page.evaluate(
    (key) => window.localStorage.getItem(key),
    saveKey(WID_A),
  )

  // 打开失败开关后执行行动：自动保存失败，数据停留在运行态
  await page.evaluate(() => {
    ;(window as unknown as { __d4FailSave: boolean }).__d4FailSave = true
  })
  const restButton = page.getByRole('button', { name: /摆烂\s*\/\s*休息/ })
  await restButton.click()
  await expect
    .poll(
      () =>
        page.evaluate(
          () => (window as unknown as { __d4FailCount?: number }).__d4FailCount ?? 0,
        ),
      { timeout: 10000, message: '等待一次自动保存失败' },
    )
    .toBeGreaterThan(0)
  await page.waitForTimeout(150)

  // 切换应被保存保护阻止
  await openWorldSelect(page)
  await pickWorld(page, /测试世界B/)
  await expect(page.getByText(/已取消切换/)).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('heading', { name: '选择世界' })).toBeVisible()
  await expect(careerDialog(page)).toHaveCount(0)

  const registryAfterBlock = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as { currentWorldId: string | null }) : null
  }, REGISTRY_KEY)
  expect(registryAfterBlock?.currentWorldId).toBe(WID_A)
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), saveKey(WID_A)),
  ).toBe(rawA)
  const stillUnsaved = await readSave(page, WID_A)
  expect(stillUnsaved?.state.actedThisSlot).toBe(false)

  // 恢复存储后重试成功，再执行切换
  await page.evaluate(() => {
    ;(window as unknown as { __d4FailSave: boolean }).__d4FailSave = false
  })
  await pickWorld(page, /测试世界B/)
  await careerDialog(page).waitFor({ state: 'visible', timeout: 15000 })

  const registryAfterSwitch = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as { currentWorldId: string | null }) : null
  }, REGISTRY_KEY)
  expect(registryAfterSwitch?.currentWorldId).toBe(WID_B)
  // 重试成功时，A 的待保存行动已先写入 A，再切换
  const aRetried = await readSave(page, WID_A)
  expect(aRetried?.state.actedThisSlot).toBe(true)
})

// ============================================================================
// 6. setCurrentWorld 失败：不刷新启动流程、不改变当前世界
// ============================================================================
test('更新当前世界失败时保留原世界且不刷新启动流程（D4）', async ({ page }) => {
  await page.addInitScript(
    ({ registryKey, worlds, legacyAKey, legacyBKey, legacyA, legacyB }) => {
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({ schemaVersion: 1, currentWorldId: worlds[0].worldId, worlds }),
      )
      window.localStorage.setItem(legacyAKey, JSON.stringify({ schemaVersion: 1, profile: legacyA }))
      window.localStorage.setItem(legacyBKey, JSON.stringify({ schemaVersion: 1, profile: legacyB }))
    },
    {
      registryKey: REGISTRY_KEY,
      worlds: [meta(WID_A, '测试世界A'), meta(WID_B, '测试世界B')],
      legacyAKey: legacyKey(WID_A),
      legacyBKey: legacyKey(WID_B),
      legacyA: legacy(),
      legacyB: legacy(),
    },
  )
  // 可开关的世界索引写入失败注入
  await page.addInitScript((registryKey: string) => {
    const proto = window.Storage.prototype
    const original = proto.setItem
    proto.setItem = function (key: string, value: string) {
      const w = window as unknown as { __d4FailRegistry?: boolean }
      if (w.__d4FailRegistry && String(key).includes(registryKey)) {
        throw new Error('模拟世界索引写入失败（W1-D4 E2E）')
      }
      return original.call(this, key, value)
    }
  }, REGISTRY_KEY)

  await page.goto('/')
  await startCareer(page)
  await waitForSave(page, WID_A, (s) => typeof s.runId === 'string')

  await page.evaluate(() => {
    ;(window as unknown as { __d4FailRegistry: boolean }).__d4FailRegistry = true
  })
  await openWorldSelect(page)
  await pickWorld(page, /测试世界B/)

  await expect(page.getByText(/索引写入失败|世界索引/).first()).toBeVisible({
    timeout: 10000,
  })
  await expect(page.getByRole('heading', { name: '选择世界' })).toBeVisible()
  await expect(careerDialog(page)).toHaveCount(0)
  await expect(page.getByText('今日行动')).toBeVisible()

  const registryAfterFail = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as { currentWorldId: string | null }) : null
  }, REGISTRY_KEY)
  expect(registryAfterFail?.currentWorldId).toBe(WID_A)

  // 恢复索引写入后可正常切换
  await page.evaluate(() => {
    ;(window as unknown as { __d4FailRegistry: boolean }).__d4FailRegistry = false
  })
  await pickWorld(page, /测试世界B/)
  await careerDialog(page).waitFor({ state: 'visible', timeout: 15000 })
  const registryAfterOk = await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as { currentWorldId: string | null }) : null
  }, REGISTRY_KEY)
  expect(registryAfterOk?.currentWorldId).toBe(WID_B)
})

// ============================================================================
// 4. 世界索引损坏：明确错误，不诱导创建，也不进入游戏
// ============================================================================
test('世界索引损坏时显示错误状态且不展示创建入口（D4）', async ({ page }) => {
  await page.addInitScript(
    ({ registryKey }) => {
      window.localStorage.setItem(registryKey, '{broken-world-index')
    },
    { registryKey: REGISTRY_KEY },
  )

  await page.goto('/')

  await expect(page.getByText('世界索引异常')).toBeVisible()
  await expect(page.getByText('暂无可用世界')).toHaveCount(0)
  await expect(page.getByLabel('世界名称')).toHaveCount(0)
  await expect(page.getByRole('button', { name: '创建世界' })).toHaveCount(0)
  await expect(page.getByText('今日行动')).toHaveCount(0)
})
