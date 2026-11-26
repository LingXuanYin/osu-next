# 80：GitHub Pages 构建（子路径托管）

**Status:** done

**类别建议**：enhancement · **区域**：构建 / 发布
**来源**：所有者 2026-11-14「我们是纯静态页对吧？发个github page吧？」，路线选 3（另开公开仓只放构建产物，源码仓保持私有）；2026-11-15「page先发一版我看看吧」

## 背景

站点要以纯静态产物发布到 GitHub Pages，地址形如 `旧站地址`（子路径 `/<站点子路径>/`）。公开仓只放构建产物，不放源码。普通构建与开发服务器保持原样。

GitHub Pages 不能设 COOP / COEP 响应头，页面没有跨源隔离。leader 已核：`src/` 不依赖 `SharedArrayBuffer`；没有以 `/` 开头的绝对 fetch，没有路由（无 history / hash 路由），`public/` 只有 `favicon.svg`。

## Agent Brief

**Category:** enhancement
**Summary:** 加一条 Pages 构建：产物能在 `/<站点子路径>/` 子路径、无跨源隔离头的静态主机上完整工作。

**Current behavior:**
- 只有 `npm run build`（base `/`）。

**Desired behavior:**
- `npm run build:pages` 产出 `dist-pages/`（加进 `.gitignore`）：
  - base 为 `/<站点子路径>/`；
  - 不产出 source map（产物里没有 `.map` 文件，也没有 `sourceMappingURL` 注释）；
  - 产物根目录带上仓库根的 `LICENSE`、`THIRD-PARTY-NOTICES.md`，以及空文件 `.nojekyll`。
- 普通构建（`npm run build`、dev、e2e 用的构建）行为完全不变。

**Key interfaces:**
- `package.json` 新增 `build:pages` 脚本（`vite build --mode pages`）；`vite.config.ts` 按 mode 关掉 sourcemap、处理 base（如果 CLI `--base` 不够用）；拷贝 LICENSE 等文件可以用一个小的 Vite 插件，或者构建后的 node 脚本。

**Acceptance criteria:**
- [ ] 在本机把 `dist-pages/` 挂在 `/<站点子路径>/` 子路径、不发 COOP / COEP 头的静态服务器上（`vite preview --base` 或一个一次性 node 静态服务器），用 `tools/local/shot.mjs` 的脚本契约跑一遍，拿浏览器锁照 `tools/local/README.md`：
  - 首页加载，控制台没有错误，没有 404；
  - 导入一份仓库内的合成 .osz 夹具，选歌页出现谱面；
  - 进一局 osu! autoplay 跑 5 秒有画面有声音（读 AudioContext 状态与渲染帧计数），退出到结算或选歌；
  - 打开设置抽屉、切一次语言；
  - 截图三轮，亲眼看。
- [ ] 产物检查：无 `.map`；有 `LICENSE`、`THIRD-PARTY-NOTICES.md`、`.nojekyll`；`index.html` 与 CSS 里引用的资源路径都带 `/<站点子路径>/` 前缀；列出 `dist-pages/` 总大小与最大的 10 个文件。
- [ ] impeccable detect 跑改过的 `.svelte`；`npm run check` 退出 0。

**Out of scope:**
- 创建公开仓、推送、开启 Pages（leader 做）。
- service worker 或离线缓存；自定义域名。

## Comments

- 2026-11-15 leader 关票：并入集成分支 `4d413eff`。npm run build:pages → dist-pages/（base /<站点子路径>/，无 source map，带 LICENSE / THIRD-PARTY-NOTICES.md / .nojekyll）；tools/check-pages-dist.mjs 产物检查（人为缺陷 6 条可抓）；子路径浏览器验收 20/20。已发布到旧站地址（源码 <pruned>）。报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-pages.md`。范围外：设置页两个按钮指向旧仓，开成 86。
