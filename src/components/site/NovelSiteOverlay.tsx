import { useState } from 'react'
// P3-A：独立小说网站场景容器
// P3-B1-B3b：数据来源改为只读展示适配层，同时支持 v2 与 v3 生态。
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
import BookCard from './BookCard'
import { formatWordCount, SITE_BOARD_ORDER } from './siteData'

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
  // P3-A 只提供书盟中文网的独立站点
  if (platformId !== 'ZHONGDIAN') return null

  const platform = PLATFORMS.ZHONGDIAN
  const books = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects)
  const searchable = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects, true)
  const selected = searchable.find((book) => book.key === selectedKey)
  const normalize = (value: string) => value.normalize('NFKC').replace(/[《》\s]/g, '').toLowerCase()
  const matches = query ? searchable.filter((book) => normalize(book.title).includes(query)) : []
  const showHome = !query && !selected
  const siteLeaderboards = getShowcaseBoards(source, 'ZHONGDIAN', {
    publicBooks: books,
    order: SITE_BOARD_ORDER,
    // 传入全部玩家项目：跨平台重复编号不建立作品链接
    projects,
  })

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={platform.name}
      data-testid="novel-site"
      className="site-viewport fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#f4f1e6]"
    >
      <SiteHeader
        siteName={platform.name} onClose={onClose} isHome={showHome}
        onHome={() => { setInput(''); setQuery(''); setSelectedKey(undefined) }}
      />

      {/* 主内容区独立滚动，避免整页滚动与横向溢出 */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto w-full max-w-6xl px-2.5 py-3 sm:px-4">
          <form className="mb-4 flex gap-2" role="search" onSubmit={(event) => {
            event.preventDefault()
            setQuery(normalize(input))
            setSelectedKey(undefined)
          }}>
            <input type="search" aria-label="搜索书名" placeholder="搜索书名" value={input}
              onChange={(event) => setInput(event.target.value)}
              className="min-w-0 flex-1 rounded border border-[#d9d2c0] bg-white px-3 py-2 text-sm sm:max-w-sm" />
            <button type="submit" className="rounded bg-[#123b31] px-3 py-2 text-sm text-white">搜索</button>
          </form>

          {selected ? (
            <article className="rounded-lg border border-[#e2dccd] bg-white p-4 sm:p-6">
              {query && (
                <button type="button" className="mb-3 text-sm text-[#123b31] underline"
                  onClick={() => setSelectedKey(undefined)}>返回搜索结果</button>
              )}
              <h2 className="break-words text-2xl font-semibold text-[#123b31]">{selected.title}</h2>
              <p className="mt-1 text-sm text-slate-700">{selected.author} 著</p>
              <p className="mt-2 text-sm text-slate-600">
                {selected.statusLabel} · {formatWordCount(selected.wordCount)}
                {selected.chapterCount !== undefined && ` · ${selected.chapterCount} 章`}
                {selected.lastUpdatedDay !== undefined && ` · 最近更新第 ${selected.lastUpdatedDay} 天`}
              </p>
              <section className="mt-6 border-t border-[#e2dccd] pt-4">
                <h3 className="font-semibold text-[#123b31]">作品简介</h3>
                <p className="mt-2 whitespace-pre-wrap break-words text-sm">{selected.synopsis || '作者暂未填写简介。'}</p>
              </section>
              <section className="mt-6 border-t border-[#e2dccd] pt-4">
                <h3 className="font-semibold text-[#123b31]">书友讨论</h3>
                <p className="mt-2 text-sm text-slate-600">暂无书评。</p>
              </section>
            </article>
          ) : query ? (
            <section aria-label="搜索结果">
              <h2 className="mb-2 text-base font-semibold text-[#123b31]">搜索结果</h2>
              {matches.length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {matches.map((book) => <BookCard key={book.key} book={book} onOpen={() => setSelectedKey(book.key)} />)}
                </div>
              ) : <p className="text-sm text-slate-600">未找到相关作品。</p>}
            </section>
          ) : (
            <ZhongdianHomePage books={books} leaderboards={siteLeaderboards} onOpenBook={setSelectedKey} />
          )}
        </div>
      </div>
    </div>
  )
}