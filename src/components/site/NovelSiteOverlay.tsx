// P3-A：独立小说网站场景容器
// P3-B1-B3b：数据来源改为只读展示适配层，同时支持 v2 与 v3 生态。
// 全屏覆盖层，层级低于游戏内必须优先处理的弹窗（z-50），
// 不卸载 useGame、不初始化任何游戏状态、不写入存档。
import { PLATFORMS } from '../../data/platforms'
import type { CareerProject } from '../../types/career'
import type { NovelPlatformId } from '../../types/platform'
import {
  getShowcaseBoards,
  getShowcaseRumors,
  getShowcaseShelfBooks,
} from '../showcase/platformShowcase'
import type { PlatformShowcaseSource } from '../showcase/platformShowcase'
import SiteHeader from './SiteHeader'
import ZhongdianHomePage from './ZhongdianHomePage'
import { SITE_BOARD_ORDER } from './siteData'

interface NovelSiteOverlayProps {
  platformId: NovelPlatformId
  day: number
  /** v2 或 v3 的平台生态只读来源 */
  source: PlatformShowcaseSource
  projects: readonly CareerProject[]
  onClose: () => void
}

export default function NovelSiteOverlay({
  platformId,
  day,
  source,
  projects,
  onClose,
}: NovelSiteOverlayProps) {
  // P3-A 只提供书盟中文网的独立站点
  if (platformId !== 'ZHONGDIAN') return null

  const platform = PLATFORMS.ZHONGDIAN
  const books = getShowcaseShelfBooks(source, 'ZHONGDIAN', projects)
  const siteLeaderboards = getShowcaseBoards(source, 'ZHONGDIAN', {
    publicBooks: books,
    order: SITE_BOARD_ORDER,
    // 传入全部玩家项目：跨平台重复编号不建立作品链接
    projects,
  })
  const siteRumors = getShowcaseRumors(source, 'ZHONGDIAN')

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