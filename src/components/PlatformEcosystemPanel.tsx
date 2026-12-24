// P3-A：网文江湖生态面板
// P3-B1-B3b：数据来源改为只读展示适配层，支持 v2 与 v3 生态；
// 同行条目整理为以作品为单位的展示行，并新增迁移保留的历史榜单快照区块。
import { useState } from 'react'
import {
  OPEN_PLATFORM_IDS,
  OPEN_PLATFORM_LIST,
  PLATFORMS,
  isPlatformOpen,
} from '../data/platforms'
import type {
  BoardType,
  NPCInteraction,
  NPCCreatorStatus,
  NPCCreatorStyle,
  NovelPlatformId,
} from '../types/platform'
import type { WriterProject } from '../types/career'
import {
  getShowcaseBoards,
  getShowcaseInteractions,
  getShowcaseLegacyBoards,
  getShowcaseMemeTrends,
  getShowcaseWorks,
} from './showcase/platformShowcase'
import type { PlatformShowcaseSource } from './showcase/platformShowcase'
import { isSiteAvailable } from './site/siteRegistry'

interface PlatformEcosystemPanelProps {
  /** v2 或 v3 的平台生态只读来源 */
  source: PlatformShowcaseSource
  activeProject?: WriterProject
  /** 进入该平台的独立网站场景（P3-A 仅书盟中文网提供） */
  onOpenSite?: (platformId: NovelPlatformId) => void
}

const BOARD_LABELS: Record<BoardType, string> = {
  NEW_BOOK: '新书榜',
  MONTHLY_TICKET: '月票榜',
  RECOMMEND: '推荐榜',
  READING: '阅读榜',
}

const STYLE_LABELS: Record<NPCCreatorStyle, string> = {
  SPEED_RUN: '触手怪',
  QUALITY_MONSTER: '质量怪',
  DRAMA_QUEEN: '键盘侠',
  SLACKER: '咸鱼',
  TURTLE: '太监王',
}

const STATUS_LABELS: Record<NPCCreatorStatus, string> = {
  ACTIVE: '连载中',
  HIATUS: '停更',
  COMPLETED: '已完结',
  ABANDONED: '已太监',
}

const INTERACTION_LABELS: Record<NPCInteraction['type'], { label: string; chip: string }> = {
  CHAPTER_REC: { label: '章推', chip: 'bg-emerald-100 text-emerald-700' },
  ROAST: { label: '挂炉', chip: 'bg-rose-100 text-rose-700' },
  PRAISE: { label: '赞美', chip: 'bg-sky-100 text-sky-700' },
}

export default function PlatformEcosystemPanel({
  source,
  activeProject,
  onOpenSite,
}: PlatformEcosystemPanelProps) {
  const [selectedPlatformId, setSelectedPlatformId] = useState(
    activeProject && isPlatformOpen(activeProject.platformId)
      ? activeProject.platformId
      : OPEN_PLATFORM_LIST[0]?.id ?? 'ZHONGDIAN',
  )

  const platformIds = OPEN_PLATFORM_IDS

  const selectedPlatform = PLATFORMS[selectedPlatformId]
  const platformWorks = getShowcaseWorks(source, selectedPlatformId)
  const platformLeaderboards = getShowcaseBoards(source, selectedPlatformId)
  const platformInteractions = getShowcaseInteractions(source, selectedPlatformId)
  const platformTrends = getShowcaseMemeTrends(source, selectedPlatformId)
  const legacyBoards = getShowcaseLegacyBoards(source, selectedPlatformId)

  return (
    <div className="card flex h-full flex-col gap-4 overflow-hidden p-4">
      <header className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-slate-800">网文江湖</h2>
          <p className="text-xs text-slate-500">{selectedPlatform.tagline}</p>
        </div>
        <div className="flex gap-1">
          {platformIds.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => setSelectedPlatformId(id)}
              className={[
                'rounded-md px-2 py-1 text-[10px] font-medium transition-colors',
                selectedPlatformId === id
                  ? 'bg-brand-100 text-brand-700'
                  : 'bg-slate-100 text-slate-500 hover:bg-slate-200',
              ].join(' ')}
            >
              {PLATFORMS[id].name}
            </button>
          ))}
        </div>
      </header>

      <div className="flex-1 overflow-y-auto pr-1">
        {/* S6-B：口径说明——本面板是玩家视角的行业观察，不是读者能访问的公开榜单 */}
        <p
          data-testid="ecosystem-scope-note"
          className="mb-2 rounded-lg bg-amber-50/70 px-2.5 py-2 text-[10px] leading-relaxed text-amber-800"
        >
          行业观察视角：以下为引擎原始生态与站内榜单（含停更、太监作品与内部指标），
          不是读者访问的公开排行榜；读者可见的公开榜单请进入各站首页查看。
        </p>

        {/* 平台信息 */}
        <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-600">
          <p className="mb-1 font-medium text-slate-700">{selectedPlatform.name}</p>
          <p className="mb-2 leading-relaxed">{selectedPlatform.description}</p>
          <div className="flex flex-wrap gap-2 text-[10px]">
            <span className="rounded bg-white px-1.5 py-0.5 text-slate-500">
              签约难度 {selectedPlatform.baseContractDifficulty}
            </span>
            <span className="rounded bg-white px-1.5 py-0.5 text-slate-500">
              日活 {selectedPlatform.baseDailyReaders.toLocaleString()}
            </span>
            <span className="rounded bg-white px-1.5 py-0.5 text-slate-500">
              新书扶持 {(selectedPlatform.newBookBoost * 100).toFixed(0)}%
            </span>
          </div>

          {/* 独立网站入口：仅对已登记站点展示（当前为书盟、松果） */}
          {onOpenSite && isSiteAvailable(selectedPlatformId) && (
            <button
              type="button"
              onClick={() => onOpenSite(selectedPlatformId)}
              className="mt-2 flex w-full items-center justify-between gap-2 rounded-md bg-[#123b31] px-2.5 py-2 text-[11px] font-medium text-[#f3efe2] transition-colors hover:bg-[#0e2f27]"
            >
              <span>进入{selectedPlatform.name}</span>
              <span aria-hidden="true">→</span>
            </button>
          )}
        </div>

        {/* NPC 主动互动 */}
        {platformInteractions.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold text-slate-700">江湖互动</div>
            <div className="flex flex-col gap-2">
              {platformInteractions.map((interaction) => {
                const style = INTERACTION_LABELS[interaction.type]
                return (
                  <div
                    key={interaction.key}
                    data-testid="interaction-row"
                    className="rounded-lg border border-slate-100 bg-slate-50/50 p-2.5 text-[11px] leading-relaxed text-slate-600"
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className={`chip ${style.chip}`}>{style.label}</span>
                      <span className="text-slate-400">{interaction.npcName}</span>
                      {interaction.unattributed && (
                        <span
                          className="rounded bg-slate-200 px-1 py-0.5 text-[9px] text-slate-500"
                          title="旧互动无法无歧义归属到作者"
                        >
                          未归属
                        </span>
                      )}
                    </div>
                    {interaction.text.replace(/【[^】]+】/, '')}
                  </div>
                )
              })}
            </div>
          </div>
        )}

        {/* 江湖梗趋势 */}
        {platformTrends.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 text-xs font-semibold text-slate-700">江湖梗趋势</div>
            <div className="flex flex-col gap-1.5">
              {platformTrends.map((trend) => (
                <div
                  key={trend.key}
                  className="flex items-center justify-between rounded-lg bg-slate-50 p-2 text-[10px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-slate-700">
                      {trend.memeName}
                    </div>
                    <div className="text-slate-400">源自《{trend.originBookTitle}》</div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="font-medium text-slate-700">热度 {Math.round(trend.heat)}</div>
                    <div className="text-slate-400">引用 {trend.references} 次</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 排行榜 */}
        <div className="mt-4 grid grid-cols-2 gap-3">
          {platformLeaderboards.map((lb) => (
            <div
              key={lb.key}
              className="rounded-lg border border-slate-100 p-2.5"
            >
              <div className="mb-1.5 text-xs font-medium text-slate-700">
                {BOARD_LABELS[lb.boardType]}
              </div>
              <ul className="space-y-1">
                {lb.entries.slice(0, 5).map((entry) => (
                  <li
                    key={entry.key}
                    className={[
                      'flex items-center justify-between text-[10px]',
                      entry.type === 'player'
                        ? 'font-medium text-brand-600'
                        : 'text-slate-500',
                    ].join(' ')}
                  >
                    <span className="truncate">
                      {entry.rank}. {entry.title}
                    </span>
                    <span className="shrink-0 pl-2">{entry.author}</span>
                  </li>
                ))}
                {lb.entries.length === 0 && (
                  <li className="text-[10px] text-slate-400">暂无数据</li>
                )}
              </ul>
            </div>
          ))}
          {platformLeaderboards.length === 0 && (
            <div className="col-span-2 rounded-lg bg-slate-50 p-3 text-xs text-slate-400">
              排行榜尚未生成，推进一天后可见。
            </div>
          )}
        </div>

        {/* 历史榜单快照：迁移保留，只读，与实时榜单分开展示 */}
        {legacyBoards.length > 0 && (
          <div className="mt-4">
            <div className="mb-2 flex items-baseline gap-1.5 text-xs font-semibold text-slate-700">
              历史榜单快照
              <span className="text-[10px] font-normal text-slate-400">
                迁移保留 · 只读
              </span>
            </div>
            <div className="flex flex-col gap-2">
              {legacyBoards.map((board) => (
                <div
                  key={board.key}
                  data-testid="legacy-board"
                  className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 p-2"
                >
                  <div className="mb-1 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span className="truncate font-medium">
                      {BOARD_LABELS[board.boardType]} · 第 {board.updatedDay} 天
                    </span>
                    <span className="shrink-0 text-slate-400">{board.reasonLabel}</span>
                  </div>
                  <ul className="space-y-0.5">
                    {board.entries.slice(0, 5).map((entry) => (
                      <li
                        key={entry.key}
                        data-testid="legacy-rank-row"
                        className="flex items-center justify-between text-[10px] text-slate-500"
                      >
                        <span className="truncate">
                          {entry.rank}. {entry.title}
                        </span>
                        <span className="shrink-0 pl-2">{entry.author}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* 同行作品：以作品为单位展示，仍显示所属作者 */}
        <div className="mt-4">
          <div className="mb-2 flex items-baseline gap-1.5 text-xs font-medium text-slate-700">
            同行作品
            <span className="text-[10px] font-normal text-slate-400">
              按作品陈列
            </span>
          </div>
          <div className="flex flex-col gap-2">
            {platformWorks.map((work) => (
              <div
                key={work.key}
                data-testid="work-row"
                className="flex items-center justify-between rounded-lg bg-slate-50 p-2 text-[10px]"
              >
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate font-medium text-slate-700">
                    《{work.title}》
                  </span>
                  <span className="truncate text-slate-400">
                    {work.authorPenName ?? '署名未知'} · {STATUS_LABELS[work.status]}
                  </span>
                </div>
                <div className="shrink-0 text-right">
                  {work.authorStyle && (
                    <span className="rounded bg-white px-1.5 py-0.5 text-slate-500">
                      {STYLE_LABELS[work.authorStyle]}
                    </span>
                  )}
                  <div className="mt-1 text-slate-400">
                    热度 {Math.round(work.hype)} · {(work.wordCount / 10000).toFixed(1)}万字
                  </div>
                </div>
              </div>
            ))}
            {platformWorks.length === 0 && (
              <div className="text-[10px] text-slate-400">该平台暂无同行作品</div>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}