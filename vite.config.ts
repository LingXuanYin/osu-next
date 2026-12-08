import { defineConfig, type Plugin } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// https://vite.dev/config/

// 80 号票：GitHub Pages 构建（`npm run build:pages` = `vite build --mode pages`）。站点发在 `https://lingxuanyin.github.io/osu-next/`
// （子路径），所以 base 是 `/osu-next/`；产物进 `dist-pages/`（不动 `dist/`，那是 preview 与 e2e 的目录）。
// Pages 版只在 mode 为 'pages' 时与普通构建不同，下面每一处差异都挂在 `mode === 'pages'` 上，普通构建与 dev 的行为一字不变：
//   - 不产出 source map：`build.sourcemap` 的默认值就是 false，这里在 Pages 下写明钉死，免得以后全局打开 map 时连带发布出去；
//   - 产物根目录带上 `LICENSE`、`THIRD-PARTY-NOTICES.md`（许可证与第三方声明随产物走）与空文件 `.nojekyll`
//     （GitHub Pages 默认用 Jekyll 处理，会丢掉下划线开头的文件与目录；有了它就原样发布）。
const PAGES_BASE = '/osu-next/'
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


// ---------------------------------------------------------------------------------------------------------------
// 渠道构建：`vite build --mode rednote`（小红书小工具）与 `vite build --mode devvit`（Reddit Devvit Web），
// 说明见 `tools/channels/README.md`。两者都按离线容器构建：经典脚本（IIFE，不要 `type="module"`）、ES2017、相对路径，
// 不联网、不用 Worker、不用 eval、内置一首谱面。下面每一处差异都挂在渠道模式上，其余构建一字不变；
// 运行期的差异走 `src/channel/platform.ts`。产物在 `dist-<渠道>/`。
const CHANNEL_MODES = ['rednote', 'devvit'] as const
const channelOf = (mode: string): string => ((CHANNEL_MODES as readonly string[]).includes(mode) ? mode : 'web')
const CHANNEL_BUNDLED_DIR = resolve(import.meta.dirname, '.tmp/channel-bundled')
const toPosix = (id: string): string => id.split('\\').join('/')

/** `virtual:channel-bundled`：内置谱面的 base64（渠道构建）或空串（网页版）。见 `src/channel/bundledBeatmap.ts`。 */
function channelBundledPlugin(enabled: boolean): Plugin {
  const id = 'virtual:channel-bundled'
  return {
    name: 'channel-bundled',
    resolveId: (source) => (source === id ? '\0' + id : null),
    load(loadId) {
      if (loadId !== '\0' + id) return null
      if (!enabled) return 'export const audioBase64 = ""\nexport const chartsBase64 = ""\n'
      const read = (name: string): string => {
        try {
          return readFileSync(resolve(CHANNEL_BUNDLED_DIR, name)).toString('base64')
        } catch {
          throw new Error(`channel build: ${name} is missing; run \`node tools/channels/make-bundled-beatmap.mjs\` first`)
        }
      }
      return `export const audioBase64 = ${JSON.stringify(read('bundled-audio.mp3'))}\nexport const chartsBase64 = ${JSON.stringify(read('bundled-charts.osz'))}\n`
    },
  }
}

/** 容器不给模块 Worker：把源码里的 Worker 当作不存在（各处本来就有「没有 Worker」的同线程回退），也就不产出 worker 分包。 */
function channelNoWorkerPlugin(): Plugin {
  return {
    name: 'channel-no-worker',
    enforce: 'pre',
    transform(code, id) {
      if (!/\/src\/.*\.(ts|svelte)$/.test(toPosix(id)) || !code.includes('Worker')) return null
      const out = code
        .replace(/typeof Worker === 'undefined'/g, 'true')
        .replace(/new Worker\(\s*new URL\([^)]*\)\s*,\s*\{[^}]*\}\s*\)/g, "(() => { throw new Error('Worker is not available in the channel build') })()")
      return out === code ? null : { code: out, map: null }
    },
  }
}

/** 容器的 CSP 不允许 eval：Pixi 8 默认用 `new Function` 生成 uniform / 粒子同步代码，引入它官方的 `pixi.js/unsafe-eval` 换成不靠 eval 的实现。 */
function channelPixiNoEvalPlugin(): Plugin {
  return {
    name: 'channel-pixi-no-eval',
    enforce: 'pre',
    transform(code, id) {
      if (!toPosix(id).endsWith('/src/main.ts')) return null
      return { code: "import 'pixi.js/unsafe-eval'\n" + code, map: null }
    },
  }
}

/** 不打包网页字体（Manrope / Noto Sans SC / KR 共约 7 MB），界面退回系统字体；包体上限是 10 MB。 */
function channelNoWebFontsPlugin(): Plugin {
  return {
    name: 'channel-no-web-fonts',
    enforce: 'pre',
    transform(code, id) {
      if (!toPosix(id).endsWith('/src/app.css')) return null
      return { code: code.replace(/@font-face\s*\{[^}]*@fontsource[^}]*\}/g, ''), map: null }
    },
  }
}

/** 入口 HTML：经典脚本放 body 末尾、相对路径、`viewport-fit=cover`，去掉站点用的 SEO 元数据（含内联的 JSON-LD 脚本与外链）。 */
function channelHtmlPlugin(channel: string): Plugin {
  return {
    name: 'channel-html',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        let scriptTag = ''
        let out = html
          .replace(/<html lang="en">/, channel === 'rednote' ? '<html lang="zh-CN">' : '<html lang="en">')
          .replace(/<meta name="viewport"[^>]*>/, '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />')
          .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '')
          .replace(/<!-- (Open Graph|Twitter \/ X Card|Structured Data \(JSON-LD\)) -->\s*/g, '')
          .replace(/\s*<meta\s+(property="og:|name="twitter:|name="keywords"|name="description")[\s\S]*?\/>/g, '')
          .replace(/\s*<link rel="(icon|canonical)"[^>]*>/g, '')
          .replace(/\s*<link rel="modulepreload"[^>]*>/g, '')
          .replace(/\s*<script type="module" crossorigin src="([^"]+)"><\/script>/, (_m, src: string) => {
            scriptTag = `<script src="${src}"></script>`
            return ''
          })
        if (!scriptTag) throw new Error('channel build: entry script tag not found in index.html')
        out = out.replace(/ crossorigin/g, '').replace('</body>', `  ${scriptTag}\n  </body>`)
        return out
      },
    },
  }
}

export default defineConfig(({ mode, command }) => ({
  plugins: [
    ...(channelOf(mode) !== 'web' ? [channelNoWorkerPlugin(), channelPixiNoEvalPlugin(), channelNoWebFontsPlugin(), channelHtmlPlugin(mode)] : []),
    channelBundledPlugin(channelOf(mode) !== 'web'),
    svelte(),
    ...(mode === 'pages' ? [pagesExtrasPlugin()] : []),
  ],
  define: {
    'import.meta.env.VITE_APP_VERSION': JSON.stringify(APP_VERSION),
    // issue #4：测试钩子（`window.__ow*`）的编译期开关。dev 与 `--mode e2e` 为 true；默认构建与 `--mode pages` 为 false。
    // 构建时它是字面量，false 分支整段剥掉，产物里不剩 `__ow*` 名字。源码里每个钩子都必须写在 `if (__OW_TEST_HOOKS__)` 之内。
    __OW_TEST_HOOKS__: String(command === 'serve' || mode === 'e2e'),
    // 发布渠道的开关（`src/channel/platform.ts`）：'web' | 'rednote' | 'devvit'。
    __OW_CHANNEL__: JSON.stringify(channelOf(mode)),
    // e2e 构建的 `import.meta.env.MODE` 钉成 'production'：这个对象会被内联进产物（projectLinks.ts、buildInfo.ts 读它），
    // 不钉的话 e2e 产物与默认构建差几个字节，就不再是同一份代码。
    ...(mode === 'e2e' ? { 'import.meta.env.MODE': JSON.stringify('production') } : {}),
  },
  ...(mode === 'pages' ? { base: PAGES_BASE, build: { outDir: PAGES_OUT_DIR, sourcemap: false } } : {}),
  ...(channelOf(mode) !== 'web'
    ? {
        base: './',
        // 站点用的公共文件（favicon、og 图、robots、sitemap、api 静态探测）不进渠道包。
        publicDir: false as const,
        build: {
          outDir: `dist-${mode}`,
          sourcemap: false,
          target: 'es2017',
          cssTarget: 'chrome61',
          modulePreload: false,
          // 资源一律作为包内文件引用，不内联成 data URI（音视频不允许 data:）。
          assetsInlineLimit: 0,
          rollupOptions: {
            output: {
              format: 'iife' as const,
              inlineDynamicImports: true,
              entryFileNames: 'assets/app.js',
              assetFileNames: 'assets/[name]-[hash][extname]',
            },
          },
        },
      }
    : {}),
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
