// 335：分包加载失败的识别。
//
// 分包（动态 import 的 chunk，`browserAll-*`、`CanvasRenderer-*` 等；Worker 脚本）的文件名带内容哈希，发布时旧文件会被删掉。发布之前打开的页面，
// 如果还没加载过这些分包，之后的请求就是 404；浏览器会缓存失败的模块请求，所以页内重试没有用，只有刷新才能恢复。
//
// 识别分两路：
//   · 动态 import、Vite 预载 CSS 的失败，只看错误的文字（各家浏览器的文字不同）；
//   · 脚本本身取不到（Worker 脚本 404 等）的，由调用方抛 `ChunkLoadError`（类型判断）。
// 其余异常（包括分包内容解析失败的 SyntaxError、谱面本身的错误）一律不算，照旧显示原来的错误。

const PACKAGE_LOAD_FAILURE_PATTERNS: readonly RegExp[] = [
  // Chromium：Pixi 的 `import('./browserAll.mjs')` 之类动态 import 的网络失败。
  /Failed to fetch dynamically imported module/,
  // Firefox
  /error loading dynamically imported module/,
  // Safari
  /Importing a module script failed/,
  // Vite 预载 CSS 失败（`vite:preloadError` 事件的载荷）。
  /Unable to preload CSS for/,
]

/** 脚本取不到（Worker 脚本 404、网络失败）。`error` 事件是普通的 Event、没有 message 时，用它把这类失败交给刷新提示。 */
export class ChunkLoadError extends Error {
  constructor(script: string) {
    super(`chunk load failed: ${script}`)
    this.name = 'ChunkLoadError'
  }
}

/** 这个异常是不是分包加载失败（需要刷新页面才能恢复的那一类）。不是 `Error` 的一律不算。 */
export function isChunkLoadFailure(err: unknown): boolean {
  if (err instanceof ChunkLoadError) return true
  return err instanceof Error && PACKAGE_LOAD_FAILURE_PATTERNS.some((pattern) => pattern.test(err.message))
}
