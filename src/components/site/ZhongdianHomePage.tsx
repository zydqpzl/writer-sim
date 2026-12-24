import BookCard from './BookCard'
import LeaderboardPreview from './LeaderboardPreview'
import { coverInitial, coverStyleFor, formatWordCount } from './siteData'
import type {
  ShowcaseBoard,
  ShowcaseShelfBook,
} from '../showcase/platformShowcase'

interface ZhongdianHomePageProps {
  onOpenBook: (key: string) => void
  /** 商业分发候选集合：只用于编辑推荐与排行榜 */
  books: ShowcaseShelfBook[]
  /** 全部公开作品集合：含已通过首章审核、尚未签约或尚未上架的公开连载 */
  catalog: ShowcaseShelfBook[]
  leaderboards: ShowcaseBoard[]
}

export default function ZhongdianHomePage({
  books,
  catalog,
  leaderboards,
  onOpenBook,
}: ZhongdianHomePageProps) {
  const topRecommendation = leaderboards.find((board) => board.boardType === 'RECOMMEND')?.entries[0]
  const featured = books.find((book) =>
    book.entityType === topRecommendation?.type && book.entityId === topRecommendation.id,
  ) ?? books.find((book) => !book.isMine && book.statusLabel === '连载中') ?? books[0]
  const supportingBooks = books.filter((book) => book.key !== featured?.key)
  const recommendations = supportingBooks.slice(0, 2)
  const moreBooks = supportingBooks.slice(2)

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <section id="site-recommendations" aria-labelledby="site-recommendations-heading">
        <h2 id="site-recommendations-heading" className="mb-2 text-base font-semibold text-[#123b31]">
          编辑推荐
        </h2>
        {featured ? (
          <div className={recommendations.length ? 'grid gap-3 md:grid-cols-[5fr_3fr]' : undefined}>
            <article
              data-testid="site-book-card"
              className="flex min-w-0 items-center gap-4 rounded-lg bg-[#173e34] p-4 text-[#f7eddb] sm:gap-6 sm:p-5"
            >
              <div
                aria-hidden="true"
                style={coverStyleFor(featured.key)}
                className="flex aspect-[2/3] w-16 shrink-0 items-center justify-center rounded border border-[#e7ce96]/40 text-xl shadow-md sm:w-24 sm:text-2xl"
              >
                {coverInitial(featured.title)}
              </div>
              <div className="min-w-0">
                <h3 className="break-words text-xl font-semibold leading-tight sm:text-2xl">
                  <button type="button" onClick={() => onOpenBook(featured.key)} className="text-left hover:underline">{featured.title}</button>
                </h3>
                <p className="mt-2 break-words text-sm text-[#e2d9c5]">{featured.author}</p>
                <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#dfd5be]">
                  <span>{featured.statusLabel}</span>
                  <span>{formatWordCount(featured.wordCount)}</span>
                  {featured.isMine && <span>我的作品</span>}
                </p>
              </div>
            </article>
            {recommendations.length > 0 && (
              <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-1">
                {recommendations.map((book) => <BookCard key={book.key} book={book} onOpen={() => onOpenBook(book.key)} />)}
              </div>
            )}
          </div>
        ) : (
          <p className="rounded-lg border border-[#d9d2c0] bg-[#faf7ee] p-4 text-sm text-[#5f6559]">
            暂无推荐作品。
          </p>
        )}
      </section>

      <section id="site-rankings" aria-labelledby="site-rank-heading">
        <h2 id="site-rank-heading" className="mb-2 text-base font-semibold text-[#123b31]">
          排行榜
        </h2>
        <LeaderboardPreview leaderboards={leaderboards} />
      </section>

      {moreBooks.length > 0 && (
        <section aria-labelledby="site-more-books-heading">
          <h2 id="site-more-books-heading" className="mb-2 text-base font-semibold text-[#123b31]">
            更多作品
          </h2>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {moreBooks.map((book) => <BookCard key={book.key} book={book} onOpen={() => onOpenBook(book.key)} />)}
          </div>
        </section>
      )}

      {/*
        S6-A：全部公开作品（真实书库入口）。
        与编辑推荐 / 排行榜使用的商业分发候选集合分开：这里包含已通过首章审核的
        公开连载（含未签约、未上架），因此读者能按普通书库浏览到这些作品，
        但它们不会因为出现于此就取得推荐或榜单资格。
        书盟当前没有可靠的题材分类字段，因此不显示分类，也不按书名推测。
      */}
      <section id="site-catalog" data-testid="zhongdian-catalog" aria-labelledby="site-catalog-heading">
        <h2 id="site-catalog-heading" className="mb-2 text-base font-semibold text-[#123b31]">
          全部公开作品
        </h2>
        {catalog.length === 0 ? (
          <p className="rounded-lg border border-[#d9d2c0] bg-[#faf7ee] p-4 text-sm text-[#5f6559]">
            本站暂未公开作品。
          </p>
        ) : (
          <ul className="divide-y divide-[#e2dbc9] rounded-lg border border-[#d9d2c0] bg-[#faf7ee]">
            {catalog.map((book, index) => (
              <li
                key={book.key}
                data-testid="zhongdian-catalog-row"
                data-key={book.key}
                className="flex min-w-0 items-center gap-2 px-2.5 py-2 text-xs sm:gap-3 sm:px-3"
              >
                <span className="w-5 shrink-0 text-right text-[11px] text-[#7c8478]">{index + 1}</span>
                <span className="min-w-0 flex-1 text-[#1c3a31]">
                  <span className="block truncate font-medium">
                    <button
                      type="button"
                      onClick={() => onOpenBook(book.key)}
                      className="text-left hover:underline"
                    >
                      {book.title}
                    </button>
                  </span>
                  <span className="block truncate text-[11px] text-[#5f6559]">
                    {book.author} · {book.statusLabel}
                    {book.isMine && ' · 我的作品'}
                  </span>
                </span>
                <span className="hidden w-16 shrink-0 text-right text-[11px] text-[#5f6559] sm:block">
                  {formatWordCount(book.wordCount)}
                </span>
                <span className="w-12 shrink-0 text-right text-[11px] text-[#5f6559]">
                  {book.chapterCount === undefined ? '—' : `${book.chapterCount} 章`}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-1.5 text-[11px] leading-relaxed text-[#5f6559]">
          共 {catalog.length} 本公开作品。名单含已通过首章审核的连载（未签约作品也可浏览），
          是否进入推荐与排行榜仍按商业分发资格单独判定。
        </p>
      </section>
    </div>
  )
}
