import { mount } from 'svelte'
import './app.css'
import App from './App.svelte'
import { bindPersistence } from './settings/store.ts'
import { bindDocumentLanguage } from './i18n/index.ts'
import { preloadCurrentLanguageFonts } from './i18n/languageSwitch.ts'
import { createIdbStore } from './storage/kvStore.ts'
import { setStorageFailureSink, STORAGE_FAILURE_COPY } from './storage/storageFailure.ts'
import { pushError } from './shell/notifications.ts'
import { installScreenUnitWriter } from './design/screenUnits.ts'
import { frameReads } from './shell/frameReads.ts'
import { prewarmPixiApp } from './engine/PixiApp.ts'
import { audioManager } from './audio/AudioManager.ts'
import { dismissBootSpinner, whenBootSpinnerPainted } from './boot/bootSpinner.ts'
import { BOOT_PRECOMPILE_RECORD, bootPrecompileNeeded } from './boot/bootPrecompile.ts'
import { currentBootBuildKey, startBootPrecompileInPage } from './boot/bootPrecompileInPage.ts'
import { isDiscordActivity, startDiscordActivity } from './channel/discord.ts'
import { isCohubApp } from './channel/neta.ts'
import { deviceProfile } from './platform/deviceProfile.ts'
import { registerServiceWorker, type ServiceWorkerEnv } from './platform/serviceWorker.ts'
import { handOffOAuthCallback } from './online/oauthPopup.ts'

// #199：osu! 授权在弹窗里进行时，回调页（地址栏带着授权结果）一加载就把结果交回主窗口，主窗口收下后这个弹窗自己关掉、不挂应用。
// 没人收下（这是一次整页回来的登录，或主窗口不在）就照常挂载，由 `appAccount.ts` 的 `startOsuAccount` 按整页流程处理。协议见 `online/oauthPopup.ts`。
const oauthHandedOff = handOffOAuthCallback(location.hash)
void oauthHandedOff.then((handedOff) => {
  if (handedOff) window.close()
})

// 46b：每帧最先跑的布局读取段，要排在任何逐帧循环之前，所以在挂载之前起（见 `shell/frameReads.ts`）。
frameReads.start()

// 两个全局缩放单位（46c）：`--s1`（外层）与 `--u`（屏幕层）写在 `:root` 上，挂载之前写好，之后随 resize 重写。
// 公式只在 `screenUnits.ts` 一份；`app.css` 里的工具栏高、设置抽屉宽等令牌是 `calc(var(--s1) * N)`，第一帧就要有值。
installScreenUnitWriter(window, document.documentElement.style)

// #159：设备档案写到根元素上（`data-input` = touch / desktop，`data-orientation` = portrait / landscape），样式按设备区分时读它们（`app.css` 的 `--safe-*` 一节）。
// 挂载之前写好，第一帧就对；之后随旋转、换指针设备更新。整页只订阅这一次，不退订。
deviceProfile.subscribe((profile) => {
  document.documentElement.dataset.input = profile.input
  document.documentElement.dataset.orientation = profile.orientation
})

// #159：PWA 的 service worker（`public/sw.js`）。只在生产构建、没有测试钩子时注册（条件与理由见 `platform/serviceWorker.ts`）；
// 等页面 `load` 之后再注册，不和启动抢网络与主线程。地址照 Vite 的 base（根域 `/`，GitHub Pages `/osu-next/`）。
{
  const container = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined
  // Discord Activity 里不注册：页面经 Discord 的代理与 URL 映射加载，缓存层夹在中间只会让映射后的请求更难排查。
  const swEnv: ServiceWorkerEnv = { production: import.meta.env.PROD, testHooks: __OW_TEST_HOOKS__, hasServiceWorker: container !== undefined && !isDiscordActivity() }
  const register = (): void => void registerServiceWorker(swEnv, import.meta.env.BASE_URL, container)
  if (document.readyState === 'complete') register()
  else window.addEventListener('load', register, { once: true })
}

// 存储失败的出口（10b 号票裁定 1）：存储层只调 sink，这里接到通知队列。必须排在第一次 IDB 调用之前——
// 下面 bindPersistence 的读就是启动期的第一次，启动期失败（隐私模式、indexedDB 不存在）也要出卡片。
// 同一类只留一张：固定 id，同 id 的新错误替换旧卡并重新计时（notifications.ts pushError）。
setStorageFailureSink((category) => {
  pushError(STORAGE_FAILURE_COPY[category], { id: 'storage-' + category })
})

// 设置的持久化桥接：32 号票交付了 `bindPersistence()`，但在 2026-09-13 之前**从来没人调用过**——
// 所有设置（包括改键）刷新页面即丢，改键端到端能过只是因为它经测试写钩子绕开了持久化。
//
// **先灌入、再挂载**：`bindPersistence` 先把 IndexedDB 里已存的值读进设置单例，再订阅后续变更写回。
// 若先挂载，组件第一次读到的是编译期默认值，只有订阅了变更的地方才会跟上，一次性读取的地方会
// 永远停在默认值上。不用顶层 `await`——Vite 默认构建目标不支持；读失败（隐私模式、配额满）时
// 照样挂载，设置退回默认值，不能因为存储不可用就白屏。读失败的卡片由边界上报（见上面的出口）。
const settingsLoaded = bindPersistence(createIdbStore<unknown>('settings', 'kv')).catch((err: unknown) => {
  console.warn('Settings persistence is unavailable; this session uses the default settings:', err)
})

// 260：这个浏览器第一次打开本构建时，启动期预编 GPU 程序（官方 `Loader.cs:117-144` 的 `ShaderPrecompiler` 的浏览器等效，leader 2026-11-19 裁定方案 B，
// 理由与清单见 `boot/bootPrecompile.ts`、`boot/BootPrecompile.svelte`）。记录里是本构建的标识就跳过（与上面设置的读取并行，回访的片头不因此后移）；
// 不是就等加载圈先交给合成器（编译之间它要能转），再一组一组挂不可见副本，全部光栅完（程序编完）再放下面 247 的链接，挂载照旧等链接。
// 首访的等待由 265 的加载圈承接。构建标识在模块执行之初读：之后应用和懒加载会往文档里插元素。
const bootBuildKeyNow = currentBootBuildKey()
const bootRecordStore = createIdbStore<string>(BOOT_PRECOMPILE_RECORD.db, BOOT_PRECOMPILE_RECORD.store)
// Discord Activity 的 iframe CSP 不放行 eval：Pixi 8 默认用 `new Function` 生成 uniform 同步代码，第一次建渲染器、编着色器就抛 EvalError，整屏空白。
// 只在本应用的 discordsays.com 主机上，赶在任何渲染器与预编之前载入官方的 `pixi.js/unsafe-eval`（换成不靠 eval 的实现）；
// 其余主机不加载，它是单独的分块，不进主包。载入失败照样往下走（只多一条错误日志）。
const pixiCspReady: Promise<unknown> = isDiscordActivity()
  ? import('pixi.js/unsafe-eval').catch((err: unknown) => console.error('[discord] pixi.js/unsafe-eval failed to load:', err))
  : Promise.resolve()
const bootPrecompile = pixiCspReady.then(() => bootPrecompileNeeded(bootRecordStore, bootBuildKeyNow)).then((needed) =>
  needed
    ? whenBootSpinnerPainted().then(() =>
        startBootPrecompileInPage(() => {
          // 写失败的卡片由存储层出；这里只是不让它变成未处理的拒绝（下次启动会再预编一次）。
          bootRecordStore.set(BOOT_PRECOMPILE_RECORD.key, bootBuildKeyNow).catch(() => undefined)
        }),
      )
    : null,
)

// 247：游玩用的渲染器在启动期建好（官方渲染器与着色器在启动的 `Loader` 里备好、编完才进片头，`osu.Game/Screens/Loader.cs:117-144`）。
// 这个浏览器的第一个 WebGL 上下文与扩展清单的初始化要停 GPU 进程主线程约 300 ms（远端），放在过渡屏里就是加载圈与 logo 停住的长帧；
// 游玩程序的链接同样放在这里（一个程序 GPU 进程停 100–200 ms，链接期间合成停帧，放在片头 / 主菜单 / 过渡屏里都看得见）。
// 放在这里，页面还没挂上任何东西，没有动画可停。链接是同步的（挂载前等计时器 / rAF 的话，装了假时钟的 spec 永远等不到）；
// 4 s 的上限只管建上下文那一段（远端冷浏览器建上下文加链接约 2 s；浏览器程序缓存热了之后链接只要几毫秒）。
//
// 265：这里的链接与下面的音频设备都是同步占主线程的活，排在加载圈交给合成器之后；否则脚本到得快时，它们在页面第一次绘制之前就占住主线程，
// 加载圈从头到尾画不出来（见 `boot/bootSpinner.ts` 的 `whenBootSpinnerPainted`，不经计时器 / rAF）。
// 260：首访时再排在预编副本光栅完之后（见上）。
const rendererReady = bootPrecompile.then((p) => p?.painted).then(() => whenBootSpinnerPainted()).then(() => {
  const linked = Promise.race([prewarmPixiApp(), new Promise<void>((resolve) => setTimeout(resolve, 4000))])
  // 254 F-N2：音频设备在启动期建好（官方在游戏启动时初始化音频设备，osu-framework `Audio/AudioManager.cs:182-199`）。
  // `new AudioContext()` 是同步的（本机 Windows 约 400 ms）：放在这里，页面上还没有应用画面，且与已经发出的 IndexedDB 读取同时进行；
  // 原来惰性建在主菜单第一次判拍读振幅时，主菜单出现后整屏停住约 0.4 s。还没有用户手势时 context 是 suspended，第一次手势时自动 resume（见 `AudioManager`）。
  // 建不出来（浏览器拒绝）时不能连带挡住挂载：这里只记一条告警，之后第一个用到音频的地方会再建一次、照常报错。
  try {
    audioManager.initialize()
  } catch (err: unknown) {
    console.warn('Audio device initialisation at startup failed; it will be retried on first use:', err)
  }
  return linked
})

// Discord Activity（`channel/discord.ts`）：在第一个请求之前把第三方请求改写到 Discord 代理；只在本应用的 discordsays.com 主机上加载 SDK。
const discordReady = isDiscordActivity()
  ? startDiscordActivity().catch((err: unknown) => console.error('[discord] activity setup failed:', err))
  : null

void Promise.all([settingsLoaded, rendererReady, discordReady])
  .finally(async () => {
    // #199：交给了主窗口的回调页不挂应用（它正在关闭）。
    if (await oauthHandedOff) return
    // #76：语言已是韩文时先等谚文字面（字体是 `font-display: block`，不等的话第一屏文字空白）；有上限，不会卡死启动。
    await preloadCurrentLanguageFonts()
    // 33：`<html lang>` 跟着界面语言。要排在灌入之后（读到的是已存的语言）、挂载之前（第一帧就是对的），之后随语言设置变更自己更新。
    bindDocumentLanguage(document.documentElement)
    // 265：启动等待期的加载圈（`index.html`）在片头挂上的同一刻收掉（官方 `Loader.cs:89-104`，偏差见 `boot/bootSpinner.ts`）。
    dismissBootSpinner()
    mount(App, { target: document.getElementById('app')! })
    // Neta Studio / Cohub App（`channel/neta.ts`）：把世界里打开、拖入或由 agent 调用的谱面包交给导入流程；只在 Cohub 的 App 主机上加载 SDK。
    if (isCohubApp()) void import('./channel/neta.ts').then((m) => m.startNetaChannel()).catch((err: unknown) => console.error('[neta] channel setup failed:', err))
    if (__OW_TEST_HOOKS__) {
      ;(window as unknown as { __owNetaPreview?: (what: string) => Promise<void> }).__owNetaPreview = (what) =>
        import('./channel/netaPreview.ts').then((m) => m.netaPreview(what as import('./channel/netaPreview.ts').NetaPreview))
    }
    // 260：应用挂上之后再过几帧卸掉预编副本，走完才记下本构建（`boot/bootPrecompile.ts`）。
    void bootPrecompile.then((p) => p?.release())
    // 140：`index.html` 里的着色器预热环在加载阶段已经画过；应用挂上、再画两帧之后摘掉（片头有自己的预热环兜底，见 `Intro.svelte`）。
    requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById('ow-shader-warmup')?.remove()))
  })
