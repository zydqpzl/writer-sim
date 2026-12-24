import { useEffect, useMemo, useRef, useState } from 'react'
import CreationModal from './components/CreationModal'
import DayActionPanel from './components/DayActionPanel'
import WriterWorkModal from './components/WriterWorkModal'
import EncounterBanner from './components/EncounterBanner'
import EndingModal from './components/EndingModal'
import EventChainModal from './components/EventChainModal'
import EventModal from './components/EventModal'
import GameLog from './components/GameLog'
import LegacySetupModal from './components/LegacySetupModal'
import PlatformEcosystemPanel from './components/PlatformEcosystemPanel'
import { createShowcaseSourceV2, createShowcaseSourceV3 } from './components/showcase/platformShowcase'
import AchievementModal from './components/AchievementModal'
import AuthorArchivePanel from './components/AuthorArchivePanel'
import TopBar from './components/TopBar'
import WorldSelectModal from './components/WorldSelectModal'
import AssetStoreModal from './components/AssetStoreModal'
import NovelSiteOverlay from './components/site/NovelSiteOverlay'
import YearSummaryModal from './components/YearSummaryModal'
import CareerSelectModal from './components/CareerSelectModal'
import { legacyPointsFor } from './data/legacy'
import type { StartingIdentity } from './data/legacy'
import type { ProfessionType, WriterProject } from './types/career'
import { isWriterProject } from './types/career'
import type { ActionDef } from './types/game'
import {
  ACTIONS,
  PART_TIME_WARNING_LINE,
  REALITY_PUNCH_THRESHOLD,
  YEAR_LENGTH,
  getEmergencyAction,
} from './data/gameData'
import { OPEN_PLATFORM_LIST } from './data/platforms'
import type { NovelPlatformId } from './types/platform'
import { useGame } from './hooks/useGame'
import type { BootBlockReason, BootWarning } from './save/worldBoot'
import type { RuntimeWorldEntry } from './save/v3WorldRuntime'
import { listRuntimeWorlds } from './save/v3WorldRuntime'

const BOOT_WARNING_LABEL: Record<BootWarning, string> = {
  registry_temp_not_promoted: '世界索引来自临时 key（尚未提升）',
  save_temp_not_promoted: '人生存档来自临时 key（尚未提升）',
  legacy_temp_not_promoted: '遗产来自临时 key（尚未提升）',
}

const BOOT_BLOCK_REASON_LABEL: Record<BootBlockReason, string> = {
  save_empty: '人生存档为空',
  save_corrupted: '人生存档损坏',
  save_incompatible: '人生存档版本不兼容',
  save_read_error: '人生存档读取失败',
  legacy_empty: '遗产为空',
  legacy_corrupted: '遗产损坏',
  legacy_incompatible: '遗产版本不兼容',
  legacy_read_error: '遗产读取失败',
  legacy_temp_not_promoted: '遗产仅存在于临时 key（未提升，已阻断新生命）',
  registry_not_primary: '世界索引来自临时 key（未提升，已阻断恢复）',
  save_not_primary: '人生存档来自临时 key（未提升，已阻断恢复）',
  legacy_not_primary: '遗产来自临时 key（未提升，已阻断恢复）',
  save_already_settled: '本局已完成结算，不能作为进行中的游戏恢复',
  ending_missing: '存档中的结局无法解析',
  event_chain_invalid: '存档中的事件链进度不合法',
}

const REGISTRY_STATUS_LABEL: Record<
  'corrupted' | 'incompatible' | 'read_error',
  string
> = {
  corrupted: '索引数据损坏',
  incompatible: '索引版本不兼容',
  read_error: '索引读取失败',
}

export default function App() {
  const {
    state,
    logs,
    pendingEvent,
    ending,
    pathSnapshot,
    maxEnergy,
    maxStress,
    currentChain,
    currentStep,
    stepDepth,
    availableEncounterChain,
    chooseAction,
    publishWork,
    doEmergencyPartTime,
    startEncounter,
    selectOption,
    advance,
    dismissEvent,
    selectEventOption,
    restart,
    continueToNextYear,
    retireNow,
    legacyProfile,
    settleEnding,
    startWriterProject,
    applyWriterStrategy,
    publishActiveWriterDraft,
    chooseWritingSpecialty,
    completeActiveWriterProject,
    abandonActiveWriterProject,
    enableWaterMode,
    storeDraft,
    useDraftUpdate,
    gainInspiration,
    applyInspirationToActiveProject,
    debugAddStress,
    debugSetStress,
    debugTriggerBreakdown,
    debugStartWriterEventChain,
    debugJumpToYearEnd,
    applyMemeHomageToActiveProject,
    authorProfile,
    bootStatus,
    worldBoot,
    bootError,
    dismissSaveError,
    runtimeWorldId,
    createWorld,
    worldCreationRunning,
    refreshWorldBoot,
    saveStatus,
    retrySave,
    persistenceMode,
    platformEcosystemV3,
    saveErrorMessage,
    createWorldV3,
    upgradeWorld,
    rollbackWorld,
    switchWorld,
  } = useGame()

  const activeProject = state.careerProjects.find(
    (p): p is WriterProject =>
      isWriterProject(p) && p.stage !== 'COMPLETED' && p.stage !== 'ABANDONED',
  )

  const platformShowcase = useMemo(
    () =>
      persistenceMode === 'v3' && platformEcosystemV3
        ? createShowcaseSourceV3(platformEcosystemV3)
        : createShowcaseSourceV2(state.platformEcosystem),
    [persistenceMode, platformEcosystemV3, state.platformEcosystem],
  )

  const [creationOpen, setCreationOpen] = useState(false)
  const [writerWorkOpen, setWriterWorkOpen] = useState(false)
  // S3-A：站内作者中心进入写作工坊时的默认平台；普通入口不指定
  const [writerWorkPlatform, setWriterWorkPlatform] = useState<NovelPlatformId | undefined>(undefined)
  const [debugOpen, setDebugOpen] = useState(false)
  const [achievementOpen, setAchievementOpen] = useState(false)
  const [assetStoreOpen, setAssetStoreOpen] = useState(false)
  // P3-A 当前访问的独立小说网站：单一状态，null 表示未访问任何站点
  const [activeSite, setActiveSite] = useState<NovelPlatformId | null>(null)
  // S3-A：统一打开写作工坊入口；站内作者中心传入本站平台作为默认平台
  const openWriterWorkshop = (platformId?: NovelPlatformId) => {
    setWriterWorkPlatform(platformId)
    setWriterWorkOpen(true)
  }
  // 若本地已保存携带卡牌且已有回响，说明上一局已结算但尚未开始新局，优先展示 setup
  const [setupOpen, setSetupOpen] = useState(
    () => legacyProfile.keptCardIds.length > 0 && legacyProfile.totalLegacyPoints > 0,
  )
  // 开局职业选择：持久化到 localStorage，避免刷新时重复弹出，结局后清空
  const [pendingProfession, setPendingProfession] = useState<ProfessionType | null>(() => {
    if (typeof window === 'undefined') return null
    const p = localStorage.getItem('fs-current-profession') as ProfessionType | null
    return p && ['WRITER', 'UP_HOST', 'FILM_CREATOR'].includes(p) ? p : null
  })
  const [careerSetupOpen, setCareerSetupOpen] = useState(() => pendingProfession === null)

  // 结局结算错误状态
  const [settleError, setSettleError] = useState<string | null>(null)
  // 新局启动错误状态（携带卡消耗写入失败）
  const [restartError, setRestartError] = useState<string | null>(null)
  // 存档异常弹窗操作失败错误
  const [dismissError, setDismissError] = useState<string | null>(null)

  // ====== W1-D4 世界管理（P3-B1-B4 第二批：合并 v3 世界） ======
  const [worldSelectOpen, setWorldSelectOpen] = useState(false)
  const [worldList, setWorldList] = useState<RuntimeWorldEntry[]>([])
  const [worldListError, setWorldListError] = useState<string | null>(null)
  const [worldActionError, setWorldActionError] = useState<string | null>(null)
  const [worldSwitching, setWorldSwitching] = useState(false)
  const switchInFlightRef = useRef(false)
  const [worldName, setWorldName] = useState('')
  const [worldCreating, setWorldCreating] = useState(false)
  const [createWorldError, setCreateWorldError] = useState<string | null>(null)
  const [noWorldList, setNoWorldList] = useState<
    { items: RuntimeWorldEntry[] } | { error: string } | null
  >(null)
  // 升级 / 回退结果提示（世界选择弹窗内展示）
  const [worldActionResult, setWorldActionResult] = useState<string | null>(null)

  // no_world 时只读加载列表：区分“确实没有世界”“有世界但未选中”和“索引读取失败”。
  // 索引为空时列表为空，必须按启动原因判定，否则会把首次创建误判成索引错误。
  useEffect(() => {
    if (bootStatus !== 'no_world') {
      setNoWorldList(null)
      return
    }
    if (worldBoot?.status === 'no_world' && worldBoot.reason === 'index_empty') {
      setNoWorldList({ items: [] })
      return
    }
    const listed = listRuntimeWorlds()
    if (listed.error) {
      setNoWorldList({ error: listed.error })
    } else {
      setNoWorldList({ items: listed.items })
    }
  }, [bootStatus, worldBoot])

  const openWorldSelect = () => {
    if (switchInFlightRef.current) return
    const result = listRuntimeWorlds()
    if (result.error) {
      setWorldList([])
      setWorldListError(result.error)
    } else {
      setWorldList(result.items)
      setWorldListError(null)
    }
    setWorldActionError(null)
    setWorldActionResult(null)
    setWorldSelectOpen(true)
  }

  const handleSelectWorld = async (targetWorldId: string) => {
    if (switchInFlightRef.current) return
    switchInFlightRef.current = true
    setWorldSwitching(true)
    setWorldActionError(null)
    setWorldActionResult(null)
    try {
      if (targetWorldId === runtimeWorldId) {
        setWorldSelectOpen(false)
        return
      }
      const result = await switchWorld(targetWorldId)
      if (result.status === 'blocked') {
        setWorldActionError(
          result.error.includes('已取消切换')
            ? result.error
            : `已取消切换：${result.error}`,
        )
        return
      }
      // 只有索引更新成功后才重新执行启动解析
      setWorldSelectOpen(false)
    } catch (e) {
      setWorldActionError(e instanceof Error ? e.message : String(e))
    } finally {
      switchInFlightRef.current = false
      setWorldSwitching(false)
    }
  }

  const handleUpgradeWorld = async (targetWorldId: string) => {
    if (switchInFlightRef.current) return
    switchInFlightRef.current = true
    setWorldSwitching(true)
    setWorldActionError(null)
    setWorldActionResult(null)
    try {
      const result = await upgradeWorld(targetWorldId)
      if (result.status === 'blocked') {
        setWorldActionError(`升级失败：${result.error}`)
        return
      }
      setWorldActionResult(
        result.status === 'already_v3'
          ? '该世界已经是 v3 权威世界，已回读校验通过。'
          : `已升级为 v3 并回读成功（提交版本 ${result.revision}）。此后该世界使用 v3 日结与 v3 保存。`,
      )
      setWorldSelectOpen(false)
    } catch (e) {
      setWorldActionError(e instanceof Error ? e.message : String(e))
    } finally {
      switchInFlightRef.current = false
      setWorldSwitching(false)
    }
  }

  const handleRollbackWorld = async (targetWorldId: string) => {
    if (switchInFlightRef.current) return
    switchInFlightRef.current = true
    setWorldSwitching(true)
    setWorldActionError(null)
    setWorldActionResult(null)
    try {
      const result = await rollbackWorld(targetWorldId)
      if (result.status === 'blocked') {
        setWorldActionError(`回退失败：${result.error}`)
        return
      }
      const lost =
        result.lostDays === null ? '无法统计' : `${result.lostDays} 天`
      setWorldActionResult(`已回退到 v2 冻结备份，丢失的 v3 进度：${lost}。`)
      setWorldSelectOpen(false)
    } catch (e) {
      setWorldActionError(e instanceof Error ? e.message : String(e))
    } finally {
      switchInFlightRef.current = false
      setWorldSwitching(false)
    }
  }

  const handleCreateWorld = async () => {
    if (worldCreating || worldCreationRunning) return
    setWorldCreating(true)
    setCreateWorldError(null)
    try {
      const result = await createWorld({
        worldName: worldName.trim() || undefined,
      })
      if (result.status === 'blocked') {
        setCreateWorldError(result.error)
      }
      // created：createWorld 内部已调用 refreshWorldBoot，不得重复刷新
    } catch (e) {
      setCreateWorldError(e instanceof Error ? e.message : String(e))
    } finally {
      setWorldCreating(false)
    }
  }

  /** 新建 v3 世界：独立创建路径，不写任何 v2 主档 / 遗产 / 旧版登记 */
  const handleCreateWorldV3 = async () => {
    if (worldCreating || worldCreationRunning) return
    setWorldCreating(true)
    setCreateWorldError(null)
    try {
      const result = await createWorldV3({
        worldName: worldName.trim() || undefined,
      })
      if (result.status === 'blocked') {
        setCreateWorldError(result.error)
      }
    } catch (e) {
      setCreateWorldError(e instanceof Error ? e.message : String(e))
    } finally {
      setWorldCreating(false)
    }
  }

  // 运行中世界 / 启动状态发生变化时，清理上一世界的界面状态；
  // 切换到无存档世界时重新进入职业选择，并使用目标世界自己的遗产。
  const worldUiKeyRef = useRef<string | null>(null)
  useEffect(() => {
    const key = `${runtimeWorldId ?? 'null'}|${bootStatus}`
    if (worldUiKeyRef.current === null) {
      worldUiKeyRef.current = key
      return
    }
    if (worldUiKeyRef.current === key) return
    worldUiKeyRef.current = key

    setCreationOpen(false)
    setWriterWorkOpen(false)
    setDebugOpen(false)
    setAchievementOpen(false)
    setAssetStoreOpen(false)
    setActiveSite(null)
    setSettleError(null)
    setDismissError(null)
    setWorldActionError(null)

    if (bootStatus === 'new_game' && runtimeWorldId) {
      // 清除上一世界遗留的职业记忆，确保目标世界重新进入职业选择
      localStorage.removeItem('fs-current-profession')
      setPendingProfession(null)
      setCareerSetupOpen(true)
      setSetupOpen(
        legacyProfile.keptCardIds.length > 0 &&
          legacyProfile.totalLegacyPoints > 0,
      )
      setRestartError(null)
    }
  }, [runtimeWorldId, bootStatus, legacyProfile])

  // 低频投资/消费动作：住房、装备、培训、保险、公关、身心健康、退休
  const isAssetAction = (a: ActionDef): boolean => {
    if (!a.id) return false
    if (a.id.startsWith('housing_')) return true
    if (a.id.startsWith('eq_')) return true
    if (a.id.startsWith('pr_')) return true
    if (a.id.startsWith('training_')) return true
    if (a.id.startsWith('insurance_')) return true
    if (a.id.startsWith('wellness_')) return true
    if (a.id === 'retire_financial_freedom') return true
    return false
  }

  // 按当前地点、存款条件与已拥有状态过滤主行动
  const availableActions = ACTIONS.filter((a) => {
    const locationOk = !a.location || a.location === state.location
    const savingsOk = !a.requirement?.minSavings || state.stats.savings >= a.requirement.minSavings
    const projectOk =
      !a.requirement?.needsActiveWriterProject || !!activeProject
    // 已拥有的住房、装备、保险不再重复展示（PR 买量可重复）
    const alreadyOwned =
      !!a.id &&
      (a.id === state.housingId ||
        state.ownedEquipmentIds.includes(a.id) ||
        state.activeInsuranceIds.includes(a.id))
    // 封笔隐退仅在拥有顶级住房时出现
    const retireHidden = a.id === 'retire_financial_freedom' && state.housingId !== 'housing_villa'
    // 低频投资动作进资产库，不在主面板展示
    return locationOk && savingsOk && projectOk && !alreadyOwned && !retireHidden && !isAssetAction(a)
  })

  // 资产库动作（含已被过滤掉的已拥有项目，但模态内会再隐藏一次）
  const assetActions = ACTIONS.filter((a) => {
    const locationOk = !a.location || a.location === state.location
    const savingsOk = !a.requirement?.minSavings || state.stats.savings >= a.requirement.minSavings
    const projectOk = !a.requirement?.needsActiveWriterProject || !!activeProject
    const retireHidden = a.id === 'retire_financial_freedom' && state.housingId !== 'housing_villa'
    return isAssetAction(a) && locationOk && savingsOk && projectOk && !retireHidden
  })

  const emergencyAction = getEmergencyAction(state.location)

  // ====== D1 启动状态页：只渲染启动页面，不挂载正常游戏 UI ======
  if (bootStatus !== 'new_game' && bootStatus !== 'restored') {
    const wb = worldBoot
    const errorDetail =
      wb?.status === 'migration_failed' ||
      wb?.status === 'registry_error' ||
      wb?.status === 'world_blocked'
        ? wb.error
        : null
    const registryStatusLabel =
      wb?.status === 'registry_error'
        ? REGISTRY_STATUS_LABEL[wb.registryStatus]
        : null
    const migrationCode =
      wb?.status === 'migration_failed' && wb.code ? wb.code : null
    const noWorldReason =
      wb?.status === 'no_world'
        ? wb.reason === 'index_empty'
          ? '世界索引为空。'
          : '世界索引中没有当前选中的世界。'
        : null
    const noWorldLoading = bootStatus === 'no_world' && noWorldList === null
    const noWorldError =
      noWorldList !== null && 'error' in noWorldList ? noWorldList.error : null
    const noWorldItems =
      noWorldList !== null && 'items' in noWorldList ? noWorldList.items : []
    const blockReasons =
      wb?.status === 'world_blocked'
        ? wb.reasons.map((r) => BOOT_BLOCK_REASON_LABEL[r])
        : []
    const probeDetails: { label: string; text: string }[] = []
    if (wb?.status === 'world_blocked') {
      for (const [label, probe] of [
        ['人生存档', wb.save],
        ['遗产', wb.legacy],
      ] as const) {
        if (
          probe.status === 'corrupted' ||
          probe.status === 'incompatible' ||
          probe.status === 'read_error'
        ) {
          probeDetails.push({ label, text: probe.error })
        }
      }
    }
    const transitionWarnings =
      wb?.status === 'world_transition'
        ? wb.warnings.map((w) => BOOT_WARNING_LABEL[w])
        : []

    return (
      <div className="flex min-h-screen w-full items-center justify-center bg-gradient-to-b from-slate-100 to-slate-200/70 p-4">
        <div className="card w-full max-w-lg p-6 shadow-xl">
          <div className="mb-4 flex items-center gap-3">
            <span className="text-3xl">
              {bootStatus === 'already_settled'
                ? '📜'
                : bootStatus === 'world_transition'
                  ? '🔒'
                  : '⚠️'}
            </span>
            <h2 className="text-lg font-semibold text-slate-800">
              {bootStatus === 'corrupted' && '存档数据损坏'}
              {bootStatus === 'incompatible' && '存档版本不兼容'}
              {bootStatus === 'read_error' && '无法读取存档'}
              {bootStatus === 'already_settled' && '本局已完成结算'}
              {bootStatus === 'migration_error' && '旧数据迁移未完成'}
              {bootStatus === 'world_registry_error' && '世界索引异常'}
              {bootStatus === 'no_world' && '暂无可用世界'}
              {bootStatus === 'world_data_error' && '世界数据不可进入'}
              {bootStatus === 'world_transition' && '只读过渡状态'}
              {bootStatus === 'v3_blocked' && 'v3 世界数据异常'}
            </h2>
          </div>
          <p className="mb-3 text-sm text-slate-600">
            {bootStatus === 'corrupted' &&
              '存档文件已损坏，无法恢复游戏进度。原始数据已保留，请勿擅自清除浏览器存储。'}
            {bootStatus === 'incompatible' &&
              '当前游戏版本与存档版本不兼容，无法继续之前的游戏。你可以开始新的一局。'}
            {bootStatus === 'read_error' &&
              '浏览器存储读取失败，可能是隐私模式或存储权限问题。请检查浏览器设置后重试。'}
            {bootStatus === 'already_settled' &&
              '本局游戏已完成遗产结算并封档，不能作为进行中的游戏继续。请开启新的冒险。'}
            {bootStatus === 'migration_error' &&
              '旧存档迁移失败，启动已中止。旧 key 与目标数据均已保留，请勿清除浏览器存储。'}
            {bootStatus === 'world_registry_error' &&
              '世界索引损坏或不可用，启动已中止。索引原始数据已保留，不会自动修复或改选其他世界。'}
            {bootStatus === 'no_world' &&
              '当前没有可直接进入的世界。你可以创建一个新世界，或选择一个已有世界继续。'}
            {bootStatus === 'world_data_error' &&
              '当前世界的人生存档或遗产不可用，已中止进入。损坏数据不会被删除、覆盖或默认化。'}
            {bootStatus === 'world_transition' &&
              '已读取当前世界的存档与遗产，但完整人生生命周期尚未接入；D3 完成前不开放正常游戏。'}
            {bootStatus === 'v3_blocked' &&
              '当前世界的 v3 权威数据不可用，启动已中止。不会静默回落到旧版数据；原始数据已保留。'}
          </p>

          {/* v3 权威数据异常：明确展示阻断原因，不静默回落 v2 */}
          {bootStatus === 'v3_blocked' && (
            <div className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
              <div className="font-medium">阻断原因</div>
              <p className="mt-1 break-all">{bootError ?? '未提供可读的错误信息'}</p>
              <button
                type="button"
                onClick={() => refreshWorldBoot()}
                className="mt-2 rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
              >
                重试启动
              </button>
            </div>
          )}

          {/* 迁移失败：展示启动编排保留的具体错误 */}
          {bootStatus === 'migration_error' && (
            <div className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
              <div className="font-medium">具体错误</div>
              <p className="mt-1 break-all">
                {errorDetail ?? '未提供可读的错误信息'}
              </p>
              {migrationCode && (
                <p className="mt-1 text-rose-500">错误码：{migrationCode}</p>
              )}
            </div>
          )}

          {/* 世界索引异常：展示索引状态与具体错误 */}
          {bootStatus === 'world_registry_error' && (
            <div className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
              <div className="font-medium">
                具体错误
                {registryStatusLabel ? `（${registryStatusLabel}）` : ''}
              </div>
              <p className="mt-1 break-all">
                {errorDetail ?? '未提供可读的错误信息'}
              </p>
            </div>
          )}

          {/* 世界数据异常：展示不可进入原因与各数据的具体错误 */}
          {bootStatus === 'world_data_error' && (
            <div className="mb-3 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
              {blockReasons.length > 0 && (
                <>
                  <div className="font-medium">不可进入的原因</div>
                  <ul className="mt-1 list-inside list-disc space-y-0.5">
                    {blockReasons.map((reason) => (
                      <li key={reason}>{reason}</li>
                    ))}
                  </ul>
                </>
              )}
              {probeDetails.map((detail) => (
                <p key={detail.label} className="mt-1 break-all text-rose-500">
                  {detail.label}：{detail.text}
                </p>
              ))}
            </div>
          )}

          {/* 只读过渡：展示世界标识与待恢复提示 */}
          {bootStatus === 'world_transition' &&
            wb?.status === 'world_transition' && (
              <div className="mb-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                <p>世界：{wb.worldId}</p>
                {transitionWarnings.length > 0 && (
                  <>
                    <p className="mt-1">待恢复提示：</p>
                    <ul className="mt-0.5 list-inside list-disc space-y-0.5">
                      {transitionWarnings.map((warning) => (
                        <li key={warning}>{warning}</li>
                      ))}
                    </ul>
                  </>
                )}
                <p className="mt-1">
                  数据已读取但尚未开放进入，等待后续阶段完成生命周期接入。
                </p>
              </div>
            )}

          {/* 无世界：区分空列表（创建）、非空无当前（选择）与索引读取失败 */}
          {bootStatus === 'no_world' && (
            <div className="mb-3">
              {noWorldReason && (
                <p className="mb-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {noWorldReason}
                </p>
              )}

              {noWorldLoading && (
                <p className="rounded-md bg-slate-50 px-3 py-6 text-center text-sm text-slate-500">
                  正在读取世界列表…
                </p>
              )}

              {noWorldError && (
                <div className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
                  世界索引读取失败：{noWorldError}。原始索引已保留，请勿清除浏览器存储。
                </div>
              )}

              {!noWorldLoading && !noWorldError && noWorldItems.length === 0 && (
                <div className="space-y-3">
                  <label className="block text-sm font-medium text-slate-700" htmlFor="world-name">
                    世界名称
                  </label>
                  <input
                    id="world-name"
                    type="text"
                    value={worldName}
                    maxLength={30}
                    placeholder="例如：第一世界"
                    disabled={worldCreating || worldCreationRunning}
                    onChange={(e) => setWorldName(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-brand-400 disabled:bg-slate-50"
                  />
                  {createWorldError && (
                    <div className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
                      创建失败：{createWorldError}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      void handleCreateWorld()
                    }}
                    disabled={worldCreating || worldCreationRunning}
                    className="w-full rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {worldCreating || worldCreationRunning ? '正在创建世界…' : '创建世界'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void handleCreateWorldV3()
                    }}
                    disabled={worldCreating || worldCreationRunning}
                    className="w-full rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {worldCreating || worldCreationRunning ? '正在创建世界…' : '创建 v3 世界'}
                  </button>
                  <p className="text-[11px] text-slate-400">
                    v3 世界使用独立创建路径（v3 存档 + v3 独占遗产 + v3 登记），不会生成旧版存档。
                  </p>
                </div>
              )}

              {!noWorldLoading && !noWorldError && noWorldItems.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs text-slate-500">
                    请选择一个世界进入；切换后会恢复该世界自己的存档与遗产。
                  </p>
                  {noWorldItems.map((world) => (
                    <button
                      key={world.worldId}
                      type="button"
                      disabled={worldSwitching}
                      onClick={() => {
                        void handleSelectWorld(world.worldId)
                      }}
                      className="flex w-full items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2.5 text-left hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <span className="min-w-0">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-slate-800">
                            {world.name}
                          </span>
                          <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500">
                            {world.source === 'v3' ? 'v3' : world.source === 'blocked' ? '异常' : 'v2'}
                          </span>
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-slate-400">
                          {world.worldId}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {worldSwitching ? '切换中…' : '进入 →'}
                      </span>
                    </button>
                  ))}
                  {worldActionError && (
                    <div className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
                      {worldActionError}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {dismissError && (
            <div className="mb-4 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-600">
              删除存档失败：{dismissError}。原始存档仍保留，可重试。
            </div>
          )}
          {(bootStatus === 'corrupted' ||
            bootStatus === 'incompatible' ||
            bootStatus === 'read_error' ||
            bootStatus === 'already_settled') && (
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void (async () => {
                    const result = await dismissSaveError()
                    if (result.status === 'ok') {
                      setDismissError(null)
                      setCareerSetupOpen(true)
                    } else {
                      setDismissError(result.error)
                    }
                  })()
                }}
                className="rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600"
              >
                开始新游戏
              </button>
            </div>
          )}
          {bootStatus !== 'corrupted' &&
            bootStatus !== 'incompatible' &&
            bootStatus !== 'read_error' &&
            bootStatus !== 'already_settled' &&
            bootStatus !== 'no_world' &&
            bootStatus !== 'v3_blocked' && (
              <p className="text-xs text-slate-500">
                W1-D1 过渡阶段：仅展示启动状态，不提供写入、删除或新局操作。
              </p>
            )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-screen w-full flex-col overflow-hidden bg-gradient-to-b from-slate-100 to-slate-200/70">
      <TopBar
        day={state.day}
        yearLength={YEAR_LENGTH}
        slot={state.slot}
        professionType={state.professionType}
        stats={state.stats}
        location={state.location}
        maxEnergy={maxEnergy}
        maxStress={maxStress}
        onEmergency={doEmergencyPartTime}
        onOpenAssetStore={() => setAssetStoreOpen(true)}
        onOpenAchievements={() => setAchievementOpen(true)}
        onSwitchWorld={openWorldSelect}
        onToggleDebug={() => setDebugOpen((v) => !v)}
        debugOpen={debugOpen}
      />

      {/* 保存失败提示：v3 保存失败（含 Web Locks 不可用）必须明确告知，避免误以为已保存 */}
      {(saveStatus === 'error' || saveStatus === 'paused') && saveErrorMessage && (
        <div className="mx-auto w-full max-w-6xl px-5 pt-3">
          <div className="flex items-start justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <span className="min-w-0 break-all">
              {saveStatus === 'paused' ? '自动保存已暂停：' : ''}
              {saveErrorMessage}
              <span className="ml-1 text-rose-500">（{persistenceMode === 'v3' ? 'v3 存档' : 'v2 存档'}）</span>
            </span>
            <button
              type="button"
              onClick={() => {
                void retrySave()
              }}
              className="shrink-0 rounded-md bg-rose-100 px-2 py-1 font-medium text-rose-700 hover:bg-rose-200"
            >
              重试保存
            </button>
          </div>
        </div>
      )}

      {/* 调试面板：顶栏点🛠展开 */}
      {debugOpen && (
        <div className="mx-auto max-w-6xl px-5 pt-4">
          <div className="card flex flex-col gap-3 p-4 ring-1 ring-rose-200">
            <header className="flex items-center justify-between">
              <div>
                <span className="chip bg-rose-100 text-rose-600">
                  🛠 开发调试面板
                </span>
                <p className="mt-1 text-xs text-slate-500">
                  用于验证压力崩溃事件触发逻辑 & 三选项结算效果。测试完毕可关闭。
                </p>
              </div>
              <div className="text-right text-xs text-slate-400">
                当前 stress:{' '}
                <span className="font-semibold text-slate-700">
                  {state.stats.stress} / 300
                </span>
              </div>
            </header>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => debugAddStress(+50)}
                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
              >
                Stress +50
              </button>
              <button
                type="button"
                onClick={() => debugAddStress(+100)}
                className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-200"
              >
                Stress +100
              </button>
              <button
                type="button"
                onClick={() => debugAddStress(+170)}
                className="rounded-lg bg-orange-100 px-3 py-1.5 text-xs font-medium text-orange-700 hover:bg-orange-200"
              >
                Stress +170（从130到300）
              </button>
              <button
                type="button"
                onClick={() => debugSetStress(300)}
                className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
              >
                直接 Stress = 300（触发崩溃）
              </button>
              <button
                type="button"
                onClick={debugTriggerBreakdown}
                className="rounded-lg bg-fuchsia-100 px-3 py-1.5 text-xs font-medium text-fuchsia-700 hover:bg-fuchsia-200"
              >
                🧠 强制弹出崩溃事件（推荐一键测试）
              </button>
              <button
                type="button"
                onClick={() => debugSetStress(0)}
                className="rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-200"
              >
                Stress 归零（重置）
              </button>
            </div>

            {/* 年度总结调试 */}
            <div className="mt-3 border-t border-slate-200 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-500">
                📜 年度总结调试
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={debugJumpToYearEnd}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-200"
                >
                  跳至本年末（测试年度总结）
                </button>
              </div>
            </div>

            {/* CareerEngine：网络作家快捷测试 */}
            <div className="mt-3 border-t border-slate-200 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-500">
                ✍️ CareerEngine / 网络作家测试
              </div>
              <div className="flex flex-wrap gap-2">
                {OPEN_PLATFORM_LIST.map((platform) => (
                  <button
                    key={platform.id}
                    type="button"
                    onClick={() => startWriterProject({ platformId: platform.id })}
                    className="rounded-lg bg-violet-100 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-200"
                    title={platform.tagline}
                  >
                    在{platform.name}开新书
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => applyWriterStrategy('writer_setup')}
                  className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
                >
                  爆肝铺垫
                </button>
                <button
                  type="button"
                  onClick={() => applyWriterStrategy('writer_climax')}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-200"
                >
                  爆更发糖
                </button>
                <button
                  type="button"
                  onClick={() => applyWriterStrategy('writer_filler')}
                  className="rounded-lg bg-sky-100 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-200"
                >
                  水字数
                </button>
                <button
                  type="button"
                  onClick={() => applyWriterStrategy('writer_cliffhanger')}
                  className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
                >
                  留钩子
                </button>
                <button
                  type="button"
                  onClick={() => applyWriterStrategy('writer_trope_insert')}
                  className="rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-200"
                >
                  跟风整活
                </button>
                <button
                  type="button"
                  onClick={completeActiveWriterProject}
                  className="rounded-lg bg-brand-100 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-200"
                >
                  完结本书
                </button>
                <button
                  type="button"
                  onClick={abandonActiveWriterProject}
                  className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-200"
                >
                  太监切书
                </button>
              </div>
            </div>

            {/* 灵感与梗系统测试 */}
            <div className="mt-3 border-t border-slate-200 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-500">
                💡 灵感与梗系统测试
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => gainInspiration('insp_takeaway_rush')}
                  className="rounded-lg bg-orange-100 px-3 py-1.5 text-xs font-medium text-orange-700 hover:bg-orange-200"
                >
                  +外卖爆单灵感
                </button>
                <button
                  type="button"
                  onClick={() => gainInspiration('insp_dragon_bite')}
                  className="rounded-lg bg-lime-100 px-3 py-1.5 text-xs font-medium text-lime-700 hover:bg-lime-200"
                >
                  +龙猫咬人灵感
                </button>
                <button
                  type="button"
                  onClick={() => gainInspiration('insp_breakdown_vomit')}
                  className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
                >
                  +崩溃吐槽灵感
                </button>
                <button
                  type="button"
                  onClick={() => gainInspiration('insp_hometown_aunt')}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-200"
                >
                  +亲戚逼婚灵感
                </button>
                <button
                  type="button"
                  onClick={() => applyInspirationToActiveProject('insp_takeaway_rush')}
                  className="rounded-lg bg-violet-100 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-200"
                >
                  注入：外卖灵感
                </button>
                <button
                  type="button"
                  onClick={() => applyInspirationToActiveProject('insp_dragon_bite')}
                  className="rounded-lg bg-violet-100 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-200"
                >
                  注入：龙猫灵感
                </button>
                <button
                  type="button"
                  onClick={() => applyInspirationToActiveProject('insp_breakdown_vomit')}
                  className="rounded-lg bg-violet-100 px-3 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-200"
                >
                  注入：崩溃灵感
                </button>
              </div>
            </div>

            {/* 网文事件链触发测试 */}
            <div className="mt-3 border-t border-slate-200 pt-3">
              <div className="mb-2 text-xs font-semibold text-slate-500">
                📚 网文事件链触发测试
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_rejection_crisis')}
                  className="rounded-lg bg-rose-100 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-200"
                >
                  触发：拒签危机
                </button>
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_blackfan_crisis')}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-100 hover:bg-slate-700"
                >
                  触发：黑粉爆破
                </button>
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_fullattendance_crisis')}
                  className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-200"
                >
                  触发：全勤危机
                </button>
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_peer_roast')}
                  className="rounded-lg bg-orange-100 px-3 py-1.5 text-xs font-medium text-orange-700 hover:bg-orange-200"
                >
                  触发：同行挂炉
                </button>
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_anti_piracy')}
                  className="rounded-lg bg-sky-100 px-3 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-200"
                >
                  触发：防盗翻车
                </button>
                <button
                  type="button"
                  onClick={() => debugStartWriterEventChain('writer_comment_revolt')}
                  className="rounded-lg bg-fuchsia-100 px-3 py-1.5 text-xs font-medium text-fuchsia-700 hover:bg-fuchsia-200"
                >
                  触发：评论区逼宫
                </button>
              </div>
            </div>

            {/* 跨作品玩梗测试 */}
            <div className="mt-3 border-t border-slate-200 pt-3">
              <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-500">
                🔁 跨作品玩梗测试
                <span className="text-[10px] font-normal text-slate-400">
                  需先完结/太监一本书生成梗
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {state.unlockedMemes.length === 0 ? (
                  <span className="text-xs text-slate-400">暂无已解锁作者梗</span>
                ) : (
                  state.unlockedMemes.map((meme) => (
                    <button
                      key={meme.id}
                      type="button"
                      onClick={() => applyMemeHomageToActiveProject(meme.id)}
                      className="rounded-lg bg-emerald-100 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-200"
                    >
                      致敬：{meme.name}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 主体：桌面为 P 社式固定视口仪表盘；窄屏改为整页自然滚动，避免面板被压扁后无法操作 */}
      <main className="flex-1 overflow-y-auto px-4 py-3 lg:overflow-hidden">
        <div className="grid grid-cols-1 gap-4 lg:h-full lg:grid-cols-12">
          {/* 左侧：个人档案式面板（核心状态 + 当前作品 + 生涯数据） */}
          <aside className="flex flex-col gap-4 pr-1 lg:h-full lg:overflow-y-auto lg:col-span-3">
            <AuthorArchivePanel
              stats={state.stats}
              authorProfile={authorProfile}
              activeTraits={state.activeTraits}
              onLearnSpecialty={chooseWritingSpecialty}
              activeProject={activeProject}
              writerCareerProfile={state.writerCareerProfile}
              pathSnapshot={pathSnapshot}
              inventory={state.inventory}
              maxEnergy={maxEnergy}
              maxStress={maxStress}
              onOpenWriterWork={() => setWriterWorkOpen(true)}
            />
          </aside>

          {/* 中间：限时奇遇 + 当前时段核心决策 */}
          <div className="flex flex-col gap-3 lg:h-full lg:overflow-hidden lg:col-span-6">
            {availableEncounterChain && (
              <div className="shrink-0">
                <EncounterBanner
                  chain={availableEncounterChain}
                  day={state.day}
                  actionable={!state.actedThisSlot && !state.partTimeLock}
                  blockHint={
                    state.partTimeLock
                      ? '今日精力被压榨'
                      : state.actedThisSlot
                        ? '本时段已行动'
                        : undefined
                  }
                  onAccept={startEncounter}
                />
              </div>
            )}
            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              <DayActionPanel
                professionType={state.professionType}
                state={state}
                actions={availableActions}
                emergencyAction={emergencyAction}
                warningLine={PART_TIME_WARNING_LINE}
                realityPunchThreshold={REALITY_PUNCH_THRESHOLD}
                activeProject={activeProject}
                onChoose={chooseAction}
                onStartWork={() => setCreationOpen(true)}
                onOpenWriterWork={() => openWriterWorkshop()}
                onEmergency={doEmergencyPartTime}
                onNext={advance}
                onBurst={() => applyWriterStrategy('writer_burst')}
                onEnableWater={enableWaterMode}
                onStoreDraft={storeDraft}
                onUseDraft={useDraftUpdate}
              />
            </div>
          </div>

          {/* 右侧：网文江湖 + 游戏日志，内部滚动（桌面分栏；窄屏改为自然高度，避免面板被压到无法操作） */}
          <div className="flex flex-col gap-4 lg:h-full lg:overflow-hidden lg:col-span-3">
            <div className="min-h-0 lg:flex-[55] lg:overflow-hidden">
              <PlatformEcosystemPanel
                source={platformShowcase}
                activeProject={activeProject}
                onOpenSite={setActiveSite}
              />
            </div>
            <div className="min-h-0 lg:flex-[45] lg:overflow-hidden">
              <GameLog logs={logs} />
            </div>
          </div>
        </div>
      </main>

      {/* P3-A 独立小说网站场景：z-40，低于必须优先处理的游戏弹窗（z-50） */}
      {activeSite && (
        <NovelSiteOverlay
          platformId={activeSite}
          source={platformShowcase}
          projects={state.careerProjects}
          activeProject={activeProject}
          onClose={() => setActiveSite(null)}
          onOpenWriterWorkshop={(platformId) => openWriterWorkshop(platformId)}
        />
      )}

      {/* 创作工坊弹窗：放入灵感卡牌 + 赌博转化 */}
      {creationOpen && (
        <CreationModal
          inventory={state.inventory}
          onPublish={(idx) => {
            publishWork(idx)
            setCreationOpen(false)
          }}
          onClose={() => setCreationOpen(false)}
        />
      )}

      {/* 网络作家写作工坊：开新书 / 更新连载 / 完本太监 */}
      <WriterWorkModal
        isOpen={writerWorkOpen}
        onClose={() => setWriterWorkOpen(false)}
        activeProject={activeProject}
        initialPlatformId={writerWorkPlatform}
        platforms={OPEN_PLATFORM_LIST}
        marketTrend={state.marketTrend}
        inspirations={state.inspirations}
        unlockedMemes={state.unlockedMemes}
        energy={state.stats.energy}
        stress={state.stats.stress}
        maxEnergy={maxEnergy}
        maxStress={maxStress}
        actedThisSlot={state.actedThisSlot}
        writerCareerProfile={state.writerCareerProfile}
        authorProfile={authorProfile}
        onStartProject={(platformId, draft) => {
          startWriterProject({ platformId, draft })
          setWriterWorkOpen(false)
        }}
        onApplyStrategy={(actionId) => {
          applyWriterStrategy(actionId)
          setWriterWorkOpen(false)
        }}
        onInjectInspiration={(inspirationId) => {
          applyInspirationToActiveProject(inspirationId)
          setWriterWorkOpen(false)
        }}
        onHomageMeme={(memeId) => {
          applyMemeHomageToActiveProject(memeId)
          setWriterWorkOpen(false)
        }}
        onPublishDraft={publishActiveWriterDraft}
        onCompleteProject={() => {
          completeActiveWriterProject()
          setWriterWorkOpen(false)
        }}
        onAbandonProject={() => {
          abandonActiveWriterProject()
          setWriterWorkOpen(false)
        }}
      />

      {/* 事件链弹窗（进行中） */}
      {currentChain && currentStep && (
        <EventChainModal
          chain={currentChain}
          step={currentStep}
          stepIndex={stepDepth}
          totalSteps={currentChain.maxDepth}
          stats={state.stats}
          onSelect={selectOption}
        />
      )}

      {/* 简单事件弹窗（现实的铁拳 / 精神崩溃等） */}
      <EventModal
        event={pendingEvent}
        onClose={dismissEvent}
        onSelectOption={selectEventOption}
      />

      {/* 成就墙弹窗 */}
      {achievementOpen && (
        <AchievementModal
          unlockedIds={
            new Set([
              ...legacyProfile.unlockedAchievementIds,
              ...state.newUnlockedAchievementIds,
            ])
          }
          onClose={() => setAchievementOpen(false)}
        />
      )}

      {/* 年度总结弹窗 */}
      {state.pendingYearSummary && (
        <YearSummaryModal
          summary={state.pendingYearSummary}
          onContinue={continueToNextYear}
          onRetire={retireNow}
        />
      )}

      {/* 结局弹窗（游戏结束） */}
      {ending && (
        <EndingModal
          ending={ending}
          state={state}
          pathSnapshot={pathSnapshot}
          legacyPointsEarned={legacyPointsFor(ending)}
          totalLegacyPoints={legacyProfile.totalLegacyPoints + legacyPointsFor(ending)}
          settleError={settleError}
          onConfirm={(carriedCardId) => {
            void (async () => {
              const result = await settleEnding(carriedCardId)
              if (result.status === 'settled' || result.status === 'already_settled') {
                setSettleError(null)
                setSetupOpen(true)
                localStorage.removeItem('fs-current-profession')
                setCareerSetupOpen(true)
                setPendingProfession(null)
              } else if (result.status === 'save_error') {
                setSettleError(result.error)
              }
              // in_progress / no_ending：不推进界面
            })()
          }}
        />
      )}

      {/* 低频大额投资面板（住房 / 装备 / 培训 / 保险 / 公关） */}
      <AssetStoreModal
        isOpen={assetStoreOpen}
        onClose={() => setAssetStoreOpen(false)}
        state={state}
        actions={assetActions}
        activeProject={activeProject}
        onChoose={chooseAction}
      />

      {/* 开局职业选择 */}
      {careerSetupOpen && bootStatus === 'new_game' && (
        <CareerSelectModal
          onSelect={(profession) => {
            localStorage.setItem('fs-current-profession', profession)
            setPendingProfession(profession)
            setCareerSetupOpen(false)
            if (!setupOpen) {
              void (async () => {
                const result = await restart({ profession })
                if (result.status === 'started') {
                  setRestartError(null)
                } else if (result.status === 'save_error') {
                  // 写入失败：打开 LegacySetupModal 显示错误，让玩家重新尝试
                  setRestartError(result.error)
                  setSetupOpen(true)
                }
              })()
            }
          }}
        />
      )}

      {/* 二周目开局设置（结算后或本地有待用携带卡时） */}
      {setupOpen && pendingProfession && bootStatus === 'new_game' && (
        <LegacySetupModal
          legacyProfile={legacyProfile}
          startError={restartError}
          onStart={({
            identity,
            keptCardIds,
          }: {
            identity: StartingIdentity
            keptCardIds: string[]
          }) => {
            void (async () => {
              const result = await restart({
                profession: pendingProfession,
                identity,
                keptCardIds,
              })
              if (result.status === 'started') {
                setRestartError(null)
                setSetupOpen(false)
                localStorage.removeItem('fs-current-profession')
                setPendingProfession(null)
              } else if (result.status === 'save_error') {
                setRestartError(result.error)
              }
            })()
          }}
        />
      )}

      <WorldSelectModal
        open={worldSelectOpen}
        worlds={worldList}
        currentWorldId={runtimeWorldId}
        currentWorldSource={
          worldList.find((w) => w.worldId === runtimeWorldId)?.source ?? null
        }
        busy={worldSwitching}
        error={worldListError ?? worldActionError}
        notice={worldActionResult}
        onSelect={(worldId) => {
          void handleSelectWorld(worldId)
        }}
        onUpgrade={(worldId) => {
          void handleUpgradeWorld(worldId)
        }}
        onRollback={(worldId) => {
          void handleRollbackWorld(worldId)
        }}
        onCreateWorld={(name) => {
          void (async () => {
            setWorldCreating(true)
            try {
              const result = await createWorldV3({ worldName: name.trim() || undefined })
              if (result.status === 'blocked') {
                setWorldActionError(result.error)
                return
              }
              setWorldSelectOpen(false)
            } finally {
              setWorldCreating(false)
            }
          })()
        }}
        creating={worldCreating || worldCreationRunning}
        onClose={() => {
          if (!worldSwitching) setWorldSelectOpen(false)
        }}
      />
    </div>
  )
}
