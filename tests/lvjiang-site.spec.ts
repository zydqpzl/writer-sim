import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S4-A：南窗文学城正式网站与作者中心
// 覆盖：站点入口与独立视觉、与书盟/松果的数据隔离、真实分类 / 搜索 / 详情、
//       草稿不进入读者站、首章审核后进入公开目录、未签约公开作品可见、
//       作者中心开书入口与同时连载限制、关闭 / 跨日 / 刷新 / 世界切换。
// ============================================================================

const WORLD_ID = 'world-e2e-lvjiang-s4a'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

/** 南窗五类题材入口：本轮只实现前五类，中短篇与书评专栏不建入口 */
const LVJIANG_CATEGORY_NAMES = ['都市现代', '现实人生', '悬疑推理', '古代故事', '幻想世界']

interface SiteProject {
  id: string
  title: string
  penName: string
  platformId?: string
  professionType?: string
  stage: string
  dayLaunched?: number
  lastUpdatedDay?: number
  wordCount: number
  totalChapters: number
  signed: boolean
  genre: string
  publication?: {
    synopsis: string
    draftWords: number
    draftQuality: number
    firstPublishedDay?: number
    review?: { dueDay: number; words: number; quality: number }
  }
  stats: { totalRevenue: number }
}

interface SiteSave {
  state: {
    day: number
    actedThisSlot: boolean
    careerProjects: SiteProject[]
    platformEcosystem: {
      npcs: Array<{
        id: string
        name: string
        platformId: string
        currentBookTitle: string
        status: string
        siteMeta?: { categoryId: string; synopsis: string }
      }>
      leaderboards: Array<{
        platformId: string
        boardType: string
        updatedDay: number
        entries: Array<{ type: 'player' | 'npc'; id: string; rank: number; title: string; author: string }>
      }>
    }
  }
  logs: Array<{ text: string }>
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S4-A 南窗网站测试世界',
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

async function startWriterRun(page: Page): Promise<void> {
  await page.goto('/')
  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })
  await careerDialog.getByRole('button', { name: '选择此路线' }).click()
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
}

async function readSave(page: Page): Promise<SiteSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as SiteSave
  } catch {
    return null
  }
}

async function waitForSave(
  page: Page,
  predicate: (save: SiteSave) => boolean,
  message = '等待存档满足条件',
): Promise<SiteSave> {
  await expect
    .poll(async () => {
      const save = await readSave(page)
      return save ? predicate(save) : false
    }, { timeout: 15000, message })
    .toBe(true)
  const save = await readSave(page)
  if (!save) throw new Error('存档读取失败')
  return save
}

/** 南窗公开目录：NPC 连载/停更 + 已上架玩家作品 + 已公开连载（含未签约） */
function expectedPublicBooks(save: SiteSave): number {
  const npcCount = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'LVJIANG' && (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  ).length
  const mineCount = save.state.careerProjects.filter((project) => {
    if (project.professionType !== 'WRITER' || project.platformId !== 'LVJIANG') return false
    const launched =
      project.dayLaunched !== undefined &&
      ['LAUNCHED', 'SERIALIZING', 'COMPLETED'].includes(project.stage)
    const serial =
      project.publication?.firstPublishedDay !== undefined && project.totalChapters > 0
    return launched || serial
  }).length
  return npcCount + mineCount
}

async function openSite(page: Page, entry: '南窗文学城' | '松果小说' | '书盟中文网') {
  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await panel.getByRole('button', { name: entry, exact: true }).click()
  await page.getByRole('button', { name: `进入${entry}`, exact: true }).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()
  return site
}

const workshop = (page: Page) => page.getByRole('dialog').filter({ hasText: '草稿与发布' })

async function createLvjiangBook(page: Page, title: string, penName: string) {
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /南窗文学城/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill(penName)
  await dialog.getByPlaceholder(/输入书名/).fill(title)
  await dialog.getByRole('button', { name: '在 南窗文学城 开书' }).click()
  await expect(page.getByText(new RegExp(`新书立项：${title}（南窗文学城）`))).toBeVisible()
}

test('S4-A：南窗入口、独立视觉与五个首页板块，栏目不与松果混用', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const site = await openSite(page, '南窗文学城')
  await expect(site.getByTestId('site-title')).toHaveText('南窗文学城')
  await expect(site.getByTestId('lvjiang-masthead')).toBeVisible()
  await expect(site.getByTestId('lvjiang-featured')).toBeVisible()
  await expect(site.getByTestId('lvjiang-themes')).toBeVisible()
  await expect(site.getByTestId('lvjiang-recent')).toBeVisible()
  await expect(site.getByTestId('lvjiang-boards')).toBeVisible()
  await expect(site.getByTestId('lvjiang-catalog')).toBeVisible()

  // 五个题材入口 + 全部
  await expect(site.getByTestId('lvjiang-category')).toHaveCount(6)
  for (const name of LVJIANG_CATEGORY_NAMES) {
    await expect(site.getByTestId('lvjiang-category').filter({ hasText: name })).toHaveCount(1)
    await expect(site.getByTestId('lvjiang-theme').filter({ hasText: name })).toHaveCount(1)
  }
  await expect(site.getByTestId('lvjiang-theme')).toHaveCount(5)
  // 中短篇与书评专栏不建无功能入口
  await expect(site.getByText('中短篇小说', { exact: false })).toHaveCount(0)
  await expect(site.getByText('书评与专栏', { exact: false })).toHaveCount(0)

  // 不沿用松果的推荐流栏目，也不把热度榜改名成口碑 / 评分榜
  await expect(site.getByRole('heading', { name: '热门推荐' })).toHaveCount(0)
  await expect(site.getByRole('heading', { name: '分类书库' })).toHaveCount(0)
  await expect(site.getByText(/口碑榜|评分榜|读者好评/)).toHaveCount(0)
  await expect(site.getByRole('heading', { name: '阅读热度榜' })).toBeVisible()
  await expect(site.getByRole('heading', { name: '推荐榜' })).toBeVisible()

  // 站内作者中心入口（南窗启用）
  await expect(site.getByRole('button', { name: '作者中心' })).toBeVisible()

  await page.screenshot({ path: 's4-screenshots/lvjiang-home-desktop-1280x720.png' })

  // 四视口：不出现横向溢出
  for (const viewport of [
    { width: 844, height: 390, name: '844x390' },
    { width: 667, height: 375, name: '667x375' },
    { width: 390, height: 844, name: '390x844' },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.waitForTimeout(180)
    const overflow = await site.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
    await page.screenshot({
      path: `s4-screenshots/lvjiang-home-${viewport.name}.png`,
      fullPage: false,
    })
  }
  await page.setViewportSize({ width: 1280, height: 720 })

  // 关闭后回到游戏，站点不再渲染
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
})

test('S4-A：南窗分类、搜索与详情只使用本站真实公开作品，与松果书盟隔离', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  // 推进一天，让引擎生成真实榜单
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
    await page.getByRole('button', { name: /结束今日|进入下午|进入晚上/ }).click()
  }
  const save = await waitForSave(
    page,
    (state) =>
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'LVJIANG' && board.boardType === 'READING',
      ),
    '等待南窗榜单生成',
  )

  const site = await openSite(page, '南窗文学城')
  const catalog = site.getByTestId('lvjiang-catalog')
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))

  // 榜单条目与公开作品一致（保留原始排名，不重排）
  const reading = save.state.platformEcosystem.leaderboards.find(
    (board) => board.platformId === 'LVJIANG' && board.boardType === 'READING',
  )!
  const publicNpcIds = new Set(
    save.state.platformEcosystem.npcs
      .filter((npc) => npc.platformId === 'LVJIANG' && ['ACTIVE', 'HIATUS'].includes(npc.status))
      .map((npc) => npc.id),
  )
  const expectedTop = reading.entries
    .filter((entry) => entry.type === 'npc' && publicNpcIds.has(entry.id))
    .sort((a, b) => a.rank - b.rank)[0]
  expect(expectedTop).toBeTruthy()
  const readingBoard = site.getByTestId('lvjiang-board').filter({ hasText: '阅读热度榜' })
  const rows = readingBoard.getByTestId('site-rank-row')
  await expect(rows.first()).toHaveAttribute('data-rank', String(expectedTop!.rank))
  await expect(rows.first()).toContainText(expectedTop!.title)

  // 榜单点进详情：同一本书的署名与标题
  await rows.first().getByRole('button', { name: expectedTop!.title, exact: true }).click()
  const detail = site.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: expectedTop!.title })).toBeVisible()
  await expect(detail.getByText(`${expectedTop!.author} 著`)).toBeVisible()
  await page.screenshot({ path: 's4-screenshots/lvjiang-detail-desktop-1280x720.png' })

  // 分类书库：按真实分类过滤，无作品的分类给出自然空状态
  await site.locator('header').getByRole('button', { name: '南窗首页' }).click()
  for (const name of LVJIANG_CATEGORY_NAMES) {
    await site.getByTestId('lvjiang-category').filter({ hasText: name }).click()
    const themeCount = Number(
      await site.getByTestId('lvjiang-theme').filter({ hasText: name })
        .getAttribute('data-count'),
    )
    await expect(catalog.getByTestId('site-book-card')).toHaveCount(themeCount)
  }
  await site.getByTestId('lvjiang-category').filter({ hasText: '全部' }).click()
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))
  await page.screenshot({ path: 's4-screenshots/lvjiang-category-desktop-1280x720.png' })

  // 跨站隔离：松果与书盟的 NPC 作品在未经本站生成前不会出现在南窗
  const lvjiangTitles = save.state.platformEcosystem.npcs
    .filter((npc) => npc.platformId === 'LVJIANG')
    .map((npc) => npc.currentBookTitle)
  const kuaiyueOnly = save.state.platformEcosystem.npcs.find(
    (npc) => npc.platformId === 'KUAIYUE' && !lvjiangTitles.includes(npc.currentBookTitle),
  )
  if (kuaiyueOnly) {
    await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(kuaiyueOnly.currentBookTitle)
    await site.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(site.getByText('未找到相关作品。')).toBeVisible()
    await site.locator('header').getByRole('button', { name: '南窗首页' }).click()
  }

  // 作者署名搜索：能命中本站真实作品
  const target = save.state.platformEcosystem.npcs.find(
    (npc) => npc.platformId === 'LVJIANG' && ['ACTIVE', 'HIATUS'].includes(npc.status),
  )!
  await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(target.name)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByTestId('site-book-card').first()).toBeVisible()
  await expect(site.getByText(target.currentBookTitle, { exact: false }).first()).toBeVisible()
})

test('S4-B：南窗 NPC 作品保留真实分类与简介，分类书库按本站分类收书', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page, (state) => state.state.day === 1)
  const lvjiangNpcs = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'LVJIANG' && ['ACTIVE', 'HIATUS'].includes(npc.status),
  )
  expect(lvjiangNpcs.length).toBeGreaterThan(0)

  // 生成结果里每本南窗作品都带南窗合法分类与简介
  const validCategoryIds = ['lv-urban', 'lv-realism', 'lv-mystery', 'lv-ancient', 'lv-fantasy']
  expect(
    lvjiangNpcs.every(
      (npc) =>
        npc.siteMeta !== undefined &&
        validCategoryIds.includes(npc.siteMeta.categoryId) &&
        npc.siteMeta.synopsis.length > 0,
    ),
  ).toBe(true)

  const site = await openSite(page, '南窗文学城')
  for (const categoryId of validCategoryIds) {
    const expected = lvjiangNpcs.filter((npc) => npc.siteMeta!.categoryId === categoryId).length
    const theme = site.locator(`[data-testid="lvjiang-theme"][data-category="${categoryId}"]`)
    await expect(theme).toHaveAttribute('data-count', String(expected))
    // 分类入口只按本站真实分类收书
    await site.locator(`[data-testid="lvjiang-category"][data-category="${categoryId}"]`).click()
    await expect(site.getByTestId('lvjiang-catalog').getByTestId('site-book-card')).toHaveCount(expected)
  }
  // 南窗分类条不出现松果分类名
  for (const name of ['都市人生', '现代情感', '玄幻仙侠']) {
    await expect(site.locator('[data-testid="lvjiang-category"]').filter({ hasText: name })).toHaveCount(0)
  }

  // 详情展示存档里保存的真实简介，而不是编造内容
  await site.locator('[data-testid="lvjiang-category"][data-category="all"]').click()
  const targetNpc = lvjiangNpcs[0]
  await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(targetNpc.currentBookTitle)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await site.getByTestId('site-book-card').first().getByRole('button').first().click()
  const detail = site.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: targetNpc.currentBookTitle })).toBeVisible()
  await expect(detail.getByText(targetNpc.siteMeta!.synopsis)).toBeVisible()
  await expect(detail.getByText('作者暂未填写简介。')).toHaveCount(0)
  await page.screenshot({ path: 's4-screenshots/lvjiang-detail-synopsis-1280x720.png' })
})

test('S4-A：南窗草稿不进入读者站，首章审核通过后进入公开目录且未签约仍可见', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const before = await waitForSave(page, (state) => state.state.day === 1)
  await page.waitForTimeout(200)

  // 书名刻意取在模板池之外：若与南窗 NPC 模板同名，读者端搜索会命中 NPC 作品，
  // 「草稿搜不到」就不再成立（该断言必须只由玩家草稿的可见性决定）。
  const title = '雨夜旧书店'
  await createLvjiangBook(page, title, '南窗旧友')

  // 草稿阶段：读者端搜不到
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()

  let site = await openSite(page, '南窗文学城')
  await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(title)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByText('未找到相关作品。')).toBeVisible()
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 提交首章审核：审核进度与上架状态来自真实存档
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  site = await openSite(page, '南窗文学城')
  await site.getByRole('button', { name: '作者中心' }).click()
  const center = site.getByTestId('site-author-center')
  await expect(center.getByTestId('author-pen-name')).toHaveText('南窗旧友')
  await expect(center.getByTestId('author-project')).toContainText('首章审核中')
  await expect(center.getByTestId('author-review')).toContainText('预计第 2 天出结果')
  await expect(center.getByTestId('author-review-progress')).toContainText('首章审核中')
  await expect(center.getByTestId('author-launch-status')).toContainText('未上架')
  // 南窗商业状态用词不是广告分发
  const commercial = center.getByTestId('author-commercial-status')
  await expect(commercial).toContainText('商业分发')
  await expect(commercial).not.toContainText('广告分发')
  await expect(commercial).toHaveAttribute('data-eligible', 'false')
  await page.screenshot({ path: 's4-screenshots/lvjiang-author-center-review-1280x720.png' })
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 次日审核通过 → 公开连载
  await page.getByRole('button', { name: '进入晚上' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在南窗文学城公开连载/)).toBeVisible()

  const save = await waitForSave(
    page,
    (state) =>
      state.state.careerProjects.some(
        (project) =>
          project.platformId === 'LVJIANG' &&
          project.title === title &&
          project.publication?.firstPublishedDay !== undefined,
      ),
    '等待南窗首章公开',
  )
  const project = save.state.careerProjects.find(
    (candidate) => candidate.platformId === 'LVJIANG' && candidate.title === title,
  )!
  expect(project.signed).toBe(false)
  expect(project.dayLaunched).toBeUndefined()

  site = await openSite(page, '南窗文学城')
  const catalog = site.getByTestId('lvjiang-catalog')
  await expect(catalog.getByText(title)).toBeVisible()
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))
  // 未签约公开作品不进入商业候选榜单
  await expect(site.getByTestId('lvjiang-boards').getByText(title)).toHaveCount(0)
  // 近期更新使用真实更新时间（玩家本站作品有 lastUpdatedDay）
  await expect(site.getByTestId('lvjiang-recent')).toHaveAttribute('data-source', 'last-updated')
  await expect(site.getByTestId('lvjiang-recent')).toContainText(title)

  await site.getByRole('button', { name: '作者中心' }).click()
  await expect(center.getByTestId('author-project')).toContainText('公开连载中 · 未签约')
  await expect(center.getByTestId('author-review-progress')).toContainText('首章已通过审核')
  await expect(center.getByTestId('author-launch-status')).toContainText('未上架')
  await expect(center.getByTestId('author-revenue')).toContainText('¥0')
  await expect(center.getByTestId('author-draft-words')).toContainText('待发布草稿 2,500 字')
  await page.screenshot({ path: 's4-screenshots/lvjiang-author-center-desktop-1280x720.png' })
  expect(before.state.day).toBe(1)
})

test('S4-A：南窗作者中心开书入口默认南窗，同时连载限制与查看不消耗行动', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  // 先在松果开一本，形成「其他地方还有在更作品」
  const kuaiyueTitle = '果壳里的整座城'
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /松果小说/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill('果壳码字人')
  await dialog.getByPlaceholder(/输入书名/).fill(kuaiyueTitle)
  await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()
  await expect(page.getByText(new RegExp(`新书立项：${kuaiyueTitle}（松果小说）`))).toBeVisible()

  const beforeRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  const site = await openSite(page, '南窗文学城')
  await site.getByRole('button', { name: '作者中心' }).click()
  const center = site.getByTestId('site-author-center')
  await expect(center).toBeVisible()
  await expect(center.getByTestId('author-pen-name')).toHaveText('尚无本站笔名')
  // 同时连载限制：提示在更作品，不提供开新书按钮
  await expect(center.getByTestId('author-other-platform-notice')).toContainText(kuaiyueTitle)
  await expect(center.getByRole('button', { name: '在南窗文学城开新书' })).toHaveCount(0)

  // 浏览网站与作者中心不消耗行动、不写存档
  const afterCenter = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterCenter).toBe(beforeRaw)
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
})

test('S4-A：南窗站在跨日、刷新与 v3 世界切换后保持一致', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByPlaceholder('例如：第一世界').fill('南窗访问一致性')
  await page.getByRole('button', { name: '创建 v3 世界', exact: true }).click()
  await page.getByRole('button', { name: '选择此路线' }).click()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  let site = await openSite(page, '南窗文学城')
  await expect(site.getByTestId('lvjiang-masthead')).toBeVisible()
  // v3 新世界首日还没有生态作品：如实展示空状态，不补造作品
  await expect(site.getByTestId('lvjiang-catalog').getByText('本站暂未公开作品。')).toBeVisible()
  await expect(site.getByTestId('lvjiang-recent')).toHaveAttribute('data-source', 'new-books')
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 跨日：站点仍能打开（日推进以顶栏真实日期变化为准）
  const dayTextBefore = await page.getByText(/第 \d+ 年 · 第 \d+ 天/).first().innerText()
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
    await page.getByRole('button', { name: /结束今日|进入下午|进入晚上/ }).click()
  }
  await expect
    .poll(async () => page.getByText(/第 \d+ 年 · 第 \d+ 天/).first().innerText(), { timeout: 15000 })
    .not.toBe(dayTextBefore)

  site = await openSite(page, '南窗文学城')
  await expect(site.getByTestId('lvjiang-catalog').getByTestId('site-book-card').first()).toBeVisible()
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 刷新后重新打开：仍然是同一个 v3 世界，栏目与分类入口不变
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  site = await openSite(page, '南窗文学城')
  await expect(site.getByTestId('site-title')).toHaveText('南窗文学城')
  await expect(site.getByTestId('lvjiang-category')).toHaveCount(6)
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
})