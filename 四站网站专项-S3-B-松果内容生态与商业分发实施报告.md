# 四站网站专项 S3-B：松果内容生态与商业分发实施报告

- 分支：`codex/four-sites-s1-baseline`（本地，未合并 main、未推送、未公开部署）
- 基线：`d3faf3e`（S3-A 验收通过）
- 本轮代码提交：
  - **`8f14f85`** S3-B1：松果内容生态与作品公开元数据（30 文件，+1252 / −161）
  - **`f5a2a65`** S3-B2：松果免费广告商业分发资格（17 文件，+667 / −9）
  - 本报告与两周试玩脚本为紧随其后的独立本地提交
- 测试环境：Node v24.22.1（独立运行时）＋ `tsx`（npx 缓存）＋ Chromium；npm 不可用，全部以 `node <cli>` 直调

标注：【事实】= 源码 / 命令输出可直接佐证；【建议】= 尚未实施。

---

## 1. 两批提交的范围

### 1.1 S3-B1（`8f14f85`）

| 文件 | 改动 |
| --- | --- |
| `src/data/siteCategories.ts`（新增） | 站点分类定义下沉数据层：`SiteCategoryDef`、`KUAIYUE_SITE_CATEGORIES`（十类）、`isKuaiyueSiteCategoryId`、`getKuaiyueCategoryName`、`isValidNpcSiteMeta`、`copyNpcSiteMeta` |
| `src/data/kuaiyueContent.ts`（新增） | 松果专属内容池：18 个原创笔名、20 份作品模板（十类各 2 份）、`selectKuaiyueBookTemplate` 确定性排重 |
| `src/types/platform.ts` / `src/types/platformV3.ts` | 新增可选作品级元数据 `NpcBookSiteMeta { categoryId; synopsis }`；`NPCCreator.siteMeta?`、`NPCBook.siteMeta?` |
| `src/engine/platformNpcWork.ts` | `rollNpcProfile` 增加 `activeTitles` 参数；松果走专属笔名池与模板池 |
| `src/engine/platformEngine.ts` / `platformEngineV3.ts` | 生成与补位时收集本站 ACTIVE 作品标题用于排重，写入 `siteMeta` |
| `src/save/platformMigrationV3.ts` | v2 → v3 迁移透传合法 `siteMeta` |
| `src/save/platformValidatorV3.ts` / `saveValidator.ts` | 可选字段结构校验（存在才校验，不进必填列表） |
| `src/components/showcase/platformShowcase.ts` | 公开作品条目透出 `categoryId` / `synopsis`（只来自作品自身保存的元数据） |
| `src/components/site/kuaiyueCategories.ts` | 改为引用数据层分类表，`categoryIdOfBook` 优先用保存的分类 ID |
| `src/components/site/KuaiyueHomePage.tsx` | 概览与分类说明改为真实口径文案，删除开发阶段说明 |
| `src/data/platforms.ts` | 松果 tagline / description 按补充指令改写 |
| `src/engine/platformBehaviorBaseline.ts`、`platformBehaviorLongBaseline.ts`、`platformBehaviorSelfTest.ts` | 基线显式重捕获（原因见 §3） |
| `src/engine/kuaiyueContentSelfTest.ts`（新增） | S3-B1 专项自测 51 项 |
| `tests/kuaiyue-site.spec.ts`、`tests/site-framework.spec.ts` | 专项浏览器用例 1 条 + 按真实行为调整的旧断言（依据见 §7.2） |
| `s3-screenshots/*` | 松果分类书库、NPC 作品详情 2 张新增，其余 7 张随新内容更新 |

### 1.2 S3-B2（`f5a2a65`）

| 文件 | 改动 |
| --- | --- |
| `src/data/commercialRules.ts`（新增） | `FREE_AD_DISTRIBUTION_PLATFORMS = ['KUAIYUE']`、`supportsFreeAdDistribution` |
| `src/engine/commercialEligibility.ts`（新增） | 公共商业分发资格判定（纯函数，不读写存档、不结算、不消耗随机数） |
| `src/engine/careerEngine.ts` | 日结收益门槛改调 `hasAdRevenueEligibility`；20 万字阶段文案按 `businessModel` 分流 |
| `src/components/showcase/platformShowcase.ts` | 推荐 / 榜单候选改用 `hasCommercialDistribution` |
| `src/components/site/SiteAuthorCenter.tsx` | 作者中心新增 `author-commercial-status` 状态行 |
| `src/components/WriterWorkModal.tsx` | 写作工坊新增 `workshop-commercial-status` 状态行 |
| `src/components/site/NovelSiteOverlay.tsx`、`KuaiyueHomePage.tsx` | 注释与口径说明同步 |
| `src/engine/commercialEligibilitySelfTest.ts`（新增） | 按任务书 12 场景组织的专项自测 36 项 |
| `tests/kuaiyue-site.spec.ts` | 专项浏览器用例 1 条 |

---

## 2. 平台定位与内容素材（S3-B 补充指令落地）

【事实】松果定位改写为「泛资讯基因的免费阅读平台」：

- `tagline`：`泛资讯基因的免费阅读平台`；
- `description`：免费阅读加广告分成；读者由资讯与搜索入口转化而来，站内原创签约与渠道授权内容并存；
  低门槛、强情绪的商业小说是基本盘，现实热点、年代故事与品质类型文学同属生态的一部分。

【事实】【建议】未虚构尚未实现的业务：内容池里没有渠道授权记录、版权归属、独家合同或跨平台分发记录，
也没有在文案中暗示这些能力已经存在。

【事实】作品素材与「创作风格 / 更新习惯」彻底分离：
`NPCCreatorStyle`（含断更、爆更等行为）仍只影响数值与风格，**不再决定书名**；
松果书名一律来自作品模板池（书名 + 分类 + 简介）。

【事实】20 份模板覆盖十类商业分类（每类 2 份），并按补充指令分散在六种表达方向上：

| 方向 | 代表模板 |
| --- | --- |
| 家庭矛盾与情感冲突 | 《离婚那天她升了职》《我们的十年没有结局》 |
| 身份反转与阶层逆袭 | 《全服第一菜鸟》《重生后我把房贷还清了》 |
| 重生、创业与财富积累 | 《重生后我把房贷还清了》《电竞陪练日记》 |
| 强冲突、快节奏幻想 | 《山河剑令》《第七个来电》《末日后第七年》 |
| 年代记忆、小城生活与社会热点 | 《小城照相馆》《九十年代的车间》《我在城中村开便利店》 |
| 有独立表达的类型文学 | 《江南织造局》《归墟问道》《雾锁旧公寓》 |

【事实】模板数量不计入真实公开作品：只有被引擎实际生成、写入存档、且处于 `ACTIVE / HIATUS` 的作品
才会出现在站内；内容池本身不出现在任何读者页面。

---

## 3. 模拟稳定性与随机序列验证

【事实】改造刻意复用 `rollNpcProfile` 的既有随机取值过程：

- 每个 NPC 仍是 **11 次随机调用**，顺序不变：
  风格 → 质量区间 → 商业区间 → 梗区间 → 笔名 → 书名 → 热度 → 字数 → 追读率 → 连续更新 → 书龄；
- 松果笔名与书名各消耗 **1 次**（模板下标），与非松果平台的 `randomPick(NPC_BOOK_TITLES[style])` 次数一致；
- 排重不额外抽随机数：`selectKuaiyueBookTemplate(起始下标, 在更标题)` 从起始下标向后**确定性顺延**，
  池耗尽时回退到起始下标（允许合理重复）；
- 非松果平台内容池完全未改（书名池仍按风格划分）。

【事实】基线显式重捕获后的验证结果：**随机序列未变，只有内容摘要变化**。

| 项目 | 变化 |
| --- | --- |
| 初始 NPC 随机调用次数 | 220 → 220 |
| 初始 raw / semantic 摘要 | `715001ee` / `707c022e` → `0c40b32b` / `e8ae1e78` |
| 365 日模拟四组 `finalRngCallsBeforeProbe` | 37919 / 39384 / 39254 / 39950（**与 S3-A 完全一致**） |
| 365 日四组 `dailyCounts`（含每日 rngCalls 100/104/104/103/104/102/104） | **逐日元组完全一致** |
| 四组初始 / 最终生态体积（字节） | 8175→8637、22932→23304；8175→8637、33401→33818；8190→8628、22327→22955；8174→8659、35328→35873 |
| 四组四种摘要（raw / semantic / leaderboard / npc） | 全部变化（因每条松果作品多了 `siteMeta`） |

【事实】`platformBehaviorSelfTest` G 组的硬编码体积 8175 / 22932 显式改为 8637 / 23304，
并在注释中写明「松果作品新增站点分类与简介公开元数据后重新捕获」；
`platformBehaviorLongBaseline` 头部注释同口径说明。
【事实】未改动任何随机调用次数、状态或 `dailyCounts` 断言来「迁就」新内容。

---

## 4. 公开元数据：结构、生成、迁移与校验

### 4.1 结构（属于作品，不属于作者）

```ts
// src/types/platform.ts / platformV3.ts
export interface NpcBookSiteMeta {
  /** 站点分类 ID，必须来自 KUAIYUE_SITE_CATEGORIES */
  categoryId: string
  /** 作品简介（公开信息） */
  synopsis: string
}

interface NPCCreator { /* …既有字段… */ siteMeta?: NpcBookSiteMeta }
interface NPCBook    { /* …既有字段… */ siteMeta?: NpcBookSiteMeta }
```

【事实】字段挂在作品上（v2 `NPCCreator` 一人一书、v3 `NPCBook`），不挂作者；
不替代全局六题材体系，也不新增第七种题材；**未升级存档版本号**。

### 4.2 生成路径

| 路径 | 实现 | 结果 |
| --- | --- | --- |
| 新世界初始化 | `generateInitialNpcs` 收集本站 ACTIVE 标题 → `generateNPC(..., activeTitles)` | 松果新作品带真实分类与简介 |
| NPC 后续补位（v2） | `respawnNPCs` 同样先收集本站 ACTIVE 标题 | 补位作品同样带元数据，且优先避开在用标题 |
| v3 补位 | `simulatePlatformDailyV3` resupply 收集标题 | 同上 |
| v2 → v3 迁移 | `platformMigrationV3` 用 `copyNpcSiteMeta` 透传 | 合法则保留，非法或缺失 → `undefined` |
| 旧作品加载 | 校验只在字段存在时执行 | 缺失即保持未分类，正常读取 |

### 4.3 校验规则（可选字段，不进必填）

- v3 `platformValidatorV3`：`BOOK_REQUIRED_KEYS` 保持原 14 个字段不变；
  `BOOK_KEYS = [...BOOK_REQUIRED_KEYS, 'siteMeta']`；`siteMeta` 存在时校验
  「是对象、无未知键、`categoryId` 在十类白名单内、`synopsis` 为非空字符串」。
- v2 `saveValidator.validatePlatformNpcs`：同样只在 `siteMeta !== undefined` 时校验对象、
  分类白名单与非空简介。
- 【事实】不修改旧书书名、作者、历史记录，也不猜测旧书题材。

---

## 5. 商业分发资格：实际代码口径（S3-B2）

### 5.1 判定表

| 函数 | 适用对象 | 判定 |
| --- | --- | --- |
| `usesFreeAdDistribution(p)` | 松果且 `publication` 存在 | 命中新口径 |
| `hasCommercialDistribution(p)` | 展示层（推荐 / 榜单候选、作者中心） | 新口径 → 首章公开 + 已签约 + 有公开章节 + 未停更；其余 → 已上架（`dayLaunched` 且阶段为 `LAUNCHED / SERIALIZING / COMPLETED`） |
| `hasAdRevenueEligibility(p)` | 日结收益门槛 | 新口径同上；启用 publication 的其他平台 → `signed && dayLaunched !== undefined`；无 publication 的历史作品 → `signed` |
| `evaluateCommercialDistribution(p)` | 文案与状态标签 | 返回 `ELIGIBLE / NO_PUBLIC_CHAPTER / NOT_SIGNED / NO_PUBLISHED_CONTENT / ABANDONED / LEGACY_MECHANISM` |

【事实】核心条件（`hasFreeAdEligibility`）：
`stage !== 'ABANDONED' && publication.firstPublishedDay !== undefined && signed && totalChapters > 0`。
**不再要求 200,000 字**，也**不因取得资格而把作品推进到 `LAUNCHED`**。

【事实】状态文案：

| code | label | detail |
| --- | --- | --- |
| `ELIGIBLE` | 已开启 | 按真实曝光结算广告收益；没有曝光就不会产生收益。 |
| `NO_PUBLIC_CHAPTER` | 未开启 | 首章尚未公开，公开后才能进入广告分发。 |
| `NOT_SIGNED` | 未开启 | 作品尚未签约，公开章节暂不参与广告分成。 |
| `NO_PUBLISHED_CONTENT` | 未开启 | 暂无已公开章节，无法进入广告分发。 |
| `ABANDONED` | 未开启 | 作品已停更，不再参与广告分发。 |
| `LEGACY_MECHANISM` | 按原机制 | 未启用免费广告发表流程，商业规则与以前一致。 |

### 5.2 四处接入

| 接入点 | 位置 | 行为 |
| --- | --- | --- |
| 日结收益门槛 | `careerEngine.dailyTickWriter` 第 4 步 | `if (hasAdRevenueEligibility(next))`；`FREE_AD` 公式、匹配度系数、分成倍率、首日 ×2 全部保留 |
| 推荐 / 榜单候选 | `platformShowcase.getShowcaseShelfBooks(..., false)` | 仅 `hasCommercialDistribution` 的作品进入候选与站点榜单 |
| 作者中心 | `SiteAuthorCenter` | 每部作品一行 `data-testid="author-commercial-status"`，含 `data-eligible` |
| 写作工坊 | `WriterWorkModal` | `data-testid="workshop-commercial-status"`，含 `data-eligible` |

### 5.3 阶段通知的分流（不把二十万字描述成开始广告收益）

| 平台 | 20 万字日志 | 首日 ×2 日志 |
| --- | --- | --- |
| 免费广告（松果） | 《X》满 200,000 字，进入平台重点运营阶段，站内分发继续加大。 | 《X》进入重点运营首日，平台加大站内分发。 |
| 其他平台 | 《X》满 200,000 字，正式上架！首订大战开始。 | 《X》上架首日首订结算！ |

【事实】`LAUNCHED`、`dayLaunched`、`trySerializing`、×2 收益、热度 +40、追读 +0.1 等既有阶段奖励全部保留，
仅改写面向免费模式的文案；不新增热度或追读奖励。

### 5.4 保留不变（逐项核对）

- 签约难度、字数门槛（30,000）与随机判定公式（`algorithmScore × U(0.9,1.1) ≥ threshold`）；
- `FREE_AD` 收益公式 `曝光/1000 × 0.5 × 0.4 × matchMultiplier`；
- 日结曝光、市场波动、成长曲线、黑马触发、平台模拟与危机链；
- 作品阶段机 `CONCEPT → SIGNED → LAUNCHED → SERIALIZING → COMPLETED/ABANDONED`；
- 写作动作权限与完结条件；既有阶段成长奖励。

---

## 6. 新旧平台经营行为差异

| 项目 | 书盟（订阅制）/ 无 publication 历史作品 | 松果（免费广告 + publication） |
| --- | --- | --- |
| 签约 | 30,000 字 + 算法分判定（不变） | 同左（不变） |
| 收益资格 | 订阅：`signed && dayLaunched`；历史作品：`signed` | **首章公开 + 已签约 + 有公开章节 + 未停更** |
| 20 万字 / `LAUNCHED` | 上架后才有订阅收益 | 保留为经营成长里程碑；不再作为广告收益前提 |
| 对外候选 | 已上架作品 | 取得商业分发资格的作品 |
| 公开目录 | 已上架作品 | 已公开章节的作品（**含未签约**），可搜索、可看详情 |
| 未签约公开作品 | 原始机制下不产生收益 | 可搜索、可进普通书库，但**不进入推荐/榜单候选、不产生广告收入** |
| 阶段通知 | 「首订大战」等订阅语义 | 「重点运营阶段 / 加大站内分发」 |
| 作者中心 / 工坊 | 「按原机制」 | 「已开启 / 未开启 + 具体原因」 |

---

## 7. 测试：命令与真实结果

### 7.1 本轮实测（全部在本机执行，未使用历史结果代替）

| 步骤 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript | `node node_modules/typescript/bin/tsc -p tsconfig.json` | **通过，exit 0** |
| 构建 | `node node_modules/vite/bin/vite.js build` | 成功，`dist/assets/index-*.js 641.59 kB`（仅既有 chunk 体积告警） |
| 存档自检 6 组 | `tsx src/save/{selfTest,worldSelfTest,migrationSelfTest,worldSessionSelfTest,worldBootSelfTest,worldCreationSelfTest}.ts` | 523 / 179 / 131 / 36 / 154 / 203，0 失败 |
| v3 持久化 2 组 | `tsx src/save/{v3SaveCommitSelfTest,v3AuthoritySelfTest}.ts` | 143 / 149，0 失败 |
| 平台迁移 | `tsx src/save/platformMigrationV3SelfTest.ts` | 296，0 失败 |
| 平台生态 4 组 | `tsx src/engine/{platformIdSelfTest,platformBehaviorSelfTest,platformParitySelfTest,platformEngineV3SelfTest}.ts` | 21 / 102 / 92 / 116，0 失败 |
| **S3-B1 专项** | `tsx src/engine/kuaiyueContentSelfTest.ts` | **51 通过，0 失败** |
| **S3-B2 专项** | `tsx src/engine/commercialEligibilitySelfTest.ts` | **36 通过，0 失败** |
| 展示适配层 | `tsx src/components/showcase/platformShowcaseSelfTest.ts` | 92，0 失败 |
| Hook 5 组 | `tsx hook-tests/{useGame.platformBehavior,useGame.platformCandidateV3,useGame.session,useGame.worldSwitch,platformShowcaseRender}.test.ts` | 13 / 166 / 242 / 81 / 58，0 失败 |
| 浏览器全量 | 手动起 Vite(4173) → `node node_modules/@playwright/test/cli.js test --workers=1` | **60 / 60 通过（3.4m）** = S3-A 基线 58 + 新增 2 |
| 试玩脚本 | `tsx scripts/kuaiyue-two-week-playthrough.ts` 连跑两次 | 两次输出 SHA-256 一致（可复现） |

【事实】S3-A 基线计数 523/179/131/36/154/203/143/149/296/21/102/92/116 与 13/166/242/81/58/92
全部保持不变，说明本轮未改动存档链、迁移链与结算算法。

### 7.2 修改过的旧断言（附依据，未删除有效断言）

1. `tests/site-framework.spec.ts`：NPC 作品详情简介断言从「必须显示『作者暂未填写简介。』」
   改为「有 `siteMeta.synopsis` 断言该文案，否则断言占位」。
   依据：松果新生成作品已有简介，旧断言会把正确行为判为失败；旧作品占位断言保留。
2. `tests/kuaiyue-site.spec.ts`：分类用例数量断言从「1 本」改为
   `1 + expectedNpcCategoryCount(save, categoryId)` / 按 NPC 数量断言。
   依据：S3-B1 起 NPC 作品按保存的分类进入分类书库，数量由真实世界数据决定。
3. `src/engine/platformBehaviorSelfTest.ts`：G 组体积 8175 / 22932 → 8637 / 23304（原因见 §3）。

### 7.3 S3-B1 自测（51 项）覆盖

| 组 | 覆盖 |
| --- | --- |
| A 内容池 | 18 笔名唯一、20 模板覆盖十类各 2 份、书名唯一、简介非空、分类 ID 全部合法 |
| B 新世界初始化与随机序列 | 松果 4 名 NPC 均带合法 `siteMeta`；220 次随机不变；首条随机值与前序一致 |
| C 排重边界 | 起点被占用时顺延、全部占用时回退起点、不额外消耗随机数、不改历史作品 |
| D 旧档兼容 | 无 `siteMeta` 的旧记录正常加载、保持未分类、不做书名猜测补写 |
| E v2 → v3 迁移 | 元数据随 `book.authorId` 保留；非法元数据丢弃但不阻断迁移；旧作品仍无分类 |
| F v3 原生生成 | 初始化与补位均写入真实分类与简介 |
| G 可选字段校验 | 合法通过；非法分类 / 空简介 / 非对象 / 未知键 / 缺键被拒；必填列表未变 |
| H 展示与分类（含刷新恢复） | 分类按保存 ID 过滤、详情显示保存简介、无分类旧作品仍在全部书库与真实榜单；v2 序列化往返与 v3 JSON 往返后元数据不丢 |

### 7.4 S3-B2 自测（36 项）覆盖任务书 12 场景

| 场景 | 关键断言 |
| --- | --- |
| 1 未公开草稿 | 无资格、不结算、不进公开目录、日结收益不变 |
| 2 首章公开未签约 | 可搜索（公开目录 1 本）、候选 0 本、无收益 |
| 3 签约失败 | `signed=false` 时资格与收益均不成立 |
| 4 公开 + 签约 + 未满二十万字 | 资格成立（`ELIGIBLE`），`stage` 仍为 `SIGNED`，未被推进 |
| 5 日结公式 | 收益与 `曝光/1000×0.5×0.4×匹配度` 一致（容差 10%） |
| 6 无曝光 | 资格成立但收益为 0 |
| 7 不强行插榜 | 未产生真实榜单条目时不生成条目 |
| 8 书盟 | 8a 未上架无收益、8b 上架后有收益、8c 20 万字仍按订阅语义结算 |
| 9 历史松果作品 | 无 publication 的旧作品按原机制，不受新口径影响 |
| 10 重复判定 | 多次调用判定函数与重复日结不产生额外收益 |
| 11 完结与写作权限 | 完结条件、写作动作可用阶段不被提前解锁 |
| 12 v2 / v3 一致 | 同一作品在 v2 与 v3 世界中资格与收益一致 |

---

## 8. 展示层改动（S3-B1 2.3 / 2.4）

- 【事实】`platformShowcase` 的公开作品条目新增可选 `categoryId` / `synopsis`：
  **只来自作品自身保存的 `siteMeta`**，不按书名、题材或数组位置推断。
- 【事实】`kuaiyueCategories.categoryIdOfBook`：优先用保存的分类 ID（合法才用）；
  玩家作品按真实 `genre` 唯一匹配分类；歧义或缺失 → `null`（未分类）。
- 【事实】分类书库按真实保存的分类 ID 过滤；数量由真实公开作品决定，
  十个分类入口全部保留，无作品时显示「该分类暂无公开作品。」。
- 【事实】作品详情展示保存的作品简介与署名；不编造章节数、阅读量或评论。
- 【事实】无可靠分类的旧作品仍进入全部公开作品与真实榜单，不因缺分类被隐藏。
- 【事实】松果首页删除开发者说明：「榜单与推荐均按站内真实数据展示」等表述不再出现
  （浏览器用例断言其出现 0 次）；概览改为
  「本站公开作品 N 本 · 免费阅读，广告分成支持作者」，分类说明改为
  「分类按作品所属题材归入，暂未归类的作品只在「全部」里出现。」

---

## 9. 两周试玩记录

见《[四站网站专项-S3-B-松果两周试玩记录.md](file:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/四站网站专项-S3-B-松果两周试玩记录.md)》，
由 [scripts/kuaiyue-two-week-playthrough.ts](file:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/scripts/kuaiyue-two-week-playthrough.ts) 生成，连跑两次输出完全一致。

摘要【事实】：

- 固定种子 `20261215`，每天两次「照常写」并立即公开发布；
- D3 首章审核通过、公开连载；**D7 自然签约**（30,000 字，未人为干预），同日取得广告分发资格，作品由 `CONCEPT` 变为 `SIGNED`，**未被推进到 `LAUNCHED`**；
- 资格开启后每日真实曝光 86 – 122，按既有公式日结约 ¥0.02，两周累计 **¥0.19**（资格不等于收益）；
- D12 同行《星港最后一班船》离开公开目录、D13 补位《山河剑令》，公开书库与分类分布随之真实变化；
- 玩家作品 D7 起以引擎真实名次进入推荐 / 新书榜，未插榜、未重排。

---

## 10. 剩余问题与建议

【建议】

1. **游戏内生态面板仍展示引擎原始榜单**：未取得商业资格的玩家条目会出现在
   `PlatformEcosystemPanel` 的原始榜单里（公开网站已按资格过滤）。这是既有口径，
   本轮未改；若要统一，应单独决策面板是否也按公开资格过滤。
2. **FREE_AD 实际收益极低**：现有公式下日均曝光约 100 时收益为 ¥0.02/日，
   两周累计不足一元。本轮按要求保留公式与曝光算法，未做数值调整；
   若后续要贴近「广告分成」体验，需单独立项调整曝光规模或单价，且不得伪造数据。
3. **模板池 20 份、笔名 18 个**：初始 4 名 + 两周演化已接近池容量，
   长期模拟会出现同名作品（不同作者）。已按真实数据处理，不合并、不改历史；
   长期需要扩充模板池或引入更多题材。
4. **十个分类只覆盖六类有内容**：年代现实、奇幻冒险、游戏竞技、轻小说与衍生
   在初始 4 名 NPC 下不一定出现作品，属真实空态。
5. **南窗 / 黑猫接入**：`commercialEligibility` 已按平台可配置
   （`FREE_AD_DISTRIBUTION_PLATFORMS`），接入新站时只需登记站点配置并决定其商业模型。
6. **本轮明确未做**：完整十五类主题材与多题材机制、百分比完读率 / 广告观看次数、
   个性化推荐算法、短篇独立签约与收益体系、真实章节正文与书评系统、
   南窗与黑猫网站、全量作者关系与职业经历系统。

---

## 附录：验收对照

| 任务书要求 | 落地 |
| --- | --- |
| ≥16 原创笔名 | 18 个（`KUAIYUE_PEN_NAMES`） |
| 20 份作品模板，覆盖十类，含书名 / 分类 ID / 简介 | 20 份，十类各 2 份 |
| 风格与题材分离，书名不再由断更 / 爆更 / 扑街决定 | `rollNpcProfile` 书名改由模板池决定，行为风格只影响数值 |
| 保留 NPC 数量、补位机制、经营数值、风格抽取 | 全部未改；每 NPC 仍 11 次随机 |
| 模板数量不计入真实作品 | 仅实际生成并公开的作品进入站内 |
| 最小可选公开元数据（分类 + 简介） | `siteMeta?`，属于作品 |
| 分类定义下沉数据层 | `src/data/siteCategories.ts`，生成 / 校验 / 展示共用 |
| v2、v3 原生生成与迁移均保留 | 三处生成路径 + 迁移透传 |
| 旧作品继续正常读取、保持未分类、不猜题材 | 校验仅在字段存在时执行 |
| 不增加存档版本、不进必填列表 | 版本未改；`BOOK_REQUIRED_KEYS` 未变 |
| 排重不重抽、不改历史 | 一次随机取起点 + 确定性顺延 |
| 展示接入（分类过滤、简介、旧作品、真实数量、不编造） | 见 §8 |
| 删除开发者说明 | 见 §8 |
| 商业资格 = 首章公开 + 签约 + 有公开章节 + 允许经营 | `hasFreeAdEligibility` |
| 不再以二十万字为广告收益前提 | 二十万字仅保留为里程碑 |
| 未签约公开作品可搜索、不可商业化 | 公开目录与候选分口径 |
| 公共判定能力，首轮只对松果 publication 生效 | `commercialEligibility.ts` |
| 接入日结 / 候选 / 作者中心 / 工坊 | 见 §5.2 |
| 保留签约、公式、日结、阶段机、权限、奖励 | 见 §5.4 |
| 不提前强制 LAUNCHED、不加额外奖励 | 见 §5.3 |
| 兼容：历史作品、其他平台、不追溯、不改历史金额、不重复结算 | 见 §5.1 / §7.4 |
| 12 项验收场景 | 见 §7.4 |
| 测试与报告 | 见 §7、§9 |