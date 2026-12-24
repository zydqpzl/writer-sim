// S3-B1：松果小说专属内容池（NPC 笔名与作品模板）
//
// 定位（见 S3-B 补充指令）：松果起源于泛资讯与搜索企业，2026 年形成
// 「渠道授权 + 站内原创」并存的内容生态；核心基本盘是低阅读门槛、强情绪反馈、
// 直接满足大众阅读需求的商业小说，同时保留现实热点、年代故事、品质类型文学。
//
// 内容池只提供「作品素材」，不参与作者行为判定：
// 更新习惯 / 创作风格仍由 NPCCreatorStyle 决定，与书名、分类、简介分离。
//
// 约束：
// - 模板数量不计入真实公开作品：只有被实际生成并写入存档的作品才会展示；
// - 池内不含渠道授权、版权归属、独家合同等尚未实现的业务记录；
// - 抽签只消耗一次随机数，排重采用确定性向后顺延，不额外抽取。

export interface KuaiyueBookTemplate {
  title: string
  /** 站点分类 ID，必须来自 KUAIYUE_SITE_CATEGORIES */
  categoryId: string
  /** 作品简介（公开信息，读者详情页展示） */
  synopsis: string
}

/** 松果专属笔名池（18 个原创笔名） */
export const KUAIYUE_PEN_NAMES: readonly string[] = [
  '陆知夏',
  '白桃汽水',
  '陈拾一',
  '江晚灯',
  '顾南舟',
  '温以安',
  '半糖薄荷',
  '许惊蛰',
  '柳三变',
  '唐小满',
  '沈砚青',
  '林间有风',
  '周野渡',
  '苏木半夏',
  '番茄不酸',
  '何遇',
  '云在青天',
  '沈鱼落雁',
]

/**
 * 松果作品模板池（20 份，覆盖十个商业分类，每类两份）。
 *
 * 题材与商业表达方式分开：同样是玄幻 / 都市 / 历史，既可以是强情绪快节奏，
 * 也可以是有独立表达的类型文学，模板在两类之间分布。
 */
export const KUAIYUE_BOOK_TEMPLATES: readonly KuaiyueBookTemplate[] = [
  {
    title: '我在城中村开便利店',
    categoryId: 'urban-life',
    synopsis: '便利店的灯整夜亮着，三十七户人家的体面与难处在这里慢慢显影。',
  },
  {
    title: '重生后我把房贷还清了',
    categoryId: 'urban-life',
    synopsis: '从月供压顶到小有积蓄，这一次他先学会的是算账。',
  },
  {
    title: '离婚那天她升了职',
    categoryId: 'modern-emotion',
    synopsis: '一场体面的分手，两个成年人各自把生活重新拼好。',
  },
  {
    title: '我们的十年没有结局',
    categoryId: 'modern-emotion',
    synopsis: '青梅竹马走到分岔路口，谁都没有先说出口。',
  },
  {
    title: '小城照相馆',
    categoryId: 'period-realism',
    synopsis: '父亲的暗房、泛黄的相册，和一座小城四十年的变迁。',
  },
  {
    title: '九十年代的车间',
    categoryId: 'period-realism',
    synopsis: '下岗潮里，一群工人守着最后一条生产线。',
  },
  {
    title: '长安十二时',
    categoryId: 'history-classical',
    synopsis: '一夜之间，长安城的更鼓与人心同时乱了。',
  },
  {
    title: '江南织造局',
    categoryId: 'history-classical',
    synopsis: '一匹贡缎背后，是账册、规矩和人情织成的网。',
  },
  {
    title: '山河剑令',
    categoryId: 'xuanhuan-xianxia',
    synopsis: '少年握剑下山，第一课不是杀敌，而是放下仇。',
  },
  {
    title: '归墟问道',
    categoryId: 'xuanhuan-xianxia',
    synopsis: '三千年前的道统只剩一册残缺注疏，谁能读懂谁就能问道。',
  },
  {
    title: '灯塔与巨兽',
    categoryId: 'fantasy-adventure',
    synopsis: '海边灯塔每一次熄灭，都意味着一头巨兽正在靠近。',
  },
  {
    title: '拾荒者的地图',
    categoryId: 'fantasy-adventure',
    synopsis: '废土之上，一张手绘地图能换半条命。',
  },
  {
    title: '第七个来电',
    categoryId: 'suspense-thriller',
    synopsis: '凌晨三点的电话里，对方叫着她母亲的名字。',
  },
  {
    title: '雾锁旧公寓',
    categoryId: 'suspense-thriller',
    synopsis: '电梯停在十三层，门后是二十年前那场火的现场。',
  },
  {
    title: '末日后第七年',
    categoryId: 'sci-fi-apocalypse',
    synopsis: '幸存者用旧广播寻找同类，也寻找自己原来的名字。',
  },
  {
    title: '星港最后一班船',
    categoryId: 'sci-fi-apocalypse',
    synopsis: '撤离倒计时七十二小时，谁走、谁留，都要当场给答案。',
  },
  {
    title: '全服第一菜鸟',
    categoryId: 'gaming-esports',
    synopsis: '从被举报到被研究，他用了三个月改写整套打法。',
  },
  {
    title: '电竞陪练日记',
    categoryId: 'gaming-esports',
    synopsis: '陪练室里，五个失意的人拼出一支战队。',
  },
  {
    title: '我的邻居是只猫',
    categoryId: 'light-novel-derivative',
    synopsis: '三花猫会说话，还欠她三顿饭。',
  },
  {
    title: '异世界便利店夜班',
    categoryId: 'light-novel-derivative',
    synopsis: '夜班售货员接待的客人，一半来自异世界。',
  },
]

/**
 * 在「一次随机取值」内完成排重。
 *
 * 调用方先按一次 rng 抽到起始下标，这里从该下标向后顺序寻找第一份
 * 标题未在用的模板；池耗尽时回退到起始下标（允许合理重复），
 * 全程不再消耗随机数，保证随机序列与 v2 完全一致。
 */
export function selectKuaiyueBookTemplate(
  startIndex: number,
  activeTitles: readonly string[] = [],
): KuaiyueBookTemplate {
  const total = KUAIYUE_BOOK_TEMPLATES.length
  const start = ((startIndex % total) + total) % total
  const used = new Set(activeTitles)
  for (let offset = 0; offset < total; offset++) {
    const candidate = KUAIYUE_BOOK_TEMPLATES[(start + offset) % total]
    if (!used.has(candidate.title)) return candidate
  }
  return KUAIYUE_BOOK_TEMPLATES[start]
}