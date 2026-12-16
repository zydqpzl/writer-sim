/**
 * P3-B1-B4 第一批：v3 持久化双标签页测试入口（仅测试）
 *
 * 该页面代表「新版」：只调用 `v3Authority` 的持久化切换 API，
 * 不加载正式 App。双标签页测试中的另一个标签页是真实的旧版 App（v2）
 * 或同一 harness 的第二个页面。
 *
 * 正式 App 未接入本模块；本文件不参与生产构建。
 */

import {
  commitV3,
  listAuthoritativeWorlds,
  loadAuthoritativeSave,
  loadAuthoritativeWorld,
  readV2Freeze,
  readV2FreezeRetry,
  readV3Authority,
  readWorldIndexV3,
  restoreV2Backup,
  withV3PersistenceLock,
} from '../save/v3Authority'
import type { V3CommitOptions } from '../save/v3Authority'
import { worldSaveKeys, worldSaveKeysV3 } from '../save/saveKeys'
import { commitV3Save, clearV3Save, readV3Legacy, readV3Save, writeV3Legacy } from '../save/v3SaveCommit'
import type { GameSaveV3 } from '../save/saveTypesV3'
import type { LegacyProfile } from '../data/legacy'

let holdRelease: (() => void) | null = null

interface HarnessApi {
  commit: (worldId: string, options?: V3CommitOptions) => unknown
  load: (worldId: string) => unknown
  authority: (worldId: string) => unknown
  freeze: (worldId: string) => unknown
  keys: (worldId: string) => unknown
  rawAll: () => Record<string, string>
  restoreV2: (worldId: string) => unknown
  /** 正常世界入口：先发现 */
  list: () => unknown
  /** 正常世界入口：再进入（只返回摘要，避免跨进程传输整份存档） */
  loadWorld: (worldId: string) => unknown
  /** v3 世界索引快照 */
  index: () => unknown
  /** 重试冻结基线 */
  retryFreeze: (worldId: string) => unknown
  /**
   * 测试用：取得唯一的 v3 持久化排他锁并暂停，直到 release()。
   * 返回 true 表示已持锁；false 表示锁已被其他标签页持有。
   */
  hold: () => Promise<boolean>
  /** 测试用：释放 hold() 持有的锁 */
  release: () => void
  /** 读取 v3 当前存局（含完整存档，便于测试构造结局等状态） */
  loadSave: (worldId: string) => unknown
  /** 提交一版 v3 存档（真实提交协议：锁内校验 worldId/runId/提交版本） */
  commitSave: (
    worldId: string,
    save: GameSaveV3,
    baseRevision: number,
    baseRunId: string | null,
  ) => unknown
  /** 清档（提交「无进行中存局」） */
  clearSave: (worldId: string, baseRevision: number) => unknown
  /** 写入 v3 独占遗产 */
  writeLegacy: (worldId: string, profile: LegacyProfile) => unknown
  /** 读取 v3 独占遗产 */
  legacy: (worldId: string) => unknown
}

const api: HarnessApi = {
  commit: (worldId, options) => commitV3(worldId, options ?? {}),
  load: (worldId) => {
    const result = loadAuthoritativeSave(worldId)
    if (result.status !== 'v3') return result
    return {
      status: 'v3',
      runId: result.save.runId,
      day: result.save.state.day,
      schemaVersion: result.save.schemaVersion,
      migrationId: result.authority.migrationId,
    }
  },
  authority: (worldId) => {
    const result = readV3Authority(worldId)
    if (result.status !== 'valid') return result
    return { status: 'valid', record: result.record }
  },
  freeze: (worldId) => {
    const result = readV2Freeze(worldId)
    if (result.status !== 'valid') return result
    return { status: 'valid', meta: result.meta, bytes: result.raw.length }
  },
  keys: (worldId) => ({
    v2: worldSaveKeys(worldId),
    v3: worldSaveKeysV3(worldId),
  }),
  rawAll: () => {
    const out: Record<string, string> = {}
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key === null) continue
      const raw = window.localStorage.getItem(key)
      out[key] = raw === null ? '<null>' : raw
    }
    return out
  },
  restoreV2: (worldId) => restoreV2Backup(worldId),
  list: () => listAuthoritativeWorlds(),
  index: () => readWorldIndexV3(),
  retryFreeze: (worldId) => {
    const result = readV2FreezeRetry(worldId)
    if (result.status !== 'valid') return result
    return { status: 'valid', meta: result.meta, bytes: result.raw.length }
  },
  loadWorld: (worldId) => {
    const result = loadAuthoritativeWorld(worldId)
    if (result.status === 'v3') {
      return {
        status: 'v3',
        worldId: result.worldId,
        runId: result.save.runId,
        day: result.save.state.day,
        legacyPoints: result.legacy ? result.legacy.totalLegacyPoints : null,
      }
    }
    if (result.status === 'v2') {
      return {
        status: 'v2',
        worldId: result.worldId,
        runId: result.save.runId,
        day: result.save.state.day,
        legacyPoints: result.legacy ? result.legacy.totalLegacyPoints : null,
      }
    }
    return result
  },
  hold: () => {
    let resolveStarted!: (held: boolean) => void
    const started = new Promise<boolean>((resolve) => {
      resolveStarted = resolve
    })
    const gate = new Promise<void>((resolve) => {
      holdRelease = resolve
    })
    void withV3PersistenceLock(async () => {
      resolveStarted(true)
      await gate
    }).then((result) => {
      if (!result.ok) resolveStarted(false)
    })
    return started
  },
  release: () => {
    holdRelease?.()
    holdRelease = null
  },
  loadSave: (worldId) => {
    const result = readV3Save(worldId)
    if (result.status !== 'ok') return result
    return {
      status: 'ok',
      revision: result.revision,
      runId: result.runId,
      day: result.save.state.day,
      endingId: result.save.endingId,
      save: result.save,
    }
  },
  commitSave: (worldId, save, baseRevision, baseRunId) =>
    commitV3Save(worldId, save, {
      baseRevision,
      baseRunId,
      runId: save.runId,
    }),
  clearSave: (worldId, baseRevision) => clearV3Save(worldId, baseRevision),
  writeLegacy: (worldId, profile) => writeV3Legacy(worldId, profile),
  legacy: (worldId) => {
    const result = readV3Legacy(worldId)
    if (result.status !== 'ok') return result
    return { status: 'ok', checksum: result.checksum, profile: result.profile }
  },
}

;(window as unknown as { __v3?: HarnessApi }).__v3 = api
document.body.dataset.ready = '1'