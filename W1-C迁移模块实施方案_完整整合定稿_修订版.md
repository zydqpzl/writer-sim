本文件是在原始 W1-C 完整方案基础上整合此前已确认修订后的单一版本。本次仅整理方案文档，不代表已实施代码，也不构成代码修改授权。

------------------------------------------------------------------------

# W1-C 迁移模块实施方案（最终版 · 双路径 + 只读索引 + 完整构造契约）

## 〇、修订记录

| 轮次         | 修订要点                                                                                                                                                                    |
|:-------------|:----------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 前序         | 字段拆分 / Phase 0 顺序 / 来源快照 / registryStep 分支 / 写入失败终止 / 四 key 覆盖 / C1 / C2                                                                               |
| 前序         | completedAt 组合规则 / 完成判断优先级 / corrupted 空数据 / 写入前校验 / temp 残留校验                                                                                       |
| 前序         | 删除”已完成”无条件提前返回                                                                                                                                                  |
| 前序         | `probeRegistry()` 严格只读；阶段 A / 阶段 B 分离                                                                                                                            |
| 前序         | 阶段 B 不执行 `reverifySources()`；registryStep 情况 A/B 均校验 `currentWorldId`；`legacyRawFingerprint` → `legacyExpectedSerialized`                                       |
| **本次**     | **① `RegistryProbe` 增加 `source: 'empty'` 分支；② 补全 `buildAndPersistFromScratch()` 完整契约；③ 修正 §7.2 三元表达式为 `if (wrote)`**                                    |
| **最终整合** | **① `absent` 分支先判目标冲突，再解析旧来源；② `absent` / `corrupted` 均只解析一次并复用 `ParsedSources`；③ 两个实际调用方均传入 `parsed`；④ 同步更新 §11、§12 与交付报告** |
| **核查整合** | **① 整合 §14.1 五项实施前代码核查结果；② 明确反序列化空值边界及 `.profile` / `.data` 字段；③ 明确遗产内部类型与常量不可直接引用；④ 补充 `validateGameSave` 前置校验及 temp 残留验证要求** |

------------------------------------------------------------------------

## 一、固定常量与不可变边界

| 项               | 值                                                                            |
|:-----------------|:------------------------------------------------------------------------------|
| 迁移目标 worldId | `world-migrated-v1`                                                           |
| 进度 key         | `freelancer-survival-migration-v1`                                            |
| 目标世界四 key   | `worldSaveKeys('world-migrated-v1')` → `primary / temp / legacy / legacyTemp` |
| 索引 key         | `WORLD_REGISTRY_PRIMARY_KEY` / `WORLD_REGISTRY_TEMP_KEY`                      |
| 旧 key           | `OLD_SAVE_PRIMARY_KEY / OLD_SAVE_TEMP_KEY / OLD_LEGACY_KEY`（只读）           |

不可变：raw 直读来源；禁止 `loadSave` / `loadSaveByKeys` / `loadLegacyProfile` / `createWorldMeta` / `saveLegacyProfile` / `validateWorldLegacyProfile` / `loadWorldRegistry`；主存档 `incompatible|read_error` 不回退临时；旧遗产独立判定；`settledRunIds` 旧版兼容；旧 key 永不删改；不接入 UI；不开始 W1-D；不修改 W1-A/W1-B。

------------------------------------------------------------------------

## 二、ProgressRecord 字段表与校验

### 2.1 字段

| 字段                                       | 约束                                                             |
|:-------------------------------------------|:-----------------------------------------------------------------|
| `targetWorldId`                            | `=== 'world-migrated-v1'`                                        |
| `schemaVersion`                            | `=== 1`                                                          |
| `saveSource`                               | `'primary' \| 'temp' \| 'none'`，不允许 null                     |
| `saveSourceRawSnapshot`                    | `primary`/`temp` → 非空字符串；`none` → null                     |
| `saveExpectedSerialized`                   | `primary`/`temp` → 非空字符串；`none` → null                     |
| `legacySource`                             | `'present' \| 'absent'`，不允许 null                             |
| `legacySourceRawSnapshot`                  | `present` → 非空字符串；`absent` → null                          |
| `legacyExpectedSerialized`                 | 始终非空字符串；值为目标遗产档案的完整 `JSON.stringify(profile)` |
| `expectedWorldMeta`                        | 见 2.3                                                           |
| `saveStep` / `legacyStep` / `registryStep` | 必须存在                                                         |
| `startedAt`                                | 有限数值                                                         |
| `completedAt`                              | 可选；存在时有限数值且满足 2.4                                   |

> 两个”预期内容”字段保存完整序列化字符串（非哈希）；两个”来源快照”字段保存旧 key 原始 raw。阶段 A 比对一律为字符串逐字相等。

### 2.2 StepState

`status ∈ {'pending','done','skipped','error'}`；`done` ⟹ `completedAt` 存在且有限；`error` ⟹ `error` 非空字符串；其它状态 ⟹ 两字段不存在。 K1：`saveSource==='none'` ⟺ `saveStep.status==='skipped'`；K2：`legacyStep`/`registryStep` 永不 `skipped`；K3：步骤不得缺失。

### 2.3 expectedWorldMeta

`worldId === 'world-migrated-v1'`；`name` 非空字符串；`createdAt / updatedAt / lastPlayedAt` 有限且三者相等；`deletedAt === null`。

### 2.4 completedAt 组合规则

    completedAt 存在 ⟹ 有限数值
                    ∧ saveStep.status ∈ {'done','skipped'}
                    ∧ legacyStep.status === 'done'
                    ∧ registryStep.status === 'done'

仅表示”进度记录声称完成”，不等于目标数据有效。

### 2.5 校验函数

`validateProgressRecord()` 读取端与写入端共用，无例外。

------------------------------------------------------------------------

## 三、目标数据验证契约

### 3.1 目标四 key 快照

``` ts
type TargetSnapshot =
  | { ok: true; savePrimary: string | null; saveTemp: string | null
      legacyPrimary: string | null; legacyTemp: string | null; anyPresent: boolean }
  | { ok: false; error: string }
```

`getItem` × 4，任一抛错 → `ok:false`。必须先于任何解析/写入调用执行。

### 3.2 纯解析口径

| 对象                | 验证方式                                                                           |
|:--------------------|:-----------------------------------------------------------------------------------|
| 存档 primary / temp | `deserializeSave(raw)` → `valid` + `serializeSave(data)` 与基准逐字比较            |
| 遗产 primary / temp | `deserializeWorldLegacy(raw)` → `valid` + `JSON.stringify(profile)` 与基准逐字比较 |
| 索引 primary / temp | `deserializeWorldRegistry(raw)`（纯函数）                                          |

**调用边界（依据 §14.1 核查结果明确）**

- 上述 `deserialize*` 函数均接收非空字符串，不负责表达 `empty`。调用方必须先判断 `raw === null`；只有非空字符串才传给对应反序列化函数。
- `deserializeWorldLegacy(raw)` 的有效结果字段为 `.profile`；`deserializeWorldRegistry(raw)` 的有效结果字段为 `.data`。两者不得混用。
- `deserializeWorldLegacy()` 负责解析遗产信封并校验其 `schemaVersion`；迁移模块不得自行引用未导出的 `WorldLegacyEnvelope` / `WORLD_LEGACY_SCHEMA_VERSION`，也不得自行构造遗产信封。
- `validateWorldLegacyProfile()` 的返回类型 `ValidationResult` 未导出。迁移模块不得显式导入该内部类型；本方案以 `deserializeWorldLegacy()` 的结果进行读取和校验，不需要直接调用该函数。

基准：阶段 A 用 `saveExpectedSerialized` / `legacyExpectedSerialized` / `expectedWorldMeta` + `currentWorldId === target`；阶段 B 用当前格式有效性（§7.4）。

说明：`legacyExpectedSerialized` 是目标 `LegacyProfile` 本身的 `JSON.stringify(profile)`，不是包含 `schemaVersion` 的完整遗产信封字符串。执行校验时先通过 `deserializeWorldLegacy(raw)` 解析信封，再取 `.profile` 与该基准比较。

### 3.3 索引只读探测（本次修订一）

``` ts
type RegistryProbe =
  | { ok: true; source: 'primary';   registry: WorldRegistry; targetMeta: WorldMeta | null
      tempResidual: 'absent' | 'identical' }
  | { ok: true; source: 'temp_only'; registry: WorldRegistry; targetMeta: WorldMeta | null }
  | { ok: true; source: 'empty';     registry: WorldRegistry; targetMeta: null }
  | { ok: false; code:
        | 'registry_read_error' | 'registry_corrupted' | 'registry_incompatible'
        | 'registry_conflict'   | 'registry_intermediate' | 'registry_missing'
      error: string }

function probeRegistry(worldId: string): RegistryProbe
```

实现要点：

- 仅使用 `getItem(WORLD_REGISTRY_PRIMARY_KEY)` / `getItem(WORLD_REGISTRY_TEMP_KEY)` + `deserializeWorldRegistry()`。
- **不得调用 `loadWorldRegistry()` 或任何会提升/删除索引 key 的封装；不得出现任何 `setItem` / `removeItem`。**

`source: 'empty'` 分支（新增）：

``` ts
// 主、临时 key 均不存在时
return {
  ok: true,
  source: 'empty',
  registry: {
    schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
    currentWorldId: null,
    worlds: [],
  },                    // 仅在内存中构造，符合 WorldRegistry 类型与 schemaVersion
  targetMeta: null,
}
// 不调用 saveWorldRegistry()、不 setItem、不 removeItem
```

状态矩阵（更新后）：

| 主 key              | 临时 key       | 结果                                                |
|:--------------------|:---------------|:----------------------------------------------------|
| 有效                | 不存在         | `ok: primary`，`tempResidual='absent'`              |
| 有效                | 有效且一致     | `ok: primary`，`tempResidual='identical'`（不清理） |
| 有效                | 有效但不一致   | `registry_conflict` → 中止                          |
| 有效                | 损坏           | `registry_corrupted` → 中止                         |
| 不存在              | 有效           | `ok: temp_only`（只读识别，**不提升**）             |
| 不存在              | 损坏           | `registry_corrupted` → 中止                         |
| **不存在**          | **不存在**     | **`ok: empty`（内存构造空索引，不写入）**           |
| 损坏                | 任意（含有效） | `registry_corrupted` → 中止（不借临时 key 自愈）    |
| 不兼容              | 任意           | `registry_incompatible` → 中止                      |
| 任一 `getItem` 抛错 | —              | `registry_read_error` → 中止                        |

使用边界：

| 阶段   | `source:'empty'` 处理                                                                                   |
|:-------|:--------------------------------------------------------------------------------------------------------|
| 阶段 A | `executeRegistryStep()` 以该空索引为 `base` 构造含迁移目标的新索引，通过 `saveWorldRegistry()` 正常写入 |
| 阶段 B | **不视为正常完成状态**：返回 `registry_missing`（迁移已完成但索引不存在），**不得自动重建索引**         |
| 阶段 B | `source:'temp_only'` → `registry_intermediate`，不提升、不改动索引                                      |

### 3.4 来源解析唯一权威

`resolveOldSave()` / `resolveOldLegacy()` 是 source / present / absent 的唯一判定来源，禁止他处自定义（含 `trim()`）。

------------------------------------------------------------------------

## 四、Phase 0

### 4.1 输出类型

``` ts
type Phase0Outcome =
  | { ok: true; mode: 'A'; progress: ProgressRecord
      backup: { primaryRaw: string | null; tempRaw: string | null; legacyRaw: string | null }
      selectedSave: GameSave | null
      targetLegacyProfile: LegacyProfile
      registryProbe: RegistryProbe }
  | { ok: true; mode: 'B'; progress: ProgressRecord }
  | { ok: true; skipped: true; reason: string }
  | { ok: false; error: string; code?: string }
```

### 4.2 主流程

``` ts
function phase0(): Phase0Outcome {
  // 1) 只读进度记录
  const pr = loadProgressRecord()
  if (pr.status === 'read_error')
    return { ok: false, code: 'record_read_error', error: `进度记录读取失败: ${pr.error}` }

  // 2) 路径 B：已完成，结构上不进入旧来源解析
  if (pr.status === 'valid' && pr.record.completedAt !== undefined) {
    if (!isMigrationCompleted(pr.record))
      return { ok: false, code: 'record_inconsistent', error: '进度记录声称完成但步骤状态不完整' }
    return { ok: true, mode: 'B', progress: pr.record }
  }

  // ───────── 路径 A ─────────

  // A1 旧 key raw 直读（任何写入之前），并作为备份
  let primaryRaw, tempRaw, legacyRaw: string | null
  try {
    const ls = getLocalStorage()
    primaryRaw = ls.getItem(OLD_SAVE_PRIMARY_KEY)
    tempRaw    = ls.getItem(OLD_SAVE_TEMP_KEY)
    legacyRaw  = ls.getItem(OLD_LEGACY_KEY)
  } catch (e: any) {
    return { ok: false, code: 'old_read_error', error: `旧数据读取失败: ${e?.message}` }
  }
  const backup = { primaryRaw, tempRaw, legacyRaw }

  // A2 索引只读探测
  const registryProbe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!registryProbe.ok)
    return { ok: false, code: registryProbe.code, error: registryProbe.error }

  // A3 目标四 key 快照
  const snap = snapshotTargetKeys(MIGRATION_TARGET_WORLD_ID)
  if (!snap.ok)
    return { ok: false, code: 'target_read_error', error: `目标 key 读取失败: ${snap.error}` }

  const targetFullyAbsent = registryProbe.targetMeta === null && !snap.anyPresent

  // ───── A4 absent 分支：先判冲突，再单次解析 ─────
  if (pr.status === 'absent') {
    // 冲突判定优先：目标已存在时不必解析旧数据
    if (!targetFullyAbsent)
      return { ok: false, code: 'target_conflict', error: '目标世界或目标数据已存在，但无迁移进度记录' }

    const s = resolveOldSave(primaryRaw, tempRaw)
    if (s.source === 'abort')
      return { ok: false, code: 'old_save_abort', error: s.error }

    const l = resolveOldLegacy(legacyRaw)
    if (l.source === 'abort')
      return { ok: false, code: 'old_legacy_abort', error: l.error }

    const parsed: ParsedSources = { s, l }

    // no-op：使用同一份 parsed，不再重复解析
    if (parsed.s.source === 'none' && parsed.l.source === 'absent')
      return { ok: true, skipped: true, reason: '旧人生存档与旧遗产均不存在' }

    // 构造并首次持久化：传入 parsed，辅助函数不再解析
    return buildAndPersistFromScratch('absent', backup, registryProbe, parsed)
  }

  // ───── A5 corrupted 分支：单次解析并传入 parsed ─────
  if (pr.status === 'corrupted') {
    if (!targetFullyAbsent)
      return { ok: false, code: 'target_conflict', error: '进度记录损坏且目标数据已存在，冲突中止' }

    const s = resolveOldSave(primaryRaw, tempRaw)
    if (s.source === 'abort')
      return { ok: false, code: 'old_save_abort', error: s.error }

    const l = resolveOldLegacy(legacyRaw)
    if (l.source === 'abort')
      return { ok: false, code: 'old_legacy_abort', error: l.error }

    const parsed: ParsedSources = { s, l }

    if (parsed.s.source === 'none' && parsed.l.source === 'absent')
      return {
        ok: false,
        code: 'record_corrupted_no_source',
        error: '进度记录损坏且旧数据均不存在，无法确认迁移来源，中止并保留现场',
      }

    return buildAndPersistFromScratch('corrupted', backup, registryProbe, parsed)
  }

  // ───── A6 valid 且未完成 → 来源重新验证 ─────
  const progress = pr.record
  const re = reverifySources(progress, backup)
  if (!re.ok) return { ok: false, code: 'source_changed', error: re.error }

  return {
    ok: true,
    mode: 'A',
    progress,
    backup,
    selectedSave: re.selectedSave,
    targetLegacyProfile: re.targetLegacyProfile,
    registryProbe,
  }
}
```

**来源解析次数约束**

- `absent`：仅在 A4 中解析一次；no-op 判断与构造过程共用同一份 `parsed`。
- `corrupted`：仅在 A5 中解析一次；无来源判断与构造过程共用同一份 `parsed`。
- `valid` 未完成：由 `reverifySources()` 内部解析一次。
- `valid` 已完成：进入路径 B，不读取旧 key，也不解析旧来源。

### 4.3 absent / corrupted / valid / read_error 对照

| 进度记录       | 目标状态 | 旧数据       | 处理                                                                        |
|:---------------|:---------|:-------------|:----------------------------------------------------------------------------|
| `absent`       | 全空     | 至少一方有效 | `buildAndPersistFromScratch('absent', …)` 新建                              |
| `absent`       | 全空     | 双方均无     | no-op `{ok:true, skipped:true}`                                             |
| `absent`       | 有任一   | 任意         | `target_conflict` 中止                                                      |
| `corrupted`    | 全空     | 至少一方有效 | `buildAndPersistFromScratch('corrupted', …)` 重建                           |
| `corrupted`    | 全空     | 双方均无     | `record_corrupted_no_source` 中止，不建世界                                 |
| `corrupted`    | 有任一   | 任意         | `target_conflict` 中止                                                      |
| `valid` 未完成 | —        | —            | 沿用原记录 + `reverifySources()`，**不调用** `buildAndPersistFromScratch()` |
| `valid` 已完成 | —        | —            | `mode:'B'`，不读旧 key、不调用 `reverifySources()`                          |
| `read_error`   | —        | —            | 直接中止，不重建                                                            |

### 4.4 `buildAndPersistFromScratch()` 完整契约（最终整合版）

``` ts
type ParsedSources = {
  s: SaveResolve      // resolveOldSave 的返回值
  l: LegacyResolve    // resolveOldLegacy 的返回值
}

function buildAndPersistFromScratch(
  origin: 'absent' | 'corrupted',
  backup: { primaryRaw: string | null; tempRaw: string | null; legacyRaw: string | null },
  registryProbe: RegistryProbe,
  parsed?: ParsedSources,
): Phase0Outcome      // 只可能返回 mode:'A' / skipped / ok:false，永不返回 mode:'B'
```

**实际调用关系与解析复用约束**

当前 Phase 0 中，`buildAndPersistFromScratch()` 有两个实际调用方：

1.  `absent` 分支：§4.2 A4 完成来源解析后，将 `parsed` 传入。
2.  `corrupted` 分支：§4.2 A5 完成来源解析后，将 `parsed` 传入。

因此，当前两个实际调用方均传入 `parsed`，函数内部不会再次调用 `resolveOldSave()` 或 `resolveOldLegacy()`。

`parsed` 仍保持可选参数，以保留未传入时对 `backup` 调用唯一权威解析函数的兼容契约。但必须遵守：

- 已传入 `parsed`：直接使用其中的 `s` 和 `l`，不得重复解析。
- 未传入 `parsed`：才允许根据 `backup` 调用唯一权威解析函数。

**职责 1：来源解析**

1.  仅使用 `backup` 中的 raw；**不得为再解析而重新读取旧 key**。
2.  若 `parsed` 已传入 → 直接使用，**不得重复解析出另一套来源**。
3.  若未传入 → 对 `backup` 调用唯一权威函数： `s = resolveOldSave(backup.primaryRaw, backup.tempRaw)`、`l = resolveOldLegacy(backup.legacyRaw)`。
4.  任一 `abort` → 立即返回 `ok:false`；不创建目标数据、不覆盖进度记录。
5.  禁止 `trim()`、默认值补齐等旁路判定。

**职责 2：来源组合与迁移行为**

| 旧人生存档     | 旧遗产   | 处理                                             |
|:---------------|:---------|:-------------------------------------------------|
| 有效存档       | 有效遗产 | 迁移存档 + 遗产                                  |
| 有效存档       | 不存在   | 迁移存档 + 写入旧系统真实默认遗产                |
| 无有效人生存档 | 有效遗产 | 只迁移遗产，创建迁移世界，**不创建虚假人生存档** |
| 无有效人生存档 | 不存在   | 不创建迁移世界，返回 no-op                       |

- `legacySource==='absent'` 时目标遗产 = `DEFAULT_LEGACY_PROFILE()`（与 `legacy.ts` 默认值一致，含 `unlockedIdentityIds: ['default']`）。
- `settledRunIds` 兼容行为由 `resolveOldLegacy()` 内部完成，本函数不再二次处理。
- **不得把损坏的旧遗产静默转换为默认遗产**（`abort` 即中止）。

**职责 3：ProgressRecord 构造**

``` ts
function buildAndPersistFromScratch(origin, backup, registryProbe, parsed?) : Phase0Outcome {
  const s = parsed ? parsed.s : resolveOldSave(backup.primaryRaw, backup.tempRaw)
  if (s.source === 'abort')
    return { ok: false, code: 'old_save_abort', error: s.error }

  const l = parsed ? parsed.l : resolveOldLegacy(backup.legacyRaw)
  if (l.source === 'abort')
    return { ok: false, code: 'old_legacy_abort', error: l.error }

  // 双方均无：按 origin 区分语义
  if (s.source === 'none' && l.source === 'absent') {
    if (origin === 'absent')
      return { ok: true, skipped: true, reason: '旧人生存档与旧遗产均不存在' }
    // origin === 'corrupted'：正常流程已在调用前拦截，此处兜底仍按异常处理
    return { ok: false, code: 'record_corrupted_no_source',
             error: '进度记录损坏且旧数据均不存在，不得创建迁移世界' }
  }

  // 目标 WorldMeta：时间戳必须在首次持久化前确定，且三者相等
  const now = Date.now()
  const expectedWorldMeta: WorldMeta = {
    worldId: MIGRATION_TARGET_WORLD_ID,
    name: '旧世界导入',
    createdAt: now, updatedAt: now, lastPlayedAt: now,
    deletedAt: null,
  }

  const selectedSave = s.source === 'none' ? null : s.save
  const targetLegacyProfile = l.source === 'present' ? l.profile : DEFAULT_LEGACY_PROFILE()

  const progress: ProgressRecord = {
    targetWorldId: MIGRATION_TARGET_WORLD_ID,
    schemaVersion: 1,
    saveSource: s.source,
    saveSourceRawSnapshot:
      s.source === 'primary' ? backup.primaryRaw!
    : s.source === 'temp'    ? backup.tempRaw!
    : null,
    saveExpectedSerialized: selectedSave ? serializeSave(selectedSave) : null,
    legacySource: l.source,
    legacySourceRawSnapshot: l.source === 'present' ? backup.legacyRaw! : null,
    legacyExpectedSerialized: JSON.stringify(targetLegacyProfile),
    expectedWorldMeta,
    saveStep: s.source === 'none' ? { status: 'skipped' } : { status: 'pending' },
    legacyStep: { status: 'pending' },
    registryStep: { status: 'pending' },
    startedAt: now,
    // completedAt 初始不存在
  }

  // 构造后必须通过统一校验（writeProgressRecord 内部亦会再校验）
  const v = validateProgressRecord(progress)
  if (!v.ok) return { ok: false, code: 'record_invalid', error: `构造的进度记录不合法: ${v.error}` }

  // 首次持久化（含结构校验 → 序列化 → setItem → 回读）
  const w = writeProgressRecord(progress)
  if (!w.ok)
    return { ok: false, code: 'record_write_failed',
             error: `首次进度记录写入失败: ${w.error}` }

  return { ok: true, mode: 'A', progress, backup, selectedSave, targetLegacyProfile, registryProbe }
}
```

**目标存档的既有校验约束（依据 §14.1 核查结果明确）**

- `writeWorldSave()` 最终委托 `writeSaveByKeys()`；后者在序列化和写入前会执行 `validateGameSave(save)`。
- 因此，迁移构造的 `selectedSave` 必须通过现有 `GameSave` 校验。若写入接口返回 error，按既有写入失败规则立即终止，不得绕过校验、修改旧数据或把失败解释为成功。
- 迁移模块仍调用 `writeWorldSave()`，不得为了绕过该校验而直接写 localStorage。

**首次持久化顺序（硬性）**

1.  旧来源 raw 备份 —— 由 Phase 0 A1 完成（本函数只读 `backup`）。
2.  来源解析与校验 —— 本函数步骤 1。
3.  构造并校验完整 `ProgressRecord` —— `validateProgressRecord()`。
4.  `writeProgressRecord()` 首次持久化 + 回读验证。
5.  **只有第 4 步成功后**，调用方才可进入目标存档 / 遗产 / Registry 的迁移步骤。

**首次写入失败处理**：立即返回 `ok:false`；不写任何目标数据；不返回成功；不推断持久化状态；不删改旧 key。

**返回类型语义**

| 返回                                  | 含义                                                             |
|:--------------------------------------|:-----------------------------------------------------------------|
| `{ ok: true, mode: 'A', … }`          | 已构造并首次持久化成功，可继续阶段 A                             |
| `{ ok: true, skipped: true, reason }` | 正常 no-op（仅 `origin==='absent'` 且双方旧数据均无）            |
| `{ ok: false, code, error }`          | 来源损坏 / 读取异常 / 目标冲突 / 记录不合法 / 写入失败等异常中止 |

**异常不得伪装成 no-op**。

------------------------------------------------------------------------

## 五、来源重新验证（仅服务路径 A 的未完成记录）

`reverifySources()` **只被 §4.2 A6 调用**；`buildAndPersistFromScratch` 不调用它（其来源来自 `parsed` 或首次解析）。

顺序：`resolveOldSave` → 先比 `source` → 再比 raw 快照 → 再比 `serializeSave`；`resolveOldLegacy` → 先比 `source` → `present` 比 raw 与 `JSON.stringify(profile)`，`absent` 比对默认遗产序列化。任一不符 → 中止。

------------------------------------------------------------------------

## 六、writeProgressRecord（写入前校验）

`validateProgressRecord()` → `JSON.stringify`（异常捕获）→ `setItem`（异常捕获）→ 回读 → `null` / 不一致 → 失败。

U1–U6：失败即终止、不返回 `ok:true`、不重试、不推断持久化状态、不因内存已 `done` 认为已持久化。

------------------------------------------------------------------------

## 七、步骤执行

### 7.1 阶段判定

| 阶段 | 条件                                               | 基准           | 写入                  |
|:-----|:---------------------------------------------------|:---------------|:----------------------|
| A    | `completedAt === undefined`                        | 迁移预期       | 可能                  |
| B    | `completedAt` 存在且 `isMigrationCompleted()` 为真 | 当前格式有效性 | **零写入**            |
| 矛盾 | `completedAt` 存在但 `isMigrationCompleted()` 为假 | —              | `record_inconsistent` |

### 7.2 阶段 A 三步骤

| status              | 语义                                                 | 写目标数据 |
|:--------------------|:-----------------------------------------------------|:-----------|
| `done`              | 验证与迁移预期一致（含 temp 独立校验）               | 否         |
| `skipped`           | 验证 `saveSource==='none'` 且目标存档两 key 均不存在 | 否         |
| `pending` / `error` | 先检查已有目标 → 已完整则只补记 done；否则写 pending → 执行写入 → 纯解析校验 → 写 done | 视情况     |

`executeSaveStep` / `executeLegacyStep`：save 用 `saveExpectedSerialized` 与 `serializeSave()` 比较；legacy 用 `legacyExpectedSerialized` 与 `deserializeWorldLegacy().profile` 比较；legacy 永不 `skipped`。

**`pending` / `error` 状态的恢复检查（与 §10.1 场景 B 一致）**

重新执行 `pending` / `error` 步骤时，必须先检查已有目标，不得直接重复写入：

1. **先读目标 primary 与 temp。**
2. **primary 已符合迁移预期 → 只补记 `done`。**
   primary 存在、格式有效且内容符合迁移预期，并且 temp 不存在或同样有效且符合预期时：
   - 认定目标数据已经完整写入；
   - 不调用 `writeWorldSave()` / `writeWorldLegacy()`；
   - 只将步骤状态更新为 `done` 并持久化进度记录；
   - 若 `done` 持久化失败则返回失败；下次运行继续按本规则检查并补记，不得重复覆盖目标。
3. **已有目标冲突或损坏 → 中止且不覆盖。**
   primary 已存在但解析损坏、内容与迁移预期不一致，或 temp 解析损坏、内容与 primary 所代表的目标内容不一致时，立即中止；不得覆盖、修复或删除冲突数据。
4. **primary 不存在 → 不得仅凭 temp 认定完成。**
   即使 temp 存在且有效，也不能据此补记 `done`，必须按原方案既定流程继续执行写入。
5. **`done` 仍只验证。**
   已处于 `done` 的步骤只执行验证，不重复写入。

存档与遗产步骤均遵守上述原则；遗产步骤仍然不得 `skipped`。

**写入 success 与 temp 清理的关系（依据 §14.1 核查结果明确）**

- `writeWorldSave()` / `writeWorldLegacy()` 在主 key 写入成功后，会尝试删除对应 temp key；该删除操作失败不会改变 `success` 返回结果。
- 因此，写入接口返回 `success` 只代表主数据写入成功，不代表 temp key 一定已清理。
- 阶段 A 的完成验证必须继续独立检查 primary 与 temp：temp 不存在可以通过；temp 存在则必须通过对应反序列化校验，并与 primary 所代表的目标内容一致。不得仅凭写入返回 `success` 跳过 temp 检查。
- 不得因为 temp 残留本身就把主 key 已成功写入判定为失败；应按本方案既定的残留验证规则处理。

**`executeRegistryStep`（阶段 A，修订一 + 表达式修正）**

``` ts
function executeRegistryStep(p: ProgressRecord): StepResult {
  // 已 done → 只验证
  if (p.registryStep.status === 'done') {
    const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
    if (!probe.ok) return { ok: false, error: `索引不可读: ${probe.code}`, code: probe.code }
    if (probe.source === 'empty')
      return { ok: false, error: 'registryStep 已 done 但索引不存在', code: 'registry_missing' }
    if (!probe.targetMeta) return { ok: false, error: 'registryStep 已 done 但目标 WorldMeta 消失' }
    if (JSON.stringify(probe.targetMeta) !== JSON.stringify(p.expectedWorldMeta))
      return { ok: false, error: 'registryStep 已 done 但 WorldMeta 与预期不一致' }
    if (probe.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID)
      return { ok: false, error: 'registryStep 已 done 但 currentWorldId 不正确' }
    return { ok: true, skipped: true }
  }

  // 写 pending
  p.registryStep = { status: 'pending', startedAt: Date.now() }
  const w1 = writeProgressRecord(p)
  if (!w1.ok) return { ok: false, error: `写 registryStep.pending 失败: ${w1.error}` }

  const probe = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!probe.ok) {
    p.registryStep = { status: 'error', error: probe.code }
    writeProgressRecord(p)
    return { ok: false, error: `索引不可读: ${probe.code}`, code: probe.code }
  }

  let wrote = false

  if (probe.targetMeta === null) {
    // 情况 A：目标不存在（含 source==='empty' / 'primary' / 'temp_only'）
    const base = probe.registry                 // empty 分支即为内存构造的空索引
    const targetRegistry: WorldRegistry = {
      schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION,
      currentWorldId: MIGRATION_TARGET_WORLD_ID,
      worlds: [...base.worlds, p.expectedWorldMeta],
    }
    const wr = saveWorldRegistry(targetRegistry)
    if (wr.status === 'error') {
      p.registryStep = { status: 'error', error: wr.error }
      writeProgressRecord(p)
      return { ok: false, error: `索引写入失败: ${wr.error}` }
    }
    wrote = true
  } else {
    // 情况 B：目标已存在 → 不写入，只验证三项
    if (JSON.stringify(probe.targetMeta) !== JSON.stringify(p.expectedWorldMeta))
      return { ok: false, error: '已存在 WorldMeta 与预期不一致，冲突中止（不覆盖）' }
    if (probe.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID)
      return { ok: false, error: '已存在目标世界但 currentWorldId 未指向迁移目标，中止（不自动修正）' }
  }

  // 回读：只读探测再验证
  const verify = probeRegistry(MIGRATION_TARGET_WORLD_ID)
  if (!verify.ok) return { ok: false, error: `回读索引失败: ${verify.code}`, code: verify.code, targetWritten: wrote }
  if (verify.source === 'empty')
    return { ok: false, error: '回读后索引不存在', targetWritten: wrote }
  if (!verify.targetMeta) return { ok: false, error: '回读后目标 WorldMeta 不存在', targetWritten: wrote }
  if (JSON.stringify(verify.targetMeta) !== JSON.stringify(p.expectedWorldMeta))
    return { ok: false, error: '回读后 WorldMeta 与预期不一致', targetWritten: wrote }
  if (verify.registry.currentWorldId !== MIGRATION_TARGET_WORLD_ID)
    return { ok: false, error: '回读后 currentWorldId 未指向迁移目标', targetWritten: wrote }

  // 只有本次实际写入过，才校验原有世界条目保留
  if (wrote) {
    for (const old of probe.registry.worlds) {
      const after = verify.registry.worlds.find(w => w.worldId === old.worldId)
      if (!after || JSON.stringify(after) !== JSON.stringify(old))
        return { ok: false, error: '写入后原有世界条目发生变化', targetWritten: true }
    }
  }

  p.registryStep = { status: 'done', completedAt: Date.now() }
  const w2 = writeProgressRecord(p)
  if (!w2.ok) return { ok: false, error: `写 registryStep.done 失败: ${w2.error}`, targetWritten: true }
  return { ok: true }
}
```

**表达式修正说明**：原 `if (wrote && probe.source !== 'temp_only' ? true : wrote)` 等价于 `if (wrote)`，但可读性差且易误读。现统一为 `if (wrote)`：只要本次实际写入了新索引，就检查写入前已有世界条目是否全部保留；空索引（`source==='empty'`）时 `probe.registry.worlds` 为空数组，循环自然不执行，行为不变。

### 7.3 阶段 A 严格性

必须同时满足：存档与来源一致、遗产与来源一致、`WorldMeta` 等于 `expectedWorldMeta`、`currentWorldId === 'world-migrated-v1'`。任一不满足 → 中止，不覆盖、不修正、不自动切档。

### 7.4 阶段 B（只读）

1.  `probeRegistry()`：`ok:false` → 对应错误码；`source==='empty'` → **`registry_missing`**（不重建）；`source==='temp_only'` → `registry_intermediate`；`targetMeta===null` → `target_world_missing`。
2.  `deletedAt !== null` → warning，继续。
3.  **不检查** `currentWorldId`。
4.  **不比对** `name` / `updatedAt` / `lastPlayedAt` / `deletedAt`。
5.  目标四 key 快照：存档 primary 空 → 允许（warning）；非空必须 `valid`。存档 temp 非空必须 `valid` 且与 primary 一致。遗产 primary 空 → `target_legacy_missing`；非空必须 `valid`。遗产 temp 非空必须 `valid` 且与 primary 一致。
6.  **不比对** `saveExpectedSerialized` / `legacyExpectedSerialized`。

### 7.5 两阶段对照

| 维度             | 阶段 A                          | 阶段 B                  |
|:-----------------|:--------------------------------|:------------------------|
| 旧来源           | 必须验证                        | 完全不涉及              |
| 存档内容         | 等于 `saveExpectedSerialized`   | 当前格式合法即可        |
| 存档存在性       | 非 `none` 来源时必须存在        | 可合法缺失              |
| 遗产内容         | 等于 `legacyExpectedSerialized` | 当前格式合法即可        |
| 遗产存在性       | 必须存在                        | 必须存在                |
| `WorldMeta`      | 等于 `expectedWorldMeta`        | 只要求 `worldId` 存在   |
| `currentWorldId` | 必须等于迁移目标                | 不检查                  |
| 索引 `empty`     | 可写入创建                      | `registry_missing` 错误 |
| 写入             | 可能                            | 零写入                  |

------------------------------------------------------------------------

## 八、runMigration

``` ts
function runMigration(): MigrationResult {
  const p0 = phase0()
  if ('skipped' in p0 && p0.skipped) return { ok: true, skipped: true, reason: p0.reason }
  if (!p0.ok) return { ok: false, error: p0.error, code: p0.code }

  if (p0.mode === 'B') {
    const b = runPhaseBCheck(p0.progress)       // 纯只读
    if (!b.ok) return { ok: false, code: b.code, error: b.error }
    return { ok: true, completed: true, phase: 'B', warnings: b.warnings }
  }

  const { progress, selectedSave, targetLegacyProfile } = p0

  { const r = executeSaveStep(progress, selectedSave)
    if (!r.ok) return { ok: false, error: r.error, targetWritten: r.targetWritten } }

  { const r = executeLegacyStep(progress, targetLegacyProfile)
    if (!r.ok) return { ok: false, error: r.error, targetWritten: r.targetWritten } }

  { const r = executeRegistryStep(progress)
    if (!r.ok) return { ok: false, error: r.error, targetWritten: r.targetWritten } }

  if (!areAllStepsTerminal(progress))
    return { ok: false, code: 'record_inconsistent', error: '步骤未全部终态却走到收尾' }

  if (progress.completedAt === undefined) {
    progress.completedAt = Date.now()
    const w = writeProgressRecord(progress)
    if (!w.ok) return { ok: false, error: `写入 completedAt 失败: ${w.error}`, targetWritten: true }
  }

  if (!isMigrationCompleted(progress))
    return { ok: false, code: 'record_inconsistent', error: '收尾后仍不满足完成条件' }

  return { ok: true, completed: true, phase: 'A' }
}
```

``` ts
function areAllStepsTerminal(p: ProgressRecord): boolean {
  const saveOk = (p.saveStep.status === 'done' || p.saveStep.status === 'skipped')
  return saveOk && p.legacyStep.status === 'done' && p.registryStep.status === 'done'
}
function isMigrationCompleted(p: ProgressRecord): boolean {
  return p.completedAt !== undefined && Number.isFinite(p.completedAt) && areAllStepsTerminal(p)
}

type MigrationResult =
  | { ok: true; skipped: true; reason: string }
  | { ok: true; completed: true; phase: 'A' | 'B'; warnings?: string[] }
  | { ok: false; error: string; code?: string; targetWritten?: boolean }
```

------------------------------------------------------------------------

## 九、状态机与写入失败规则

步骤顺序：saveStep → legacyStep → registryStep → 收尾。每次写入前写 pending，写入后纯解析校验，成功后写 `done`。任何 `writeProgressRecord` 失败 → 立即终止。

**时序硬约束**：首次进度记录持久化（§4.4 步骤 4）成功之前，不得执行任何目标存档 / 遗产 / Registry 写入。

------------------------------------------------------------------------

## 十、恢复与异常场景

### 10.1 既有

| 场景                       | 要点                                     |
|:---------------------------|:-----------------------------------------|
| A 首次中断后恢复           | 沿用记录、来源重验、从首个未完成步骤继续 |
| B 目标已写但 done 记录失败 | 补记 done，不重复覆盖                    |
| C 旧来源变化               | 先比 source 再比 raw，变化即中止         |
| D `corrupted` + 旧数据全无 | 异常中止，不建世界                       |
| E 目标 temp 残留           | 一致允许；不一致/损坏中止                |

### 10.2 阶段 A 异常

| \#  | 场景                                             | 期望                           |
|:----|:-------------------------------------------------|:-------------------------------|
| 1   | 目标存档 primary 被删除                          | done 分支报错                  |
| 2   | 存档 primary 损坏且 temp 无效                    | 中止                           |
| 3   | 目标遗产 primary 缺失                            | 中止                           |
| 4   | 遗产 primary 损坏且 legacyTemp 无效              | 中止                           |
| 5   | 存在不一致的临时数据                             | 中止                           |
| 6   | 索引无目标世界                                   | 情况 A 写入；写入后仍无 → 失败 |
| 7   | `WorldMeta` 一致但 `currentWorldId` 不是迁移目标 | 中止，不自动修正               |
| 8   | 首次进度记录写入失败                             | 终止，不写任何目标数据         |
| 9   | 构造的 ProgressRecord 未通过校验                 | 终止，不写任何目标数据         |

### 10.3 阶段 B

| \#  | 场景                              | 期望                                           |
|:----|:----------------------------------|:-----------------------------------------------|
| 1   | 玩家切换当前世界                  | 通过（不检查 `currentWorldId`）                |
| 2   | 玩家重命名迁移世界                | 通过                                           |
| 3   | 玩家软删除迁移世界                | 通过 + warning                                 |
| 4   | 目标世界被永久清除                | `target_world_missing`                         |
| 5   | 存档变化、`runId` 更新            | 通过                                           |
| 6   | 遗产正常结算变化                  | 通过                                           |
| 7   | 阶段 A 数据与预期不一致           | 中止（严格性不放宽）                           |
| 8   | 索引主空 + temp 有效              | `registry_intermediate`，不提升                |
| 9   | 索引主/temp 不一致                | `registry_conflict`                            |
| 10  | 索引读取异常                      | `registry_read_error`                          |
| 11  | 已完成但旧存档/旧遗产被删除或损坏 | 不受影响（阶段 B 不检查旧来源）                |
| 12  | 已完成但索引主、临时 key 均不存在 | **`registry_missing`，不自动重建**（本次新增） |
| 13  | 索引 `empty` 时首次迁移           | 阶段 A 正常写入创建；不算异常                  |

------------------------------------------------------------------------

## 十一、全文一致性检查

| 检查项                                                             | 结果                                                                             |
|:-------------------------------------------------------------------|:---------------------------------------------------------------------------------|
| `RegistryProbe` 类型 / 矩阵 / 阶段 A / 阶段 B 对 `empty` 一致      | ✅ 类型含 `empty`；矩阵含”双不存在”；阶段 A 可写入；阶段 B 报 `registry_missing` |
| `buildAndPersistFromScratch` 参数 / 解析职责 / 返回值 / 调用方一致 | ✅ 两个实际调用方均传入 `parsed`；传入时不重复解析，未传入时才自行解析           |
| `absent` / `corrupted` / `valid` / `read_error` 无矛盾             | ✅ §4.3 对照表与 §4.2 主流程一致                                                 |
| 各分支来源解析次数一致                                             | ✅ absent 1 次；corrupted 1 次；valid 未完成 1 次；valid 已完成 0 次             |
| 首次持久化早于所有目标数据写入                                     | ✅ §4.4 顺序 + §九硬约束                                                         |
| 无人生存档 + 遗产有效 → 只迁移遗产                                 | ✅ 组合表 + `saveStep: skipped`                                                  |
| 旧数据均无 → 不建空迁移世界                                        | ✅ `absent` no-op；`corrupted` 中止                                              |
| 未放宽旧来源校验 / 目标验证 / 只读探测 / 阶段 B 零写入             | ✅                                                                               |
| 反序列化接口的空值边界与结果字段名一致                             | ✅ 先判 `raw === null`；遗产取 `.profile`，索引取 `.data`                        |
| 遗产 schema 封装边界一致                                           | ✅ 不引用未导出的信封类型或版本常量                                              |
| 目标存档沿用既有校验                                               | ✅ `writeWorldSave` 委托路径仍执行 `validateGameSave`，失败按写入错误中止        |
| temp 残留语义一致                                                  | ✅ 写入 success 不代表 temp 已删除；阶段 A 仍独立验证 temp                       |
| 其他章节未被无关改写                                               | ✅ 仅涉及本次解析流程修订及对应检查项同步                                        |

------------------------------------------------------------------------

## 十二、自检表

| 编号 | 检查项                                                                           | 结论 |
|:-----|:---------------------------------------------------------------------------------|:-----|
| S1   | `probeRegistry` 无写操作                                                         | ✅   |
| S2   | 主损坏 + temp 有效 → 中止不提升                                                  | ✅   |
| S3   | 主空 + temp 有效 → `temp_only` 只读                                              | ✅   |
| S4   | 双不存在 → `empty`，内存构造不写入                                               | ✅   |
| S5   | 主/temp 不一致 → 冲突中止                                                        | ✅   |
| S6   | 阶段 B `empty` → `registry_missing`，不重建                                      | ✅   |
| S7   | 阶段 A 严格验证保留                                                              | ✅   |
| S8   | 阶段 B 不检查 `currentWorldId`、不比对内容基准                                   | ✅   |
| S9   | 阶段 B 零写入                                                                    | ✅   |
| S10  | `buildAndPersistFromScratch` 不重复读旧 key                                      | ✅   |
| S11  | 传入 `parsed` 时不重复解析，且 absent / corrupted 两个实际调用方均传入           | ✅   |
| S12  | 构造后先 `validateProgressRecord` 再 `writeProgressRecord`                       | ✅   |
| S13  | 首次写入失败不写目标数据                                                         | ✅   |
| S14  | `corrupted + 旧数据全无` → 中止不建世界                                          | ✅   |
| S15  | 表达式统一为 `if (wrote)`，行为不变                                              | ✅   |
| S16  | 字段命名语义一致（预期序列化，非哈希）                                           | ✅   |
| S17  | `absent` 分支先判目标冲突；目标全空后仅解析一次，no-op 与构造共用同一 `parsed`   | ✅   |
| S18  | `corrupted` 分支目标冲突判断通过后仅解析一次，并将 `parsed` 传入构造函数         | ✅   |
| S19  | `valid` 未完成由 `reverifySources()` 解析一次；`valid` 已完成路径 B 不解析旧来源 | ✅   |
| S20  | 对 `deserialize*` 调用前先判 `raw === null`；不向其传入 null                     | ✅   |
| S21  | 遗产有效结果读取 `.profile`，索引有效结果读取 `.data`                            | ✅   |
| S22  | 不显式导入未导出的遗产 `ValidationResult` / envelope / schema 常量               | ✅   |
| S23  | 目标存档通过既有 `validateGameSave`；失败按写入错误中止                          | ✅   |
| S24  | `writeWorldSave` / `writeWorldLegacy` success 后仍独立验证 temp 残留及其内容     | ✅   |

------------------------------------------------------------------------

## 十三、剩余限制

| 限制                               | 说明                                                                                                                                   |
|:-----------------------------------|:---------------------------------------------------------------------------------------------------------------------------------------|
| 多标签页并发无原子性               | 无 CAS / 跨标签页锁，仅”探测 + 回读验证”尽力保护                                                                                       |
| 索引主损坏无法自愈                 | 不借临时 key 提升，主损坏一律中止                                                                                                      |
| `temp_only` 无法自动收敛           | 阶段 B 只能报 `registry_intermediate`                                                                                                  |
| 索引双不存在时阶段 B 无法区分      | 迁移完成后索引被整体删除 → `registry_missing`，与”从未迁移”在阶段 B 无法从索引层区分（但进度记录 `completedAt` 已在 Phase 0 判定路径） |
| 无法区分”正常玩法变化”与”外部损坏” | 阶段 B 只校验格式，格式合法的异常内容无法识别                                                                                          |
| 存档合法缺失边界                   | 人生结束后存档可缺失；进行中被删除无法与正常结束区分                                                                                   |
| 默认遗产字面量需人工同步           | 必须与 `legacy.ts` 默认值一致                                                                                                          |

------------------------------------------------------------------------

## 十四、实施前待核实项与文件范围

### 14.1 实施前核查结果（2026-12-02）

Trae 已按当前工作区实际代码完成五项核查，五项均与本方案兼容。核查结论如下：

| \#  | 核查项                                          | 实际结果                                                                                                                | 方案处理                                                              |
|-----|-------------------------------------------------|-------------------------------------------------------------------------------------------------------------------------|-----------------------------------------------------------------------|
| 1   | `serializeSave()` 与写入字符串是否逐字一致      | `writeSaveByKeys` 使用同一个 `serialized` 字符串写 temp / primary，并以字符串全等回读验证                               | 保留逐字比较，不改深层等价比对                                        |
| 2   | `deserializeWorldLegacy()` 的返回字段与遗产信封 | 有效结果字段为 `.profile`；遗产信封 `schemaVersion` 为 1；`WorldLegacyEnvelope` 与 `WORLD_LEGACY_SCHEMA_VERSION` 未导出 | 只调用已导出的反序列化 / 写入接口；不引用内部 envelope 类型或版本常量 |
| 3   | `deserializeWorldRegistry()` 是否返回 `empty`   | 类型体系包含 empty，但该函数本身只处理非空字符串；`empty` 由调用方在 `raw === null` 时判定                              | `probeRegistry` 先判 raw null，再调用反序列化函数                     |
| 4   | `WORLD_REGISTRY_SCHEMA_VERSION` 实际值          | 已导出，运行值为 `1 as const`                                                                                           | 内存构造空索引时引用该常量，不硬编码                                  |
| 5   | 世界存档 / 遗产写入的 temp 清理失败语义         | 主 key 写入成功后，temp 删除失败不改变 `success` 返回值                                                                 | success 不等于 temp 已清理；阶段 A 必须独立检查 temp                  |

**由核查结果明确的实施边界**

1.  `deserializeWorldLegacy(raw)` 的有效结果使用 `.profile`；`deserializeWorldRegistry(raw)` 的有效结果使用 `.data`。迁移实现不得把两者当成同一字段名。
2.  `deserializeWorldLegacy()` / `deserializeWorldRegistry()` 均接收非空字符串。调用方必须先判断 `raw === null`，再决定是否调用反序列化函数。
3.  `WORLD_LEGACY_SCHEMA_VERSION`、`WorldLegacyEnvelope` 未导出；`validateWorldLegacyProfile()` 的返回类型 `ValidationResult` 也未导出。迁移模块不得显式导入这些内部类型或常量；按本方案使用已导出的接口即可。
4.  `writeWorldSave()` 委托的 `writeSaveByKeys()` 在写入前执行 `validateGameSave(save)`。迁移目标存档必须通过既有 GameSave 校验；若校验或写入失败，按既有失败规则终止。
5.  `writeWorldSave()` / `writeWorldLegacy()` 返回 success 不保证 temp 已清理。阶段 A 必须继续独立验证 temp 是否存在、是否有效，以及是否与 primary 所代表的目标内容一致。

**核查结论：五项全部兼容，不需要改变迁移状态机、来源选择规则或双路径设计。** 本节不替代正式实施时对当前代码的再次核对；若实施前 `main` 分支发生变化，应重新核查相关接口。

### 14.2 文件范围

| 文件                            | 动作       |
|:--------------------------------|:-----------|
| `src/save/saveMigration.ts`     | 新增       |
| `src/save/migrationSelfTest.ts` | 新增       |
| `src/save/index.ts`             | 仅追加导出 |

``` bash
npx tsc --noEmit
npx tsx src/save/selfTest.ts
npx tsx src/save/worldSelfTest.ts
npx tsx src/save/migrationSelfTest.ts
```

自测须新增覆盖：索引 `empty` 的创建路径（阶段 A）与拒绝路径（阶段 B）；`buildAndPersistFromScratch` 在 `parsed` 传入/未传入两种模式下的行为一致性；首次进度记录写入失败时四个目标 key 均不存在；`corrupted + 旧数据全无` 不创建 WorldMeta。

------------------------------------------------------------------------

# 交付报告

**1. 两项修订修改的章节**

| 修订                                  | 章节                                                                                                                                                                                                                    |
|:--------------------------------------|:------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------|
| 一：`RegistryProbe` 增加 `empty`      | §3.3（类型、`empty` 构造代码、状态矩阵、使用边界）；§7.2（`executeRegistryStep` 已 done 分支与回读分支对 `empty` 的处理）；§7.4（阶段 B `registry_missing`）；§7.5（对照表新增两行）；§10.3 第 12/13 项；§11、§12 S4/S6 |
| 二：`buildAndPersistFromScratch` 契约 | §4.2（两处调用改为新签名）；新增 §4.4（职责 1/2/3 + 完整伪代码 + 首次持久化顺序 + 返回语义）；§4.3（四种进度记录状态对照表）；§9（时序硬约束）；§10.2 第 8/9 项；§12 S10–S14                                            |
| 表达式整理                            | §7.2（`if (wrote)` + 修正说明）                                                                                                                                                                                         |

**2. `RegistryProbe` 完整类型与状态矩阵**

类型见 §3.3，新增分支：

``` ts
| { ok: true; source: 'empty'; registry: WorldRegistry; targetMeta: null }
```

空索引在内存中构造为 `{ schemaVersion: WORLD_REGISTRY_SCHEMA_VERSION, currentWorldId: null, worlds: [] }`，不调用 `saveWorldRegistry()`，不 `setItem` / `removeItem`。

矩阵见 §3.3（10 行），其中”双不存在 → `ok: empty`“为本次新增；其余 9 行保持既有规则不变。

**3. `buildAndPersistFromScratch()` 职责、调用方式、首次写入顺序**

- 签名：`(origin: 'absent' | 'corrupted', backup, registryProbe, parsed?)`
- 只用 `backup`，不重读旧 key；有 `parsed` 时直接用，无则调用唯一权威解析函数。
- 组合行为见 §4.4 职责 2 表格。
- 构造 `ProgressRecord` → `validateProgressRecord` → `writeProgressRecord`（含回读）→ 成功才返回。
- 首次写入顺序：备份（Phase 0 A1）→ 解析 → 构造+校验 → 持久化+回读 → 才允许目标数据写入。
- 返回：`mode:'A'` / `skipped` / `ok:false` 三种，异常不伪装成 no-op。

**4. `absent` 与 `corrupted` 对照**

见 §4.3 完整表格。关键差异：

| 维度                    | `absent`          | `corrupted`              |
|:------------------------|:------------------|:-------------------------|
| 目标全空 + 旧数据均无   | no-op 成功        | **异常中止**（不建世界） |
| 目标全空 + 至少一方有效 | 新建              | 重建                     |
| 目标有任一              | `target_conflict` | `target_conflict`        |
| 是否保留损坏记录        | 无记录            | 保留原损坏记录（不覆盖） |

**5. 此前轮次的全文一致性检查结果**

此前轮次的 8 项检查全部通过。本次最终整合后，§十一增加了解析次数与调用方一致性检查，最终检查项目共 13 项，详见正文 §十一。

**6. 仍未解决的逻辑矛盾**

经检查**未发现新的逻辑矛盾**。以下两点为既定设计选择，已在 §十三 明确记录，不属于矛盾：

1.  阶段 B 在索引双不存在时无法区分”索引被删除”与”从未创建”——但由于 Phase 0 已根据 `completedAt` 决定走路径 B，该歧义不影响判定结果，只影响错误码语义（统一报 `registry_missing`）。
2.  `temp_only` 索引在阶段 B 只能报中间状态，无法安全收敛；这是”只读探测”约束下的必然结果。

**7. 此前轮次声明**

此前方案修订轮次仅修改方案文档内容，未修改、未创建、未删除任何源代码文件、测试文件或配置文件；未开始 W1-C 代码实施。

**8. 本次最终整合修订**

| 修订                         | 章节                              | 内容                                                                                                    |
|:-----------------------------|:----------------------------------|:--------------------------------------------------------------------------------------------------------|
| 一：`absent` 分支解析复用    | §4.2                              | 目标冲突判断前置；解析一次并构造 `ParsedSources`；no-op 与构造共用解析结果                              |
| 二：`corrupted` 分支解析复用 | §4.2                              | 保持目标冲突优先；解析一次并将 `parsed` 传入构造函数                                                    |
| 三：调用方与函数契约明确     | §4.4                              | 明确两个实际调用方均传入 `parsed`；未传入时才由函数自行解析                                             |
| 四：全文一致性同步           | §11、§12                          | 增加解析次数检查；细化 S11；增加 S17–S19                                                                |
| 五：§14.1 五项核查结果整合   | §3.2、§4.4、§7.2、§11、§12、§14.1 | 明确 `.profile` / `.data`、raw null 判定、内部类型不可导入、`validateGameSave` 前置校验及 temp 残留语义 |

**解析次数最终约束**

- `absent`：1 次。
- `corrupted`：1 次。
- `valid` 未完成：1 次（由 `reverifySources()` 执行）。
- `valid` 已完成：0 次。

本次整合以此前完整 814 行方案为底稿，保留 §0–§14 的既有设计与交付报告，并将最后确认的 §4.2 / §4.4 修订合并到正文；未要求用户手工替换或拼接章节。

**9. 最终声明**

本文件是 W1-C 方案的完整整合稿，不是代码实施指令的单独任务授权。§14.1 五项实施前核查已由 Trae 按当前工作区代码完成且全部兼容；本次将其结论和实现边界写入方案。正式实施前如 `main` 分支发生变化，仍须重新核对相关接口。

截至本版定稿，未修改、未创建、未删除任何源代码文件、测试文件或配置文件；未开始 W1-C 代码实施。本次文档修订不构成代码实施授权。

完成后停止，等待用户审阅与明确授权。
