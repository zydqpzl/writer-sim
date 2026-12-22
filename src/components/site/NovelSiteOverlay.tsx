import { useState } from 'react'
// P3-A：独立小说网站场景容器
// P3-B1-B3b：数据来源为只读展示适配层，同时支持 v2 与 v3 生态。
// S2-B：站点注册表驱动，按实际 platformId 取数；未登记的平台不渲染站点。
// 全屏覆盖层，层级低于游戏内必须优先处理的弹窗（z-50），
// 不卸载 useGame、不初始化任何游戏状态、不写入存档。
import { PLATFORMS } from '../../data/platforms'
import type { CareerProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import {
  getShowcaseBoards,
  getShowcaseShelfBooks,
} from '../showcase/platformShowcase'
import type { PlatformShowcaseSource } from '../showcase/platformShowcase'
import SiteHeader from './SiteHeader'
import ZhongdianHomePage from './ZhongdianHomePage'
import KuaiyueHomePage from './KuaiyueHomePage'
import SiteWorkDetail from './SiteWorkDetail'
import BookCard from './BookCard'
import { getSiteConfig } from './siteRegistry'
import { normalizeSiteText, searchSiteBooks } from './siteData'

interface NovelSiteOverlayProps {
  platformId: NovelPlatformId
  /** v2 或 v3 的平台生态只读来源 */
  source: PlatformShowcaseSource
  projects: readonly CareerProject[]
  onClose: () => void
}

export default function NovelSiteOverlay({
  platformId,
  source,
  projects,
  onClose,
}: NovelSiteOverlayProps) {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string>()
  // 未登记的站点（南窗 / 黑猫 / 风行等）不渲染任何内容
  const config = getSiteConfig(platformId)
  if (!config) return null

  const platform = PLATFORMS[platformId]
  // A. 公开作品目录：已上架作品 + 已公开的免费连载
  const searchable = getShowcaseShelfBooks(source, platformId, projects, true)
  // B. 推荐与榜单候选：仍只按已上架作品过滤，未签约作品不获得榜单资格
  const books = getShowcaseShelfBooks(source, platformId, projects)
  const selected = searchable.find((book) => book.key === selectedKey)
  const matches = searchSiteBooks(searchable, query)
  const showHome = !query && !selected
  const siteLeaderboards = config.boardOrder.length > 0
    ? getShowcaseBoards(source, platformId, {
        publicBooks: books,
        order: config.boardOrder,
        // 传入全部玩家项目：跨平台重复编号不建立作品链接
        projects,
      })
    : []

  const goHome = () => {
    setInput('')
    setQuery('')
    setSelectedKey(undefined)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={platform.name}
      data-testid="novel-site"
      className="site-viewport fixed inset-0 z-40 flex flex-col overflow-hidden"
      style={{ backgroundColor: config.brand.pageBg }}
    >
      <SiteHeader
        config={config}
        siteName={platform.name}
        onClose={onClose}
        isHome={showHome}
        onHome={goHome}
      />

      {/* 主内容区独立滚动，避免整页滚动与横向溢出 */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto w-full max-w-6xl px-2.5 py-3 sm:px-4">
          <form className="mb-4 flex gap-2" role="search" onSubmit={(event) => {
            event.preventDefault()
            setQuery(normalizeSiteText(input))
            setSelectedKey(undefined)
          }}>
            <input type="search" aria-label="搜索书名或作者" placeholder="搜索书名或作者" value={input}
              onChange={(event) => setInput(event.target.value)}
              className="min-w-0 flex-1 rounded border border-[#d9d2c0] bg-white px-3 py-2 text-sm sm:max-w-sm" />
            <button type="submit" className="rounded px-3 py-2 text-sm text-white"
              style={{ backgroundColor: config.brand.accent }}>搜索</button>
          </form>

          {selected ? (
            <SiteWorkDetail
              book={selected}
              accent={config.brand.accent}
              onBack={query ? () => setSelectedKey(undefined) : undefined}
            />
          ) : query ? (
            <section aria-label="搜索结果">
              <h2 className="mb-2 text-base font-semibold" style={{ color: config.brand.accent }}>
                搜索结果
              </h2>
              {matches.length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {matches.map((book) => <BookCard key={book.key} book={book} onOpen={() => setSelectedKey(book.key)} />)}
                </div>
              ) : <p className="text-sm text-slate-600">未找到相关作品。</p>}
            </section>
          ) : config.home === 'editorial' ? (
            <ZhongdianHomePage books={books} leaderboards={siteLeaderboards} onOpenBook={setSelectedKey} />
          ) : (
            <KuaiyueHomePage books={books} accent={config.brand.accent} onOpenBook={setSelectedKey} />
          )}
        </div>
      </div>
    </div>
  )
}