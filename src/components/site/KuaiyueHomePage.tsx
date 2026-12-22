// S2-B：松果小说最小验证首页
// 只读取真实公开书目，不生成榜单、推荐位或经营数字；完整首页留给 S3。
import BookCard from './BookCard'
import type { SiteBook } from './siteData'

interface KuaiyueHomePageProps {
  books: SiteBook[]
  accent: string
  onOpenBook: (key: string) => void
}

export default function KuaiyueHomePage({ books, accent, onOpenBook }: KuaiyueHomePageProps) {
  return (
    <div className="flex flex-col gap-4">
      <section
        id="site-catalog"
        aria-labelledby="site-catalog-heading"
        className="rounded-lg border border-[#eadfcd] bg-[#fdf8ef] p-4"
      >
        <h2 id="site-catalog-heading" className="text-base font-semibold" style={{ color: accent }}>
          全部作品
        </h2>
        <p className="mt-1 text-xs leading-relaxed text-[#7a6a55]">
          按本站公开书目实时读取，暂未配置人工榜单与推荐位。
        </p>
      </section>

      <section aria-labelledby="site-books-heading">
        <h2 id="site-books-heading" className="mb-2 text-base font-semibold" style={{ color: accent }}>
          正在连载
        </h2>
        {books.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {books.map((book) => (
              <BookCard key={book.key} book={book} onOpen={() => onOpenBook(book.key)} />
            ))}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-[#e0d3bd] bg-white/60 p-4 text-center text-sm text-[#7a6a55]">
            本站暂未公开作品。
          </p>
        )}
      </section>
    </div>
  )
}