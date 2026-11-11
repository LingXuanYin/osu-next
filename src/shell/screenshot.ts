// 38f（DEBTS D303 的 `takeScreenshot`，审查裁定 5、补充裁定 10）：F12 截图。
//
// 官方 `osu.Game/Graphics/ScreenshotManager.cs`（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）：
//   · `:64-78` `OnPressed`：按键重复不处理；`TakeScreenshot` 先播快门音、再异步截图，返回 true；
//   · `:86-187` `TakeScreenshotAsync`：整帧截图（含 UI 与光标）→ 剪贴板 → 文件 → 通知「截图已保存」；
//   · `:148`、`:191-211`：文件名 `osu_{yyyy-MM-dd_HH-mm-ss}.png`（本地时间），重名加 `-i`，i 从 1 起。
//
// 浏览器里的落法（偏离，写进票面）：
//   · 只在**有游戏画布**的画面上做（游玩、观看回放）：画布这一帧存成 PNG 下载。取帧来源由 `Gameplay.svelte` 在画布存在期间登记
//     （`registerScreenshotSource`）；没有登记（主菜单、选歌页、结算页）= 不处理，F12 返回 false。
//   · 截图**只含画布，不含 DOM 层**（HUD、判定显示等 DOM 元素进不去）：浏览器取不到 DOM 的像素，要截就得加一个把 DOM 画成图的依赖，
//     官方截图又是整帧，那样也照不全，所以不加。
//   · 不写剪贴板（官方 `clipboard.SetImage` 在这里不做）。
//   · 不播快门音：样本属于 `osu-resources`，界面音效归 44（D401）。
//   · 重名只在本次会话里查（浏览器看不到下载目录）：同一秒的第二张起加 `-1`、`-2`；跨会话重名由浏览器自己改名。
//   · 通知：官方是 `NotificationOverlay.Post(SimpleNotification)`，这里走 `notifications.ts` 的通知托盘。

import { pushInfo } from './notifications.ts'
import { t } from '../i18n/index.ts'
import { ShellStrings } from '../i18n/strings/shell.ts'

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

/** 官方 `getWritableStream` 的文件名规则（:191-211）：`taken` 里已有同名就加 `-1`、`-2`……。 */
export function screenshotFileName(now: Date, taken: ReadonlySet<string>): string {
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  const plain = `osu_${stamp}.png`
  if (!taken.has(plain)) return plain
  for (let i = 1; ; i++) {
    const indexed = `osu_${stamp}-${i}.png`
    if (!taken.has(indexed)) return indexed
  }
}

/** 本次会话里用过的文件名册。 */
export interface ScreenshotNameBook {
  /** 取一个没用过的名字，并记下。 */
  reserve(now: Date): string
}

export function createScreenshotNameBook(): ScreenshotNameBook {
  const taken = new Set<string>()
  return {
    reserve(now) {
      const name = screenshotFileName(now, taken)
      taken.add(name)
      return name
    },
  }
}

/** 取一帧画布的 PNG；取不到给 `null`。来源要在同一个任务里完成「渲染 + 取位图」，WebGL 画布在任务结束之后缓冲区就清了。 */
export type ScreenshotSource = () => Promise<Blob | null>

/**
 * 取画布这一帧的 PNG：先 `renderNow()` 把这一帧画进绘制缓冲，再立刻 `toBlob`。
 * WebGL 画布的绘制缓冲在合成之后就清空，两步必须在同一个任务里、中间不让出；`toBlob` 在调用的那一刻就拷下位图，回调晚到也不要紧。
 * 重画一次与主循环里的最后一帧同一状态（`Gameplay.svelte` 的 resize 补帧也是这样做的，渲染对同一时刻是幂等的）。
 */
export function captureCanvasPng(canvas: Pick<HTMLCanvasElement, 'toBlob'>, renderNow: () => void): Promise<Blob | null> {
  renderNow()
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

const sources: ScreenshotSource[] = []

/** 登记一个取帧来源（画面上有游戏画布期间）。返回取消登记；多份同时存在时用最后登记的。 */
export function registerScreenshotSource(source: ScreenshotSource): () => void {
  sources.push(source)
  return () => {
    const index = sources.lastIndexOf(source)
    if (index >= 0) sources.splice(index, 1)
  }
}

/** 画面上有没有游戏画布（= F12 处不处理）。 */
export function canTakeScreenshot(): boolean {
  return sources.length > 0
}

export interface ScreenshotDeps {
  readonly now: () => Date
  readonly names: ScreenshotNameBook
  readonly download: (blob: Blob, filename: string) => void
  readonly notify: (message: string) => void
}

/** 取一帧、下载、通知。没有登记来源时什么也不做（调用方先问 `canTakeScreenshot`）。 */
export async function takeScreenshot(deps: ScreenshotDeps): Promise<void> {
  const source = sources[sources.length - 1]
  if (!source) return
  const blob = await source()
  if (blob === null) {
    deps.notify(t(ShellStrings.screenshotFailed))
    return
  }
  const name = deps.names.reserve(deps.now())
  deps.download(blob, name)
  deps.notify(t(ShellStrings.screenshotSaved, { name }))
}

const sessionNames = createScreenshotNameBook()

/** 生产用的依赖：本地时间、`<a download>`、通知托盘。 */
export function defaultScreenshotDeps(): ScreenshotDeps {
  return {
    now: () => new Date(),
    names: sessionNames,
    download(blob, filename) {
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = filename
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
    },
    notify(message) {
      pushInfo(message)
    },
  }
}
