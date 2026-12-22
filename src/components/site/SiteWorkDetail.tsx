// S2-B：跨站共用的作品详情
// 只展示展示适配层已经公开的可信字段，不新增收藏、阅读量、评价等无数据支撑的内容。
import { formatWordCount } from './siteData'
import type { SiteBook } from './siteData'

interface SiteWorkDetailProps {
  book: SiteBook
  /** 站内主色 */
  accent: string
  onBack?: () => void
}

export default function SiteWorkDetail({ book, accent, onBack }: SiteWorkDetailProps) {
  return (
    <article
      data-testid="site-work-detail"
      className="rounded-lg border border-[#e2dccd] bg-white p-4 sm:p-6"
    >
      {onBack && (
        <button
          type="button"
          className="mb-3 text-sm underline"
          style={{ color: accent }}
          onClick={onBack}
        >
          返回搜索结果
        </button>
      )}
      <h2 className="break-words text-2xl font-semibold" style={{ color: accent }}>
        {book.title}
      </h2>
      <p className="mt-1 text-sm text-slate-700">{book.author} 著</p>
      <p className="mt-2 text-sm text-slate-600">
        {book.statusLabel} · {formatWordCount(book.wordCount)}
        {book.chapterCount !== undefined && ` · ${book.chapterCount} 章`}
        {book.lastUpdatedDay !== undefined && ` · 最近更新第 ${book.lastUpdatedDay} 天`}
      </p>
      <section className="mt-6 border-t border-[#e2dccd] pt-4">
        <h3 className="font-semibold" style={{ color: accent }}>作品简介</h3>
        <p className="mt-2 whitespace-pre-wrap break-words text-sm">
          {book.synopsis || '作者暂未填写简介。'}
        </p>
      </section>
      <section className="mt-6 border-t border-[#e2dccd] pt-4">
        <h3 className="font-semibold" style={{ color: accent }}>书友讨论</h3>
        <p className="mt-2 text-sm text-slate-600">暂无书评。</p>
      </section>
    </article>
  )
}