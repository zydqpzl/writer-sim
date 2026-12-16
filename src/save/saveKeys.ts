/**
 * 多世界存档底座 · localStorage key 集中管理（W1-A）
 *
 * 权威来源说明（W1-A 阶段的准确表述）：
 * - 新增的世界索引 key、世界存档 key、世界遗产 key 由本模块集中定义，本模块是其唯一权威来源。
 * - 旧单存档 key（主存档 / 临时存档 / 遗产）当前仍在多个模块中重复登记：
 *   saveTypes.ts 的 SAVE_KEY_PRIMARY / SAVE_KEY_TEMP、legacy.ts 内部未导出的 LEGACY_KEY，
 *   以及本文件的 OLD_* 常量。这属于过渡期的有意重复，本轮不为消除重复而修改现有文件。
 * - 未来阶段再收敛为单一权威来源；收敛前两处字面量一致性由自测保证。
 *
 * 设计约束：
 * - 零 import：不依赖 saveTypes.ts / legacy.ts，彻底避免循环依赖。
 * - 纯函数、无副作用：本模块不触碰 localStorage。
 * - 不同世界的主存档 key、临时存档 key、遗产 key 均不相同。
 *
 * 命名沿用现有 freelancer-survival-* 前缀风格。
 */

// ---------------------------------------------------------------------------
// 旧单存档 key（迁移来源，W1 全阶段保留，只读，不清理）
// ---------------------------------------------------------------------------

/**
 * 旧主存档 key（迁移来源）。
 * 重复登记：saveTypes.ts 的 SAVE_KEY_PRIMARY 为现有权威定义，本常量为迁移用途的并列登记，
 * 两者字面量必须一致（由自测校验）。本轮不合并。
 */
export const OLD_SAVE_PRIMARY_KEY = 'freelancer-survival-save-v1'

/**
 * 旧临时存档 key（迁移来源）。
 * 重复登记：saveTypes.ts 的 SAVE_KEY_TEMP 为现有权威定义，本常量为并列登记。本轮不合并。
 */
export const OLD_SAVE_TEMP_KEY = 'freelancer-survival-save-v1.tmp'

/**
 * 旧遗产 key（迁移来源）。
 * 重复登记：legacy.ts 内部常量 LEGACY_KEY（未导出）为现有权威定义，本常量为并列登记。本轮不合并。
 */
export const OLD_LEGACY_KEY = 'freelancer-survival-legacy-v1'

// ---------------------------------------------------------------------------
// 世界索引 key
// ---------------------------------------------------------------------------

/** 世界索引主 key */
export const WORLD_REGISTRY_PRIMARY_KEY = 'freelancer-survival-worlds-v1'

/** 世界索引临时 key（两步写入保护用，与世界存档同模式） */
export const WORLD_REGISTRY_TEMP_KEY = 'freelancer-survival-worlds-v1.tmp'

// ---------------------------------------------------------------------------
// worldId 合法性校验（key 生成的防御性前置）
// ---------------------------------------------------------------------------

/**
 * 校验 worldId 是否合法。
 *
 * 先做运行时类型检查，再做格式检查：
 * - 非字符串（undefined / null / 数字 / 对象等）直接抛错；
 * - 字符串必须匹配：仅小写字母、数字、连字符，长度 1-64。
 *
 * 参数类型声明为 unknown 是刻意的：本函数是运行时防御边界，
 * 需要能接收来自未类型化数据（JSON、localStorage、旧存档）的值。
 *
 * 限制字符集是为了保证生成的 key 无分隔符歧义、无注入风险。
 * worldId 的具体生成规则属于 W1-B 创建世界逻辑，本模块只做校验。
 */
const WORLD_ID_PATTERN = /^[a-z0-9-]{1,64}$/

export function assertValidWorldId(worldId: unknown): void {
  if (typeof worldId !== 'string') {
    throw new Error(
      `非法 worldId: 需要字符串，实际为 ${typeof worldId}（值: ${String(worldId)}）`,
    )
  }
  if (!WORLD_ID_PATTERN.test(worldId)) {
    throw new Error(
      `非法 worldId: ${JSON.stringify(worldId)}（仅允许小写字母、数字、连字符，长度 1-64）`,
    )
  }
}

// ---------------------------------------------------------------------------
// 世界内 key 生成（按 worldId 隔离）
// ---------------------------------------------------------------------------

export interface WorldSaveKeys {
  /** 该世界人生存档主 key */
  primary: string
  /** 该世界人生存档临时 key（两步写入保护） */
  temp: string
  /** 该世界遗产档案主 key */
  legacy: string
  /** 该世界遗产档案临时 key（两步写入保护） */
  legacyTemp: string
}

/**
 * 生成指定世界的全部存储 key。同一 worldId 多次调用结果一致（确定性）。
 * 四个 key 两两互异（world 内 key 互异）。
 * 入参类型保持 string，非法值由 assertValidWorldId 在运行时拦截。
 */
export function worldSaveKeys(worldId: string): WorldSaveKeys {
  assertValidWorldId(worldId)
  const base = `freelancer-survival-world-${worldId}`
  return {
    primary: `${base}-save-v1`,
    temp: `${base}-save-v1.tmp`,
    legacy: `${base}-legacy-v1`,
    legacyTemp: `${base}-legacy-v1.tmp`,
  }
}

// ---------------------------------------------------------------------------
// v3 持久化 key（P3-B1-B4 第一批：与 v2 key 物理隔离）
// ---------------------------------------------------------------------------

/**
 * v3 持久化 key 组。
 *
 * 设计约束（P3-B1-B4 第一批）：
 * - 与 `worldSaveKeys` 的四个 v2 key 完全不相交：旧版构建只会读写
 *   `-save-v1` / `-save-v1.tmp` / `-legacy-v1` / `-legacy-v1.tmp`，
 *   因此旧标签页的自动保存、重开、结算、删档都不可能覆盖或删除 v3 数据；
 * - 权威标记（authority）单独成 key：它的写入成功才代表 v3 成为权威版本；
 * - 冻结备份（freeze）保存**首次持久化时实际来源 key 的原始字节**（字符串原样），
 *   另存一份 meta 记录来源 key / 来源类型 / 长度 / 校验和；冻结后不再覆盖。
 */
export interface WorldSaveKeysV3 {
  /** v3 人生存档主 key */
  primary: string
  /** v3 人生存档临时 key（两步写入保护） */
  temp: string
  /**
   * v3 上一版已提交存档 key（持续保存的可恢复基线）。
   * 每次提交主档前把它写成「提交前主档的原始字节」，
   * 主档与权威记录（校验信息）之间发生写入失败或页面中断时，
   * 重启后可据此恢复到最近一次成功提交。
   */
  prev: string
  /** v3 上一版存档临时 key */
  prevTemp: string
  /** v3 权威标记 key：写入成功即 v3 成为权威版本（同时承载提交版本与校验信息） */
  authority: string
  /** v3 权威标记临时 key（两步写入保护） */
  authorityTemp: string
  /** 回退残留登记 key：清理重试只处理该次回退自己留下的残留 */
  rollback: string
  /** v3 独占遗产副本：升级后遗产的唯一权威来源 */
  legacy: string
  /** v3 独占遗产副本临时 key */
  legacyTemp: string
  /**
   * v3 上一版已提交遗产 key（遗产提交的可恢复基线）。
   * 每次提交遗产副本前把它写成「提交前已提交遗产的原始字节」，
   * 遗产副本与权威记录（校验信息）之间发生写入失败或页面中断时，
   * 重启后可据此恢复到最近一次成功提交的遗产。
   */
  legacyPrev: string
  /** v2 原始字节冻结备份 key（内容是原始字符串，不是重新序列化的对象） */
  freeze: string
  /** 冻结备份临时 key（两步写入保护） */
  freezeTemp: string
  /** 冻结备份来源信息 key */
  freezeMeta: string
  /** 冻结备份来源信息临时 key */
  freezeMetaTemp: string
  /** 重试冻结 key：首次升级失败、v2 又推进后的“最后有效 v2”基线 */
  retryFreeze: string
  retryFreezeTemp: string
  retryFreezeMeta: string
  retryFreezeMetaTemp: string
}

/**
 * 生成指定世界的 v3 key 组。
 *
 * 与 v2 key 组（worldSaveKeys）零交集，且同一 worldId 多次调用结果一致。
 * 遗产在升级时复制到 v3 独占副本（`-legacy-v3`）：升级后 v3 只认这份副本，
 * 旧版标签页对 `-legacy-v1` 的写入不再影响权威数据。
 */
export function worldSaveKeysV3(worldId: string): WorldSaveKeysV3 {
  assertValidWorldId(worldId)
  const base = `freelancer-survival-world-${worldId}`
  return {
    primary: `${base}-save-v3`,
    temp: `${base}-save-v3.tmp`,
    prev: `${base}-save-v3.prev`,
    prevTemp: `${base}-save-v3.prev.tmp`,
    authority: `${base}-save-v3-authority`,
    authorityTemp: `${base}-save-v3-authority.tmp`,
    rollback: `${base}-save-v3-rollback`,
    legacy: `${base}-legacy-v3`,
    legacyTemp: `${base}-legacy-v3.tmp`,
    legacyPrev: `${base}-legacy-v3.prev`,
    freeze: `${base}-save-v2-freeze`,
    freezeTemp: `${base}-save-v2-freeze.tmp`,
    freezeMeta: `${base}-save-v2-freeze.meta`,
    freezeMetaTemp: `${base}-save-v2-freeze.meta.tmp`,
    retryFreeze: `${base}-save-v2-freeze.latest`,
    retryFreezeTemp: `${base}-save-v2-freeze.latest.tmp`,
    retryFreezeMeta: `${base}-save-v2-freeze.latest.meta`,
    retryFreezeMetaTemp: `${base}-save-v2-freeze.latest.meta.tmp`,
  }
}

/**
 * v3 世界索引 key（升级后世界发现的唯一权威来源）。
 *
 * 旧版 `freelancer-survival-worlds-v1` 仍由旧版标签页维护，
 * 升级后的世界登记在 v3 索引里，因此旧版“清除世界”不会让世界从新版入口消失。
 */
export const WORLD_INDEX_V3_KEY = 'freelancer-survival-worlds-v3'

/** v3 世界索引临时 key（两步写入保护） */
export const WORLD_INDEX_V3_TEMP_KEY = 'freelancer-survival-worlds-v3.tmp'

// ---------------------------------------------------------------------------
// 旧存档迁移（目标 ID 与进度标记分别设计）
// ---------------------------------------------------------------------------

/**
 * 迁移目标世界 ID（固定常量，确定性）。
 * 迁移必须可重复执行：固定 ID 保证中断后重入时定位到同一个目标世界，
 * 不会重复创建多个迁移世界。
 * 与进度标记分离：本常量回答"迁到哪个世界"，进度标记回答"迁到哪一步"。
 */
export const MIGRATION_TARGET_WORLD_ID = 'world-migrated-v1'

/**
 * 迁移进度标记的独立存储 key。
 * 记录迁移状态机与已完成步骤，供启动时识别未完成的迁移。
 * 不属于任何世界，也不属于世界索引——它是迁移过程自身的元数据。
 */
export const MIGRATION_PROGRESS_KEY = 'freelancer-survival-migration-v1'

// ---------------------------------------------------------------------------
// 归属待定的现存 key（本轮不修改，仅登记）
// ---------------------------------------------------------------------------

/**
 * 职业选择记忆 key（App.tsx 中使用，当前为全局设置）。
 * 归属待定：是否随世界隔离尚未分析决策，W1 不改动、不纳入世界 key 体系；
 * 不得据此认定它永久属于全局设置，后续阶段需单独评估。
 */
export const PROFESSION_MEMORY_KEY_GLOBAL_PENDING = 'fs-current-profession'
