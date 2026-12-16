import { test, expect, type Page } from '@playwright/test'

/**
 * P3-B1-B4 收口批：保存 / 生命周期一致性故障用例（真实浏览器 + 真实启动入口）
 *
 * 故障注入方式：
 * - 在每个页面脚本执行前给 `Storage.prototype.setItem` 打补丁，
 *   只有 `window.__saveFault.armed === true` 时对指定 key 抛错一次；
 * - 补丁由正式 App 的保存 / 遗产提交代码路径自然捕获，
 *   因此失败发生的位置与线上写入失败完全一致（不是手写存档结构）。
 *
 * 每个用例都用 `page.reload()` 走真实启动解析，验证刷新后的结果；
 * 不使用页面内残留状态作为结论。
 */

const INDEX_V3 = 'freelancer-survival-worlds-v3'
const REGISTRY_V1 = 'freelancer-survival-worlds-v1'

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

function keysOf(worldId: string) {
  const base = `freelancer-survival-world-${worldId}`
  return {
    v2Save: `${base}-save-v1`,
    v3Save: `${base}-save-v3`,
    v3Prev: `${base}-save-v3.prev`,
    v3Authority: `${base}-save-v3-authority`,
    v3Legacy: `${base}-legacy-v3`,
    v3LegacyPrev: `${base}-legacy-v3.prev`,
  }
}

/* ============================================================
 * 故障注入（真实 localStorage 写入失败）
 * ============================================================ */

/** 安装可开关的写入故障补丁：只影响以 keySuffix 结尾的 key，且只抛错一次 */
async function installSaveFault(page: Page, keySuffix: string): Promise<void> {
  await page.addInitScript((suffix) => {
    const state = { armed: false, suffix }
    ;(window as unknown as { __saveFault: typeof state }).__saveFault = state
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key: string, value: string) {
      if (state.armed && key.endsWith(state.suffix)) {
        state.armed = false
        throw new Error(`注入写入失败：${key}`)
      }
      return original.call(this, key, value)
    }
  }, keySuffix)
}

async function armSaveFault(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __saveFault: { armed: boolean } }).__saveFault.armed = true
  })
}

/* ============================================================
 * 通用夹具
 * ============================================================ */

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

interface Authority {
  saveRevision: number
  saveChecksum: string | null
  saveRunId: string | null
}

async function readAuthority(page: Page, worldId: string): Promise<Authority | null> {
  const text = await raw(page, keysOf(worldId).v3Authority)
  if (text === null) return null
  return JSON.parse(text) as Authority
}

async function currentWorldIdFromIndex(page: Page): Promise<string> {
  const text = await raw(page, INDEX_V3)
  if (text === null) throw new Error('v3 世界索引不存在')
  const index = JSON.parse(text) as {
    currentWorldId?: string | null
    worlds: { worldId: string }[]
  }
  const id = index.currentWorldId ?? index.worlds[index.worlds.length - 1]?.worldId
  if (!id) throw new Error('v3 世界索引没有世界')
  return id
}

/** 真实点击一次「摆烂 / 休息」（只产生一次自动保存请求） */
async function clickRest(page: Page): Promise<void> {
  await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click({ timeout: 15000 })
}

async function passDays(page: Page, days: number): Promise<void> {
  for (let d = 0; d < days; d++) {
    for (let slot = 0; slot < 3; slot++) {
      await clickRest(page)
      await page
        .getByRole('button', { name: /进入(上午|下午|晚上)|结束今日/ })
        .click({ timeout: 15000 })
    }
  }
}

async function openWorldSelect(page: Page): Promise<void> {
  await page.getByRole('button', { name: /切换世界/ }).click()
  await page
    .getByRole('dialog')
    .filter({ hasText: '选择世界' })
    .waitFor({ state: 'visible', timeout: 10000 })
}

async function createV3World(page: Page, name: string): Promise<string> {
  await page.goto('/')
  await page.getByText('暂无可用世界').waitFor({ state: 'visible', timeout: 20000 })
  await page.getByPlaceholder('例如：第一世界').fill(name)
  await page.getByRole('button', { name: '创建 v3 世界' }).click()
  await startCareer(page)
  return currentWorldIdFromIndex(page)
}

/* ============================================================
 * 1. 升级（revision 0）→ 首份保存权威写入失败 → 刷新恢复 → 手动重试成功
 * ============================================================ */
test('升级后首份保存的权威写入失败：刷新恢复到已提交进度，解除故障后手动重试成功', async ({
  page,
}) => {
  const worldId = 'world-fault-upgrade'
  const keys = keysOf(worldId)
  await installSaveFault(page, '-save-v3-authority')
  await seedV2World(page, worldId, '故障恢复世界')

  await page.goto('/')
  await startCareer(page)
  await passDays(page, 1)
  await expect
    .poll(async () => {
      const text = await raw(page, keys.v2Save)
      return text === null ? null : JSON.parse(text).state.day
    }, { timeout: 20000 })
    .toBe(2)

  // 升级到 v3：revision 0，尚未产生任何 v3 提交
  await openWorldSelect(page)
  await page.getByRole('button', { name: '升级到 v3' }).click()
  await page.getByRole('button', { name: '确认升级' }).click()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? -1, {
      timeout: 30000,
    })
    .toBe(0)
  const committedRaw = await raw(page, keys.v3Save)
  expect(committedRaw).not.toBeNull()

  // 首份保存的权威写入被注入失败
  await armSaveFault(page)
  await clickRest(page)
  await page
    .getByText(/v3 保存失败（authority_write）/)
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
  const afterFail = await readAuthority(page, worldId)
  expect(afterFail?.saveRevision).toBe(0)
  // 未提交的主档已经写入，但权威记录仍是旧校验和（可恢复一致性）
  expect(await raw(page, keys.v3Prev)).toBe(committedRaw)

  // 刷新：真实启动解析从上一版恢复已提交进度
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('已完成本时段')).toHaveCount(0)
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(0)

  // 解除故障（故障只抛一次）+ 再次触发失败后手动重试
  await armSaveFault(page)
  await clickRest(page)
  await page
    .getByText(/v3 保存失败（authority_write）/)
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
  await page.getByRole('button', { name: '重试保存' }).click()
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? -1, {
      timeout: 30000,
    })
    .toBe(1)
  await expect(page.getByRole('button', { name: '重试保存' })).toHaveCount(0)

  // 刷新后仍是这次手动重试的结果
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(1)
  await expect(page.getByText('已完成本时段')).toHaveCount(1)
})

/* ============================================================
 * 2. 新建 v3 世界：首份存档成功后的下一次提交失败
 * ============================================================ */
test('新建 v3 世界首份存档成功后的下一次提交失败：刷新恢复到首份提交并可继续保存', async ({
  page,
}) => {
  await installSaveFault(page, '-save-v3-authority')
  const worldId = await createV3World(page, '新世界故障恢复')
  const keys = keysOf(worldId)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, {
      timeout: 30000,
    })
    .toBeGreaterThan(0)
  const revisionBefore = (await readAuthority(page, worldId))?.saveRevision ?? 0
  const committedRaw = await raw(page, keys.v3Save)

  await armSaveFault(page)
  await clickRest(page)
  await page
    .getByText(/v3 保存失败（authority_write）/)
    .first()
    .waitFor({ state: 'visible', timeout: 20000 })
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(revisionBefore)
  expect(await raw(page, keys.v3Prev)).toBe(committedRaw)

  // 刷新：回到首份已提交存档（本时段未行动）
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('已完成本时段')).toHaveCount(0)
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(revisionBefore)

  // 继续操作：下一次提交成功，提交版本推进
  await clickRest(page)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? -1, {
      timeout: 30000,
    })
    .toBe(revisionBefore + 1)
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByText('已完成本时段')).toHaveCount(1)
})

/* ============================================================
 * 3. 结算：遗产写入后、权威提交前失败 → 刷新后从已提交人生档与遗产恢复
 * ============================================================ */
test('结算时遗产提交点写入失败：刷新后从已提交的人生档与遗产恢复并可再次结算', async ({
  page,
  context,
}) => {
  await installSaveFault(page, '-save-v3-authority')
  const worldId = await createV3World(page, '结算故障恢复')
  const keys = keysOf(worldId)
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, {
      timeout: 30000,
    })
    .toBeGreaterThan(0)
  const committedLegacy = await raw(page, keys.v3Legacy)

  // 用真实提交协议构造「已达成结局」的存档（模拟玩到结局）
  const harness = await context.newPage()
  await harness.goto('/harness/v3-persist.html')
  await harness.waitForFunction(() => document.body.dataset.ready === '1')
  const injected = await harness.evaluate(async (wid) => {
    const api = (window as unknown as { __v3: any }).__v3
    const loaded = api.loadSave(wid)
    if (loaded.status !== 'ok') return { status: 'load_failed' }
    const save = loaded.save
    save.endingId = 'BURNOUT_FAIL'
    return api.commitSave(wid, save, loaded.revision, loaded.runId)
  }, worldId)
  expect(injected.status).toBe('success')
  await harness.close()

  await page.reload()
  const endingDialog = page.getByRole('dialog').filter({ hasText: '确认遗产，进入下一局' })
  await endingDialog.waitFor({ state: 'visible', timeout: 20000 })
  const revisionBefore = (await readAuthority(page, worldId))?.saveRevision ?? 0

  // 结算：遗产副本写入后、权威记录提交前失败
  await armSaveFault(page)
  await page.getByRole('button', { name: /确认遗产，进入下一局/ }).click()
  await page.getByText(/保存失败：/).first().waitFor({ state: 'visible', timeout: 20000 })
  // 遗产副本已写入但未提交：已提交的那一份被原样保留为上一版，权威记录未推进
  expect(await raw(page, keys.v3LegacyPrev)).toBe(committedLegacy)
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(revisionBefore)
  expect((await readAuthority(page, worldId))?.saveChecksum).not.toBeNull()

  // 刷新：启动解析必须成功（不阻断），并从上一份已提交遗产恢复
  await page.reload()
  await endingDialog.waitFor({ state: 'visible', timeout: 20000 })
  await expect(page.getByRole('heading', { name: 'v3 世界数据异常' })).toHaveCount(0)

  const verify = await context.newPage()
  await verify.goto('/harness/v3-persist.html')
  await verify.waitForFunction(() => document.body.dataset.ready === '1')
  const recovered = await verify.evaluate((wid) => {
    const api = (window as unknown as { __v3: any }).__v3
    return { legacy: api.legacy(wid), save: api.loadSave(wid) }
  }, worldId)
  expect(recovered.legacy.status).toBe('ok')
  expect(recovered.legacy.profile.totalRuns).toBe(0)
  expect(recovered.legacy.profile.settledRunIds).toEqual([])
  expect(recovered.save.status).toBe('ok')
  await verify.close()

  // 不依赖刚才被中断的结算界面：刷新后重新结算成功，回响只发放一次
  await page.getByRole('button', { name: /确认遗产，进入下一局/ }).click()
  await careerDialog(page).waitFor({ state: 'visible', timeout: 30000 })
  await expect
    .poll(async () => {
      const text = await raw(page, keys.v3Legacy)
      return text === null ? 0 : JSON.parse(text).profile.totalRuns
    }, { timeout: 20000 })
    .toBe(1)
  const legacyAfterSettle = JSON.parse((await raw(page, keys.v3Legacy)) as string)
  expect(legacyAfterSettle.profile.settledRunIds.length).toBe(1)
  expect(legacyAfterSettle.profile.totalLegacyPoints).toBeGreaterThan(0)
  const authorityAfterSettle = await readAuthority(page, worldId)
  expect(authorityAfterSettle?.saveChecksum).toBeNull()
  expect(authorityAfterSettle?.saveRunId).toBeNull()

  // 刷新后仍是同一份结算结果（没有重复发放）
  await page.reload()
  await careerDialog(page).waitFor({ state: 'visible', timeout: 20000 })
  const legacyAfterReload = JSON.parse((await raw(page, keys.v3Legacy)) as string)
  expect(legacyAfterReload.profile.totalRuns).toBe(1)
  expect(legacyAfterReload.profile.totalLegacyPoints).toBe(
    legacyAfterSettle.profile.totalLegacyPoints,
  )
})

/* ============================================================
 * 4. 双标签页：A 保存新进度后，B 的过时重开 / 结算在第一次写入前失败
 * ============================================================ */
test('过时重开与结算被拒绝：第一次写入前失败，人生档 / 遗产 / 权威记录字节不变', async ({
  page,
  context,
}) => {
  const worldId = await createV3World(page, '过时操作世界')
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, {
      timeout: 30000,
    })
    .toBeGreaterThan(0)

  // B 在 A 继续推进之前读取基线（随后会变成过时快照）
  const stale = await context.newPage()
  await stale.goto('/harness/v3-persist.html')
  await stale.waitForFunction(() => document.body.dataset.ready === '1')
  const staleBase = await stale.evaluate((wid) => {
    const api = (window as unknown as { __v3: any }).__v3
    const authority = api.authority(wid)
    return {
      revision: authority.record.saveRevision as number,
      runId: authority.record.saveRunId as string | null,
      rawAll: api.rawAll() as Record<string, string>,
    }
  }, worldId)
  expect(staleBase.runId).not.toBeNull()

  // A 保存了新进度
  await passDays(page, 1)
  await expect
    .poll(async () => (await readAuthority(page, worldId))?.saveRevision ?? 0, {
      timeout: 30000,
    })
    .toBeGreaterThan(staleBase.revision)
  const afterA = await stale.evaluate(() => {
    const api = (window as unknown as { __v3: any }).__v3
    return api.rawAll() as Record<string, string>
  }, worldId)

  // B 用过期基线重开 / 结算：都必须返回 stale，且不产生任何写入
  const ops = await stale.evaluate(
    async ({ wid, revision, runId }) => {
      const api = (window as unknown as { __v3: any }).__v3
      const legacy = {
        totalLegacyPoints: 999,
        unlockedEndingIds: [],
        unlockedIdentityIds: ['default'],
        keptCardIds: ['card-x'],
        unlockedMemes: [],
        unlockedAchievementIds: [],
        totalRuns: 1,
        settledRunIds: [String(runId)],
      }
      const restart = await api.restartRun(wid, revision, runId, legacy)
      const settle = await api.settleRun(wid, revision, runId, legacy)
      return { restart, settle, rawAll: api.rawAll() as Record<string, string> }
    },
    { wid: worldId, revision: staleBase.revision, runId: staleBase.runId },
  )
  expect(ops.restart.status).toBe('stale')
  expect(ops.settle.status).toBe('stale')
  // 人生档、遗产、权威记录、备份字节全部不变
  expect(ops.rawAll).toEqual(afterA)
  expect(await raw(stale, keysOf(worldId).v3Legacy)).toBeTruthy()

  await stale.close()

  // A 的进度仍然正确：刷新后仍是 A 保存的那一版
  const revisionAfterA = (await readAuthority(page, worldId))?.saveRevision ?? 0
  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 20000 })
  expect((await readAuthority(page, worldId))?.saveRevision).toBe(revisionAfterA)
})