/**
 * S6-B 四站同一时间轴 14 日生态记录脚本（可复现）
 *
 * 运行：npx tsx scripts/four-site-fourteen-day.ts
 *
 * 口径：
 * - 固定种子 20261215，`withSeededRandom` 同时接管显式 rng 与引擎内部 Math.random；
 * - 玩家只在松果开一本（不违反同时连载限制），每天两次照常写、写完按发表流程公开；
 * - 四个已开放网站共用同一次 `simulatePlatformDaily`，因此是同一时间轴；
 * - 每站逐日记录：公开作品数、新书出现、离开公开目录、停更 / 弃更、补位、
 *   阅读热度榜第一名、玩家作品状态与真实收益；
 * - 风行作为背景平台只记录数量，不建站、不产生玩家作品。
 */

import { PLATFORMS } from '../src/data/platforms'
import { WRITER_ACTION_BY_ID } from '../src/data/writer'
import {
  applyWriterAction,
  createWriterProject,
  dailyTickWriter,
  submitOrPublishWriterDraft,
} from '../src/engine/careerEngine'
import {
  commercialDistributionTerm,
  evaluateCommercialDistribution,
} from '../src/engine/commercialEligibility'
import { generateInitialNpcs, simulatePlatformDaily } from '../src/engine/platformEngine'
import { withSeededRandom } from '../src/engine/platformBehaviorTestKit'
import {
  createShowcaseSourceV2,
  getShowcaseShelfBooks,
  getShowcaseBoards,
} from '../src/components/showcase/platformShowcase'
import { getSiteConfig } from '../src/components/site/siteRegistry'
import type { CareerProject, WriterProject } from '../src/types/career'
import type { NPCCreator, PlatformDailyResult, PlatformId } from '../src/types/platform'

const SEED = 20261215
const DAYS = 14
const SITES: PlatformId[] = ['ZHONGDIAN', 'KUAIYUE', 'LVJIANG', 'HEIMAO']

const yuan = (value: number) =>
  Math.abs(value) >= 1 ? Math.round(value).toLocaleString('zh-CN') : value.toFixed(2)

withSeededRandom(SEED, (random) => {
  const rng = random.rng

  let project: WriterProject = createWriterProject({
    day: 1,
    platformId: 'KUAIYUE',
    draft: {
      penName: '四站观察员',
      title: '果壳里的四座城',
      genre: 'URBAN',
      tags: [],
      gimmick: '一个人写小说，顺手记录四家网站的生与死',
      isBlackHorseTarget: false,
      synopsis: '他一边写书，一边把四家网站的起落记在本子上。',
    },
    rng,
  })
  project = {
    ...project,
    id: 'project-four-site-trial',
    publication: {
      synopsis: '他一边写书，一边把四家网站的起落记在本子上。',
      draftWords: 0,
      draftQuality: 0,
    },
  }

  let npcs: NPCCreator[] = generateInitialNpcs(4, rng)
  let interactions: PlatformDailyResult['interactions'] = []
  let rumors: PlatformDailyResult['rumors'] = []
  let boards: PlatformDailyResult['updatedLeaderboards'] = []

  const previous = new Map<PlatformId, { titles: string[]; statuses: Map<string, string>; ids: string[] }>()
  for (const platformId of SITES) {
    const rows = npcs.filter((npc) => npc.platformId === platformId)
    previous.set(platformId, {
      titles: rows.map((npc) => npc.currentBookTitle),
      statuses: new Map(rows.map((npc) => [npc.id, npc.status])),
      ids: rows.map((npc) => npc.id),
    })
  }

  const startRows = SITES.map((platformId) => {
    const rows = npcs.filter((npc) => npc.platformId === platformId)
    const publicCount = rows.filter((npc) => npc.status === 'ACTIVE' || npc.status === 'HIATUS').length
    return `${PLATFORMS[platformId].name} 初始 ${rows.length} 人 / 公开 ${publicCount} 本`
  })

  console.log(`四站同一时间轴 ${DAYS} 日生态记录（种子 ${SEED}）`)
  console.log(startRows.join(' ｜ '))
  console.log(`玩家作品：《${project.title}》· ${PLATFORMS.KUAIYUE.name} · 题材 ${project.genre}`)
  console.log('')

  const timeline: string[] = []

  for (let day = 2; day <= DAYS + 1; day++) {
    for (const actionId of ['writer_steady', 'writer_steady'] as const) {
      const action = WRITER_ACTION_BY_ID[actionId]
      const applied = applyWriterAction(project, action, day, PLATFORMS.KUAIYUE, rng)
      project = applied.project as WriterProject
      project = submitOrPublishWriterDraft(project, day)
    }

    const revenueBefore = project.stats.totalRevenue
    const tick = dailyTickWriter(project, day, PLATFORMS.KUAIYUE, undefined, rng)
    project = tick.project as WriterProject
    const dailyRevenue = project.stats.totalRevenue - revenueBefore

    const daily = simulatePlatformDaily(npcs, project, [], [], day, rng, { interactions, rumors })
    npcs = daily.updatedNpcs
    boards = daily.updatedLeaderboards
    interactions = [...interactions, ...daily.interactions].slice(-30)
    rumors = [...rumors, ...daily.rumors].slice(-20)

    const projects: CareerProject[] = [project]
    const source = createShowcaseSourceV2({ npcs, leaderboards: boards })

    const parts: string[] = []
    for (const platformId of SITES) {
      const rows = npcs.filter((npc) => npc.platformId === platformId)
      const publicRows = rows.filter((npc) => npc.status === 'ACTIVE' || npc.status === 'HIATUS')
      const prior = previous.get(platformId)!
      const titles = publicRows.map((npc) => npc.currentBookTitle)
      const added = titles.filter((title) => !prior.titles.includes(title))
      const removed = prior.titles.filter((title) => !titles.includes(title))
      const statusChanges = rows
        .filter((npc) => prior.statuses.has(npc.id) && prior.statuses.get(npc.id) !== npc.status)
        .map((npc) => `${npc.name}→${npc.status}`)
      const refilled = rows.filter((npc) => !prior.ids.includes(npc.id)).length
      const reading = boards.find(
        (board) => board.platformId === platformId && board.boardType === 'READING',
      )
      const top = reading?.entries.slice().sort((a, b) => a.rank - b.rank)[0]
      const shelf = getShowcaseShelfBooks(source, platformId, platformId === 'KUAIYUE' ? projects : [], true)
      const candidates = getShowcaseShelfBooks(
        source,
        platformId,
        platformId === 'KUAIYUE' ? projects : [],
      )
      previous.set(platformId, {
        titles,
        statuses: new Map(rows.map((npc) => [npc.id, npc.status])),
        ids: rows.map((npc) => npc.id),
      })
      parts.push(
        [
          `${PLATFORMS[platformId].name}: 公开${shelf.length}/候选${candidates.length}`,
          added.length > 0 ? `新书+${added.length}` : '',
          removed.length > 0 ? `离开${removed.length}` : '',
          statusChanges.length > 0 ? `状态 ${statusChanges.join(' ')}` : '',
          refilled > 0 ? `补位+${refilled}` : '',
          `热度榜首 ${top ? `${top.rank}.${top.title}` : '空'}`,
        ]
          .filter(Boolean)
          .join('；'),
      )
    }

    const status = evaluateCommercialDistribution(project)
    timeline.push(
      `D${day}｜${parts.join(' ｜ ')}｜玩家：${project.stage}${project.signed ? '/已签约' : '/未签约'}｜公开 ${project.wordCount.toLocaleString('zh-CN')} 字/${project.totalChapters} 章｜当日 ¥${yuan(Math.max(0, dailyRevenue))}｜累计 ¥${yuan(project.stats.totalRevenue)}｜${commercialDistributionTerm('KUAIYUE')} ${status.label}`,
    )
  }

  for (const line of timeline) console.log(line)
  console.log('')

  const projects: CareerProject[] = [project]
  const source = createShowcaseSourceV2({ npcs, leaderboards: boards })
  console.log('末态（第 15 天）：')
  for (const platformId of SITES) {
    const rows = npcs.filter((npc) => npc.platformId === platformId)
    const shelf = getShowcaseShelfBooks(source, platformId, platformId === 'KUAIYUE' ? projects : [], true)
    const candidates = getShowcaseShelfBooks(source, platformId, platformId === 'KUAIYUE' ? projects : [])
    const siteBoards = getShowcaseBoards(source, platformId, {
      publicBooks: candidates,
      order: getSiteConfig(platformId)?.boardOrder ?? [],
      projects: platformId === 'KUAIYUE' ? projects : [],
    })
    console.log(
      `  ${PLATFORMS[platformId].name}（${PLATFORMS[platformId].businessModel}）：公开 ${shelf.length} / 候选 ${candidates.length} / 榜单 ${siteBoards.map((board) => `${board.boardType}${board.entries.length}`).join(' ')}`,
    )
    for (const npc of rows) {
      console.log(
        `    ${npc.name}《${npc.currentBookTitle}》${npc.status}｜${npc.wordCount.toLocaleString('zh-CN')} 字｜热度 ${Math.round(npc.hype)}`,
      )
    }
  }
  console.log(
    `  玩家：《${project.title}》${project.stage}｜签约 ${project.signed ? '是' : '否'}｜上架 ${project.dayLaunched === undefined ? '未上架' : `第 ${project.dayLaunched} 天`}｜累计收益 ¥${yuan(project.stats.totalRevenue)}`,
  )
  console.log(`  风行（背景平台）：NPC ${npcs.filter((npc) => npc.platformId === 'SUCHUAN').length} 人，无站点`)
  console.log(`  随机调用 ${random.calls} 次｜末态随机状态 ${random.state}`)
})