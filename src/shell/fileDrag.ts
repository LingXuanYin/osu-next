// 34c 段 A：窗口级拖入的计数（纯函数，不碰 DOM）。
//
// 为什么计数而不是布尔：拖进子元素时，浏览器先对子元素发 dragenter、再对父元素发 dragleave。
// 只看最后一个事件会在元素边界闪烁。每个元素进入 +1、离开 -1；覆盖层可见 = 计数 > 0（段 B 接线时用）。
// 没有文件的拖动（文字、链接……）不改计数：覆盖层只为文件出现（票面裁定 1、10）。
// drop、dragend 结束拖动，一律归零：不论事件是否带文件，覆盖层都必须收起，否则会卡住。

export interface DragEventLike {
  readonly type: 'dragenter' | 'dragleave' | 'drop' | 'dragend'
  readonly hasFiles: boolean
}

/** 段 B 接线补的：这次拖动带不带文件（`dataTransfer.types` 含 `Files`）。`dragenter` / `dragover` 期间浏览器读不到文件内容，只能看 types。 */
export function dragCarriesFiles(types: ArrayLike<string> | undefined | null): boolean {
  return types != null && Array.from(types).includes('Files')
}

/** `DataTransfer` 里这里用到的那一小块（单测用假的）。 */
export interface DropTransferLike {
  readonly items?: ArrayLike<{
    readonly kind: string
    getAsFile(): File | null
    webkitGetAsEntry?(): { readonly isDirectory: boolean } | null
  }>
  readonly files?: ArrayLike<File>
}

/**
 * 段 B 接线补的：从 drop 的 `dataTransfer` 取文件，目录条目一律不要（票面裁定 7：拖入文件夹照官方忽略，整目录导入只走目录选择；
 * 否则一个叫 `x.osz` 的文件夹会被当成归档去读、读失败后记成坏文件）。必须在 drop 事件的同步回调里调用，事件结束后 `dataTransfer` 会被清空。
 * 没有 `items`（旧环境）时退回 `files`。
 */
export function filesFromDrop(dataTransfer: DropTransferLike | null | undefined): File[] {
  if (!dataTransfer) return []
  if (dataTransfer.items) {
    const out: File[] = []
    for (const item of Array.from(dataTransfer.items)) {
      if (item.kind !== 'file') continue
      if (item.webkitGetAsEntry?.()?.isDirectory) continue
      const file = item.getAsFile()
      if (file) out.push(file)
    }
    return out
  }
  return Array.from(dataTransfer.files ?? [])
}

export function nextDragDepth(depth: number, ev: DragEventLike): number {
  const d = Math.max(0, depth)
  if (ev.type === 'drop' || ev.type === 'dragend') return 0
  if (!ev.hasFiles) return d
  return ev.type === 'dragenter' ? d + 1 : Math.max(0, d - 1)
}
