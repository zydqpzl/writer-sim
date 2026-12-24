import { useState } from 'react'
// P3-A：独立小说网站场景容器
// P3-B1-B3b：数据来源为只读展示适配层，同时支持 v2 与 v3 生态。
// S2-B：站点注册表驱动，按实际 platformId 取数；未登记的平台不渲染站点。
// S3-A：松果正式推荐流首页 + 站内作者中心；书盟首页保持原样。
// S4-A：南窗文学城文学社区首页；S5-A：黑猫文库书库档案首页。
// 全屏覆盖层，层级低于游戏内必须优先处理的弹窗（z-50），
// 不卸载 useGame、不初始化任何游戏状态、不写入存档。
import { PLATFORMS } from '../../data/platforms'
import type { CareerProject, WriterProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import {
  getShowcaseBoards,
  getShowcaseShelfBooks,
} from '../showcase/platformShowcase'
import type { PlatformShowcaseSource } from '../showcase/platformShowcase'
import SiteHeader from './SiteHeader'
import ZhongdianHomePage from './ZhongdianHomePage'
import KuaiyueHomePage from './KuaiyueHomePage'
import LvjiangHomePage from './LvjiangHomePage'
import HeimaoHomePage from './HeimaoHomePage'
import SiteWorkDetail from './SiteWorkDetail'
import SiteAuthorCenter from './SiteAuthorCenter'
import BookCard from './BookCard'
import { getSiteConfig } from './siteRegistry'
import { groupKuaiyueCategories } from './kuaiyueCategories'
import { groupSiteCategories } from './siteCategoryView'
import {
  getSiteRankItems,
  normalizeSiteText,
  searchSiteBooks,
} from './siteData'

interface NovelSiteOverlayProps {
  platformId: NovelPlatformId
  /** v2 或 v3 的平台生态只读来源 */
  source: PlatformShowcaseSource
  projects: readonly CareerProject[]
  /** 游戏内当前在更作品（可能属于其他平台） */
  activeProject?: WriterProject
  onClose: () => void
  /** 打开写作工坊：站内作者中心复用游戏内真实动作入口 */
  onOpenWriterWorkshop?: (platformId: NovelPlatformId) => void
}

export default function NovelSiteOverlay({
  platformId,
  source,
  projects,
  activeProject,
  onClose,
  onOpenWriterWorkshop,
}: NovelSiteOverlayProps) {
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string>()
  const [view, setView] = useState<'home' | 'author'>('home')
  // 未登记的站点（风行等）不渲染任何内容
  const config = getSiteConfig(platformId)
  if (!config) return null

  const platform = PLATFORMS[platformId]
  // A. 公开作品目录：已上架作品 + 已公开的免费连载
  const searchable = getShowcaseShelfBooks(source, platformId, projects, true)
  // B. 推荐与榜单候选：按公共商业分发资格过滤（S3-B2：松果签约免费作品同样获得资格）
  const books = getShowcaseShelfBooks(source, platformId, projects)
  const selected = searchable.find((book) => book.key === selectedKey)
  const matches = searchSiteBooks(searchable, query)
  const siteBoards = config.boardOrder.length > 0
    ? getShowcaseBoards(source, platformId, {
        publicBooks: books,
        order: config.boardOrder,
        // 传入全部玩家项目：跨平台重复编号不建立作品链接
        projects,
      })
    : []
  const boardOf = (boardType: (typeof config.boardOrder)[number]) =>
    siteBoards.find((board) => board.boardType === boardType)
  const isAuthorView = view === 'author' && config.authorCenter
  const showHome = !isAuthorView && !query && !selected

  const goHome = () => {
    setView('home')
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
        onOpenAuthorCenter={
          config.authorCenter ? () => setView('author') : undefined
        }
        isAuthorCenter={isAuthorView}
      />

      {/* 主内容区独立滚动，避免整页滚动与横向溢出 */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto w-full max-w-6xl px-2.5 py-3 sm:px-4">
          {!isAuthorView && (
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
          )}

          {isAuthorView ? (
            <SiteAuthorCenter
              platformId={platformId}
              accent={config.brand.accent}
              projects={projects}
              activeProject={activeProject}
              onOpenWorkshop={() => onOpenWriterWorkshop?.(platformId)}
              onStartNewBook={() => onOpenWriterWorkshop?.(platformId)}
              onBack={goHome}
            />
          ) : selected ? (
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
                  {matches.map((book) => (
                    <BookCard
                      key={book.key}
                      book={book}
                      coverTones={config.coverTones}
                      onOpen={() => setSelectedKey(book.key)}
                    />
                  ))}
                </div>
              ) : <p className="text-sm text-slate-600">未找到相关作品。</p>}
            </section>
          ) : config.home === 'editorial' ? (
            <ZhongdianHomePage
              books={books}
              catalog={searchable}
              leaderboards={siteBoards}
              onOpenBook={setSelectedKey}
            />
          ) : config.home === 'recommend' ? (
            <KuaiyueHomePage
              books={searchable}
              categories={groupKuaiyueCategories(searchable, projects, platformId)}
              recommend={getSiteRankItems(boardOf('RECOMMEND'), searchable)}
              newBooks={getSiteRankItems(boardOf('NEW_BOOK'), searchable)}
              reading={getSiteRankItems(boardOf('READING'), searchable)}
              coverTones={config.coverTones}
              onOpenBook={setSelectedKey}
            />
          ) : config.home === 'literary' ? (
            <LvjiangHomePage
              platformId={platformId}
              books={searchable}
              categories={groupSiteCategories(searchable, projects, platformId)}
              featured={getSiteRankItems(boardOf('RECOMMEND'), searchable)}
              newBooks={getSiteRankItems(boardOf('NEW_BOOK'), searchable)}
              reading={getSiteRankItems(boardOf('READING'), searchable)}
              coverTones={config.coverTones}
              onOpenBook={setSelectedKey}
            />
          ) : (
            <HeimaoHomePage
              platformId={platformId}
              books={searchable}
              categories={groupSiteCategories(searchable, projects, platformId)}
              newBooks={getSiteRankItems(boardOf('NEW_BOOK'), searchable)}
              reading={getSiteRankItems(boardOf('READING'), searchable)}
              coverTones={config.coverTones}
              onOpenBook={setSelectedKey}
            />
          )}
        </div>
      </div>
    </div>
  )
}