import { test, expect, type Page } from '@playwright/test'
import type { StatusTrait } from '../src/types/game'

// ============================================================================
// 存档持久化 E2E 测试 · 最小闭环（W1-D3-B2：恢复已有世界存档）
// 流程：新局 → 初始存档 → 休息操作 → 当前世界存档更新 → 刷新后恢复完整状态
// 说明：D3-B2 起，稳定 primary 的 registry + save + legacy 允许恢复。
// ============================================================================

const WORLD_ID = 'world-e2e-d3a'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`
// 旧全局存档 key：D3-A 新生命路径必须零写入
const OLD_SAVE_KEY = 'freelancer-survival-save-v1'

/** 在每个页面脚本执行前播种“当前世界 + 主遗产”，满足 D3-A 的 new_game 启动组合 */
async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'E2E 测试世界',
        createdAt: 1,
        updatedAt: 1,
        lastPlayedAt: 1,
        deletedAt: null,
      }
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({ schemaVersion: 1, currentWorldId: worldId, worlds: [meta] }),
      )
      window.localStorage.setItem(
        legacyKey,
        JSON.stringify({
          schemaVersion: 1,
          profile: {
            totalLegacyPoints: 0,
            unlockedEndingIds: [],
            unlockedIdentityIds: ['default'],
            keptCardIds: [],
            unlockedMemes: [],
            unlockedAchievementIds: [],
            totalRuns: 0,
            settledRunIds: [],
          },
        }),
      )
    },
    { registryKey: REGISTRY_KEY, legacyKey: LEGACY_KEY, worldId: WORLD_ID },
  )
}

interface GameSave {
  schemaVersion: number
  runId: string
  savedAt: number
  state: {
    day: number
    slot: string
    actedThisSlot: boolean
    stats: {
      savings: number
      health: number
      energy: number
      stress: number
    }
    activeTraits: StatusTrait[]
    careerProjects: Array<{
      professionType: string
      title: string
      stage: string
      platformId?: string
    }>
  }
  logs: Array<{ text: string; day?: number; slot?: string }>
}

// ---------------------------------------------------------------------------
// Helper：从 localStorage 读取并解析主存档
// ---------------------------------------------------------------------------
async function readSave(page: Page): Promise<GameSave | null> {
  const raw = await page.evaluate((key) => {
    return window.localStorage.getItem(key)
  }, SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as GameSave
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// Helper：轮询等待存档满足条件，满足后返回存档对象
// ---------------------------------------------------------------------------
async function waitForSave(
  page: Page,
  predicate: (save: GameSave) => boolean,
  timeoutMs = 10000,
): Promise<GameSave> {
  // 先用 expect.poll 等待条件满足
  await expect
    .poll(
      async () => {
        const save = await readSave(page)
        return save ? predicate(save) : false
      },
      {
        timeout: timeoutMs,
        message: '等待存档满足条件',
      },
    )
    .toBe(true)

  // 条件满足后，读取完整存档对象返回
  const save = await readSave(page)
  if (!save) {
    throw new Error('存档条件已满足但读取失败')
  }
  return save
}

// ---------------------------------------------------------------------------
// 计算精力上限（考虑特质修正）
// 派生规则：基础上限 100 + Σ effects.energyMaxDelta
// ---------------------------------------------------------------------------
function computeMaxEnergy(activeTraits: StatusTrait[]): number {
  const BASE_ENERGY_MAX = 100
  return (
    BASE_ENERGY_MAX +
    activeTraits.reduce((sum, t) => sum + (t.effects.energyMaxDelta ?? 0), 0)
  )
}

// ---------------------------------------------------------------------------
// 计算压力上限（考虑特质修正）
// 派生规则：基础上限 300 + Σ effects.stressMaxDelta
// ---------------------------------------------------------------------------
function computeMaxStress(activeTraits: StatusTrait[]): number {
  const STRESS_MAX = 300
  return (
    STRESS_MAX +
    activeTraits.reduce((sum, t) => sum + (t.effects.stressMaxDelta ?? 0), 0)
  )
}

// ---------------------------------------------------------------------------
// 钳制函数
// ---------------------------------------------------------------------------
function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}

// ============================================================================
// 测试用例
// ============================================================================

test('新局 → 休息 → 当前世界存档更新 → 刷新后恢复完整状态（D3-B2）', async ({ page }) => {
  // -----------------------------------------------------------------------
  // Step 1: 播种当前世界与主遗产，加载页面，等待职业选择弹窗
  // -----------------------------------------------------------------------
  await seedWorld(page)
  await page.goto('/')

  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })

  // 确认网文作家选项存在
  const writerCard = careerDialog.getByRole('button', { name: /网文作家/ })
  await expect(writerCard).toBeVisible()

  // 确认网文作家为当前选中职业：底部选中详情区的 chip 显示「网文作家」
  // （职业卡片中 chip 显示的是状态文本「已开放」，名称在普通 div 中，不会冲突）
  const selectedCareerChip = careerDialog.locator('.chip', { hasText: '网文作家' })
  await expect(selectedCareerChip).toBeVisible()

  // -----------------------------------------------------------------------
  // Step 2: 点击确认按钮，启动新局
  // -----------------------------------------------------------------------
  const confirmBtn = careerDialog.getByRole('button', { name: '选择此路线' })
  await expect(confirmBtn).toBeVisible()

  // 确认匹配数量为 1
  const confirmCount = await confirmBtn.count()
  expect(confirmCount).toBe(1)

  await confirmBtn.click()

  // 等待职业选择弹窗消失
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })

  // 等待主界面出现（今日行动标题）
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  // -----------------------------------------------------------------------
  // Step 3: 等待初始存档写入，读取基线
  // -----------------------------------------------------------------------
  const baseline = await waitForSave(page, (s) => {
    return (
      s.runId !== undefined &&
      s.runId.length > 0 &&
      s.state.actedThisSlot === false
    )
  }, 15000)

  // 基线断言：初始状态的基本特征
  expect(baseline.schemaVersion).toBe(2)
  expect(baseline.state.day).toBe(1)
  expect(baseline.state.slot).toBe('morning')
  expect(baseline.state.actedThisSlot).toBe(false)
  expect(typeof baseline.state.stats.savings).toBe('number')
  expect(typeof baseline.state.stats.energy).toBe('number')
  expect(typeof baseline.state.stats.stress).toBe('number')
  expect(typeof baseline.state.stats.health).toBe('number')
  expect(Array.isArray(baseline.logs)).toBe(true)

  const baselineLogCount = baseline.logs.length

  // -----------------------------------------------------------------------
  // Step 4: 定位并点击「摆烂 / 休息」行动卡片
  // -----------------------------------------------------------------------
  const restButton = page.getByRole('button', { name: /摆烂\s*\/\s*休息/ })

  // 确认匹配数量为 1
  const restCount = await restButton.count()
  expect(restCount).toBe(1)

  await expect(restButton).toBeVisible()
  await expect(restButton).toBeEnabled()

  await restButton.click()

  // -----------------------------------------------------------------------
  // Step 5: 等待自动保存完成（actedThisSlot 变为 true，日志 +1）
  // -----------------------------------------------------------------------
  const afterAction = await waitForSave(page, (s) => {
    return (
      s.state.actedThisSlot === true &&
      s.logs.length === baselineLogCount + 1
    )
  }, 15000)

  // -----------------------------------------------------------------------
  // Step 6: 验证操作后的存档属性变化
  // -----------------------------------------------------------------------
  const traits = baseline.state.activeTraits || []
  const maxEnergy = computeMaxEnergy(traits)
  const maxStress = computeMaxStress(traits)

  // 预期变化
  const expectedSavings = baseline.state.stats.savings - 50
  const expectedHealth = clamp(baseline.state.stats.health + 10, 0, 100)
  const expectedEnergy = clamp(baseline.state.stats.energy + 28, 0, maxEnergy)
  const expectedStress = clamp(baseline.state.stats.stress - 12, 0, maxStress)

  // 数值断言
  expect(afterAction.state.stats.savings).toBe(expectedSavings)
  expect(afterAction.state.stats.health).toBe(expectedHealth)
  expect(afterAction.state.stats.energy).toBe(expectedEnergy)
  expect(afterAction.state.stats.stress).toBe(expectedStress)

  // 行动状态断言
  expect(afterAction.state.actedThisSlot).toBe(true)
  expect(afterAction.state.day).toBe(baseline.state.day)
  expect(afterAction.state.slot).toBe(baseline.state.slot)

  // runId 不变
  expect(afterAction.runId).toBe(baseline.runId)

  // 日志断言
  expect(afterAction.logs.length).toBe(baselineLogCount + 1)
  const lastLog = afterAction.logs[afterAction.logs.length - 1]
  expect(lastLog.text).toContain('摆烂 / 休息')

  // -----------------------------------------------------------------------
  // Step 7: 旧全局存档 key 必须零写入
  // -----------------------------------------------------------------------
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), OLD_SAVE_KEY),
  ).toBeNull()

  // -----------------------------------------------------------------------
  // Step 8: 刷新页面
  //   W1-D3-B2：稳定 primary 存档应恢复完整状态并进入正常游戏
  // -----------------------------------------------------------------------
  const rawBeforeReload = await page.evaluate((key) => {
    return window.localStorage.getItem(key)
  }, SAVE_KEY)
  await page.reload()

  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  // 确认职业选择弹窗未出现（恢复态不应重新开局）
  const careerDialogAfterReload = page
    .getByRole('dialog')
    .filter({ hasText: '选择你的自由职业路线' })
  await expect(careerDialogAfterReload).toHaveCount(0)

  // -----------------------------------------------------------------------
  // Step 9: 验证世界存档未被覆盖或删除，且旧全局 key 仍为空
  // -----------------------------------------------------------------------
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY),
  ).toBe(rawBeforeReload)
  const afterReload = await readSave(page)
  expect(afterReload).not.toBeNull()
  expect(afterReload!.runId).toBe(afterAction.runId)
  expect(afterReload!.state.actedThisSlot).toBe(true)
  expect(afterReload!.logs.length).toBe(afterAction.logs.length)
  expect(
    await page.evaluate((key) => window.localStorage.getItem(key), OLD_SAVE_KEY),
  ).toBeNull()
})

// ============================================================================
// 第二条：冷启动恢复已有存档
// 流程：新局 → 休息 → 记录存档 → storageState 迁移到全新 context → 自动恢复
// ============================================================================

const BASE_URL = 'http://127.0.0.1:4173'
const CAREER_MEMORY_KEY = 'fs-current-profession'

test('冷启动：已有当前世界存档自动恢复完整状态，不覆盖存档（D3-B2）', async ({
  page,
  context,
  browser,
}) => {
  // -----------------------------------------------------------------------
  // Step 1: 播种当前世界并在干净 context 中启动新局（网文作家）
  // -----------------------------------------------------------------------
  await seedWorld(page)
  await page.goto('/')

  const careerDialog = page
    .getByRole('dialog')
    .filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })

  const confirmBtn = careerDialog.getByRole('button', { name: '选择此路线' })
  await expect(confirmBtn).toBeVisible()
  await confirmBtn.click()

  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  // -----------------------------------------------------------------------
  // Step 2: 等待初始存档写入
  // -----------------------------------------------------------------------
  const baseline = await waitForSave(page, (s) => {
    return s.runId !== undefined && s.runId.length > 0 && s.state.actedThisSlot === false
  }, 15000)
  const baselineLogCount = baseline.logs.length

  // -----------------------------------------------------------------------
  // Step 3: 点击「摆烂 / 休息」，等待自动保存完成
  // -----------------------------------------------------------------------
  const restButton = page.getByRole('button', { name: /摆烂\s*\/\s*休息/ })
  expect(await restButton.count()).toBe(1)
  await expect(restButton).toBeEnabled()
  await restButton.click()

  const afterAction = await waitForSave(page, (s) => {
    return s.state.actedThisSlot === true && s.logs.length === baselineLogCount + 1
  }, 15000)

  // -----------------------------------------------------------------------
  // Step 4: 记录关键存档数据
  // -----------------------------------------------------------------------
  const saved = {
    runId: afterAction.runId,
    day: afterAction.state.day,
    slot: afterAction.state.slot,
    actedThisSlot: afterAction.state.actedThisSlot,
    stats: { ...afterAction.state.stats },
    logsLength: afterAction.logs.length,
    lastLogText: afterAction.logs[afterAction.logs.length - 1].text,
  }

  // -----------------------------------------------------------------------
  // Step 5: 导出当前 context 的存储状态（含 localStorage：主存档 + 职业记忆）
  // -----------------------------------------------------------------------
  const storageState = await context.storageState()

  // 确认 storageState 的 localStorage 中确实包含主存档与职业记忆
  const origin = storageState.origins.find((o) => o.origin === BASE_URL)
  expect(origin, 'storageState 应包含本站点 origin').toBeTruthy()
  const lsKeys = (origin?.localStorage ?? []).map((e) => e.name)
  expect(lsKeys).toContain(SAVE_KEY)
  expect(lsKeys).not.toContain(OLD_SAVE_KEY)
  expect(lsKeys).toContain(CAREER_MEMORY_KEY)
  const rawSaved = origin?.localStorage.find((e) => e.name === SAVE_KEY)?.value
  expect(rawSaved).toBeTruthy()

  // -----------------------------------------------------------------------
  // Step 6: 创建全新 browser context，加载刚才的存储状态
  //   注意：browser.newContext 不继承 config 的 baseURL，需显式传入
  // -----------------------------------------------------------------------
  const newContext = await browser.newContext({
    storageState,
    baseURL: BASE_URL,
  })
  const newPage = await newContext.newPage()

  try {
    // ---------------------------------------------------------------------
    // Step 7: 在新 context 中重新打开游戏
    // ---------------------------------------------------------------------
    await newPage.goto('/')

    // ---------------------------------------------------------------------
    // Step 8: D3-B2 恢复已有有效存档，应进入正常游戏
    // ---------------------------------------------------------------------
    await newPage.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

    const careerDialogAfter = newPage
      .getByRole('dialog')
      .filter({ hasText: '选择你的自由职业路线' })
    await expect(careerDialogAfter).toHaveCount(0)

    // ---------------------------------------------------------------------
    // Step 9: 数据层断言——世界存档字节未被覆盖或删除，旧全局 key 仍为空
    // ---------------------------------------------------------------------
    expect(
      await newPage.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY),
    ).toBe(rawSaved)
    const afterColdStart = await readSave(newPage)
    expect(afterColdStart).not.toBeNull()
    expect(afterColdStart!.runId).toBe(saved.runId)
    expect(afterColdStart!.state.day).toBe(saved.day)
    expect(afterColdStart!.state.slot).toBe(saved.slot)
    expect(afterColdStart!.state.actedThisSlot).toBe(saved.actedThisSlot)
    expect(afterColdStart!.state.stats.savings).toBe(saved.stats.savings)
    expect(afterColdStart!.state.stats.health).toBe(saved.stats.health)
    expect(afterColdStart!.state.stats.energy).toBe(saved.stats.energy)
    expect(afterColdStart!.state.stats.stress).toBe(saved.stats.stress)
    expect(afterColdStart!.logs.length).toBe(saved.logsLength)
    expect(afterColdStart!.logs[afterColdStart!.logs.length - 1].text).toBe(
      saved.lastLogText,
    )
    expect(
      await newPage.evaluate((key) => window.localStorage.getItem(key), OLD_SAVE_KEY),
    ).toBeNull()
  } finally {
    await newContext.close()
  }
})

// ============================================================================
// P2：4+1 平台浏览、新书入口、黑猫创建与风行旧作恢复
// ============================================================================
test('P2：四个开放平台按序可用，风行不出现在普通及新书入口', async ({ page }) => {
  const expectedNames = ['书盟中文网', '松果小说', '南窗文学城', '黑猫文库']

  await seedWorld(page)
  await page.goto('/')

  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })
  await careerDialog.getByRole('button', { name: '选择此路线' }).click()
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  const ecosystemPanel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await expect(ecosystemPanel.locator('header').getByRole('button')).toHaveText(expectedNames)
  for (const name of expectedNames) {
    await expect(ecosystemPanel.getByRole('button', { name, exact: true })).toBeVisible()
  }
  await expect(ecosystemPanel.getByRole('button', { name: '风行中文网', exact: true })).toHaveCount(0)

  const debugToggle = page.getByRole('button', { name: '🛠', exact: true })
  await debugToggle.click()
  const debugPanel = page.locator('.card').filter({ hasText: '开发调试面板' })
  for (const name of expectedNames) {
    await expect(
      debugPanel.getByRole('button', { name: `在${name}开新书`, exact: true }),
    ).toBeVisible()
  }
  await expect(
    debugPanel.getByRole('button', { name: '在风行中文网开新书', exact: true }),
  ).toHaveCount(0)
  await debugToggle.click()

  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const writerDialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await writerDialog.waitFor({ state: 'visible' })
  for (const name of expectedNames) {
    await expect(
      writerDialog.getByRole('button', { name: new RegExp(`^${name}\\s`) }),
    ).toBeVisible()
  }
  await expect(
    writerDialog.getByRole('button', { name: /^风行中文网\s/ }),
  ).toHaveCount(0)
  await expect(
    writerDialog.getByRole('button', { name: '在 书盟中文网 开书', exact: true }),
  ).toBeEnabled()

  await writerDialog.getByRole('button', { name: /松果小说/ }).click()
  await writerDialog.getByRole('button', { name: '在 松果小说 开书', exact: true }).click()
  await writerDialog.waitFor({ state: 'hidden' })
  await expect(page.getByText(/新书立项：.*（松果小说）/)).toBeVisible()

  await page.getByRole('button', { name: /写作\s*\/\s*更新\s*\/\s*完本/ }).click()
  const activeProjectDialog = page.getByRole('dialog').filter({ hasText: '写作工坊' })
  await expect(activeProjectDialog.getByText('松果小说', { exact: true })).toBeVisible()
  await expect(activeProjectDialog.getByText('写作策略', { exact: true })).toBeVisible()
})

test('P2：黑猫可开书，恢复的风行活跃旧作保留工坊且浏览回退书盟', async ({ page }) => {
  await seedWorld(page)
  await page.goto('/')

  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })
  await careerDialog.getByRole('button', { name: '选择此路线' }).click()
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const writerDialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await writerDialog.getByRole('button', { name: /^黑猫文库\s/ }).click()
  await writerDialog.getByRole('button', { name: '在 黑猫文库 开书', exact: true }).click()
  await writerDialog.waitFor({ state: 'hidden' })
  await expect(page.getByText(/新书立项：.*（黑猫文库）/)).toBeVisible()

  const heimaoSave = await waitForSave(page, (save) =>
    save.state.careerProjects.some(
      (project) => project.professionType === 'WRITER' && project.platformId === 'HEIMAO',
    ),
  )
  expect(heimaoSave.schemaVersion).toBe(2)

  await page.evaluate((key) => {
    const raw = window.localStorage.getItem(key)
    if (!raw) throw new Error('找不到待恢复的黑猫测试存档')
    const save = JSON.parse(raw) as GameSave
    const project = save.state.careerProjects.find(
      (candidate) => candidate.professionType === 'WRITER' && candidate.platformId === 'HEIMAO',
    )
    if (!project) throw new Error('找不到待转换为风行旧作的测试作品')
    project.platformId = 'SUCHUAN'
    window.localStorage.setItem(key, JSON.stringify(save))
  }, SAVE_KEY)

  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  await expect(
    page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' }),
  ).toHaveCount(0)

  const ecosystemPanel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await expect(
    ecosystemPanel.getByRole('button', { name: '书盟中文网', exact: true }),
  ).toHaveClass(/bg-brand-100/)
  await expect(
    ecosystemPanel.getByRole('button', { name: '风行中文网', exact: true }),
  ).toHaveCount(0)

  await page.getByRole('button', { name: /写作\s*\/\s*更新\s*\/\s*完本/ }).click()
  const activeProjectDialog = page.getByRole('dialog').filter({ hasText: '写作工坊' })
  await expect(activeProjectDialog.getByText('风行中文网', { exact: true })).toBeVisible()
  await expect(activeProjectDialog.getByText('写作策略', { exact: true })).toBeVisible()

  const restoredSave = await readSave(page)
  expect(restoredSave?.state.careerProjects.some(
    (project) => project.professionType === 'WRITER' && project.platformId === 'SUCHUAN',
  )).toBe(true)
})
