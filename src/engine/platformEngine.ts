// 网文江湖：平台生态、NPC 同行与排行榜模拟引擎

import { getTrendMatches } from '../data/marketTrends'
import { PLATFORMS } from '../data/platforms'
import { createSequentialEntityIdAllocator } from './entityIdAllocator'
import {
  clamp,
  computeBookScore,
  PLATFORM_BOARD_TYPES,
  randomPick,
  rollInteractionPlan,
  rollNpcProfile,
  simulateNpcWorkDay,
} from './platformNpcWork'
import type {
  BoardType,
  Leaderboard,
  LeaderboardEntry,
  NPCCreator,
  NPCDailyResult,
  NPCInteraction,
  NovelPlatform,
  NovelPlatformId,
  PlatformDailyResult,
  PlatformMemeTrend,
  PlatformRumor,
} from '../types/platform'
import type { AuthorMeme, MarketTrend, WriterProject } from '../types/career'

/* ============================================================
 * 实体 ID 分配
 * ============================================================ */

type PlatformEntityIdPrefix = 'npc' | 'rumor' | 'interaction'

/**
 * 根据当前保留的记录建立局部 ID 分配器。
 * 具体规则见 entityIdAllocator：只把规范编号纳入序号计算，BigInt 递增，非标准 ID 仅占位。
 */
export function createPlatformEntityIdAllocator(
  prefix: PlatformEntityIdPrefix,
  existingIds: Iterable<string>,
): () => string {
  return createSequentialEntityIdAllocator(prefix, existingIds)
}

/* ============================================================
 * 工具函数
 * ============================================================ */

// clamp / randomPick 与 NPC 数据池、经营公式统一由 platformNpcWork 提供，
// v3 引擎复用同一套纯计算，避免两套公式漂移。

/* ============================================================
 * NPC 生成
 * ============================================================ */

/** 根据平台风格权重生成一个 NPC 同行；ID 由调用方的局部分配器提供 */
export function generateNPC(
  platformId: NovelPlatformId,
  allocateId: () => string,
  rng: () => number = Math.random,
  /** 本站当前活跃作品标题，用于松果模板池的一次性排重（不额外消耗随机数） */
  activeTitles: readonly string[] = [],
): NPCCreator {
  const roll = rollNpcProfile(platformId, rng, activeTitles)
  return {
    id: allocateId(),
    name: roll.name,
    style: roll.style,
    currentBookTitle: roll.title,
    platformId,
    hype: roll.hype,
    wordCount: roll.wordCount,
    quality: roll.quality,
    commerciality: roll.commerciality,
    memeValue: roll.memeValue,
    readerRetention: roll.readerRetention,
    status: 'ACTIVE',
    consecutiveDailyUpdates: roll.consecutiveDailyUpdates,
    bookAgeDays: roll.bookAgeDays,
    relationship: 0,
    hasMetPlayer: false,
    ...(roll.siteMeta ? { siteMeta: roll.siteMeta } : {}),
  }
}

/** 生成初始 NPC 生态：每个平台若干名活跃作者 */
export function generateInitialNpcs(
  countPerPlatform: number = 4,
  rng: () => number = Math.random,
): NPCCreator[] {
  const npcs: NPCCreator[] = []
  const allocateNpcId = createPlatformEntityIdAllocator('npc', [])
  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    for (let i = 0; i < countPerPlatform; i++) {
      const activeTitles = npcs
        .filter((npc) => npc.platformId === platformId && npc.status === 'ACTIVE')
        .map((npc) => npc.currentBookTitle)
      npcs.push(generateNPC(platformId, allocateNpcId, rng, activeTitles))
    }
  }
  return npcs
}

/* ============================================================
 * NPC 每日模拟
 * ============================================================ */

/** 模拟一个 NPC 的一天，返回更新后的 NPC 和日志 */
export function simulateNPCDaily(
  npc: NPCCreator,
  platform: NovelPlatform,
  rng: () => number = Math.random,
): NPCDailyResult {
  const step = simulateNpcWorkDay(
    {
      authorName: npc.name,
      title: npc.currentBookTitle,
      style: npc.style,
      hype: npc.hype,
      wordCount: npc.wordCount,
      quality: npc.quality,
      commerciality: npc.commerciality,
      memeValue: npc.memeValue,
      readerRetention: npc.readerRetention,
      consecutiveDailyUpdates: npc.consecutiveDailyUpdates,
      bookAgeDays: npc.bookAgeDays,
    },
    platform,
    rng,
  )

  return {
    npc: {
      ...npc,
      status: step.outcome === 'UPDATED' ? npc.status : step.outcome,
      hype: step.hype,
      wordCount: step.wordCount,
      quality: step.quality,
      commerciality: step.commerciality,
      memeValue: step.memeValue,
      readerRetention: step.readerRetention,
      consecutiveDailyUpdates: step.consecutiveDailyUpdates,
      bookAgeDays: step.bookAgeDays,
    },
    logs: step.logs,
  }
}

/* ============================================================
 * 排行榜计算
 * ============================================================ */

/** 计算某个平台的某个榜单 */
export function computeLeaderboard(
  platformId: NovelPlatformId,
  boardType: BoardType,
  day: number,
  npcs: NPCCreator[],
  playerProject?: WriterProject,
): Leaderboard {
  const platform = PLATFORMS[platformId]
  const entries: LeaderboardEntry[] = []

  // 加入该平台的 NPC 书籍
  for (const npc of npcs.filter(
    (n) => n.platformId === platformId && n.status === 'ACTIVE',
  )) {
    entries.push({
      type: 'npc',
      id: npc.id,
      rank: 0,
      score: computeBookScore(
        platform,
        boardType,
        npc.quality,
        npc.commerciality,
        npc.memeValue,
        npc.hype,
        npc.readerRetention,
        npc.wordCount,
        npc.bookAgeDays,
      ),
      title: npc.currentBookTitle,
      author: npc.name,
    })
  }

  // 加入玩家书籍（如果存在且在该平台）
  if (
    playerProject &&
    playerProject.platformId === platformId &&
    playerProject.stage !== 'ABANDONED'
  ) {
    entries.push({
      type: 'player',
      id: playerProject.id,
      rank: 0,
      score: computeBookScore(
        platform,
        boardType,
        playerProject.quality,
        playerProject.commerciality,
        playerProject.memeValue,
        playerProject.metrics.currentHype,
        playerProject.readerRetention,
        playerProject.wordCount,
        day - playerProject.dayCreated,
      ),
      title: playerProject.title,
      author: '你',
    })
  }

  // 按分数降序排列并赋值排名
  entries.sort((a, b) => b.score - a.score)
  entries.forEach((entry, index) => {
    entry.rank = index + 1
  })

  return {
    platformId,
    boardType,
    entries,
    updatedDay: day,
  }
}

/** 计算某个平台的所有榜单 */
export function computePlatformLeaderboards(
  platformId: NovelPlatformId,
  day: number,
  npcs: NPCCreator[],
  playerProject?: WriterProject,
): Leaderboard[] {
  return PLATFORM_BOARD_TYPES.map((boardType) =>
    computeLeaderboard(platformId, boardType, day, npcs, playerProject),
  )
}

/* ============================================================
 * 平台每日结算
 * ============================================================ */

/** 补充因太监/完结而空出的生态位（随机生成新 NPC） */
function respawnNPCs(
  npcs: NPCCreator[],
  platformId: NovelPlatformId,
  targetCount: number,
  allocateNpcId: () => string,
  rng: () => number = Math.random,
): NPCCreator[] {
  const activeCount = npcs.filter(
    (n) => n.platformId === platformId && n.status === 'ACTIVE',
  ).length
  const activeTitles = npcs
    .filter((n) => n.platformId === platformId && n.status === 'ACTIVE')
    .map((n) => n.currentBookTitle)
  const newNpcs: NPCCreator[] = []
  for (let i = activeCount; i < targetCount; i++) {
    const npc = generateNPC(platformId, allocateNpcId, rng, activeTitles)
    activeTitles.push(npc.currentBookTitle)
    newNpcs.push(npc)
  }
  return [...npcs, ...newNpcs]
}

/* ============================================================
 * NPC 主动互动系统（章推 / 挂炉 / 赞美）
 * ============================================================ */

// 互动文本与效果由 platformNpcWork.rollInteractionPlan 统一提供（v3 引擎共用）。

/** 处理 NPC 对玩家的主动互动 */
export function processNPCInteractions(
  playerProject: WriterProject,
  npcs: NPCCreator[],
  leaderboards: Leaderboard[],
  day: number,
  allocateInteractionId: () => string,
  rng: () => number = Math.random,
): { updatedNpcs: NPCCreator[]; interactions: NPCInteraction[]; logs: string[] } {
  const interactions: NPCInteraction[] = []
  const logs: string[] = []
  let updatedNpcs = npcs
  const npcIdCounts = new Map<string, number>()
  for (const npc of npcs) {
    npcIdCounts.set(npc.id, (npcIdCounts.get(npc.id) ?? 0) + 1)
  }

  // 只看玩家所在平台的榜单
  const playerRankings = leaderboards
    .filter(
      (lb) =>
        lb.platformId === playerProject.platformId &&
        lb.entries.some((e) => e.type === 'player'),
    )
    .map((lb) => ({
      boardType: lb.boardType,
      rank: lb.entries.find((e) => e.type === 'player')!.rank,
    }))

  if (playerRankings.length === 0) return { updatedNpcs, interactions, logs }

  const bestRank = Math.min(...playerRankings.map((r) => r.rank))

  // 只有冲进前 15 名才会触发互动
  if (bestRank > 15) return { updatedNpcs, interactions, logs }

  // 重复 ID 的旧档保留原始记录，但不为归属不明的 NPC 生成新互动。
  const candidates = npcs.filter(
    (n) =>
      n.platformId === playerProject.platformId &&
      n.status === 'ACTIVE' &&
      npcIdCounts.get(n.id) === 1 &&
      (!n.hasMetPlayer || Math.abs(n.relationship) < 20),
  )
  if (candidates.length === 0) return { updatedNpcs, interactions, logs }

  // 最多触发 1-2 个互动
  const interactionCount = rng() < 0.7 ? 1 : 2
  const shuffled = [...candidates].sort(() => rng() - 0.5)

  for (let i = 0; i < Math.min(interactionCount, shuffled.length); i++) {
    const npc = shuffled[i]
    const platform = PLATFORMS[playerProject.platformId]

    // 关系/排名决定互动类型
    const plan = rollInteractionPlan(
      npc.name,
      platform.name,
      npc.relationship,
      bestRank,
      rng,
    )
    const type = plan.type
    const text = plan.text
    const effect: NPCInteraction['effect'] = plan.effect

    interactions.push({
      id: allocateInteractionId(),
      day,
      platformId: playerProject.platformId,
      npcId: npc.id,
      npcName: npc.name,
      type,
      text,
      effect,
    })
    logs.push(text)

    // 更新 NPC 关系与见面标记
    updatedNpcs = updatedNpcs.map((n) =>
      n.id === npc.id
        ? {
            ...n,
            hasMetPlayer: true,
            relationship: clamp(
              n.relationship + (effect.relationshipDelta ?? 0),
              -100,
              100,
            ),
          }
        : n,
    )
  }

  return { updatedNpcs, interactions, logs }
}

/* ============================================================
 * 跨作品梗传播机制
 * ============================================================ */

/** 计算作品与平台算法的匹配度（0-100）
 *  流体公式：平台偏好 × 三维 + 市场趋势加成 - 趋势饱和度 + 黑马突破
 */
export function computeAlgorithmMatchScore(
  project: WriterProject,
  platform: NovelPlatform,
  trend?: MarketTrend,
): number {
  const af = platform.algorithmFocus
  let score =
    project.quality * af.quality +
    project.commerciality * af.commerciality +
    project.memeValue * af.memeValue

  if (trend) {
    const matches = getTrendMatches(project, trend)
    const matchCount =
      matches.genres.length + matches.tags.length + matches.gimmicks.length
    // 每个匹配提供基础加成，但饱和度会削弱
    const saturation =
      [...matches.genres, ...matches.tags, ...matches.gimmicks].reduce(
        (sum, key) => sum + (trend.saturation[key] ?? 0),
        0,
      ) / Math.max(1, matchCount)
    const trendBonus = Math.min(22, matchCount * 8) * (1 - Math.min(0.7, saturation * 0.08))
    score += trendBonus
  }

  // 黑马突破：高风险脑洞组合 + 质量/爆点过硬 = 额外爆发
  if (
    project.blackHorseTriggered &&
    (project.quality + project.memeValue) / 2 >= 60
  ) {
    score += 12
  }

  return clamp(score, 0, 100)
}

/** 模拟梗在平台生态中的传播 */
export function processMemeSpread(
  playerProject: WriterProject | undefined,
  npcs: NPCCreator[],
  currentTrends: PlatformMemeTrend[],
  unlockedMemes: AuthorMeme[],
  _day: number,
  rng: () => number = Math.random,
): { updatedTrends: PlatformMemeTrend[]; playerHypeBoost: number; logs: string[] } {
  const updatedTrends: PlatformMemeTrend[] = [...currentTrends]
  const logs: string[] = []
  let playerHypeBoost = 0

  // 没有已解锁梗则不传播
  if (unlockedMemes.length === 0) return { updatedTrends, playerHypeBoost, logs }

  // 1. 已存在的梗趋势自然衰减
  for (const trend of updatedTrends) {
    trend.heat = clamp(trend.heat * 0.95, 0, 100)
  }

  // 2. NPC 可能引用玩家已解锁的梗
  for (const meme of unlockedMemes) {
    // 找出适合玩梗的 NPC（键盘侠、触手怪、质量怪都有可能）
    const memeFriendlyNpcs = npcs.filter(
      (n) =>
        n.status === 'ACTIVE' &&
        (n.style === 'DRAMA_QUEEN' || n.style === 'SPEED_RUN' || n.style === 'QUALITY_MONSTER'),
    )
    if (memeFriendlyNpcs.length === 0) continue

    // 每个梗每天有概率被某个 NPC 引用
    const referenceCount = Math.floor(rng() * memeFriendlyNpcs.length * 0.3)
    for (let i = 0; i < referenceCount; i++) {
      const npc = randomPick(memeFriendlyNpcs, rng)
      const platform = PLATFORMS[npc.platformId]

      // 找到或创建该梗在该平台的趋势
      let trend = updatedTrends.find(
        (t) => t.memeId === meme.id && t.platformId === npc.platformId,
      )
      if (!trend) {
        trend = {
          memeId: meme.id,
          memeName: meme.name,
          originBookTitle: meme.originBookTitle,
          heat: 0,
          references: 0,
          platformId: npc.platformId,
        }
        updatedTrends.push(trend)
      }

      trend.references += 1
      trend.heat = clamp(
        trend.heat + 3 * platform.memeSpreadFactor,
        0,
        100,
      )

      // 如果该 NPC 和玩家同平台，给玩家作品带来热度
      if (playerProject && npc.platformId === playerProject.platformId) {
        playerHypeBoost += 2 * platform.memeSpreadFactor
        if (logs.length < 3) {
          logs.push(
            `【${platform.name}】NPC 作者「${npc.name}」在新章里玩了你的梗「${meme.name}」，读者纷纷跑来围观你的书。`,
          )
        }
      }
    }
  }

  // 3. 玩家当前作品的梗值高时，可能诞生新平台热梗
  if (
    playerProject &&
    playerProject.memeValue >= 60 &&
    rng() < 0.05 * (playerProject.metrics.currentHype / 100)
  ) {
    const platform = PLATFORMS[playerProject.platformId]
    const newMemeName = `《${playerProject.title}》式名场面`
    let trend = updatedTrends.find(
      (t) => t.memeId === `trend_${playerProject.id}` && t.platformId === playerProject.platformId,
    )
    if (!trend) {
      trend = {
        memeId: `trend_${playerProject.id}`,
        memeName: newMemeName,
        originBookTitle: playerProject.title,
        heat: 10,
        references: 1,
        platformId: playerProject.platformId,
      }
      updatedTrends.push(trend)
    }
    trend.heat = clamp(trend.heat + 5, 0, 100)
    trend.references += 1
    logs.push(
      `【${platform.name}】你的书《${playerProject.title}》诞生了新梗「${newMemeName}」，正在被读者传播。`,
    )
  }

  // 只保留热度 > 1 的趋势，避免数组无限增长
  const filteredTrends = updatedTrends.filter((t) => t.heat > 1)

  return {
    updatedTrends: filteredTrends,
    playerHypeBoost,
    logs,
  }
}

/* ============================================================
 * 平台每日结算（聚合 NPC、榜单、互动、梗传播）
 * ============================================================ */

/** 模拟整个平台生态的一天 */
export function simulatePlatformDaily(
  currentNpcs: NPCCreator[],
  playerProject: WriterProject | undefined,
  unlockedMemes: AuthorMeme[],
  currentTrends: PlatformMemeTrend[],
  day: number,
  rng: () => number = Math.random,
  retainedRecords: {
    interactions?: readonly NPCInteraction[]
    rumors?: readonly PlatformRumor[]
  } = {},
): PlatformDailyResult {
  const retainedInteractions = retainedRecords.interactions ?? []
  const retainedRumors = retainedRecords.rumors ?? []
  const allocateNpcId = createPlatformEntityIdAllocator('npc', [
    ...currentNpcs.map((npc) => npc.id),
    ...retainedInteractions.map((interaction) => interaction.npcId),
  ])
  const allocateInteractionId = createPlatformEntityIdAllocator(
    'interaction',
    retainedInteractions.map((interaction) => interaction.id),
  )
  const allocateRumorId = createPlatformEntityIdAllocator(
    'rumor',
    retainedRumors.map((rumor) => rumor.id),
  )
  let npcs = currentNpcs

  // 1. 补充各平台生态位
  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    npcs = respawnNPCs(npcs, platformId, 4, allocateNpcId, rng)
  }

  // 2. 模拟每个活跃 NPC
  const logs: string[] = []
  const updatedNpcs = npcs.map((npc) => {
    if (npc.status !== 'ACTIVE') return npc
    const platform = PLATFORMS[npc.platformId]
    const result = simulateNPCDaily(npc, platform, rng)
    logs.push(...result.logs)
    return result.npc
  })

  // 3. 计算所有榜单
  const updatedLeaderboards: Leaderboard[] = []
  for (const platformId of Object.keys(PLATFORMS) as NovelPlatformId[]) {
    const platformNpcs = updatedNpcs.filter((n) => n.platformId === platformId)
    updatedLeaderboards.push(
      ...computePlatformLeaderboards(
        platformId,
        day,
        platformNpcs,
        playerProject,
      ),
    )
  }

  // 4. NPC 主动互动（仅玩家有作品时）
  let interactedNpcs = updatedNpcs
  const interactions: NPCInteraction[] = []
  if (playerProject) {
    const interactionResult = processNPCInteractions(
      playerProject,
      updatedNpcs,
      updatedLeaderboards,
      day,
      allocateInteractionId,
      rng,
    )
    interactedNpcs = interactionResult.updatedNpcs
    interactions.push(...interactionResult.interactions)
    logs.push(...interactionResult.logs)
  }

  // 5. 跨作品梗传播
  const memeResult = processMemeSpread(
    playerProject,
    interactedNpcs,
    currentTrends,
    unlockedMemes,
    day,
    rng,
  )
  logs.push(...memeResult.logs)

  // 6. 生成江湖传闻（从日志里挑最劲爆的 1-3 条）
  const rumors: PlatformRumor[] = logs
    .filter((text) => text.includes('【'))
    .slice(0, 3)
    .map((text) => ({
      id: allocateRumorId(),
      day,
      platformId: (
        Object.keys(PLATFORMS).find((pid) =>
          text.includes(PLATFORMS[pid as NovelPlatformId].name),
        ) ?? 'ZHONGDIAN'
      ) as NovelPlatformId,
      text,
      involvesPlayer:
        playerProject !== undefined &&
        (text.includes('你') ||
          text.includes(playerProject.title) ||
          text.includes('你的')),
    }))

  return {
    updatedNpcs: interactedNpcs,
    updatedLeaderboards,
    logs,
    rumors,
    interactions,
    memeTrends: memeResult.updatedTrends,
  }
}
