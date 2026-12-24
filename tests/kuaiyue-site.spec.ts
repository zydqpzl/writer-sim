import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S3-A：松果小说正式首页与基础作者中心
// 覆盖：与书盟的布局/栏目/视觉差异、公开书库含未签约连载、分类筛选、
//       推荐/榜单与详情关联、作者中心真实数据、开书默认平台与行动成本、
//       返回游戏 / 跨日 / 刷新一致性、四视口与 v2/v3。
// ============================================================================

const WORLD_ID = 'world-e2e-kuaiyue-s3a'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

/** S3-B1：站点分类 ID 与展示名的对应（仅测试断言用） */
const KUAIYUE_CATEGORY_NAMES: Record<string, string> = {
  'urban-life': '都市人生',
  'modern-emotion': '现代情感',
  'period-realism': '年代现实',
  'history-classical': '历史古风',
  'xuanhuan-xianxia': '玄幻仙侠',
  'fantasy-adventure': '奇幻冒险',
  'suspense-thriller': '悬疑惊悚',
  'sci-fi-apocalypse': '科幻末世',
  'gaming-esports': '游戏竞技',
  'light-novel-derivative': '轻小说与衍生',
}

interface KuaiyueProject {
  id: string
  title: string
  penName: string
  platformId?: string
  professionType?: string
  stage: string
  dayLaunched?: number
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

interface KuaiyueSave {
  state: {
    day: number
    actedThisSlot: boolean
    careerProjects: KuaiyueProject[]
    platformEcosystem: {
      npcs: Array<{
        id: string
        name: string
        platformId: string
        currentBookTitle: string
        status: string
        // S3-B1：作品级可选公开元数据（旧档可能没有）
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
        name: 'S3-A 松果网站测试世界',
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

async function readSave(page: Page): Promise<KuaiyueSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as KuaiyueSave
  } catch {
    return null
  }
}

async function waitForSave(
  page: Page,
  predicate: (save: KuaiyueSave) => boolean,
  message = '等待存档满足条件',
): Promise<KuaiyueSave> {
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

/** 松果公开目录应有的作品数：NPC 连载/停更 + 已上架玩家作品 + 已公开免费连载 */
function expectedPublicBooks(save: KuaiyueSave): number {
  const npcCount = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'KUAIYUE' && (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  ).length
  const mineCount = save.state.careerProjects.filter((project) => {
    if (project.professionType !== 'WRITER' || project.platformId !== 'KUAIYUE') return false
    const launched =
      project.dayLaunched !== undefined &&
      ['LAUNCHED', 'SERIALIZING', 'COMPLETED'].includes(project.stage)
    const freeSerial =
      project.publication?.firstPublishedDay !== undefined && project.totalChapters > 0
    return launched || freeSerial
  }).length
  return npcCount + mineCount
}

/** S3-B1：本站仍公开的 NPC 作品按保存分类统计（旧作品没有分类，不计入） */
function expectedNpcCategoryCount(save: KuaiyueSave, categoryId: string): number {
  return save.state.platformEcosystem.npcs.filter(
    (npc) =>
      npc.platformId === 'KUAIYUE' &&
      (npc.status === 'ACTIVE' || npc.status === 'HIATUS') &&
      npc.siteMeta?.categoryId === categoryId,
  ).length
}

async function openKuaiyueSite(page: Page) {
  await page.locator('.card').filter({ hasText: '网文江湖' }).first()
    .getByRole('button', { name: '松果小说', exact: true }).click()
  await page.getByRole('button', { name: '进入松果小说', exact: true }).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()
  return site
}

const workshop = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: '草稿与发布' })

/** 通过新书立项弹窗在松果开书 */
async function createKuaiyueBook(page: Page, title: string, penName: string) {
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /松果小说/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill(penName)
  await dialog.getByPlaceholder(/输入书名/).fill(title)
  await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()
  await expect(page.getByText(new RegExp(`新书立项：${title}（松果小说）`))).toBeVisible()
}

test('S3-A：松果首页与书盟首页的栏目、布局与视觉明显不同', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()

  // 松果：推荐流形态
  const kuaiyue = await openKuaiyueSite(page)
  await expect(kuaiyue.getByTestId('site-title')).toHaveText('松果小说')
  await expect(kuaiyue.getByRole('heading', { name: '热门推荐' })).toBeVisible()
  await expect(kuaiyue.getByRole('heading', { name: '新书发现' })).toBeVisible()
  await expect(kuaiyue.getByRole('heading', { name: '阅读热度榜' })).toBeVisible()
  await expect(kuaiyue.getByRole('heading', { name: '分类书库' })).toBeVisible()
  await expect(kuaiyue.getByRole('heading', { name: '全部公开作品' })).toBeVisible()
  await expect(kuaiyue.getByText('编辑推荐', { exact: true })).toHaveCount(0)
  // 十个商业分类入口 + 全部
  await expect(kuaiyue.getByTestId('kuaiyue-category')).toHaveCount(11)
  for (const name of [
    '都市人生',
    '现代情感',
    '年代现实',
    '历史古风',
    '玄幻仙侠',
    '奇幻冒险',
    '悬疑惊悚',
    '科幻末世',
    '游戏竞技',
    '轻小说与衍生',
  ]) {
    await expect(
      kuaiyue.getByTestId('kuaiyue-category').filter({ hasText: name }),
    ).toHaveCount(1)
  }
  // 首页不再出现开发阶段说明
  await expect(kuaiyue.getByText(/暂未配置/)).toHaveCount(0)
  await page.screenshot({ path: 's3-screenshots/kuaiyue-home-desktop-1280x720.png' })

  // 横屏截图
  await page.setViewportSize({ width: 844, height: 390 })
  await page.waitForTimeout(200)
  const overflow = await kuaiyue.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
  await page.screenshot({ path: 's3-screenshots/kuaiyue-home-landscape-844x390.png' })

  // 书盟：编辑推荐形态，两站栏目互不混用
  await page.setViewportSize({ width: 1280, height: 720 })
  await kuaiyue.getByRole('button', { name: '返回游戏' }).click()
  await expect(kuaiyue).toHaveCount(0)
  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
  const zhongdian = page.getByTestId('novel-site')
  await expect(zhongdian.getByRole('heading', { name: '编辑推荐' })).toBeVisible()
  await expect(zhongdian.getByRole('heading', { name: '排行榜' })).toBeVisible()
  // S6-A：书盟补齐真实公开书库入口（书盟自己的紧凑书目，不与松果的分类书库混用）
  await expect(zhongdian.getByRole('heading', { name: '全部公开作品' })).toBeVisible()
  await expect(zhongdian.getByTestId('zhongdian-catalog')).toBeVisible()
  await expect(zhongdian.getByTestId('kuaiyue-catalog')).toHaveCount(0)
  await expect(zhongdian.getByRole('heading', { name: '热门推荐' })).toHaveCount(0)
  await expect(zhongdian.getByRole('heading', { name: '分类书库' })).toHaveCount(0)
  // S6-A：书盟作者中心已启用（原断言「首轮只在松果激活」已过时）
  await expect(zhongdian.getByRole('button', { name: '作者中心' })).toBeVisible()
})

test('S3-A：公开书库包含已公开但未签约的连载，且该连载不进入榜单与推荐', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const title = '果壳里的整座城'
  await createKuaiyueBook(page, title, '果壳码字人')

  // 首章：打磨 1,200 字后提交审核
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  // 审核期间读者看不到这本书
  let site = await openKuaiyueSite(page)
  await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(title)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByText('未找到相关作品。')).toBeVisible()
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 审核期继续写 2,500 字，推进到次日使首章公开
  await page.getByRole('button', { name: '进入晚上' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在松果小说公开连载/)).toBeVisible()

  const save = await waitForSave(
    page,
    (state) =>
      state.state.careerProjects.some(
        (project) =>
          project.platformId === 'KUAIYUE' &&
          project.publication?.firstPublishedDay !== undefined &&
          project.totalChapters === 1 &&
          !project.signed,
      ),
    '等待免费连载公开',
  )

  site = await openKuaiyueSite(page)
  const catalog = site.getByTestId('kuaiyue-catalog')
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))
  await expect(catalog.getByText(title)).toBeVisible()
  await expect(catalog.getByText('未签约', { exact: false })).toHaveCount(0)

  // 引擎榜单里可能已有这条玩家条目，但站点按「已上架公开作品」过滤，不应出现在任何榜单/推荐栏目
  await expect(site.getByTestId('kuaiyue-recommend').getByText(title)).toHaveCount(0)
  await expect(site.getByTestId('kuaiyue-new-books').getByText(title)).toHaveCount(0)
  await expect(site.getByTestId('kuaiyue-reading').getByText(title)).toHaveCount(0)

  // 分类筛选：玄幻仙侠 = 玩家玄幻作品 + 本站保存为玄幻仙侠的 NPC 作品
  const xuanhuanNpcCount = expectedNpcCategoryCount(save, 'xuanhuan-xianxia')
  await site.getByTestId('kuaiyue-category').filter({ hasText: '玄幻仙侠' }).click()
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(1 + xuanhuanNpcCount)
  await expect(catalog.getByTestId('site-book-card').getByText(title)).toBeVisible()
  await page.screenshot({ path: 's3-screenshots/kuaiyue-category-desktop-1280x720.png' })

  const urbanNpcCount = expectedNpcCategoryCount(save, 'urban-life')
  await site.getByTestId('kuaiyue-category').filter({ hasText: '都市人生' }).click()
  if (urbanNpcCount === 0) {
    await expect(catalog.getByText('该分类暂无公开作品。')).toBeVisible()
    await expect(catalog.getByTestId('site-book-card')).toHaveCount(0)
  } else {
    await expect(catalog.getByTestId('site-book-card')).toHaveCount(urbanNpcCount)
  }

  await site.getByTestId('kuaiyue-category').filter({ hasText: '全部' }).click()
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))
})

test('S3-B1：NPC 作品按保存的分类进入书库，详情展示保存的简介', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page, (state) => state.state.day === 1)

  const npcBooks = save.state.platformEcosystem.npcs.filter(
    (npc) =>
      npc.platformId === 'KUAIYUE' &&
      ['ACTIVE', 'HIATUS'].includes(npc.status) &&
      npc.siteMeta !== undefined,
  )
  expect(npcBooks.length).toBeGreaterThan(0)
  const target = npcBooks[0]
  const categoryName = KUAIYUE_CATEGORY_NAMES[target.siteMeta!.categoryId]
  expect(categoryName).toBeTruthy()

  const site = await openKuaiyueSite(page)
  // 首页不再出现开发阶段说明
  await expect(site.getByText(/榜单与推荐均按站内真实数据展示/)).toHaveCount(0)

  const catalog = site.getByTestId('kuaiyue-catalog')
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(expectedPublicBooks(save))
  await expect(catalog.getByText('作者暂未填写简介。')).toHaveCount(0)

  // 分类：按作品实际保存的分类 ID 过滤
  await site.getByTestId('kuaiyue-category').filter({ hasText: categoryName }).click()
  await expect(catalog.getByTestId('site-book-card')).toHaveCount(
    expectedNpcCategoryCount(save, target.siteMeta!.categoryId),
  )
  const card = catalog.getByTestId('site-book-card').filter({ hasText: target.currentBookTitle })
  await expect(card).toBeVisible()
  await page.screenshot({ path: 's3-screenshots/kuaiyue-npc-category-desktop-1280x720.png' })

  // 详情：署名与简介来自同一本已保存的作品
  await card.getByRole('button', { name: target.currentBookTitle, exact: true }).click()
  const detail = site.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: target.currentBookTitle })).toBeVisible()
  await expect(detail.getByText(`${target.name} 著`)).toBeVisible()
  await expect(detail.getByText(target.siteMeta!.synopsis, { exact: true })).toBeVisible()
  await expect(detail.getByText('作者暂未填写简介。')).toHaveCount(0)
  await page.screenshot({ path: 's3-screenshots/kuaiyue-npc-detail-desktop-1280x720.png' })
})

test('S3-A：榜单与详情关联正确，跨站搜索与分类都不串数据', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  // 推进一天让引擎计算真实榜单
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
    await page.getByRole('button', { name: /结束今日|进入下午|进入晚上/ }).click()
  }
  const save = await waitForSave(
    page,
    (state) =>
      state.state.day >= 2 &&
      state.state.platformEcosystem.leaderboards.some(
        (board) => board.platformId === 'KUAIYUE' && board.boardType === 'READING',
      ),
    '等待松果榜单生成',
  )

  const reading = save.state.platformEcosystem.leaderboards.find(
    (board) => board.platformId === 'KUAIYUE' && board.boardType === 'READING',
  )!
  const publicNpcIds = new Set(
    save.state.platformEcosystem.npcs
      .filter((npc) => npc.platformId === 'KUAIYUE' && ['ACTIVE', 'HIATUS'].includes(npc.status))
      .map((npc) => npc.id),
  )
  const expectedTop = reading.entries
    .filter((entry) => entry.type === 'npc' && publicNpcIds.has(entry.id))
    .sort((a, b) => a.rank - b.rank)[0]
  expect(expectedTop).toBeTruthy()

  const site = await openKuaiyueSite(page)
  await page.screenshot({ path: 's3-screenshots/kuaiyue-home-day2-desktop-1280x720.png' })
  const readingSection = site.getByTestId('kuaiyue-reading')
  const rows = readingSection.getByTestId('site-rank-row')
  await expect(rows.first()).toHaveAttribute('data-rank', String(expectedTop.rank))
  await expect(rows.first()).toContainText(expectedTop.title)

  // 榜单条目点击后进入同一本作品的详情
  await rows.first().getByRole('button', { name: expectedTop.title, exact: true }).click()
  const detail = site.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: expectedTop.title })).toBeVisible()
  await expect(detail.getByText(`${expectedTop.author} 著`)).toBeVisible()
  await page.screenshot({ path: 's3-screenshots/kuaiyue-detail-desktop-1280x720.png' })
  await site.locator('header').getByRole('button', { name: '松果首页' }).click()
  await expect(site.getByTestId('kuaiyue-recommend')).toBeVisible()

  // 推荐位详情关联：取推荐榜第一条与详情标题一致
  const recommendBoard = save.state.platformEcosystem.leaderboards.find(
    (board) => board.platformId === 'KUAIYUE' && board.boardType === 'RECOMMEND',
  )
  const recommendTop = recommendBoard?.entries
    .filter((entry) => entry.type === 'npc' && publicNpcIds.has(entry.id))
    .sort((a, b) => a.rank - b.rank)[0]
  expect(recommendTop).toBeTruthy()
  const featured = site.getByTestId('kuaiyue-featured')
  await expect(featured).toContainText(recommendTop!.title)
  await featured.getByRole('button', { name: recommendTop!.title, exact: true }).click()
  await expect(
    site.getByTestId('site-work-detail').getByRole('heading', { name: recommendTop!.title }),
  ).toBeVisible()

  // 跨站隔离：书盟作品在松果站搜不到（书名池共用，取松果站不存在的书名）
  const kuaiyueTitles = save.state.platformEcosystem.npcs
    .filter((npc) => npc.platformId === 'KUAIYUE')
    .map((npc) => npc.currentBookTitle)
  const zhongdianTitle = save.state.platformEcosystem.npcs.find(
    (npc) => npc.platformId === 'ZHONGDIAN' && !kuaiyueTitles.includes(npc.currentBookTitle),
  )!.currentBookTitle
  await site.locator('header').getByRole('button', { name: '松果首页' }).click()
  await site.getByRole('searchbox', { name: '搜索书名或作者' }).fill(zhongdianTitle)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByText('未找到相关作品。')).toBeVisible()
})

test('S3-B2：松果公开未签约作品不取得广告分发资格，也不被推荐榜单收录', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (state) => state.state.day === 1)

  const title = '免费阅读的第一章'
  await createKuaiyueBook(page, title, '果壳码字人')

  // 首章：打磨 1,200 字后提交审核 → 次日公开
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.getByRole('button', { name: '进入晚上' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在松果小说公开连载/)).toBeVisible()

  const save = await waitForSave(
    page,
    (state) =>
      state.state.careerProjects.some(
        (project) =>
          project.platformId === 'KUAIYUE' &&
          project.title === title &&
          project.publication?.firstPublishedDay !== undefined,
      ),
    '等待免费连载公开',
  )
  const project = save.state.careerProjects.find(
    (candidate) => candidate.platformId === 'KUAIYUE' && candidate.title === title,
  )!
  expect(project.signed).toBe(false)
  expect(project.dayLaunched).toBeUndefined()
  // 公开但未签约：不结算广告收益
  expect(Math.round(project.stats.totalRevenue)).toBe(0)

  // 读者端：可以搜到、能进公开书库，但不进推荐与任何榜单
  let site = await openKuaiyueSite(page)
  const catalog = site.getByTestId('kuaiyue-catalog')
  await expect(catalog.getByText(title)).toBeVisible()
  await expect(site.getByTestId('kuaiyue-recommend').getByText(title)).toHaveCount(0)
  await expect(site.getByTestId('kuaiyue-new-books').getByText(title)).toHaveCount(0)
  await expect(site.getByTestId('kuaiyue-reading').getByText(title)).toHaveCount(0)

  // 作者中心：如实给出「未开启」与原因
  await site.getByRole('button', { name: '作者中心' }).click()
  const center = site.getByTestId('site-author-center')
  const commercial = center.getByTestId('author-commercial-status')
  await expect(commercial).toContainText('广告分发：未开启')
  await expect(commercial).toContainText('作品尚未签约')
  await expect(commercial).toHaveAttribute('data-eligible', 'false')

  // 写作工坊文案与之一致，完结按钮不被提前解锁
  await center.getByRole('button', { name: '进入写作工坊' }).click()
  const workshopStatus = page.getByTestId('workshop-commercial-status')
  await expect(workshopStatus).toContainText('广告分发：未开启')
  await expect(workshopStatus).toHaveAttribute('data-eligible', 'false')
  await expect(workshop(page).getByRole('button', { name: '完结本书' })).toHaveCount(0)
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  // 返回游戏后刷新，收益仍为 0（打开网站 / 刷新不重复结算）
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  const reloaded = await waitForSave(
    page,
    (state) =>
      state.state.careerProjects.some(
        (candidate) => candidate.platformId === 'KUAIYUE' && candidate.title === title,
      ),
    '刷新后仍能读到作品',
  )
  const afterReload = reloaded.state.careerProjects.find(
    (candidate) => candidate.platformId === 'KUAIYUE' && candidate.title === title,
  )!
  expect(Math.round(afterReload.stats.totalRevenue)).toBe(0)
})

test('S3-A：作者中心展示真实草稿、审核中与公开作品，读者页面没有私密信息', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const title = '我在果壳里等你'
  await createKuaiyueBook(page, title, '果壳码字人')

  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  // 审核中：作者中心如实展示审核状态与预计日期
  let site = await openKuaiyueSite(page)
  await site.getByRole('button', { name: '作者中心' }).click()
  const center = site.getByTestId('site-author-center')
  await expect(center).toBeVisible()
  await expect(center.getByTestId('author-pen-name')).toHaveText('果壳码字人')
  await expect(center.getByTestId('author-project')).toHaveCount(1)
  await expect(center.getByTestId('author-project')).toContainText('首章审核中')
  await expect(center.getByTestId('author-review')).toContainText('预计第 2 天出结果')
  await expect(center.getByTestId('author-public-words')).toContainText('已公开 0 字 · 0 章')
  await expect(center.getByTestId('author-draft-words')).toContainText('待发布草稿 0 字')
  await expect(center.getByTestId('author-sign-status')).toHaveText('未签约')
  await expect(center.getByTestId('author-revenue')).toContainText('¥0')
  // 作者中心之外（读者首页）没有作者私密信息
  await expect(site.getByTestId('kuaiyue-catalog').getByText(title)).toHaveCount(0)
  await site.getByRole('button', { name: '返回游戏' }).click()

  // 审核期继续写 2,500 字 → 次日公开
  await page.getByRole('button', { name: '进入晚上' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在松果小说公开连载/)).toBeVisible()

  site = await openKuaiyueSite(page)
  // 读者页面：只有书名、署名、状态、公开字数与章数，没有草稿 / 审核 / 收益
  const catalogText = await site.getByTestId('kuaiyue-catalog').innerText()
  expect(catalogText).toContain(title)
  expect(catalogText).not.toContain('待发布草稿')
  expect(catalogText).not.toContain('审核')
  expect(catalogText).not.toContain('收益')
  expect(catalogText).not.toContain('¥')

  await site.getByRole('button', { name: '作者中心' }).click()
  await expect(center.getByTestId('author-project')).toContainText('公开连载中 · 未签约')
  await expect(center.getByTestId('author-public-words')).toContainText('已公开 1,200 字 · 1 章')
  await expect(center.getByTestId('author-draft-words')).toContainText('待发布草稿 2,500 字')
  await expect(center.getByTestId('author-sign-status')).toHaveText('未签约')
  await expect(center.getByTestId('author-revenue')).toContainText('¥0')
  await expect(center.getByTestId('author-review')).toHaveCount(0)
  await page.screenshot({ path: 's3-screenshots/kuaiyue-author-center-desktop-1280x720.png' })

  // 作者中心只汇总本站作品，不展示其他平台
  await expect(center.getByText('书盟中文网')).toHaveCount(0)
})

test('S3-A：从作者中心开书默认选中松果，查看不消耗行动、实际动作仍按原规则', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const before = await waitForSave(page, (save) => save.state.day === 1)
  await page.waitForTimeout(300)

  const beforeRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  const site = await openKuaiyueSite(page)
  await site.getByRole('button', { name: '作者中心' }).click()
  await expect(site.getByTestId('site-author-center')).toBeVisible()
  await expect(site.getByTestId('author-pen-name')).toHaveText('尚无本站笔名')

  // 进入作者中心不消耗行动、不推进时间、不写存档
  const afterCenter = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterCenter).toBe(beforeRaw)

  // 打开写作工坊：默认平台为松果
  await site.getByRole('button', { name: '在松果小说开新书' }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByRole('button', { name: '在 松果小说 开书' })).toBeVisible()
  const afterWorkshop = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterWorkshop).toBe(beforeRaw)

  // 实际立项按原规则消耗本时段行动
  await dialog.getByPlaceholder('你的笔名').fill('果壳码字人')
  await dialog.getByPlaceholder(/输入书名/).fill('从作者中心开的新书')
  await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()
  const created = await waitForSave(
    page,
    (save) =>
      save.state.careerProjects.some(
        (project) =>
          project.platformId === 'KUAIYUE' && project.title === '从作者中心开的新书',
      ),
    '等待松果新书写入存档',
  )
  const project = created.state.careerProjects.find(
    (candidate) => candidate.title === '从作者中心开的新书',
  )!
  expect(project.platformId).toBe('KUAIYUE')
  expect(project.penName).toBe('果壳码字人')
  expect(created.state.actedThisSlot).toBe(true)
  expect(created.state.day).toBe(before.state.day)

  // 本时段已行动：写作动作仍被原规则拦住（先返回游戏再打开工坊）
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await expect(workshop(page).getByText(/本时段已行动/)).toBeVisible()
  await expect(workshop(page).getByRole('button', { name: /照常写/ })).toBeDisabled()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  // 下一时段照常写 2,500 字（原有成本与保存规则）
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await waitForSave(
    page,
    (save) =>
      save.state.careerProjects.some(
        (candidate) =>
          candidate.id === project.id && (candidate.publication?.draftWords ?? 0) === 2_500,
      ),
    '等待草稿累积 2,500 字',
  )
})

test('S3-A：v3 世界的松果站、跨日与刷新后状态一致', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.goto('/')
  await page.getByPlaceholder('例如：第一世界').fill('松果访问一致性')
  await page.getByRole('button', { name: '创建 v3 世界', exact: true }).click()
  await page.getByRole('button', { name: '选择此路线' }).click()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /松果小说/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill('云上果壳')
  await dialog.getByPlaceholder(/输入书名/).fill('云端的果壳镇')
  await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()

  // 尚未公开：读者页面如实为空，作者中心能看到自己的草稿
  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  await page.getByRole('button', { name: '进入松果小说', exact: true }).click()
  let site = page.getByTestId('novel-site')
  await expect(site.getByRole('heading', { name: '全部公开作品' })).toBeVisible()
  await expect(site.getByTestId('kuaiyue-catalog').getByText('本站暂未公开作品。')).toBeVisible()
  await site.getByRole('button', { name: '作者中心' }).click()
  await expect(site.getByTestId('site-author-center').getByTestId('author-project')).toContainText(
    '未公开草稿',
  )

  // 返回游戏：站点卸载，游戏仍在原时段
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
  await expect(page.getByText('今日行动')).toBeVisible()

  // 首章公开流程（v3 世界）：进入下午写作 → 提交审核 → 次日公开
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()
  await page.getByRole('button', { name: '进入晚上' }).click()
  // 晚上这个时段也要先行动，才能结束今日
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在松果小说公开连载/)).toBeVisible()

  // 跨日后公开书库出现这本免费连载，作者中心同步更新
  await page.getByRole('button', { name: '进入松果小说', exact: true }).click()
  site = page.getByTestId('novel-site')
  await expect(
    site.getByTestId('kuaiyue-catalog').getByTestId('site-book-card').filter({ hasText: '云端的果壳镇' }),
  ).toBeVisible()
  await site.getByRole('button', { name: '作者中心' }).click()
  await expect(site.getByTestId('author-public-words')).toContainText('已公开 2,500 字 · 1 章')

  // 刷新后站点关闭，游戏恢复
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  await expect(page.getByTestId('novel-site')).toHaveCount(0)
})

test('S3-A：松果首页在四种视口下无横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)
  const site = await openKuaiyueSite(page)

  const viewports = [
    { name: 'desktop-1280x720', width: 1280, height: 720 },
    { name: 'landscape-844x390', width: 844, height: 390 },
    { name: 'landscape-667x375', width: 667, height: 375 },
    { name: 'portrait-390x844', width: 390, height: 844 },
  ]

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })
    await page.waitForTimeout(200)
    const overflow = await site.evaluate((el) => ({
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)

    const back = site.getByRole('button', { name: '返回游戏' })
    await expect(back).toBeVisible()
    const box = await back.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
    await expect(site.getByRole('button', { name: '作者中心' })).toBeVisible()
  }
})