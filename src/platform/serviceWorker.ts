// #159 第 1 节：PWA 的 service worker 注册。脚本本身是 `public/sw.js`（手写、不加依赖，缓存规则与更新方式写在它的头注释里），
// 清单是 `public/manifest.webmanifest`（`index.html` 里链接）。官方没有对应物（官方客户端不是网页）。
//
// 什么时候注册（`shouldRegisterServiceWorker`，单测覆盖）：
//   - 只在生产构建（`import.meta.env.PROD`）。`vite dev` 不注册：开发时缓存会让改动看不见。
//   - 带测试钩子的构建（`--mode e2e`，`__OW_TEST_HOOKS__` 为真）不注册：e2e 的 `page.route` 拦不到经 service worker 发出的请求，
//     缓存也会让同一浏览器上下文里的用例互相看到对方的产物。发布构建的 e2e（`e2e.mjs --release`）照常注册。
//   - 浏览器要有 `navigator.serviceWorker`（只在安全上下文里有：https 或 localhost；局域网 http 访问时没有，静默跳过）。
// 注册地址照 Vite 的 `base`（`import.meta.env.BASE_URL`）：根域构建是 `/sw.js`、作用域 `/`；GitHub Pages 构建是 `/osu-next/sw.js`、作用域 `/osu-next/`。
// 页面里的入口在 `main.ts`（读 `import.meta.env`，等页面 `load` 之后再注册，不和启动抢网络与主线程）。
// 注册失败只记一条告警，不出错误卡（离线缓存是锦上添花，失败不影响游玩）。

export interface ServiceWorkerEnv {
  /** `import.meta.env.PROD` */
  readonly production: boolean
  /** `__OW_TEST_HOOKS__` */
  readonly testHooks: boolean
  /** `'serviceWorker' in navigator` */
  readonly hasServiceWorker: boolean
}

export function shouldRegisterServiceWorker(env: ServiceWorkerEnv): boolean {
  return env.production && !env.testHooks && env.hasServiceWorker
}

/** 由 Vite 的 base 算出脚本地址与作用域（base 缺末尾斜杠时补上）。 */
export function serviceWorkerLocation(base: string): { readonly scriptUrl: string; readonly scope: string } {
  const scope = base.endsWith('/') ? base : `${base}/`
  return { scriptUrl: `${scope}sw.js`, scope }
}

export interface ServiceWorkerContainerLike {
  register(scriptUrl: string, options: { scope: string }): Promise<unknown>
}

/** 条件满足时注册；返回是否发起了注册。注册的 Promise 被拒时只记告警。 */
export function registerServiceWorker(env: ServiceWorkerEnv, base: string, container: ServiceWorkerContainerLike | undefined): boolean {
  if (!shouldRegisterServiceWorker(env) || container === undefined) return false
  const { scriptUrl, scope } = serviceWorkerLocation(base)
  container.register(scriptUrl, { scope }).catch((err: unknown) => {
    console.warn('Service worker registration failed; offline caching is unavailable this session:', err)
  })
  return true
}
