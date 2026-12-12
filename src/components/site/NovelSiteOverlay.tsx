// P3-A：独立小说网站场景容器
// 全屏覆盖层，层级低于游戏内必须优先处理的弹窗（z-50），
// 不卸载 useGame、不初始化任何游戏状态、不写入存档。
import { PLATFORMS } from '../../data/platforms'
import type { CareerProject } from '../../types/career'
import type {
  Leaderboard,
  NPCCreator,
  NovelPlatformId,
  PlatformRumor,
} from '../../types/platform'
import SiteHeader from './SiteHeader'
import ZhongdianHomePage from './ZhongdianHomePage'
import {
  getSiteBooks,
  getSiteLeaderboards,
  getSiteRumors,
} from './siteData'

interface NovelSiteOverlayProps {
  platformId: NovelPlatformId
  day: number
  npcs: NPCCreator[]
  projects: CareerProject[]
  leaderboards: Leaderboard[]
  rumors: PlatformRumor[]
  onClose: () => void
}

export default function NovelSiteOverlay({
  platformId,
  day,
  npcs,
  projects,
  leaderboards,
  rumors,
  onClose,
}: NovelSiteOverlayProps) {
  // P3-A 只提供书盟中文网的独立站点
  if (platformId !== 'ZHONGDIAN') return null

  const platform = PLATFORMS.ZHONGDIAN
  const books = getSiteBooks('ZHONGDIAN', npcs, projects)
  const siteLeaderboards = getSiteLeaderboards(leaderboards, 'ZHONGDIAN', books)
  const siteRumors = getSiteRumors(rumors, 'ZHONGDIAN')

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={platform.name}
      data-testid="novel-site"
      className="site-viewport fixed inset-0 z-40 flex flex-col overflow-hidden bg-[#f4f1e6]"
    >
      <SiteHeader siteName={platform.name} onClose={onClose} />

      {/* 主内容区独立滚动，避免整页滚动与横向溢出 */}
      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
        <div className="mx-auto w-full max-w-6xl px-2.5 py-3 sm:px-4">
          <ZhongdianHomePage
            tagline={platform.tagline}
            day={day}
            books={books}
            leaderboards={siteLeaderboards}
            rumors={siteRumors}
          />
        </div>
      </div>
    </div>
  )
}
