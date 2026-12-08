/**
 * 多世界存档底座 · 运行时会话身份（W1-D3-A）
 *
 * 职责：
 * - 定义一次人生运行期的身份结构 `{ worldId, sessionId, runId }`；
 * - 提供 sessionId 生成；
 * - 提供请求身份与当前身份的一致性判断（纯函数）。
 *
 * 边界：
 * - 零依赖、零副作用（不触碰 localStorage、不依赖 React）；
 * - sessionId 只存在于运行时，不写入 GameSave，不修改存档 schema；
 * - 身份不一致时调用方必须丢弃请求，不得改写为当前身份。
 */

/** 一次存档写入请求所绑定的运行时身份 */
export interface SaveRequestIdentity {
  /** 当前世界标识 */
  worldId: string
  /** 当前世界中的一局人生标识（仅运行时） */
  sessionId: string
  /** 当前人生的存档标识（沿用既有 GameSave.runId 语义） */
  runId: string
}

/** 生成新的会话标识 */
export function createSessionId(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID()
  }
  return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

/**
 * 判断请求身份是否仍与当前有效身份一致。
 *
 * 任一侧为 null，或任一字段不一致，均返回 false。
 * 调用方在 false 时必须丢弃请求，不得读取最新快照绕过检查。
 */
export function isSameSaveIdentity(
  request: SaveRequestIdentity | null,
  current: SaveRequestIdentity | null,
): boolean {
  if (!request || !current) return false
  return (
    request.worldId === current.worldId &&
    request.sessionId === current.sessionId &&
    request.runId === current.runId
  )
}
