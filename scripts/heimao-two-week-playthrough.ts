/**
 * S5-B 黑猫文库两周试玩记录脚本（可复现）
 *
 * 运行：
 *   npx tsx scripts/heimao-two-week-playthrough.ts
 *
 * 说明：
 * - 使用固定种子，并通过 `withSeededRandom` 同时控制显式 rng 与引擎内部
 *   直接读取的 `Math.random`（首章发布后的签约判定走后者），重复运行输出一致；
 * - 全部数值来自正式引擎（立项、草稿写作、首章审核、公开发布、签约判定、
 *   日结收益、平台生态日结），不是手写剧本；
 * - 玩家行为固定为「每天两次照常写」，首章按黑猫的草稿发表流程提交审核，
 *   审核通过后自动公开连载；是否签约、是否上架、是否产生收益全部由引擎决定，
 *   两周内没有发生的事件如实记录；
 * - 榜单与书库按网站的取数口径读取（公开目录含未签约连载，榜单候选只含
 *   取得商业分发的作品），因此记录的就是玩家在黑猫首页真正能看到的内容；
 * - 脚本不模拟精力 / 压力上限，也不消耗游戏行动点，只固定每天两次写作动作。
 */

import { PLATFORMS } from '../src/data/platforms'
import { WRITER_ACTION_BY_ID } from '../src/data/writer'
import { getSiteCategoryName } from '../src/data/siteCategories'
import { groupSiteCategories } from '../src/components/site/siteCategoryView'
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
  getShowcaseBoards,
  getShowcaseShelfBooks,
} from '../src/components/showcase/platformShowcase'
import { getSiteConfig } from '../src/components/site/siteRegistry'
import type { CareerProject, WriterProject } from '../src/types/career'
import type { NPCCreator, PlatformDailyResult } from '../src/types/platform'

const SEED = 20261215
const PLAY_DAYS = 14
const PLATFORM_ID = 'HEIMAO' as const
const PLATFORM = PLATFORMS[PLATFORM_ID]
const SITE_BOARD_ORDER = getSiteConfig(PLATFORM_ID)?.boardOrder ?? []

/** 玩家每天两次写作：两次「照常写」（各 2,500 字），写完按黑猫流程提交 / 公开 */
const DAILY_ACTIONS = ['writer_steady', 'writer_steady'] as const

const money = (value: number) => Math.round(value).toLocaleString('zh-CN')

/** 收益保留分位：不足 1 元时不做四舍五入，避免把真实存在的小额收益显示成 0 */
const yuan = (value: number) => (Math.abs(value) >= 1 ? money(value) : value.toFixed(2))

const categorySummary = (
  books: ReturnType<typeof getShowcaseShelfBooks>,
  projects: readonly CareerProject[],
) =>
  groupSiteCategories(books, projects, PLATFORM_ID)
    .filter((shelf) => shelf.books.length > 0)
    .map((shelf) => `${shelf.name}${shelf.books.length}`)
    .join(' ')

withSeededRandom(SEED, (random) => {
  const rng = random.rng

  let project: WriterProject = createWriterProject({
    day: 1,
    platformId: PLATFORM_ID,
    draft: {
      penName: '黑猫旧客',
      title: '旧报馆的最后一版',
      genre: 'SUSPENSE',
      tags: [],
      gimmick: '停刊前夜，排字房多出一份未署名的头版',
      isBlackHorseTarget: false,
      synopsis: '报馆停刊前夜，排字房多出一份没有署名的头版，写的是明天的事。',
    },
    rng,
  })
  project = {
    ...project,
    id: 'project-heimao-trial',
    publication: {
      synopsis: '报馆停刊前夜，排字房多出一份没有署名的头版，写的是明天的事。',
      draftWords: 0,
      draftQuality: 0,
    },
  }

  let npcs: NPCCreator[] = generateInitialNpcs(4, rng)
  let interactions: PlatformDailyResult['interactions'] = []
  let rumors: PlatformDailyResult['rumors'] = []
  let boards: PlatformDailyResult['updatedLeaderboards'] = []

  const rows: string[] = []
  const events: string[] = []
  let lastTitles: string[] = []
  let revenueSoFar = 0
  let signedYesterday = false

  for (let day = 2; day <= PLAY_DAYS + 1; day++) {
    for (const actionId of DAILY_ACTIONS) {
      const action = WRITER_ACTION_BY_ID[actionId]
      const applied = applyWriterAction(project, action, day, PLATFORM, rng)
      project = applied.project as WriterProject
      project = submitOrPublishWriterDraft(project, day)
    }

    const revenueBefore = project.stats.totalRevenue
    const readersBefore = project.metrics.viewsOrReaders
    const tick = dailyTickWriter(project, day, PLATFORM, undefined, rng)
    project = tick.project as WriterProject
    const dailyRevenue = project.stats.totalRevenue - revenueBefore
    const dailyExposure = project.metrics.viewsOrReaders - readersBefore

    const daily = simulatePlatformDaily(npcs, project, [], [], day, rng, {
      interactions,
      rumors,
    })
    npcs = daily.updatedNpcs
    boards = daily.updatedLeaderboards
    interactions = [...interactions, ...daily.interactions].slice(-30)
    rumors = [...rumors, ...daily.rumors].slice(-20)

    // 网站取数口径：公开目录含未签约连载，榜单候选只含取得商业分发的作品
    const projects: CareerProject[] = [project]
    const source = createShowcaseSourceV2({ npcs, leaderboards: boards })
    const searchable = getShowcaseShelfBooks(source, PLATFORM_ID, projects, true)
    const candidates = getShowcaseShelfBooks(source, PLATFORM_ID, projects)
    const siteBoards = getShowcaseBoards(source, PLATFORM_ID, {
      publicBooks: candidates,
      order: SITE_BOARD_ORDER,
      projects,
    })
    const boardOf = (type: 'NEW_BOOK' | 'READING') =>
      siteBoards.find((board) => board.boardType === type)
    const topOf = (type: 'NEW_BOOK' | 'READING') =>
      (boardOf(type)?.entries ?? [])
        .slice(0, 3)
        .map((entry) => `${entry.rank}.${entry.title}`)
        .join(' / ') || '空'

    const commercial = evaluateCommercialDistribution(project)
    const mine = searchable.filter((book) => book.isMine).length
    const others = searchable.filter((book) => !book.isMine).map((book) => book.title)
    const added = others.filter((title) => !lastTitles.includes(title))
    const removed = lastTitles.filter((title) => !others.includes(title))
    if (added.length > 0 && lastTitles.length > 0) {
      events.push(`D${day} 同行新书出现：${added.join('、')}`)
    }
    if (removed.length > 0) events.push(`D${day} 同行作品离开公开目录：${removed.join('、')}`)
    lastTitles = others

    if (project.publication?.review) {
      events.push(`D${day} 首章已提交审核，预计第 ${project.publication.review.dueDay} 天出结果`)
    }
    if (project.publication?.firstPublishedDay === day) {
      events.push(`D${day} 首章审核通过，《${project.title}》在黑猫文库公开连载`)
    }
    if (project.signed && !signedYesterday) {
      events.push(`D${day} 签约成功：${project.stage}`)
    }
    signedYesterday = project.signed
    if (project.dayLaunched === day) {
      events.push(`D${day} 达到平台上架里程碑：${project.stage}`)
    }
    if (dailyRevenue > 0 && revenueSoFar === 0) {
      events.push(`D${day} 首次产生站内收益 ¥${yuan(dailyRevenue)}`)
    }
    revenueSoFar += dailyRevenue

    rows.push(
      [
        `D${day}`,
        `${project.stage}/${project.signed ? '已签约' : '未签约'}`,
        `公开 ${money(project.wordCount)} 字 / ${project.totalChapters} 章`,
        `草稿 ${money(project.publication?.draftWords ?? 0)} 字`,
        `曝光 ${Math.round(dailyExposure).toLocaleString('zh-CN')}`,
        `累计读者 ${Math.round(project.metrics.viewsOrReaders).toLocaleString('zh-CN')}`,
        `当日 ¥${yuan(Math.max(0, dailyRevenue))}`,
        `累计 ¥${yuan(project.stats.totalRevenue)}`,
        `${commercialDistributionTerm(PLATFORM_ID)} ${commercial.label}`,
        `候选中 ${candidates.filter((book) => book.isMine).length} 本`,
        `公开作品 ${searchable.length} 本（我在更 ${mine} 本）`,
        `分类 ${categorySummary(searchable, projects) || '无'}`,
        `新书 ${topOf('NEW_BOOK')}`,
        `热度 ${topOf('READING')}`,
      ].join(' | '),
    )
  }

  console.log(`黑猫文库新世界两周试玩记录（种子 ${SEED}）`)
  console.log(
    `平台：${PLATFORM.name}（${PLATFORM.businessModel}）｜每日动作：${DAILY_ACTIONS.length} 次照常写`,
  )
  console.log(`玩家作品：《${project.title}》｜笔名 ${project.penName}｜题材 ${project.genre}`)
  console.log(
    `初始三围：质量 ${project.quality.toFixed(1)} / 商业 ${project.commerciality.toFixed(1)} / 爆点 ${project.memeValue.toFixed(1)}`,
  )
  console.log('')
  for (const row of rows) console.log(row)
  console.log('')
  console.log('关键节点：')
  for (const event of events) console.log(`  ${event}`)
  console.log('')
  console.log('最终状态：')
  console.log(
    `  阶段 ${project.stage}｜签约 ${project.signed ? '是' : '否'}｜上架 ${project.dayLaunched === undefined ? '未上架' : `第 ${project.dayLaunched} 天`}｜公开 ${project.wordCount.toLocaleString('zh-CN')} 字 / ${project.totalChapters} 章｜草稿 ${project.publication?.draftWords ?? 0} 字`,
  )
  console.log(
    `  累计收益 ¥${yuan(project.stats.totalRevenue)}｜读者 ${Math.round(project.metrics.viewsOrReaders).toLocaleString('zh-CN')}｜追读率 ${(project.readerRetention * 100).toFixed(1)}%｜当前热度 ${project.metrics.currentHype.toFixed(1)}`,
  )
  const status = evaluateCommercialDistribution(project)
  console.log(`  ${commercialDistributionTerm(PLATFORM_ID)}：${status.label}｜${status.detail}`)

  const source = createShowcaseSourceV2({ npcs, leaderboards: boards })
  const projects: CareerProject[] = [project]
  const searchable = getShowcaseShelfBooks(source, PLATFORM_ID, projects, true)
  const candidates = getShowcaseShelfBooks(source, PLATFORM_ID, projects)
  console.log(`  公开书库 ${searchable.length} 本｜商业分发候选 ${candidates.length} 本`)
  const mineBook = searchable.find((book) => book.isMine)
  console.log(
    `  玩家作品在书库的分类：${mineBook?.categoryId ? getSiteCategoryName(PLATFORM_ID, mineBook.categoryId) : '未分类（SUSPENSE 在侦探推理与恐怖惊悚之间存在歧义，按规则不猜）'}`,
  )
  for (const shelf of groupSiteCategories(searchable, projects, PLATFORM_ID)) {
    const mineInShelf = shelf.books.filter((book) => book.isMine).length
    if (shelf.books.length > 0) {
      console.log(`    ${shelf.name}：${shelf.books.length} 本${mineInShelf > 0 ? '（含玩家作品）' : ''}`)
    }
  }
  console.log('  同行在更作品：')
  for (const book of searchable.filter((entry) => !entry.isMine)) {
    const npc = npcs.find(
      (entry) => entry.platformId === PLATFORM_ID && entry.currentBookTitle === book.title,
    )
    console.log(
      `    ${book.author}《${book.title}》${book.categoryId ? getSiteCategoryName(PLATFORM_ID, book.categoryId) : '未分类'}｜${book.statusLabel}｜${money(book.wordCount)} 字｜热度 ${npc ? Math.round(npc.hype) : '-'}`,
    )
  }
  console.log('  最终榜单：')
  const finalBoards = getShowcaseBoards(source, PLATFORM_ID, {
    publicBooks: candidates,
    order: SITE_BOARD_ORDER,
    projects,
  })
  for (const type of SITE_BOARD_ORDER) {
    const board = finalBoards.find((entry) => entry.boardType === type)
    console.log(
      `    ${type}：${(board?.entries ?? []).map((entry) => `${entry.rank}.${entry.title}（${entry.author}）`).join(' / ') || '空'}`,
    )
  }
  console.log(`  随机调用次数：${random.calls}｜随机状态：${random.state}`)
})