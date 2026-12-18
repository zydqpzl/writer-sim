interface SiteHeaderProps {
  siteName: string
  onClose: () => void
  onHome: () => void
  isHome: boolean
}

const NAV_ITEMS = [
  { id: 'site-recommendations', label: '编辑推荐' },
  { id: 'site-rankings', label: '排行榜' },
] as const

export default function SiteHeader({ siteName, onClose, onHome, isHome }: SiteHeaderProps) {
  return (
    <header className="site-header shrink-0 border-b border-[#0b2620] bg-[#123b31] text-[#f3efe2]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:flex-nowrap sm:px-4 sm:py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded border border-[#c8a86b]/50 bg-[#0d2a24] text-[13px] font-semibold text-[#e6d7ae]"
          >
            盟
          </span>
          <h1 className="truncate text-sm font-semibold sm:text-base" data-testid="site-title">
            {siteName}
          </h1>
        </div>

        <nav aria-label="网站导航" className="order-3 flex w-full items-center gap-2 sm:order-none sm:w-auto">
          {!isHome && (
            <button type="button" onClick={onHome} className="rounded px-2 py-1 text-xs hover:bg-white/10">书盟首页</button>
          )}
          {isHome && NAV_ITEMS.map(({ id, label }) => (
            <a
              key={id}
              href={'#' + id}
              onClick={(event) => {
                event.preventDefault()
                document.getElementById(id)?.scrollIntoView()
              }}
              className="rounded px-2 py-1 text-xs text-[#f0e8d6] hover:bg-white/10"
            >
              {label}
            </a>
          ))}
        </nav>

        <button
          type="button"
          onClick={onClose}
          className="order-2 ml-auto flex min-h-[36px] shrink-0 items-center rounded border border-[#c8a86b]/45 bg-[#0d2a24]/60 px-2.5 text-xs font-medium text-[#f3efe2] hover:bg-[#0d2a24] sm:order-none sm:min-h-[38px] sm:px-3"
        >
          返回游戏
        </button>
      </div>
    </header>
  )
}
