import { test, expect, type Page } from '@playwright/test'

/**
 * P3-B1-B4 第二批：正式运行与持久化的真实浏览器端到端验收
 *
 * 全部用例都加载真实 App（vite dev server），只有「旧版标签页」与
 * 「构造结局存档」两处使用仅供测试的 harness 页面（harness 调用的仍是
 * 正式存档模块：writeWorldLegacy / deleteWorldSave / purgeWorld /
 * commitV3Save），不使用手写存档结构。
 *
 * 覆盖：
 * 1. 旧档 → 升级 → 推进数日 → 连续保存 → 刷新恢复（v3 权威、v2 冻结）；
 * 2. 新建 v3 世界 → 结算 → 刷新恢复正确遗产；
 * 3. A→B→A 两个 v3 世界互不串档；
 * 4. 两个新版页面从同一快照出发，落后页面不能覆盖较新的提交；
 * 5. 旧版标签页继续结算 / 清档时，新版世界保持可用。
 */

const REGISTRY_V1 = 'freelancer-survival-worlds-v1'
const INDEX_V3 = 'freelancer-survival-worlds-v3'

interface Keys {
  v2Save: string
  v2Legacy: string
  v3Save: string
  v3Temp: string
  v3Prev: string
  v3Authority: string
  v3Legacy: string
  v3Freeze: string
}

function keysOf(worldId: string): Keys {
  const base = `freelancer-survival-world-${worldId}`
  return {
    v2Save: `${base}-save-v1`,
    v2Legacy: `${base}-legacy-v1`,
    v3Save: `${base}-save-v3`,
    v3Temp: `${base}-save-v3.tmp`,
    v3Prev: `${base}-save-v3.prev`,
    v3Authority: `${base}-save-v3-authority`,
    v3Legacy: `${base}-legacy-v3`,
    v3Freeze: `${base}-save-v2-freeze`,
  }
}

const DEFAULT_LEGACY = {
  totalLegacyPoints: 0,
  unlockedEndingIds: [],
  unlockedIdentityIds: ['default'],
  keptCardIds: [],
  unlockedMemes: [],
  unlockedAchievementIds: [],
  totalRuns: 0,
  settledRunIds: [],
}

/** 首次加载时播种旧版世界（v1 索引 + 旧版遗产），刷新不覆盖 */
async function seedV2World(page: Page, worldId: string, name: string): Promise<void> {
  await page.addInitScript(
    ({ registryKey, worldId: id, name: worldName, legacy }) => {
      if (window.localStorage.getItem(registryKey) !== null) return
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({
          schemaVersion: 1,
          currentWorldId: id,
          worlds: [
            {
              worldId: id,
              name: worldName,
              createdAt: 1,
              updatedAt: 1,
              lastPlayedAt: 1,
              deletedAt: null,
            },
          ],
        }),
      )
      window.localStorage.setItem(
        `freelancer-survival-world-${id}-legacy-v1`,
        JSON.stringify({ schemaVersion: 1, profile: legacy }),
      )
    },
    { registryKey: REGISTRY_V1, worldId, name, legacy: DEFAULT_LEGACY },
  )
}

const careerDialog = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })

async function startCareer(page: Page): Promise<void> {
  const dialog = careerDialog(page)
  await dialog.waitFor({ state: 'visible', timeout: 20000 })
  await dialog.getByRole('button', { name: '选择此路线' }).click()
  await dialog.waitFor({ state: 'hidden', timeout: 15000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
}

async function raw(page: Page, key: string): Promise<string | null> {
  return page.evaluate((k) => window.localStorage.getItem(k), key)
}

async function readAuthority(
  page: Page,
  worldId: string,
): Promise<{ saveRevision: number; saveChecksum: string | null; saveRunId: string | null; legacyV3Checksum: string | null } | null> {
  const text = await raw(page, keysOf(worldId).v3Authority)
  if (text === null) return null
  return JSON.parse(text)
}

async function readV3Day(page: Page, worldId: string): Promise<number | null> {
  const text = await raw(page, keysOf(worldId).v3Save)
  if (text === null) return null
  try {
    return JSON.parse(text).state.day as number
  } catch {
    return null
  }
}

/** 关闭可能挡住操作的事件弹窗（真实游戏会随机触发事件） */
async function dismissPopups(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    const closeKnown = page.getByRole('button', { name: '知道了' })
    const tough = page.getByRole('button', { name: '咬牙再撑撑' })
    if (await closeKnown.count()) {
      if (await closeKnown.first().isVisible()) {
        await closeKnown.first().click()
        continue
      }
    }
    if (await tough.count()) {
      if (await tough.first().isVisible()) {
        await tough.first().click()
        continue
      }
    }
    break
  }
}

/** 真实推进天数：每个时段做一次「摆烂 / 休息」，再进入下一时段 */
async function passDays(page: Page, days: number): Promise<void> {
  for (let d = 0; d < days; d++) {
    for (let slot = 0; slot < 3; slot++) {
      await dismissPopups(page)
      await page
        .getByRole('button', { name: /摆烂\s*\/\s*休息/ })
        .click({ timeout: 10000 })
      await dismissPopups(page)
      await page
        .getByRole('button', { name: /进入(上午|下午|晚上)|结束今日/ })
        .click({ timeout: 10000 })
      await dismissPopups(page)
    }
  }
}

async function currentWorldIdFromIndex(page: Page): Promise<string> {
  const text = await raw(page, INDEX_V3)
  if (text === null) throw new Error('v3 世界索引不存在')
  const index = JSON.parse(text) as { currentWorldId?: string | null; worlds: { worldId: string }[] }
  const id = index.currentWorldId ?? index.worlds[index.worlds.length - 1]?.worldId
  if (!id) throw new Error('v3 世界索引没有世界')
  return id
}

async function openWorldSelect(page: Page): Promise<void> {
  await page.getByRole('button', { name: /切换世界/ }).click()
  await page.getByRole('dialog').filter({ hasText: '选择世界' }).waitFor({ state: 'visible', timeout: 10000 })
}

async function createV3World(page: Page, name: string): Promise<string> {
  await page.goto('/')
  await page.getByText('暂无可用世界').waitFor({ state: 'visible', timeout: 20000 })
  await page.getByPlaceholder('例如：第一世界').fill(name)
  await page.getByRole('button', { name: '创建 v3 世界' }).click()
  await startCareer(page)
  const worldId = await currentWorldIdFromIndex(page)
  return worldId
}

// ============================================================================
// 1. 旧档 → 升级 → 推进数日 → 连续保存 → 刷新恢复
// ============================================================================
test('旧档升级为 v3 后推进数日、连续保存并在刷新后恢复，旧版存档保持冻结', async ({ page }) => {
  const worldId = 'world-e2e-upgrade'
  const keys = keysOf(worldId)
  await seedV2World(page, worldId, '升级测试世界')

  await page.goto('/')
  await startCareer(page)

  // 先在 v2 下推进一天，确保有真实进度可迁移
  await passDays(page, 1)
  await expect
    .poll(async () => {
      const text = await raw(page, keys.v2Save)
      return text === null ? null : JSON.parse(text).state.day
    }, { timeout: 20000 })
    .toBe(2)
  const v2RawBeforeUpgrade = await raw(page, keys.v2Save)
  expect(v2RawBeforeUpgrade).not.toBeNull()

  // 升级：世界选择 → 升级到 v3 → 确认
  await openWorldSelect(page)
  await page.getByRole('button', { name: '升级到 v3' }).click()
  await page.getByRole('button', { name: '确认升级' }).click()

  // 升级并回读成功：v3 权威记录出现，且提交版本为 0
  await expect
    .poll(async () => (await readAuthority(page, worldId)) !== null, { timeout: 30000 })
    .toBe(true)
  const afterUpgrade = await readAuthority(page, worldId)
  expect(afterUpgrade?.saveRevision).toBe(0)
  expect(afterUpgrade?.saveChecksum).not.toBeNull()

  // 升级后仍在游戏中（v3 恢复），且旧版存档冻结为原始字节
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect(await raw(page, keys.v2Save)).toBe(v2RawBeforeUpgrade)
  expect(await raw(page, keys.v3Freeze)).toBe(v2RawBeforeUpgrade)

  // 推进两天 → 连续保存（提交版本递增，主档更新）
  await passDays(page, 2)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)
  const revisionBeforeReload = (await readAuthority(page, worldId))?.saveRevision ?? 0
  const v3DayBeforeReload = await readV3Day(page, worldId)
  expect(v3DayBeforeReload).toBeGreaterThanOrEqual(3)
  const v2RawAfterPlaying = await raw(page, keys.v2Save)

  // 刷新恢复：仍从 v3 恢复同一进度，旧版字节不变
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? -1, { timeout: 20000 })
    .toBe(revisionBeforeReload)
  expect(await readV3Day(page, worldId)).toBe(v3DayBeforeReload)
  expect(await raw(page, keys.v2Save)).toBe(v2RawAfterPlaying)
  // 刷新本身不产生新的提交
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(revisionBeforeReload)
})

// ============================================================================
// 2. 新建 v3 世界 → 结算 → 刷新恢复正确遗产
// ============================================================================
test('新建 v3 世界后结算，刷新后从 v3 独占遗产恢复，且不生成旧版存档', async ({ page, context }) => {
  const worldId = await createV3World(page, '结算测试世界')
  const keys = keysOf(worldId)

  // 独立创建路径：只有 v3 数据，没有 v2 主档 / 遗产
  expect(await raw(page, keys.v3Save)).not.toBeNull()
  expect(await raw(page, keys.v3Authority)).not.toBeNull()
  expect(await raw(page, keys.v3Legacy)).not.toBeNull()
  expect(await raw(page, keys.v2Save)).toBeNull()
  expect(await raw(page, keys.v2Legacy)).toBeNull()

  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)

  // 通过 harness 调用真实提交协议构造「已达成结局」的存档（模拟玩到结局）
  const harness = await context.newPage()
  await harness.goto('/harness/v3-persist.html')
  await harness.waitForFunction(() => document.body.dataset.ready === '1')
  const injected = await harness.evaluate(async (wid) => {
    const api = (window as unknown as { __v3: any }).__v3
    const loaded = api.loadSave(wid)
    if (loaded.status !== 'ok') return { status: 'load_failed', detail: loaded }
    const save = loaded.save
    save.endingId = 'BURNOUT_FAIL'
    return api.commitSave(wid, save, loaded.revision, loaded.runId)
  }, worldId)
  expect(injected.status).toBe('success')
  await harness.close()

  // 重新加载真实 App：进入结局界面并执行真实结算
  await page.reload()
  const endingDialog = page.getByRole('dialog').filter({ hasText: '确认遗产，进入下一局' })
  await endingDialog.waitFor({ state: 'visible', timeout: 20000 })
  await page.getByRole('button', { name: /确认遗产，进入下一局/ }).click()
  await careerDialog(page).waitFor({ state: 'visible', timeout: 20000 })

  // 结算结果写入 v3 独占遗产：总局数 +1，该 runId 记录为已结算，存局已清空
  await expect
    .poll(async () => {
      const text = await raw(page, keys.v3Legacy)
      if (text === null) return 0
      return JSON.parse(text).profile.totalRuns as number
    }, { timeout: 20000 })
    .toBe(1)
  const legacyAfterSettle = JSON.parse((await raw(page, keys.v3Legacy)) as string)
  expect(legacyAfterSettle.profile.settledRunIds.length).toBe(1)
  expect(legacyAfterSettle.profile.totalLegacyPoints).toBeGreaterThan(0)
  const authorityAfterSettle = await readAuthority(page, worldId)
  expect(authorityAfterSettle?.saveChecksum).toBeNull()
  expect(authorityAfterSettle?.saveRunId).toBeNull()
  // 旧版存档与遗产仍然不存在（结算没有改写旧版）
  expect(await raw(page, keys.v2Save)).toBeNull()
  expect(await raw(page, keys.v2Legacy)).toBeNull()

  // 刷新：进入下一局设置界面，遗产仍然是结算后的 v3 遗产
  await page.reload()
  await careerDialog(page).waitFor({ state: 'visible', timeout: 20000 })
  const legacyAfterReload = JSON.parse((await raw(page, keys.v3Legacy)) as string)
  expect(legacyAfterReload.profile.totalRuns).toBe(1)
  expect(legacyAfterReload.profile.totalLegacyPoints).toBe(
    legacyAfterSettle.profile.totalLegacyPoints,
  )

  // 新局可以从同一 v3 遗产继续
  await startCareer(page)
  await expect
    .poll(async () => {
      const text = await raw(page, keys.v3Save)
      return text === null ? null : JSON.parse(text).state.day
    }, { timeout: 30000 })
    .toBe(1)
})

// ============================================================================
// 3. A → B → A 不串档
// ============================================================================
test('两个 v3 世界 A→B→A 切换时各自恢复自己的进度，不串档', async ({ page }) => {
  const worldA = await createV3World(page, '世界A')
  const keysA = keysOf(worldA)
  await passDays(page, 2)
  await expect
    .poll(async () => (await readAuthority(page, worldA))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)
  const dayA = await readV3Day(page, worldA)
  expect(dayA).toBe(3)

  // 在世界选择弹窗中新建世界 B
  await openWorldSelect(page)
  await page.getByRole('dialog').filter({ hasText: '选择世界' }).getByPlaceholder('例如：第一世界').fill('世界B')
  await page.getByRole('button', { name: '新建 v3 世界' }).click()
  await startCareer(page)
  const worldB = await currentWorldIdFromIndex(page)
  expect(worldB).not.toBe(worldA)
  const keysB = keysOf(worldB)

  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldB))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)
  const dayB = await readV3Day(page, worldB)
  expect(dayB).toBe(2)

  const saveA = await raw(page, keysA.v3Save)
  const saveB = await raw(page, keysB.v3Save)
  expect(saveA).not.toBe(saveB)

  // B → A
  await openWorldSelect(page)
  await page.getByRole('dialog').filter({ hasText: '选择世界' }).getByRole('button', { name: /世界A/ }).click()
  await expect
    .poll(async () => {
      const text = await raw(page, INDEX_V3)
      return text === null ? null : (JSON.parse(text).currentWorldId as string)
    }, { timeout: 20000 })
    .toBe(worldA)
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('第 1 年 · 第 3 天').first()).toBeVisible()
  expect(await readV3Day(page, worldA)).toBe(dayA)
  expect(await readV3Day(page, worldB)).toBe(dayB)

  // A → B
  await openWorldSelect(page)
  await page.getByRole('dialog').filter({ hasText: '选择世界' }).getByRole('button', { name: /世界B/ }).click()
  await expect
    .poll(async () => {
      const text = await raw(page, INDEX_V3)
      return text === null ? null : (JSON.parse(text).currentWorldId as string)
    }, { timeout: 20000 })
    .toBe(worldB)
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('第 1 年 · 第 2 天').first()).toBeVisible()

  // 两个世界的旧版存档都不存在（v3 世界不会写 v2）
  expect(await raw(page, keysA.v2Save)).toBeNull()
  expect(await raw(page, keysB.v2Save)).toBeNull()
})

// ============================================================================
// 4. 两个新版页面从同一快照出发，落后页面不能覆盖较新的提交
// ============================================================================
test('两个新版页面同快照时，落后页面的保存被拒绝且不覆盖较新提交', async ({ page, context }) => {
  const worldId = await createV3World(page, '并发测试世界')
  const keys = keysOf(worldId)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)

  // 第二个页面在同一份快照上启动
  const pageB = await context.newPage()
  await pageB.goto('/')
  await pageB.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  const revisionAtBootB = (await readAuthority(pageB, worldId))?.saveRevision ?? 0

  // A 先提交一版
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(revisionAtBootB)
  const rawAfterA = await raw(page, keys.v3Save)
  const revisionAfterA = (await readAuthority(page, worldId))?.saveRevision ?? 0

  // B 在过期快照上继续推进 → 保存被拒绝
  await passDays(pageB, 1)
  const staleBanner = pageB.getByText(/另一个标签页已提交更新的存档/)
  await staleBanner.waitFor({ state: 'visible', timeout: 20000 })

  // B 没有覆盖较新的提交：主档字节与提交版本都保持 A 的结果
  expect(await raw(pageB, keys.v3Save)).toBe(rawAfterA)
  expect((await readAuthority(pageB, worldId))?.saveRevision).toBe(revisionAfterA)
  // B 的界面明确告知未保存（不会被误认为已保存）
  await expect(pageB.getByRole('button', { name: '重试保存' })).toBeVisible()

  // A 刷新仍恢复到自己的进度
  const dayA = await readV3Day(page, worldId)
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect(await readV3Day(page, worldId)).toBe(dayA)
  await pageB.close()
})

// ============================================================================
// 5. 旧版标签页继续结算 / 清档时，新版世界保持可用
// ============================================================================
test('旧版标签页结算并清除世界后，新版仍可进入并读取 v3 存档与遗产', async ({ page, context }) => {
  const worldId = await createV3World(page, '旧版干扰测试世界')
  const keys = keysOf(worldId)
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)

  const dayBefore = await readV3Day(page, worldId)
  const v3SaveBefore = await raw(page, keys.v3Save)
  const v3LegacyBefore = await raw(page, keys.v3Legacy)
  const v3AuthorityBefore = await raw(page, keys.v3Authority)

  // 旧版标签页：真实 v2 存档模块执行结算序列 + 清除世界
  const oldTab = await context.newPage()
  await oldTab.goto('/harness/v2-old-ops.html')
  await oldTab.waitForFunction(() => document.body.dataset.ready === '1')
  const oldOps = await oldTab.evaluate(async (wid) => {
    const api = (window as unknown as { __v2ops: any }).__v2ops
    const settled = api.settle(wid, 123)
    const purged = api.purge(wid)
    return { settled, purged }
  }, worldId)
  expect(oldOps.purged?.status ?? 'ok').not.toBe('error')
  await oldTab.close()

  // v3 权威数据完全未被旧版操作改写
  expect(await raw(page, keys.v3Save)).toBe(v3SaveBefore)
  expect(await raw(page, keys.v3Legacy)).toBe(v3LegacyBefore)
  expect(await raw(page, keys.v3Authority)).toBe(v3AuthorityBefore)

  // 新版刷新后仍从正常入口进入同一世界，进度与遗产不变
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect(await readV3Day(page, worldId)).toBe(dayBefore)
  expect(await raw(page, keys.v3Legacy)).toBe(v3LegacyBefore)
  await expect(page.getByText(/第 1 年 · 第 2 天/).first()).toBeVisible()
})

// ============================================================================
// 6. Web Locks 不可用：明确告知保存失败，绝不能让玩家误以为已保存
// ============================================================================
test('Web Locks 不可用时明确提示 v3 未保存，且主档与校验信息零写入', async ({
  page,
  context,
}) => {
  const worldId = await createV3World(page, '锁不可用测试世界')
  const keys = keysOf(worldId)
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)
  const saveBefore = await raw(page, keys.v3Save)
  const authorityBefore = await readAuthority(page, worldId)

  // 新页面：启动前移除 Web Locks（模拟不支持该 API 的环境）
  const noLockPage = await context.newPage()
  await noLockPage.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'locks', {
      get: () => undefined,
      configurable: true,
    })
  })
  await noLockPage.goto('/')
  await noLockPage.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })

  // 继续游戏：v3 保存被拒绝，界面必须明确告知「未保存」
  await passDays(noLockPage, 1)
  await noLockPage
    .getByText(/当前浏览器不支持 Web Locks/)
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
  await expect(noLockPage.getByRole('button', { name: '重试保存' })).toBeVisible()

  // 零写入：主档字节与提交版本都没有变化（不会伪装成已保存）
  expect(await raw(noLockPage, keys.v3Save)).toBe(saveBefore)
  expect(await readAuthority(noLockPage, worldId)).toEqual(authorityBefore)

  // 同一页面点「重试保存」仍然失败：锁不可用不是一次性的偶发错误
  await noLockPage.getByRole('button', { name: '重试保存' }).click()
  await noLockPage
    .getByText(/当前浏览器不支持 Web Locks/)
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
  expect(await raw(noLockPage, keys.v3Save)).toBe(saveBefore)

  // 刷新后仍恢复到最近一次成功提交，且旧进度可用
  await noLockPage.close()
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(authorityBefore?.saveRevision)
  expect(await raw(page, keys.v3Save)).toBe(saveBefore)
})

// ============================================================================
// 7. v3 数据异常：显示阻断原因，绝不静默回落到 v2
// ============================================================================
test('v3 主档缺失时启动被阻断并显示原因，不回落旧版存档', async ({ page }) => {
  const worldId = await createV3World(page, '阻断测试世界')
  const keys = keysOf(worldId)
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, { timeout: 30000 })
    .toBeGreaterThan(0)
  const authorityBefore = await raw(page, keys.v3Authority)

  // 破坏 v3 主档：只删除主档，权威记录（校验信息）保持不动
  await page.evaluate((key) => window.localStorage.removeItem(key), keys.v3Save)

  await page.reload()
  await page
    .getByRole('heading', { name: 'v3 世界数据异常' })
    .waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('阻断原因')).toBeVisible()
  await expect(page.getByText(/禁止回落到 v2|v3 主档缺失/).first()).toBeVisible()
  await expect(page.getByRole('button', { name: '重试启动' })).toBeVisible()
  // 没有进入游戏，也没有生成任何旧版存档
  await expect(page.getByText('今日行动')).toHaveCount(0)
  expect(await raw(page, keys.v2Save)).toBeNull()
  expect(await raw(page, keys.v3Authority)).toBe(authorityBefore)
  // 原始数据保留：主档仍缺失、权威记录未被改写或删除
  expect(await raw(page, keys.v3Save)).toBeNull()
})