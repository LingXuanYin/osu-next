import { defineConfig } from '@playwright/test'
import base from './playwright.config'
import { firstRunDismissedStorage } from './tests/helpers/firstRunStorage41'
import {
  OW_GPU_CHANNEL,
  OW_GPU_LAUNCH_ARGS,
  OW_GPU_LAUNCH_ENV,
  OW_GPU_IGNORE_DEFAULT_ARGS,
} from './tools/local/chromium-gpu-args.mjs'

// 给实现 agent 跑**自己票的那几条** spec 用的隔离配置（2026-09-13 起，4.5 接线波）。
// 主配置 `playwright.config.ts` 固定服务 `dist/` 与 4173 端口——多个 agent 共用会互相顶下线、
// 也会测到别人刚构建的 dist/。这里改成每个 agent 自己的构建目录与端口，主配置一个字都不动。
//
// 用法（端口与目录必须是派活时分到你名下的，不许用 4173）：
//   npx vite build --mode e2e --outDir .tmp/<票号>-dist
//   OW_E2E_PORT=<端口> OW_E2E_DIST=.tmp/<票号>-dist npx playwright test -c playwright.isolated.config.ts tests/<你的>.spec.ts
//
// 全量门禁也走这份配置：leader 用 `node tools/local/e2e.mjs gate <端口> --gpu --trace off`（tools/local/README.md「常用命令」）。
//
// OW_E2E_GPU=1：注入 tools/local/chromium-gpu-args.mjs 里验证过的真 GPU 启动参数（按平台分支：
// Windows 是 D3D11 + 独显 LUID；Linux + NVIDIA 是 gl-egl，诊断记录都在该文件头注释）。仅 WebGL（本项目 PixiJS 8 用的就是这个）验证过。
//
// 2026-10-12 起通常经 `node tools/local/e2e.mjs` 调用，它会把下面三个环境变量都按槽位填好。
const port = Number(process.env.OW_E2E_PORT)
const dist = process.env.OW_E2E_DIST
if (!Number.isInteger(port) || port === 4173 || !dist) {
  throw new Error('playwright.isolated.config.ts 需要 OW_E2E_PORT（≠ 4173）与 OW_E2E_DIST')
}

const useGpu = process.env.OW_E2E_GPU === '1'

// 失败现场（error-context.md、截图、trace）按槽位分开存：Playwright 每次开跑都会清空 outputDir，
// 共用仓库根的 test-results/ 时，任何一个槽位开跑都会抹掉别的槽位刚留下的失败现场——2026-10-13
// 本机门禁里 3 条红用例的 error-context.md 就是被随后的补跑这样清掉的。
const results = process.env.OW_E2E_RESULTS ?? `${dist.replace(/-dist$/, '')}-results`

// 整次运行的上限，低于 harness 后台任务的 2 小时上限：到点时 Playwright 自己收尾（打汇总、写 JSON
// reporter、关浏览器、拆 webServer）；被 harness 掐断则只结束外层 shell，Windows 上下面整棵进程树
// 留成孤儿、继续占着端口（2026-10-13 一次门禁，18 个进程，按 PID 收掉）。前台调用要在命令行用
// `--global-timeout <毫秒>` 给一个低于那次 Bash 超时的值；CLI 参数覆盖这里。
const globalTimeout = Number(process.env.OW_E2E_GLOBAL_TIMEOUT_MS ?? 6_600_000)

export default defineConfig({
  ...base,
  outputDir: results,
  globalTimeout,
  use: {
    ...base.use, // 含 `locale: 'zh-CN'`（33：存量 spec 读中文；单一来源在主配置）
    baseURL: `http://localhost:${port}`,
    // 41：预置的存储按本槽位的 origin 重给（主配置那份是 4173 的）。
    storageState: firstRunDismissedStorage(`http://localhost:${port}`),
    ...(useGpu
      ? {
          channel: OW_GPU_CHANNEL,
          launchOptions: {
            args: OW_GPU_LAUNCH_ARGS,
            ignoreDefaultArgs: OW_GPU_IGNORE_DEFAULT_ARGS,
            env: { ...process.env, ...OW_GPU_LAUNCH_ENV },
          },
        }
      : {}),
  },
  webServer: {
    command: `npx vite preview --outDir ${dist} --host 0.0.0.0 --port ${port} --strictPort`,
    url: `http://localhost:${port}`,
    // 不复用：端口上若已有别人的实例，宁可起不来报错，也不要测到别人的构建。
    reuseExistingServer: false,
    timeout: 30_000,
  },
})
