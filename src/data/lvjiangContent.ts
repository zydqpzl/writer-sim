// S4-B：南窗文学城专属内容池（NPC 笔名与作品模板）
//
// 定位（见 S4 指令）：南窗起源于 2011 年前后的阅读交流、书评与主题书单社区，
// 后来发展出原创签约能力。相对看重人物塑造与人物关系、情感表达与叙事完成度、
// 读者长期关注与社区讨论，也看作品的出版与影视潜力；同时允许商业套路文、
// 轻松娱乐作品和质量普通的作品存在，不把整站塑造成精品文学站。
//
// 内容池只提供「作品素材」，不参与作者行为判定：
// 更新习惯 / 创作风格仍由 NPCCreatorStyle 决定，与书名、分类、简介分离。
//
// 约束：
// - 模板数量不计入真实公开作品：只有被实际生成并写入存档的作品才会展示；
// - 池内不含改编邀约、版权成交、收益等尚未实现的业务记录；
// - 抽签只消耗一次随机数，排重采用确定性向后顺延，不额外抽取；
// - 本轮只覆盖南窗已实现的前五类题材入口。

export interface LvjiangBookTemplate {
  title: string
  /** 站点分类 ID，必须来自 LVJIANG_SITE_CATEGORIES */
  categoryId: string
  /** 作品简介（公开信息，读者详情页展示） */
  synopsis: string
}

/** 南窗专属笔名池（16 个原创笔名） */
export const LVJIANG_PEN_NAMES: readonly string[] = [
  '沈砚秋',
  '江照月',
  '旧巷听雨',
  '顾长明',
  '林逾静',
  '温言',
  '段小满',
  '陆时安',
  '半山栖',
  '苏叙',
  '宋知白',
  '陈默存',
  '许南枝',
  '落灯花',
  '周与行',
  '白露未晞',
]

/**
 * 南窗作品模板池（20 份）。
 *
 * 分布体现南窗的内容重心：都市现代与现实人生各 5 份，悬疑推理 4 份，
 * 古代故事与幻想世界各 3 份。既有偏文学表达的写法，也有更通俗、更商业化的作品，
 * 不把全站统一成同一种文艺腔调。
 */
export const LVJIANG_BOOK_TEMPLATES: readonly LvjiangBookTemplate[] = [
  // 都市现代
  {
    title: '写字楼的第十九层',
    categoryId: 'lv-urban',
    synopsis: '深夜还亮着灯的十九层，藏着全公司没人敢提的那个项目。',
  },
  {
    title: '我们毕业后的七年',
    categoryId: 'lv-urban',
    synopsis: '七年后的同学会，谁都没活成年少时说的样子。',
  },
  {
    title: '迟到的离职信',
    categoryId: 'lv-urban',
    synopsis: '辞职信写完又删，她最后把三年的委屈改成了三百字。',
  },
  {
    title: '相亲角的第一百次',
    categoryId: 'lv-urban',
    synopsis: '妈妈举着简历站在公园里，她终于决定自己去看一次。',
  },
  {
    title: '公司楼下的深夜食堂',
    categoryId: 'lv-urban',
    synopsis: '加班到十一点的人，都会在这家小馆子点同一碗面。',
  },
  // 现实人生
  {
    title: '母亲的旧账本',
    categoryId: 'lv-realism',
    synopsis: '一本记账簿里，写着三十年没说出口的家用与人情。',
  },
  {
    title: '老厂区的夏天',
    categoryId: 'lv-realism',
    synopsis: '厂子关停那年夏天，一群孩子第一次看见父亲低头。',
  },
  {
    title: '一条街上的三代人',
    categoryId: 'lv-realism',
    synopsis: '裁缝铺传到第三代，街要拆了，招牌还挂着。',
  },
  {
    title: '姐姐的房间',
    categoryId: 'lv-realism',
    synopsis: '姐姐出嫁后房间空了十年，直到她带着孩子回来。',
  },
  {
    title: '县城的月亮',
    categoryId: 'lv-realism',
    synopsis: '考上编制的那年，她开始怀疑留下是不是另一种出走。',
  },
  // 悬疑推理
  {
    title: '无人签收的信',
    categoryId: 'lv-mystery',
    synopsis: '每周三都有同一封挂号信，收件人已经去世五年。',
  },
  {
    title: '消失在旧楼里的人',
    categoryId: 'lv-mystery',
    synopsis: '录像里他走进四楼再没出来，而四楼只有三户人家。',
  },
  {
    title: '证词之外',
    categoryId: 'lv-mystery',
    synopsis: '三个证人都没说谎，可案子还是对不上。',
  },
  {
    title: '第七个目击者',
    categoryId: 'lv-mystery',
    synopsis: '案发当天有七个目击者，只有一个人记得下过雨。',
  },
  // 古代故事
  {
    title: '汴京女掌柜',
    categoryId: 'lv-ancient',
    synopsis: '一间茶楼、三本账，撑起她在汴京的全部体面。',
  },
  {
    title: '江南旧宅',
    categoryId: 'lv-ancient',
    synopsis: '老宅要卖，族谱里却多出一个谁也没听过的人。',
  },
  {
    title: '长街春深',
    categoryId: 'lv-ancient',
    synopsis: '长街上两家绣坊斗了十年，斗到最后成了亲家。',
  },
  // 幻想世界
  {
    title: '雾海来信',
    categoryId: 'lv-fantasy',
    synopsis: '雾散时才有船来，最近一封信只写了四个字：别等我。',
  },
  {
    title: '星球尽头的邮局',
    categoryId: 'lv-fantasy',
    synopsis: '银河最后一间邮局，只负责寄送无法送达的信。',
  },
  {
    title: '守灯人的最后一夜',
    categoryId: 'lv-fantasy',
    synopsis: '灯灭之前，他要把三百年来记下的名字念完。',
  },
]

/**
 * 在「一次随机取值」内完成排重。
 *
 * 调用方先按一次 rng 抽到起始下标，这里从该下标向后顺序寻找第一份
 * 标题未在用的模板；池耗尽时回退到起始下标（允许合理重复），
 * 全程不再消耗随机数，因此随机调用次数与顺序与松果口径一致。
 */
export function selectLvjiangBookTemplate(
  startIndex: number,
  activeTitles: readonly string[] = [],
): LvjiangBookTemplate {
  const total = LVJIANG_BOOK_TEMPLATES.length
  const start = ((startIndex % total) + total) % total
  const used = new Set(activeTitles)
  for (let offset = 0; offset < total; offset++) {
    const candidate = LVJIANG_BOOK_TEMPLATES[(start + offset) % total]
    if (!used.has(candidate.title)) return candidate
  }
  return LVJIANG_BOOK_TEMPLATES[start]
}