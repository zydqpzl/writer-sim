import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S6-C：实机试玩与专项收口
//
// ⚠ 明确标注：本文件是「自动化 UI 试玩」，由 Playwright 驱动真实游戏 UI 完成，
//   遵守每日行动次数、精力与压力限制、真实存档与跨日流程；
//   它不是真人主观试玩，也不使用任何隐藏调试命令跳过玩法限制。
//
// 覆盖：
//   1. 10 个游戏日的代表性写作人生（开书 → 草稿 → 审核 → 公开 → 逐日更新 →
//      四站浏览 → 真实收益），逐日记录可见状态；
//   2. 四种视口下的站点、作者中心、写作工坊可用性与长列表滚动。
// ============================================================================

const WORLD_ID = 'world-e2e-s6c-play'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface PlaySave {
  state: {
    day: number
    stats: {
      energy: number
      stress: number
      savings: number
    }
    careerProjects: Array<{
      id: string
      title: string
      penName: string
      platformId?: string
      stage: string
      signed: boolean
      wordCount: number
      totalChapters: number
      dayLaunched?: number
      publication?: {
        firstPublishedDay?: number
        draftWords: number
        review?: { dueDay: number }
      }
      stats: { totalRevenue: number }
      metrics: { viewsOrReaders: number }
    }>
    platformEcosystem: {
      npcs: Array<{ platformId: string; status: string }>
    }
  }
  logs: Array<{ text: string }>
}

const SITE_NAMES = ['书盟中文网', '松果小说', '南窗文学城', '黑猫文库'] as const

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S6-C 实机试玩世界',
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

async function readSave(page: Page): Promise<PlaySave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as PlaySave
  } catch {
    return null
  }
}

const workshop = (page: Page) => page.getByRole('dialog').filter({ hasText: '写作工坊' })

/**
 * 自然试玩中会随机触发网文圈事件链 / 即时事件：像玩家一样做出选择并关闭。
 * 这里不跳过、不改数值，只处理弹窗本身，事件带来的后果真实生效。
 */
async function settleModals(page: Page): Promise<void> {
  for (let round = 0; round < 4; round++) {
    const modal = page.locator('[role="dialog"][aria-modal="true"]').last()
    if ((await page.locator('[role="dialog"][aria-modal="true"]').count()) === 0) return
    const text = await modal.innerText()
    // 不处理写作工坊 / 新书立项这类由本用例自己打开的弹窗
    if (text.includes('写作工坊') || text.includes('新书立项')) return

    const buttons = modal.getByRole('button')
    const total = await buttons.count()
    let acted = false
    for (let index = 0; index < total; index++) {
      const button = buttons.nth(index)
      const label = (await button.innerText()).trim()
      // 选项按钮文案较长；关闭按钮只有 ✕
      if (label.length < 4 || label === '✕') continue
      console.log(`事件弹窗：选择「${label.split('\n')[0]}」`)
      await button.click()
      acted = true
      break
    }
    if (!acted) {
      const close = modal.getByRole('button', { name: /知道了|咬牙再撑撑|继续/ })
      if ((await close.count()) === 0) return
      await close.first().click()
    }
    await page.waitForTimeout(200)
  }
}

/** 等待存档真正落到指定天数（自动保存是异步的，不能读完立刻断言） */
async function waitForDay(page: Page, day: number): Promise<PlaySave> {
  await expect
    .poll(async () => (await readSave(page))?.state.day, { timeout: 15000 })
    .toBe(day)
  const save = await readSave(page)
  if (!save) throw new Error(`第 ${day} 天存档读取失败`)
  return save
}

/**
 * 在当前时段执行一次真实行动：
 * 写作按钮可用就写作（会消耗本时段行动），否则按正常玩法「摆烂 / 休息」。
 * 若本时段已被奇遇事件消耗，则不再重复行动——事件也占一个行动槽。
 */
async function fillSlot(page: Page, day: number, slot: string): Promise<'write' | 'rest' | 'event'> {
  await settleModals(page)
  if ((await page.getByText('已完成本时段').count()) > 0) {
    console.log(`D${day} ${slot}：奇遇事件已消耗本时段行动`)
    return 'event'
  }
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  const dialog = workshop(page)
  const writeButton = dialog.getByRole('button', { name: /照常写/ })
  if (await writeButton.isEnabled()) {
    await writeButton.click()
    // 写作完成后工坊自动关闭，本时段行动已消耗
    await expect(dialog).toHaveCount(0)
    console.log(`D${day} ${slot}：照常写一章（消耗本时段行动）`)
    return 'write'
  }
  await dialog.getByRole('button', { name: '✕' }).click()
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  console.log(`D${day} ${slot}：精力不足，摆烂 / 休息`)
  return 'rest'
}

/** 草稿够一章就手动发布；发布不消耗行动，与写作可以同一天完成 */
async function publishIfReady(page: Page, day: number): Promise<void> {
  await settleModals(page)
  const save = await readSave(page)
  const project = save?.state.careerProjects.find((item) => item.platformId === 'KUAIYUE')
  if (!project?.publication || project.publication.firstPublishedDay === undefined) return
  const draft = project.publication.draftWords
  if (draft < 1_000) return

  await page.getByRole('button', { name: '打开写作工坊' }).click()
  const dialog = workshop(page)
  const publish = dialog.getByRole('button', { name: '发布这一章' })
  await expect(publish).toBeVisible()
  await publish.click()
  await expect(dialog.getByText(/待发布草稿 0 字/)).toBeVisible()
  console.log(`D${day} 上午：手动发布草稿 ${draft} 字`)
  await dialog.getByRole('button', { name: '关闭', exact: true }).last().click()
}

async function advanceSlot(page: Page, slot: '下午' | '晚上'): Promise<void> {
  await settleModals(page)
  await page.getByRole('button', { name: `进入${slot}` }).click()
}

async function endDay(page: Page): Promise<void> {
  await settleModals(page)
  await page.getByRole('button', { name: '结束今日' }).click()
}

test('S6-C 自动化 UI 试玩：10 个游戏日的写作人生，逐日记录公开进度与真实收益', async ({ page }) => {
  test.setTimeout(480_000)
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)

  // D1 上午：开书（松果免费广告，自然收益路径）。开书本身消耗本时段行动。
  const title = '四座城与一台打字机'
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /松果小说/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill('试玩记录员')
  await dialog.getByPlaceholder(/输入书名/).fill(title)
  await dialog.getByLabel('作品简介（选填）').fill('一个人写书，四家网站看着他把字敲完。')
  await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()
  await expect(page.getByText(new RegExp(`新书立项：${title}（松果小说）`))).toBeVisible()
  console.log('D1 上午：开书《' + title + '》（松果小说，免费广告模式）')
  await page.screenshot({ path: 's6-screenshots/s6-playthrough-d1-new-book.png' })

  // D1 下午 / 晚上：两个时段各写一次，攒够首章草稿
  await advanceSlot(page, '下午')
  await fillSlot(page, 1, '下午')
  await advanceSlot(page, '晚上')
  await fillSlot(page, 1, '晚上')

  // 提交首章审核：不消耗行动，可与写作同日完成
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()
  console.log('D1 结束：首章已提交审核')
  await endDay(page)

  // D2–D10：每天先按草稿手动发布（发布不消耗行动），再在上午 / 下午 / 晚上各做一次真实行动
  for (let day = 2; day <= 10; day++) {
    await waitForDay(page, day)
    await publishIfReady(page, day)

    await fillSlot(page, day, '上午')
    await advanceSlot(page, '下午')
    await fillSlot(page, day, '下午')
    await advanceSlot(page, '晚上')
    await fillSlot(page, day, '晚上')
    await endDay(page)

    const save = await waitForDay(page, day + 1)
    const current = save.state.careerProjects.find((item) => item.platformId === 'KUAIYUE')
    if (current) {
      console.log(
        `D${day} 结算→D${save.state.day}｜阶段 ${current.stage}${current.signed ? '/已签约' : '/未签约'}｜公开 ${current.wordCount} 字/${current.totalChapters} 章｜草稿 ${current.publication?.draftWords ?? 0} 字｜读者 ${Math.round(current.metrics.viewsOrReaders)}｜收益 ¥${current.stats.totalRevenue.toFixed(2)}｜精力 ${Math.round(save.state.stats.energy)}｜压力 ${Math.round(save.state.stats.stress)}｜存款 ${Math.round(save.state.stats.savings)}`,
      )
    }
  }

  await settleModals(page)
  await page.screenshot({ path: 's6-screenshots/s6-playthrough-final-day.png' })

  const final = await readSave(page)
  expect(final).not.toBeNull()
  expect(final!.state.day).toBeGreaterThanOrEqual(10)
  const project = final!.state.careerProjects.find((item) => item.platformId === 'KUAIYUE')!
  console.log(
    `D${final!.state.day} 末态：《${project.title}》${project.stage}｜签约 ${project.signed ? '是' : '否'}｜上架 ${project.dayLaunched === undefined ? '未上架' : `第 ${project.dayLaunched} 天`}｜公开 ${project.wordCount} 字/${project.totalChapters} 章｜累计收益 ¥${project.stats.totalRevenue.toFixed(2)}`,
  )

  // 首章必须在试玩中真实公开：日志与存档一致
  await expect
    .poll(() => final!.logs.some((log) => /首章审核通过，已在松果小说公开连载/.test(log.text)), {
      timeout: 5000,
    })
    .toBe(true)
  expect(project.publication?.firstPublishedDay).toBeDefined()
  expect(project.wordCount).toBeGreaterThan(0)
  expect(project.stats.totalRevenue).toBeGreaterThanOrEqual(0)

  // 四站浏览：真实 UI 操作，浏览后行动与资源不变
  const slotBefore = await page.getByText(/🌤️|☀️|🌙/).first().innerText()
  const moneyBefore = final!.state.stats.savings
  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  for (const name of SITE_NAMES) {
    await panel.getByRole('button', { name, exact: true }).click()
    await page.getByRole('button', { name: `进入${name}`, exact: true }).click()
    const site = page.getByTestId('novel-site')
    await expect(site).toBeVisible()
    await site.getByRole('button', { name: '作者中心' }).click()
    await expect(site.getByTestId('site-author-center')).toBeVisible()
    await site.getByRole('button', { name: '返回游戏' }).click()
    await expect(site).toHaveCount(0)
  }
  const afterBrowse = await readSave(page)
  expect(afterBrowse!.state.stats.savings).toBe(moneyBefore)
  expect(await page.getByText(/🌤️|☀️|🌙/).first().innerText()).toBe(slotBefore)
  console.log('D' + afterBrowse!.state.day + ' 四站依次浏览完成，行动与资源未变化')

  // 作者中心展示的是同一条真实数据
  await panel.getByRole('button', { name: '松果小说', exact: true }).click()
  await page.getByRole('button', { name: '进入松果小说', exact: true }).click()
  const site = page.getByTestId('novel-site')
  await site.getByRole('button', { name: '作者中心' }).click()
  const center = site.getByTestId('site-author-center')
  await expect(center.getByTestId('author-pen-name')).toHaveText('试玩记录员')
  await expect(center.getByTestId('author-revenue')).toContainText(
    `¥${Math.round(project.stats.totalRevenue).toLocaleString('zh-CN')}`,
  )
  await page.screenshot({ path: 's6-screenshots/s6-author-center-after-play.png' })
  await site.getByRole('button', { name: '返回游戏' }).click()
})

test('S6-C 四视口体验：站点、作者中心、写作工坊与长列表在各分辨率下可操作', async ({ page }) => {
  test.setTimeout(480_000)
  await seedWorld(page)
  await startWriterRun(page)

  const viewports = [
    { width: 1280, height: 720, name: '1280x720' },
    { width: 844, height: 390, name: '844x390' },
    { width: 667, height: 375, name: '667x375' },
    { width: 390, height: 844, name: '390x844' },
  ]

  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()

  for (const viewport of viewports) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height })

    // 写作工坊：面板可用空间足够，关键操作按钮在视口内
    await page.getByRole('button', { name: /开启全新商业连载/ }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
    await expect(dialog).toBeVisible()
    const box = await dialog.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1)
    expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1)
    const startButton = dialog.getByRole('button', { name: /在 松果小说 开书/ })
    await dialog.getByRole('button', { name: /松果小说/ }).first().click()
    // 面板内部滚动后关键按钮可点（小屏下需要滚动，属于正常可用范围）
    await startButton.scrollIntoViewIfNeeded()
    await expect(startButton).toBeInViewport()
    await page.screenshot({ path: `s6-screenshots/s6-workshop-${viewport.name}.png` })
    await dialog.getByRole('button', { name: '✕' }).click()

    // 四站：首页、作者中心、返回按钮均可用，且无横向溢出
    for (const name of SITE_NAMES) {
      await panel.getByRole('button', { name, exact: true }).click()
      const entry = page.getByRole('button', { name: `进入${name}`, exact: true })
      await entry.scrollIntoViewIfNeeded()
      await expect(entry).toBeInViewport()
      await entry.click()
      const site = page.getByTestId('novel-site')
      await expect(site).toBeVisible()
      const overflow = await site.evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }))
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth)
      await expect(site.getByRole('searchbox', { name: '搜索书名或作者' })).toBeInViewport()
      await site.getByRole('button', { name: '作者中心' }).click()
      await expect(site.getByTestId('site-author-center')).toBeVisible()
      await expect(site.getByRole('button', { name: '返回游戏' })).toBeInViewport()
      // 仅对两个极限视口留存作者中心截图，避免重复占位
      if (viewport.name === '844x390' || viewport.name === '390x844') {
        await page.screenshot({
          path: `s6-screenshots/s6-author-center-${name}-${viewport.name}.png`,
        })
      }
      await site.getByRole('button', { name: '返回游戏' }).click()
      await expect(site).toHaveCount(0)
    }

    // 长列表可滚动：书盟全部公开作品在横屏下可滚动到末尾
    await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
    await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
    const zhongdian = page.getByTestId('novel-site')
    const catalog = zhongdian.getByTestId('zhongdian-catalog')
    await catalog.scrollIntoViewIfNeeded()
    const rows = catalog.getByTestId('zhongdian-catalog-row')
    const rowCount = await rows.count()
    expect(rowCount).toBeGreaterThan(0)
    await rows.last().scrollIntoViewIfNeeded()
    await expect(rows.last()).toBeInViewport()
    await zhongdian.getByRole('button', { name: '返回游戏' }).click()
  }

  // 初始空态不遮挡真实作品：新世界里书盟书库至少展示初始 NPC 作品
  await page.setViewportSize({ width: 1280, height: 720 })
  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
  const site = page.getByTestId('novel-site')
  await expect(site.getByText('本站暂未公开作品。')).toHaveCount(0)
  await expect(site.getByTestId('zhongdian-catalog-row').first()).toBeVisible()
  await page.screenshot({ path: 's6-screenshots/s6-zhongdian-catalog-1280x720.png' })
})