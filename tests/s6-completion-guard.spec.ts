import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S6 验收证据补正：书盟 / 南窗 / 黑猫的完结结算与「重复完结」保护
//
// 目的：S6-B 的 B5 只断言「完结作品单次日结收益 >= 0」，无法排除重复发放；
//       本用例在真实 UI 上验证：
//       ① 完结动作本身不发一次性奖金，只把作品置为 COMPLETED；
//       ② 完结后不能再点第二次（工坊里没有完结入口，完本数只 +1）；
//       ③ 完结后每日只按既有「长尾余热」口径结算（totalRevenue × 5% ÷ 30），
//          连续两日结算的增量严格等于该公式，没有额外一次性奖励。
//
// 验证边界（不覆盖）：
//       - 自然玩法从 0 字开书一路写到完结（周期数十天，本轮不强制自然试玩产生该结果）；
//       - 签约/上架判定本身（由 fourSiteMatrixSelfTest 与既有站点用例覆盖）；
//       - 完结后 30 天以上的余热曲线（既有公式恒定，非衰减，本用例取 2 天样本）。
// ============================================================================

const WORLD_ID = 'world-e2e-completion-guard'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

/** 完结余热口径：WRITER_COMPLETED_PASSIVE_RATIO / 30 */
const PASSIVE_DAILY_RATIO = 0.05 / 30

interface CompletionSave {
  state: {
    day: number
    stats: { savings: number; energy: number; stress: number }
    careerProjects: Array<{
      id: string
      title: string
      platformId?: string
      professionType?: string
      stage: string
      dayLaunched?: number
      signed?: boolean
      wordCount: number
      totalChapters: number
      stats: { totalRevenue: number }
      publication?: { draftWords: number; firstPublishedDay?: number }
    }>
    writerCareerProfile: { totalCompletedBooks: number }
  }
}

const PLATFORMS = [
  { name: '书盟中文网', platformId: 'ZHONGDIAN' },
  { name: '南窗文学城', platformId: 'LVJIANG' },
  { name: '黑猫文库', platformId: 'HEIMAO' },
] as const

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S6 完结结算补正世界',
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

async function readSave(page: Page): Promise<CompletionSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as CompletionSave
  } catch {
    return null
  }
}

async function waitForSave(
  page: Page,
  predicate: (save: CompletionSave) => boolean,
): Promise<CompletionSave> {
  await expect
    .poll(async () => {
      const save = await readSave(page)
      return save ? predicate(save) : false
    }, { timeout: 15000 })
    .toBe(true)
  const save = await readSave(page)
  if (!save) throw new Error('存档读取失败')
  return save
}

async function readProject(page: Page, id: string) {
  const save = await readSave(page)
  const project = save?.state.careerProjects.find((item) => item.id === id)
  if (!project) throw new Error('未找到作品')
  return { project, save: save! }
}

/** 随机事件弹窗：像玩家一样选一个选项推进，不跳过、不改数值 */
async function settleModals(page: Page): Promise<void> {
  for (let round = 0; round < 4; round++) {
    const dialogs = page.locator('[role="dialog"][aria-modal="true"]')
    if ((await dialogs.count()) === 0) return
    const modal = dialogs.last()
    const text = await modal.innerText()
    if (text.includes('写作工坊') || text.includes('新书立项')) return
    const buttons = modal.getByRole('button')
    const total = await buttons.count()
    let acted = false
    for (let index = 0; index < total; index++) {
      const button = buttons.nth(index)
      const label = (await button.innerText()).trim()
      if (label.length < 4 || label === '✕') continue
      await button.click()
      acted = true
      break
    }
    if (!acted) return
    await page.waitForTimeout(200)
  }
}

/**
 * 用一个「全休息」的完整日推进时间：上午若已被占用（例如开书）就直接进入下一时段。
 * 完结后没有在更作品，只能休息，这也符合真实玩法。
 */
async function passDay(page: Page): Promise<void> {
  if ((await page.getByText('已完成本时段').count()) === 0) {
    await settleModals(page)
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  }
  await page.getByRole('button', { name: '进入下午' }).click()
  await settleModals(page)
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  await page.getByRole('button', { name: '进入晚上' }).click()
  await settleModals(page)
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
}

for (const platform of PLATFORMS) {
  test(`S6 补正：${platform.name}完结只结算一次，完结后仅按既有余热口径日结`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 })
    await seedWorld(page)
    await startWriterRun(page)

    // 1. 正常开书，取得真实作品实体
    await page.getByRole('button', { name: /开启全新商业连载/ }).click()
    const newBookDialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
    await newBookDialog.getByRole('button', { name: new RegExp(platform.name) }).first().click()
    await newBookDialog.getByRole('button', { name: `在 ${platform.name} 开书` }).click()
    const save = await waitForSave(page, (state) =>
      state.state.careerProjects.some(
        (project) =>
          project.professionType === 'WRITER' && project.platformId === platform.platformId,
      ),
    )
    const target = save.state.careerProjects.find(
      (project) =>
        project.professionType === 'WRITER' && project.platformId === platform.platformId,
    )!

    // 2. 确定性边界夹具：把作品推到「已签约已上架、无待发布草稿」的完结就绪态。
    //    只改存档字段，不调用任何结算；自然玩法走到这里需要数十天。
    await page.evaluate(
      ({ key, id }) => {
        const store = JSON.parse(localStorage.getItem(key)!) as CompletionSave
        const book = store.state.careerProjects.find((entry) => entry.id === id)!
        book.stage = 'LAUNCHED'
        book.dayLaunched = 1
        book.signed = true
        book.wordCount = 300_000
        book.totalChapters = 60
        book.stats.totalRevenue = 50_000
        if (book.publication) {
          book.publication.firstPublishedDay = 1
          book.publication.draftWords = 0
        }
        localStorage.setItem(key, JSON.stringify(store))
      },
      { key: SAVE_KEY, id: target.id },
    )
    await page.reload()
    await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

    const before = await readProject(page, target.id)
    expect(before.project.stage).toBe('LAUNCHED')
    expect(before.save.state.writerCareerProfile.totalCompletedBooks).toBe(0)

    // 3. 完结一次
    const workshop = page.getByRole('dialog').filter({ hasText: '写作工坊' })
    await page.getByRole('button', { name: '打开写作工坊' }).click()
    const complete = workshop.getByRole('button', { name: '完结本书' })
    await expect(complete).toBeEnabled()
    await complete.click()

    // 完结后工坊自动关闭，完结入口随之消失（没有二次点击的入口）
    await expect(page.getByRole('dialog').filter({ hasText: '写作工坊' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: '完结本书' })).toHaveCount(0)

    // 4. 完结动作本身不发钱：收益、完本数、日志都只变一次
    const completed = await readProject(page, target.id)
    expect(completed.project.stage).toBe('COMPLETED')
    expect(completed.project.stats.totalRevenue).toBe(50_000)
    expect(completed.save.state.writerCareerProfile.totalCompletedBooks).toBe(1)
    await expect(page.getByText(new RegExp(`《${target.title}》正式完结`))).toHaveCount(1)

    // 5. 连续两天日结：只按长尾余热结算，完本数与完结日志不再变化
    let previousRevenue = 50_000
    for (let offset = 0; offset < 2; offset++) {
      await passDay(page)

      const expectedRevenue = previousRevenue * (1 + PASSIVE_DAILY_RATIO)
      const next = await waitForSave(
        page,
        (state) =>
          state.state.day === 2 + offset &&
          (state.state.careerProjects.find((item) => item.id === target.id)?.stats.totalRevenue ??
            0) > previousRevenue,
      )
      const book = next.state.careerProjects.find((item) => item.id === target.id)!
      // 余热按既有公式逐日结算，没有「完结奖励」这类一次性增量
      expect(Math.abs(book.stats.totalRevenue - expectedRevenue)).toBeLessThan(0.05)
      expect(next.state.writerCareerProfile.totalCompletedBooks).toBe(1)
      await expect(page.getByText(new RegExp(`《${target.title}》正式完结`))).toHaveCount(1)
      previousRevenue = book.stats.totalRevenue
    }

    // 6. 完结后仍不能二次完结：工坊入口不再出现，完本数保持 1
    await expect(page.getByRole('button', { name: '完结本书' })).toHaveCount(0)
    const final = await readProject(page, target.id)
    expect(final.project.stage).toBe('COMPLETED')
    expect(final.save.state.writerCareerProfile.totalCompletedBooks).toBe(1)
  })
}