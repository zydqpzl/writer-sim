import type { WorldMeta } from '../save/worldTypes'

interface Props {
  open: boolean
  worlds: WorldMeta[]
  currentWorldId: string | null
  loading?: boolean
  busy?: boolean
  error?: string | null
  onSelect: (worldId: string) => void
  onClose: () => void
}

function formatTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '未知'
  return new Date(ts).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/**
 * 世界选择界面（W1-D4）。
 *
 * 只负责展示与选择事件，不读写世界存储，也不调用启动 / 切换生命周期接口。
 */
export default function WorldSelectModal({
  open,
  worlds,
  currentWorldId,
  loading = false,
  busy = false,
  error = null,
  onSelect,
  onClose,
}: Props) {
  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={() => {
        if (!busy) onClose()
      }}
    >
      <div
        className="card w-full max-w-lg p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-800">选择世界</h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
          >
            关闭
          </button>
        </div>

        <p className="mb-3 text-xs text-slate-500">
          切换世界会重新执行启动解析，并恢复目标世界自己的人生与遗产。
        </p>

        {error && (
          <div className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
            {error}
          </div>
        )}

        {loading ? (
          <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
            正在读取世界列表…
          </p>
        ) : worlds.length === 0 ? (
          <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
            当前没有可切换的世界。
          </p>
        ) : (
          <ul className="space-y-2">
            {worlds.map((world) => {
              const isCurrent = world.worldId === currentWorldId
              return (
                <li key={world.worldId}>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onSelect(world.worldId)}
                    className={[
                      'flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors',
                      isCurrent
                        ? 'border-brand-300 bg-brand-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50',
                      busy ? 'cursor-not-allowed opacity-60' : '',
                    ].join(' ')}
                  >
                    <span className="min-w-0">
                      <span className="flex items-center gap-2">
                        <span className="truncate text-sm font-medium text-slate-800">
                          {world.name}
                        </span>
                        {isCurrent && (
                          <span className="shrink-0 rounded-full bg-brand-100 px-2 py-0.5 text-[10px] font-medium text-brand-700">
                            当前世界
                          </span>
                        )}
                      </span>
                      <span className="mt-1 block truncate text-[11px] text-slate-400">
                        {world.worldId}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">
                        最近游玩：{formatTime(world.lastPlayedAt || world.updatedAt)}
                      </span>
                    </span>
                    <span className="shrink-0 text-xs text-slate-400">
                      {isCurrent ? '—' : busy ? '切换中…' : '切换 →'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {busy && (
          <p className="mt-3 text-center text-xs text-slate-500">正在切换世界…</p>
        )}
      </div>
    </div>
  )
}
