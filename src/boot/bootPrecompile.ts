// 260：这个浏览器第一次打开本构建时，在启动期预编 GPU 程序（官方 `osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler` 的浏览器等效做法）。
//
// 浏览器 GPU 进程第一次画某种图元组合时，要同步编一个 Skia 程序（`shader_compile` → `driver_link_program`，每个 15–115 ms），编译期间合成停住、屏上动画全停。
// 254 量到主菜单第一次画（F-N4）约 30 个、第一次点 logo 展开（A-N1）二十几个。这里在启动期挂上不可见的副本（`BootPrecompile.svelte`，清单写在那里），
// 让 GPU 进程在片头之前把这些程序编掉；应用挂上、再过几帧之后卸掉。
//
// 只在第一次（leader 2026-11-19 裁定方案 B）：官方每次启动都跑 `ShaderPrecompiler`，但驱动缓存热了以后这一步几乎不花时间；浏览器里副本本身的光栅成本
// 即使 GPU 程序缓存热了也还在（每次启动片头晚约 1.2 s，`close-2026-11-14/c-boot.md`）。浏览器的 GPU 程序磁盘缓存跟着 profile 走，编过一次以后读一个约 1 ms，
// 所以「这个浏览器第一次打开本构建时预编、记一笔，之后靠磁盘缓存」才是等效行为。记录的值是构建标识（`bootBuildKey`）：样式或代码改了，要编的程序跟着变，
// 换构建后重新预编一次。第一次的等待由 265 的加载圈承接。
//
// 不拿副本来挡挂载：浏览器没有「程序编完了」的信号，按帧数等也不可靠——装了假时钟的 spec（119、125）里 rAF 与定时器都不走。副本在加载圈第一次出帧之前挂上，
// 它的光栅排在 GPU 进程里 247 的链接前面；挂载照旧等 247，片头随之后移（只在第一次）。
//
// 本文件只管调度与记录：要不要预编、挂副本、放行后等帧、超时兜底、打标记。依赖全部注入，单测见 `bootPrecompile.test.mts`。

/** trace 里的标记：挂副本时一个 `start`，卸掉时一个 `done`（`detail` 是结果）。端到端用它们读首屏时间、判有没有预编。 */
export const BOOT_PRECOMPILE_MARKS = {
  start: 'ow:boot:precompile:start',
  done: 'ow:boot:precompile:done',
} as const

/** 「这个浏览器已经为某个构建预编过」的记录：独立的 IndexedDB 库（不进设置库，设置的导入导出不该带上它），值是构建标识。 */
export const BOOT_PRECOMPILE_RECORD = { db: 'boot', store: 'kv', key: 'precompiledBuild' } as const

/** 放行（应用挂上）之后再等多少个渲染帧才卸副本：与 140 的 `ow-shader-warmup` 同样留在应用的头几帧之后，再多留两帧给 GPU 进程里排着的光栅。 */
export const BOOT_PRECOMPILE_FRAMES = 4
/** 放行之后帧一直不来（后台标签页）时最多等这么久，到点照样卸掉（不记录：副本可能没画出来）。 */
export const BOOT_PRECOMPILE_TIMEOUT_MS = 4000

/**
 * 构建标识：页面引用的模块脚本与样式表的地址，按文档顺序拼起来。生产构建的文件名带内容哈希，任何样式或代码改动都会换掉其中至少一个
 * （懒加载的块改了，入口块里引用它的文件名跟着变）。开发服务器下地址不带哈希，标识不变——开发时只在第一次预编。
 * 判哪些元素算数的规则只有这一处：`bootBuildKeyFromHtml`（端到端按构建产物的 `index.html` 预置记录用）与页内读 DOM 的
 * `bootBuildKeyAssets`（`bootPrecompileInPage.ts`）都走 `isBuildKeyAsset`。
 */
export function bootBuildKey(assetUrls: readonly string[]): string {
  return assetUrls.join('|')
}

/** 一个 `<script>` / `<link>` 元素算不算构建标识的一部分：`<script type="module" src>` 与 `<link rel="stylesheet" href>`。 */
export function isBuildKeyAsset(tag: string, attr: (name: string) => string | null): string | null {
  const t = tag.toLowerCase()
  if (t === 'script' && attr('type')?.toLowerCase() === 'module') return attr('src')
  if (t === 'link' && attr('rel')?.toLowerCase().split(/\s+/).includes('stylesheet')) return attr('href')
  return null
}

/** 从一份 HTML 文本算构建标识（与页内读 DOM 同一套规则）。只认双引号、单引号与无引号的属性值，够用于 Vite 产出的 `index.html`。 */
export function bootBuildKeyFromHtml(html: string): string {
  const urls: string[] = []
  for (const m of html.matchAll(/<(script|link)\b([^>]*)>/gi)) {
    const attrs = new Map<string, string>()
    for (const a of m[2]!.matchAll(/([^\s=/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) attrs.set(a[1]!.toLowerCase(), a[2] ?? a[3] ?? a[4] ?? '')
    const url = isBuildKeyAsset(m[1]!, (name) => attrs.get(name) ?? null)
    if (url) urls.push(url)
  }
  return bootBuildKey(urls)
}

/**
 * 要不要预编：记录里不是本构建的标识就要。读失败（隐私模式、IndexedDB 不可用）时不预编：记不住，就会每次启动都付这份代价，
 * 而第一次访问的现编只是慢一点（存储失败的卡片由存储层自己出）。
 */
export async function bootPrecompileNeeded(store: { get(key: string): Promise<unknown> }, buildKey: string): Promise<boolean> {
  try {
    return (await store.get(BOOT_PRECOMPILE_RECORD.key)) !== buildKey
  } catch {
    return false
  }
}

export type BootPrecompileResult = 'done' | 'timeout' | 'failed'

export interface BootPrecompileDeps {
  /** 挂上全部副本，返回卸掉它们的函数。 */
  attach(): () => void
  /** 下一个渲染帧（`requestAnimationFrame`）。 */
  nextFrame(callback: () => void): void
  /** 定时器，返回撤销函数。 */
  setTimer(callback: () => void, ms: number): () => void
  mark(name: string, detail?: string): void
  /** 副本完整地挂过、放行后的几帧也画过了：记下「本构建已预编」。超时（帧没来）与挂副本失败都不记。 */
  remember(): void
  /** 挂副本出错：报出去，但不拦着启动。 */
  reportError(err: unknown): void
}

export interface BootPrecompileHandle {
  /** 应用已经挂上：再过 `BOOT_PRECOMPILE_FRAMES` 帧卸掉副本。多次调用只算一次。 */
  release(): void
}

/** 立即挂上副本。永远不抛：挂副本失败只报出去，启动照常。 */
export function startBootPrecompile(deps: BootPrecompileDeps): BootPrecompileHandle {
  deps.mark(BOOT_PRECOMPILE_MARKS.start)
  let detach: (() => void) | null
  try {
    detach = deps.attach()
  } catch (err: unknown) {
    deps.reportError(err)
    deps.mark(BOOT_PRECOMPILE_MARKS.done, 'failed')
    return { release() {} }
  }
  let released = false
  const finish = (result: BootPrecompileResult): void => {
    if (!detach) return
    const d = detach
    detach = null
    cancelTimer()
    d()
    deps.mark(BOOT_PRECOMPILE_MARKS.done, result)
    if (result === 'done') deps.remember()
  }
  let cancelTimer: () => void = () => {}
  return {
    release() {
      if (released) return
      released = true
      cancelTimer = deps.setTimer(() => finish('timeout'), BOOT_PRECOMPILE_TIMEOUT_MS)
      let left = BOOT_PRECOMPILE_FRAMES
      const step = (): void => {
        if (!detach) return
        if (--left <= 0) finish('done')
        else deps.nextFrame(step)
      }
      deps.nextFrame(step)
    },
  }
}
