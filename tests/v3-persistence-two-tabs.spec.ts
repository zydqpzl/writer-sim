import { test, expect, type Page } from '@playwright/test'

/**
 * P3-B1-B4 第一批：v3 持久化切换的双标签页隔离测试
 *
 * 夹具说明：
 * - 标签页 A 加载**真实的旧版 App**（本批不接入 v3，正式 App 仍只运行 v2），
 *   由它执行真实的自动保存与刷新恢复；
 * - 标签页 B 加载 `/harness/v3-persist.html`，代表「新版」，只调用
 *   `v3Authority` 的持久化切换 / 世界入口 API；
 * - 旧版的「结算 / 清除世界」由 `/harness/v2-old-ops.html` 执行：
 *   该页面只调用正式 App 仍在使用的 v2 存档模块
 *   （writeWorldLegacy + deleteWorldSave / purgeWorld），
 *   因为旧版 UI 没有清除世界入口、结算又需要真实走到结局；
 * - 所有标签页在同一 BrowserContext 中共享 localStorage。
 *
 * 断言目标：
 * 1. 旧版标签页的自动保存与刷新恢复只会写自己的 v2 key，
 *    不会覆盖或删除 v3 主档、权威记录与冻结备份；
 * 2. 升级后旧版结算 / 清除世界不会让世界从新版入口消失，
 *    新版仍能发现、进入并读取 v3 独占遗产副本。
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
const V3_LEGACY = `freelancer-survival-world-${WORLD_ID}-legacy-v3`

const V3_KEYS = [V3_SAVE, V3_TEMP, V3_AUTHORITY, V3_FREEZE, V3_FREEZE_META]

/** 只在首次加载时播种「当前世界 + 主遗产」，避免刷新时覆盖已有存档 */
async function seedWorld(page: Page, legacyPoints = 0): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId, points }) => {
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
            totalLegacyPoints: points,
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
    {
      registryKey: REGISTRY_KEY,
      legacyKey: V2_LEGACY,
      worldId: WORLD_ID,
      points: legacyPoints,
    },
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

test('旧版结算与清除世界后，新版从正常世界入口仍可发现、进入并读取正确遗产', async ({
  context,
  page,
}) => {
  // ---- 1. 旧版 App 标签页：真实创建一局并产生 v2 存档 / 遗产 ----
  await seedWorld(page, 77)
  await page.goto('/')
  await startCareer(page)

  await expect
    .poll(async () => (await raw(page, V2_SAVE)) !== null, {
      timeout: 20000,
      message: '等待旧版 App 写入 v2 世界存档',
    })
    .toBe(true)
  const v2BeforeSwitch = (await raw(page, V2_SAVE)) as string
  const runId = (JSON.parse(v2BeforeSwitch) as { runId: string }).runId
  const v2LegacyAtMigration = (await raw(page, V2_LEGACY)) as string

  // ---- 2. 新版标签页：完成 v3 升级（遗产复制成 v3 独占副本 + 登记 v3 索引） ----
  const harness = await context.newPage()
  await harness.goto('/harness/v3-persist.html')
  await harness.waitForFunction(() => Boolean((window as any).__v3))
  const commit = await harness.evaluate(
    (worldId) => (window as any).__v3.commit(worldId, { origin: 'world-v2', now: 1000 }),
    WORLD_ID,
  )
  expect(commit.status, JSON.stringify(commit)).toBe('success')
  expect(await raw(harness, V3_LEGACY), 'v3 遗产副本应为升级时的 v2 遗产原始字节').toBe(
    v2LegacyAtMigration,
  )

  // 关闭旧版 App 标签页，避免它继续自动保存，确保后面验证的是「刷新新版」而不是旧内存状态
  await page.close()

  // ---- 3. 旧版代码路径：结算（写 v2 遗产 5 点 + 删本局 v2 存档） ----
  const oldOps = await context.newPage()
  await oldOps.goto('/harness/v2-old-ops.html')
  await oldOps.waitForFunction(() => Boolean((window as any).__v2ops))
  const settle = await oldOps.evaluate(
    (worldId) => (window as any).__v2ops.settle(worldId, 5),
    WORLD_ID,
  )
  expect(settle.legacyResult.status).toBe('success')
  expect(settle.saveResult.status).toBe('success')
  expect(
    await oldOps.evaluate((worldId) => (window as any).__v2ops.hasSave(worldId), WORLD_ID),
  ).toBe(false)
  const oldLegacy = await oldOps.evaluate(
    (worldId) => (window as any).__v2ops.legacy(worldId),
    WORLD_ID,
  )
  expect(oldLegacy.status).toBe('valid')
  expect(oldLegacy.totalLegacyPoints, '旧版确实把 v2 遗产改成 5 点').toBe(5)

  // ---- 4. 重新打开新版：世界可发现、可进入、读取 v3 遗产（不是旧版 5 点） ----
  await harness.close()
  const fresh = await context.newPage()
  await fresh.goto('/harness/v3-persist.html')
  await fresh.waitForFunction(() => Boolean((window as any).__v3))

  const listed = await fresh.evaluate(() => (window as any).__v3.list())
  const entry = listed.items.find((item: { worldId: string }) => item.worldId === WORLD_ID)
  expect(entry, '新版世界入口应能发现该世界').toBeTruthy()
  expect(entry.source).toBe('v3')

  const loaded = await fresh.evaluate(
    (worldId) => (window as any).__v3.loadWorld(worldId),
    entry.worldId,
  )
  expect(loaded.status, JSON.stringify(loaded)).toBe('v3')
  expect(loaded.runId).toBe(runId)
  expect(loaded.legacyPoints).toBe(77)

  // ---- 5. 旧版代码路径：清除世界（删 v2 存档 / 遗产 / 旧版索引条目） ----
  const purge = await oldOps.evaluate(
    (worldId) => (window as any).__v2ops.purge(worldId),
    WORLD_ID,
  )
  expect(purge.ok, JSON.stringify(purge)).toBe(true)
  const registryRaw = (await raw(oldOps, REGISTRY_KEY)) as string
  expect(
    (JSON.parse(registryRaw) as { worlds: Array<{ worldId: string }> }).worlds.some(
      (item) => item.worldId === WORLD_ID,
    ),
    '旧版索引中已删除该世界',
  ).toBe(false)

  // ---- 6. 再次刷新新版：仍可发现、可进入、遗产仍是 v3 副本的 77 点 ----
  await fresh.reload()
  await fresh.waitForFunction(() => Boolean((window as any).__v3))
  const listedAfterPurge = await fresh.evaluate(() => (window as any).__v3.list())
  const entryAfterPurge = listedAfterPurge.items.find(
    (item: { worldId: string }) => item.worldId === WORLD_ID,
  )
  expect(entryAfterPurge, '清除世界后新版入口仍应发现该世界').toBeTruthy()
  expect(entryAfterPurge.source).toBe('v3')

  const loadedAfterPurge = await fresh.evaluate(
    (worldId) => (window as any).__v3.loadWorld(worldId),
    entryAfterPurge.worldId,
  )
  expect(loadedAfterPurge.status, JSON.stringify(loadedAfterPurge)).toBe('v3')
  expect(loadedAfterPurge.runId).toBe(runId)
  expect(loadedAfterPurge.legacyPoints).toBe(77)

  await fresh.close()
  await oldOps.close()
})

test('真实双标签页：A 暂停时仍持有 Web Locks 排他锁，B 被拒绝；A 关闭后 B 可重试', async ({
  context,
}) => {
  const worldA = 'pw-lock-a'
  const worldB = 'pw-lock-b'

  // 用真实 v2 存储模块播种两个世界（索引 + v2 存档 + 遗产）
  const oldOps = await context.newPage()
  await oldOps.goto('/harness/v2-old-ops.html')
  await oldOps.waitForFunction(() => Boolean((window as any).__v2ops))
  const seeded = await oldOps.evaluate(
    (worlds) => (window as any).__v2ops.seedWorlds(worlds),
    [
      { worldId: worldA, name: '锁测试世界 A' },
      { worldId: worldB, name: '锁测试世界 B' },
    ],
  )
  expect(seeded.registryResult.status).toBe('success')
  expect(seeded.written.every((item: { status: string }) => item.status === 'success')).toBe(true)

  const pageA = await context.newPage()
  const pageB = await context.newPage()
  await pageA.goto('/harness/v3-persist.html')
  await pageB.goto('/harness/v3-persist.html')
  await pageA.waitForFunction(() => Boolean((window as any).__v3))
  await pageB.waitForFunction(() => Boolean((window as any).__v3))

  // A 暂停并持有唯一的 v3 持久化排他锁
  expect(await pageA.evaluate(() => (window as any).__v3.hold())).toBe(true)

  // B 的升级被明确拒绝，且没有写入权威记录
  const denied = await pageB.evaluate(
    (worldId) => (window as any).__v3.commit(worldId, { now: 100, migrationId: 'pw-b-1' }),
    worldB,
  )
  expect(denied.status, JSON.stringify(denied)).toBe('blocked')
  expect(denied.reason).toBe('lock_held')
  const authorityBWhileHeld = await pageB.evaluate(
    (worldId) => (window as any).__v3.authority(worldId),
    worldB,
  )
  expect(authorityBWhileHeld.status).toBe('empty')

  // A 释放后 B 重试成功
  await pageA.evaluate(() => (window as any).__v3.release())
  const committedB = await pageB.evaluate(
    (worldId) => (window as any).__v3.commit(worldId, { now: 110, migrationId: 'pw-b-2' }),
    worldB,
  )
  expect(committedB.status, JSON.stringify(committedB)).toBe('success')

  // A 升级另一个世界：共享索引登记串行，两个世界都保留且不串档
  const committedA = await pageA.evaluate(
    (worldId) => (window as any).__v3.commit(worldId, { now: 120, migrationId: 'pw-a-1' }),
    worldA,
  )
  expect(committedA.status, JSON.stringify(committedA)).toBe('success')

  const indexAfter = await pageB.evaluate(() => (window as any).__v3.index())
  expect(indexAfter.status).toBe('valid')
  const indexedIds = indexAfter.index.worlds.map((entry: { worldId: string }) => entry.worldId)
  expect(indexedIds).toContain(worldA)
  expect(indexedIds).toContain(worldB)

  const loadedA = await pageB.evaluate(
    (worldId) => (window as any).__v3.loadWorld(worldId),
    worldA,
  )
  const loadedB = await pageB.evaluate(
    (worldId) => (window as any).__v3.loadWorld(worldId),
    worldB,
  )
  expect(loadedA.status).toBe('v3')
  expect(loadedA.runId).toBe(`run-${worldA}`)
  expect(loadedB.status).toBe('v3')
  expect(loadedB.runId).toBe(`run-${worldB}`)

  // A 再次持锁后直接关闭页面：浏览器释放 Web Lock，B 可重试回退
  expect(await pageA.evaluate(() => (window as any).__v3.hold())).toBe(true)
  await pageA.close()

  await expect
    .poll(
      async () => {
        const result = await pageB.evaluate(
          (worldId) => (window as any).__v3.restoreV2(worldId),
          worldB,
        )
        return result.status
      },
      { timeout: 15000, message: 'A 页面关闭后浏览器应释放排他锁，B 可重试回退' },
    )
    .toBe('restored')

  const authorityAfterRestore = await pageB.evaluate(
    (worldId) => (window as any).__v3.authority(worldId),
    worldB,
  )
  expect(authorityAfterRestore.status).toBe('empty')

  // Web Locks 不写入 localStorage：不存在任何锁 key
  const allRaw = await pageB.evaluate(() => (window as any).__v3.rawAll())
  expect(Object.keys(allRaw).some((key) => key.endsWith('-save-v3-lock'))).toBe(false)

  await pageB.close()
  await oldOps.close()
})