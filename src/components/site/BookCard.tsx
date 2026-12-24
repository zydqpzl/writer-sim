// P3-A：读者端书籍条目（统一尺寸文字封面 + 公开字段）
// S3-A：封面色板由站点传入，松果使用独立的暖橙色板
import { coverInitial, coverStyleFor, formatWordCount, ZHONGDIAN_COVER_TONES } from './siteData'
import type { CoverTone, SiteBook } from './siteData'

interface BookCardProps {
  book: SiteBook
  onOpen?: () => void
  /** 站点文字封面色板；缺省沿用书盟墨绿 */
  coverTones?: readonly CoverTone[]
}

export default function BookCard({
  book,
  onOpen,
  coverTones = ZHONGDIAN_COVER_TONES,
}: BookCardProps) {
  const cover = coverStyleFor(book.key, coverTones)

  return (
    <article
      data-testid="site-book-card"
      className="flex min-w-0 gap-2.5 rounded-lg border border-[#e2dccd] bg-white/85 p-2.5"
    >
      {/* 文字封面：样式由 book.key 确定性派生，不随机、不使用外部图片 */}
      <div
        aria-hidden="true"
        style={cover}
        className="flex h-[74px] w-[52px] shrink-0 items-center justify-center rounded-[3px] border border-black/10 text-[15px] font-semibold tracking-[0.15em] text-[#f3efe2] shadow-sm"
      >
        {coverInitial(book.title)}
      </div>

      <div className="flex min-w-0 flex-1 flex-col justify-between gap-1.5">
        <div className="min-w-0">
          <h3
            className="truncate text-[13px] font-semibold leading-snug text-slate-800"
            title={book.title}
          >
            {onOpen ? <button type="button" onClick={onOpen} className="text-left hover:underline">{book.title}</button> : book.title}
          </h3>
          <p className="mt-0.5 truncate text-[11px] text-slate-500">
            {book.author}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="rounded bg-[#ece7d9] px-1.5 py-0.5 text-[#4a5a52]">
            {book.statusLabel}
          </span>
          <span className="text-slate-500">{formatWordCount(book.wordCount)}</span>
          {book.isMine && (
            <span className="rounded bg-[#123b31] px-1.5 py-0.5 text-[#f3efe2]">
              我的作品
            </span>
          )}
        </div>
      </div>
    </article>
  )
}