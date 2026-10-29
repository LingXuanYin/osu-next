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

export function nextDragDepth(depth: number, ev: DragEventLike): number {
  const d = Math.max(0, depth)
  if (ev.type === 'drop' || ev.type === 'dragend') return 0
  if (!ev.hasFiles) return d
  return ev.type === 'dragenter' ? d + 1 : Math.max(0, d - 1)
}
