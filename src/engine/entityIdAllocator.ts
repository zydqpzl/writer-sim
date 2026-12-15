/**
 * 通用顺序实体 ID 分配器
 *
 * 从 platformEngine 的 P3-B1-A 实现原样提取，供正式平台引擎与 v3 迁移器共用：
 * - 只把 `prefix_正整数` 视为规范编号并参与最大序号计算；
 * - 序号用 BigInt 递增，避免超大旧编号的精度碰撞；
 * - 非标准 ID 仍进入占用集合，但不参与编号计算；
 * - 每次分配立即登记，不回填已有缺号。
 *
 * 纯函数式工厂：不读取时间、随机数或模块级可变状态。
 */
export function createSequentialEntityIdAllocator(
  prefix: string,
  existingIds: Iterable<string>,
): () => string {
  const occupied = new Set(existingIds)
  const canonicalId = new RegExp(`^${prefix}_([1-9]\\d*)$`)
  let maximum = 0n

  for (const id of occupied) {
    const match = canonicalId.exec(id)
    if (!match) continue
    const sequence = BigInt(match[1])
    if (sequence > maximum) maximum = sequence
  }

  let next = maximum + 1n
  return () => {
    let id = `${prefix}_${next}`
    while (occupied.has(id)) {
      next += 1n
      id = `${prefix}_${next}`
    }
    next += 1n
    occupied.add(id)
    return id
  }
}