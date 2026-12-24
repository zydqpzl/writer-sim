// S3-A：站内作者中心（松果首轮激活，S4-A 起南窗同样启用）
//
// 只管理玩家本人在当前平台的作品，不读取其他平台的私人作品，
// 也不复制一份作品数据：所有字段都来自游戏存档里的真实 WriterProject。
// 打开作者中心、查看作品与打开写作工坊都不消耗游戏行动，
// 实际立项 / 写作 / 发布仍走原有成本与保存规则。
//
// 文案口径：商业状态用词按平台区分——免费广告平台显示「广告分发」，
// 订阅分成与 IP 向平台显示「商业分发」，不把广告模式套到其他平台头上。

import { PLATFORMS } from '../../data/platforms'
import { GENRE_BY_ID } from '../../data/genres'
// S3-B2：商业分发状态与收益门槛共用同一份公共判定
import {
  commercialDistributionTerm,
  evaluateCommercialDistribution,
} from '../../engine/commercialEligibility'
import type { CareerProject, WriterProject } from '../../types/career'
import { isWriterProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'

const STAGE_LABEL: Record<WriterProject['stage'], string> = {
  CONCEPT: '投稿期',
  SIGNED: '已签约',
  LAUNCHED: '已上架',
  SERIALIZING: '长期连载',
  COMPLETED: '已完结',
  ABANDONED: '已太监',
}

interface AuthorStatus {
  label: string
  reviewText?: string
}

/** 作者端真实状态：审核中 / 公开连载 / 已上架 / 完结 / 太监 */
function authorStatusOf(project: WriterProject): AuthorStatus {
  const publication = project.publication
  if (publication?.review) {
    return {
      label: '首章审核中',
      reviewText: `预计第 ${publication.review.dueDay} 天出结果`,
    }
  }
  if (publication && publication.firstPublishedDay !== undefined) {
    if (project.stage === 'COMPLETED') return { label: '已完结' }
    if (project.stage === 'ABANDONED') return { label: '已停更' }
    if (project.dayLaunched !== undefined) return { label: '已上架 · 连载中' }
    return { label: project.signed ? '公开连载中 · 已签约' : '公开连载中 · 未签约' }
  }
  if (project.stage === 'ABANDONED') return { label: '已太监' }
  if (!publication) return { label: `${STAGE_LABEL[project.stage]} · 未启用草稿发表` }
  return { label: '未公开草稿' }
}

/** 首章审核进度：只描述存档里的真实状态 */
function reviewProgressOf(project: WriterProject): string {
  const publication = project.publication
  if (!publication) return '审核进度：本站未启用草稿发表'
  if (publication.review) {
    return `审核进度：首章审核中，预计第 ${publication.review.dueDay} 天出结果`
  }
  if (publication.firstPublishedDay !== undefined) {
    return '审核进度：首章已通过审核，公开连载中'
  }
  return '审核进度：暂无待审稿件'
}

/** 上架状态：以引擎的 dayLaunched 为准，不提前宣称上架 */
function launchStatusOf(project: WriterProject): string {
  return project.dayLaunched === undefined ? '未上架' : `已上架 · 第 ${project.dayLaunched} 天`
}

interface SiteAuthorCenterProps {
  platformId: NovelPlatformId
  accent: string
  projects: readonly CareerProject[]
  /** 游戏内当前在更作品（可能属于其他平台） */
  activeProject?: WriterProject
  onOpenWorkshop: () => void
  onStartNewBook: () => void
  onBack: () => void
}

export default function SiteAuthorCenter({
  platformId,
  accent,
  projects,
  activeProject,
  onOpenWorkshop,
  onStartNewBook,
  onBack,
}: SiteAuthorCenterProps) {
  const siteName = PLATFORMS[platformId].name
  const myProjects = projects
    .filter(isWriterProject)
    .filter((project) => project.platformId === platformId)
  const penNames = Array.from(new Set(myProjects.map((project) => project.penName)))
  const activeElsewhere = activeProject && activeProject.platformId !== platformId
  const activeHere = activeProject && activeProject.platformId === platformId

  return (
    <div data-testid="site-author-center" className="flex flex-col gap-3.5">
      <section className="rounded-2xl border border-[#e2ddd2] bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold" style={{ color: accent }}>
            作者中心 · {siteName}
          </h2>
          <button
            type="button"
            onClick={onBack}
            className="rounded-full border px-3 py-1 text-xs"
            style={{ borderColor: accent, color: accent }}
          >
            返回首页
          </button>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-slate-600">
          本站发表署名：
          <span data-testid="author-pen-name" className="font-medium text-slate-800">
            {penNames.length > 0 ? penNames.join('、') : '尚无本站笔名'}
          </span>
        </p>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">
          这里只汇总你在{siteName}的稿件；其他平台的私人作品不会出现在本站。
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {activeHere ? (
            <button
              type="button"
              onClick={onOpenWorkshop}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: accent }}
            >
              进入写作工坊
            </button>
          ) : activeElsewhere ? (
            <p
              data-testid="author-other-platform-notice"
              className="rounded-lg bg-amber-50 px-3 py-2 text-[11px] leading-relaxed text-amber-800"
            >
              你在《{activeProject.title}》（{PLATFORMS[activeProject.platformId].name}）还有在更作品，
              游戏内同一时间只能连载一本；先在写作工坊完结或太监，才能在本站开新书。
            </p>
          ) : (
            <button
              type="button"
              onClick={onStartNewBook}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-white"
              style={{ backgroundColor: accent }}
            >
              在{siteName}开新书
            </button>
          )}
        </div>
      </section>

      <section aria-labelledby="author-projects-heading" className="flex flex-col gap-2">
        <h3 id="author-projects-heading" className="text-sm font-semibold text-slate-700">
          本站作品（{myProjects.length}）
        </h3>
        {myProjects.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#d9d4c7] bg-white/70 p-4 text-center text-sm text-slate-500">
            你还没有在{siteName}发表过作品。
          </p>
        ) : (
          myProjects.map((project) => {
            const status = authorStatusOf(project)
            const publication = project.publication
            const commercial = evaluateCommercialDistribution(project)
            return (
              <article
                key={project.id}
                data-testid="author-project"
                className="rounded-xl border border-[#e2ddd2] bg-white p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-1.5">
                  <h4 className="break-words text-sm font-semibold text-slate-800">
                    《{project.title}》
                  </h4>
                  <span
                    className="rounded-full px-2 py-0.5 text-[10px] font-medium"
                    style={{ backgroundColor: '#f1eee6', color: accent }}
                  >
                    {status.label}
                  </span>
                </div>
                <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-slate-600">
                  <span>{GENRE_BY_ID[project.genre].name}</span>
                  <span data-testid="author-public-words">
                    已公开 {project.wordCount.toLocaleString('zh-CN')} 字 · {project.totalChapters} 章
                  </span>
                  <span data-testid="author-draft-words">
                    {publication
                      ? `待发布草稿 ${publication.draftWords.toLocaleString('zh-CN')} 字`
                      : '未启用草稿发表'}
                  </span>
                  <span data-testid="author-sign-status">
                    {project.signed ? '已签约' : '未签约'}
                  </span>
                  <span data-testid="author-launch-status">
                    上架状态：{launchStatusOf(project)}
                  </span>
                  <span data-testid="author-revenue">
                    平台累计收益 ¥
                    {Math.round(project.stats.totalRevenue).toLocaleString('zh-CN')}
                  </span>
                </div>
                <p
                  data-testid="author-commercial-status"
                  data-eligible={commercial.eligible ? 'true' : 'false'}
                  className={[
                    'mt-1.5 text-[11px] leading-relaxed',
                    commercial.eligible ? 'text-emerald-700' : 'text-slate-500',
                  ].join(' ')}
                >
                  {commercialDistributionTerm(platformId)}：{commercial.label} · {commercial.detail}
                </p>
                <p data-testid="author-review-progress" className="mt-1 text-[11px] text-slate-500">
                  {reviewProgressOf(project)}
                </p>
                {status.reviewText && (
                  <p data-testid="author-review" className="mt-1.5 text-[11px] text-amber-700">
                    {status.reviewText}
                  </p>
                )}
                <p className="mt-1.5 text-[11px] text-slate-400">
                  发表于第 {project.dayCreated} 天
                  {project.dayLaunched !== undefined && ` · 第 ${project.dayLaunched} 天上架`}
                  {publication?.firstPublishedDay !== undefined &&
                    ` · 第 ${publication.firstPublishedDay} 天首次公开`}
                </p>
              </article>
            )
          })
        )}
      </section>
    </div>
  )
}