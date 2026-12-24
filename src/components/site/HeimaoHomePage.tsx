// S5-A：黑猫文库正式首页（书库档案形态）
//
// 黑猫由早期互联网同好论坛发展而来，体量小、商业化不顺、长篇生态萎缩：
// 版面按书目与档案条目组织，左侧是传统分类导航，右侧依次是近期连载、
// 站内真实榜单与全部公开作品书库；不使用营销式大卡片与促销标签。
//
// 数据口径：
// - 传统分类：十类已实装入口按固定历史顺序排列，中短篇小说与散文杂谈
//   属于形式 / 社区维度，本轮不建入口；
// - 近期连载：只认存档里真实存在的最近更新日；没有可核实的更新时间时，
//   退回站内新书榜这一既有可验证的发现机制，并如实说明，不伪造更新时间；
// - 站内榜单：沿用引擎给出的真实榜单条目与原始名次，不重排、不编造；
// - 全部公开作品：本站真实公开作品（含符合公开条件的未签约连载），
//   未分类作品只在这里出现，不按书名或字数推测分类。
//
// 本组件只读展示数据：不消耗行动、不写存档、不触发结算。

import { useState } from 'react'
import { getSiteCategoryName } from '../../data/siteCategories'
import {
  SITE_BOARD_TITLES,
  coverInitial,
  coverStyleFor,
  formatWordCount,
} from './siteData'
import type { CoverTone, SiteBook, SiteRankItem } from './siteData'
import type { SiteCategoryShelf } from './siteCategoryView'
import type { BoardType, NovelPlatformId } from '../../types/platform'

const INK = '#2c2a28'
const MUTED = '#6f6a62'
const PAPER = '#f2f0ea'
const RULE = '#cfcbc1'
const ACCENT = '#7b3f3f'

interface HeimaoHomePageProps {
  platformId: NovelPlatformId
  /** 本站公开作品（含符合公开条件的未签约连载） */
  books: SiteBook[]
  /** 十类已实装分类的真实分组 */
  categories: SiteCategoryShelf[]
  /** 新书榜真实条目（近期连载的退路） */
  newBooks: SiteRankItem[]
  /** 阅读热度榜真实条目 */
  reading: SiteRankItem[]
  coverTones: readonly CoverTone[]
  onOpenBook: (key: string) => void
}

export default function HeimaoHomePage({
  platformId,
  books,
  categories,
  newBooks,
  reading,
  coverTones,
  onOpenBook,
}: HeimaoHomePageProps) {
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const activeShelf = categories.find((category) => category.id === activeCategory)
  const libraryBooks = activeShelf ? activeShelf.books : books

  const categoryNameOf = (book: SiteBook): string | undefined =>
    book.categoryId === undefined
      ? undefined
      : getSiteCategoryName(platformId, book.categoryId)

  // 近期连载：只认存档里真实的最近更新日（当前只有玩家本站作品带该字段）
  const recentUpdates = books
    .filter((book) => book.lastUpdatedDay !== undefined)
    .sort((a, b) => (b.lastUpdatedDay ?? 0) - (a.lastUpdatedDay ?? 0))
    .slice(0, 8)
  const recentFromBoards = recentUpdates.length === 0
  const recentFromNewBooks = recentUpdates.length === 0 ? newBooks.slice(0, 8) : []

  const openButton = (key: string, title: string) => (
    <button
      type="button"
      onClick={() => onOpenBook(key)}
      className="min-w-0 truncate text-left hover:underline"
    >
      《{title}》
    </button>
  )

  const boardRow = (item: SiteRankItem) => (
    <li
      key={item.key}
      data-testid="site-rank-row"
      data-rank={item.rank}
      className="flex min-w-0 items-baseline gap-2 py-[3px] text-[11px]"
    >
      <span className="w-3.5 shrink-0 text-right font-serif text-[10px]" style={{ color: MUTED }}>
        {item.rank}
      </span>
      <span className="min-w-0 flex-1 truncate" style={{ color: INK }} title={item.title}>
        {item.bookKey ? (
          <button
            type="button"
            onClick={() => onOpenBook(item.bookKey as string)}
            className="truncate text-left hover:underline"
          >
            {item.title}
          </button>
        ) : item.title}
      </span>
      {item.isMine && (
        <span className="shrink-0 border px-1 text-[9px]" style={{ borderColor: RULE, color: ACCENT }}>
          我的
        </span>
      )}
      <span
        className="w-16 shrink-0 truncate text-right text-[10px]"
        style={{ color: MUTED }}
        title={item.author}
      >
        {item.author}
      </span>
    </li>
  )

  const bookRow = (book: SiteBook, index: number) => (
    <li
      key={book.key}
      data-testid="heimao-book-row"
      data-key={book.key}
      className="flex min-w-0 items-center gap-2 border-b px-1 py-1.5 text-[11px] last:border-b-0"
      style={{ borderColor: '#e0dcd2' }}
    >
      <span className="w-5 shrink-0 text-right font-serif text-[10px]" style={{ color: MUTED }}>
        {index + 1}
      </span>
      <span
        aria-hidden="true"
        style={coverStyleFor(book.key, coverTones)}
        className="flex h-8 w-6 shrink-0 items-center justify-center rounded-[2px] font-serif text-[9px] leading-none text-[#efece4]"
      >
        {coverInitial(book.title)}
      </span>
      <span className="min-w-0 flex-1" style={{ color: INK }}>
        <span className="block truncate">{openButton(book.key, book.title)}</span>
        <span className="block truncate text-[10px]" style={{ color: MUTED }}>
          {book.author} · {categoryNameOf(book) ?? '未分类'} · {book.statusLabel}
        </span>
      </span>
      <span className="w-16 shrink-0 text-right text-[10px]" style={{ color: MUTED }}>
        {formatWordCount(book.wordCount)}
      </span>
      <span className="hidden w-12 shrink-0 text-right text-[10px] sm:block" style={{ color: MUTED }}>
        {book.chapterCount === undefined ? '—' : `${book.chapterCount} 章`}
      </span>
    </li>
  )

  const sectionHead = (title: string, note: string) => (
    <div
      className="flex flex-wrap items-baseline justify-between gap-1 border-b-2 pb-1"
      style={{ borderColor: RULE }}
    >
      <h2 className="font-serif text-sm font-semibold tracking-wide" style={{ color: ACCENT }}>
        {title}
      </h2>
      <span className="text-[10px]" style={{ color: MUTED }}>{note}</span>
    </div>
  )

  return (
    <div className="flex flex-col gap-3.5" style={{ color: INK }}>
      {/* 刊头：论坛公告式的一行标题，不做促销头图 */}
      <header
        data-testid="heimao-masthead"
        className="border-2 px-3 py-2"
        style={{ borderColor: RULE, backgroundColor: PAPER }}
      >
        <div className="flex flex-wrap items-baseline gap-x-2">
          <h2 className="font-serif text-lg font-semibold tracking-wide" style={{ color: ACCENT }}>
            黑猫文库 · 书库
          </h2>
          <span className="text-[10px]" style={{ color: MUTED }}>HEIMAO LIBRARY</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed" style={{ color: MUTED }}>
          本站起于同好论坛，如今还在更的书不多。公开作品 {books.length} 本，分类沿用建站时的老规矩。
        </p>
      </header>

      <div className="flex flex-col gap-4 sm:grid sm:grid-cols-[11.5rem_1fr] sm:items-start sm:gap-5">
        {/* 传统分类导航 */}
        <section
          id="site-categories"
          data-testid="heimao-categories"
          aria-labelledby="heimao-categories-heading"
          className="border p-2.5"
          style={{ borderColor: RULE, backgroundColor: PAPER }}
        >
          <h2
            id="heimao-categories-heading"
            className="border-b pb-1 font-serif text-xs font-semibold tracking-wide"
            style={{ borderColor: RULE, color: ACCENT }}
          >
            传统分类
          </h2>
          <ul className="mt-1 divide-y" style={{ borderColor: '#e0dcd2' }}>
            <li>
              <button
                type="button"
                data-testid="heimao-category"
                data-category="all"
                data-count={books.length}
                aria-pressed={activeCategory === 'all'}
                onClick={() => setActiveCategory('all')}
                className="flex w-full items-baseline justify-between gap-2 py-1 text-left text-[11px]"
                style={{ color: activeCategory === 'all' ? ACCENT : INK }}
              >
                <span className={activeCategory === 'all' ? 'font-semibold' : ''}>全部公开作品</span>
                <span className="text-[10px]" style={{ color: MUTED }}>{books.length}</span>
              </button>
            </li>
            {categories.map((category, index) => (
              <li key={category.id}>
                <button
                  type="button"
                  data-testid="heimao-category"
                  data-category={category.id}
                  data-count={category.books.length}
                  aria-pressed={activeCategory === category.id}
                  onClick={() => setActiveCategory(category.id)}
                  className="flex w-full items-baseline justify-between gap-2 py-1 text-left text-[11px]"
                  style={{ color: activeCategory === category.id ? ACCENT : INK }}
                >
                  <span className={activeCategory === category.id ? 'font-semibold' : ''}>
                    <span className="mr-1 font-serif text-[10px]" style={{ color: MUTED }}>
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {category.name}
                  </span>
                  <span className="text-[10px]" style={{ color: MUTED }}>{category.books.length}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-1.5 border-t pt-1.5 text-[10px] leading-relaxed" style={{ borderColor: '#e0dcd2', color: MUTED }}>
            中短篇小说与散文杂谈两类入口暂未开放，站内不设空栏目。
          </p>
        </section>

        <div className="flex min-w-0 flex-col gap-4">
          {/* 近期连载 */}
          <section
            id="site-recent"
            data-testid="heimao-recent"
            data-source={recentFromBoards ? 'new-books' : 'last-updated'}
            aria-labelledby="heimao-recent-heading"
          >
            <h2 id="heimao-recent-heading" className="sr-only">近期连载</h2>
            {sectionHead(
              '近期连载',
              recentFromBoards ? '按站内新书榜（无可靠更新时间）' : '按存档记录的最近更新日',
            )}
            {recentFromBoards ? (
              recentFromNewBooks.length === 0 ? (
                <p
                  className="border border-dashed p-3 text-center text-[11px]"
                  style={{ borderColor: RULE, color: MUTED }}
                >
                  站内暂无连载体量的新书。
                </p>
              ) : (
                <>
                  <ol className="mt-1 divide-y" style={{ borderColor: '#e0dcd2' }}>{recentFromNewBooks.map(boardRow)}</ol>
                  <p data-testid="heimao-recent-note" className="mt-1 text-[10px] leading-relaxed" style={{ color: MUTED }}>
                    存档里没有可核实的更新时间，这里退回站内新书榜的原始名次，不编造「今日更新」。
                  </p>
                </>
              )
            ) : (
              <ul className="mt-1 divide-y" style={{ borderColor: '#e0dcd2' }}>
                {recentUpdates.map((book) => (
                  <li key={book.key} className="flex min-w-0 items-baseline gap-2 py-1 text-[11px]">
                    <span className="min-w-0 flex-1 truncate">{openButton(book.key, book.title)}</span>
                    <span className="w-16 shrink-0 truncate text-right text-[10px]" style={{ color: MUTED }}>
                      {book.author}
                    </span>
                    <span className="shrink-0 text-[10px]" style={{ color: MUTED }}>
                      第 {book.lastUpdatedDay} 天更新
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* 站内真实榜单 */}
          <section
            id="site-boards"
            data-testid="heimao-boards"
            aria-labelledby="heimao-boards-heading"
          >
            <h2 id="heimao-boards-heading" className="sr-only">站内榜单</h2>
            {sectionHead('站内榜单', '保留引擎原始名次')}
            <div className="mt-1 grid gap-3 sm:grid-cols-2">
              {([
                { boardType: 'READING' as BoardType, items: reading },
                { boardType: 'NEW_BOOK' as BoardType, items: newBooks },
              ]).map((board) => (
                <div
                  key={board.boardType}
                  data-testid="heimao-board"
                  data-board={board.boardType}
                  className="border px-2.5 py-2"
                  style={{ borderColor: RULE, backgroundColor: PAPER }}
                >
                  <h3 className="border-b pb-1 font-serif text-[11px] font-semibold" style={{ borderColor: '#e0dcd2', color: ACCENT }}>
                    {SITE_BOARD_TITLES[board.boardType]}
                  </h3>
                  {board.items.length === 0 ? (
                    <p className="py-1 text-[10px]" style={{ color: MUTED }}>榜单暂未更新。</p>
                  ) : (
                    <ol className="mt-0.5">{board.items.slice(0, 6).map(boardRow)}</ol>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* 全部公开作品书库 */}
          <section
            id="site-library"
            data-testid="heimao-library"
            aria-labelledby="heimao-library-heading"
          >
            <h2 id="heimao-library-heading" className="sr-only">全部公开作品</h2>
            {sectionHead(
              activeShelf ? `书库 · ${activeShelf.name}` : '书库 · 全部公开作品',
              `共 ${libraryBooks.length} 本`,
            )}
            {libraryBooks.length > 0 ? (
              <ul className="mt-1 border" style={{ borderColor: RULE, backgroundColor: PAPER }}>
                {libraryBooks.map(bookRow)}
              </ul>
            ) : (
              <p
                className="mt-1 border border-dashed p-4 text-center text-[11px]"
                style={{ borderColor: RULE, color: MUTED }}
              >
                {activeShelf ? '该分类暂无公开作品。' : '本站暂未公开作品。'}
              </p>
            )}
            <p className="mt-1 text-[10px] leading-relaxed" style={{ color: MUTED }}>
              没有可靠题材信息的作品只列在「全部公开作品」里，站点不按书名或字数猜分类。
            </p>
          </section>
        </div>
      </div>
    </div>
  )
}