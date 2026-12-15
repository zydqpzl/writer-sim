// P3-A：书盟中文网首页
// P3-B1-B3b：消费展示适配层输出的书 / 榜单 / 动态视图模型。
// 全部内容来自既有运行时数据；无数据时展示空状态，不使用演示数据填充。
import BookCard from './BookCard'
import LeaderboardPreview from './LeaderboardPreview'
import type {
  ShowcaseBoard,
  ShowcaseRumor,
  ShowcaseShelfBook,
} from '../showcase/platformShowcase'

interface ZhongdianHomePageProps {
  tagline: string
  day: number
  books: ShowcaseShelfBook[]
  leaderboards: ShowcaseBoard[]
  rumors: ShowcaseRumor[]
}

export default function ZhongdianHomePage({
  tagline,
  day,
  books,
  leaderboards,
  rumors,
}: ZhongdianHomePageProps) {
  return (
    <div className="flex flex-col gap-4">
      {/* 品牌简述：低高度横屏下自动隐藏，把空间让给作品与榜单 */}
      <section className="site-hero rounded-xl border border-[#d9d2c0] bg-[#faf7ee] px-3 py-2.5">
        <p className="text-[10px] tracking-[0.22em] text-[#7a6f52]">
          原创文学 · 老牌综合书站
        </p>
        <h2 className="mt-1 text-[15px] font-semibold leading-snug text-[#123b31] sm:text-base">
          {tagline}
        </h2>
        <p className="mt-1 text-[11px] text-slate-500">
          当前第 {day} 天 · 本站公开作品 {books.length} 部
        </p>
      </section>

      {/* 本站作品 */}
      <section aria-labelledby="site-books-heading">
        <header className="mb-2 flex items-baseline justify-between gap-2">
          <h2
            id="site-books-heading"
            className="text-[13px] font-semibold text-[#123b31]"
          >
            本站作品
          </h2>
          <span className="shrink-0 text-[10px] text-slate-400">
            读者端公开作品 · 共 {books.length} 部
          </span>
        </header>

        {books.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#d9d2c0] bg-white/60 p-4 text-center text-[11px] leading-relaxed text-slate-500">
            本站暂无公开作品。游戏内出现连载作品后，会自动出现在这里。
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {books.map((book) => (
              <BookCard key={book.key} book={book} />
            ))}
          </div>
        )}
      </section>

      {/* 榜单预览 */}
      <section aria-labelledby="site-rank-heading">
        <header className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <h2
            id="site-rank-heading"
            className="text-[13px] font-semibold text-[#123b31]"
          >
            本站榜单
          </h2>
          <p className="text-[10px] leading-tight text-slate-500">
            按游戏内平台算法分排序，每日随推进更新，非真实订阅、月票或推荐票统计。
          </p>
        </header>
        <LeaderboardPreview leaderboards={leaderboards} />
      </section>

      {/* 站内动态 */}
      <section aria-labelledby="site-rumor-heading">
        <h2
          id="site-rumor-heading"
          className="mb-2 text-[13px] font-semibold text-[#123b31]"
        >
          站内动态
        </h2>
        {rumors.length === 0 ? (
          <p className="rounded-lg border border-dashed border-[#d9d2c0] bg-white/60 p-4 text-center text-[11px] leading-relaxed text-slate-500">
            本站暂无站内动态。游戏内跨日后会生成新的本站消息。
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {rumors.map((rumor) => (
              <li
                key={rumor.key}
                className="flex min-w-0 items-start gap-2 rounded-lg border border-[#e2dccd] bg-white/85 px-2.5 py-1.5 text-[11px] leading-relaxed text-slate-600"
                data-testid="site-rumor"
              >
                <span className="shrink-0 rounded bg-[#ece7d9] px-1.5 py-0.5 text-[10px] text-[#4a5a52]">
                  第 {rumor.day} 天
                </span>
                <span className="min-w-0 flex-1">{rumor.text}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}