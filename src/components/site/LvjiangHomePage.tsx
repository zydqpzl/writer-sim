// S4-A：南窗文学城正式首页（文学社区形态）
//
// 数据口径：
// - 作品精选：只取本站真实推荐榜条目，能关联到公开作品才展示；
//   展示书名、署名、简介与分类，不编造编辑评价、推荐理由或热度数字；
// - 主题阅读：五个真实题材分类，按作品自身保存的分类 ID 归入；
// - 近期更新：只用存档里真实存在的最近更新日；没有可核实的更新时间时，
//   退回站内新书榜这一既有可验证的发现机制，并如实说明，不伪造更新时间；
// - 作品榜单：沿用推荐榜与阅读热度榜，保留引擎给出的原始排名；
//   站内尚无真实评分与口碑计算，因此不设「口碑榜 / 评分榜」；
// - 全部作品：本站公开作品（含符合公开条件的未签约连载），未分类作品只在这里出现。
//
// 本组件只读展示数据：不消耗行动、不写存档、不触发结算。

import { useState } from 'react'
import BookCard from './BookCard'
import { getSiteCategoryName } from '../../data/siteCategories'
import { coverInitial, coverStyleFor, formatWordCount } from './siteData'
import type { CoverTone, SiteBook, SiteRankItem } from './siteData'
import type { SiteCategoryShelf } from './siteCategoryView'
import type { NovelPlatformId } from '../../types/platform'

const INK = '#3b3a36'
const MUTED = '#7d7a70'
const PAPER = '#fbf9f4'

interface LvjiangHomePageProps {
  platformId: NovelPlatformId
  /** 本站公开作品（含符合公开条件的未签约连载） */
  books: SiteBook[]
  /** 五个题材分类的真实分组 */
  categories: SiteCategoryShelf[]
  /** 推荐榜真实条目 */
  featured: SiteRankItem[]
  /** 新书榜真实条目（近期更新的退路） */
  newBooks: SiteRankItem[]
  /** 阅读热度榜真实条目 */
  reading: SiteRankItem[]
  coverTones: readonly CoverTone[]
  onOpenBook: (key: string) => void
}

export default function LvjiangHomePage({
  platformId,
  books,
  categories,
  featured,
  newBooks,
  reading,
  coverTones,
  onOpenBook,
}: LvjiangHomePageProps) {
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const accent = '#4b5a72'
  const bookByKey = new Map(books.map((book) => [book.key, book]))
  const activeShelf = categories.find((category) => category.id === activeCategory)
  const catalogBooks = activeShelf ? activeShelf.books : books

  const resolve = (item: SiteRankItem): SiteBook | undefined =>
    item.bookKey ? bookByKey.get(item.bookKey) : undefined

  const featuredBooks = featured
    .map((item) => ({ item, book: resolve(item) }))
    .filter((entry): entry is { item: SiteRankItem; book: SiteBook } => !!entry.book)
    .slice(0, 5)
  const [lead, ...restFeatured] = featuredBooks

  // 近期更新：只认存档里真实的最近更新日（当前只有玩家本站作品带该字段）
  const recentUpdates = books
    .filter((book) => book.lastUpdatedDay !== undefined)
    .sort((a, b) => (b.lastUpdatedDay ?? 0) - (a.lastUpdatedDay ?? 0))
    .slice(0, 6)
  const recentFromBoards = recentUpdates.length === 0

  const categoryNameOf = (book: SiteBook): string | undefined =>
    book.categoryId === undefined
      ? undefined
      : getSiteCategoryName(platformId, book.categoryId)

  const sectionHead = (title: string, note: string) => (
    <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-1 border-b border-[#e4dfd3] pb-1.5">
      <h2 className="font-serif text-base font-semibold tracking-wide" style={{ color: accent }}>
        {title}
      </h2>
      <span className="text-[10px]" style={{ color: MUTED }}>{note}</span>
    </div>
  )

  const rankRow = (item: SiteRankItem) => (
    <li
      key={item.key}
      data-testid="site-rank-row"
      data-rank={item.rank}
      className="flex min-w-0 items-center gap-2 py-1.5 text-xs"
    >
      <span className="w-4 shrink-0 text-center font-serif text-[10px]" style={{ color: MUTED }}>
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
        <span className="shrink-0 rounded-sm border border-[#c9c2b2] px-1 text-[9px]" style={{ color: accent }}>
          我的
        </span>
      )}
      <span
        className="w-[4.5rem] shrink-0 truncate text-right text-[10px]"
        style={{ color: MUTED }}
        title={item.author}
      >
        {item.author}
      </span>
    </li>
  )

  return (
    <div className="flex flex-col gap-4 sm:gap-5" style={{ color: INK }}>
      {/* 刊头：阅读社区气息，不做促销式头图 */}
      <header
        data-testid="lvjiang-masthead"
        className="border-b-2 border-[#c9c2b2] pb-3"
      >
        <p className="text-[10px] uppercase tracking-[0.32em]" style={{ color: MUTED }}>
          Nanchuang Literature
        </p>
        <h2 className="mt-1 font-serif text-xl font-semibold tracking-wide sm:text-2xl" style={{ color: accent }}>
          南窗 · 本期公开作品
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed" style={{ color: MUTED }}>
          本站公开作品 {books.length} 本 · 人物、情感与长情读者，是从这里开始被记住的
        </p>
      </header>

      {/* 作品精选：真实推荐榜条目 + 真实简介与分类 */}
      <section id="site-featured" data-testid="lvjiang-featured" aria-labelledby="lvjiang-featured-heading">
        <h2 id="lvjiang-featured-heading" className="sr-only">作品精选</h2>
        {sectionHead('作品精选', '按站内推荐榜')}
        {featuredBooks.length === 0 ? (
          <p className="border border-dashed border-[#d9d4c7] bg-white/60 p-4 text-center text-sm" style={{ color: MUTED }}>
            站内暂无推荐作品。
          </p>
        ) : (
          <div className="flex flex-col gap-3 sm:flex-row">
            {lead && (
              <article
                data-testid="lvjiang-featured-lead"
                className="flex min-w-0 gap-3 border border-[#c9c2b2] p-3 sm:w-[46%] sm:p-4"
                style={{ backgroundColor: PAPER }}
              >
                <div
                  aria-hidden="true"
                  style={coverStyleFor(lead.book.key, coverTones)}
                  className="flex aspect-[2/3] w-16 shrink-0 items-center justify-center rounded-sm border border-black/10 font-serif text-lg text-[#f4f1ea] shadow-sm"
                >
                  {coverInitial(lead.book.title)}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px]" style={{ color: MUTED }}>
                    推荐榜第 {lead.item.rank} 位
                  </p>
                  <h3 className="mt-0.5 break-words font-serif text-lg font-semibold leading-snug" style={{ color: accent }}>
                    <button
                      type="button"
                      onClick={() => onOpenBook(lead.book.key)}
                      className="text-left hover:underline"
                    >
                      {lead.book.title}
                    </button>
                  </h3>
                  <p className="mt-0.5 break-words text-[11px]" style={{ color: MUTED }}>
                    {lead.book.author}
                    {categoryNameOf(lead.book) && ` · ${categoryNameOf(lead.book)}`}
                    {' · '}
                    {formatWordCount(lead.book.wordCount)}
                  </p>
                  <p className="mt-1.5 line-clamp-4 whitespace-pre-wrap break-words text-xs leading-relaxed">
                    {lead.book.synopsis ?? '作者暂未填写简介。'}
                  </p>
                </div>
              </article>
            )}
            {restFeatured.length > 0 && (
              <ul className="flex-1 divide-y divide-[#e4dfd3]">
                {restFeatured.map(({ item, book }) => (
                  <li key={item.key} className="py-2 text-xs">
                    <div className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-serif text-sm font-medium" style={{ color: accent }}>
                        <button type="button" onClick={() => onOpenBook(book.key)} className="text-left hover:underline">
                          {book.title}
                        </button>
                      </span>
                      <span className="text-[10px]" style={{ color: MUTED }}>
                        {book.author}
                        {categoryNameOf(book) && ` · ${categoryNameOf(book)}`}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words leading-relaxed" style={{ color: INK }}>
                      {book.synopsis ?? '作者暂未填写简介。'}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* 主题阅读：五个真实题材分类 */}
      <section id="site-themes" data-testid="lvjiang-themes" aria-labelledby="lvjiang-themes-heading">
        <h2 id="lvjiang-themes-heading" className="sr-only">主题阅读</h2>
        {sectionHead('主题阅读', '按作品所属题材')}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {categories.map((category) => (
            <div
              key={category.id}
              data-testid="lvjiang-theme"
              data-category={category.id}
              data-count={category.books.length}
              className="border border-[#ddd8cc] p-3"
              style={{ backgroundColor: PAPER }}
            >
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-serif text-sm font-semibold" style={{ color: accent }}>
                  {category.name}
                </h3>
                <span className="text-[10px]" style={{ color: MUTED }}>
                  {category.books.length} 本
                </span>
              </div>
              {category.books.length === 0 ? (
                <p className="mt-1.5 text-[11px]" style={{ color: MUTED }}>暂无公开作品。</p>
              ) : (
                <ul className="mt-1.5 flex flex-col gap-1">
                  {category.books.slice(0, 3).map((book) => (
                    <li key={book.key} className="min-w-0 truncate text-[11px]">
                      <button
                        type="button"
                        onClick={() => onOpenBook(book.key)}
                        className="truncate text-left hover:underline"
                      >
                        《{book.title}》
                      </button>
                      <span className="ml-1" style={{ color: MUTED }}>{book.author}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
        <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: MUTED }}>
          分类按作品所属题材归入；中短篇与书评专栏属于另一套维度，暂未开放入口。
        </p>
      </section>

      {/* 近期更新：真实更新时间优先，否则退回新书榜 */}
      <section
        id="site-recent"
        data-testid="lvjiang-recent"
        data-source={recentFromBoards ? 'new-books' : 'last-updated'}
        aria-labelledby="lvjiang-recent-heading"
      >
        <h2 id="lvjiang-recent-heading" className="sr-only">近期更新</h2>
        {sectionHead('近期更新', recentFromBoards ? '按站内新书榜' : '按保存的最近更新日')}
        {recentFromBoards ? (
          <>
            <p className="mb-1 text-[11px] leading-relaxed" style={{ color: MUTED }}>
              站内暂无可核实的作品更新时间，以下按新书榜展示近期公开的作品。
            </p>
            {newBooks.length === 0 ? (
              <p className="border border-dashed border-[#d9d4c7] bg-white/60 p-4 text-center text-sm" style={{ color: MUTED }}>
                暂无近期作品。
              </p>
            ) : (
              <ol className="divide-y divide-[#e4dfd3]">{newBooks.slice(0, 6).map(rankRow)}</ol>
            )}
          </>
        ) : (
          <ul className="divide-y divide-[#e4dfd3]">
            {recentUpdates.map((book) => (
              <li key={book.key} className="flex min-w-0 items-center gap-2 py-1.5 text-xs">
                <span className="min-w-0 flex-1 truncate" title={book.title}>
                  <button
                    type="button"
                    onClick={() => onOpenBook(book.key)}
                    className="font-serif hover:underline"
                    style={{ color: accent }}
                  >
                    {book.title}
                  </button>
                  <span className="ml-1.5" style={{ color: MUTED }}>{book.author}</span>
                </span>
                <span className="shrink-0 text-[10px]" style={{ color: MUTED }}>
                  第 {book.lastUpdatedDay} 天更新
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* 作品榜单：保留引擎原始排名 */}
      <section id="site-boards" data-testid="lvjiang-boards" aria-labelledby="lvjiang-boards-heading">
        <h2 id="lvjiang-boards-heading" className="sr-only">作品榜单</h2>
        {sectionHead('作品榜单', '保留站内原始排名')}
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { boardType: 'RECOMMEND', title: '推荐榜', items: featured },
            { boardType: 'READING', title: '阅读热度榜', items: reading },
          ].map((board) => (
            <div
              key={board.boardType}
              data-testid="lvjiang-board"
              data-board={board.boardType}
              className="border border-[#ddd8cc] p-3"
              style={{ backgroundColor: PAPER }}
            >
              <h3 className="mb-1 font-serif text-sm font-semibold" style={{ color: accent }}>
                {board.title}
              </h3>
              {board.items.length === 0 ? (
                <p className="text-[11px]" style={{ color: MUTED }}>榜单暂未更新。</p>
              ) : (
                <ol className="divide-y divide-[#e4dfd3]">{board.items.slice(0, 8).map(rankRow)}</ol>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* 全部作品 */}
      <section id="site-catalog" data-testid="lvjiang-catalog" aria-labelledby="lvjiang-catalog-heading">
        <h2 id="lvjiang-catalog-heading" className="sr-only">全部作品</h2>
        {sectionHead(
          activeShelf ? `全部作品 · ${activeShelf.name}` : '全部作品',
          `共 ${catalogBooks.length} 本`,
        )}
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {[{ id: 'all', name: '全部' }, ...categories].map((category) => (
            <button
              key={category.id}
              type="button"
              data-testid="lvjiang-category"
              data-category={category.id}
              aria-pressed={activeCategory === category.id}
              onClick={() => setActiveCategory(category.id)}
              className="rounded-sm border px-2.5 py-1 text-[11px] transition-colors"
              style={
                activeCategory === category.id
                  ? { backgroundColor: accent, borderColor: accent, color: '#f4f1ea' }
                  : { backgroundColor: 'transparent', borderColor: '#c9c2b2', color: accent }
              }
            >
              {category.name}
            </button>
          ))}
        </div>
        {catalogBooks.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {catalogBooks.map((book) => (
              <BookCard
                key={book.key}
                book={book}
                coverTones={coverTones}
                onOpen={() => onOpenBook(book.key)}
              />
            ))}
          </div>
        ) : (
          <p className="border border-dashed border-[#d9d4c7] bg-white/60 p-4 text-center text-sm" style={{ color: MUTED }}>
            {activeShelf ? '该分类暂无公开作品。' : '本站暂未公开作品。'}
          </p>
        )}
        <p className="mt-1.5 text-[10px] leading-relaxed" style={{ color: MUTED }}>
          暂未归类的作品只出现在「全部」里，站点不按书名或字数推测题材。
        </p>
      </section>
    </div>
  )
}