// 39l 皮肤库的纯函数（A 段）：列表、随机、上一个与下一个、判重的键、迁移的步骤计划。
//
// 不 import Svelte、Pixi、IndexedDB：输入全部由调用方传入（列表项、随机数、旧记录的键、库里已有的条目、
// 设置里的选中 id、写入/回读/删除/设选中的端口）。每个导出旁边写了出处：`SkinManager.cs:x-y` 是
// pinned-b11b274d 下的官方行号，「裁定 n」指 `.scratch/rebuild/issues/39l-skin-library-and-cycle.md`
// 的「第一阶段审查」一节。
//
// 调用方（B 段的存储、C 段的快捷键）要守一条约定：「当前选中」的设置项默认值是 ''（从未选过）。
// 用户明确选了内置时存 BUILTIN_SKIN_ID，不存 ''。迁移靠这一点区分「还没选」与「用户选过」，
// 默认值写成 BUILTIN_SKIN_ID 的话，迁移会把每个用户都当成「已选内置」，迁来的那套就不会被设为当前。

/** 内置皮肤的 id（裁定 7，照 Argon）：官方 `SkinInfo.ARGON_SKIN`（SkinInfo.cs:20），`ArgonSkin.CreateInfo` 用的也是它（ArgonSkin.cs:28）。 */
export const BUILTIN_SKIN_ID = 'CFFA69DE-B3E3-4DEE-8563-3C4F425C05D0'
/** 「随机」占位的 id：官方 `SkinInfo.RANDOM_SKIN`（SkinInfo.cs:24），列表里的位置见 SkinManager.cs:157。 */
export const RANDOM_SKIN_ID = 'D39DFEFB-477C-4372-B1EA-2BCEA5FB8908'
/** 内置的显示名（裁定 7 / N8）：官方名是 `osu! "argon" (2022)`（ArgonSkin.cs:29），本仓界面是中文，保留「内置默认外观」。 */
export const BUILTIN_SKIN_NAME = '内置默认外观'
/** 「随机」的显示名（裁定 7 / N9）：官方字面是 `<Random Skin>`（SkinManager.cs:73），本仓显示「随机皮肤」。 */
export const RANDOM_SKIN_NAME = '随机皮肤'

/** 列表项的种类：内置、「随机」占位、用户皮肤（裁定 7；官方 SkinManager.cs:151-166 的三类来源）。 */
export type SkinKind = 'builtin' | 'random' | 'user'

/** 列表里的一项（裁定 7）。 */
export interface SkinEntry {
  readonly id: string
  readonly name: string
  readonly kind: SkinKind
}

/** 库里的一套用户皮肤（裁定 7；排序只用到 id 与名字，官方取的是 SkinInfo.Name，SkinManager.cs:162）。 */
export interface UserSkinRef {
  readonly id: string
  readonly name: string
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
    .map((u): SkinEntry => ({ id: u.id, name: u.name, kind: 'user' }))
  return [
    { id: BUILTIN_SKIN_ID, name: BUILTIN_SKIN_NAME, kind: 'builtin' },
    { id: RANDOM_SKIN_ID, name: RANDOM_SKIN_NAME, kind: 'random' },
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

// FIPS 180-4 §4.2.2 的常数：前 64 个素数立方根的小数部分的前 32 位。
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const SHA256_H0 = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

/**
 * 纯 JS 的 SHA-256（FIPS 180-4），输出与 `crypto.subtle.digest('SHA-256', …)` 逐字节相同，小写十六进制。
 * 只为 `crypto.subtle` 不存在的环境准备：它只在安全上下文（https 或 localhost）里提供，局域网 http 的验收路径上没有。
 * 单测用 NIST 的向量与 Node 的 crypto 核过。
 */
export function sha256HexPure(input: ArrayBuffer): string {
  const msg = new Uint8Array(input)
  const padded = new Uint8Array(Math.ceil((msg.length + 9) / 64) * 64)
  padded.set(msg)
  padded[msg.length] = 0x80
  const view = new DataView(padded.buffer)
  const bits = msg.length * 8
  view.setUint32(padded.length - 8, Math.floor(bits / 0x100000000))
  view.setUint32(padded.length - 4, bits % 0x100000000)

  const H = new Uint32Array(SHA256_H0)
  const W = new Uint32Array(64)
  for (let off = 0; off < padded.length; off += 64) {
    for (let t = 0; t < 16; t++) W[t] = view.getUint32(off + 4 * t)
    for (let t = 16; t < 64; t++) {
      const x = W[t - 15]
      const y = W[t - 2]
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3)
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10)
      W[t] = W[t - 16] + s0 + W[t - 7] + s1
    }
    let a = H[0]
    let b = H[1]
    let c = H[2]
    let d = H[3]
    let e = H[4]
    let f = H[5]
    let g = H[6]
    let h = H[7]
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)
      const ch = (e & f) ^ (~e & g)
      const T1 = h + S1 + ch + SHA256_K[t] + W[t]
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const T2 = S0 + maj
      h = g
      g = f
      f = e
      e = (d + T1) >>> 0
      d = c
      c = b
      b = a
      a = (T1 + T2) >>> 0
    }
    H[0] += a
    H[1] += b
    H[2] += c
    H[3] += d
    H[4] += e
    H[5] += f
    H[6] += g
    H[7] += h
  }
  return Array.from(H, (word) => word.toString(16).padStart(8, '0')).join('')
}

/**
 * 判重的键（裁定 8）：`.osk` 原始字节的 SHA-256，小写十六进制（64 位）。
 * 官方用的是另一种算法：`ComputeHash` 对 HashableFileTypes（SkinImporter.cs:41，只有 .ini 与 .json）按文件名排序后
 * 拼接，再做 SHA-2（RealmArchiveModelImporter.cs:482-499；小写 hex，framework ExtensionMethods.cs:264-271）。
 * 本仓按裁定 8 用整个字节。
 * 优先用 `crypto.subtle.digest`（brief 指定的 Web Crypto）；它不存在时（非安全上下文）退到 `sha256HexPure`，结果相同。
 */
export async function skinKeyOf(bytes: ArrayBuffer): Promise<string> {
  if (globalThis.crypto?.subtle) {
    const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  }
  return sha256HexPure(bytes)
}

/** 库里一条带键的记录（id 与判重的键，裁定 8）。 */
export interface LibraryKeyed {
  readonly id: string
  readonly key: string
}

/**
 * 判重（裁定 8）：库里已有同键的条目，就复用它的 id，不新增。官方 `CheckForExisting` 按 Hash 查
 * （RealmArchiveModelImporter.cs:571-572），命中后复用已有项（:412-419）。没有同键的返回 null。
 */
export function reuseIdForKey(existing: readonly LibraryKeyed[], key: string): string | null {
  const hit = existing.find((e) => e.key === key)
  return hit ? hit.id : null
}

/** 迁移计划的一步（裁定 10）：写入库、回读核对、设选中、删旧记录，按这个顺序。 */
export type MigrationStep =
  | { readonly kind: 'write'; readonly id: string; readonly key: string }
  | { readonly kind: 'readback'; readonly id: string; readonly key: string }
  | { readonly kind: 'select'; readonly id: string }
  | { readonly kind: 'deleteLegacy' }

/** `planMigration` 的输入（裁定 10：旧记录有没有、库里已有哪些、设置里的选中 id）。 */
export interface MigrationInput {
  /** 旧的单条记录的键（`skinKeyOf` 算出来的）；没有旧记录为 null。 */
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
        if (got !== step.key) throw new Error(`回读不一致：${step.id}`)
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
