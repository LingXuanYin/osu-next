# c-pages：80 号票（GitHub Pages 构建）

分支 `impl/c-pages`，实现提交 `fdf3c9a9`，之后并入集成分支两次（并入的提交只动测试、报告与 `VolumeOverlay`，不碰本票文件）。证据在 `c-pages/`。

## 核对（brief 的说法对着当前代码）

| brief 的说法 | 当前代码 | 结论 |
| --- | --- | --- |
| `src/` 没有以 `/` 开头的绝对 fetch、没有路由、`public/` 只有 `favicon.svg` | `git grep` 复核：`index.html` 的 `/favicon.svg` 与 `<script src=/src/main.ts>` 由 Vite 的 base 改写；CSS 的字体 `url()` 走打包；worker 走 `new URL(…, import.meta.url)`；没有 history / hash 路由 | 成立 |
| （brief 没提）空库提示 | `empty_library_hint` 文案是「…导入 .osz…」，后面还接着别的操作提示 | brief 漏了这一处，已补：Pages 构建换成只提导入的新文案 `empty_library_hint_import_only`（zh / en / ja / ko） |
| （brief 没提）`.osz` 之外的体积 | 构建附带资源约 83 MB，Pages 版没人加载，发进公开仓会进历史 | Pages 构建不拷（改用 `pages-extras` 插件）；产物 7.5 MB |

## 做了什么

- `vite.config.ts`：`defineConfig(({ mode }) => …)`，仅 `mode === 'pages'` 时：`base: '/<站点子路径>/'`、`build.outDir: 'dist-pages'`、`build.sourcemap: false`、插件换成 `pages-extras`（产物根写入 `LICENSE`、`THIRD-PARTY-NOTICES.md`、空 `.nojekyll`；不拷 ort wasm）。普通构建与 dev 的插件、base、outDir 不变。
- `package.json` 加 `build:pages`；`.gitignore` 加 `dist-pages`。
- 工具：`tools/local/pages-serve.mjs`（子路径、无 COOP / COEP、缺文件真 404 的静态服务器）、`tools/local/pages-shot.mjs`（构建 + 服务 + 浏览器锁 + 跑验收脚本，契约同 `shot.mjs`）、`tools/check-pages-dist.mjs`（产物检查）。

## 产物检查（`tools/check-pages-dist.mjs`）

- 通过：`c-pages/check-pages-dist-good.txt`。无 `.map`、无 `sourceMappingURL`；`LICENSE`、`THIRD-PARTY-NOTICES.md`、空 `.nojekyll` 在位；`index.html` 11 处引用都带 `/<站点子路径>/` 且文件存在；CSS 无站内 `url()` 缺前缀；JS 无不带前缀的 `"/assets/…` 字符串。
- 人为制造缺陷证明检查能抓到（`c-pages/check-pages-dist-defects.txt`）：在拷贝上加一个 `.map` 与 `sourceMappingURL`、删 `.nojekyll` 与 `LICENSE`、把 `index.html` 一处引用改回无前缀、给 CSS 加一处无前缀 `url()`，检查报 6 条、退出码 1。
- 普通构建（`dist-normal`）喂给它：报根目录缺 `.nojekyll`、`index.html` 引用没带前缀，证明它不是对任何输入都放行。
- 体积与最大的文件：见 `c-pages/check-pages-dist-good.txt`（终态数字见下方「终态」）。

## 浏览器验收（`c-pages/accept-pages.mjs`，经 `tools/local/pages-shot.mjs c-pages 42790 … --gpu`）

服务器：`dist-pages/` 挂在 `http://127.0.0.1:42790/<站点子路径>/`，不发 COOP / COEP，`vite preview` 之外的一次性静态服务器（缺文件真 404，不做 SPA 回落）。本机 `--gpu`（D3D11，独显 LUID 0,77746），无存储预置，第一屏是新访客的首次运行向导。

- 第 1 次：19/20。失败的一条是我的脚本里 `waitForEvent('filechooser')` 紧贴按键才挂监听，漏了事件（43j 注释已记过这个坑：文件选择器拦截要等 Playwright 经 CDP 异步开启）。证据 `accept-run-1-digit2-chooser-miss.txt`。
- 第 2 次：**20/20**（`accept-run-2-final.txt`、`accept-run-2-result.json`）：首页在子路径加载且 `crossOriginIsolated=false`；导入仓库内合成 `.osz` 后出现谱面；Autoplay 5.75 秒墙钟内 `AudioContext` 一直 `running`、`currentTime` +5.75 s、谱面时钟前进 5.8 s、`AudioBufferSourceNode.start` × 11、rAF 1892 次（329/s）、舞台亮度 σ 25.3 且两帧间 8.8 % 采样点不同；Esc 退到选歌页；设置抽屉里把语言切到 English，界面文字与 `<html lang>` 都变；全程 47 个响应，没有 4xx / 5xx、没有失败请求、没有 console error / pageerror、同源请求全部在 `/<站点子路径>/` 下。
- 截图（亲眼看过，三轮的内容是：首轮看空库与 Options、二轮看有谱面与 Autoplay 画面、三轮看英文设置与英文 Options）：空库首屏提示「点页脚「选项」里的「导入 .osz」选择谱面。」通顺、没有悬空的半句；Options 弹层（通用：导入 .osz、导入文件夹）版式不变、没有空洞；Autoplay 画面有圆圈与 HUD；英文设置与 Options 正常。UI 改动只是换一句提示，没有版式改动。

## 回归

- 远端是 Linux + NVIDIA，本机浏览器验收是 Windows D3D11，两处的读数不混用；本段的像素 / 帧数读数都是本机的。

## impeccable

`impeccable detect --json src/screens/SongSelect.svelte` 输出 `[]`（`c-pages/impeccable-songselect.json`）。改的 `.svelte` 只有这一个；其余是 `.ts` / `.mjs`。

## check

末尾 20 行见 `c-pages/check-last-20.txt`（fdf3c9a9 上 9250/9250，退出 0）；并入集成分支后的终态见下。

## 终态（并入集成分支 `6eca6bbc` 之后，合并提交 `aa2fb1e3`）

- `npm run check` 退出 0，单测 9251/9251（末尾 20 行：`c-pages/check-last-20.txt`）。
- `npm run build:pages` 退出 0；`tools/check-pages-dist.mjs` 通过：128 个文件，共 7.52 MB（7881928 字节）；无 `.map`；最大的文件是 `assets/index-DWbo4d9o.js` 1.98 MB、`index-CAVSvU4J.css` 0.34 MB、`Geometry-…js` 0.10 MB、`worker-…js` 0.10 MB、`CanvasRenderer-…js` 0.08 MB、三个 `noto-sans-sc-…woff2` 各 0.06–0.07 MB 与 `RenderTargetSystem-…js` 0.07 MB。
- 要说明的一处：浏览器验收（20/20）与远端回归跑在实现提交 `fdf3c9a9` 的构建上，不是合并后的终态构建。两次并入带进来的源码改动只有 `src/shell/VolumeOverlay.svelte`、`volumeControl.ts`、`volumeControl.test.mts`（别的段的 64 号票），不碰选歌页、vite 配置与 i18n；终态构建只重跑了产物检查与 `npm run check`，没有为它再排一次浏览器锁。
- 产物位置：`<repo>\.claude\worktrees\agent-<id>\dist-pages`（在 worktree 里，被 `.gitignore` 忽略；worktree 清掉后在集成分支上 `npm run build:pages` 重出，约 8 秒）。

## 范围外发现

- `src/settings/SettingsScreen.svelte:112`：`PROJECT_URL = '旧仓地址'`，设置页「了解 osu!web」「报告问题」（`:784`、`:795`）指向源码仓。路线 3 之下源码仓保持私有，Pages 访客点这两个按钮会得到 404。官方依据：官方设置页的这两个按钮指向公开的官网 / 仓库（`GeneralSettings`、`osu.Game/Overlays/Settings/Sections/General/…`，未逐行核对，只是同类入口），这里的问题是链接目标与发布方式不一致，不是移植偏差。建议：开票，Pages 构建下把这两个按钮指向公开站点仓或隐藏，由所有者定。
