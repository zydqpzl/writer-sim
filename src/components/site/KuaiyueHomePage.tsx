// S3-A：松果小说正式首页（推荐流形态）
//
// 数据口径：
// - 热门推荐 / 新书发现 / 阅读热度榜：只用能对应到「已取得商业分发资格作品」的真实榜单条目，
//   保留引擎给出的排名与顺序，不重排、不重算、不伪造分数与阅读量；
// - 全部公开作品：公开书库，包含符合公开条件的未签约免费连载；
// - 分类：优先按作品自身保存的分类 ID；玩家作品按真实题材映射；
//   无可靠分类的旧作品只进入全部作品与真实榜单，不按书名猜测。
//
// 栏目没有足够数据时缩减数量并给出自然空状态，不用重复作品填满界面。

import { useState } from 'react'
import BookCard from './BookCard'
import type { KuaiyueCategoryShelf } from './kuaiyueCategories'
import { coverInitial, coverStyleFor, formatWordCount } from './siteData'
import type { CoverTone, SiteBook, SiteRankItem } from './siteData'

interface KuaiyueHomePageProps {
  /** 公开书库（已上架作品 + 符合公开条件的免费连载） */
  books: SiteBook[]
  categories: KuaiyueCategoryShelf[]
  recommend: SiteRankItem[]
  newBooks: SiteRankItem[]
  reading: SiteRankItem[]
  coverTones: readonly CoverTone[]
  onOpenBook: (key: string) => void
}

export default function KuaiyueHomePage({
  books,
  categories,
  recommend,
  newBooks,
  reading,
  coverTones,
  onOpenBook,
}: KuaiyueHomePageProps) {
  const [activeCategory, setActiveCategory] = useState<string>('all')
  const bookByKey = new Map(books.map((book) => [book.key, book]))
  const activeShelf = categories.find((category) => category.id === activeCategory)
  const catalogBooks = activeShelf ? activeShelf.books : books

  const featuredItem = recommend[0]?.bookKey ? recommend[0] : undefined
  const featuredBook = featuredItem?.bookKey
    ? bookByKey.get(featuredItem.bookKey)
    : undefined
  const restRecommend = featuredItem
    ? recommend.filter((item) => item.key !== featuredItem.key)
    : recommend

  const renderGrid = (items: SiteRankItem[], limit: number) => {
    const shown = items.slice(0, limit)
    const resolved = shown.filter((item) => item.bookKey && bookByKey.has(item.bookKey))
    if (resolved.length === 0) return null
    return (
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {resolved.map((item) => {
          const book = bookByKey.get(item.bookKey as string) as SiteBook
          return (
            <BookCard
              key={item.key}
              book={book}
              coverTones={coverTones}
              onOpen={() => onOpenBook(book.key)}
            />
          )
        })}
      </div>
    )
  }

  // 无法关联到公开作品的条目只展示榜单原有标题与署名，不做链接、不替换数据
  const unresolved = (items: SiteRankItem[]) =>
    items.filter((item) => !item.bookKey || !bookByKey.has(item.bookKey))

  return (
    <div className="flex flex-col gap-4 sm:gap-5">
      <section
        aria-label="松果小说公开数据概览"
        className="rounded-2xl border border-[#fed7aa] bg-gradient-to-br from-[#fff4e6] via-[#ffeddb] to-[#ffdcb8] px-4 py-3.5 sm:px-5"
      >
        <h2 className="text-lg font-semibold text-[#9a3412]">今天读点什么</h2>
        <p className="mt-1 text-xs leading-relaxed text-[#7c2d12]/85">
          本站公开作品 {books.length} 本 · 免费阅读，广告分成支持作者
        </p>
      </section>

      <section
        id="site-recommend"
        data-testid="kuaiyue-recommend"
        aria-labelledby="kuaiyue-recommend-heading"
        className="rounded-2xl border border-[#ffe3c9] bg-white p-3.5 sm:p-4"
      >
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1">
          <h2 id="kuaiyue-recommend-heading" className="text-base font-semibold text-[#9a3412]">
            热门推荐
          </h2>
          <span className="text-[10px] text-[#a16207]">按站内推荐榜排序</span>
        </div>
        {recommend.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#fed7aa] bg-[#fffaf3] p-4 text-center text-sm text-[#9a3412]/80">
            暂无推荐作品。
          </p>
        ) : (
          <div className="flex flex-col gap-2.5">
            {featuredBook && (
              <article
                data-testid="kuaiyue-featured"
                className="flex items-center gap-4 rounded-xl bg-gradient-to-r from-[#f97316] to-[#c2410c] p-3.5 text-white sm:p-4"
              >
                <div
                  aria-hidden="true"
                  style={coverStyleFor(featuredBook.key, coverTones)}
                  className="flex aspect-[2/3] w-14 shrink-0 items-center justify-center rounded border border-white/40 text-lg shadow-md sm:w-20 sm:text-xl"
                >
                  {coverInitial(featuredBook.title)}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] tracking-wide text-white/80">
                    推荐榜第 {featuredItem?.rank} 位
                  </p>
                  <h3 className="mt-0.5 break-words text-lg font-semibold leading-tight sm:text-xl">
                    <button
                      type="button"
                      onClick={() => onOpenBook(featuredBook.key)}
                      className="text-left hover:underline"
                    >
                      {featuredBook.title}
                    </button>
                  </h3>
                  <p className="mt-1 break-words text-xs text-white/90">
                    {featuredBook.author} · {featuredBook.statusLabel} ·{' '}
                    {formatWordCount(featuredBook.wordCount)}
                  </p>
                </div>
              </article>
            )}
            {(renderGrid(restRecommend, 4) ?? (
              <p className="text-xs text-[#9a3412]/70">暂无可展示的推荐作品。</p>
            ))}
          </div>
        )}
      </section>

      <section
        id="site-new-books"
        data-testid="kuaiyue-new-books"
        aria-labelledby="kuaiyue-new-heading"
        className="rounded-2xl border border-[#ffe3c9] bg-white p-3.5 sm:p-4"
      >
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-1">
          <h2 id="kuaiyue-new-heading" className="text-base font-semibold text-[#9a3412]">
            新书发现
          </h2>
          <span className="text-[10px] text-[#a16207]">按站内新书榜排序</span>
        </div>
        {newBooks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#fed7aa] bg-[#fffaf3] p-4 text-center text-sm text-[#9a3412]/80">
            暂无新书上榜。
          </p>
        ) : (
          <>
            {renderGrid(newBooks, 3)}
            {unresolved(newBooks).length > 0 && (
              <p className="mt-2 text-[11px] leading-relaxed text-[#9a3412]/70">
                另有 {unresolved(newBooks).length} 条新书榜记录暂无可关联的公开作品。
              </p>
            )}
          </>
        )}
      </section>

      <section
        id="site-reading"
        data-testid="kuaiyue-reading"
        aria-labelledby="kuaiyue-reading-heading"
        className="rounded-2xl border border-[#ffe3c9] bg-white p-3.5 sm:p-4"
      >
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
          <h2 id="kuaiyue-reading-heading" className="text-base font-semibold text-[#9a3412]">
            阅读热度榜
          </h2>
          <span className="text-[10px] text-[#a16207]">保留站内原始排名</span>
        </div>
        {reading.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#fed7aa] bg-[#fffaf3] p-4 text-center text-sm text-[#9a3412]/80">
            榜单暂未更新。
          </p>
        ) : (
          <ol className="mt-1 divide-y divide-[#fde8d3]">
            {reading.slice(0, 10).map((item) => (
              <li
                key={item.key}
                data-testid="site-rank-row"
                data-rank={item.rank}
                className="flex min-w-0 items-center gap-2 py-1.5 text-xs"
              >
                <span
                  className={[
                    'w-4 shrink-0 text-center text-[10px] font-semibold',
                    item.rank <= 3 ? 'text-[#c2410c]' : 'text-slate-400',
                  ].join(' ')}
                >
                  {item.rank}
                </span>
                <span className="min-w-0 flex-1 truncate text-slate-700" title={item.title}>
                  {item.bookKey ? (
                    <button
                      type="button"
                      onClick={() => onOpenBook(item.bookKey as string)}
                      className="truncate text-left hover:underline"
                    >
                      {item.title}
                    </button>
                  ) : (
                    item.title
                  )}
                </span>
                {item.isMine && (
                  <span className="shrink-0 rounded bg-[#c2410c] px-1 py-0.5 text-[9px] text-white">
                    我的
                  </span>
                )}
                <span
                  className="w-[4.5rem] shrink-0 truncate text-right text-[10px] text-slate-400"
                  title={item.author}
                >
                  {item.author}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section
        id="site-categories"
        aria-labelledby="kuaiyue-categories-heading"
        className="rounded-2xl border border-[#ffe3c9] bg-white p-3.5 sm:p-4"
      >
        <h2 id="kuaiyue-categories-heading" className="mb-2 text-base font-semibold text-[#9a3412]">
          分类书库
        </h2>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            data-testid="kuaiyue-category"
            data-category="all"
            aria-pressed={activeCategory === 'all'}
            onClick={() => setActiveCategory('all')}
            className={[
              'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
              activeCategory === 'all'
                ? 'bg-[#c2410c] text-white'
                : 'bg-[#fff1e3] text-[#9a3412] hover:bg-[#ffe4cc]',
            ].join(' ')}
          >
            全部
          </button>
          {categories.map((category) => (
            <button
              key={category.id}
              type="button"
              data-testid="kuaiyue-category"
              data-category={category.id}
              aria-pressed={activeCategory === category.id}
              onClick={() => setActiveCategory(category.id)}
              className={[
                'rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors',
                activeCategory === category.id
                  ? 'bg-[#c2410c] text-white'
                  : 'bg-[#fff1e3] text-[#9a3412] hover:bg-[#ffe4cc]',
              ].join(' ')}
            >
              {category.name}
            </button>
          ))}
        </div>
        <p className="mt-2 text-[11px] leading-relaxed text-[#9a3412]/70">
          分类按作品所属题材归入，暂未归类的作品只在「全部」里出现。
        </p>
      </section>

      <section
        id="site-catalog"
        data-testid="kuaiyue-catalog"
        aria-labelledby="kuaiyue-catalog-heading"
      >
        <div className="mb-2 flex flex-wrap items-baseline justify-between gap-1">
          <h2 id="kuaiyue-catalog-heading" className="text-base font-semibold text-[#9a3412]">
            全部公开作品
            {activeShelf && <span className="ml-1 text-sm font-normal">· {activeShelf.name}</span>}
          </h2>
          <span className="text-[10px] text-[#a16207]">共 {catalogBooks.length} 本</span>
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
          <p className="rounded-xl border border-dashed border-[#fed7aa] bg-white/70 p-4 text-center text-sm text-[#9a3412]/80">
            {activeShelf ? '该分类暂无公开作品。' : '本站暂未公开作品。'}
          </p>
        )}
      </section>
    </div>
  )
}