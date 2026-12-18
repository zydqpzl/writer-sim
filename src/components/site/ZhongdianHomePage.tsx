import BookCard from './BookCard'
import LeaderboardPreview from './LeaderboardPreview'
import { coverInitial, coverStyleFor, formatWordCount } from './siteData'
import type {
  ShowcaseBoard,
  ShowcaseShelfBook,
} from '../showcase/platformShowcase'

interface ZhongdianHomePageProps {
  onOpenBook: (key: string) => void
  books: ShowcaseShelfBook[]
  leaderboards: ShowcaseBoard[]
}

export default function ZhongdianHomePage({ books, leaderboards, onOpenBook }: ZhongdianHomePageProps) {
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
    </div>
  )
}
