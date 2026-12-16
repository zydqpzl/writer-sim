/**
 * 多世界存档底座 · 统一出口（W1-B 任务 6）
 *
 * 原有导出：saveTypes / saveValidator / saveSerializer / saveStorage（export * 展开）
 * 世界模块追加：
 *   worldTypes         → export *（WorldMeta / WorldRegistry / WorldRegistryLoadResult / WorldRegistryWriteResult / WORLD_REGISTRY_SCHEMA_VERSION）
 *   saveKeys           → export *（所有 key 常量 + assertValidWorldId + worldSaveKeys + 迁移常量）
 *   worldStorage        → 显式命名导出（ValidationResult 与 saveValidator.ts 同名冲突，不导出）
 *   worldSaveStorage    → export *（loadWorldSave / writeWorldSave / deleteWorldSave / hasWorldSave）
 *   worldLegacyStorage  → export *（WorldLegacyLoadResult / validateWorldLegacyProfile / deserializeWorldLegacy / loadWorldLegacy / writeWorldLegacy / hasWorldLegacy / deleteWorldLegacy）
 *   worldLifecycle     → export *（PurgeFailedAt / PurgeResult + 8 个生命周期函数）
 */

export * from './saveTypes'
export * from './saveValidator'
export * from './saveSerializer'
export * from './saveStorage'

export * from './worldTypes'
export * from './saveKeys'

// worldStorage.ts 的 ValidationResult {valid, errors: string[]} 与
// saveValidator.ts 的 ValidationResult {valid, errors: ValidationError[]} 重名且类型不同，
// 故对 worldStorage 采用显式命名导出，排除 ValidationResult。
export {
  validateWorldRegistry,
  isWorldRegistrySchemaVersionCompatible,
  deserializeWorldRegistry,
  loadWorldRegistry,
  saveWorldRegistry,
} from './worldStorage'

export * from './worldSaveStorage'
export * from './worldLegacyStorage'
export * from './worldLifecycle'

// W1-C 迁移模块：仅追加导出
export * from './saveMigration'

// W1-D2 世界创建模块：仅追加导出
export * from './newRunSnapshot'
export * from './worldCreation'

// P3-B1-B4 第一批：v3 持久化切换与回退保护（不接入正式 App）
export * from './v3Authority'

// P3-B1-B4 第二批：v3 连续保存与正式运行入口
export * from './v3SaveCommit'
export * from './v3WorldRuntime'
