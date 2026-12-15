/**
 * P3-B1-B2：v2 → v3 纯迁移器与独立校验器专项自测
 *
 * 运行：npx tsx src/save/platformMigrationV3SelfTest.ts
 *
 * 覆盖任务书第十一节的全部夹具：
 * 真实新局存档、多日运行后的真实 v2 结构、同名作者/作品、重复 ID 各场景、
 * 特殊与非标准编号、悬空引用、异常榜单、作者指针冲突、经营数值无损、
 * 输入不可变与确定性、版本链与幂等性，以及 B1 已封存的四组 365 日旧档迁移。
 *
 * 本测试不改动正式游戏逻辑，也不接入正式存档读写链。
 */

import type { AuthorMeme } from '../types/career'
import type {
  BoardType,
  Leaderboard,
  NPCCreator,
  NPCInteraction,
  PlatformEcosystemState,
  PlatformRumor,
} from '../types/platform'
import type { GameSave } from './saveTypes'
import {
  LEGACY_SAVE_SCHEMA_VERSION,
  SAVE_SCHEMA_VERSION,
} from './saveTypes'
import type { GameSaveV3 } from './saveTypesV3'
import { CANDIDATE_V3_SCHEMA_VERSION } from './saveTypesV3'
import {
  isSchemaVersionCompatible,
  validateGameSave,
} from './saveValidator'
import { deserializeSave, serializeSave } from './saveSerializer'
import { buildNewRunSnapshot } from './newRunSnapshot'
import { createDefaultLegacyProfile } from '../data/legacy'
import { generateInitialNpcs } from '../engine/platformEngine'
import {
  LONG_SIMULATION_GOLDENS,
} from '../engine/platformBehaviorLongBaseline'
import {
  clone,
  makePlayerProject,
  makeUnlockedMeme,
  runLongPlatformSimulation,
  stableStringify,
  utf8Bytes,
  withSeededRandom,
} from '../engine/platformBehaviorTestKit'
import { migrateV2ToV3 } from './platformMigrationV3'
import type { MigrationV3Result } from './platformMigrationV3'
import { validateGameSaveV3 } from './platformValidatorV3'

let passed = 0
let failed = 0

function assert(condition: boolean, name: string): void {
  if (condition) {
    passed++
    console.log(`  ✓ ${name}`)
  } else {
    failed++
    console.log(`  ✗ ${name}`)
  }
}

function section(title: string): void {
  console.log(`\n--- ${title} ---`)
}

/* ============================================================
 * 通用夹具工具
 * ============================================================ */

const EMPTY_ECOSYSTEM: PlatformEcosystemState = {
  npcs: [],
  leaderboards: [],
  rumors: [],
  interactions: [],
  memeTrends: [],
}

/** 构造一份真实合法的新局 v2 存档，并替换平台生态。 */
function makeSave(
  ecosystem: Partial<PlatformEcosystemState> = {},
  overrides: Partial<GameSave> = {},
): GameSave {
  return withSeededRandom(900, () => {
    const { save } = buildNewRunSnapshot(
      createDefaultLegacyProfile(),
      { profession: 'WRITER' },
      1,
    )
    save.runId = 'run-v3-fixture'
    save.savedAt = 1_700_000_000_000
    save.state.platformEcosystem = {
      ...EMPTY_ECOSYSTEM,
      ...ecosystem,
    }
    return { ...save, ...overrides }
  })
}

/** 固定属性夹具：只让 id / 平台 / 状态等按需覆盖。 */
function npc(overrides: Partial<NPCCreator> = {}): NPCCreator {
  return {
    id: 'npc_1',
    name: '同名作者',
    style: 'SPEED_RUN',
    currentBookTitle: '同名作品',
    platformId: 'ZHONGDIAN',
    hype: 50.5,
    wordCount: 100_000,
    quality: 60.25,
    commerciality: 55.5,
    memeValue: 40.75,
    readerRetention: 0.3,
    status: 'ACTIVE',
    consecutiveDailyUpdates: 10,
    bookAgeDays: 12,
    relationship: 0,
    hasMetPlayer: false,
    ...overrides,
  }
}

function entry(
  type: 'player' | 'npc',
  id: string,
  rank: number,
  score: number,
  title = `《${id}》`,
  author = '某人',
) {
  return { type, id, rank, score, title, author }
}

function board(
  boardType: BoardType,
  entries: ReturnType<typeof entry>[],
  platformId: NPCCreator['platformId'] = 'ZHONGDIAN',
  updatedDay = 7,
): Leaderboard {
  return { platformId, boardType, entries, updatedDay }
}

function interaction(
  id: string,
  npcId: string,
  overrides: Partial<NPCInteraction> = {},
): NPCInteraction {
  return {
    id,
    day: 3,
    platformId: 'ZHONGDIAN',
    npcId,
    npcName: '同名作者',
    type: 'PRAISE',
    text: `【中点】作者「${npcId}」在评论区公开 praise：写得不错`,
    effect: { hype: 4, retention: 0.01, relationshipDelta: 5 },
    ...overrides,
  }
}

function rumor(id: string, overrides: Partial<PlatformRumor> = {}): PlatformRumor {
  return {
    id,
    day: 4,
    platformId: 'ZHONGDIAN',
    text: `【中点】江湖传闻 ${id}`,
    involvesPlayer: false,
    ...overrides,
  }
}

function migrateOrThrow(save: GameSave): Extract<MigrationV3Result, { ok: true }> {
  const result = migrateV2ToV3(save)
  if (!result.ok) {
    throw new Error(
      `迁移意外失败：${result.errors.map((e) => `${e.path}: ${e.message}`).join('; ')}`,
    )
  }
  return result
}

function stateWithoutEcosystem(save: GameSave | GameSaveV3) {
  const { platformEcosystem: _ignored, ...rest } = save.state
  void _ignored
  return rest
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    for (const key of Object.keys(value as Record<string, unknown>)) {
      deepFreeze((value as Record<string, unknown>)[key])
    }
  }
  return value
}

function hasErrorOn(result: ReturnType<typeof validateGameSaveV3>, fragment: string): boolean {
  return result.errors.some((error) => error.path.includes(fragment))
}

function ecosystemBytes(ecosystem: unknown): number {
  return utf8Bytes(JSON.stringify(ecosystem))
}

/* ============================================================
 * 1. 正式版本常量与版本链
 * ============================================================ */

section('1. 正式存档版本仍为 v1/v2，v3 只是独立候选')
{
  assert(LEGACY_SAVE_SCHEMA_VERSION === 1, 'LEGACY_SAVE_SCHEMA_VERSION 仍为 1')
  assert(SAVE_SCHEMA_VERSION === 2, 'SAVE_SCHEMA_VERSION 仍为 2')
  assert(CANDIDATE_V3_SCHEMA_VERSION === 3, '候选 v3 版本常量为 3')
  assert(isSchemaVersionCompatible(CANDIDATE_V3_SCHEMA_VERSION) === false, '正式兼容判断仍不接受 v3')
  assert(isSchemaVersionCompatible(4) === false, '未来版本 4 不被正式兼容判断接受')

  const save = makeSave()
  assert(validateGameSave(save).valid, '夹具存档本身是合法 v2')

  const migrated = migrateOrThrow(save)
  const v3Check = validateGameSaveV3(migrated.save)
  assert(v3Check.valid, '空生态 v2 可迁移为合法 v3 候选')
  assert(migrated.save.schemaVersion === 3, '迁移输出 schemaVersion 为 3')

  // 已是 v3 的数据不能再次拆分
  const again = migrateV2ToV3(migrated.save as unknown as GameSave)
  assert(again.ok === false, '已是 v3 的存档不会被再次当作 v2 拆分')
  assert(
    again.ok === false && again.errors.some((e) => e.path === 'schemaVersion'),
    '重复迁移失败时给出 schemaVersion 路径',
  )

  const future = makeSave({}, { schemaVersion: 4 })
  const futureResult = migrateV2ToV3(future)
  assert(futureResult.ok === false, '未来版本 4 不会被误当 v2 迁移')
  assert(
    futureResult.ok === false && !('save' in futureResult),
    '迁移失败时不会返回任何可被误保存的候选存档',
  )

  // 结构损坏的旧生态在迁移入口即被拒绝，不产生半成品
  {
    const malformed = makeSave({
      npcs: [{ id: 'npc_1' } as unknown as NPCCreator],
    })
    const malformedResult = migrateV2ToV3(malformed)
    assert(
      malformedResult.ok === false &&
        !('save' in malformedResult) &&
        malformedResult.errors.some((e) => e.path.includes('npcs[0]')),
      '结构不完整的旧记录被拒绝且给出字段路径',
    )
  }

  // 非法旧档不得绕过原版本检查
  const broken = makeSave()
  ;(broken.state.stats as unknown as Record<string, unknown>).savings = 'oops'
  const restored = deserializeSave(serializeSave(broken))
  assert(restored.status === 'corrupted', '非法 v2 旧档在反序列化阶段仍被拒绝')
  assert(
    deserializeSave(serializeSave(migrated.save as unknown as GameSave)).status === 'incompatible',
    'v3 候选存档按正式链读取时明确判为不兼容',
  )
}

/* ============================================================
 * 2. v1 → v2 → v3 与真实多日 v2 结构
 * ============================================================ */

section('2. v1 → v2 → v3 链路')
{
  const npcs = withSeededRandom(7, (random) => generateInitialNpcs(4, random.rng))
  const legacy = makeSave({ npcs })
  legacy.schemaVersion = LEGACY_SAVE_SCHEMA_VERSION
  delete (legacy.state.writerCareerProfile.platformCareer as unknown as Record<string, unknown>).HEIMAO
  delete (legacy.state.yearStartSnapshot.writerCareerProfile.platformCareer as unknown as
    Record<string, unknown>).HEIMAO
  assert(validateGameSave(legacy).valid, '四平台 v1 夹具是合法旧档')

  const restored = deserializeSave(serializeSave(legacy))
  assert(restored.status === 'valid', 'v1 旧档可经现有链路恢复')
  if (restored.status === 'valid') {
    assert(restored.data.schemaVersion === SAVE_SCHEMA_VERSION, '现有链路把 v1 升级为 v2')
    const migrated = migrateOrThrow(restored.data)
    assert(migrated.diagnostics.outputAuthorCount === 20, 'v1→v2→v3 后作者数量为 20')
    assert(migrated.diagnostics.outputBookCount === 20, 'v1→v2→v3 后作品数量为 20')
    assert(validateGameSaveV3(migrated.save).valid, 'v1→v2→v3 结果为合法 v3 候选')
  }
}

/* ============================================================
 * 3. 真实生态拆分与经营数值无损
 * ============================================================ */

section('3. 作者/作品拆分与全部经营数值无损')
{
  const npcs = withSeededRandom(20261215, (random) => generateInitialNpcs(4, random.rng))
  const save = makeSave({ npcs })
  const migrated = migrateOrThrow(save)
  const authors = migrated.save.state.platformEcosystem.authors
  const books = migrated.save.state.platformEcosystem.books

  assert(authors.length === 20 && books.length === 20, '20 条旧记录拆成 20 作者 + 20 作品')

  const businessFields = [
    'hype',
    'wordCount',
    'quality',
    'commerciality',
    'memeValue',
    'readerRetention',
    'consecutiveDailyUpdates',
    'bookAgeDays',
    'status',
    'platformId',
  ] as const
  let businessLossless = true
  let identityLossless = true
  let pointerConsistent = true
  for (let i = 0; i < npcs.length; i++) {
    const source = npcs[i]
    const author = authors[i]
    const book = books[i]
    for (const field of businessFields) {
      if ((book as unknown as Record<string, unknown>)[field] !==
        (source as unknown as Record<string, unknown>)[field]) {
        businessLossless = false
      }
    }
    if (
      author.penName !== source.name ||
      author.style !== source.style ||
      author.relationship !== source.relationship ||
      author.hasMetPlayer !== source.hasMetPlayer ||
      book.publishedPenName !== source.name ||
      book.title !== source.currentBookTitle ||
      author.id !== source.id
    ) {
      identityLossless = false
    }
    if ((source.status === 'ACTIVE') !== (author.activeBookId !== null)) {
      pointerConsistent = false
    }
    if (author.activeBookId !== null && author.activeBookId !== book.id) {
      pointerConsistent = false
    }
  }
  assert(businessLossless, '全部作品经营数值无损转换')
  assert(identityLossless, '笔名、风格、关系、署名快照与标题无损转换')
  assert(pointerConsistent, 'ACTIVE 记录生成指针，其余记录指针为 null')
  assert(
    books.every((book) => book.id.startsWith('npcbook_')),
    '作品 ID 使用独立 npcbook_ 命名空间',
  )

  // 非生态数据与其余存档字段深比较
  const otherFieldsPreserved =
    stableStringify(stateWithoutEcosystem(save)) === stableStringify(stateWithoutEcosystem(migrated.save)) &&
    stableStringify(save.logs) === stableStringify(migrated.save.logs) &&
    stableStringify(save.eventChain) === stableStringify(migrated.save.eventChain) &&
    stableStringify(save.pendingEvent) === stableStringify(migrated.save.pendingEvent) &&
    save.endingId === migrated.save.endingId &&
    save.logIdSeed === migrated.save.logIdSeed &&
    save.eventIdSeed === migrated.save.eventIdSeed &&
    save.runId === migrated.save.runId &&
    save.gameVersion === migrated.save.gameVersion &&
    save.savedAt === migrated.save.savedAt
  assert(otherFieldsPreserved, '玩家状态、日志、事件链、runId 与种子全部原样保留')
  assert(validateGameSaveV3(migrated.save).valid, '拆分结果通过 v3 校验')
}

/* ============================================================
 * 4. 同名作者与同名作品
 * ============================================================ */

section('4. 同名作者与同名作品仍为独立实体')
{
  const save = makeSave({
    npcs: [
      npc({ id: 'npc_1', name: '同名作者', currentBookTitle: '同名作品' }),
      npc({ id: 'npc_2', name: '同名作者', currentBookTitle: '同名作品' }),
    ],
  })
  const migrated = migrateOrThrow(save)
  const { authors, books } = migrated.save.state.platformEcosystem
  assert(authors.length === 2 && books.length === 2, '同名记录拆成两个作者与两本作品')
  assert(new Set(authors.map((a) => a.id)).size === 2, '同名作者作者 ID 不同')
  assert(new Set(books.map((b) => b.id)).size === 2, '同名作品作品 ID 不同')
  assert(
    authors[0].penName === authors[1].penName && books[0].title === books[1].title,
    '名称相同但实体不合并',
  )
  assert(validateGameSaveV3(migrated.save).valid, '同名场景通过 v3 校验')
}

/* ============================================================
 * 5. 重复 ID 各场景
 * ============================================================ */

section('5. 重复旧编号：同平台、跨平台、完全相同、连续三条')
{
  // 同平台重复
  const samePlatform = makeSave({
    npcs: [
      npc({ id: 'npc_7', name: '甲' }),
      npc({ id: 'npc_7', name: '乙' }),
    ],
  })
  const sameResult = migrateOrThrow(samePlatform)
  const sameAuthors = sameResult.save.state.platformEcosystem.authors
  assert(
    sameAuthors.length === 2 && sameAuthors.every((a) => a.id !== 'npc_7'),
    '同平台重复 npc_7 的两条记录都不再独占争议编号',
  )
  assert(
    new Set(sameAuthors.map((a) => a.id)).size === 2,
    '同平台重复记录各自获得独立新编号',
  )
  assert(
    sameResult.diagnostics.reissuedAuthorIdCount === 2 &&
      sameResult.diagnostics.retainedUniqueAuthorIdCount === 0,
    '同平台重复场景诊断计数正确',
  )
  assert(
    sameAuthors[0].penName === '甲' && sameAuthors[1].penName === '乙',
    '重新发号保持原始记录顺序与各自数据',
  )
  assert(sameResult.save.state.platformEcosystem.books.length === 2, '两条记录各生成一本作品')

  // 跨平台重复
  const crossPlatform = makeSave({
    npcs: [
      npc({ id: 'npc_3', platformId: 'ZHONGDIAN' }),
      npc({ id: 'npc_3', platformId: 'KUAIYUE' }),
    ],
  })
  const crossResult = migrateOrThrow(crossPlatform)
  assert(
    crossResult.save.state.platformEcosystem.authors.every((a) => a.id !== 'npc_3'),
    '跨平台重复编号同样全部重新发号',
  )

  // 完全相同的重复记录
  const identical = npc({ id: 'npc_5', name: '复制人', currentBookTitle: '复制书' })
  const identicalSave = makeSave({ npcs: [clone(identical), clone(identical)] })
  const identicalResult = migrateOrThrow(identicalSave)
  const identicalAuthors = identicalResult.save.state.platformEcosystem.authors
  const identicalBooks = identicalResult.save.state.platformEcosystem.books
  assert(
    identicalAuthors.length === 2 && identicalBooks.length === 2,
    '两条完全相同的旧记录仍拆成两个作者与两本作品，不合并、不删除',
  )
  assert(
    identicalAuthors[0].id !== identicalAuthors[1].id &&
      identicalBooks[0].id !== identicalBooks[1].id,
    '完全相同的重复记录也获得不同作者与作品 ID',
  )
  assert(
    identicalBooks[0].wordCount === identicalBooks[1].wordCount &&
      identicalBooks[0].quality === identicalBooks[1].quality,
    '完全相同的重复记录保留各自经营数据',
  )

  // 连续三条及以上
  const triple = makeSave({
    npcs: [
      npc({ id: 'npc_9', name: '三连甲' }),
      npc({ id: 'npc_9', name: '三连乙' }),
      npc({ id: 'npc_9', name: '三连丙' }),
      npc({ id: 'npc_9', name: '三连丁' }),
    ],
  })
  const tripleResult = migrateOrThrow(triple)
  const tripleAuthors = tripleResult.save.state.platformEcosystem.authors
  assert(
    tripleAuthors.length === 4 &&
      new Set(tripleAuthors.map((a) => a.id)).size === 4 &&
      tripleAuthors.every((a) => a.id !== 'npc_9'),
    '连续四条重复记录各自独立发号且无人占用旧编号',
  )
  assert(
    tripleAuthors.map((a) => a.penName).join(',') === '三连甲,三连乙,三连丙,三连丁',
    '连续重复按原始记录顺序确定性发号',
  )
}

/* ============================================================
 * 6. 发号规则：保留唯一编号、冲突、缺口、超大与非标准
 * ============================================================ */

section('6. 作者及作品 ID 分配规则')
{
  // 唯一编号与待重发编号冲突：新号必须越过最大合法旧号
  const conflict = makeSave({
    npcs: [
      npc({ id: 'npc_7', name: '争议甲' }),
      npc({ id: 'npc_10', name: '正常十号' }),
      npc({ id: 'npc_7', name: '争议乙' }),
    ],
  })
  const conflictResult = migrateOrThrow(conflict)
  const conflictIds = conflictResult.save.state.platformEcosystem.authors.map((a) => a.id)
  assert(
    conflictIds[1] === 'npc_10',
    '唯一旧编号原样保留',
  )
  assert(
    conflictIds[0] === 'npc_11' && conflictIds[2] === 'npc_12',
    '重新发号不占用后续合法旧号，从最大旧号之后递增',
  )
  assert(
    conflictResult.save.state.platformEcosystem.books.map((b) => b.id).join(',') ===
      'npcbook_1,npcbook_2,npcbook_3',
    '作品 ID 按原记录顺序从 npcbook_1 开始分配',
  )

  // 编号缺口：不回填
  const gap = makeSave({
    npcs: [npc({ id: 'npc_1' }), npc({ id: 'npc_5' })],
  })
  const gapResult = migrateOrThrow(gap)
  assert(
    gapResult.save.state.platformEcosystem.authors.map((a) => a.id).join(',') === 'npc_1,npc_5',
    '唯一编号的缺口不回填',
  )

  // 超安全整数编号
  const huge = makeSave({
    npcs: [
      npc({ id: 'npc_9007199254740993', name: '超大甲' }),
      npc({ id: 'npc_9007199254740993', name: '超大乙' }),
    ],
  })
  const hugeResult = migrateOrThrow(huge)
  const hugeIds = hugeResult.save.state.platformEcosystem.authors.map((a) => a.id)
  assert(
    hugeIds[0] === 'npc_9007199254740994' && hugeIds[1] === 'npc_9007199254740995',
    '超大编号使用 BigInt 递增且不丢失精度',
  )

  // 非标准字符串与中文编号
  const nonStandard = makeSave({
    npcs: [
      npc({ id: 'npc_alpha' }),
      npc({ id: '中文编号' }),
      npc({ id: 'npc_01' }),
      npc({ id: 'npc_0' }),
      npc({ id: 'npc_2', name: '争议甲' }),
      npc({ id: 'npc_2', name: '争议乙' }),
    ],
  })
  const nonStandardResult = migrateOrThrow(nonStandard)
  const nonStandardIds = nonStandardResult.save.state.platformEcosystem.authors.map((a) => a.id)
  assert(
    nonStandardIds.slice(0, 4).join(',') === 'npc_alpha,中文编号,npc_01,npc_0',
    '非标准与中文编号作为不透明字符串原样保留',
  )
  assert(
    nonStandardIds[4] === 'npc_3' && nonStandardIds[5] === 'npc_4',
    '仅规范正整数参与最大序号计算，前导零与中文编号不参与',
  )
}

/* ============================================================
 * 7. 原型链敏感字符串 ID
 * ============================================================ */

section('7. constructor / __proto__ / toString 作为 ID')
{
  const specialIds = ['constructor', '__proto__', 'toString']
  const save = makeSave({
    npcs: specialIds.map((id) => npc({ id, name: `作者-${id}` })),
    interactions: specialIds.map((id, index) =>
      interaction(`interaction_${index + 1}`, id),
    ),
    leaderboards: [
      board(
        'NEW_BOOK',
        specialIds.map((id, index) =>
          entry('npc', id, index + 1, 100 - index),
        ),
      ),
    ],
  })
  const result = migrateOrThrow(save)
  const { authors, interactions, leaderboards } = result.save.state.platformEcosystem
  assert(
    authors.map((a) => a.id).join(',') === 'constructor,__proto__,toString',
    '特殊字符串 ID 原样保留为作者 ID',
  )
  assert(
    interactions.every((item) => item.attribution === 'AUTHOR'),
    '特殊字符串 ID 的互动仍能正确归属',
  )
  assert(
    interactions.map((item) => item.authorId).join(',') === 'constructor,__proto__,toString',
    '归属读取不会命中 Object 原型成员',
  )
  assert(
    leaderboards[0]?.entries.map((e) => e.id).join(',') === 'npcbook_1,npcbook_2,npcbook_3',
    '特殊字符串 ID 的榜单条目正确映射为作品 ID',
  )
  assert(
    ({}).constructor === Object &&
      !Object.prototype.hasOwnProperty.call(Object.prototype, 'npcId'),
    '迁移过程未污染 Object 原型',
  )
  assert(validateGameSaveV3(result.save).valid, '特殊字符串 ID 场景通过 v3 校验')
}

/* ============================================================
 * 8. 玩家项目与 NPC 同编号
 * ============================================================ */

section('8. 玩家项目与 NPC 编号相同')
{
  const playerProject = makePlayerProject()
  const save = makeSave({
    npcs: [npc({ id: playerProject.id, name: 'NPC 同名号' })],
    leaderboards: [
      board('NEW_BOOK', [
        entry('player', playerProject.id, 1, 99, playerProject.title, '你'),
        entry('npc', playerProject.id, 2, 90, 'NPC 书', 'NPC 同名号'),
      ]),
    ],
  })
  save.state.careerProjects = [playerProject]
  const projectsBefore = stableStringify(save.state.careerProjects)
  const result = migrateOrThrow(save)
  const { authors, books, leaderboards } = result.save.state.platformEcosystem
  assert(authors[0].id === playerProject.id, 'NPC 作者保留与玩家项目相同的编号')
  assert(leaderboards[0].entries[0].id === playerProject.id, '玩家榜单条目保留 WriterProject.id')
  assert(
    leaderboards[0].entries[0].type === 'player' &&
      leaderboards[0].entries[1].type === 'npc',
    '玩家与 NPC 条目类型保持区分',
  )
  assert(
    leaderboards[0].entries[1].id === books[0].id && books[0].id !== playerProject.id,
    'NPC 榜单条目改引用作品 ID，不与玩家项目混淆',
  )
  assert(
    stableStringify(result.save.state.careerProjects) === projectsBefore,
    '玩家项目数据未被迁移修改',
  )
  const check = validateGameSaveV3(result.save)
  assert(check.valid, '玩家与 NPC 同编号场景通过 v3 校验')
}

/* ============================================================
 * 9. 状态覆盖与空生态边界
 * ============================================================ */

section('9. 各种作品状态与空生态边界')
{
  const save = makeSave({
    npcs: [
      npc({ id: 'npc_1', status: 'ACTIVE' }),
      npc({ id: 'npc_2', status: 'COMPLETED' }),
      npc({ id: 'npc_3', status: 'ABANDONED' }),
      npc({ id: 'npc_4', status: 'HIATUS' }),
    ],
  })
  const result = migrateOrThrow(save)
  const { authors, books } = result.save.state.platformEcosystem
  assert(
    authors.map((a) => (a.activeBookId === null ? 'NULL' : 'POINTER')).join(',') ===
      'POINTER,NULL,NULL,NULL',
    '仅 ACTIVE 作品生成作者指针，已完结/弃更/停更指针为 null',
  )
  assert(
    books.map((b) => b.status).join(',') === 'ACTIVE,COMPLETED,ABANDONED,HIATUS',
    '四种合法作品状态全部保留',
  )
  assert(validateGameSaveV3(result.save).valid, '混合状态场景通过 v3 校验')

  const emptySave = makeSave()
  const emptyResult = migrateOrThrow(emptySave)
  const emptyCheck = validateGameSaveV3(emptyResult.save)
  assert(
    emptyCheck.valid &&
      emptyResult.diagnostics.outputAuthorCount === 0 &&
      emptyResult.diagnostics.outputBookCount === 0,
    '无作者、空生态的边界存档合法',
  )
}

/* ============================================================
 * 10. 互动归属与悬空引用
 * ============================================================ */

section('10. 互动归属、悬空引用与重号互动/传闻')
{
  const save = makeSave({
    npcs: [
      npc({ id: 'npc_1', name: '唯一作者', relationship: 30, hasMetPlayer: true }),
      npc({ id: 'npc_7', name: '重号甲' }),
      npc({ id: 'npc_7', name: '重号乙' }),
    ],
    interactions: [
      interaction('interaction_1', 'npc_1'),
      interaction('interaction_2', 'npc_7', { npcName: '重号原始名' }),
      interaction('interaction_3', 'npc_99', {
        npcName: '已消失作者',
        text: '【中点】指向不存在编号的旧互动原文',
      }),
      interaction('interaction_4', 'npc_1', { type: 'ROAST', text: '【中点】重复编号互动' }),
      interaction('interaction_4', 'npc_1', { type: 'CHAPTER_REC', text: '【中点】重复编号互动第二条' }),
    ],
    rumors: [
      rumor('rumor_1'),
      rumor('rumor_2'),
      rumor('rumor_2', { text: '【中点】重号传闻原文', involvesPlayer: true }),
    ],
  })
  const result = migrateOrThrow(save)
  const { authors, interactions, rumors, books } = result.save.state.platformEcosystem

  assert(interactions.length === 5, '互动记录数量与顺序完全保留')
  assert(
    interactions[0].attribution === 'AUTHOR' && interactions[0].authorId === 'npc_1',
    '唯一旧编号的互动被正确归属到作者',
  )
  assert(
    interactions[1].attribution === 'AMBIGUOUS_DUPLICATE' && interactions[1].authorId === null,
    '重号旧编号的互动标记 AMBIGUOUS_DUPLICATE 且不归属',
  )
  assert(
    interactions[1].npcId === 'npc_7' && interactions[1].npcName === '重号原始名' &&
      interactions[1].text.includes('praise'),
    '未归属互动保留原始编号、原文与作者名称快照',
  )
  assert(
    interactions[2].attribution === 'DANGLING' && interactions[2].authorId === null,
    '悬空旧编号的互动标记 DANGLING 且不归属',
  )
  assert(
    interactions[2].npcId === 'npc_99' &&
      interactions[2].text === '【中点】指向不存在编号的旧互动原文',
    '悬空互动原文与编号完整保留',
  )
  assert(
    authors.length === 3 && books.length === 3,
    '悬空引用不虚构作者或作品',
  )
  assert(
    authors.every((a) => a.id !== 'npc_99'),
    '悬空旧编号不会被新作者错误接管',
  )
  assert(
    interactions[0].effect?.hype === 4 &&
      authors[0].relationship === 30 &&
      authors[0].hasMetPlayer === true,
    '已生效的历史互动不重放、不重复结算关系与效果',
  )
  assert(
    result.diagnostics.attributedInteractionCount === 3 &&
      result.diagnostics.ambiguousDuplicateInteractionCount === 1 &&
      result.diagnostics.danglingInteractionCount === 1,
    '互动归属诊断计数正确',
  )

  assert(rumors.length === 3, '重复编号的传闻未被丢弃')
  assert(
    rumors[2].id === 'rumor_2' && rumors[2].text === '【中点】重号传闻原文',
    '重复传闻保留原编号与原文，不做静默覆盖',
  )
  assert(
    result.diagnostics.duplicateInteractionIdCount === 1 &&
      result.diagnostics.duplicateRumorIdCount === 1,
    '重复互动/传闻编号在诊断中明确报告',
  )
  assert(validateGameSaveV3(result.save).valid, '互动归属场景通过 v3 校验')
}

/* ============================================================
 * 11. 榜单转换与异常榜单快照
 * ============================================================ */

section('11. 正常榜单、局部异常榜单与全部异常榜单')
{
  const playerProject = makePlayerProject()
  const normalBoard = board('NEW_BOOK', [
    entry('npc', 'npc_1', 1, 120.5, '《甲书》', '甲'),
    entry('player', playerProject.id, 2, 110, playerProject.title, '你'),
    entry('npc', 'npc_2', 3, 99.25, '《乙书》', '乙'),
  ])
  const partialBoard = board('MONTHLY_TICKET', [
    entry('npc', 'npc_7', 1, 88, '《重号书》', '重号'),
    entry('npc', 'npc_1', 2, 70, '《甲书》', '甲'),
  ])
  const danglingBoard = board('READING', [
    entry('npc', 'npc_404', 1, 66, '《幽灵书》', '幽灵'),
  ])
  const save = makeSave({
    npcs: [
      npc({ id: 'npc_1', name: '甲' }),
      npc({ id: 'npc_2', name: '乙' }),
      npc({ id: 'npc_7', name: '重号甲' }),
      npc({ id: 'npc_7', name: '重号乙' }),
    ],
    leaderboards: [normalBoard, partialBoard, danglingBoard],
  })
  save.state.careerProjects = [playerProject]
  const result = migrateOrThrow(save)
  const { leaderboards, legacyLeaderboards, books } = result.save.state.platformEcosystem

  assert(leaderboards.length === 1, '只有无歧义榜单留在当前有效榜单中')
  assert(
    leaderboards[0].boardType === 'NEW_BOOK' && leaderboards[0].entries.length === 3,
    '正常榜单条目数量与顺序保留',
  )
  assert(
    leaderboards[0].entries[0].rank === 1 &&
      leaderboards[0].entries[0].score === 120.5 &&
      leaderboards[0].entries[0].title === '《甲书》' &&
      leaderboards[0].entries[0].author === '甲',
    '正常榜单保留历史排名、分数、标题与作者快照',
  )
  assert(
    leaderboards[0].entries[0].id === books[0].id,
    '正常榜单 NPC 条目改引用作品 ID',
  )
  assert(
    leaderboards[0].entries[1].id === playerProject.id &&
      leaderboards[0].entries[1].type === 'player',
    '正常榜单玩家条目保留原项目 ID',
  )

  assert(legacyLeaderboards.length === 2, '重号与悬空榜单全部转入只读快照')
  assert(
    legacyLeaderboards[0].reason === 'AMBIGUOUS_NPC_ENTRY' &&
      legacyLeaderboards[1].reason === 'AMBIGUOUS_NPC_ENTRY',
    '异常榜单记录明确原因',
  )
  assert(
    stableStringify(legacyLeaderboards[0].raw) === stableStringify(partialBoard) &&
      stableStringify(legacyLeaderboards[1].raw) === stableStringify(danglingBoard),
    '异常榜单的原始只读快照完整保留',
  )
  assert(
    legacyLeaderboards.every((snapshot) =>
      snapshot.raw.entries.every((rawEntry) => rawEntry.id === 'npc_7' || rawEntry.id === 'npc_1' || rawEntry.id === 'npc_404'),
    ),
    '异常快照保留原始旧编号，不改写为作品 ID',
  )
  assert(
    result.diagnostics.convertedLeaderboardCount === 1 &&
      result.diagnostics.legacyLeaderboardCount === 2,
    '榜单转换诊断计数正确',
  )
  assert(
    result.diagnostics.danglingReferenceCount === 1,
    '悬空榜单条目计入悬空引用诊断',
  )
  assert(validateGameSaveV3(result.save).valid, '含历史快照的 v3 通过校验')

  // 全部异常
  const allBad = makeSave({
    npcs: [npc({ id: 'npc_7' }), npc({ id: 'npc_7' })],
    leaderboards: [
      board('NEW_BOOK', [entry('npc', 'npc_7', 1, 10)]),
      board('RECOMMEND', [entry('npc', 'npc_7', 1, 9)]),
      board('READING', [entry('npc', 'npc_7', 1, 8)]),
    ],
  })
  const allBadResult = migrateOrThrow(allBad)
  assert(
    allBadResult.save.state.platformEcosystem.leaderboards.length === 0 &&
      allBadResult.save.state.platformEcosystem.legacyLeaderboards.length === 3,
    '全部异常榜单场景下有效榜单为空、快照完整',
  )
}

/* ============================================================
 * 12. v3 校验器负例
 * ============================================================ */

section('12. v3 校验器错误诊断')
{
  const base = migrateOrThrow(
    makeSave({
      npcs: [
        npc({ id: 'npc_1', name: '甲' }),
        npc({ id: 'npc_2', name: '乙' }),
        npc({ id: 'npc_3', name: '丙', status: 'COMPLETED' }),
      ],
      interactions: [interaction('interaction_1', 'npc_1')],
      leaderboards: [board('NEW_BOOK', [entry('npc', 'npc_1', 1, 100)])],
    }),
  ).save

  assert(validateGameSaveV3(base).valid, '校验器基准存档合法')

  // 作者指针指向已完结作品
  {
    const save = clone(base)
    save.state.platformEcosystem.authors[0].activeBookId =
      save.state.platformEcosystem.books[2].id
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'activeBookId'), '指针指向已完结作品被拒绝')
  }

  // 作者指针指向其他作者的作品
  {
    const save = clone(base)
    save.state.platformEcosystem.authors[0].activeBookId = save.state.platformEcosystem.books[1].id
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'activeBookId'), '指针指向他人作品被拒绝')
  }

  // 多本 ACTIVE 作品
  {
    const save = clone(base)
    save.state.platformEcosystem.books.push({
      ...save.state.platformEcosystem.books[0],
      id: 'npcbook_extra',
      authorId: save.state.platformEcosystem.authors[0].id,
      status: 'ACTIVE',
    })
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'authors[0].activeBookId'),
      '同一作者多本 ACTIVE 作品被拒绝',
    )
  }

  // 有 ACTIVE 作品但指针为 null
  {
    const save = clone(base)
    save.state.platformEcosystem.authors[0].activeBookId = null
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'activeBookId'),
      '存在 ACTIVE 作品却把指针置空被拒绝',
    )
  }

  // 孤立作品
  {
    const save = clone(base)
    save.state.platformEcosystem.books[1].authorId = 'npc_missing'
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'books[1].authorId'),
      '孤立作品（作者不存在）被拒绝',
    )
  }

  // 重复实体 ID
  {
    const save = clone(base)
    save.state.platformEcosystem.authors[1].id = save.state.platformEcosystem.authors[0].id
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'authors[1].id'), '作者 ID 重复被拒绝')
  }
  {
    const save = clone(base)
    save.state.platformEcosystem.books[1].id = save.state.platformEcosystem.books[0].id
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'books[1].id'), '作品 ID 重复被拒绝')
  }

  // 非法字段与缺失字段
  {
    const save = clone(base)
    ;(save.state.platformEcosystem.authors[0] as unknown as Record<string, unknown>).futureField = 1
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'authors[0].futureField'),
      '作者结构中的非法字段被拒绝',
    )
  }
  {
    const save = clone(base)
    delete (save.state.platformEcosystem.books[0] as unknown as Record<string, unknown>).title
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'books[0].title'),
      '作品缺少必需字段被拒绝',
    )
  }

  // 互动归属自相矛盾
  {
    const save = clone(base)
    save.state.platformEcosystem.interactions[0].attribution = 'DANGLING'
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'interactions[0].authorId'),
      '未归属互动却带有 authorId 被拒绝',
    )
  }
  {
    const save = clone(base)
    save.state.platformEcosystem.interactions[0].attribution = 'AUTHOR'
    save.state.platformEcosystem.interactions[0].authorId = 'npc_missing'
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'interactions[0].authorId'),
      '已归属互动指向不存在作者被拒绝',
    )
  }

  // 榜单引用不存在作品
  {
    const save = clone(base)
    save.state.platformEcosystem.leaderboards[0].entries[0].id = 'npcbook_missing'
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'leaderboards[0].entries[0].id'),
      'NPC 榜单条目引用不存在作品被拒绝',
    )
  }

  // 历史快照与当前榜单冲突
  {
    const save = clone(base)
    save.state.platformEcosystem.legacyLeaderboards.push({
      platformId: 'ZHONGDIAN',
      boardType: 'NEW_BOOK',
      updatedDay: 3,
      reason: 'AMBIGUOUS_NPC_ENTRY',
      raw: {
        platformId: 'ZHONGDIAN',
        boardType: 'NEW_BOOK',
        updatedDay: 3,
        entries: [entry('npc', 'npc_7', 1, 10)],
      },
    })
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'legacyLeaderboards[0]'),
      '历史快照与当前榜单重复占用被拒绝',
    )
  }

  // 平台生态之外的非生态字段损坏
  {
    const save = clone(base)
    ;(save.state.stats as unknown as Record<string, unknown>).savings = 'oops'
    const result = validateGameSaveV3(save)
    assert(
      !result.valid && hasErrorOn(result, 'state.stats.savings'),
      '校验器覆盖平台生态之外的游戏字段',
    )
  }

  // 作者风格/状态枚举
  {
    const save = clone(base)
    ;(save.state.platformEcosystem.authors[0] as unknown as Record<string, unknown>).style = 'UNKNOWN'
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'authors[0].style'), '非法作者风格枚举被拒绝')
  }
  {
    const save = clone(base)
    ;(save.state.platformEcosystem.books[0] as unknown as Record<string, unknown>).status = 'PAUSED'
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'books[0].status'), '非法作品状态枚举被拒绝')
  }

  // 版本错误
  {
    const save = clone(base) as unknown as Record<string, unknown>
    save.schemaVersion = 2
    const result = validateGameSaveV3(save)
    assert(!result.valid && hasErrorOn(result, 'schemaVersion'), '版本不为 3 时校验失败')
  }

  // 校验器不修改输入
  {
    const save = clone(base)
    const before = stableStringify(save)
    const bad = clone(base)
    bad.state.platformEcosystem.books[1].authorId = 'npc_missing'
    validateGameSaveV3(bad)
    assert(stableStringify(save) === before, '校验器不修改传入数据')
  }
}

/* ============================================================
 * 13. 输入不可变、确定性与副作用
 * ============================================================ */

section('13. 输入不可变、确定性与副作用')
{
  const save = makeSave({
    npcs: [npc({ id: 'npc_1' }), npc({ id: 'npc_1', name: '乙' }), npc({ id: 'npc_2' })],
    interactions: [interaction('interaction_1', 'npc_1')],
    leaderboards: [board('NEW_BOOK', [entry('npc', 'npc_2', 1, 80)])],
    rumors: [rumor('rumor_1')],
  })
  const before = stableStringify(save)
  const deepFrozen = deepFreeze(clone(save))
  const frozenBefore = stableStringify(deepFrozen)
  const first = migrateOrThrow(deepFrozen)
  const second = migrateOrThrow(deepFrozen)
  assert(stableStringify(deepFrozen) === frozenBefore, '深度冻结的输入在迁移后完全不变')
  assert(
    stableStringify(first.save) === stableStringify(second.save),
    '同一输入重复迁移得到完全一致的结果',
  )
  assert(stableStringify(first.diagnostics) === stableStringify(second.diagnostics), '诊断信息同样确定')

  const unfrozen = migrateOrThrow(save)
  assert(stableStringify(unfrozen.save) === stableStringify(first.save), '冻结与未冻结输入结果一致')
  assert(stableStringify(save) === before, '未冻结输入也未被修改')
  assert(
    (first.save.state.platformEcosystem as unknown) !==
      (deepFrozen.state.platformEcosystem as unknown),
    '输出不与输入共享平台生态引用',
  )

  // JSON 往返一致
  const roundTrip = JSON.parse(serializeSave(first.save as unknown as GameSave)) as GameSaveV3
  assert(validateGameSaveV3(roundTrip).valid, 'v3 序列化后重新解析仍通过校验')
  assert(
    serializeSave(roundTrip as unknown as GameSave) === serializeSave(first.save as unknown as GameSave),
    'v3 序列化往返结果完全一致',
  )

  // 迁移不消耗随机数
  {
    let calls = 0
    const original = Math.random
    Math.random = () => {
      calls++
      return original()
    }
    try {
      migrateOrThrow(clone(save))
    } finally {
      Math.random = original
    }
    assert(calls === 0, '迁移不消耗任何游戏随机数')
  }

  // 不访问 localStorage
  {
    const globalObject = globalThis as unknown as Record<string, unknown>
    const hadLocalStorage = Object.prototype.hasOwnProperty.call(globalObject, 'localStorage')
    const originalDescriptor = Object.getOwnPropertyDescriptor(globalObject, 'localStorage')
    Object.defineProperty(globalObject, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('迁移器不应访问 localStorage')
      },
    })
    let localStorageResult: MigrationV3Result | null = null
    let threw = false
    try {
      localStorageResult = migrateV2ToV3(clone(save))
    } catch {
      threw = true
    } finally {
      if (hadLocalStorage && originalDescriptor) {
        Object.defineProperty(globalObject, 'localStorage', originalDescriptor)
      } else {
        delete globalObject.localStorage
      }
    }
    assert(!threw && localStorageResult !== null && localStorageResult.ok, '迁移过程中不访问 localStorage')
  }
}

/* ============================================================
 * 14. 不同世界同 ID 独立转换
 * ============================================================ */

section('14. 不同世界相同编号互不污染')
{
  const worldA = makeSave({
    npcs: [npc({ id: 'npc_1', name: '世界甲作者' }), npc({ id: 'npc_1', name: '世界甲作者二' })],
  }, { runId: 'run-world-a' })
  const worldB = makeSave({
    npcs: [npc({ id: 'npc_1', name: '世界乙作者' })],
  }, { runId: 'run-world-b' })

  const resultA1 = migrateOrThrow(worldA)
  const resultB = migrateOrThrow(worldB)
  const resultA2 = migrateOrThrow(worldA)
  assert(
    stableStringify(resultA1.save) === stableStringify(resultA2.save),
    '同一世界重复迁移不受其他世界影响',
  )
  assert(
    resultB.save.state.platformEcosystem.authors[0].id === 'npc_1',
    '另一世界的唯一 npc_1 仍原样保留',
  )
  assert(
    resultA1.save.state.platformEcosystem.authors.every((a) => a.id !== 'npc_1'),
    '本世界重号的 npc_1 全部重新发号',
  )
  assert(
    resultA1.save.runId === 'run-world-a' && resultB.save.runId === 'run-world-b',
    '不同世界的存档身份互不影响',
  )
}

/* ============================================================
 * 15. B1 四组 365 日旧档迁移
 * ============================================================ */

section('15. 四组 365 日旧档迁移对照')
{
  for (const golden of LONG_SIMULATION_GOLDENS) {
    const playerProject = golden.hasPlayerProject ? makePlayerProject() : undefined
    const unlockedMemes: AuthorMeme[] = golden.hasPlayerProject ? [makeUnlockedMeme()] : []
    const simulation = runLongPlatformSimulation({
      seed: golden.seed,
      playerProject,
      unlockedMemes,
    })

    // 与正式 v2 存档结构一致：把模拟得到的最终生态放进真实新局存档
    const save = makeSave(simulation.finalState)
    save.state.day = simulation.simulatedDays + 1
    if (playerProject) save.state.careerProjects = [clone(playerProject)]

    const result = migrateOrThrow(save)
    const { authors, books, interactions, rumors, leaderboards, legacyLeaderboards } =
      result.save.state.platformEcosystem
    const check = validateGameSaveV3(result.save)

    const statusCount = (status: string) => books.filter((book) => book.status === status).length
    const bytesBefore = ecosystemBytes(simulation.finalState)
    const bytesAfter = ecosystemBytes(result.save.state.platformEcosystem)

    console.log(
      `  · ${golden.label}（seed=${golden.seed}）：` +
        `记录 ${simulation.finalNpcCount} → 作者 ${authors.length} / 作品 ${books.length}；` +
        `ACTIVE ${statusCount('ACTIVE')} 完结 ${statusCount('COMPLETED')} 弃更 ${statusCount('ABANDONED')} 停更 ${statusCount('HIATUS')}；` +
        `互动 ${interactions.length}，传闻 ${rumors.length}，榜单 ${leaderboards.length}+${legacyLeaderboards.length}；` +
        `体积 ${bytesBefore} → ${bytesAfter} 字节（${bytesAfter - bytesBefore >= 0 ? '+' : ''}${bytesAfter - bytesBefore}）`,
    )

    assert(
      authors.length === golden.finalNpcCount &&
        books.length === golden.finalNpcCount &&
        result.diagnostics.inputNpcRecordCount === golden.finalNpcCount,
      `${golden.label}：作者/作品数量与旧档 NPC 数量一致`,
    )
    assert(
      statusCount('ACTIVE') === golden.activeCount &&
        statusCount('COMPLETED') === golden.completedCount &&
        statusCount('ABANDONED') === golden.abandonedCount &&
        statusCount('HIATUS') === golden.hiatusCount,
      `${golden.label}：活跃/完结/弃更/停更数量与基线一致`,
    )
    assert(
      new Set(authors.map((a) => a.id)).size === authors.length &&
        new Set(books.map((b) => b.id)).size === books.length,
      `${golden.label}：作者与作品 ID 唯一`,
    )
    assert(
      interactions.length === simulation.finalState.interactions.length &&
        rumors.length === simulation.finalState.rumors.length &&
        stableStringify(rumors) === stableStringify(simulation.finalState.rumors),
      `${golden.label}：互动与传闻数量、内容及顺序保留`,
    )
    assert(
      leaderboards.length + legacyLeaderboards.length === simulation.finalState.leaderboards.length,
      `${golden.label}：榜单数量守恒`,
    )
    assert(
      result.diagnostics.attributedInteractionCount + 
        result.diagnostics.ambiguousDuplicateInteractionCount +
        result.diagnostics.danglingInteractionCount === interactions.length,
      `${golden.label}：每条互动都有明确归属判定`,
    )
    assert(
      books.every((book, index) => {
        const source = simulation.finalState.npcs[index]
        const author = authors[index]
        return (
          source !== undefined &&
          author !== undefined &&
          book.wordCount === source.wordCount &&
          book.quality === source.quality &&
          book.hype === source.hype &&
          book.authorId === author.id &&
          author.penName === source.name &&
          book.title === source.currentBookTitle
        )
      }),
      `${golden.label}：作品经营数值与作者身份逐条对应旧生态`,
    )
    assert(check.valid, `${golden.label}：迁移结果为合法 v3 候选`)
    if (playerProject) {
      assert(
        stableStringify(save.state.careerProjects) === stableStringify([playerProject]),
        `${golden.label}：玩家项目数据未被迁移修改`,
      )
      assert(
        leaderboards.every((item) =>
          item.entries.filter((e) => e.type === 'player').every((e) => e.id === playerProject.id),
        ),
        `${golden.label}：玩家榜单条目保留原项目 ID`,
      )
    }
  }
}

/* ============================================================
 * 汇总
 * ============================================================ */

console.log(`\n=== 结果：${passed} 通过，${failed} 失败 ===`)
if (failed > 0) {
  process.exit(1)
}