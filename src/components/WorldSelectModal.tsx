import { useEffect, useState } from 'react'

/** 世界条目：v3 / v2 运行时世界的最小展示字段 */
export interface WorldSelectEntry {
  worldId: string
  name: string
  source?: 'v3' | 'v2' | 'blocked'
  canRollback?: boolean
  lastPlayedAt?: number
  updatedAt?: number
}

interface Props {
  open: boolean
  worlds: WorldSelectEntry[]
  currentWorldId: string | null
  currentWorldSource?: 'v3' | 'v2' | 'blocked' | null
  loading?: boolean
  busy?: boolean
  error?: string | null
  /** 升级 / 回退结果提示 */
  notice?: string | null
  onSelect: (worldId: string) => void
  onUpgrade?: (worldId: string) => void
  onRollback?: (worldId: string) => void
  /** 新建 v3 世界（独立创建路径，不生成旧版存档） */
  onCreateWorld?: (name: string) => void
  creating?: boolean
  onClose: () => void
}

function formatTime(ts: number | undefined): string {
  if (!Number.isFinite(ts) || (ts as number) <= 0) return '未知'
  return new Date(ts as number).toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const SOURCE_LABEL: Record<'v3' | 'v2' | 'blocked', string> = {
  v3: 'v3',
  v2: 'v2',
  blocked: '异常',
}

/**
 * 世界选择界面（W1-D4 + P3-B1-B4 第二批）。
 *
 * 只负责展示与选择 / 升级 / 回退事件，不读写世界存储。
 * 升级与回退都需要二次确认；回退文案明确提示会丢失后续 v3 进度。
 */
export default function WorldSelectModal({
  open,
  worlds,
  currentWorldId,
  currentWorldSource = null,
  loading = false,
  busy = false,
  error = null,
  notice = null,
  onSelect,
  onUpgrade,
  onRollback,
  onCreateWorld,
  creating = false,
  onClose,
}: Props) {
  const [pending, setPending] = useState<
    { kind: 'upgrade' | 'rollback'; worldId: string; name: string } | null
  >(null)
  const [newWorldName, setNewWorldName] = useState('')

  // 弹窗关闭时清除未确认的操作，避免下次打开误触发
  useEffect(() => {
    if (!open) setPending(null)
  }, [open])

  if (!open) return null

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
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
        {notice && (
          <div className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-xs text-emerald-700">
            {notice}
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
              const source = world.source ?? 'v2'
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
                        <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                          {SOURCE_LABEL[source]}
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

                  {/* 当前 v2 世界：升级入口（升级并回读成功后才启用 v3） */}
                  {isCurrent && source === 'v2' && onUpgrade && (
                    <div className="mt-1 flex justify-end">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPending({ kind: 'upgrade', worldId: world.worldId, name: world.name })
                        }
                        className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-200 disabled:opacity-50"
                      >
                        升级到 v3
                      </button>
                    </div>
                  )}

                  {/* 已升级世界：回退入口（保留冻结备份，需二次确认） */}
                  {isCurrent && source === 'v3' && world.canRollback && onRollback && (
                    <div className="mt-1 flex justify-end">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          setPending({ kind: 'rollback', worldId: world.worldId, name: world.name })
                        }
                        className="rounded-md bg-amber-100 px-2 py-1 text-[11px] font-medium text-amber-700 hover:bg-amber-200 disabled:opacity-50"
                      >
                        回退到 v2 备份
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {pending && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {pending.kind === 'upgrade' ? (
              <p>
                升级「{pending.name}」会冻结当前 v2 原始字节并切换为 v3 权威数据。
                只有回读校验成功后才启用 v3 日结与 v3 保存。
              </p>
            ) : (
              <p>
                回退「{pending.name}」会恢复到升级时的 v2 冻结备份，
                <span className="font-semibold">该世界升级之后的 v3 进度会全部丢失</span>
                （无法撤销）。确认继续？
              </p>
            )}
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => setPending(null)}
                className="rounded-md bg-white px-2 py-1 font-medium text-slate-600 hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  const action = pending
                  setPending(null)
                  if (action.kind === 'upgrade') onUpgrade?.(action.worldId)
                  else onRollback?.(action.worldId)
                }}
                className="rounded-md bg-amber-500 px-2 py-1 font-medium text-white hover:bg-amber-600 disabled:opacity-60"
              >
                {pending.kind === 'upgrade' ? '确认升级' : '确认回退（会丢失 v3 进度）'}
              </button>
            </div>
          </div>
        )}

        {busy && (
          <p className="mt-3 text-center text-xs text-slate-500">正在处理…</p>
        )}

        {onCreateWorld && (
          <div className="mt-4 border-t border-slate-200 pt-3">
            <div className="mb-2 text-xs font-semibold text-slate-500">
              新建 v3 世界
            </div>
            <div className="flex gap-2">
              <input
                value={newWorldName}
                onChange={(e) => setNewWorldName(e.target.value)}
                placeholder="例如：第一世界"
                disabled={busy || creating}
                className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 focus:border-brand-400 focus:outline-none disabled:bg-slate-50"
              />
              <button
                type="button"
                disabled={busy || creating}
                onClick={() => {
                  onCreateWorld(newWorldName)
                  setNewWorldName('')
                }}
                className="shrink-0 rounded-lg bg-brand-500 px-3 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creating ? '正在创建…' : '新建 v3 世界'}
              </button>
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              v3 世界使用 v3 存档与 v3 独占遗产，不生成旧版存档。
            </p>
          </div>
        )}

        {(currentWorldSource === 'v3' || currentWorldSource === 'v2') && (
          <p className="mt-3 text-center text-[11px] text-slate-400">
            当前世界存档链：{currentWorldSource === 'v3' ? 'v3 权威' : 'v2 旧版'}
          </p>
        )}
      </div>
    </div>
  )
}