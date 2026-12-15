/**
 * v3 候选存档类型
 *
 * 当前正式存档版本常量仍为 LEGACY=1 / SAVE=2（见 saveTypes.ts）。
 * 本模块只定义「候选 v3」存档形状，不参与正式读写链，
 * 也不改变 isSchemaVersionCompatible 的结果。
 */

import type { GameState } from '../types/game'
import type { PlatformEcosystemStateV3 } from '../types/platformV3'
import type { GameSave } from './saveTypes'

/** v3 候选存档版本号（不是正式 SAVE_SCHEMA_VERSION） */
export const CANDIDATE_V3_SCHEMA_VERSION = 3 as const

/** v3 GameState：仅把平台生态替换为作者/作品拆分结构，其余字段与 v2 完全一致 */
export type GameStateV3 = Omit<GameState, 'platformEcosystem'> & {
  platformEcosystem: PlatformEcosystemStateV3
}

/** v3 候选存档：根字段与 v2 一致，仅版本号与平台生态不同 */
export type GameSaveV3 = Omit<GameSave, 'schemaVersion' | 'state'> & {
  schemaVersion: typeof CANDIDATE_V3_SCHEMA_VERSION
  state: GameStateV3
}