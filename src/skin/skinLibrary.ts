// 39l 皮肤库的纯函数（A 段，修复轮 A2 改了判重）：列表、随机、上一个与下一个、导入的名字、判重的键与判定、迁移的步骤计划。
//
// 不 import Svelte、Pixi、IndexedDB：输入全部由调用方传入（列表项、随机数、旧记录的键、库里已有的条目、
// 设置里的选中 id、写入/回读/删除/设选中的端口）。SHA-256 经 `src/storage/sha256.ts`（Web Crypto 优先，
// 非安全上下文退到纯 JS）。每个导出旁边写了出处：`SkinManager.cs:x-y` 是 pinned-b11b274d 下的官方行号，
// 「裁定 n」指票面 `.scratch/rebuild/issues/39l-skin-library-and-cycle.md` 的「第一阶段审查」一节；「A 段审查裁定 n」指它的「A 段审查」一节
// （那里的裁定 2 取代第一阶段的裁定 8，名字规则、判重的键与判定都在它里面）。
//
// 调用方（B 段的存储、C 段的快捷键）要守一条约定：「当前选中」的设置项默认值是 ''（从未选过）。
// 用户明确选了内置时存 BUILTIN_SKIN_ID，不存 ''。迁移靠这一点区分「还没选」与「用户选过」，
// 默认值写成 BUILTIN_SKIN_ID 的话，迁移会把每个用户都当成「已选内置」，迁来的那套就不会被设为当前。
// 替换（判定为同键、文件不等）的顺序与迁移相同：写新的、回读、设选中、最后删旧的；任何一步失败，旧的保留。
// 本文件只给判定（dedupeDecision），这几步由 B 段实现。

import { sha256Hex } from '../storage/sha256.ts'
import { t } from '../i18n/index.ts'
import { ModesStrings } from '../i18n/strings/modes.ts'

/** 内置皮肤的 id（裁定 7，照 Argon）：官方 `SkinInfo.ARGON_SKIN`（SkinInfo.cs:20），`ArgonSkin.CreateInfo` 用的也是它（ArgonSkin.cs:28）。 */
export const BUILTIN_SKIN_ID = 'CFFA69DE-B3E3-4DEE-8563-3C4F425C05D0'
/** 「随机」占位的 id：官方 `SkinInfo.RANDOM_SKIN`（SkinInfo.cs:24），列表里的位置见 SkinManager.cs:157。 */
export const RANDOM_SKIN_ID = 'D39DFEFB-477C-4372-B1EA-2BCEA5FB8908'
/** 内置的显示名（裁定 7 / N8）：官方名是 `osu! "argon" (2022)`（ArgonSkin.cs:29），本仓内置的是自绘的默认外观，名字走文案表（zh「内置默认外观」）。取词在读的时候，不在模块加载时。 */
export function builtinSkinName(): string {
  return t(ModesStrings.skinBuiltinName)
}
/** 「随机」的显示名（裁定 7 / N9）：官方字面是 `<Random Skin>`（SkinManager.cs:73），本仓走文案表（zh「随机皮肤」）。 */
export function randomSkinName(): string {
  return t(ModesStrings.skinRandomName)
}

/** 列表项的种类：内置、「随机」占位、用户皮肤（裁定 7；官方 SkinManager.cs:151-166 的三类来源）。 */
export type SkinKind = 'builtin' | 'random' | 'user'

/** 列表里的一项（裁定 7）。 */
export interface SkinEntry {
  readonly id: string
  /** 名字（官方 `SkinInfo.Name`）：排序、删除确认框（SkinSection.cs:247）、改名输入框的初值用它。 */
  readonly name: string
  /** 48x：显示名（官方 `SkinInfo.ToString`，见 `skinDisplayString`）：设置页下拉的条目用它（SkinSection.cs:134）。内置与「随机」就是 `name`。 */
  readonly displayName: string
  readonly kind: SkinKind
}

/** 库里的一套用户皮肤（裁定 7；排序只用到 id 与名字，官方取的是 SkinInfo.Name，SkinManager.cs:162；作者只进显示名）。 */
export interface UserSkinRef {
  readonly id: string
  readonly name: string
  readonly creator: string
}

/** .NET `StringComparer.OrdinalIgnoreCase` 的近似（SkinManager.cs:162）：逐个码点取大写；大写后 UTF-16 长度变了就保留原字符（如 ß）。 */
function foldCase(s: string): string {
  let out = ''
  for (const ch of s) {
    const upper = ch.toUpperCase()
    out += upper.length === ch.length ? upper : ch
  }
  return out
}

/** 按 UTF-16 码元比较，与 .NET 的 ordinal 比较同序。 */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

/**
 * 列表 = 内置、「随机」、用户皮肤按名字不区分大小写排序（SkinManager.cs:145-170：:151-155 内置、:157 随机、
 * :159-166 用户皮肤、:160 过滤 DeletePending 与 Protected、:162 OrdinalIgnoreCase；裁定 7）。
 * 名字相同（只差大小写）时按 id 定序：官方 LINQ 的 OrderBy 是稳定排序，并列时保持 realm 的查询序，那个序没有定义，
 * 本仓改用 id，使同一批数据不论输入顺序如何都得到同一个列表。
 */
export function listSkins(userSkins: readonly UserSkinRef[]): SkinEntry[] {
  const users: SkinEntry[] = [...userSkins]
    .sort((a, b) => compareText(foldCase(a.name), foldCase(b.name)) || compareText(a.id, b.id))
    .map((u): SkinEntry => ({ id: u.id, name: u.name, displayName: skinDisplayString(u.name, u.creator), kind: 'user' }))
  return [
    // `name` 与 `displayName` 用 getter：设置页的下拉在模板里读它，语言切换后随之更新。
    { id: BUILTIN_SKIN_ID, get name() { return builtinSkinName() }, get displayName() { return builtinSkinName() }, kind: 'builtin' },
    { id: RANDOM_SKIN_ID, get name() { return randomSkinName() }, get displayName() { return randomSkinName() }, kind: 'random' },
    ...users,
  ]
}

/**
 * 随机（SkinManager.cs:172-198；裁定 1 与 N1）。候选 = 列表里不是「随机」、也不是当前的全部，内置也在内：
 * 官方候选池没有 Protected 过滤（:184-186），:183 的注释「only user skins」与代码不符，以代码为准。
 * 候选为空时回到内置（:188-192 切到 Argon，本仓的内置即 Argon，裁定 7）。
 * `rng()` 返回 [0, 1)，由调用方传入，单测可控（对应 :194 的 RNG.Next）。
 */
export function pickRandomSkinId(list: readonly SkinEntry[], currentId: string, rng: () => number): string {
  const candidates = list.filter((e) => e.kind !== 'random' && e.id !== currentId)
  if (candidates.length === 0) return BUILTIN_SKIN_ID
  const index = Math.min(candidates.length - 1, Math.floor(rng() * candidates.length))
  return candidates[index].id
}

/**
 * 上一个、下一个（SkinManager.cs:200-232；裁定 1 与票面更正 2）。在列表里按方向循环，跳过「随机」（:216-219）。
 * 当前不在列表里（:210 的 IndexOf 为 -1）时：往前（dir < 0）从下标 0 起再减一，落到最后一项（:213-214）；
 * 往后（dir > 0）从 -1 起再加一，落到第一项（:218）。
 * 返回要切到的 id；列表里没有别的可切时返回当前 id。
 */
export function cycleSkinId(list: readonly SkinEntry[], currentId: string, dir: 1 | -1): string {
  const n = list.length
  let i = list.findIndex((e) => e.id === currentId)
  if (i < 0 && dir < 0) i = 0
  for (let step = 0; step < n; step++) {
    i = (((i + dir) % n) + n) % n
    if (list[i].kind !== 'random') return list[i].id
  }
  return currentId
}

// ---- 导入的名字（A 段审查裁定 2）----

/**
 * 官方 `invalid_filename_chars`（ModelExtensions.cs:158-162），逐个照抄：`"`、`<`、`>`、`|`、NUL，U+0001 至 U+001F，
 * `:`、`*`、`?`、`\`、`/`，共 41 个。
 */
const INVALID_FILENAME_CHARS: readonly string[] = [
  '"', '<', '>', '|', '\u0000',
  '\u0001', '\u0002', '\u0003', '\u0004', '\u0005', '\u0006', '\u0007', '\u0008', '\u0009', '\u000a', '\u000b', '\u000c', '\u000d', '\u000e', '\u000f', '\u0010', '\u0011',
  '\u0012', '\u0013', '\u0014', '\u0015', '\u0016', '\u0017', '\u0018', '\u0019', '\u001a', '\u001b', '\u001c', '\u001d', '\u001e', '\u001f',
  ':', '*', '?', '\\', '/',
]

/** 官方 `GetValidFilename`（ModelExtensions.cs:179-184）：每个非法字符的所有出现都去掉。皮肤导入名与 48t 的主故事板文件名共用。 */
export function validFilename(s: string): string {
  let out = s
  for (const c of INVALID_FILENAME_CHARS) out = out.split(c).join('')
  return out
}

/**
 * 官方 `SkinInfo.ToString`（SkinInfo.cs:87-91）：`名字 (作者)`，作者为空时只有名字，两端去空白。
 * 官方的 `GetDisplayString()` 对 SkinInfo 没有专门分支，落到 `ToString()`（ModelExtensions.cs:37、:68-70）。
 * C# 的 Trim 与 JS 的 trim 去掉的空白字符集不完全相同，这里不处理这个差别。
 * 用处（48x）：导入名的判重（`skinImportName`）、列表项的显示名（设置页下拉，SkinSection.cs:134）、切换皮肤的屏显提示
 * （`getSkinDisplayName`，OsuGameBase.cs:439）、只导入一套时的完成通知（RealmArchiveModelImporter.cs:179）。
 */
export function skinDisplayString(name: string, creator: string): string {
  const author = creator === '' ? '' : `(${creator})` // SkinInfo.cs:89，string.IsNullOrEmpty
  return `${name} ${author}`.trim() // SkinInfo.cs:90
}

/** 官方的作者缺省值：`unknown_creator_string`（SkinImporter.cs:47）。 */
export const UNKNOWN_CREATOR = 'Unknown'

/** `skinImportName` 的输入。 */
export interface SkinImportNameInput {
  /** skin.ini 里的名字（官方 `instance.Configuration.SkinInfo.Name`，SkinImporter.cs:135）；缺省、null、空串都算没有。 */
  readonly iniName?: string | null
  /** skin.ini 里的作者（官方 `instance.Configuration.SkinInfo.Creator`，SkinImporter.cs:136）；缺省、null、空串都算没有。 */
  readonly iniCreator?: string | null
  /** 压缩包的文件名，如 `Foo.osk`（官方的 `item.Name`，即 ArchiveReader.Name，SkinImporter.cs:45、:137）。 */
  readonly archiveFileName: string
}

/**
 * 导入时的名字与作者（官方 `SkinImporter.checkSkinIniMetadata`，SkinImporter.cs:129-153；A 段审查裁定 2）。
 * 名字：skin.ini 的名字，没有就用文件名去掉 `.osk`。名字与文件名不同、也不是 lazer 导出的 `名字 (作者)` 时，
 * 名字后面加 ` [文件名]`。作者：skin.ini 的作者，没有就是 `Unknown`。
 */
export function skinImportName(input: SkinImportNameInput): { name: string; creator: string } {
  const { iniName, iniCreator, archiveFileName } = input
  const archiveName = archiveFileName.replace(/\.osk/gi, '') // SkinImporter.cs:137，Replace(".osk", "", OrdinalIgnoreCase)：全部出现都去掉
  let name = iniName ? iniName : archiveName // SkinImporter.cs:143
  const creator = iniCreator ? iniCreator : UNKNOWN_CREATOR // SkinImporter.cs:144
  // SkinImporter.cs:149-152。:150-151 的注释写明：lazer 导出的文件名就是这样来的，GetValidFilename 也兼顾了非 ASCII 的名字。
  if (archiveName !== name && archiveName !== validFilename(skinDisplayString(name, creator))) {
    name = `${name} [${archiveName}]` // SkinImporter.cs:153
  }
  return { name, creator }
}

// ---- 判重：键与判定（A 段审查裁定 2，取代第一阶段的裁定 8）----

/** 库里一条带键的记录（id 与判重的键）。 */
export interface LibraryKeyed {
  readonly id: string
  readonly key: string
}

/** 一个文件的路径与内容的 SHA-256（小写十六进制）。官方 `File.Hash` 的算法相同：RealmFileStore.cs:46，ComputeSHA2Hash 见 framework ExtensionMethods.cs:264-271。 */
export interface FileDigest {
  readonly path: string
  readonly sha: string
}

/** 库里一条判重用的记录：id、键、文件摘要（A 段审查裁定 2）。 */
export interface LibraryEntry extends LibraryKeyed {
  readonly files: readonly FileDigest[]
}

/** 导入中的一条：键与文件摘要（A 段审查裁定 2）。 */
export interface IncomingEntry {
  readonly key: string
  readonly files: readonly FileDigest[]
}

/**
 * 判定的结果（A 段审查裁定 2）：新增；复用库里 id 对应的那条；替换 id 对应的那条（写新的、回读、设选中、最后删旧的，由 B 段实现）。
 */
export type DedupeDecision =
  | { readonly kind: 'new' }
  | { readonly kind: 'reuse'; readonly id: string }
  | { readonly kind: 'replace'; readonly id: string }

/** 名字与作者之后、文件内容之前的分隔符（A 段审查裁定 2 的键格式）。 */
const NEWLINE = new Uint8Array([0x0a])

/** 参与键的文件（官方 `HashableFileTypes` = `.ini`、`.json`，SkinImporter.cs:41；RealmArchiveModelImporter.cs:487 的 `EndsWith(…, OrdinalIgnoreCase)`）。 */
const HASHABLE_FILE_RE = /\.(?:ini|json)$/i

/**
 * 皮肤的身份键（A 段审查裁定 2）：名字的 UTF-8、`\n`、作者的 UTF-8、`\n`，再接上路径以 .ini 或 .json 结尾（不区分大小写）的文件
 * 按路径排序后的内容，整体做 SHA-256，输出小写十六进制。图片等其它文件不进键。
 *
 * 对应官方 `ComputeHash`（RealmArchiveModelImporter.cs:482-499）：只哈希 `HashableFileTypes`（SkinImporter.cs:41），按文件名排序后拼接。
 * 偏离（A 段审查裁定 2）：官方的名字是通过重写 skin.ini 进入哈希的（SkinImporter.cs:159-160、:163-195、:194），本仓不重写 skin.ini，
 * 名字与作者直接进键。排序按 UTF-16 码元（`compareText`）：官方 :487 的 `OrderBy(f => f.Filename)` 没有指定比较器，取的是
 * .NET 默认的字符串比较（与文化相关），两边的顺序在大小写、符号上可能不同。本仓的键只在本仓内比较，这个差别不影响判重。
 */
export async function skinIdentityKey(input: {
  readonly name: string
  readonly creator: string
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array<ArrayBuffer> }[]
}): Promise<string> {
  const enc = new TextEncoder()
  const hashable = input.files.filter((f) => HASHABLE_FILE_RE.test(f.path)).sort((a, b) => compareText(a.path, b.path))
  return sha256Hex(concatBytes([enc.encode(input.name), NEWLINE, enc.encode(input.creator), NEWLINE, ...hashable.map((f) => f.bytes)]))
}

/** 逐个文件算 `FileDigest`，输出的顺序与输入相同。 */
export async function fileDigests(files: readonly { readonly path: string; readonly bytes: Uint8Array<ArrayBuffer> }[]): Promise<FileDigest[]> {
  return Promise.all(files.map(async (f) => ({ path: f.path, sha: await sha256Hex(f.bytes) })))
}

/**
 * 判定（A 段审查裁定 2）：
 * - 库里没有同键的 → new（官方 RealmArchiveModelImporter.cs:408-410，existing 为空就直接导入）；
 * - 同键、且两边文件按路径排序后，路径与摘要逐个相等 → reuse（:412-419；CanReuseExisting :590-594，getIDs/getFilenames :644-654）；
 * - 同键但不等 → replace（:422-424，旧的标待删，导入新的）。
 * 同键有多条时取数组里靠前的一条。官方 CheckForExisting（:571-572）还按 DeletePending 排序，本仓的库里没有待删标记，不建模。
 */
export function dedupeDecision(library: readonly LibraryEntry[], incoming: IncomingEntry): DedupeDecision {
  const hit = library.find((e) => e.key === incoming.key)
  if (hit === undefined) return { kind: 'new' }
  return sameFiles(hit.files, incoming.files) ? { kind: 'reuse', id: hit.id } : { kind: 'replace', id: hit.id }
}

/** 两边的文件按路径排序后，路径与摘要逐个相等。 */
function sameFiles(a: readonly FileDigest[], b: readonly FileDigest[]): boolean {
  if (a.length !== b.length) return false
  const sa = [...a].sort(byPath)
  const sb = [...b].sort(byPath)
  return sa.every((f, i) => f.path === sb[i].path && f.sha === sb[i].sha)
}

function byPath(x: { readonly path: string }, y: { readonly path: string }): number {
  return compareText(x.path, y.path)
}

function concatBytes(parts: readonly Uint8Array<ArrayBuffer>[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let off = 0
  for (const p of parts) {
    out.set(p, off)
    off += p.length
  }
  return out
}

/**
 * 迁移时库里同键的那条的 id；没有返回 null（裁定 10）。判重改用 dedupeDecision（A 段审查裁定 2），这里只剩迁移在用。
 * 官方 CheckForExisting 按 Hash 查：RealmArchiveModelImporter.cs:571-572。
 */
export function reuseIdForKey(existing: readonly LibraryKeyed[], key: string): string | null {
  const hit = existing.find((e) => e.key === key)
  return hit ? hit.id : null
}

// ---- 迁移（裁定 10）----

/** 迁移计划的一步（裁定 10）：写入库、回读核对、设选中、删旧记录，按这个顺序。 */
export type MigrationStep =
  | { readonly kind: 'write'; readonly id: string; readonly key: string }
  | { readonly kind: 'readback'; readonly id: string; readonly key: string }
  | { readonly kind: 'select'; readonly id: string }
  | { readonly kind: 'deleteLegacy' }

/** `planMigration` 的输入（裁定 10：旧记录有没有、库里已有哪些、设置里的选中 id）。 */
export interface MigrationInput {
  /**
   * 旧的单条记录的键。调用方用 `skinIdentityKey` 算：名字用旧记录存下的名字（旧记录没有原文件名，不走名字规则，A 段审查裁定 2）。
   * 没有旧记录为 null。
   */
  readonly legacyKey: string | null
  /** 库里已有的条目（id 与键）。 */
  readonly library: readonly LibraryKeyed[]
  /** 设置里的选中 id；'' 表示从未选过。 */
  readonly selectedId: string
  /** 新条目用的 id，由调用方传入（如 generateId()），保持本函数是纯的。 */
  readonly newId: string
}

/** 选中是否已经是「用户选过」的：内置，或库里某一条。'' 与指向已删条目的 id 都算没选过。 */
function selectionIsChosen(selectedId: string, library: readonly LibraryKeyed[]): boolean {
  return selectedId === BUILTIN_SKIN_ID || library.some((e) => e.id === selectedId)
}

/**
 * 迁移的步骤计划（裁定 10）：旧的那一套写成库里第一条；回读核对之后才设选中；最后才删旧记录。
 * - 没有旧记录：不做事，返回空计划。
 * - 库里已有同键的条目（上一轮写过、没走完）：不再写，只回读、按需设选中、删旧记录（重复执行幂等）。
 * - 选中已经是用户选过的（BUILTIN_SKIN_ID 或库里某条的 id）：不覆盖，不设选中。
 *   选中是 '' 或指向已不在库里的 id：视为没选过，设成迁来的那一条。
 */
export function planMigration(input: MigrationInput): MigrationStep[] {
  const { legacyKey, library, selectedId, newId } = input
  if (legacyKey === null) return []
  const reused = reuseIdForKey(library, legacyKey)
  const id = reused ?? newId
  const steps: MigrationStep[] = []
  if (reused === null) steps.push({ kind: 'write', id, key: legacyKey })
  steps.push({ kind: 'readback', id, key: legacyKey })
  if (!selectionIsChosen(selectedId, library)) steps.push({ kind: 'select', id })
  steps.push({ kind: 'deleteLegacy' })
  return steps
}

/** 执行计划用的端口（裁定 10）。失败一律抛错（reject）。`readback` 返回的是回读之后重算出的键，不是存下的键字段。 */
export interface MigrationPorts {
  /** 把旧记录的字节写成库里 id 对应的一条。 */
  write(id: string): Promise<void>
  /** 回读 id 对应条目的键；没有这一条返回 null。 */
  readback(id: string): Promise<string | null>
  /** 删掉本轮写入的那一条（回读不一致时的补偿）。 */
  remove(id: string): Promise<void>
  /** 把选中设成 id。 */
  select(id: string): Promise<void>
  /** 删掉旧记录。 */
  deleteLegacy(): Promise<void>
}

export interface MigrationFailurePolicy {
  readonly legacyKept: true
  readonly selectionChanged: boolean
}

/**
 * 每一步失败时的去向（裁定 10：任何一步失败，旧记录原样保留；重复执行幂等）。失败就停在这一步，后面的不做。
 * 旧记录只在 deleteLegacy 这一步被删，那一步失败时它也还在，所以 legacyKept 恒为 true。
 * 选中只在 select 成功后才变，所以 deleteLegacy 失败时选中已经是迁来的那一条。
 * select 失败时假定选中没变（端口抛错即视为没有写成）。
 */
export const MIGRATION_FAILURE_POLICY: Readonly<Record<MigrationStep['kind'], MigrationFailurePolicy>> = {
  write: { legacyKept: true, selectionChanged: false },
  readback: { legacyKept: true, selectionChanged: false },
  select: { legacyKept: true, selectionChanged: false },
  deleteLegacy: { legacyKept: true, selectionChanged: true },
}

/** `runMigrationPlan` 的结果（裁定 10）：成功，或停在哪一步、旧记录与选中的去向。 */
export type MigrationOutcome =
  | { readonly done: true }
  | {
      readonly done: false
      readonly failedAt: MigrationStep['kind']
      readonly legacyKept: true
      readonly selectionChanged: boolean
      /** 失败的原因（回读不一致时是一个 Error）。由调用方记录。 */
      readonly error: unknown
      /** 回读不一致后，补偿删除本轮写入的那一条也失败了，残留的那条的 id；其余情况为 null。 */
      readonly leftoverId: string | null
    }

/**
 * 按计划逐步执行，遇到第一个失败就停（裁定 10）。回读不一致（或回读抛错）时，如果本轮写过这一条，先删掉它再停，
 * 旧记录和选中都不动。成功返回 `{ done: true }`。
 */
export async function runMigrationPlan(plan: readonly MigrationStep[], ports: MigrationPorts): Promise<MigrationOutcome> {
  let wroteThisRun = false
  for (const step of plan) {
    try {
      if (step.kind === 'write') {
        await ports.write(step.id)
        wroteThisRun = true
      } else if (step.kind === 'readback') {
        const got = await ports.readback(step.id)
        if (got !== step.key) throw new Error(`Read-back mismatch: ${step.id}`)
      } else if (step.kind === 'select') {
        await ports.select(step.id)
      } else {
        await ports.deleteLegacy()
      }
    } catch (error) {
      let leftoverId: string | null = null
      if (step.kind === 'readback' && wroteThisRun) {
        try {
          await ports.remove(step.id)
        } catch {
          leftoverId = step.id
        }
      }
      return { done: false, failedAt: step.kind, ...MIGRATION_FAILURE_POLICY[step.kind], error, leftoverId }
    }
  }
  return { done: true }
}
