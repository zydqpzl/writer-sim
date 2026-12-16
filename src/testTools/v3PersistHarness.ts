/**
 * P3-B1-B4 第一批：v3 持久化双标签页测试入口（仅测试）
 *
 * 该页面代表「新版」：只调用 `v3Authority` 的持久化切换 API，
 * 不加载正式 App。双标签页测试中的另一个标签页是真实的旧版 App（v2）。
 *
 * 正式 App 未接入本模块；本文件不参与生产构建（Vite 只以 index.html 为入口）。
 */

import {
  commitV3,
  loadAuthoritativeSave,
  readV2Freeze,
  readV3Authority,
  restoreV2Backup,
} from '../save/v3Authority'
import type { V3CommitOptions } from '../save/v3Authority'
import { worldSaveKeys, worldSaveKeysV3 } from '../save/saveKeys'

interface HarnessApi {
  commit: (worldId: string, options?: V3CommitOptions) => unknown
  load: (worldId: string) => unknown
  authority: (worldId: string) => unknown
  freeze: (worldId: string) => unknown
  keys: (worldId: string) => unknown
  rawAll: () => Record<string, string>
  restoreV2: (worldId: string) => unknown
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
}

;(window as unknown as { __v3?: HarnessApi }).__v3 = api
document.body.dataset.ready = '1'