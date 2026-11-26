// 34c 段 A：导入入口的纯函数（不碰 DOM，不开浏览器）。三件事：
//   · classifyImportName：按文件名归类（谱面 / 皮肤 / 不认）；
//   · planDirectoryImport：把目录选择给的相对路径规划成「顶层归档」与「集合文件夹」；
//   · packFolderSet：把一个集合文件夹打成 .osz 字节，交给既有的导入本体 importOszFiles（不改导入本体）。
//
// 出处（票面 `.scratch/rebuild/issues/34c-drag-drop-import.md`「第一阶段审查」）：
//   · 扩展名：OsuGameBase.Importing.cs:33（分发按 ToLowerInvariant）；谱面 BeatmapImporter.cs:33（.osz、.olz）；
//     皮肤 SkinImporter.cs:39（.osk）；.osr 不收（裁定 8）。
//   · 目录：所选目录顶层、不递归（FileImportScreen.cs:196-197，裁定 2）；直接含 .osu 的子目录整个算一个集合，
//     否则往它的子目录里找（LegacyBeatmapImporter.cs:30-44，GetStableImportPaths）；所选目录本身不算集合。
//   · 非目标文件静默忽略（裁定 1）：归类为 null 的一律不进结果。

import { zipSync } from 'fflate'
import type { ImportFile } from './import.ts'

export type ImportKind = 'beatmap' | 'skin'

export interface DirectoryImportPlan {
  /** 所选目录顶层的归档；path 与入参相同，调用方据此取回文件字节。 */
  archives: { path: string; kind: ImportKind }[]
  /** 集合文件夹：root 是集合目录的相对路径；paths 是它下面的全部文件（含更深层的子目录）。 */
  folderSets: { root: string; paths: string[] }[]
}

/** 按文件名归类。扩展名取最后一个点之后的部分，不分大小写；不认的返回 null。 */
export function classifyImportName(name: string): ImportKind | null {
  const dot = name.lastIndexOf('.')
  if (dot < 0) return null
  switch (name.slice(dot).toLowerCase()) {
    case '.osz':
    case '.olz':
      return 'beatmap'
    case '.osk':
      return 'skin'
    default:
      return null
  }
}

/**
 * 入参是目录选择给的相对路径（webkitRelativePath：第一段是所选目录名，分隔符 `/`）。
 * 只有一段的路径不在所选目录下，忽略。输出按路径排序，与入参顺序无关。
 */
export function planDirectoryImport(paths: readonly string[]): DirectoryImportPlan {
  const roots = new Map<string, DirNode>()
  for (const p of paths) {
    const segs = p.split('/')
    if (segs.length < 2) continue
    const top = roots.get(segs[0]) ?? newNode(segs[0])
    roots.set(segs[0], top)
    let node = top
    for (let i = 1; i < segs.length - 1; i++) node = childOf(node, segs[i])
    node.files.push(p)
    if (fileName(p).toLowerCase().endsWith('.osu')) node.hasOsu = true
  }

  const archives: DirectoryImportPlan['archives'] = []
  const folderSets: DirectoryImportPlan['folderSets'] = []
  for (const top of roots.values()) {
    // 所选目录顶层的文件才看扩展名；更深层的归档不收（FileImportScreen.cs 不递归）。
    for (const file of top.files) {
      const kind = classifyImportName(fileName(file))
      if (kind) archives.push({ path: file, kind })
    }
    collectFolderSets(top, folderSets)
  }
  archives.sort((a, b) => compareText(a.path, b.path))
  folderSets.sort((a, b) => compareText(a.root, b.root))
  return { archives, folderSets }
}

/**
 * 把一个集合文件夹打成 .osz（zip，不压缩：谱面的音频、图片本身已压缩）。
 * root 是集合目录的相对路径（planDirectoryImport 的 folderSets[].root），entries 的 path 都以它开头；
 * 条目名相对 root、用 `/`；文件名取集合目录名加 .osz。
 */
export function packFolderSet(root: string, entries: readonly { path: string; data: Uint8Array }[]): ImportFile {
  const prefix = `${root}/`
  const files: Record<string, Uint8Array> = {}
  for (const e of entries) {
    if (!e.path.startsWith(prefix)) throw new Error(`packFolderSet: ${e.path} is not under the set directory ${root}`)
    files[e.path.slice(prefix.length)] = e.data
  }
  return { filename: `${fileName(root)}.osz`, data: toArrayBuffer(zipSync(files, { level: 0 })) }
}

interface DirNode {
  readonly path: string
  readonly dirs: Map<string, DirNode>
  /** 直接子文件（完整路径）。 */
  readonly files: string[]
  /** 直接子文件里有 .osu。 */
  hasOsu: boolean
}

function newNode(path: string): DirNode {
  return { path, dirs: new Map(), files: [], hasOsu: false }
}

/** 取直接子目录；没有就建一个。 */
function childOf(dir: DirNode, name: string): DirNode {
  const found = dir.dirs.get(name)
  if (found) return found
  const child = newNode(`${dir.path}/${name}`)
  dir.dirs.set(name, child)
  return child
}

/** 对一个目录（所选目录，或不成集合的中间目录）的每个子目录：直接含 .osu 的整个算一个集合；否则往下找。 */
function collectFolderSets(dir: DirNode, out: DirectoryImportPlan['folderSets']): void {
  for (const child of dir.dirs.values()) {
    if (child.hasOsu) out.push({ root: child.path, paths: allFiles(child).sort(compareText) })
    else collectFolderSets(child, out)
  }
}

function allFiles(root: DirNode): string[] {
  const out: string[] = []
  const stack: DirNode[] = [root]
  while (stack.length > 0) {
    const node = stack.pop() as DirNode
    for (const f of node.files) out.push(f)
    for (const child of node.dirs.values()) stack.push(child)
  }
  return out
}

function fileName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}

/** 代码单元序：与运行环境和区域设置无关，结果确定。 */
function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  if (bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength) return bytes.buffer as ArrayBuffer
  return bytes.slice().buffer as ArrayBuffer
}
