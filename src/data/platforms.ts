// 网文江湖：四大平台生态配置
// 本平台、等级、合同均为虚构设计，用于游戏机制与沉浸感，与现实网站无关。

import type { NovelPlatform, NovelPlatformId } from '../types/platform'

/**
 * 四大平台不是线性升级关系，而是代表不同的读者群体、变现规则和生存法则。
 * 玩家发书时选择平台，直接决定这一局的玩法流派。
 */
export const PLATFORMS: Record<NovelPlatformId, NovelPlatform> = {
  ZHONGDIAN: {
    id: 'ZHONGDIAN',
    name: '书盟中文网',
    tagline: '老牌长篇商业订阅大站',
    description:
      '网文界的老牌订阅平台，读者付费意愿强，版权价值高。签约门槛极高，大神扎堆，新人想出头必须靠质量和更新量双重硬实力。',
    businessModel: 'SUBSCRIPTION',
    algorithmFocus: {
      quality: 0.35,
      commerciality: 0.25,
      memeValue: 0.15,
      hype: 0.25,
    },
    baseContractDifficulty: 75,
    baseDailyReaders: 80_000,
    newBookBoost: 0.15,
    memeSpreadFactor: 0.8,
    eventWeights: {
      blackfan: 0.2,
      peerRoast: 0.35,
      antiPiracy: 0.2,
      commentRevolt: 0.25,
    },
    authorRanks: [
      {
        id: 'zhongdian_lv1',
        name: '驻站作者',
        contractType: '电子分成合约（未签约/基础入库）',
        baseShare: 40,
        monthlyAllowance: 0,
        revenueThreshold: 0,
        fanThreshold: 0,
        revenueShareMultiplier: 1,
        newBookBoostBonus: 0,
        contractDifficultyModifier: 0,
        fullAttendanceBonus: 0,
        description: '刚注册的新人，分成最低，曝光靠熬。',
        privileges: ['仅支持读者自由打赏'],
      },
      {
        id: 'zhongdian_lv2',
        name: '签约作家',
        contractType: '标准分账授权协议',
        baseShare: 50,
        monthlyAllowance: 600,
        revenueThreshold: 1_000,
        fanThreshold: 50,
        revenueShareMultiplier: 1.25,
        newBookBoostBonus: 0.03,
        contractDifficultyModifier: -5,
        fullAttendanceBonus: Math.round(600 / 30),
        description: '跨过签约门槛，分成小幅提升，编辑开始关注。',
        privileges: ['解锁首订推荐位排期'],
      },
      {
        id: 'zhongdian_lv3',
        name: '骨干作家',
        contractType: '优质作品独家版权协议（精品梯队）',
        baseShare: 60,
        monthlyAllowance: 1_200,
        revenueThreshold: 10_000,
        fanThreshold: 500,
        revenueShareMultiplier: 1.5,
        newBookBoostBonus: 0.06,
        contractDifficultyModifier: -10,
        fullAttendanceBonus: Math.round(1_200 / 30),
        description: '作品进入精品频道，享受更高分成与推荐位。',
        privileges: ['新书入库自带 10% 初始曝光加成'],
      },
      {
        id: 'zhongdian_lv4',
        name: '名家作家',
        contractType: '深度定制长约协议（全勤+保底分成）',
        baseShare: 70,
        monthlyAllowance: 3_000,
        revenueThreshold: 50_000,
        fanThreshold: 3_000,
        revenueShareMultiplier: 1.75,
        newBookBoostBonus: 0.1,
        contractDifficultyModifier: -15,
        fullAttendanceBonus: Math.round(3_000 / 30),
        description: '一书封神，平台资源倾斜，版权部主动找上门。',
        privileges: ['自动保送主站首页轮播位'],
      },
      {
        id: 'zhongdian_lv5',
        name: '殿堂作家',
        contractType: '终身白金合作协议（全版权战略运营）',
        baseShare: 80,
        monthlyAllowance: 8_000,
        revenueThreshold: 200_000,
        fanThreshold: 15_000,
        revenueShareMultiplier: 2,
        newBookBoostBonus: 0.15,
        contractDifficultyModifier: -20,
        fullAttendanceBonus: Math.round(8_000 / 30),
        description: '平台的门面招牌，天价合约与 IP 改编信手拈来。',
        privileges: ['影视漫改优先立项', '长尾长效版税'],
      },
    ],
  },
  KUAIYUE: {
    id: 'KUAIYUE',
    name: '松果小说',
    tagline: '算法驱动型免费流量大厂',
    description:
      '免费广告分成模式，流量大但算法极其冷酷。书好不一定有人看，追读、完读率决定生死。适合快速起量、赚快钱，但缺乏长期 IP 价值。',
    businessModel: 'FREE_AD',
    algorithmFocus: {
      quality: 0.15,
      commerciality: 0.35,
      memeValue: 0.25,
      hype: 0.25,
    },
    baseContractDifficulty: 30,
    baseDailyReaders: 200_000,
    newBookBoost: 0.35,
    memeSpreadFactor: 1.2,
    eventWeights: {
      blackfan: 0.15,
      peerRoast: 0.2,
      antiPiracy: 0.15,
      commentRevolt: 0.5,
    },
    authorRanks: [
      {
        id: 'kuaiyue_lv1',
        name: '测试写手',
        contractType: '开放式广告测试协议',
        baseShare: 35,
        monthlyAllowance: 0,
        revenueThreshold: 0,
        fanThreshold: 0,
        revenueShareMultiplier: 1,
        newBookBoostBonus: 0,
        contractDifficultyModifier: 0,
        fullAttendanceBonus: 0,
        description: '算法池里的炮灰，一分钱难倒英雄汉。',
        privileges: ['纯算法灰度测试池'],
      },
      {
        id: 'kuaiyue_lv2',
        name: '签约创作者',
        contractType: '标准算法推荐协议',
        baseShare: 50,
        monthlyAllowance: 600,
        revenueThreshold: 800,
        fanThreshold: 100,
        revenueShareMultiplier: 1.2,
        newBookBoostBonus: 0.04,
        contractDifficultyModifier: -3,
        fullAttendanceBonus: Math.round(600 / 30),
        description: '被算法挑中，流量开始稳定涌入。',
        privileges: ['二阶段推荐流准入资格'],
      },
      {
        id: 'kuaiyue_lv3',
        name: '优质操盘手',
        contractType: '商业独家分成协议',
        baseShare: 65,
        monthlyAllowance: 1_500,
        revenueThreshold: 6_000,
        fanThreshold: 800,
        revenueShareMultiplier: 1.4,
        newBookBoostBonus: 0.08,
        contractDifficultyModifier: -8,
        fullAttendanceBonus: Math.round(1_500 / 30),
        description: '广告分成可观，日更就是印钞机。',
        privileges: ['触达千万级下沉流量大盘'],
      },
      {
        id: 'kuaiyue_lv4',
        name: '核心工作室',
        contractType: '保底+广告阶梯分账协议',
        baseShare: 75,
        monthlyAllowance: 4_000,
        revenueThreshold: 30_000,
        fanThreshold: 4_000,
        revenueShareMultiplier: 1.65,
        newBookBoostBonus: 0.12,
        contractDifficultyModifier: -12,
        fullAttendanceBonus: Math.round(4_000 / 30),
        description: '站内头部作者，开书自带广告位。',
        privileges: ['专属算法运营推流位', '断更缓冲 2 天'],
      },
      {
        id: 'kuaiyue_lv5',
        name: '首席流量合伙人',
        contractType: '平台战略买量保底合约',
        baseShare: 85,
        monthlyAllowance: 10_000,
        revenueThreshold: 120_000,
        fanThreshold: 20_000,
        revenueShareMultiplier: 1.95,
        newBookBoostBonus: 0.18,
        contractDifficultyModifier: -18,
        fullAttendanceBonus: Math.round(10_000 / 30),
        description: '平台死保的流量担当，断更一天算法都为你哭泣。',
        privileges: ['新书立项自动配发专属买量预算包'],
      },
    ],
  },
  SUCHUAN: {
    id: 'SUCHUAN',
    name: '风行中文网',
    tagline: '高频日更与极速首订平台',
    description:
      '以“快节奏、强爽点、日更两万”著称。首订决定生死，生命周期极短，停更一天追读就归零。适合人形码字机快速攒首付，但不适合想沉淀口碑的作者。',
    businessModel: 'SUBSCRIPTION',
    algorithmFocus: {
      quality: 0.1,
      commerciality: 0.4,
      memeValue: 0.3,
      hype: 0.2,
    },
    baseContractDifficulty: 40,
    baseDailyReaders: 120_000,
    newBookBoost: 0.25,
    memeSpreadFactor: 1.5,
    eventWeights: {
      blackfan: 0.3,
      peerRoast: 0.3,
      antiPiracy: 0.25,
      commentRevolt: 0.15,
    },
    authorRanks: [
      {
        id: 'suchuan_lv1',
        name: '入库写手',
        contractType: '极速首订测试约',
        baseShare: 45,
        monthlyAllowance: 0,
        revenueThreshold: 0,
        fanThreshold: 0,
        revenueShareMultiplier: 1,
        newBookBoostBonus: 0,
        contractDifficultyModifier: 0,
        fullAttendanceBonus: 0,
        description: '首订扑街概率极高，绝大多数人倒在第一本书。',
        privileges: ['24 小时首订达标自动转正'],
      },
      {
        id: 'suchuan_lv2',
        name: '专职作者',
        contractType: '标准日更连载约',
        baseShare: 55,
        monthlyAllowance: 900,
        revenueThreshold: 1_200,
        fanThreshold: 80,
        revenueShareMultiplier: 1.22,
        newBookBoostBonus: 0.03,
        contractDifficultyModifier: -4,
        fullAttendanceBonus: Math.round(900 / 30) + 30,
        description: '靠更新量站稳脚跟，编辑看你像看一台打印机。',
        privileges: ['新书强推轮空补偿'],
      },
      {
        id: 'suchuan_lv3',
        name: '金牌作者',
        contractType: '深度首订对赌协议',
        baseShare: 65,
        monthlyAllowance: 1_800,
        revenueThreshold: 8_000,
        fanThreshold: 600,
        revenueShareMultiplier: 1.44,
        newBookBoostBonus: 0.07,
        contractDifficultyModifier: -9,
        fullAttendanceBonus: Math.round(1_800 / 30) + 60,
        description: '首订破纪录，你就是平台的流量发动机。',
        privileges: ['专享强推上架首订加权'],
      },
      {
        id: 'suchuan_lv4',
        name: '王牌作者',
        contractType: '高阶产能买断/分账协议',
        baseShare: 75,
        monthlyAllowance: 3_600,
        revenueThreshold: 40_000,
        fanThreshold: 3_500,
        revenueShareMultiplier: 1.67,
        newBookBoostBonus: 0.11,
        contractDifficultyModifier: -14,
        fullAttendanceBonus: Math.round(3_600 / 30) + 120,
        description: '月票榜常客，读者追更到凌晨三点。',
        privileges: ['完本极速结算', '新书免审直签'],
      },
      {
        id: 'suchuan_lv5',
        name: '至尊作者',
        contractType: '独家驻站特聘长约',
        baseShare: 85,
        monthlyAllowance: 8_000,
        revenueThreshold: 150_000,
        fanThreshold: 18_000,
        revenueShareMultiplier: 1.89,
        newBookBoostBonus: 0.16,
        contractDifficultyModifier: -20,
        fullAttendanceBonus: Math.round(8_000 / 30) + 133,
        description: '日更两万如喝水，全站公认的码字永动机。',
        privileges: ['专属爆更定制打赏活动通道'],
      },
    ],
  },
  LVJIANG: {
    id: 'LVJIANG',
    name: '南窗文学城',
    tagline: '高黏性社群与 IP 版权摇篮',
    description:
      '以长情读者和强社群著称，订阅收益一般，但版权改编价值极高。圈子相对封闭，黑粉容易抱团，常因道德细节被举报。适合写高质量群像剧的作者。',
    businessModel: 'IP_DRIVEN',
    algorithmFocus: {
      quality: 0.4,
      commerciality: 0.1,
      memeValue: 0.2,
      hype: 0.3,
    },
    baseContractDifficulty: 55,
    baseDailyReaders: 50_000,
    newBookBoost: 0.2,
    memeSpreadFactor: 1.0,
    eventWeights: {
      blackfan: 0.25,
      peerRoast: 0.15,
      antiPiracy: 0.1,
      commentRevolt: 0.5,
    },
    authorRanks: [
      {
        id: 'lvjiang_lv1',
        name: '自由作者',
        contractType: '社区自由交流入库协议',
        baseShare: 40,
        monthlyAllowance: 0,
        revenueThreshold: 0,
        fanThreshold: 0,
        revenueShareMultiplier: 1,
        newBookBoostBonus: 0,
        contractDifficultyModifier: 0,
        fullAttendanceBonus: 0,
        description: '在小圈子里默默写文，订阅寥若晨星。',
        privileges: ['仅读者投喂与评论区交流'],
      },
      {
        id: 'lvjiang_lv2',
        name: '签约作者',
        contractType: '独家作品连载协议',
        baseShare: 50,
        monthlyAllowance: 500,
        revenueThreshold: 600,
        fanThreshold: 80,
        revenueShareMultiplier: 1.11,
        newBookBoostBonus: 0.03,
        contractDifficultyModifier: -4,
        fullAttendanceBonus: Math.round(500 / 30),
        description: '偶尔能挤入分频榜单，开始积累长情读者。',
        privileges: ['开放全站榜单晋级积分通道'],
      },
      {
        id: 'lvjiang_lv3',
        name: '重点作者',
        contractType: '核心版权代理协议',
        baseShare: 60,
        monthlyAllowance: 1_500,
        revenueThreshold: 5_000,
        fanThreshold: 600,
        revenueShareMultiplier: 1.25,
        newBookBoostBonus: 0.07,
        contractDifficultyModifier: -8,
        fullAttendanceBonus: Math.round(1_500 / 30),
        description: '榜单前排钉子户，评论区画风自成一派。',
        privileges: ['广播剧/出版优先评估通道'],
      },
      {
        id: 'lvjiang_lv4',
        name: '版权名家',
        contractType: '深度知识产权战略合约',
        baseShare: 70,
        monthlyAllowance: 4_000,
        revenueThreshold: 25_000,
        fanThreshold: 3_000,
        revenueShareMultiplier: 1.45,
        newBookBoostBonus: 0.1,
        contractDifficultyModifier: -13,
        fullAttendanceBonus: Math.round(4_000 / 30),
        description: '版权部重点关注对象，改编邀约开始出现。',
        privileges: ['读者打赏全站弹幕播报', '二创扶持'],
      },
      {
        id: 'lvjiang_lv5',
        name: '代表性作家',
        contractType: '终身文学 IP 孵化伙伴协议',
        baseShare: 80,
        monthlyAllowance: 8_500,
        revenueThreshold: 100_000,
        fanThreshold: 12_000,
        revenueShareMultiplier: 1.75,
        newBookBoostBonus: 0.15,
        contractDifficultyModifier: -18,
        fullAttendanceBonus: Math.round(8_500 / 30),
        description: '作品频繁售出影视/有声/漫画版权，靠 IP 躺着赚钱。',
        privileges: ['影视漫游全版权衍生优先竞标权'],
      },
    ],
  },
}

/** 全部平台配置列表：保留完整注册表语义，供需要全部平台的消费者使用 */
export const PLATFORM_LIST = Object.values(PLATFORMS)

/** 玩家可浏览及创建新书的平台 ID，顺序与原平台列表一致 */
export const OPEN_PLATFORM_IDS: readonly NovelPlatformId[] = [
  'ZHONGDIAN',
  'KUAIYUE',
  'SUCHUAN',
  'LVJIANG',
]

/** 玩家开放平台配置列表 */
export const OPEN_PLATFORM_LIST = OPEN_PLATFORM_IDS.map((id) => PLATFORMS[id])

/** 查询平台是否开放普通浏览及新书创建；不影响已有作品经营与结算 */
export function isPlatformOpen(platformId: NovelPlatformId): boolean {
  return OPEN_PLATFORM_IDS.includes(platformId)
}

/** 根据累计收益与粉丝，计算在某平台的当前作家等级与下一级信息 */
export function getPlatformAuthorRank(
  platformId: NovelPlatformId,
  totalRevenue: number,
  totalFans: number,
): {
  currentRank: import('../types/platform').PlatformAuthorRank
  nextRank: import('../types/platform').PlatformAuthorRank | null
  progressToNext: number
} {
  const platform = PLATFORMS[platformId]
  const ranks = platform.authorRanks
  let currentRank = ranks[0]
  let nextRank: import('../types/platform').PlatformAuthorRank | null = null

  for (let i = 0; i < ranks.length; i++) {
    const rank = ranks[i]
    if (totalRevenue >= rank.revenueThreshold && totalFans >= rank.fanThreshold) {
      currentRank = rank
      nextRank = ranks[i + 1] ?? null
    } else {
      break
    }
  }

  let progressToNext = 0
  if (nextRank) {
    const revenueProgress = Math.min(
      1,
      Math.max(
        0,
        (totalRevenue - currentRank.revenueThreshold) /
          (nextRank.revenueThreshold - currentRank.revenueThreshold),
      ),
    )
    const fanProgress = Math.min(
      1,
      Math.max(
        0,
        (totalFans - currentRank.fanThreshold) /
          (nextRank.fanThreshold - currentRank.fanThreshold),
      ),
    )
    progressToNext = Math.min(revenueProgress, fanProgress)
  }

  return { currentRank, nextRank, progressToNext }
}
