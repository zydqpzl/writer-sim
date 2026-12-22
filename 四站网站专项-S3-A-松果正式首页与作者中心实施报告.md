# 四站网站专项 S3-A：松果正式首页与基础作者中心实施报告

- 分支：`codex/four-sites-s1-baseline`（本地，未合并 main、未推送、未公开部署）
- 基线：`6a8595e`（S2 公共框架实施报告）
- 本轮提交：`12acc99`（S3-A 代码、测试与截图）；本报告是紧随其后的独立本地提交
- 测试环境：Node v24.22.1（独立运行时）＋ `tsx`（npx 缓存）＋ Chromium；npm 不可用，全部以 `node <cli>` 直调

标注：【事实】= 源码 / 命令输出可直接佐证；【建议】= 尚未实施。

---

## 1. 修改文件与提交 SHA

【事实】`12acc99` 改动 24 个文件，+1768 / −98（含 9 张截图）：

| 文件 | 改动 |
| --- | --- |
| `src/components/showcase/platformShowcase.ts` | 公开书架 / 同行作品改为「世界范围固定序号」，消除按筛选子集重新编号导致的展示键漂移 |
| `src/components/site/KuaiyueHomePage.tsx` | 由最小书目验证页升级为正式推荐流首页（推荐位 + 新书发现 + 阅读热度榜 + 分类书库 + 全部公开作品） |
| `src/components/site/siteRegistry.ts` | 首页形态 `catalog` → `recommend`；新增 `coverTones`（站点独立封面配色）与 `authorCenter` 开关；松果品牌改为明亮暖橙 |
| `src/components/site/siteData.ts` | 新增 `ZHONGDIAN_COVER_TONES` / `KUAIYUE_COVER_TONES` 与可传色板的 `coverStyleFor`；新增 `findShelfBookKey` / `getSiteRankItems`（榜单条目 → 公开作品的唯一关联） |
| `src/components/site/kuaiyueCategories.ts`（新增） | 松果十类商业分类定义与题材映射、`groupKuaiyueCategories` |
| `src/components/site/SiteAuthorCenter.tsx`（新增） | 站内作者中心：本站署名、作品列表、公开字数/章数、草稿字数、审核状态与预计日期、签约状态、平台真实收益 |
| `src/components/site/NovelSiteOverlay.tsx` | 增加作者中心视图与写作工坊回调；首页按注册表形态渲染；榜单条目解析为可安全链接的展示行 |
| `src/components/site/SiteHeader.tsx` | 新增可选「作者中心」入口（仅注册表启用的站点） |
| `src/components/site/BookCard.tsx` | 封面色板可注入（默认书盟墨绿，松果暖橙） |
| `src/components/WriterWorkModal.tsx` | 新增 `initialPlatformId`：从站内作者中心进入时默认选中本站平台 |
| `src/App.tsx` | 统一 `openWriterWorkshop(platformId?)`；把 `activeProject` 与工坊回调传入站点覆盖层 |
| `src/components/showcase/platformShowcaseSelfTest.ts` | 新增 M 组 8 条（渲染键稳定性 / 歧义隔离）；按新口径修正 L7 |
| `hook-tests/platformShowcaseRender.test.ts` | 新增 E 组 15 条（松果首页与作者中心真实渲染、歧义编号不串详情、未登记站点不渲染） |
| `tests/kuaiyue-site.spec.ts`（新增） | S3-A 专项浏览器用例 7 条 |
| `tests/site-framework.spec.ts` | 按新首页口径调整松果断言（依据见 §6） |
| `s3-screenshots/*.png`（9 张） | 松果首页（含榜单生成后）、横屏、两个小视口、分类书库、作品详情、作者中心、书盟对照 |

---

## 2. 数据口径：公开目录 / 推荐候选 / 私人作品

【事实】站点层三种集合各自独立，站点组件不读引擎原始榜单：

| 口径 | 实现 | 内容与本轮变化 |
| --- | --- | --- |
| A. 公开书库 | `getShowcaseShelfBooks(source, platformId, projects, true)` | 已上架作品 + 已有 `firstPublishedDay` 且 `totalChapters>0` 的未签约免费连载；搜索、详情、分类、**全部公开作品**都只读这一集合（S3-A 起松果「全部作品」改为真正的公开目录） |
| B. 推荐候选 | `getShowcaseShelfBooks(..., false)` → `getShowcaseBoards(publicBooks)` | 仅已上架作品；热门推荐 / 新书发现 / 阅读热度榜的条目由此过滤，`rank` 与顺序保留引擎原值 |
| C. 私人作品 | 游戏侧写作工坊 + 站内作者中心 | 草稿、审核中、存稿、未上架项目；读者页面一律不读，作者中心只在本站范围内展示 |

- 【事实】未签约免费连载可以进入书库、被搜索、看详情，但**不进入**热门推荐 / 新书发现 / 阅读热度榜（用例断言：该书在三个栏目中出现次数为 0，尽管引擎榜单里可能已包含这条玩家条目）。
- 【事实】日结曝光、危机事件、收益公式、签约与上架门槛本轮均未改动。

---

## 3. 作品定位稳定性（2.2 修正）

【事实】`platformShowcase.ts` 原实现把「世界范围唯一性判定」与「筛选子集内序号」混在一起：`projectOrdinals / workOrdinals` 只在**过滤后的**公开集合里累加，于是同一作品在「公开目录（含免费连载）」与「推荐候选（仅上架）」两个集合里会得到不同展示键（例如 `project-k#1` ↔ `project-k#2`），从推荐入口进入详情可能指向另一本作品。

【事实】修正为 `collectStableOrdinals`：序号按来源数组下标顺序在**世界范围**（全部玩家项目 / 全部 NPC 作品，含跨平台与未公开）一次算定，与后续筛选无关；`getShowcaseShelfBooks` 与 `getShowcaseWorks` 共用同一套序号。唯一性判定仍按 `entityType + 真实实体 ID`，歧义编号整体不建立链接。

【事实】`siteData.getSiteRankItems` 用 `findShelfBookKey` 把榜单条目映射到公开作品展示键：**恰好命中一条**才给链接，命中 0 条或多条只展示榜单原有标题与署名，不点击、不猜。

【事实】新增自测（`platformShowcaseSelfTest.ts` M 组）：

| 编号 | 覆盖 |
| --- | --- |
| M1 | 公开目录（含免费连载）按世界范围序号生成展示键 |
| M2 | 推荐候选集合中同一作品的键与公开目录完全一致（不再从 1 重排） |
| M3 | 同一作品跨集合换集合不换键 |
| M4 | 只公开在更作品时编号仍为世界范围序号（不因筛选变成 `#1`） |
| M5 | 生态面板同行作品使用同一套序号 |
| M6 | 编号歧义的推荐条目不会链接到唯一公开的那一本 |
| M7 | 跨平台同编号时站点展示键在世界范围内唯一 |
| M8 | 跨平台歧义编号不建立榜单链接（不串到他站作品） |

---

## 4. 页面与功能清单

### 4.1 品牌与视觉

- 【事实】松果保留「松果小说」名称与暖橙 / 暖棕方向，改为明亮暖橙品牌：页头 `#c2410c`、页面底色 `#fff8f1`，卡片白底 + 淡橙描边。
- 【事实】新增站点独立封面色板 `KUAIYUE_COVER_TONES`（5 组暖橙 / 琥珀 / 砖红），书盟继续使用原有墨绿 `ZHONGDIAN_COVER_TONES`；`coverStyleFor(key, tones)` 由展示键哈希确定性派生，同一作品在任何页面封面一致。
- 【事实】移除「按本站公开书目实时读取，暂未配置人工榜单与推荐位」等开发阶段说明（用例断言 `暂未配置` 在首页出现 0 次）。

### 4.2 首页栏目

| 栏目 | 数据来源 | 空状态 |
| --- | --- | --- |
| 热门推荐 | RECOMMEND 榜条目 → 公开作品；第 1 位为推荐位，其余为卡片 | 「暂无推荐作品。」 |
| 新书发现 | NEW_BOOK 榜条目 → 公开作品 | 「暂无新书上榜。」 |
| 阅读热度榜 | READING 榜条目，保留真实名次 `data-rank` | 「榜单暂未更新。」 |
| 分类书库 | 十个分类入口 + 「全部」 | 选中分类无作品时「该分类暂无公开作品。」 |
| 全部公开作品 | A 口径公开书库（含未签约连载） | 「本站暂未公开作品。」 |

- 【事实】不重排、不重算、不展示算法分与内部热度；不显示阅读量、完读率、收藏等无数据支撑的指标。
- 【事实】榜单条目数量不足时不填充重复作品，直接缩减数量（新书发现最多 3 条、推荐最多 4 条 + 1 个推荐位、阅读榜最多 10 行）；日 1 榜单尚未生成时三个栏目显示自然空状态。

### 4.3 基础作者中心（首轮激活松果）

- 【事实】入口：松果站页头「作者中心」按钮；书盟未启用（`authorCenter: false`，用例断言书盟无该按钮）。
- 【事实】展示项：本站发表署名、本站作品列表、已公开字数与章数、待发布草稿字数、审核状态与预计审核日期、签约状态、平台累计收益（`project.stats.totalRevenue`）。不展示累计成就档位，也不把成就档位当作签约等级。
- 【事实】数据来自游戏存档中的真实 `WriterProject`，不为站点复制副本；只筛本站 `platformId` 的作品，其他平台私人作品不出现。
- 【事实】联动 `WriterWorkModal`：
  - 无在更作品 → 「在松果小说开新书」，打开工坊时默认选中松果（`initialPlatformId`）；
  - 本站有在更作品 → 「进入写作工坊」；
  - 他站在更 → 明确提示「同一时间只能连载一本」，不提供开新书按钮（保留原有同时连载限制）；
  - 打开作者中心、查看作品、打开工坊都不消耗行动（用例断言存档字节完全未变），实际立项 / 写作 / 发布仍按原成本与保存规则（用例断言立项后 `actedThisSlot=true`、本时段写作按钮禁用、下一时段照常写 2,500 字）。

---

## 5. 分类映射与未分类内容处理

【事实】十类商业分类（顺序即首页入口顺序）与引擎六题材的最小展示映射：

| 站点分类 | 映射题材 | 当前是否有内容 |
| --- | --- | --- |
| 都市人生 | `URBAN` | 有映射 |
| 现代情感 | —（引擎无对应题材） | 入口保留，如实空结果 |
| 年代现实 | — | 入口保留，如实空结果 |
| 历史古风 | `HISTORY` | 有映射 |
| 玄幻仙侠 | `XUANHUAN` | 有映射 |
| 奇幻冒险 | — | 入口保留，如实空结果 |
| 悬疑惊悚 | `SUSPENSE` | 有映射 |
| 科幻末世 | `SCI_FI` | 有映射 |
| 游戏竞技 | `GAME` | 有映射 |
| 轻小说与衍生 | — | 入口保留，如实空结果 |

- 【事实】未改动全局题材枚举、题材数值与 NPC 内容库；未实施完整十五类迁移；松果不设男女频。
- 【事实】分类归属只按**玩家作品真实 `genre`** 判定（`entityId` + `platformId` 唯一匹配，歧义不归类）。
- 【事实】NPC 作品没有可靠题材字段，**不根据书名猜测**：它们只出现在「全部公开作品」与真实推荐 / 榜单里，不进入任何分类；分类区已有文案说明「暂未归类或题材未知的作品只出现在全部作品中」。
- 【事实】分类入口执行真实筛选：用例中玄幻题材新书公开后，玄幻仙侠筛出 1 本、都市人生显示空结果、切回「全部」恢复全量。

---

## 6. 测试：新增、修改与真实执行结果

### 6.1 新增

【事实】`tests/kuaiyue-site.spec.ts`（7 例）：

| 用例 | 覆盖 |
| --- | --- |
| 松果首页与书盟首页的栏目、布局与视觉明显不同 | 松果五栏目 + 11 个分类入口 + 无书盟栏目名 + 无开发阶段文案 + 横屏无溢出；书盟编辑推荐 / 排行榜不变且无作者中心按钮 |
| 公开书库包含已公开但未签约的连载，且该连载不进入榜单与推荐 | 审核中搜不到 → 次日公开 → 公开目录计数与存档一致 → 热门推荐 / 新书发现 / 阅读热度榜均无该书 → 分类筛选与空结果 |
| 榜单与详情关联正确，跨站搜索与分类都不串数据 | 阅读榜首行名次与存档一致 → 点击进入同一作品详情（书名 + 署名）→ 推荐位同样关联正确 → 书盟书名搜不到 |
| 作者中心展示真实草稿、审核中与公开作品，读者页面没有私密信息 | 审核中状态与预计日期、草稿 0 字、未签约、¥0；公开后已公开 1,200 字 · 1 章、草稿 2,500 字；读者页面无「待发布草稿 / 审核 / 收益 / ¥」 |
| 从作者中心开书默认选中松果，查看不消耗行动、实际动作仍按原规则 | 打开站点 / 作者中心 / 工坊三次存档字节不变；工坊按钮为「在 松果小说 开书」；立项后 `actedThisSlot=true`、同日同存档；本时段写作禁用、下一时段 2,500 字 |
| v3 世界的松果站、跨日与刷新后状态一致 | v3 世界：未公开时读者页为空、作者中心显示未公开草稿；首章公开后公开书库出现该书、作者中心显示 2,500 字 · 1 章；刷新后站点关闭 |
| 松果首页在四种视口下无横向溢出 | 1280×720 / 844×390 / 667×375 / 390×844：无横向溢出、返回按钮与作者中心可见 |

【事实】`hook-tests/platformShowcaseRender.test.ts` 新增 E 组 15 条：松果站渲染、公开书库含同编号两本、歧义编号榜单 0 行、作者中心入口、无重复 key 警告；作者中心三状态（草稿 1,200 字 / 审核中预计第 5 天 / 已公开 2,500 字 · 1 章 · ¥320）、不展示他站私人作品、有在更作品时提供工坊入口；未登记站点（南窗）不渲染空壳。

### 6.2 修改的旧断言（附依据）

【事实】`tests/site-framework.spec.ts`：

1. 「松果站展示真实公开书目」中的 `heading '全部作品'` → `'全部公开作品'`；作品数断言从全站 `site-book-card` 改为 **限定在 `kuaiyue-catalog` 栏目内**。
   依据：S3-A 要求首页为推荐流形态且栏目名改为「全部公开作品」，同一作品会同时出现在推荐、榜单与全部作品中，全站计数不再等价于「公开书目数量」。
2. 原「松果最小验证页不展示人工榜单与编辑推荐」的三条断言，改为「松果展示自己的真实栏目（热门推荐 / 新书发现 / 阅读热度榜）」+「不出现书盟的『编辑推荐』『排行榜』命名」+ 原有平台隔离断言全部保留。
   依据：任务书 §2.1「将松果现有『全部作品』改为真正读取公开目录」与 §3.2 明确要求实现热门推荐 / 新书发现 / 阅读热度榜，最小验证页的「无榜单」断言已被新功能取代；**数据真实性与平台隔离相关断言未删除任何一条**。
3. 截图路径 `s2-screenshots/*` → `s3-screenshots/*`。
   依据：松果首页已升级，若继续写入 S2 路径会覆盖已提交的 S2 历史证据；书盟截图同样改写到 `s3-screenshots/zhongdian-home-reference-1280x720.png`。

【事实】`src/components/showcase/platformShowcaseSelfTest.ts` L7：`['npc-x#1','npc-x#1']` → `['npc-x#1','npc-x#2']`。
依据：§3 的序号修正使跨平台重复编号在世界范围内唯一；L6（两站各自只展示自己的作品）、L8（歧义不建立链接）、L9（面板唯一性判定）均保持不变。

【事实】未修改 `tests/zhongdian-site.spec.ts`、`tests/writer-publication.spec.ts`、`tests/publication-shared.spec.ts`。

### 6.3 真实执行结果

| 步骤 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript | `node node_modules/typescript/bin/tsc -p tsconfig.json` | 通过，exit 0 |
| 构建 | `node node_modules/vite/bin/vite.js build` | 成功（635.96 kB chunk 体积告警，无错误） |
| 存档自检 6 组 | `tsx src/save/{selfTest,worldSelfTest,migrationSelfTest,worldSessionSelfTest,worldBootSelfTest,worldCreationSelfTest}.ts` | 523 / 179 / 131 / 36 / 154 / 203，0 失败 |
| v3 持久化 2 组 | `tsx src/save/{v3SaveCommitSelfTest,v3AuthoritySelfTest}.ts` | 143 / 149，0 失败 |
| 平台迁移 | `tsx src/save/platformMigrationV3SelfTest.ts` | 296，0 失败 |
| 平台生态 4 组 | `tsx src/engine/{platformIdSelfTest,platformBehaviorSelfTest,platformParitySelfTest,platformEngineV3SelfTest}.ts` | 21 / 102 / 92 / 116，0 失败 |
| 展示适配层 | `tsx src/components/showcase/platformShowcaseSelfTest.ts` | **92**（S2 为 84，+8），0 失败 |
| Hook 5 组 | `tsx hook-tests/{useGame.platformBehavior,useGame.platformCandidateV3,useGame.session,useGame.worldSwitch,platformShowcaseRender}.test.ts` | 13 / 166 / 242 / 81 / **58**（S2 为 43，+15），0 失败 |
| 浏览器全量 | 手动起 Vite(4173) → `node node_modules/@playwright/test/cli.js test --workers=1` | **58 / 58 通过（2.4m）** = S2 基线 51 + 新增 7 |
| 分项复跑 | `-g "榜单与详情关联"`、`-g "v3 世界的松果站"` 等 | 均通过（截图取证） |

【事实】数值与 S2 完全一致的部分：523/179/131/36/154/203/143/149/296/21/102/92/116 与 13/166/242/81，说明本轮未改存档、引擎与结算算法；只有展示适配层（84→92）与渲染 Hook（43→58）因新增用例增加。

【事实】失败项：**无**。开发过程中新用例出现 3 次失败，全部按真实行为修正用例，未改产品逻辑迁就测试：
1. 从作者中心开书后站点覆盖层仍在，游戏侧「打开写作工坊」被 `z-40` 覆盖层拦截 → 用例先「返回游戏」再操作（覆盖层与弹窗优先级是既有设计）；
2. v3 世界日 1 的 v3 生态还没有 NPC 作品，原断言「公开书库必有卡片」不成立 → 改为「日 1 如实空状态 + 自建新书公开后出现」，并保留真实数据断言；
3. v3 用例在晚上未行动就点「结束今日」被禁用 → 先休息再结束（原有游戏规则）。

---

## 7. 截图

【事实】截图由 `tests/kuaiyue-site.spec.ts` 与 `tests/site-framework.spec.ts` 生成，随 `12acc99` 提交：

| 页面 | 文件 |
| --- | --- |
| 松果首页（榜单生成后的真实推荐位与栏目） | [kuaiyue-home-day2-desktop-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-home-day2-desktop-1280x720.png) |
| 松果首页（日 1，三个栏目自然空状态） | [kuaiyue-home-desktop-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-home-desktop-1280x720.png) |
| 松果首页横屏 844×390 | [kuaiyue-home-landscape-844x390.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-home-landscape-844x390.png) |
| 松果首页小横屏 667×375 | [kuaiyue-home-landscape-667x375.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-home-landscape-667x375.png) |
| 松果首页竖屏 390×844 | [kuaiyue-home-portrait-390x844.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-home-portrait-390x844.png) |
| 分类书库（玄幻仙侠筛选出未签约免费连载） | [kuaiyue-category-desktop-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-category-desktop-1280x720.png) |
| 作品详情（由阅读热度榜进入） | [kuaiyue-detail-desktop-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-detail-desktop-1280x720.png) |
| 作者中心（公开连载 + 草稿 + 收益） | [kuaiyue-author-center-desktop-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/kuaiyue-author-center-desktop-1280x720.png) |
| 书盟首页对照（未改动） | [zhongdian-home-reference-1280x720.png](computer:///d:/Trae%20CN/Genesis%20Tome/全职咸鱼幻想录/s3-screenshots/zhongdian-home-reference-1280x720.png) |

---

## 8. S3-B 剩余事项

【建议】

1. **南窗 / 黑猫正式站**：`SITE_REGISTRY` 目前只有书盟与松果；两站需要各自的品牌、首页形态（南窗偏 IP / 社群、黑猫偏社区 / 怪谈）与作者中心开关。
2. **松果首页深化**：完读率 / 追读口径的栏目、频道与二级分类、专题位——必须由引擎先产出可信数据，禁止用算法分或编造数值填充。
3. **NPC 作品题材**：现在 NPC 作品没有题材字段，分类只能覆盖玩家作品；需要内容库补充题材（属于 NPC 内容库扩充）后再扩大分类覆盖。
4. **章节与阅读**：详情页目前只有简介与「暂无书评」占位，章节列表 / 正文阅读器需要引擎提供章节数据，本轮明确不做。
5. **作者中心扩展**：多站汇总（书盟等多站作者中心）、章节级存稿列表、收益明细（目前只有作品累计 `totalRevenue`）。
6. **搜索增强**：分页 / 模糊匹配 / 拼音与简繁，以及搜索结果按题材与状态二次筛选。
7. **推荐算法**：本轮只做真实榜单的展示关联，个性化推荐与动态专题属于后续批次。
8. **移动端细化**：作者中心作品字段在 390×844 下已无横向溢出，但仍是单行密集排布，后续可改为两列卡片。
9. **测试补充**：南窗 / 黑猫接入注册表后的入口用例、分类覆盖率用例、作者中心收益变化（有收入后）用例。

---

## 附录：本轮未做（与任务书 §5 一致）

未调整首章次日审核规则、签约难度与门槛、商业化条件、广告收益公式、日结曝光与 NPC 算法、旧存档结构与迁移策略；未做 NPC 内容库大规模扩充、完整章节阅读器、真实书评、个性化推荐与动态专题生成；未修改全局题材枚举与题材数值；未激活南窗 / 黑猫 / 风行站点。

【事实】分支停留在 `codex/four-sites-s1-baseline`，代码提交为 `12acc99`，HEAD 为紧随其后的报告提交；`main` 仍为 `c36de69`，本轮的 S3-A 提交**未合并 main、未推送、未部署**。
【事实】远端跟踪分支 `origin/codex/shumeng-first-publication` 当前指向 `6a8595e`（S2 报告），即 S2 已由外部流程推送；本地分支相对它领先 2 个 S3-A 提交。