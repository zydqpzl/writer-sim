// P3-A：网站通用头部（品牌、导航、返回游戏）
// 导航中尚未实现的页面显式标记未开放，不做成可用按钮。

interface SiteHeaderProps {
  siteName: string
  onClose: () => void
}

const NAV_ITEMS = [
  { id: 'home', label: '首页', available: true },
  { id: 'library', label: '书库', available: false },
  { id: 'rank', label: '排行榜', available: false },
  { id: 'author', label: '作者专区', available: false },
] as const

export default function SiteHeader({ siteName, onClose }: SiteHeaderProps) {
  return (
    <header className="site-header shrink-0 border-b border-[#0b2620] bg-[#123b31] text-[#f3efe2]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:flex-nowrap sm:px-4 sm:py-2">
        {/* 品牌 */}
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[3px] border border-[#c8a86b]/50 bg-[#0d2a24] text-[13px] font-semibold text-[#e6d7ae]"
          >
            盟
          </span>
          <div className="min-w-0">
            <h1
              className="truncate text-[13px] font-semibold leading-tight sm:text-sm"
              data-testid="site-title"
            >
              {siteName}
            </h1>
            <p className="truncate text-[10px] leading-tight text-[#a9b8ac]">
              原创文学 · 读者站
            </p>
          </div>
        </div>

        {/* 导航：小屏换行，保证不被裁切 */}
        <nav
          aria-label="网站导航"
          className="order-3 flex w-full items-center gap-1 overflow-x-auto sm:order-none sm:w-auto sm:overflow-visible"
        >
          {NAV_ITEMS.map((item) =>
            item.available ? (
              <span
                key={item.id}
                aria-current="page"
                className="shrink-0 rounded bg-[#f3efe2] px-2 py-1 text-[11px] font-semibold text-[#123b31]"
              >
                {item.label}
              </span>
            ) : (
              <span
                key={item.id}
                aria-disabled="true"
                title={`${item.label}尚未开放`}
                className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] text-[#8fa195]"
              >
                {item.label}
                <span className="rounded bg-[#0d2a24] px-1 py-0.5 text-[9px] text-[#7f9086]">
                  未开放
                </span>
              </span>
            ),
          )}
        </nav>

        {/* 返回游戏：始终可见 */}
        <button
          type="button"
          onClick={onClose}
          className="order-2 ml-auto flex min-h-[36px] shrink-0 items-center rounded border border-[#c8a86b]/45 bg-[#0d2a24]/60 px-2.5 text-[11px] font-medium text-[#f3efe2] transition-colors hover:bg-[#0d2a24] sm:order-none sm:min-h-[38px] sm:px-3 sm:text-xs"
        >
          返回游戏
        </button>
      </div>
    </header>
  )
}
