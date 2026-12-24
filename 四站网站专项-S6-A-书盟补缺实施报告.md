# 四站网站专项-S6-A-书盟补缺实施报告

## 一、范围与基线

| 项目 | 内容 |
|---|---|
| 开发基线 | `7d8ffbb`（S5 黑猫文库 V1 阶段验收通过） |
| 分支 | `codex/four-sites-s1-baseline` |
| 本阶段提交 | `e51d1b4` 四站网站专项 S6-A：书盟作者中心与公开书库补缺 |
| 改动规模 | 5 个文件，+425 / −7 |
| 阶段目标 | ① 启用书盟作者中心（复用现有 `SiteAuthorCenter`）；② 分离「公开作品集合」与「商业分发候选集合」，并补齐真实公开书库入口 |

本阶段不新建书盟专属后台、不新建独立存档体系、不改动既有 NPC 历史作品、不新增第五家网站。

## 二、启用书盟作者中心

### 1. 改动

`src/components/site/siteRegistry.ts`：

```ts
nav: [
  { id: 'site-recommendations', label: '编辑推荐' },
  { id: 'site-rankings', label: '排行榜' },
  { id: 'site-catalog', label: '全部作品' },
],
home: 'editorial',
boardOrder: SITE_BOARD_ORDER,
coverTones: ZHONGDIAN_COVER_TONES,
// S6-A：书盟启用作者中心，复用同一套 SiteAuthorCenter
authorCenter: true,
```

原来的 `authorCenter: false`（注释为「作者中心首轮只在松果激活」）是 S3-A 第一轮的上线范围限制，S6-A 起取消。书盟直接复用 `SiteAuthorCenter`，与松果、南窗、黑猫走同一条渲染与取数路径，没有为书盟写第二套作者端。

### 2. 任务书要求的能力逐项对照

| 任务书要求 | 实现位置（`SiteAuthorCenter`） | 数据来源 |
|---|---|---|
| 本站作者署名 | `author-pen-name` | 作品 `penName` |
| 本站作品列表 | `author-project`（逐作品卡片） | 玩家 `careerProjects` 中本平台作品 |
| 草稿、公开字数与章节数 | `author-draft-words` / `author-public-words` | `publication.draftWords` / `wordCount` / `totalChapters` |
| 首章审核状态 | `author-review-progress` / `author-review`（审核中：预计第 N 天；已通过：公开连载中） | `publication.review` / `firstPublishedDay` |
| 签约、上架状态 | `author-sign-status` / `author-launch-status`（未签约 / 已签约、未上架 / 已上架·连载中） | `signed` / `dayLaunched` |
| 实际累计收益 | `author-revenue` | `stats.totalRevenue`（引擎真实结算值，未做美化） |
| 开新书 / 进入写作工坊 | 无在更作品时「在书盟中文网开新书」；有在更作品时「进入写作工坊」 | 同一 `WriterWorkModal` 入口 |
| 同时连载限制与跨平台在更提示 | `author-other-platform-notice`（「你在《…》还有在更作品，游戏内同一时间只能连载一本…」） | `activeProject` |

作者中心的打开、浏览、开合写作工坊都不消耗行动、不推进时间、不写存档（由 `tests/zhongdian-library.spec.ts` 用例 1 逐字节比对存档验证）。

## 三、分离公开作品集合与商业分发候选集合

### 1. 两个集合的定义

`src/components/site/NovelSiteOverlay.tsx`（S6-A 之前这两个集合已经存在，但书盟首页只拿到后者）：

```ts
// A. 公开作品目录：已上架作品 + 已公开的免费连载
const searchable = getShowcaseShelfBooks(source, platformId, projects, true)
// B. 推荐与榜单候选：按公共商业分发资格过滤（S3-B2：松果签约免费作品同样获得资格）
const books = getShowcaseShelfBooks(source, platformId, projects)
```

- **公开作品集合（`searchable`）**：已上架作品 + 已通过首章审核的公开连载（含尚未签约、尚未上架）。
- **商业分发候选集合（`books`）**：按 `evaluateCommercialDistribution` 的既有商业资格判定，供编辑推荐与排行榜使用。

S6-A 改动：

```tsx
<ZhongdianHomePage
  books={books}
  catalog={searchable}
  leaderboards={siteBoards}
  onOpenBook={setSelectedKey}
/>
```

即：编辑推荐、排行榜、首页「更多作品」继续使用商业候选集合 `books`；新增的「全部公开作品」区块使用公开集合 `searchable`。

### 2. 首页新增区块

`src/components/site/ZhongdianHomePage.tsx` 新增 `#site-catalog`（`data-testid="zhongdian-catalog"`，标题「全部公开作品」）：

- 保留原有墨绿品牌（`#123b31` / `#faf7ee`）、编辑推荐与排行榜布局，只在排行榜之后追加紧凑书目，沿用书盟自己的排印而不是松果的分类书库。
- 每行：序号、可点击书名（进入详情）、`作者 · 状态`（本人作品追加「· 我的作品」）、字数、章数。
- 空态：「本站暂未公开作品。」
- 页脚说明：「共 N 本公开作品。名单含已通过首章审核的连载（未签约作品也可浏览），是否进入推荐与排行榜仍按商业分发资格单独判定。」
- `nav` 增加「全部作品」锚点（`site-catalog`）。

### 3. 任务书要求的保证逐条落实

| 要求 | 落实情况 |
|---|---|
| 草稿及待审核作品不进入公开书库 | `getShowcaseShelfBooks(..., true)` 只收 `firstPublishedDay !== undefined` 的玩家作品；草稿与审核中不出现在书库、搜索与详情 |
| 首章公开后可通过普通书库浏览找到 | 书盟首页「全部公开作品」与站内搜索共用同一 `searchable` |
| 未签约作品不因进入公开书库而提前取得商业资格 | 推荐 / 排行榜 / 「更多作品」仍用 `books`；测试断言未签约公开作品的榜单与推荐命中为 0 |
| 详情、搜索、推荐、目录实体身份一致 | 四处都用 `ShowcaseShelfBook.key`（`project:<id>` / `npc:<id>`），`onOpenBook(book.key)` 进同一 `SiteWorkDetail` |
| 不依据书名猜测分类 | 书盟首页书目不展示分类，也不从标题推断 |
| 无可靠分类的作品保留未分类 | 书盟 `config.categories` 为空；旧 NPC 无 `siteMeta` 时不写分类，详情显示「作者暂未填写简介。」 |
| 只用已有可靠题材字段 | 未新增分类映射表，未改 NPC 历史作品元数据 |

## 四、测试改动与新增

### 1. 修正已过时假设（`tests/kuaiyue-site.spec.ts`）

原断言建立在「书盟首轮不启用作者中心、也没有全部公开作品」之上：

```ts
await expect(zhongdian.getByRole('heading', { name: '全部公开作品' })).toHaveCount(0)
await expect(zhongdian.getByRole('button', { name: '作者中心' })).toHaveCount(0)
```

S6-A 之后这两条假设失效，改为：

```ts
// S6-A：书盟补齐真实公开书库入口（书盟自己的紧凑书目，不与松果的分类书库混用）
await expect(zhongdian.getByRole('heading', { name: '全部公开作品' })).toBeVisible()
await expect(zhongdian.getByTestId('zhongdian-catalog')).toBeVisible()
await expect(zhongdian.getByTestId('kuaiyue-catalog')).toHaveCount(0)
// S6-A：书盟作者中心已启用（原断言「首轮只在松果激活」已过时）
await expect(zhongdian.getByRole('button', { name: '作者中心' })).toBeVisible()
```

修正理由与「不削弱测试能力」的说明：

- 该用例的**真实意图是「书盟首页与松果首页明显不同」**：编辑推荐、排行榜仍在，热门推荐、分类书库仍不存在。这三条断言原样保留。
- 把「没有全部公开作品」换成「有书盟自己的 `zhongdian-catalog`，且没有松果的 `kuaiyue-catalog`」，比原来更强：它同时校验书盟新增书库存在，以及两站书库**不是同一组件复用**。
- 把「没有作者中心」换成「有作者中心」，是能力从无到有的正向断言，不是删断言。

### 2. 新增 `tests/zhongdian-library.spec.ts`（3 条用例，全部通过）

| 用例 | 覆盖点 |
|---|---|
| 书盟作者中心复用同一套基础能力 | 笔名、作品、`待发布草稿 1,200 字`、`¥0`、书盟为「商业分发」且不出现「广告分发 / 版权」、`data-eligible="false"`；有在更作品时提供「进入写作工坊」且不出现「在书盟中文网开新书」；开合工坊前后存档逐字节一致 |
| 公开书库与商业分发候选分离 | 草稿不可见 → 审核中搜索不到 → 次日「首章审核通过，已在书盟中文网公开连载」→ 未签约仍可在书库与详情看到「我的作品」→ `site-book-card` 数不变（未进推荐/榜单）→ 搜索与详情同一实体 → 作者中心「公开连载中 · 未签约」「未上架」「¥0」 |
| 旧 NPC 作品兼容 | 无 `siteMeta` 的 NPC 不出现「未分类」误判，详情占位「作者暂未填写简介。」，浏览后 NPC 三元组（状态/字数/热度）与收益不变 |

新增用例用的公开作品数期望值现算（`expectedPublicBooks(save)` = 本平台 ACTIVE/HIATUS 的 NPC + 已公开的玩家作品），不是硬编码常量，避免以后内容池变化时误报。

## 五、验证结果

| 项目 | 结果 |
|---|---|
| TypeScript 类型检查（`tsc --noEmit`） | 通过 |
| Vite 生产构建 | 通过 |
| 专项自测 | 18 组 / 2452 条断言（S6-A 阶段基线，未改引擎） |
| Hook 自测 | 5 组 / 561 条断言 |
| Playwright | 66 条既有 + 新增 3 条书盟用例，全部通过 |
| 随机基线 | 未触碰（本阶段只改展示层与站点注册表） |

## 六、本阶段不做与遗留

- 未建立书盟独立内容池、频道体系或题材标签体系；书盟书目不展示分类（无可靠分类字段）。
- 未改动既有 NPC 历史作品元数据、未新增书盟 NPC 内容。
- 「全部作品」是首页锚点区块，不是分页书库页面；分页、筛选属于后续议程，不作为本轮交付项。