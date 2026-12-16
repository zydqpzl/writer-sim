/**
 * P3-B1-B4 第一批：旧版（v2）存储操作入口（仅测试）
 *
 * 正式 App 仍只运行 v2，因此旧版标签页的「结算」「清除世界」以及
 * 「新建世界」对应的存储操作就是本文件调用的这些 v2 API：
 * - 结算：写本世界遗产（settleLegacy 的存储结果）+ 删除本局存档；
 * - 清除世界：purgeWorld（删 v2 存档 / 遗产 / 旧版索引条目）；
 * - 新建世界：写世界索引 + v2 存档 + 遗产（用于双标签页并发测试夹具）。
 *
 * 旧版 App 的 UI 没有直接暴露「清除世界」，结算又需要真实走到结局，
 * 因此用同一套 v2 存档模块在本页面执行旧版代码路径，代替 UI 操作。
 * 本文件不参与生产构建。
 */

import {
  deleteWorldSave,
  hasWorldSave,
  loadWorldLegacy,
  purgeWorld,
  saveWorldRegistry,
  writeWorldLegacy,
  writeWorldSave,
} from '../save'
import { buildNewRunSnapshot } from '../save/newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'

interface OldOpsApi {
  /** 旧版结算：写遗产（指定遗产点数）+ 删除本局存档 */
  settle: (worldId: string, legacyPoints: number) => unknown
  /** 旧版清除世界 */
  purge: (worldId: string) => unknown
  legacy: (worldId: string) => unknown
  hasSave: (worldId: string) => boolean
  raw: (key: string) => string | null
  /** 测试夹具：按旧版规则创建多个世界（索引 + v2 存档 + 遗产） */
  seedWorlds: (worlds: Array<{ worldId: string; name: string }>) => unknown
}

const api: OldOpsApi = {
  settle: (worldId, legacyPoints) => {
    const profile = createDefaultLegacyProfile()
    profile.totalLegacyPoints = legacyPoints
    const legacyResult = writeWorldLegacy(worldId, profile)
    const saveResult = deleteWorldSave(worldId)
    return { legacyResult, saveResult }
  },
  purge: (worldId) => purgeWorld(worldId),
  legacy: (worldId) => {
    const result = loadWorldLegacy(worldId)
    if (result.status !== 'valid') return result
    return { status: 'valid', totalLegacyPoints: result.profile.totalLegacyPoints }
  },
  hasSave: (worldId) => hasWorldSave(worldId),
  raw: (key) => window.localStorage.getItem(key),
  seedWorlds: (worlds) => {
    const registry = {
      schemaVersion: 1 as const,
      currentWorldId: worlds.length > 0 ? worlds[0].worldId : null,
      worlds: worlds.map((world) => ({
        worldId: world.worldId,
        name: world.name,
        createdAt: 1,
        updatedAt: 1,
        lastPlayedAt: 1,
        deletedAt: null,
      })),
    }
    const registryResult = saveWorldRegistry(registry)
    const written: Array<{ worldId: string; runId: string; status: string }> = []
    for (const world of worlds) {
      const { save } = buildNewRunSnapshot(
        createDefaultLegacyProfile(),
        { profession: 'WRITER' },
        20261216,
      )
      save.runId = `run-${world.worldId}`
      save.state = { ...save.state, day: 1 }
      const result = writeWorldSave(world.worldId, save)
      writeWorldLegacy(world.worldId, createDefaultLegacyProfile())
      written.push({ worldId: world.worldId, runId: save.runId, status: result.status })
    }
    return { registryResult, written }
  },
}

;(window as unknown as { __v2ops?: OldOpsApi }).__v2ops = api
document.body.dataset.ready = '1'