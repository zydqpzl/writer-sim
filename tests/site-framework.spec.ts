import { expect, test } from '@playwright/test'
import type { Page, TestInfo } from '@playwright/test'

// ============================================================================
// S2-B：公共网站框架
// 覆盖站点注册表入口、松果最小验证页、跨站隔离、搜索/详情、返回与刷新。
// ============================================================================

const WORLD_ID = 'world-e2e-site-framework'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface FrameworkSave {
  state: {
    day: number
    careerProjects: Array<{
      id: string
      title: string
      platformId?: string
      professionType?: string
      stage: string
      dayLaunched?: number
    }>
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
    }
  }
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S2 网站框架测试世界',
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

async function readSave(page: Page): Promise<FrameworkSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as FrameworkSave
  } catch {
    return null
  }
}

async function waitForSave(page: Page): Promise<FrameworkSave> {
  await expect
    .poll(async () => (await readSave(page))?.state.platformEcosystem.npcs.length ?? 0, {
      timeout: 15000,
      message: '等待初始生态写入存档',
    })
    .toBeGreaterThan(0)
  const save = await readSave(page)
  if (!save) throw new Error('存档读取失败')
  return save
}

/** 松果公开作品数：NPC 连载/停更（玩家尚未开书） */
function expectedKuaiyueBooks(save: FrameworkSave): number {
  return save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'KUAIYUE' && (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  ).length
}

async function openKuaiyueSite(page: Page) {
  await page.getByRole('button', { name: '进入松果小说', exact: true }).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()
  return site
}

test('S2-B：只有已登记站点提供入口，未登记平台没有空壳入口', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  const zhongdianEntry = page.getByRole('button', { name: '进入书盟中文网', exact: true })
  const kuaiyueEntry = page.getByRole('button', { name: '进入松果小说', exact: true })

  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await expect(zhongdianEntry).toBeVisible()
  await expect(kuaiyueEntry).toHaveCount(0)

  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  await expect(kuaiyueEntry).toBeVisible()
  await expect(zhongdianEntry).toHaveCount(0)

  await panel.getByRole('button', { name: '南窗文学城', exact: true }).click()
  await expect(kuaiyueEntry).toHaveCount(0)
  await expect(zhongdianEntry).toHaveCount(0)

  await panel.getByRole('button', { name: '黑猫文库', exact: true }).click()
  await expect(kuaiyueEntry).toHaveCount(0)
  await expect(zhongdianEntry).toHaveCount(0)
})

test('S2-B：松果站展示真实公开书目，不与书盟串数据', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page)

  await page.locator('.card').filter({ hasText: '网文江湖' }).first()
    .getByRole('button', { name: '松果小说', exact: true }).click()
  const site = await openKuaiyueSite(page)

  await expect(site.getByTestId('site-title')).toHaveText('松果小说')
  // S3-A：松果首页升级为正式推荐流，「全部作品」栏目改名为「全部公开作品」
  await expect(site.getByRole('heading', { name: '全部公开作品' })).toBeVisible()
  await expect(
    site.getByTestId('kuaiyue-catalog').getByTestId('site-book-card'),
  ).toHaveCount(expectedKuaiyueBooks(save))
  expect(expectedKuaiyueBooks(save)).toBeGreaterThan(0)

  // S3-A：松果有自己的真实栏目，但不复用书盟的「编辑推荐 / 排行榜」命名
  await expect(site.getByTestId('kuaiyue-recommend')).toBeVisible()
  await expect(site.getByTestId('kuaiyue-new-books')).toBeVisible()
  await expect(site.getByTestId('kuaiyue-reading')).toBeVisible()
  await expect(site.getByText('编辑推荐', { exact: true })).toHaveCount(0)
  await expect(site.getByText('排行榜', { exact: true })).toHaveCount(0)
  await expect(site.getByText('书盟中文网')).toHaveCount(0)
  await expect(site.getByText('南窗文学城')).toHaveCount(0)
  await expect(site.getByText('黑猫文库')).toHaveCount(0)
  await expect(site.getByText('风行中文网')).toHaveCount(0)

  // 覆盖层仍低于游戏内必须优先处理的弹窗
  expect(await site.evaluate((el) => getComputedStyle(el).zIndex)).toBe('40')

  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)
  await expect(page.getByText('今日行动')).toBeVisible()
})

test('S2-B：松果站支持按书名与作者搜索，并展示可信详情字段', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page)

  const kuaiyueBooks = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'KUAIYUE' && (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  )
  // 作者与书名池五平台共用，选取全库唯一书名，避免同名作品干扰断言
  const allTitles = save.state.platformEcosystem.npcs.map((npc) => npc.currentBookTitle)
  const book = kuaiyueBooks.find(
    (npc) => allTitles.filter((title) => title === npc.currentBookTitle).length === 1,
  ) ?? kuaiyueBooks[0]
  const kuaiyueTitles = kuaiyueBooks.map((npc) => npc.currentBookTitle)
  const zhongdianTitle = save.state.platformEcosystem.npcs.find(
    (npc) =>
      npc.platformId === 'ZHONGDIAN' &&
      !kuaiyueTitles.includes(npc.currentBookTitle),
  )?.currentBookTitle
  expect(zhongdianTitle).toBeTruthy()

  await page.locator('.card').filter({ hasText: '网文江湖' }).first()
    .getByRole('button', { name: '松果小说', exact: true }).click()
  const site = await openKuaiyueSite(page)
  const searchBox = site.getByRole('searchbox', { name: '搜索书名或作者' })

  // 按书名搜索
  await searchBox.fill(book.currentBookTitle)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await site.getByRole('button', { name: book.currentBookTitle, exact: true }).first().click()
  const detail = site.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: book.currentBookTitle })).toBeVisible()
  await expect(detail.getByText(`${book.name} 著`)).toBeVisible()
  await expect(detail.getByText(/连载中|已停更|已完结/)).toBeVisible()
  // 字数只出现在状态行：锚定行首，避免与真实简介里出现的「字」字冲突
  await expect(detail.getByText(/^(连载中|已停更|已完结) · [\d.,]+ 万?字/)).toBeVisible()
  // S3-B1：松果 NPC 作品带保存的简介；没有可靠简介的旧作品仍给占位，不伪造内容
  const synopsis = book.siteMeta?.synopsis
  if (synopsis) {
    await expect(detail.getByText(synopsis, { exact: true })).toBeVisible()
  } else {
    await expect(detail.getByText('作者暂未填写简介。')).toBeVisible()
  }
  await detail.getByRole('button', { name: '返回搜索结果' }).click()

  // 按作者署名搜索
  await searchBox.fill(book.name)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByRole('button', { name: book.currentBookTitle, exact: true }).first()).toBeVisible()

  // 跨站隔离：书盟作品不会出现在松果站
  await searchBox.fill(zhongdianTitle!)
  await site.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(site.getByText('未找到相关作品。')).toBeVisible()
})

test('S2-B：切站、返回游戏与刷新后状态一致', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page)

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()

  // 松果 -> 返回 -> 书盟站仍按自己的品牌与首页渲染
  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  let site = await openKuaiyueSite(page)
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)

  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
  site = page.getByTestId('novel-site')
  await expect(site.getByTestId('site-title')).toHaveText('书盟中文网')
  await expect(site.getByRole('heading', { name: '编辑推荐' })).toBeVisible()
  await expect(site.getByRole('heading', { name: '全部作品' })).toHaveCount(0)
  await site.getByRole('button', { name: '返回游戏' }).click()
  await expect(site).toHaveCount(0)

  // 刷新后站点关闭，游戏恢复且不残留站内状态
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  await expect(page.getByTestId('novel-site')).toHaveCount(0)
})

test('S2-B：书盟与松果在四种视口下无横向溢出', async ({ page }, testInfo: TestInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page)
  await page.waitForTimeout(300)

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  let site = await openKuaiyueSite(page)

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

    await expect(site.getByTestId('site-title')).toBeVisible()
    const back = site.getByRole('button', { name: '返回游戏' })
    await expect(back).toBeVisible()
    const box = await back.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)

    await page.screenshot({
      // S3-A：松果首页已升级为正式推荐流，截图另存到 s3-screenshots，
      // 保留 S2 提交里的历史截图不被覆盖
      path: `s3-screenshots/kuaiyue-home-${viewport.name}.png`,
      fullPage: false,
    })
  }

  // 书盟首页保持原有布局（供报告对照）
  await page.setViewportSize({ width: 1280, height: 720 })
  await site.getByRole('button', { name: '返回游戏' }).click()
  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
  site = page.getByTestId('novel-site')
  await expect(site.getByRole('heading', { name: '编辑推荐' })).toBeVisible()
  // S3-A：本轮截图统一写到 s3-screenshots，committed 的 S2 历史截图保持原样
  await page.screenshot({ path: 's3-screenshots/zhongdian-home-reference-1280x720.png' })

  // 保留 Playwright 自身的产物路径，便于失败复盘
  expect(testInfo.outputPath('s2-framework.png')).toContain('s2-framework.png')
})