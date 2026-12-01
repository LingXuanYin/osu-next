import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// https://vite.dev/config/

// 80 号票：GitHub Pages 构建（`npm run build:pages` = `vite build --mode pages`）。站点发在 `https://lingxuanyin.github.io/suwebo/`
// （子路径），所以 base 是 `/suwebo/`；产物进 `dist-pages/`（不动 `dist/`，那是 preview 与 e2e 的目录）。
// Pages 版只在 mode 为 'pages' 时与普通构建不同，下面每一处差异都挂在 `mode === 'pages'` 上，普通构建与 dev 的行为一字不变：
//   - 不产出 source map：`build.sourcemap` 的默认值就是 false，这里在 Pages 下写明钉死，免得以后全局打开 map 时连带发布出去；
//   - 产物根目录带上 `LICENSE`、`THIRD-PARTY-NOTICES.md`（MIT 声明随产物走，`THIRD-PARTY-NOTICES.md` 头部要求保留）与空文件 `.nojekyll`
//     （GitHub Pages 默认用 Jekyll 处理，会丢掉下划线开头的文件与目录；有了它就原样发布）。
const PAGES_BASE = '/suwebo/'
const PAGES_OUT_DIR = 'dist-pages'
const PAGES_ROOT_FILES = ['LICENSE', 'THIRD-PARTY-NOTICES.md']

function pagesExtrasPlugin(): Plugin {
  return {
    name: 'pages-extras',
    apply: 'build',
    generateBundle() {
      for (const name of PAGES_ROOT_FILES) {
        this.emitFile({ type: 'asset', fileName: name, source: readFileSync(resolve(import.meta.dirname, name)) })
      }
      this.emitFile({ type: 'asset', fileName: '.nojekyll', source: '' })
    },
  }
}

// 253 E-N4：设置页页脚的版本号（官方 `SettingsFooter` 的 `BuildDisplay(game.Version)`）。取 `package.json` 的 `version`，构建期替换成字面量，见 `src/settings/buildInfo.ts`。
const APP_VERSION = (JSON.parse(readFileSync(resolve(import.meta.dirname, 'package.json'), 'utf8')) as { version?: string }).version ?? ''

export default defineConfig(({ mode, command }) => ({
  plugins: [svelte(), ...(mode === 'pages' ? [pagesExtrasPlugin()] : [])],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(APP_VERSION),
    // issue #4：测试钩子（`window.__ow*`）的编译期开关。dev 与 `--mode e2e` 为 true；默认构建与 `--mode pages` 为 false。
    // 构建时它是字面量，false 分支整段剥掉，产物里不剩 `__ow*` 名字。源码里每个钩子都必须写在 `if (__OW_TEST_HOOKS__)` 之内。
    __OW_TEST_HOOKS__: String(command === 'serve' || mode === 'e2e'),
    // e2e 构建的 `import.meta.env.MODE` 钉成 'production'：这个对象会被内联进产物（projectLinks.ts、buildInfo.ts 读它），
    // 不钉的话 e2e 产物与默认构建差几个字节，就不再是同一份代码。
    ...(mode === 'e2e' ? { 'import.meta.env.MODE': JSON.stringify('production') } : {}),
  },
  ...(mode === 'pages' ? { base: PAGES_BASE, build: { outDir: PAGES_OUT_DIR, sourcemap: false } } : {}),
  server: {
    watch: {
      // 2026-09-13：一个没关掉的 dev server 空转约 5 小时——它在监听整个仓库，而 agent 不断往
      // `.tmp/`（1.2 GB、几十个构建产物目录）里重写文件，监听器一直在重扫。这些目录不是源码。
      ignored: ['**/.tmp/**', '**/test-results/**', '**/playwright-report/**', '**/shots/**', '**/dist/**'],
    },
  },
  // `src/audio/stretchTrack.ts` 与 `src/audio/ui/uiSamplePrewarm.ts` 都起 ES module worker（worker 里有顶层 `import`），
  // 构建产物的 worker chunk 必须是 ES module 格式；这里显式钉死，避免未来默认值变动时静默退回 IIFE。
  worker: {
    format: 'es',
  },
}))
