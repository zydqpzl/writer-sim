/**
 * 多世界存档底座 · 世界索引数据结构（W1-A）
 *
 * 本文件仅定义类型与版本常量，不包含任何存储读写逻辑。
 * 世界索引的实际读写由后续 W1-B 的 worldStorage 模块实现。
 *
 * 核心概念：
 * - 世界（World）：一份独立的长期游戏环境，数据与其他世界完全隔离。
 * - 人生（Run）：玩家在某个世界中的一段人生；runId 仍是人生 ID，
 *   权威值保存在 GameSave.runId，本文件不重复定义、不取代它。
 * - 世界索引（WorldRegistry）：只管理世界列表与当前世界选择，
 *   不保存任何 GameState / GameSave 内容。
 */

/** 世界索引结构版本号，结构变更时递增 */
export const WORLD_REGISTRY_SCHEMA_VERSION = 1 as const

/** 世界元信息 */
export interface WorldMeta {
  /** 世界唯一 ID（合法字符集见 saveKeys.ts 的 worldId 校验规则） */
  worldId: string

  /** 世界名称（展示用，允许重复，不作为标识） */
  name: string

  /** 创建时间（毫秒，Date.now()） */
  createdAt: number

  /** 元信息最近更新时间（毫秒） */
  updatedAt: number

  /** 最近游玩时间（毫秒） */
  lastPlayedAt: number

  /**
   * 软删除时间（毫秒）；正常世界为 null。
   * 软删除只改此标记，不删除该世界的存档与遗产数据。
   */
  deletedAt: number | null

  // currentRunId 暂不加入：
  // W1-A 阶段没有任何读取方，且人生归属的权威字段是 GameSave.runId。
  // 若后续阶段需要"索引层快速定位当前人生"，再评估是否增加，
  // 届时它也只是索引冗余信息，不得取代 GameSave.runId。
}

/** 世界索引（独立存储，具备主/临时保护，见 saveKeys.ts） */
export interface WorldRegistry {
  /** 索引结构版本 */
  schemaVersion: number

  /**
   * 当前选中的世界 ID；没有任何世界时为 null。
   * 不允许指向 deletedAt 非 null 的已删除世界（由 W1-B 的生命周期接口保证）。
   */
  currentWorldId: string | null

  /** 世界元信息列表（含已软删除的世界，展示层负责过滤） */
  worlds: WorldMeta[]
}

/** 世界索引读取结果（与 SaveLoadResult 五态语义对齐） */
export type WorldRegistryLoadResult =
  | {
      /** 索引不存在（首次启动，尚未创建任何世界） */
      status: 'empty'
    }
  | {
      /** 索引有效 */
      status: 'valid'
      data: WorldRegistry
    }
  | {
      /** 索引损坏（JSON 解析失败或关键字段缺失） */
      status: 'corrupted'
      error: string
      raw?: string
    }
  | {
      /** 索引版本不兼容 */
      status: 'incompatible'
      error: string
      schemaVersion: number
    }
  | {
      /** 读取失败（localStorage 不可用等） */
      status: 'read_error'
      error: string
    }

/** 世界索引写入结果（与 SaveWriteResult 对齐） */
export type WorldRegistryWriteResult =
  | { status: 'success' }
  | { status: 'error'; error: string }
