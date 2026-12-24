/**
 * P3-B1-B1 固定行为基线（捕获自 c0bc748，存档 schema v2）。
 *
 * 这些值是人工审阅后固定的测试输入/预期，不由测试运行时生成。
 * 未来如确属需求变化，必须单独审查差异并显式修改本文件；禁止自动覆盖。
 */

import type { NPCCreator } from '../types/platform'
import type { DailyCountTuple, LeaderboardEntryTuple } from './platformBehaviorTestKit'

export const BASELINE_COMMIT = 'c0bc748dc52a2e7da05f923eb236106662982982'
export const BASELINE_SEED = 20261215
export const INITIAL_NPC_RNG_CALLS = 220
export const INITIAL_NEXT_RANDOM = 0.551675986032933
export const INITIAL_FIRST_NPC_RANDOM_VALUES = [
  0.33791659539565444,
  0.8505315666552633,
  0.15193747379817069,
  0.17131776525638998,
  0.7192024807445705,
  0.8518157100770622,
  0.4077794272452593,
  0.5377776033710688,
  0.649904653429985,
  0.9947717399336398,
  0.8678729459643364,
]
export const INITIAL_RAW_DIGEST = '12927ffd'
export const INITIAL_SEMANTIC_DIGEST = '3e30b0f4'

/** A1/A2：五平台生成顺序、全部身份与经营字段的 v2 原始结构基线。 */
export const INITIAL_NPCS: NPCCreator[] = [
  { id: 'npc_1', name: '一夜封神', style: 'QUALITY_MONSTER', currentBookTitle: '旧日支配者的退休生活', platformId: 'ZHONGDIAN', hype: 30.81117708981037, wordCount: 112177, quality: 74.52126266621053, commerciality: 45.096873689908534, memeValue: 23.0658882628195, readerRetention: 0.24497139602899554, status: 'ACTIVE', consecutiveDailyUpdates: 29, bookAgeDays: 52, relationship: 0, hasMetPlayer: false },
  { id: 'npc_2', name: '南窗鸽子', style: 'TURTLE', currentBookTitle: '开局惊艳然后消失', platformId: 'ZHONGDIAN', hype: 40.05992692708969, wordCount: 68293, quality: 58.30076587572694, commerciality: 60.554501810111105, memeValue: 16.222561102360487, readerRetention: 0.1419431066373363, status: 'ACTIVE', consecutiveDailyUpdates: 27, bookAgeDays: 25, relationship: 0, hasMetPlayer: false },
  { id: 'npc_3', name: '反套路先锋', style: 'SPEED_RUN', currentBookTitle: '开局签到十万个金手指', platformId: 'ZHONGDIAN', hype: 17.73379648849368, wordCount: 173305, quality: 57.53616185113788, commerciality: 42.435221385676414, memeValue: 46.972718285862356, readerRetention: 0.17754265894182025, status: 'ACTIVE', consecutiveDailyUpdates: 15, bookAgeDays: 24, relationship: 0, hasMetPlayer: false },
  { id: 'npc_4', name: '龙空战神', style: 'TURTLE', currentBookTitle: '开局惊艳然后消失', platformId: 'ZHONGDIAN', hype: 45.849420202896, wordCount: 22384, quality: 47.23708197660744, commerciality: 48.38956957682967, memeValue: 35.342047000769526, readerRetention: 0.193974561127834, status: 'ACTIVE', consecutiveDailyUpdates: 21, bookAgeDays: 29, relationship: 0, hasMetPlayer: false },
  { id: 'npc_5', name: '何遇', style: 'SPEED_RUN', currentBookTitle: '我的邻居是只猫', platformId: 'KUAIYUE', hype: 43.45350406318903, wordCount: 156873, quality: 68.0752164106816, commerciality: 76.41099588666111, memeValue: 53.9637934952043, readerRetention: 0.17936453530564905, status: 'ACTIVE', consecutiveDailyUpdates: 13, bookAgeDays: 45, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'light-novel-derivative', synopsis: '三花猫会说话，还欠她三顿饭。' } },
  { id: 'npc_6', name: '江晚灯', style: 'TURTLE', currentBookTitle: '重生后我把房贷还清了', platformId: 'KUAIYUE', hype: 57.42031279206276, wordCount: 111438, quality: 66.98374888673425, commerciality: 42.98990310356021, memeValue: 43.678472163155675, readerRetention: 0.30338307628408073, status: 'ACTIVE', consecutiveDailyUpdates: 1, bookAgeDays: 7, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'urban-life', synopsis: '从月供压顶到小有积蓄，这一次他先学会的是算账。' } },
  { id: 'npc_7', name: '沈砚青', style: 'SLACKER', currentBookTitle: '长安十二时', platformId: 'KUAIYUE', hype: 44.34153760038316, wordCount: 121756, quality: 35.683654218912125, commerciality: 60.41007474716753, memeValue: 37.52848342526704, readerRetention: 0.285966643714346, status: 'ACTIVE', consecutiveDailyUpdates: 14, bookAgeDays: 37, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'history-classical', synopsis: '一夜之间，长安城的更鼓与人心同时乱了。' } },
  { id: 'npc_8', name: '江晚灯', style: 'QUALITY_MONSTER', currentBookTitle: '我在城中村开便利店', platformId: 'KUAIYUE', hype: 59.64646092802286, wordCount: 62135, quality: 50.75004888512194, commerciality: 82.52608857303858, memeValue: 43.84169975062832, readerRetention: 0.05917980077210814, status: 'ACTIVE', consecutiveDailyUpdates: 28, bookAgeDays: 19, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'urban-life', synopsis: '便利店的灯整夜亮着，三十七户人家的体面与难处在这里慢慢显影。' } },
  { id: 'npc_9', name: '一夜封神', style: 'QUALITY_MONSTER', currentBookTitle: '赛博朋克育儿经', platformId: 'SUCHUAN', hype: 37.600688971579075, wordCount: 72733, quality: 37.4602286349982, commerciality: 89.54276621388271, memeValue: 47.575556667055935, readerRetention: 0.20971437508706003, status: 'ACTIVE', consecutiveDailyUpdates: 10, bookAgeDays: 42, relationship: 0, hasMetPlayer: false },
  { id: 'npc_10', name: '一夜封神', style: 'SPEED_RUN', currentBookTitle: '全民转职：我召唤师无敌', platformId: 'SUCHUAN', hype: 55.45454120263457, wordCount: 68538, quality: 51.2394340261817, commerciality: 49.88516825996339, memeValue: 39.408807368949056, readerRetention: 0.11782242173794658, status: 'ACTIVE', consecutiveDailyUpdates: 2, bookAgeDays: 24, relationship: 0, hasMetPlayer: false },
  { id: 'npc_11', name: '水文宗师', style: 'DRAMA_QUEEN', currentBookTitle: '对线三界：作者不服来战', platformId: 'SUCHUAN', hype: 28.60732669942081, wordCount: 28930, quality: 44.759962597861886, commerciality: 65.45925671979785, memeValue: 51.34104422153905, readerRetention: 0.05875075301155448, status: 'ACTIVE', consecutiveDailyUpdates: 23, bookAgeDays: 25, relationship: 0, hasMetPlayer: false },
  { id: 'npc_12', name: '伏笔之神', style: 'SPEED_RUN', currentBookTitle: '重生之我在末日囤物资', platformId: 'SUCHUAN', hype: 26.1636564694345, wordCount: 114725, quality: 65.16170147061348, commerciality: 86.36630544951186, memeValue: 19.662560516502708, readerRetention: 0.18431285261176528, status: 'ACTIVE', consecutiveDailyUpdates: 10, bookAgeDays: 18, relationship: 0, hasMetPlayer: false },
  { id: 'npc_13', name: '周与行', style: 'TURTLE', currentBookTitle: '第七个目击者', platformId: 'LVJIANG', hype: 25.532802756875753, wordCount: 50303, quality: 72.52609181031585, commerciality: 55.4997014622204, memeValue: 62.03958666557446, readerRetention: 0.27929285911377516, status: 'ACTIVE', consecutiveDailyUpdates: 28, bookAgeDays: 8, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'lv-mystery', synopsis: '案发当天有七个目击者，只有一个人记得下过雨。' } },
  { id: 'npc_14', name: '温言', style: 'DRAMA_QUEEN', currentBookTitle: '我们毕业后的七年', platformId: 'LVJIANG', hype: 23.90844075381756, wordCount: 130942, quality: 80.95110487006605, commerciality: 35.82238422660157, memeValue: 24.807932515628636, readerRetention: 0.10105105261318387, status: 'ACTIVE', consecutiveDailyUpdates: 17, bookAgeDays: 58, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'lv-urban', synopsis: '七年后的同学会，谁都没活成年少时说的样子。' } },
  { id: 'npc_15', name: '半山栖', style: 'DRAMA_QUEEN', currentBookTitle: '江南旧宅', platformId: 'LVJIANG', hype: 18.980333361774683, wordCount: 76440, quality: 77.5231243930757, commerciality: 51.32211734727025, memeValue: 17.499389624223113, readerRetention: 0.20797747229225932, status: 'ACTIVE', consecutiveDailyUpdates: 20, bookAgeDays: 35, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'lv-ancient', synopsis: '老宅要卖，族谱里却多出一个谁也没听过的人。' } },
  { id: 'npc_16', name: '段小满', style: 'TURTLE', currentBookTitle: '汴京女掌柜', platformId: 'LVJIANG', hype: 42.77880521863699, wordCount: 162920, quality: 70.50246240384877, commerciality: 48.0632391567342, memeValue: 52.43706095172092, readerRetention: 0.2071899026632309, status: 'ACTIVE', consecutiveDailyUpdates: 12, bookAgeDays: 48, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'lv-ancient', synopsis: '一间茶楼、三本账，撑起她在汴京的全部体面。' } },
  { id: 'npc_17', name: '炉边讲故事', style: 'QUALITY_MONSTER', currentBookTitle: '黑塔下的雇佣兵', platformId: 'HEIMAO', hype: 52.61232475712895, wordCount: 89602, quality: 77.77040981128812, commerciality: 34.15678039146587, memeValue: 30.233484165742993, readerRetention: 0.27290131282061336, status: 'ACTIVE', consecutiveDailyUpdates: 11, bookAgeDays: 8, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'hm-magic', synopsis: '塔里雇人送死，塔外雇人收尸，他两边都接活。' } },
  { id: 'npc_18', name: '灰雾旅人', style: 'DRAMA_QUEEN', currentBookTitle: '北境守城第九日', platformId: 'HEIMAO', hype: 32.35883109234273, wordCount: 50840, quality: 49.90348495915532, commerciality: 48.258601075038314, memeValue: 25.470489097293466, readerRetention: 0.30856365968938915, status: 'ACTIVE', consecutiveDailyUpdates: 20, bookAgeDays: 50, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'hm-history', synopsis: '粮尽援绝的第九天，城头上还站着三十七个人。' } },
  { id: 'npc_19', name: '五更天', style: 'TURTLE', currentBookTitle: '楼道里的第四条脚步声', platformId: 'HEIMAO', hype: 27.52742732837796, wordCount: 49455, quality: 51.04748387262225, commerciality: 49.66138087166473, memeValue: 47.43241743091494, readerRetention: 0.11795092595275491, status: 'ACTIVE', consecutiveDailyUpdates: 0, bookAgeDays: 30, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'hm-horror', synopsis: '三个人上楼，四步一拍，谁都没敢先开口。' } },
  { id: 'npc_20', name: '灯下抄书', style: 'SPEED_RUN', currentBookTitle: '夏天结束前写完的信', platformId: 'HEIMAO', hype: 51.43118190541863, wordCount: 41235, quality: 65.16771585121751, commerciality: 45.260235217399895, memeValue: 49.30289066070691, readerRetention: 0.05023618813138456, status: 'ACTIVE', consecutiveDailyUpdates: 17, bookAgeDays: 49, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'hm-youth', synopsis: '信写了三年，寄出去时她已经改了两次称呼。' } },
]

export interface LongSimulationGolden {
  label: string
  seed: number
  simulatedDays: number
  hasPlayerProject: boolean
  playerProjectUpdatedByPlatformEngine: false
  playerProjectUnchanged: boolean
  initialNpcCount: number
  finalNpcCount: number
  uniqueNpcIdCount: number
  addedNpcCount: number
  completedCount: number
  abandonedCount: number
  hiatusCount: number
  activeCount: number
  duplicateNpcIds: string[]
  interactionsGenerated: number
  rumorsGenerated: number
  retainedInteractions: number
  retainedRumors: number
  ecosystemBytesInitial: number
  ecosystemBytesFinal: number
  ecosystemBytesDelta: number
  initialRngCalls: number
  finalRngCallsBeforeProbe: number
  finalRngStateBeforeProbe: number
  nextRandomValues: number[]
  initialRawDigest: string
  finalRawDigest: string
  initialSemanticDigest: string
  finalSemanticDigest: string
  finalPlayerRankings: Array<{ platformId: string; boardType: string; rank: number }>
  dailyCounts: DailyCountTuple[]
  dailyDigests: {
    npcs: string
    leaderboards: string
    interactions: string
    rumors: string
    memeTrends: string
    semantic: string
  }
  milestones: Array<{
    day: number
    counts: DailyCountTuple
    digests: {
      npcs: string
      leaderboards: string
      interactions: string
      rumors: string
      memeTrends: string
      semantic: string
    }
  }>
}

export const NO_PLAYER_DAILY = {
  seed: 3101,
  rawDigest: '8b58c98d',
  semanticDigest: '3cf80b43',
  leaderboardDigest: '1e7f0edc',
  npcDigest: '59fef448',
  calls: 107,
  next: [0.1209192422684282, 0.06000688928179443, 0.5521885065827519, 0.5297409654594958],
  firstNpc: { id: 'npc_1', name: '一夜封神', style: 'QUALITY_MONSTER', currentBookTitle: '旧日支配者的退休生活', platformId: 'ZHONGDIAN', hype: 29.617408128231766, wordCount: 116606, quality: 76.47023515310138, commerciality: 44.57227352634072, memeValue: 22.893336680019274, readerRetention: 0.25629192338325085, status: 'ACTIVE', consecutiveDailyUpdates: 30, bookAgeDays: 53, relationship: 0, hasMetPlayer: false },
  logs: [] as string[],
}

export const PLAYER_DAILY = {
  seed: 3102,
  rawDigest: 'f0608f6f',
  semanticDigest: '8755a2e1',
  leaderboardDigest: 'c505b915',
  npcDigest: '549c25c2',
  calls: 115,
  next: [0.7942332441452891, 0.28298201924189925, 0.294590248959139, 0.24975983100011945],
  firstNpc: { id: 'npc_1', name: '一夜封神', style: 'QUALITY_MONSTER', currentBookTitle: '旧日支配者的退休生活', platformId: 'ZHONGDIAN', hype: 29.267905899845065, wordCount: 114859, quality: 74.5722429419402, commerciality: 44.5102157528745, memeValue: 24.22310258820653, readerRetention: 0.25613401128910485, status: 'ACTIVE', consecutiveDailyUpdates: 30, bookAgeDays: 53, relationship: 5, hasMetPlayer: true },
  interactions: [{id:'interaction_1',day:2,platformId:'ZHONGDIAN',npcId:'npc_3',npcName:'反套路先锋',type:'PRAISE',text:'【书盟中文网】作者「反套路先锋」在评论区公开 praise：“这章写法很特别，继续保持。”',effect:{hype:4,retention:0.01,relationshipDelta:5}},{id:'interaction_2',day:2,platformId:'ZHONGDIAN',npcId:'npc_1',npcName:'一夜封神',type:'PRAISE',text:'【书盟中文网】作者「一夜封神」在评论区公开 praise：“这新人有点东西，老手看了都点头。”',effect:{hype:4,retention:0.01,relationshipDelta:5}}],
  rumors: [{id:'rumor_1',day:2,platformId:'HEIMAO',text:'【黑猫文库】NPC 作者「五更天」的新书《楼道里的第四条脚步声》数据不佳，已经太监切书。',involvesPlayer:false},{id:'rumor_2',day:2,platformId:'ZHONGDIAN',text:'【书盟中文网】作者「反套路先锋」在评论区公开 praise：“这章写法很特别，继续保持。”',involvesPlayer:false},{id:'rumor_3',day:2,platformId:'ZHONGDIAN',text:'【书盟中文网】作者「一夜封神」在评论区公开 praise：“这新人有点东西，老手看了都点头。”',involvesPlayer:false}],
}

export const MULTI_PLATFORM_RESPAWN = {
  seed: 3104,
  calls: 129,
  next: [0.9710286292247474, 0.8374256622046232, 0.23659757967106998, 0.507530398434028],
  rawDigest: 'bc6516c4',
  added: [
    { id: 'npc_21', name: '键盘侠之王', style: 'SPEED_RUN', currentBookTitle: '我在修仙界送外卖', platformId: 'ZHONGDIAN', hype: 45.26664724492934, wordCount: 114684, quality: 46.50447329704184, commerciality: 68.21371980803087, memeValue: 59.659288845257834, readerRetention: 0.25620449597015976, status: 'ACTIVE', consecutiveDailyUpdates: 29, bookAgeDays: 10, relationship: 0, hasMetPlayer: false },
    { id: 'npc_22', name: '顾南舟', style: 'SPEED_RUN', currentBookTitle: '离婚那天她升了职', platformId: 'KUAIYUE', hype: 49.498243963685816, wordCount: 138150, quality: 69.7161144670099, commerciality: 57.83342113823164, memeValue: 42.50797549961135, readerRetention: 0.08801132990512997, status: 'ACTIVE', consecutiveDailyUpdates: 17, bookAgeDays: 13, relationship: 0, hasMetPlayer: false, siteMeta: { categoryId: 'modern-emotion', synopsis: '一场体面的分手，两个成年人各自把生活重新拼好。' } },
  ] as NPCCreator[],
}

export const SAME_PLATFORM_RESPAWN = {
  seed: 3105,
  calls: 142,
  next: [0.4503999224398285, 0.35244283825159073, 0.06635951739735901, 0.6810510067734867],
  rawDigest: 'f7836d53',
  added: [
    { id: 'npc_21', name: '龙空战神', style: 'TURTLE', currentBookTitle: '第三本了一定完本', platformId: 'ZHONGDIAN', hype: 11.549340874291957, wordCount: 14921, quality: 71.1853915671818, commerciality: 69.87050767033361, memeValue: 37.76918269600719, readerRetention: 0.13973215490113944, status: 'ACTIVE', consecutiveDailyUpdates: 0, bookAgeDays: 44, relationship: 0, hasMetPlayer: false },
    { id: 'npc_22', name: '咸鱼写手', style: 'TURTLE', currentBookTitle: '开局惊艳然后消失', platformId: 'ZHONGDIAN', hype: 24.873040401758626, wordCount: 137832, quality: 63.08443914260715, commerciality: 59.33550233754795, memeValue: 63.80490038730204, readerRetention: 0.22246440608985724, status: 'ACTIVE', consecutiveDailyUpdates: 22, bookAgeDays: 52, relationship: 0, hasMetPlayer: false },
    { id: 'npc_23', name: '剧情狂魔', style: 'TURTLE', currentBookTitle: '新书：这次绝对不鸽', platformId: 'ZHONGDIAN', hype: 45.70979538903106, wordCount: 198027, quality: 71.66017634281889, commerciality: 39.484815311501734, memeValue: 30.44880935177207, readerRetention: 0.15437644109595566, status: 'ACTIVE', consecutiveDailyUpdates: 19, bookAgeDays: 33, relationship: 0, hasMetPlayer: false },
  ] as NPCCreator[],
}

export const NATURAL_ABANDONED = {
  npc: { ...INITIAL_NPCS[1], id: 'npc_fixture', name: '同名作者', style: 'TURTLE', currentBookTitle: '同名作品', platformId: 'ZHONGDIAN', hype: 34, wordCount: 100000, quality: 60, commerciality: 60, memeValue: 40, readerRetention: 0.3, status: 'ABANDONED', consecutiveDailyUpdates: 0, bookAgeDays: 11, relationship: 0, hasMetPlayer: false } as NPCCreator,
  logs: ['【书盟中文网】NPC 作者「同名作者」的新书《同名作品》数据不佳，已经太监切书。'],
}

export const NATURAL_COMPLETED = {
  npc: { ...INITIAL_NPCS[1], id: 'npc_fixture', name: '同名作者', style: 'SLACKER', currentBookTitle: '同名作品', platformId: 'ZHONGDIAN', hype: 61, wordCount: 300001, quality: 60, commerciality: 60, memeValue: 40, readerRetention: 0.3, status: 'COMPLETED', consecutiveDailyUpdates: 10, bookAgeDays: 10, relationship: 0, hasMetPlayer: false } as NPCCreator,
  logs: ['【书盟中文网】NPC 作者「同名作者」的《同名作品》正式完结，读者在评论区排队撒花。'],
}

export const INTERACTION_TYPE_GOLDEN = {
  CHAPTER_REC: { relationship: 30, id: 'interaction_41', type: 'CHAPTER_REC', text: '【书盟中文网】作者「同名作者」主动私信你：“兄弟，加个好友，明天互个章推？”', effect: { hype: 8, retention: 0.02, relationshipDelta: 10 } },
  ROAST: { relationship: -35, id: 'interaction_41', type: 'ROAST', text: '【书盟中文网】大神「同名作者」在论坛开帖：“最近冒出不少数据异常的‘新人’，懂的都懂。”', effect: { controversy: 12, relationshipDelta: -15 } },
  PRAISE: { relationship: 5, id: 'interaction_41', type: 'PRAISE', text: '【书盟中文网】作者「同名作者」在评论区公开 praise：“这新人有点东西，老手看了都点头。”', effect: { hype: 4, retention: 0.01, relationshipDelta: 5 } },
}

export const INTERACTION_SELECTION_GOLDEN = {
  selectedNpcId: 'npc_3',
  interactionId: 'interaction_41',
  type: 'PRAISE',
  text: '【书盟中文网】作者「同名作者」在评论区公开 praise：“这章写法很特别，继续保持。”',
  relationshipById: { npc_1: 0, npc_2: 0, npc_3: 5 },
}

export const MEME_SPREAD_GOLDEN = {
  updatedTrends: [
    { memeId: 'meme-baseline', memeName: '基准名场面', originBookTitle: '仅有文本来源的旧作品', heat: 49.9, references: 5, platformId: 'ZHONGDIAN' },
    { memeId: 'trend_project-baseline', memeName: '《稳定玩家作品》式名场面', originBookTitle: '稳定玩家作品', heat: 15, references: 2, platformId: 'ZHONGDIAN' },
  ],
  playerHypeBoost: 1.6,
  logs: [
    '【书盟中文网】NPC 作者「同名作者」在新章里玩了你的梗「基准名场面」，读者纷纷跑来围观你的书。',
    '【书盟中文网】你的书《稳定玩家作品》诞生了新梗「《稳定玩家作品》式名场面」，正在被读者传播。',
  ],
}

export const MARKET_TREND_GOLDEN = {
  ticked: { id: 'market-baseline', name: '基准风向', hotGenres: ['URBAN'], hotTags: ['system'], hotGimmicks: ['identity'], decayDays: 4, saturation: { system: 3, daily: 1, identity: 1 } },
  match: 77.32666666666667,
}

/** C1/C2：五平台×四榜单的全部条目，元组依次是类型、ID、排名、分数、标题、作者。 */
export const ALL_LEADERBOARD_TUPLES: Array<{
  platformId: string
  boardType: string
  updatedDay: number
  entries: LeaderboardEntryTuple[]
}> = [
  { platformId: 'ZHONGDIAN', boardType: 'NEW_BOOK', updatedDay: 2, entries: [["player","project-baseline",1,77.19166666666666,"稳定玩家作品","你"],["npc","npc_2",2,30.62048465359257,"开局惊艳然后消失","南窗鸽子"],["npc","npc_3",3,28.035491315592076,"开局签到十万个金手指","反套路先锋"],["npc","npc_4",4,25.778583813210716,"开局惊艳然后消失","龙空战神"],["npc","npc_1",5,15.905801360257898,"旧日支配者的退休生活","一夜封神"]] },
  { platformId: 'ZHONGDIAN', boardType: 'MONTHLY_TICKET', updatedDay: 2, entries: [["player","project-baseline",1,98,"稳定玩家作品","你"],["npc","npc_1",2,58.31819370868615,"旧日支配者的退休生活","一夜封神"],["npc","npc_2",3,53.66998367165215,"开局惊艳然后消失","南窗鸽子"],["npc","npc_4",4,53.15301563197281,"开局惊艳然后消失","龙空战神"],["npc","npc_3",5,49.32752521699294,"开局签到十万个金手指","反套路先锋"]] },
  { platformId: 'ZHONGDIAN', boardType: 'RECOMMEND', updatedDay: 2, entries: [["player","project-baseline",1,102,"稳定玩家作品","你"],["npc","npc_2",2,63.34767198865301,"开局惊艳然后消失","南窗鸽子"],["npc","npc_1",3,62.15189025807194,"旧日支配者的退休生活","一夜封神"],["npc","npc_4",4,62.14035650237929,"开局惊艳然后消失","龙空战神"],["npc","npc_3",5,60.10740679362788,"开局签到十万个金手指","反套路先锋"]] },
  { platformId: 'ZHONGDIAN', boardType: 'READING', updatedDay: 2, entries: [["player","project-baseline",1,76.4,"稳定玩家作品","你"],["npc","npc_1",2,50.762877867526335,"旧日支配者的退休生活","一夜封神"],["npc","npc_2",3,49.35811940615869,"开局惊艳然后消失","南窗鸽子"],["npc","npc_4",4,45.84171318685945,"开局惊艳然后消失","龙空战神"],["npc","npc_3",5,45.691918859320126,"开局签到十万个金手指","反套路先锋"]] },
  { platformId: 'KUAIYUE', boardType: 'NEW_BOOK', updatedDay: 2, entries: [["npc","npc_6",1,53.767373447953716,"重生后我把房贷还清了","江晚灯"],["npc","npc_8",2,49.7935969770463,"我在城中村开便利店","江晚灯"],["npc","npc_7",3,22.02770549445723,"长安十二时","沈砚青"],["npc","npc_5",4,21.542836623459586,"我的邻居是只猫","何遇"]] },
  { platformId: 'KUAIYUE', boardType: 'MONTHLY_TICKET', updatedDay: 2, entries: [["npc","npc_5",1,68.48403682375792,"我的邻居是只猫","何遇"],["npc","npc_8",2,64.73587053387891,"我在城中村开便利店","江晚灯"],["npc","npc_6",3,62.50404770942404,"重生后我把房贷还清了","江晚灯"],["npc","npc_7",4,58.40224529933184,"长安十二时","沈砚青"]] },
  { platformId: 'KUAIYUE', boardType: 'RECOMMEND', updatedDay: 2, entries: [["npc","npc_8",1,87.64223616772796,"我在城中村开便利店","江晚灯"],["npc","npc_5",2,87.38441328790503,"我的邻居是只猫","何遇"],["npc","npc_6",3,67.70239971140398,"重生后我把房贷还清了","江晚灯"],["npc","npc_7",4,66.5512911852449,"长安十二时","沈砚青"]] },
  { platformId: 'KUAIYUE', boardType: 'READING', updatedDay: 2, entries: [["npc","npc_5",1,64.44691541153196,"我的邻居是只猫","何遇"],["npc","npc_8",2,63.61137850299458,"我在城中村开便利店","江晚灯"],["npc","npc_6",3,52.597484658060814,"重生后我把房贷还清了","江晚灯"],["npc","npc_7",4,49.398699550757996,"长安十二时","沈砚青"]] },
  { platformId: 'SUCHUAN', boardType: 'NEW_BOOK', updatedDay: 2, entries: [["npc","npc_12",1,41.78593424299267,"重生之我在末日囤物资","伏笔之神"],["npc","npc_11",2,34.58202857319653,"对线三界：作者不服来战","水文宗师"],["npc","npc_10",3,33.29493669468909,"全民转职：我召唤师无敌","一夜封神"],["npc","npc_9",4,20.656780243045652,"赛博朋克育儿经","一夜封神"]] },
  { platformId: 'SUCHUAN', boardType: 'MONTHLY_TICKET', updatedDay: 2, entries: [["npc","npc_9",1,69.7445091469679,"赛博朋克育儿经","一夜封神"],["npc","npc_12",2,59.566705880174425,"重生之我在末日囤物资","伏笔之神"],["npc","npc_11",3,54.13350767451338,"对线三界：作者不服来战","水文宗师"],["npc","npc_10",4,52.70445802733302,"全民转职：我召唤师无敌","一夜封神"]] },
  { platformId: 'SUCHUAN', boardType: 'RECOMMEND', updatedDay: 2, entries: [["npc","npc_9",1,88.77959871967323,"赛博朋克育儿经","一夜封神"],["npc","npc_11",2,75.14353774231859,"对线三界：作者不服来战","水文宗师"],["npc","npc_12",3,73.39996496890673,"重生之我在末日囤物资","伏笔之神"],["npc","npc_10",4,65.85035628359765,"全民转职：我召唤师无敌","一夜封神"]] },
  { platformId: 'SUCHUAN', boardType: 'READING', updatedDay: 2, entries: [["npc","npc_9",1,62.810594143485496,"赛博朋克育儿经","一夜封神"],["npc","npc_12",2,54.48869177570381,"重生之我在末日囤物资","伏笔之神"],["npc","npc_11",3,52.362077554051204,"对线三界：作者不服来战","水文宗师"],["npc","npc_10",4,49.36232115781515,"全民转职：我召唤师无敌","一夜封神"]] },
  { platformId: 'LVJIANG', boardType: 'NEW_BOOK', updatedDay: 2, entries: [["npc","npc_13",1,52.54440969312253,"第七个目击者","周与行"],["npc","npc_15",2,21.38976642722264,"江南旧宅","半山栖"],["npc","npc_16",3,18.698508789944462,"汴京女掌柜","段小满"],["npc","npc_14",4,16.22903972998727,"我们毕业后的七年","温言"]] },
  { platformId: 'LVJIANG', boardType: 'MONTHLY_TICKET', updatedDay: 2, entries: [["npc","npc_13",1,65.799879395077,"第七个目击者","周与行"],["npc","npc_16",2,64.61595873967744,"汴京女掌柜","段小满"],["npc","npc_15",3,53.65453831702471,"江南旧宅","半山栖"],["npc","npc_14",4,52.138841204484926,"我们毕业后的七年","温言"]] },
  { platformId: 'LVJIANG', boardType: 'RECOMMEND', updatedDay: 2, entries: [["npc","npc_13",1,78.13602265608498,"第七个目击者","周与行"],["npc","npc_16",2,76.42842265483924,"汴京女掌柜","段小满"],["npc","npc_14",3,60.22286244840362,"我们毕业后的七年","温言"],["npc","npc_15",4,59.09974081963301,"江南旧宅","半山栖"]] },
  { platformId: 'LVJIANG', boardType: 'READING', updatedDay: 2, entries: [["npc","npc_16",1,59.58676263314821,"汴京女掌柜","段小满"],["npc","npc_13",2,55.634225030526,"第七个目击者","周与行"],["npc","npc_14",3,50.71563909995757,"我们毕业后的七年","温言"],["npc","npc_15",4,46.86423942533433,"江南旧宅","半山栖"]] },
  { platformId: 'HEIMAO', boardType: 'NEW_BOOK', updatedDay: 2, entries: [["npc","npc_17",1,54.61052174643614,"黑塔下的雇佣兵","炉边讲故事"],["npc","npc_19",2,24.852923074061984,"楼道里的第四条脚步声","五更天"],["npc","npc_20",3,18.590960778985174,"夏天结束前写完的信","灯下抄书"],["npc","npc_18",4,13.759870179500432,"北境守城第九日","灰雾旅人"]] },
  { platformId: 'HEIMAO', boardType: 'MONTHLY_TICKET', updatedDay: 2, entries: [["npc","npc_17",1,68.52819298948162,"黑塔下的雇佣兵","炉边讲故事"],["npc","npc_20",2,58.579316788539295,"夏天结束前写完的信","灯下抄书"],["npc","npc_18",3,52.808780319243674,"北境守城第九日","灰雾旅人"],["npc","npc_19",4,49.023883186234166,"楼道里的第四条脚步声","五更天"]] },
  { platformId: 'HEIMAO', boardType: 'RECOMMEND', updatedDay: 2, entries: [["npc","npc_20",1,75.48249443890528,"夏天结束前写完的信","灯下抄书"],["npc","npc_17",2,70.49019338809886,"黑塔下的雇佣兵","炉边讲故事"],["npc","npc_19",3,63.72460580863991,"楼道里的第四条脚步声","五更天"],["npc","npc_18",4,55.21205196613447,"北境守城第九日","灰雾旅人"]] },
  { platformId: 'HEIMAO', boardType: 'READING', updatedDay: 2, entries: [["npc","npc_17",1,59.40418047665708,"黑塔下的雇佣兵","炉边讲故事"],["npc","npc_20",2,57.39456926328391,"夏天结束前写完的信","灯下抄书"],["npc","npc_19",3,45.29494614812397,"楼道里的第四条脚步声","五更天"],["npc","npc_18",4,41.4830339316681,"北境守城第九日","灰雾旅人"]] },
]
