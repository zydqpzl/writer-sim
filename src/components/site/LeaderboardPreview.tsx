// P3-A：榜单预览
// 只消费既有 Leaderboard 数据，保持引擎给出的 rank 与顺序；不展示 score。
import type { Leaderboard } from '../../types/platform'
import { SITE_BOARD_HINTS, SITE_BOARD_TITLES } from './siteData'

interface LeaderboardPreviewProps {
  leaderboards: Leaderboard[]
}

export default function LeaderboardPreview({
  leaderboards,
}: LeaderboardPreviewProps) {
  if (leaderboards.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-[#d9d2c0] bg-white/60 p-4 text-center text-[11px] leading-relaxed text-slate-500">
        本站榜单尚未生成。游戏内推进一天后，编辑会更新本站各榜。
      </p>
    )
  }

  return (
    <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
      {leaderboards.map((board) => (
        <section
          key={board.boardType}
          className="min-w-0 rounded-lg border border-[#e2dccd] bg-white/85 p-2.5"
          data-testid="site-leaderboard"
        >
          <header className="flex items-baseline justify-between gap-2">
            <h3 className="truncate text-[12px] font-semibold text-[#123b31]">
              {SITE_BOARD_TITLES[board.boardType]}
            </h3>
            <span className="shrink-0 text-[10px] text-slate-400">
              第 {board.updatedDay} 天
            </span>
          </header>
          <p className="mt-0.5 truncate text-[10px] text-slate-500">
            {SITE_BOARD_HINTS[board.boardType]}
          </p>

          <ol className="mt-1.5 space-y-0.5">
            {board.entries.slice(0, 10).map((entry) => (
              <li
                key={`${board.boardType}-${entry.id}`}
                data-testid="site-rank-row"
                data-rank={entry.rank}
                className="flex min-w-0 items-center gap-1.5 text-[11px] leading-5"
              >
                <span
                  className={[
                    'w-4 shrink-0 text-center text-[10px] font-semibold',
                    entry.rank <= 3 ? 'text-[#a2673a]' : 'text-slate-400',
                  ].join(' ')}
                >
                  {entry.rank}
                </span>
                <span
                  className="min-w-0 flex-1 truncate text-slate-700"
                  title={entry.title}
                >
                  {entry.title}
                </span>
                {entry.type === 'player' && (
                  <span className="shrink-0 rounded bg-[#123b31] px-1 py-0.5 text-[9px] text-[#f3efe2]">
                    我的
                  </span>
                )}
                <span
                  className="w-[4.5rem] shrink-0 truncate text-right text-[10px] text-slate-400"
                  title={entry.author}
                >
                  {entry.author}
                </span>
              </li>
            ))}
            {board.entries.length === 0 && (
              <li className="text-[10px] text-slate-400">暂无上榜作品</li>
            )}
          </ol>
        </section>
      ))}
    </div>
  )
}
