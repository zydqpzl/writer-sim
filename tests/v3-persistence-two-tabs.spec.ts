import { test, expect, type Page } from '@playwright/test'

/**
 * P3-B1-B4 第一批：v3 持久化切换的双标签页隔离测试
 *
 * 夹具说明：
 * - 标签页 A 加载**真实的旧版 App**（本批不接入 v3，正式 App 仍只运行 v2），
 *   由它执行真实的自动保存与刷新恢复；
 * - 标签页 B 加载 `/harness/v3-persist.html`，代表「新版」，只调用
 *   `v3Authority.commitV3` 完成 v3 持久化切换；
 * - 两个标签页在同一 BrowserContext 中共享 localStorage。
 *
 * 断言目标：旧版标签页的自动保存与刷新恢复只会写自己的 v2 key，
 * 不会覆盖或删除 v3 主档、权威记录与冻结备份。
 */

const WORLD_ID = 'world-e2e-v3'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const V2_SAVE = `freelancer-survival-world-${WORLD_ID}-save-v1`
const V2_LEGACY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const V3_SAVE = `freelancer-survival-world-${WORLD_ID}-save-v3`
const V3_TEMP = `freelancer-survival-world-${WORLD_ID}-save-v3.tmp`
const V3_AUTHORITY = `freelancer-survival-world-${WORLD_ID}-save-v3-authority`
const V3_FREEZE = `freelancer-survival-world-${WORLD_ID}-save-v2-freeze`
const V3_FREEZE_META = `freelancer-survival-world-${WORLD_ID}-save-v2-freeze.meta`

const V3_KEYS = [V3_SAVE, V3_TEMP, V3_AUTHORITY, V3_FREEZE, V3_FREEZE_META]

/** 只在首次加载时播种「当前世界 + 主遗产」，避免刷新时覆盖已有存档 */
async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      if (window.localStorage.getItem(registryKey) !== null) return
      window.localStorage.setItem(
        registryKey,
        JSON.stringify({
          schemaVersion: 1,
          currentWorldId: worldId,
          worlds: [
            {
              worldId,
              name: 'v3 切换测试世界',
              createdAt: 1,
              updatedAt: 1,
              lastPlayedAt: 1,
              deletedAt: null,
            },
          ],
        }),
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
    { registryKey: REGISTRY_KEY, legacyKey: V2_LEGACY, worldId: WORLD_ID },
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

async function v3Snapshot(page: Page): Promise<Record<string, string | null>> {
  const entries = await page.evaluate(
    (keys) =>
      keys.map((key) => [key, window.localStorage.getItem(key)] as const),
    V3_KEYS,
  )
  return Object.fromEntries(entries)
}

test('真实旧版 App 标签页的自动保存与刷新不会覆盖或删除 v3 权威数据', async ({
  context,
  page,
}) => {
  // ---- 1. 旧版标签页 A：真实 App 创建一局并产生 v2 存档 ----
  await seedWorld(page)
  await page.goto('/')
  await startCareer(page)

  await expect
    .poll(async () => (await raw(page, V2_SAVE)) !== null, {
      timeout: 20000,
      message: '等待旧版 App 写入 v2 世界存档',
    })
    .toBe(true)
  const v2BeforeSwitch = (await raw(page, V2_SAVE)) as string

  // ---- 2. 新版标签页 B：完成 v3 持久化切换 ----
  const harness = await context.newPage()
  await harness.goto('/harness/v3-persist.html')
  await harness.waitForFunction(() => Boolean((window as any).__v3))

  const commit = await harness.evaluate(
    (worldId) => (window as any).__v3.commit(worldId, { origin: 'world-v2', now: 1000 }),
    WORLD_ID,
  )
  expect(commit.status, JSON.stringify(commit)).toBe('success')
  expect(commit.authority.migrationId).toBeTruthy()

  const v3AfterCommit = await v3Snapshot(harness)
  expect(v3AfterCommit[V3_SAVE], 'v3 主档应已写入').not.toBeNull()
  expect(v3AfterCommit[V3_AUTHORITY], '权威记录应已写入').not.toBeNull()
  expect(v3AfterCommit[V3_FREEZE], '冻结备份应已写入').not.toBeNull()
  expect(v3AfterCommit[V3_FREEZE_META], '冻结来源信息应已写入').not.toBeNull()

  const freezeBefore = v3AfterCommit[V3_FREEZE]
  const authorityBefore = v3AfterCommit[V3_AUTHORITY]
  const v3SaveBefore = v3AfterCommit[V3_SAVE]

  // ---- 3. 旧版标签页 A：休息触发真实自动保存 ----
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
  await expect
    .poll(async () => (await raw(page, V2_SAVE)) !== v2BeforeSwitch, {
      timeout: 20000,
      message: '等待旧版 App 自动保存再次写入 v2 存档',
    })
    .toBe(true)

  // ---- 4. 旧版标签页 A：刷新后用 v2 恢复（旧版行为不受影响） ----
  const v2AfterRest = (await raw(page, V2_SAVE)) as string
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect(await raw(page, V2_SAVE), '旧版刷新恢复只读取 v2 主档，且不改写它').toBe(
    v2AfterRest,
  )

  // ---- 5. 关键断言：v3 数据一字未变 ----
  const v3AfterOldTab = await v3Snapshot(harness)
  expect(v3AfterOldTab[V3_SAVE], '旧版自动保存不得覆盖 v3 主档').toBe(v3SaveBefore)
  expect(v3AfterOldTab[V3_AUTHORITY], '旧版操作不得删除或改写 v3 权威记录').toBe(
    authorityBefore,
  )
  expect(v3AfterOldTab[V3_FREEZE], '旧版操作不得覆盖冻结备份').toBe(freezeBefore)

  const authorityNow = await harness.evaluate(
    (worldId) => (window as any).__v3.authority(worldId),
    WORLD_ID,
  )
  expect(authorityNow.status).toBe('valid')
  expect(authorityNow.record.migrationId).toBe(commit.authority.migrationId)

  const loaded = await harness.evaluate(
    (worldId) => (window as any).__v3.load(worldId),
    WORLD_ID,
  )
  expect(loaded.status).toBe('v3')
  expect(loaded.schemaVersion).toBe(3)

  const freeze = await harness.evaluate(
    (worldId) => (window as any).__v3.freeze(worldId),
    WORLD_ID,
  )
  expect(freeze.status).toBe('valid')
  expect(freeze.meta.source).toBe('primary')
  expect(freeze.meta.sourceKey).toBe(V2_SAVE)

  await harness.close()
})