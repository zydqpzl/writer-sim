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
      publication?: unknown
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
        entries: Array<{
          type: 'player' | 'npc'
          id: string
          rank: number
          title: string
          author: string
        }>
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

/** 推进一个时段；若本时段已行动则直接进入下一时段 */
async function advanceSlotOrDay(page: Page): Promise<void> {
  const nextButton = page.getByRole('button', {
    name: /结束今日|进入下午|进入晚上/,
  })
  if (await nextButton.isDisabled()) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  }
  await nextButton.click()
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

  await expect(site.getByRole('heading', { name: '编辑推荐' })).toBeVisible()
  await expect(site.getByText('榜单暂未更新。', { exact: true })).toBeVisible()
  await expect(site.getByText('站内动态', { exact: true })).toHaveCount(0)
  await expect(site.getByText('老牌长篇商业订阅大站', { exact: true })).toHaveCount(0)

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
  await expect(site.getByText('榜单暂未更新。', { exact: true })).toHaveCount(0)
  await expect(site.getByText(/按游戏内平台算法|站内动态/)).toHaveCount(0)
})

test('书盟首页与网文江湖读取新建 v3 世界的日结，并在刷新后恢复', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByPlaceholder('例如：第一世界').fill('书盟 v3 验收')
  await page.getByRole('button', { name: '创建 v3 世界' }).click()
  await page.getByRole('button', { name: '选择此路线' }).click()

  // 走真实工坊与日结，避免用 v2 夹具或直接注入平台榜单。
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const workshop = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await workshop.getByPlaceholder(/输入书名/).fill('旧城异闻录')
  await workshop.getByRole('button', { name: '在 书盟中文网 开书', exact: true }).click()
  for (let slot = 0; slot < 3; slot++) await advanceSlotOrDay(page)
  await expect(page.getByText(/第\s*1\s*年 · 第\s*2\s*天/).first()).toBeVisible()

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await expect(panel.getByTestId('work-row').first()).toBeVisible()
  const site = page.getByTestId('novel-site')
  const openSite = () => page.getByRole('button', SITE_ENTRY).click()
  await openSite()
  await expect(site.getByTestId('site-book-card').first()).toBeVisible()
  await expect(site.getByTestId('site-leaderboard')).toHaveCount(4)
  await expect(site.getByText('旧城异闻录', { exact: true })).toHaveCount(0)
  await expect(site.getByText(/主动私信你|站内动态|按游戏内平台算法/)).toHaveCount(0)
  await page.screenshot({ path: testInfo.outputPath('zhongdian-v3-day2.png') })

  const titles = await site.getByTestId('site-book-card').getByRole('heading').allTextContents()
  await page.reload()
  await expect(site).toHaveCount(0)
  await openSite()
  await expect(site.getByTestId('site-leaderboard')).toHaveCount(4)
  expect(await site.getByTestId('site-book-card').getByRole('heading').allTextContents()).toEqual(titles)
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

test('P3-A：四种视口下无横向溢出，页头与返回按钮可见', async ({ page }, testInfo) => {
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

    // 主内容区独立纵向滚动，且页面本身不产生滚动
    const scroller = site.locator('div.overflow-y-auto').first()
    expect(await scroller.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
    expect(
      await page.evaluate(
        () =>
          document.documentElement.scrollHeight >
          document.documentElement.clientHeight,
      ),
    ).toBe(false)
    if (viewport.height < 600) {
      expect(
        await scroller.evaluate((el) => el.scrollHeight > el.clientHeight),
      ).toBe(true)
    }

    await page.screenshot({
      path: testInfo.outputPath(`zhongdian-home-${viewport.name}.png`),
      fullPage: false,
    })
  }
})

// ============================================================================
// 公开榜单过滤专项
// ============================================================================

/** 网站榜单渲染顺序（与 siteData.SITE_BOARD_ORDER 一致） */
const SITE_BOARD_ORDER = ['READING', 'NEW_BOOK', 'MONTHLY_TICKET', 'RECOMMEND'] as const

/** 构造仍可能进入引擎榜单的书盟旧档，验证公开榜单对历史数据的过滤。 */
async function createLegacyUnpublishedBook(page: Page): Promise<{ id: string; title: string }> {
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
      candidate.professionType === 'WRITER' &&
      candidate.platformId === 'ZHONGDIAN',
  )
  if (!project) throw new Error('未能创建书盟新书')
  await page.evaluate(({ key, id }) => {
    const legacy = JSON.parse(localStorage.getItem(key)!) as SiteSaveState
    const book = legacy.state.careerProjects.find((entry) => entry.id === id)
    if (!book) throw new Error('无法构造旧版书盟作品')
    delete book.publication
    localStorage.setItem(key, JSON.stringify(legacy))
  }, { key: SAVE_KEY, id: project.id })
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  return { id: project.id, title: project.title }
}

test('P3-A：未上架作品已进入引擎榜单时，网站公开榜单仍不显示且排名顺序不变', async ({
  page,
}) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const project = await createLegacyUnpublishedBook(page)

  // 跨日生成榜单（开书当天已在上午消耗行动，先补满当日剩余时段）
  for (let i = 0; i < 3; i++) {
    await advanceSlotOrDay(page)
  }
  const save = await waitForSave(
    page,
    (state) =>
      state.state.day >= 2 &&
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'ZHONGDIAN',
      ),
  )

  const boards = save.state.platformEcosystem.leaderboards.filter(
    (board) => board.platformId === 'ZHONGDIAN',
  )
  // 复现前提：引擎确实把未上架作品写入了榜单
  const playerEntries = boards.flatMap((board) =>
    board.entries.filter((entry) => entry.type === 'player'),
  )
  expect(playerEntries.some((entry) => entry.id === project.id)).toBe(true)

  const beforeRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()

  const boardElements = site.getByTestId('site-leaderboard')
  await expect(boardElements).toHaveCount(boards.length)

  // 逐榜比对：只保留合法公开条目，且原始顺序与 rank 不变
  for (let i = 0; i < SITE_BOARD_ORDER.length; i++) {
    const saved = boards.find((board) => board.boardType === SITE_BOARD_ORDER[i])
    if (!saved) continue
    const publicEntries = saved.entries
      .filter((entry) => entry.type === 'npc')
      .slice(0, 10)
    const renderedRanks = await boardElements
      .nth(i)
      .getByTestId('site-rank-row')
      .evaluateAll((elements) =>
        elements.map((element) => element.getAttribute('data-rank')),
      )
    expect(renderedRanks).toEqual(publicEntries.map((entry) => String(entry.rank)))
  }

  // 未上架作品不出现在任何榜单中
  await expect(
    site.getByTestId('site-rank-row').getByText('我的', { exact: true }),
  ).toHaveCount(0)
  await expect(site.getByText(project.title, { exact: true })).toHaveCount(0)

  // 浏览网站不修改存档与原始榜单数据
  const afterRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterRaw).toBe(beforeRaw)
  const after = JSON.parse(afterRaw as string) as SiteSaveState
  const afterPlayerEntries = after.state.platformEcosystem.leaderboards
    .filter((board) => board.platformId === 'ZHONGDIAN')
    .flatMap((board) => board.entries.filter((entry) => entry.type === 'player'))
  expect(afterPlayerEntries.length).toBe(playerEntries.length)
  expect(afterPlayerEntries.map((entry) => entry.rank)).toEqual(
    playerEntries.map((entry) => entry.rank),
  )
})

test('P3-A：已上架作品在网站榜单正常显示且作者名为实际笔名', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const project = await createLegacyUnpublishedBook(page)

  // 模拟作品已上架：写入合法的 dayLaunched 与已上架阶段
  await page.evaluate(
    ({ key, projectId }) => {
      const raw = window.localStorage.getItem(key)
      if (!raw) throw new Error('缺少可修改的存档')
      const save = JSON.parse(raw) as SiteSaveState
      const target = save.state.careerProjects.find(
        (candidate) => candidate.id === projectId,
      )
      if (!target) throw new Error('存档中找不到目标作品')
      target.stage = 'LAUNCHED'
      target.dayLaunched = save.state.day
      window.localStorage.setItem(key, JSON.stringify(save))
    },
    { key: SAVE_KEY, projectId: project.id },
  )

  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  for (let i = 0; i < 3; i++) {
    await advanceSlotOrDay(page)
  }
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

  // 作品出现在公开书架与榜单中
  const rows = site.getByTestId('site-rank-row').filter({ hasText: project.title })
  await expect(rows.first()).toBeVisible()
  await expect(
    rows.first().getByText('我的', { exact: true }),
  ).toBeVisible()

  // 作者名使用公开作品的实际 penName，而不是引擎占位名
  const save = await waitForSave(page, (state) => state.state.day >= 2)
  const activeProject = save.state.careerProjects.find(
    (candidate) => candidate.id === project.id,
  )
  expect(activeProject?.penName).toBeTruthy()
  await expect(rows.first()).toContainText(activeProject!.penName)
})

test('P3-A：榜单只剩未公开条目时显示暂无上榜作品空状态', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const project = await createLegacyUnpublishedBook(page)
  for (let i = 0; i < 3; i++) {
    await advanceSlotOrDay(page)
  }
  await waitForSave(
    page,
    (state) =>
      state.state.day >= 2 &&
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'ZHONGDIAN',
      ),
  )

  // 让本站各榜只剩该未上架作品的条目
  const stripped = await page.evaluate(
    ({ key, projectId }) => {
      const raw = window.localStorage.getItem(key)
      if (!raw) throw new Error('缺少可修改的存档')
      const save = JSON.parse(raw) as SiteSaveState
      let kept = 0
      for (const board of save.state.platformEcosystem.leaderboards) {
        if (board.platformId !== 'ZHONGDIAN') continue
        board.entries = board.entries.filter(
          (entry) => entry.type === 'player' && entry.id === projectId,
        )
        board.entries.forEach((entry, index) => {
          entry.rank = index + 1
        })
        kept += board.entries.length
      }
      window.localStorage.setItem(key, JSON.stringify(save))
      return kept
    },
    { key: SAVE_KEY, projectId: project.id },
  )
  expect(stripped).toBeGreaterThan(0)

  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  await page.getByRole('button', SITE_ENTRY).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()

  // 榜单本身存在，但没有任何合法公开条目
  await expect(site.getByTestId('site-leaderboard').first()).toBeVisible()
  await expect(site.getByText('暂无上榜作品')).toHaveCount(
    await site.getByTestId('site-leaderboard').count(),
  )
  await expect(site.getByText(project.title, { exact: true })).toHaveCount(0)
})
