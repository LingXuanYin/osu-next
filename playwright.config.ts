import { defineConfig } from '@playwright/test'
import { firstRunDismissedStorage } from './tests/helpers/firstRunStorage41'

// issue #4：Node 侧（Playwright 的 runner 与 worker 进程）没有 Vite 的 define，测试钩子的编译期开关在这里打开。
// 配置文件先于测试文件载入；worker 进程里是否同样先载入，在 e2e 运行时验证（见 tools/local/README.md）。
globalThis.__OW_TEST_HOOKS__ = true

// Headless-browser smoke test config (SPEC.md 阶段9 集成验收的自动化替代手段). Runs against a
// production build served by `vite preview` — the same static output `vite build` would ship —
// rather than the dev server, so this also catches build-only breakage (e.g. missing dynamic
// import chunks) that `npm run dev` alone wouldn't surface.
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  // Forced to 1: repeatedly confirmed (see docs/PROGRESS.md) that running this suite's
  // timing-sensitive tests (gameplay-judgement*.spec.ts, hitsound.spec.ts, perf.spec.ts — anything
  // that drives real AudioClock-synced input or measures frame timing) under Playwright's default
  // multi-worker parallelism causes multiple headless Chromium instances to contend for CPU, which
  // desyncs their timing enough to produce false judgement/perf failures — reproduced even against
  // ruleset code independently proven correct in isolation. Determinism matters more than suite
  // wall-clock time here; do not raise this without re-verifying the timing-sensitive tests stay
  // stable under whatever parallelism you introduce.
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:4173',
    // 33：界面语言缺省按 navigator.languages 探测；存量 spec 读的是中文，所以全套固定在 zh-CN（`playwright.isolated.config.ts` 经 `...base.use` 继承这一处）。
    // 33 号票自己的 spec 用 `test.use({ locale })` 切别的语言。
    locale: 'zh-CN',
    // 41：存量 spec 从空存储开始，首次运行向导会挡住主菜单。每个浏览器上下文预置「设置库里 showFirstRunSetup = false」（玩家走完向导后的真实状态），
    // 产品代码里没有测试专用的分支。41 号 spec 用 `test.use({ storageState: FIRST_VISIT_STORAGE })` 覆盖，走新访客入口。机制与理由：`tools/local/README.md`「首次运行向导」。
    // `playwright.isolated.config.ts` 换了端口，要按它自己的 origin 重新给一份。
    storageState: firstRunDismissedStorage('http://localhost:4173'),
    trace: 'retain-on-failure',
  },
  webServer: {
    // --host 0.0.0.0 而不是默认的仅本地回环：开发机没有 GPU（见 docs/SPEC.md §0.2），
    // 真实的手感/帧率/动效验收必须在局域网另一台有显卡的机器上进行。默认监听只绑 ::1，
    // 于是每次跑测试时 playwright 起的这个 preview 都会把用户正在访问的局域网实例顶掉
    // （reuseExistingServer 复用的是端口，不是监听地址），验收方那边直接变成连不上。
    command: 'npm run preview -- --host 0.0.0.0 --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 30_000,
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
})
