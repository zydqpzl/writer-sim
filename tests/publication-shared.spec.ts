import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S2-A：公共发表机制
// 覆盖书盟之外的第二个启用平台（松果）以及旧式作品兼容、完结保护。
// ============================================================================

const WORLD_ID = 'world-e2e-publication'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface PublicationSave {
  state: {
    day: number
    careerProjects: Array<{
      id: string
      title: string
      platformId?: string
      professionType?: string
      stage: string
      dayLaunched?: number
      wordCount: number
      publication?: { draftWords: number; draftQuality: number; firstPublishedDay?: number }
    }>
  }
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S2 发表测试世界',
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

async function readSave(page: Page): Promise<PublicationSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as PublicationSave
  } catch {
    return null
  }
}

async function waitForProject(page: Page, platformId: string): Promise<{ id: string; title: string }> {
  await expect
    .poll(async () => {
      const save = await readSave(page)
      return save?.state.careerProjects.some(
        (project) => project.professionType === 'WRITER' && project.platformId === platformId,
      ) ?? false
    }, { timeout: 15000, message: '等待新书写入存档' })
    .toBe(true)
  const save = await readSave(page)
  const project = save?.state.careerProjects.find(
    (candidate) => candidate.professionType === 'WRITER' && candidate.platformId === platformId,
  )
  if (!project) throw new Error('新书未写入存档')
  return { id: project.id, title: project.title }
}

// ---------------------------------------------------------------------------
// 松果：公共发表流程（普通世界 + v3 世界）
// ---------------------------------------------------------------------------

for (const world of ['普通世界', 'v3 世界']) {
  test(`${world}的松果新书按公共发表配置完成草稿、审核与公开`, async ({ page }) => {
    await page.goto('/')
    await page.getByPlaceholder('例如：第一世界').fill(world)
    await page.getByRole('button', {
      name: world === '普通世界' ? '创建世界' : '创建 v3 世界',
      exact: true,
    }).click()
    if (world === 'v3 世界') await page.getByRole('button', { name: '选择此路线' }).click()

    await page.getByRole('button', { name: /开启全新商业连载/ }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
    const synopsis = '免费站的第一本书，先试水再谈签约。'
    await dialog.getByPlaceholder('你的笔名').fill('松风夜话')
    await dialog.getByPlaceholder(/输入书名/).fill('免费阅读实验')
    // 切到松果（默认平台为列表首项）
    await dialog.getByRole('button', { name: /松果小说/ }).first().click()
    // 松果与书盟共用发表流程：简介入口必须出现
    await dialog.getByLabel('作品简介（选填）').fill(synopsis)
    await dialog.getByRole('button', { name: '在 松果小说 开书' }).click()

    await expect(page.getByText(/新书立项：免费阅读实验（松果小说）/)).toBeVisible()
    await page.getByRole('button', { name: '进入下午' }).click()

    const workshop = page.getByRole('dialog').filter({ hasText: '草稿与发布' })
    const openWorkshop = async () => page.getByRole('button', { name: '打开写作工坊' }).click()
    const closeWorkshop = async () => workshop.getByRole('button', { name: '关闭', exact: true }).last().click()

    // 草稿累积：写作只加草稿，不动公开字数
    await openWorkshop()
    await workshop.getByRole('button', { name: /回头打磨/ }).click()
    // 写作动作会关闭工坊，重新打开查看草稿
    await openWorkshop()
    await expect(workshop.getByText(/待发布草稿 1,200 字/)).toBeVisible()
    await expect(workshop.getByText('已发布 0 章')).toBeVisible()

    // 首章提交：审核等待天数读取平台配置（松果与书盟同为 1 天）
    await workshop.getByRole('button', { name: '提交首章审核' }).click()
    await expect(workshop.getByText(/首章审核中，预计第 2 天公开/)).toBeVisible()
    await closeWorkshop()
    await expect(page.getByText(/预计第 2 天出结果/)).toBeVisible()

    // 审核期间继续写作
    await page.getByRole('button', { name: '进入晚上' }).click()
    await openWorkshop()
    await workshop.getByRole('button', { name: /照常写/ }).click()
    await openWorkshop()
    // 提交审核后草稿清零，审核期间新写的 2,500 字停留在待发布草稿
    await expect(workshop.getByText(/待发布草稿 2,500 字/)).toBeVisible()
    await closeWorkshop()

    // 审核到期公开：日志使用作品实际所属平台名
    await page.getByRole('button', { name: '结束今日' }).click()
    await expect(page.getByText(/首章审核通过，已在松果小说公开连载/)).toBeVisible()

    // 刷新恢复：公开章节与待发布草稿都在
    await page.reload()
    await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
    await openWorkshop()
    await expect(workshop.getByText('已发布 1 章')).toBeVisible()
    await expect(workshop.getByText(/待发布草稿 2,500 字/)).toBeVisible()
    await expect(workshop.getByText('未签约', { exact: true })).toBeVisible()

    // 后续存稿与手动发表
    await workshop.getByRole('button', { name: '发布这一章' }).click()
    await expect(workshop.getByText('已发布 2 章')).toBeVisible()
    await expect(workshop.getByRole('button', { name: '发布这一章' })).toBeDisabled()
  })
}

// ---------------------------------------------------------------------------
// 旧档兼容：没有 publication 的历史作品继续沿用旧式直接增加公开字数
// ---------------------------------------------------------------------------

test('历史作品没有 publication 时仍走旧式写作与公开字数', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)

  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: '在 书盟中文网 开书', exact: true }).click()
  const project = await waitForProject(page, 'ZHONGDIAN')

  // 模拟旧档：删除 publication，不补建审核记录
  await page.evaluate(({ key, id }) => {
    const save = JSON.parse(localStorage.getItem(key)!) as PublicationSave
    const book = save.state.careerProjects.find((entry) => entry.id === id)
    if (!book) throw new Error('未找到新书')
    delete book.publication
    localStorage.setItem(key, JSON.stringify(save))
  }, { key: SAVE_KEY, id: project.id })
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  // 立项已占用当前时段，进入下午再写作
  await page.getByRole('button', { name: '进入下午' }).click()
  const workshop = page.getByRole('dialog').filter({ hasText: '写作工坊' })
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  // 旧式作品没有「草稿与发布」区块
  await expect(workshop.getByText('草稿与发布', { exact: true })).toHaveCount(0)
  await workshop.getByRole('button', { name: /照常写/ }).click()

  await expect
    .poll(async () => {
      const save = await readSave(page)
      const book = save?.state.careerProjects.find((entry) => entry.id === project.id)
      return book ? book.wordCount > 0 && book.publication === undefined : false
    }, { timeout: 15000, message: '旧式作品应直接增加公开字数' })
    .toBe(true)
})

// ---------------------------------------------------------------------------
// 完结保护：有未发布草稿时不能完结
// ---------------------------------------------------------------------------

test('有未发布草稿时完结按钮保持禁用', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)

  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /松果小说/ }).first().click()
  await dialog.getByRole('button', { name: '在 松果小说 开书', exact: true }).click()
  await page.getByRole('button', { name: '进入下午' }).click()

  const workshop = page.getByRole('dialog').filter({ hasText: '草稿与发布' })
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop.getByRole('button', { name: /回头打磨/ }).click()

  // 构造已上架且有草稿的状态，验证完结按钮的草稿保护
  const project = await waitForProject(page, 'KUAIYUE')
  await page.evaluate(({ key, id }) => {
    const save = JSON.parse(localStorage.getItem(key)!) as PublicationSave
    const book = save.state.careerProjects.find((entry) => entry.id === id)
    if (!book?.publication) throw new Error('松果新书缺少 publication')
    book.stage = 'LAUNCHED'
    book.dayLaunched = 1
    localStorage.setItem(key, JSON.stringify(save))
  }, { key: SAVE_KEY, id: project.id })
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })

  await page.getByRole('button', { name: '打开写作工坊' }).click()
  const complete = page.getByRole('button', { name: '完结本书' })
  await expect(complete).toBeVisible()
  await expect(complete).toBeDisabled()
})