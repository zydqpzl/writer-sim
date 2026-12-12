import { test, expect, type Page } from '@playwright/test'

// ============================================================================
// P3-A 书盟中文网独立网站场景
// 覆盖：入口、真实数据、空状态、无副作用、跨日更新、视口适配与截图
// ============================================================================

const WORLD_ID = 'world-e2e-site'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface SiteSaveState {
  schemaVersion: number
  state: {
    day: number
    actedThisSlot: boolean
    careerProjects: Array<{
      id: string
      title: string
      penName: string
      platformId?: string
      professionType?: string
      stage: string
      dayLaunched?: number
      wordCount: number
    }>
    platformEcosystem: {
      npcs: Array<{
        id: string
        name: string
        platformId: string
        currentBookTitle: string
        wordCount: number
        status: string
      }>
      leaderboards: Array<{
        platformId: string
        boardType: string
        updatedDay: number
        entries: Array<{ id: string; rank: number; title: string }>
      }>
      rumors: Array<{ id: string; platformId: string; day: number; text: string }>
    }
  }
  logs: Array<{ text: string }>
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'E2E 网站测试世界',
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

async function readSave(page: Page): Promise<SiteSaveState | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as SiteSaveState
  } catch {
    return null
  }
}

async function waitForSave(
  page: Page,
  predicate: (save: SiteSaveState) => boolean,
  timeoutMs = 15000,
): Promise<SiteSaveState> {
  await expect
    .poll(
      async () => {
        const save = await readSave(page)
        return save ? predicate(save) : false
      },
      { timeout: timeoutMs, message: '等待存档满足条件' },
    )
    .toBe(true)

  const save = await readSave(page)
  if (!save) throw new Error('存档条件已满足但读取失败')
  return save
}

/** 以网文作家身份进入游戏主界面 */
async function startWriterRun(page: Page): Promise<void> {
  await page.goto('/')
  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })
  await careerDialog.getByRole('button', { name: '选择此路线' }).click()
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
}

/** 推进一个游戏日（三次休息 + 三次进入下一时段） */
async function advanceOneDay(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
    await page
      .getByRole('button', { name: /结束今日|进入下午|进入晚上/ })
      .click()
  }
}

/** 计算存档中书盟公开作品应有的数量（NPC 连载/停更 + 玩家已上架） */
function expectedSiteBookCount(save: SiteSaveState): number {
  const npcCount = save.state.platformEcosystem.npcs.filter(
    (npc) =>
      npc.platformId === 'ZHONGDIAN' &&
      (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  ).length
  const mineCount = save.state.careerProjects.filter(
    (project) =>
      project.professionType === 'WRITER' &&
      project.platformId === 'ZHONGDIAN' &&
      project.dayLaunched !== undefined &&
      ['LAUNCHED', 'SERIALIZING', 'COMPLETED'].includes(project.stage),
  ).length
  return npcCount + mineCount
}

const SITE_ENTRY = { name: '进入书盟中文网', exact: true } as const

test('P3-A：进入书盟网站展示真实数据，返回不改变游戏状态', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)
  // 等初始自动存档写完后取基线
  await page.waitForTimeout(300)

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()

  // 入口只在书盟页签出现
  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  await expect(page.getByRole('button', SITE_ENTRY)).toHaveCount(0)
  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await expect(page.getByRole('button', SITE_ENTRY)).toBeVisible()

  const beforeRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(beforeRaw).toBeTruthy()
  const before = JSON.parse(beforeRaw as string) as SiteSaveState

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()
  await expect(site.getByTestId('site-title')).toHaveText('书盟中文网')

  // 作品数与存档中真实书盟数据一致，且不混入其他平台
  await expect(site.getByTestId('site-book-card')).toHaveCount(expectedSiteBookCount(before))
  expect(expectedSiteBookCount(before)).toBeGreaterThan(0)
  await expect(site.getByText('松果小说')).toHaveCount(0)
  await expect(site.getByText('南窗文学城')).toHaveCount(0)
  await expect(site.getByText('黑猫文库')).toHaveCount(0)
  await expect(site.getByText('风行中文网')).toHaveCount(0)

  // 未生成的榜单与空动态使用空状态，不填充演示数据
  await expect(site.getByText(/本站榜单尚未生成/)).toBeVisible()
  await expect(site.getByText(/本站暂无站内动态/)).toBeVisible()

  // 层级低于游戏内必须优先处理的弹窗
  expect(await site.evaluate((el) => getComputedStyle(el).zIndex)).toBe('40')

  // 重复进入与退出
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
  await page.getByRole('button', SITE_ENTRY).click()
  await expect(site).toBeVisible()
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)

  // 无行动消耗、无时间推进、无日志、无存档写入
  const afterRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterRaw).toBe(beforeRaw)
  const after = JSON.parse(afterRaw as string) as SiteSaveState
  expect(after.state.day).toBe(before.state.day)
  expect(after.state.actedThisSlot).toBe(before.state.actedThisSlot)
  expect(after.logs.length).toBe(before.logs.length)
  await expect(page.getByText('今日行动')).toBeVisible()

  // 关闭网站后，原有写作工坊弹窗仍可正常打开
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  await expect(page.getByRole('dialog').filter({ hasText: '新书立项' })).toBeVisible()
})

test('P3-A：未上架的玩家新书不会进入公开书架', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  // 在书盟开新书（此时尚未上架）
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const writerDialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await writerDialog.waitFor({ state: 'visible' })
  await writerDialog.getByRole('button', { name: '在 书盟中文网 开书', exact: true }).click()
  await writerDialog.waitFor({ state: 'hidden' })

  const save = await waitForSave(page, (state) =>
    state.state.careerProjects.some(
      (project) =>
        project.professionType === 'WRITER' && project.platformId === 'ZHONGDIAN',
    ),
  )
  const project = save.state.careerProjects.find(
    (candidate) =>
      candidate.professionType === 'WRITER' && candidate.platformId === 'ZHONGDIAN',
  )
  expect(project).toBeTruthy()
  expect(project!.dayLaunched).toBeUndefined()

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()

  // 只展示 NPC 数量，未上架作品与其书名均不出现
  await expect(site.getByTestId('site-book-card')).toHaveCount(expectedSiteBookCount(save))
  await expect(site.getByText(project!.title, { exact: true })).toHaveCount(0)
  await expect(site.getByText('我的作品')).toHaveCount(0)
})

test('P3-A：跨日后重新进入网站展示最新榜单与动态', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  await advanceOneDay(page)
  const save = await waitForSave(
    page,
    (state) =>
      state.state.day >= 2 &&
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'ZHONGDIAN',
      ),
  )

  const expectedBoards = save.state.platformEcosystem.leaderboards.filter(
    (board) => board.platformId === 'ZHONGDIAN',
  ).length
  expect(expectedBoards).toBeGreaterThan(0)

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()

  // 榜单按本站真实数量渲染，且不展示算法分
  await expect(site.getByTestId('site-leaderboard')).toHaveCount(expectedBoards)
  await expect(site.getByText(/本站榜单尚未生成/)).toHaveCount(0)
  await expect(site.getByText(/非真实订阅、月票或推荐票统计/)).toBeVisible()
})

test('P3-A：刷新页面后网站访问状态不保留，游戏正常恢复', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  await page.getByRole('button', SITE_ENTRY).click()
  await expect(page.getByTestId('novel-site')).toBeVisible()

  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  await expect(page.getByTestId('novel-site')).toHaveCount(0)
  await expect(
    page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' }),
  ).toHaveCount(0)
})

test('P3-A：四种视口下无横向溢出，页头与返回按钮可见', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  // 推进一天，让榜单与作品内容完整，便于视觉审查
  await advanceOneDay(page)
  await waitForSave(
    page,
    (state) =>
      state.state.day >= 2 &&
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'ZHONGDIAN',
      ),
  )

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()

  const viewports = [
    { name: 'desktop-1280x720', width: 1280, height: 720 },
    { name: 'landscape-844x390', width: 844, height: 390 },
    { name: 'landscape-667x375', width: 667, height: 375 },
    { name: 'portrait-390x844', width: 390, height: 844 },
  ]

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.waitForTimeout(200)

    // 页面级与容器级均无横向溢出
    const docOverflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }))
    expect(docOverflow.scrollWidth).toBeLessThanOrEqual(docOverflow.clientWidth)

    const siteOverflow = await site.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
    }))
    expect(siteOverflow.scrollWidth).toBeLessThanOrEqual(siteOverflow.clientWidth)
    expect(siteOverflow.scrollHeight).toBeLessThanOrEqual(viewport.height + 1)

    // 头部标题与返回按钮始终可见且在视口内
    await expect(site.getByTestId('site-title')).toBeVisible()
    const backButton = site.getByRole('button', { name: '返回游戏' })
    await expect(backButton).toBeVisible()
    const box = await backButton.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1)
    expect(box!.height).toBeGreaterThanOrEqual(32)
    expect(box!.width).toBeGreaterThanOrEqual(60)

    // 主内容区独立纵向滚动
    const scroller = site.locator('div.overflow-y-auto').first()
    expect(await scroller.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)

    await page.screenshot({
      path: `p3a-screenshots/zhongdian-home-${viewport.name}.png`,
      fullPage: false,
    })
  }
})
