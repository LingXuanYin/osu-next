// 260：浏览器里的启动期预编（要不要预编、调度见 `bootPrecompile.ts`，副本见 `BootPrecompile.svelte`）。
import { flushSync, mount, unmount } from 'svelte'
import BootPrecompile from './BootPrecompile.svelte'
import { whenAnimationsPainted } from './bootSpinner.ts'
import { bootBuildKey, isBuildKeyAsset, startBootPrecompile, type BootPrecompileHandle } from './bootPrecompile.ts'

/** 全部副本光栅完最多等多久（ms）：远端冷浏览器全部副本约 2.2–2.5 s 的编译。到点照样往下走（247 的链接、挂载），只是剩下的编译会落进片头。 */
const ATTACH_PAINT_CAP_MS = 6000
/** 每组最多等多久（ms）：一组的编译远端约 0.1–0.6 s。 */
const STEP_PAINT_CAP_MS = 1500

/** 本页的构建标识：文档里的模块脚本与样式表地址（规则见 `bootBuildKey`）。要在应用插入任何元素之前读——模块执行之初调。 */
export function currentBootBuildKey(doc: Document = document): string {
  const urls: string[] = []
  for (const el of doc.querySelectorAll('script, link')) {
    const url = isBuildKeyAsset(el.tagName, (name) => el.getAttribute(name))
    if (url) urls.push(url)
  }
  return bootBuildKey(urls)
}

export interface BootPrecompileInPage extends BootPrecompileHandle {
  /** 全部分组都挂上、各自第一次光栅完（程序编完）之后 resolve；247 的链接排在它后面，免得两边的编译交错、挂载之后片头的头几帧还在编副本。 */
  painted: Promise<void>
}

/** 在 `<body>` 末尾挂一份不可见的副本（与 `#app` 平级，应用的任何查询都碰不到它）。必须在屏幕单位（`--s1` / `--u`）写好之后调。 */
export function startBootPrecompileInPage(remember: () => void): BootPrecompileInPage {
  let host: HTMLElement | null = null
  let component: { advance(): boolean } | null = null
  const handle = startBootPrecompile({
    attach() {
      const el = document.createElement('div')
      el.id = 'ow-boot-precompile'
      document.body.appendChild(el)
      const mounted = mount(BootPrecompile, { target: el })
      host = el
      component = mounted
      return () => {
        component = null
        void unmount(mounted)
        el.remove()
      }
    },
    nextFrame: (callback) => void requestAnimationFrame(() => callback()),
    setTimer(callback, ms) {
      const id = setTimeout(callback, ms)
      return () => clearTimeout(id)
    },
    mark(name, detail) {
      performance.mark(name, detail === undefined ? undefined : { detail })
    },
    remember,
    reportError(err) {
      console.warn('Boot GPU program precompile could not start; first renders will compile on demand instead:', err)
    },
  })
  // 一组一组挂（官方「每个绘制帧只编一个」，`Loader.cs:114-116`，分组见 `BootPrecompile.svelte`）：等这组光栅完再挂下一组，编译之间合成器出得了帧。
  // 总上限到了就把剩下的一次挂完、不再等。
  const painted = (async () => {
    const started = performance.now()
    for (;;) {
      const left = ATTACH_PAINT_CAP_MS - (performance.now() - started)
      if (left > 0) await whenAnimationsPainted(host, document, Math.min(left, STEP_PAINT_CAP_MS))
      const c = component as { advance(): boolean } | null
      if (!c?.advance()) return
      flushSync()
    }
  })()
  return { release: () => handle.release(), painted }
}
