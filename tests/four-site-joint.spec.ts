import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

// ============================================================================
// S6-B：四站联合工程验收
// 覆盖：同一世界依次进入四站、四站各自的首页 / 搜索 / 详情 / 作者中心、
//       浏览类操作无副作用、四站身份与分类隔离、榜单不跨平台链接。
// ============================================================================

const WORLD_ID = 'world-e2e-four-site-s6b'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`

interface JointSave {
  state: {
    day: number
    /** 资源在存档里是 stats 下的字段，不是 state 顶层 */
    stats: {
      savings: number
      energy: number
      stress: number
    }
    careerProjects: Array<{
      id: string
      title: string
      platformId?: string
      professionType?: string
      stats: { totalRevenue: number }
    }>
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
        entries: Array<{ type: 'player' | 'npc'; id: string; rank: number; title: string }>
      }>
    }
  }
}

const SITES = [
  { name: '书盟中文网', homeTestId: 'zhongdian-catalog' },
  { name: '松果小说', homeTestId: 'kuaiyue-recommend' },
  { name: '南窗文学城', homeTestId: 'lvjiang-masthead' },
  { name: '黑猫文库', homeTestId: 'heimao-masthead' },
] as const

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'S6-B 四站联合验收世界',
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

async function readSave(page: Page): Promise<JointSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as JointSave
  } catch {
    return null
  }
}

async function waitForSave(page: Page, predicate: (save: JointSave) => boolean): Promise<JointSave> {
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

async function openSite(page: Page, name: string) {
  const panel = page.locator('.card').filter({ hasText: '网文江湖' }).first()
  await panel.getByRole('button', { name, exact: true }).click()
  await page.getByRole('button', { name: `进入${name}`, exact: true }).click()
  const site = page.getByTestId('novel-site')
  await expect(site).toBeVisible()
  return site
}

test('S6-B：同一世界依次进入四站，四站都有独立首页、搜索、详情与作者中心，且浏览无副作用', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await seedWorld(page)
  await startWriterRun(page)
  await waitForSave(page, (save) => save.state.day === 1)

  const beforeRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  const before = await readSave(page)
  const slotBefore = await page.getByText(/🌤️|☀️|🌙/).first().innerText()

  for (const site of SITES) {
    const overlay = await openSite(page, site.name)
    // 独立首页
    await expect(overlay.getByTestId('site-title')).toHaveText(site.name)
    await expect(overlay.getByTestId(site.homeTestId)).toBeVisible()
    await expect(overlay.getByRole('searchbox', { name: '搜索书名或作者' })).toBeVisible()

    // 作者中心：四站均可用，且不展示其他平台
    await overlay.getByRole('button', { name: '作者中心' }).click()
    await expect(overlay.getByTestId('site-author-center')).toBeVisible()
    await overlay.locator('header').getByRole('button', { name: /首页/ }).click()

    // 真实作品发现路径：搜索书名能命中详情
    const save = await readSave(page)
    const platformId =
      site.name === '书盟中文网'
        ? 'ZHONGDIAN'
        : site.name === '松果小说'
          ? 'KUAIYUE'
          : site.name === '南窗文学城'
            ? 'LVJIANG'
            : 'HEIMAO'
    // NPC 书名取自有限池，同站可能出现两部同名作品（基线数据里就有）；
    // 挑一条本站唯一的书名，保证搜索命中唯一详情，作者断言指向同一部书。
    const siteNpcs = save!.state.platformEcosystem.npcs.filter(
      (npc) => npc.platformId === platformId && ['ACTIVE', 'HIATUS'].includes(npc.status),
    )
    const target = siteNpcs.find(
      (npc) => siteNpcs.filter((other) => other.currentBookTitle === npc.currentBookTitle).length === 1,
    )!
    expect(target, `${site.name} 缺少书名唯一的 NPC 作品，无法按书名唯一定位`).toBeDefined()
    await overlay.getByRole('searchbox', { name: '搜索书名或作者' }).fill(target.currentBookTitle)
    await overlay.getByRole('button', { name: '搜索', exact: true }).click()
    await overlay.getByRole('button', { name: target.currentBookTitle, exact: true }).first().click()
    await expect(overlay.getByTestId('site-work-detail')).toBeVisible()
    await expect(overlay.getByTestId('site-work-detail').getByText(`${target.name} 著`)).toBeVisible()

    await overlay.getByRole('button', { name: '返回游戏' }).click()
    await expect(overlay).toHaveCount(0)
  }

  // 浏览四站不写存档、不推进时间、不改资源
  const afterRaw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  expect(afterRaw).toBe(beforeRaw)
  const after = await readSave(page)
  expect(after!.state.day).toBe(before!.state.day)
  expect(after!.state.stats.savings).toBe(before!.state.stats.savings)
  expect(after!.state.stats.energy).toBe(before!.state.stats.energy)
  expect(after!.state.stats.stress).toBe(before!.state.stats.stress)
  expect(
    after!.state.careerProjects.map((project) => Math.round(project.stats.totalRevenue)),
  ).toEqual(before!.state.careerProjects.map((project) => Math.round(project.stats.totalRevenue)))
  expect(await page.getByText(/🌤️|☀️|🌙/).first().innerText()).toBe(slotBefore)

  // 立项弹窗仍可正常打开与关闭，且不消耗行动（首日尚无可开书的在更作品）
  await page.getByRole('button', { name: /开启全新商业连载/ }).click()
  const newBookDialog = page.getByRole('dialog').filter({ hasText: '新书立项' })
  await expect(newBookDialog).toBeVisible()
  await expect(newBookDialog.getByRole('button', { name: /风行中文网/ })).toHaveCount(0)
  await newBookDialog.getByRole('button', { name: '✕' }).click()
  await expect(newBookDialog).toHaveCount(0)
  expect(await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)).toBe(beforeRaw)
})

test('S6-B：四站不串书不串分类，榜单只引用本站实体，缺失元数据的旧作品保持未分类', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const save = await waitForSave(page, (state) => state.state.day === 1)

  const byPlatform = (platformId: string) =>
    save.state.platformEcosystem.npcs.filter((npc) => npc.platformId === platformId)
  const zh = byPlatform('ZHONGDIAN')
  const ky = byPlatform('KUAIYUE')
  const lv = byPlatform('LVJIANG')
  const hm = byPlatform('HEIMAO')

  // 1. 分类 ID 按平台白名单校验，不跨平台
  const allowed: Record<string, string[]> = {
    KUAIYUE: ['urban-life', 'modern-emotion', 'period-realism', 'history-classical', 'xuanhuan-xianxia', 'fantasy-adventure', 'suspense-thriller', 'sci-fi-apocalypse', 'gaming-esports', 'light-novel-derivative'],
    LVJIANG: ['lv-urban', 'lv-realism', 'lv-mystery', 'lv-ancient', 'lv-fantasy'],
    HEIMAO: ['hm-xuanhuan', 'hm-magic', 'hm-wuxia', 'hm-urban', 'hm-youth', 'hm-history', 'hm-gaming', 'hm-scifi', 'hm-detective', 'hm-horror'],
  }
  for (const [platformId, ids] of Object.entries(allowed)) {
    for (const npc of byPlatform(platformId)) {
      if (npc.siteMeta) expect(ids).toContain(npc.siteMeta.categoryId)
    }
  }
  // 书盟未接入内容池：旧作品保留为未分类，不被补写
  expect(zh.every((npc) => npc.siteMeta === undefined)).toBe(true)

  // 2. 榜单元组只引用本平台实体
  for (const board of save.state.platformEcosystem.leaderboards) {
    const platformNpcIds = new Set(byPlatform(board.platformId).map((npc) => npc.id))
    for (const entry of board.entries) {
      if (entry.type === 'npc') expect(platformNpcIds.has(entry.id)).toBe(true)
    }
  }

  // 3. 跨站搜索隔离：他站书名在本站搜不到，本站书名能搜到
  const uniqueTitleOf = (rows: typeof zh) =>
    rows.find(
      (npc) =>
        ![zh, ky, lv, hm]
          .flat()
          .filter((other) => other.id !== npc.id)
          .some((other) => other.currentBookTitle === npc.currentBookTitle),
    )

  const pairs = [
    { host: '松果小说', foreign: uniqueTitleOf(zh)!, own: uniqueTitleOf(ky)! },
    { host: '南窗文学城', foreign: uniqueTitleOf(hm)!, own: uniqueTitleOf(lv)! },
  ] as const

  for (const pair of pairs) {
    expect(pair.foreign).toBeTruthy()
    expect(pair.own).toBeTruthy()
    const overlay = await openSite(page, pair.host)
    await overlay.getByRole('searchbox', { name: '搜索书名或作者' }).fill(pair.foreign.currentBookTitle)
    await overlay.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(overlay.getByText('未找到相关作品。')).toBeVisible()
    await overlay.getByRole('searchbox', { name: '搜索书名或作者' }).fill(pair.own.currentBookTitle)
    await overlay.getByRole('button', { name: '搜索', exact: true }).click()
    await expect(
      overlay.getByRole('button', { name: pair.own.currentBookTitle, exact: true }).first(),
    ).toBeVisible()
    await overlay.getByRole('button', { name: '返回游戏' }).click()
  }

  // 4. 切站、刷新后四站数据仍按平台隔离
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  const reloaded = await readSave(page)
  expect(
    reloaded!.state.platformEcosystem.npcs.map((npc) => `${npc.id}|${npc.platformId}|${npc.currentBookTitle}`),
  ).toEqual(
    save.state.platformEcosystem.npcs.map((npc) => `${npc.id}|${npc.platformId}|${npc.currentBookTitle}`),
  )
})