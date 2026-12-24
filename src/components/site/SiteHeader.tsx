import type { SiteConfig } from './siteRegistry'

interface SiteHeaderProps {
  config: SiteConfig
  siteName: string
  onClose: () => void
  onHome: () => void
  isHome: boolean
  /** 提供时展示站内作者中心入口（仅注册表启用的站点） */
  onOpenAuthorCenter?: () => void
  /** 当前是否已在作者中心 */
  isAuthorCenter?: boolean
}

export default function SiteHeader({
  config,
  siteName,
  onClose,
  onHome,
  isHome,
  onOpenAuthorCenter,
  isAuthorCenter = false,
}: SiteHeaderProps) {
  const { brand, nav } = config

  return (
    <header
      className="site-header shrink-0 border-b"
      style={{ backgroundColor: brand.headerBg, borderColor: brand.headerBorder, color: brand.headerText }}
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5 sm:flex-nowrap sm:px-4 sm:py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded border text-[13px] font-semibold"
            style={{
              backgroundColor: brand.badgeBg,
              borderColor: brand.badgeBorder,
              color: brand.badgeText,
            }}
          >
            {brand.badge}
          </span>
          <h1 className="truncate text-sm font-semibold sm:text-base" data-testid="site-title">
            {siteName}
          </h1>
        </div>

        <nav aria-label="网站导航" className="order-3 flex w-full items-center gap-2 sm:order-none sm:w-auto">
          {!isHome && (
            <button
              type="button"
              onClick={onHome}
              className="rounded px-2 py-1 text-xs hover:bg-white/10"
            >
              {brand.homeLabel}
            </button>
          )}
          {isHome && nav.map(({ id, label }) => (
            <a
              key={id}
              href={'#' + id}
              onClick={(event) => {
                event.preventDefault()
                document.getElementById(id)?.scrollIntoView()
              }}
              className="rounded px-2 py-1 text-xs hover:bg-white/10"
              style={{ color: brand.navText }}
            >
              {label}
            </a>
          ))}
        </nav>

        {onOpenAuthorCenter && (
          <button
            type="button"
            onClick={onOpenAuthorCenter}
            className="order-2 ml-auto flex min-h-[36px] shrink-0 items-center rounded border px-2.5 text-xs font-medium hover:opacity-90 sm:order-none sm:min-h-[38px] sm:px-3"
            style={{
              backgroundColor: isAuthorCenter ? brand.headerBg : brand.actionBg,
              borderColor: brand.actionBorder,
              color: brand.headerText,
            }}
          >
            作者中心
          </button>
        )}

        <button
          type="button"
          onClick={onClose}
          className={[
            'order-2 flex min-h-[36px] shrink-0 items-center rounded border px-2.5 text-xs font-medium hover:opacity-90 sm:order-none sm:min-h-[38px] sm:px-3',
            onOpenAuthorCenter ? '' : 'ml-auto',
          ].join(' ')}
          style={{
            backgroundColor: brand.actionBg,
            borderColor: brand.actionBorder,
            color: brand.headerText,
          }}
        >
          返回游戏
        </button>
      </div>
    </header>
  )
}