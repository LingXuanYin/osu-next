import { defineConfig } from '@playwright/test'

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
