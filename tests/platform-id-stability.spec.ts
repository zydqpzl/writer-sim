import { test, expect, type Page } from '@playwright/test'

const WORLD_ID = 'world-e2e-platform-id'
const REGISTRY_KEY = 'freelancer-survival-worlds-v1'
const LEGACY_KEY = `freelancer-survival-world-${WORLD_ID}-legacy-v1`
const SAVE_KEY = `freelancer-survival-world-${WORLD_ID}-save-v1`
const TEMP_SAVE_KEY = `${SAVE_KEY}.tmp`

interface PlatformIdSave {
  schemaVersion: number
  state: {
    day: number
    platformEcosystem: {
      npcs: Array<{ id: string; status: string; [key: string]: unknown }>
      leaderboards: unknown[]
      rumors: Array<{ id: string }>
      interactions: Array<{ id: string }>
      memeTrends: unknown[]
    }
    [key: string]: unknown
  }
  [key: string]: unknown
}

async function seedWorld(page: Page): Promise<void> {
  await page.addInitScript(
    ({ registryKey, legacyKey, worldId }) => {
      const meta = {
        worldId,
        name: 'E2E 实体 ID 测试世界',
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

async function readSave(page: Page): Promise<PlatformIdSave | null> {
  const raw = await page.evaluate((key) => window.localStorage.getItem(key), SAVE_KEY)
  return raw ? (JSON.parse(raw) as PlatformIdSave) : null
}

async function waitForSave(
  page: Page,
  predicate: (save: PlatformIdSave) => boolean,
): Promise<PlatformIdSave> {
  await expect
    .poll(async () => {
      const save = await readSave(page)
      return save ? predicate(save) : false
    }, { timeout: 15000 })
    .toBe(true)
  const save = await readSave(page)
  if (!save) throw new Error('存档条件满足后读取失败')
  return save
}

async function startWriterRun(page: Page): Promise<void> {
  await page.goto('/')
  const careerDialog = page.getByRole('dialog').filter({ hasText: '选择你的自由职业路线' })
  await careerDialog.waitFor({ state: 'visible', timeout: 15000 })
  await careerDialog.getByRole('button', { name: '选择此路线' }).click()
  await careerDialog.waitFor({ state: 'hidden', timeout: 10000 })
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
}

async function advanceOneDay(page: Page): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await page.getByRole('button', { name: /摆烂\s*\/\s*休息/ }).click()
    await page
      .getByRole('button', { name: /结束今日|进入下午|进入晚上/ })
      .click()
  }
}

test('P3-B1-A D16：真实 page.reload() 后补位 NPC 不重复', async ({ page }) => {
  await seedWorld(page)
  await startWriterRun(page)
  const initial = await waitForSave(
    page,
    (save) => save.state.day === 1 && save.state.platformEcosystem.npcs.length === 20,
  )
  expect(new Set(initial.state.platformEcosystem.npcs.map((npc) => npc.id)).size).toBe(20)

  await page.evaluate(
    ({ saveKey, tempSaveKey }) => {
      const save = JSON.parse(window.localStorage.getItem(saveKey)!) as PlatformIdSave
      save.state.platformEcosystem.npcs = save.state.platformEcosystem.npcs.map(
        (npc, index) => ({
          ...npc,
          id: `npc_${index + 1}`,
          status: index === 0 ? 'ABANDONED' : 'ACTIVE',
        }),
      )
      save.state.platformEcosystem.leaderboards = []
      save.state.platformEcosystem.rumors = []
      save.state.platformEcosystem.interactions = []
      window.localStorage.setItem(saveKey, JSON.stringify(save))
      window.localStorage.removeItem(tempSaveKey)
    },
    { saveKey: SAVE_KEY, tempSaveKey: TEMP_SAVE_KEY },
  )

  await page.reload()
  await page.getByText('今日行动').waitFor({ state: 'visible', timeout: 15000 })
  const restored = await waitForSave(page, (save) => save.state.day === 1)
  expect(restored.schemaVersion).toBe(2)
  expect(restored.state.platformEcosystem.npcs[0].status).toBe('ABANDONED')

  await advanceOneDay(page)
  const advanced = await waitForSave(page, (save) => save.state.day === 2)
  const npcs = advanced.state.platformEcosystem.npcs
  const oldIds = new Set(Array.from({ length: 20 }, (_, index) => `npc_${index + 1}`))
  const addedIds = npcs.map((npc) => npc.id).filter((id) => !oldIds.has(id))

  expect(npcs.length).toBeGreaterThanOrEqual(21)
  expect(new Set(npcs.map((npc) => npc.id)).size).toBe(npcs.length)
  expect(addedIds.length).toBeGreaterThanOrEqual(1)
  for (const id of addedIds) {
    expect(id).toMatch(/^npc_[1-9]\d*$/)
    expect(BigInt(id.slice(4))).toBeGreaterThan(20n)
  }
  for (const id of oldIds) {
    expect(npcs.some((npc) => npc.id === id)).toBe(true)
  }
})
