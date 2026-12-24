// S5-B：黑猫文库专属内容池（NPC 笔名与作品模板）
//
// 定位（见 S5 指令）：黑猫由早期互联网同好论坛发展而来的小型商业文学站，
// 长期以侦探推理、社会派悬疑、民俗恐怖、新怪谈、心理恐怖、暗黑奇幻、
// 传统武侠与冷门硬核幻想、跑团与互动叙事、黑色幽默为主。
// 商业化并不顺利、长篇生态萎缩、普通作品与冷门题材居多，这些都属于生态特征，
// 因此池内既有怪谈与档案体，也保留武侠、跑团、废土、都市与言情的通俗写法。
//
// 内容池只提供「作品素材」，不参与作者行为判定：
// 更新习惯 / 创作风格仍由 NPCCreatorStyle 决定，与书名、分类、简介分离。
//
// 约束：
// - 模板数量不计入真实公开书库：只有被实际生成并写入存档的作品才会展示；
// - 池内不含社区荣誉、站友票选、改编邀约等本轮尚未实现的业务记录；
// - 抽签只消耗一次随机数，排重采用确定性向后顺延，不额外抽取；
// - 只覆盖黑猫已实装的十类题材入口，中短篇小说与散文杂谈不产生分类。

export interface HeimaoBookTemplate {
  title: string
  /** 站点分类 ID，必须来自 HEIMAO_SITE_CATEGORIES */
  categoryId: string
  /** 作品简介（公开信息，读者详情页展示） */
  synopsis: string
}

/** 黑猫专属笔名池（16 个原创笔名，带早期论坛与旧印刷气质） */
export const HEIMAO_PEN_NAMES: readonly string[] = [
  '猫冢旧友',
  '深夜打字机',
  '老刀把子',
  '三千浮灯',
  '冷灶台',
  '白纸侦探',
  '灰雾旅人',
  '炉边讲故事',
  '半截铅笔',
  '无名镇邮差',
  '铁皮罐头',
  '灯下抄书',
  '荒原收音',
  '井底观星',
  '邮戳未干',
  '五更天',
]

/**
 * 黑猫作品模板池（24 份）。
 *
 * 分布按建站题材重心：恐怖惊悚 5、奇幻魔法 4、侦探推理 4、
 * 游戏竞技 3、武侠仙侠 2、科幻未来 2，其余五类各 1。
 * 这些数量只是素材设计，不代表真实书库比例，也不强制生成。
 */
export const HEIMAO_BOOK_TEMPLATES: readonly HeimaoBookTemplate[] = [
  // 玄幻异能
  {
    title: '低阶异能者的日常维修',
    categoryId: 'hm-xuanhuan',
    synopsis: '他的异能只能修好坏了的东西，包括不该被修好的东西。',
  },
  // 奇幻魔法
  {
    title: '黑塔下的雇佣兵',
    categoryId: 'hm-magic',
    synopsis: '塔里雇人送死，塔外雇人收尸，他两边都接活。',
  },
  {
    title: '会说话的剑与不会说话的法师',
    categoryId: 'hm-magic',
    synopsis: '剑负责嘲讽，法师负责沉默，两人一路没散伙。',
  },
  {
    title: '冬堡的炉火不熄',
    categoryId: 'hm-magic',
    synopsis: '堡垒的炉子烧了三百年，没人记得最初是谁点的火。',
  },
  {
    title: '炼金术士的欠款清单',
    categoryId: 'hm-magic',
    synopsis: '第七十六笔债主来了，而他连一瓶成功的药水都没卖出去。',
  },
  // 武侠仙侠
  {
    title: '江湖无故人',
    categoryId: 'hm-wuxia',
    synopsis: '他重回江湖那年，认识的老人只剩墓碑上的名字。',
  },
  {
    title: '旧刀新雪',
    categoryId: 'hm-wuxia',
    synopsis: '刀是二十年前的旧刀，雪是今年的第一场雪。',
  },
  // 都市社会
  {
    title: '城中村的最后一间网吧',
    categoryId: 'hm-urban',
    synopsis: '拆到只剩一排机器，老板还留着那张通宵价目表。',
  },
  // 青春言情
  {
    title: '夏天结束前写完的信',
    categoryId: 'hm-youth',
    synopsis: '信写了三年，寄出去时她已经改了两次称呼。',
  },
  // 历史军事
  {
    title: '北境守城第九日',
    categoryId: 'hm-history',
    synopsis: '粮尽援绝的第九天，城头上还站着三十七个人。',
  },
  // 游戏竞技
  {
    title: '一个跑团主持人的失败记录',
    categoryId: 'hm-gaming',
    synopsis: '第七次开团又散了，他把每个玩家的离开理由都记了下来。',
  },
  {
    title: '规则之外的玩家',
    categoryId: 'hm-gaming',
    synopsis: '规则书写着不能做的事，他一件一件做完了。',
  },
  {
    title: '开局三张废牌',
    categoryId: 'hm-gaming',
    synopsis: '牌面烂到家，他决定先骗对手一把再谈翻盘。',
  },
  // 科幻未来
  {
    title: '我在废土修无线电',
    categoryId: 'hm-scifi',
    synopsis: '修好一台机器就能听见一个旧世界，他修了十一年。',
  },
  {
    title: '最后一班夜间电车',
    categoryId: 'hm-scifi',
    synopsis: '零点十七分发车，乘客名单上总有早就搬走的人。',
  },
  // 侦探推理
  {
    title: '雾中的第十三位乘客',
    categoryId: 'hm-detective',
    synopsis: '车票十二张，人却多了一个，司机坚持没看错。',
  },
  {
    title: '第三把钥匙没有锁孔',
    categoryId: 'hm-detective',
    synopsis: '死者留下三把钥匙，前两把开门，第三把查了三年。',
  },
  {
    title: '报案人住在三楼',
    categoryId: 'hm-detective',
    synopsis: '他每周都来报案，说的却是还没发生的案子。',
  },
  {
    title: '雨夜列车时刻表',
    categoryId: 'hm-detective',
    synopsis: '那晚只有一班车准点，唯一准点的车却没有乘客。',
  },
  // 恐怖惊悚
  {
    title: '无名镇民俗调查录',
    categoryId: 'hm-horror',
    synopsis: '镇上的人都记得祭日，没有人记得祭的是谁。',
  },
  {
    title: '井台的第七块砖',
    categoryId: 'hm-horror',
    synopsis: '井早填了，砖还在换，一年一块，从没停过。',
  },
  {
    title: '楼道里的第四条脚步声',
    categoryId: 'hm-horror',
    synopsis: '三个人上楼，四步一拍，谁都没敢先开口。',
  },
  {
    title: '祖屋的堂屋不能开灯',
    categoryId: 'hm-horror',
    synopsis: '奶奶说了六十年，他回来第一晚就把灯拉开。',
  },
  {
    title: '收殓师的学徒',
    categoryId: 'hm-horror',
    synopsis: '师父教他先量手，再量脸，最后才准看眼睛。',
  },
]

/**
 * 在「一次随机取值」内完成排重。
 *
 * 调用方先按一次 rng 抽到起始下标，这里从该下标向后顺序寻找第一份
 * 标题未在用的模板；池耗尽时回退到起始下标（允许合理重复），
 * 全程不再消耗随机数，因此随机调用次数与顺序与松果、南窗口径一致。
 */
export function selectHeimaoBookTemplate(
  startIndex: number,
  activeTitles: readonly string[] = [],
): HeimaoBookTemplate {
  const total = HEIMAO_BOOK_TEMPLATES.length
  const start = ((startIndex % total) + total) % total
  const used = new Set(activeTitles)
  for (let offset = 0; offset < total; offset++) {
    const candidate = HEIMAO_BOOK_TEMPLATES[(start + offset) % total]
    if (!used.has(candidate.title)) return candidate
  }
  return HEIMAO_BOOK_TEMPLATES[start]
}