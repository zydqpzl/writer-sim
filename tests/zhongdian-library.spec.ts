import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S6-A：书盟基础功能补缺
// 覆盖：作者中心启用（署名 / 作品 / 草稿 / 审核 / 签约上架 / 收益 / 开书入口 /
//       同时连载限制）、公开书库与商业分发候选分离、草稿与待审核不可见、
//       首章公开后可被普通书库与搜索找到、未签约不提前取得商业资格、
//       旧 NPC 作品不被改写且保持未分类。
// ============================================================================

const WORLD_ID = 'world-e2e-zhongdian-s6a'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface SiteProject {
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

interface SiteSave {
  state: {
    day: number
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
    }
  }
  logs: Array<{ text: string }>
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S6-A 书盟补缺测试世界',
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

/** 书盟公开书库：NPC 连载/停更 + 已上架或已公开连载的玩家作品 */
function expectedPublicBooks(save: SiteSave): number {
  const npcCount = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'ZHONGDIAN' && (npc.status === 'ACTIVE' || npc.status === 'HIATUS'),
  ).length
  const mineCount = save.state.careerProjects.filter((project) => {
    if (project.professionType !== 'WRITER' || project.platformId !== 'ZHONGDIAN') return false
    const launched =
      project.dayLaunched !== undefined &&
      ['LAUNCHED', 'SERIALIZING', 'COMPLETED'].includes(project.stage)
    const serial = project.publication?.firstPublishedDay !== undefined && project.totalChapters > 0
    return launched || serial
  }).length
  return npcCount + mineCount
}

const site = (page: Page) => page.getByTestId('novel-site')
const workshop = (page: Page) => page.getByRole('dialog').filter({ hasText: '草稿与发布' })

async function openZhongdian(page: Page) {
  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await panel.getByRole('button', { name: '书盟中文网', exact: true }).click()
  await page.getByRole('button', { name: '进入书盟中文网', exact: true }).click()
  await expect(site(page)).toBeVisible()
  return site(page)
}

async function createZhongdianBook(page: Page, title: string, penName: string) {
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const dialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await dialog.getByRole('button', { name: /书盟中文网/ }).first().click()
  await dialog.getByPlaceholder('你的笔名').fill(penName)
  await dialog.getByPlaceholder(/输入书名/).fill(title)
  await dialog.getByRole('button', { name: '在 书盟中文网 开书' }).click()
  await expect(page.getByText(new RegExp(`新书立项：${title}（书盟中文网）`))).toBeVisible()
}

test('S6-A：书盟作者中心启用，署名、草稿、审核、收益与开书入口取自真实存档', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const title = '墨绿色的旧合同'
  await createZhongdianBook(page, title, '墨绿笔客')

  // 首次写作产生草稿（写作动作完成后工坊会自动关闭）
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()
  await expect(workshop(page)).toHaveCount(0)

  const siteEl = await openZhongdian(page)
  await expect(siteEl.getByRole('button', { name: '作者中心' })).toBeVisible()
  await siteEl.getByRole('button', { name: '作者中心' }).click()
  const center = siteEl.getByTestId('site-author-center')
  await expect(center).toBeVisible()
  await expect(center.getByTestId('author-pen-name')).toHaveText('墨绿笔客')
  await expect(center.getByTestId('author-project')).toHaveCount(1)
  await expect(center.getByTestId('author-project')).toContainText(title)
  await expect(center.getByTestId('author-draft-words')).toContainText('待发布草稿 1,200 字')
  await expect(center.getByTestId('author-revenue')).toContainText('¥0')
  // 书盟是订阅模式：商业状态用「商业分发」，不出现广告分发或版权收益
  const commercial = center.getByTestId('author-commercial-status')
  await expect(commercial).toContainText('商业分发')
  await expect(commercial).not.toContainText('广告分发')
  await expect(commercial).not.toContainText('版权')
  await expect(commercial).toHaveAttribute('data-eligible', 'false')
  // 有在更作品：提供工坊入口，不提供开新书按钮
  await expect(center.getByRole('button', { name: '进入写作工坊' })).toBeVisible()
  await expect(center.getByRole('button', { name: '在书盟中文网开新书' })).toHaveCount(0)

  // 进入写作工坊不消耗行动、不写存档
  const before = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  await center.getByRole('button', { name: '进入写作工坊' }).click()
  await expect(workshop(page)).toBeVisible()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()
  const after = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(after).toBe(before)

  await siteEl.getByRole('button', { name: '返回游戏' }).click()
  await expect(siteEl).toHaveCount(0)
})

test('S6-A：书盟公开书库与商业分发候选分离，待审核不可见、首章公开后可被书库找到', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const before = await waitForSave(page, (save) => save.state.day === 1)
  const npcPublic = before.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'ZHONGDIAN' && ['ACTIVE', 'HIATUS'].includes(npc.status),
  ).length
  expect(npcPublic).toBeGreaterThan(0)

  // 开书后未写作、未提交审核：任何书库都看不到
  const title = '墨绿封皮的第二册'
  await createZhongdianBook(page, title, '书盟慢笔')

  let siteEl = await openZhongdian(page)
  const catalog = siteEl.getByTestId('zhongdian-catalog')
  await expect(catalog.getByTestId('zhongdian-catalog-row')).toHaveCount(npcPublic)
  await expect(siteEl.getByText(title, { exact: true })).toHaveCount(0)
  // 商业分发候选（编辑推荐 / 排行榜卡片）仍是 NPC 作品，未上架玩家作品不在其中
  await expect(siteEl.getByTestId('site-book-card')).toHaveCount(npcPublic)
  await siteEl.getByRole('button', { name: '返回游戏' }).click()

  // 写作 + 提交首章审核：审核期间仍不可见
  await page.getByRole('button', { name: '进入下午' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /回头打磨/ }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: '提交首章审核' }).click()
  await workshop(page).getByRole('button', { name: '关闭', exact: true }).last().click()

  siteEl = await openZhongdian(page)
  await expect(siteEl.getByTestId('zhongdian-catalog').getByText(title, { exact: true })).toHaveCount(0)
  await siteEl.getByRole('searchbox', { name: '搜索书名或作者' }).fill(title)
  await siteEl.getByRole('button', { name: '搜索', exact: true }).click()
  await expect(siteEl.getByText('未找到相关作品。')).toBeVisible()
  await siteEl.getByRole('button', { name: '返回游戏' }).click()

  // 次日审核通过 → 公开连载进入书库
  await page.getByRole('button', { name: '进入晚上' }).click()
  await page.getByRole('button', { name: '打开写作工坊' }).click()
  await workshop(page).getByRole('button', { name: /照常写/ }).click()
  await page.getByRole('button', { name: '结束今日' }).click()
  await expect(page.getByText(/首章审核通过，已在书盟中文网公开连载/)).toBeVisible()

  const save = await waitForSave(
    page,
    (state) =>
      state.state.careerProjects.some(
        (project) =>
          project.platformId === 'ZHONGDIAN' &&
          project.title === title &&
          project.publication?.firstPublishedDay !== undefined,
      ),
    '等待书盟首章公开',
  )
  const project = save.state.careerProjects.find(
    (candidate) => candidate.platformId === 'ZHONGDIAN' && candidate.title === title,
  )!
  expect(project.signed).toBe(false)
  expect(project.dayLaunched).toBeUndefined()

  siteEl = await openZhongdian(page)
  const pageCatalog = siteEl.getByTestId('zhongdian-catalog')
  await expect(pageCatalog.getByTestId('zhongdian-catalog-row')).toHaveCount(expectedPublicBooks(save))
  await expect(pageCatalog.getByText(title, { exact: true })).toBeVisible()
  await expect(pageCatalog.getByText('我的作品')).toBeVisible()
  // 未签约 → 不取得商业分发资格：编辑推荐与排行榜都不出现
  await expect(siteEl.getByTestId('site-book-card')).toHaveCount(npcPublic)
  await expect(siteEl.getByTestId('site-rankings').getByText(title, { exact: true })).toHaveCount(0)
  await expect(siteEl.getByTestId('site-recommendations').getByText(title, { exact: true })).toHaveCount(0)

  // 搜索与详情与书库是同一实体
  await siteEl.getByRole('searchbox', { name: '搜索书名或作者' }).fill(title)
  await siteEl.getByRole('button', { name: '搜索', exact: true }).click()
  await siteEl.getByRole('button', { name: title, exact: true }).first().click()
  const detail = siteEl.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: title })).toBeVisible()
  await expect(detail.getByText('书盟慢笔 著')).toBeVisible()

  // 作者中心同步：公开连载中 · 未签约，仍未上架，收益 0
  await siteEl.locator('header').getByRole('button', { name: '书盟首页' }).click()
  await siteEl.getByRole('button', { name: '作者中心' }).click()
  await expect(center(siteEl).getByTestId('author-project')).toContainText('公开连载中 · 未签约')
  await expect(center(siteEl).getByTestId('author-launch-status')).toContainText('未上架')
  await expect(center(siteEl).getByTestId('author-revenue')).toContainText('¥0')
})

function center(scope: ReturnType<typeof site>) {
  return scope.getByTestId('site-author-center')
}

test('S6-A：书盟旧 NPC 作品保持未分类与原状，进入书库不改变榜单与收益', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page, (state) => state.state.day === 1)
  const npcBooks = save.state.platformEcosystem.npcs.filter(
    (npc) => npc.platformId === 'ZHONGDIAN' && ['ACTIVE', 'HIATUS'].includes(npc.status),
  )
  expect(npcBooks.length).toBeGreaterThan(0)
  // 书盟未接入内容池：旧 NPC 作品没有站点元数据
  expect(npcBooks.every((npc) => npc.siteMeta === undefined)).toBe(true)

  const siteEl = await openZhongdian(page)
  const catalog = siteEl.getByTestId('zhongdian-catalog')
  await expect(catalog.getByTestId('zhongdian-catalog-row')).toHaveCount(npcBooks.length)
  // 不显示分类占位，也不按书名推测题材
  await expect(catalog.getByText('未分类', { exact: true })).toHaveCount(0)
  // 旧作品详情仍以占位说明代替简介，不伪造内容
  // NPC 书名与笔名都取自有限池子，可能重名（基线数据里就有两部「开局惊艳然后消失」）；
  // 这里挑一条「书名 + 笔名」唯一的作品，并按行定位，避免同标题多行导致 strict 冲突。
  const target = npcBooks.find(
    (npc) =>
      npcBooks.filter(
        (other) =>
          other.currentBookTitle === npc.currentBookTitle && other.name === npc.name,
      ).length === 1,
  )!
  expect(target).toBeDefined()
  const targetRow = catalog
    .getByTestId('zhongdian-catalog-row')
    .filter({ has: page.getByRole('button', { name: target.currentBookTitle, exact: true }) })
    .filter({ hasText: `${target.name} ·` })
  await expect(targetRow).toHaveCount(1)
  await targetRow.getByRole('button', { name: target.currentBookTitle, exact: true }).click()
  const detail = siteEl.getByTestId('site-work-detail')
  await expect(detail.getByRole('heading', { name: target.currentBookTitle })).toBeVisible()
  await expect(detail.getByText(`${target.name} 著`)).toBeVisible()
  await expect(detail.getByText('作者暂未填写简介。')).toBeVisible()
  await siteEl.getByRole('button', { name: '返回游戏' }).click()

  // 浏览网站不写存档：书名、笔名、收益与榜单保持原样
  const after = await readSave(page)
  expect(after).not.toBeNull()
  expect(
    after!.state.platformEcosystem.npcs
      .filter((npc) => npc.platformId === 'ZHONGDIAN')
      .map((npc) => `${npc.id}|${npc.name}|${npc.currentBookTitle}|${npc.status}`),
  ).toEqual(
    save.state.platformEcosystem.npcs
      .filter((npc) => npc.platformId === 'ZHONGDIAN')
      .map((npc) => `${npc.id}|${npc.name}|${npc.currentBookTitle}|${npc.status}`),
  )
  expect(
    after!.state.careerProjects.every(
      (project, index) =>
        Math.round(project.stats.totalRevenue) ===
        Math.round(save.state.careerProjects[index].stats.totalRevenue),
    ),
  ).toBe(true)
})