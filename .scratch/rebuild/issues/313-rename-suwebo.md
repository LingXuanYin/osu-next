# 313：项目改名 Suwebo（公开前）

**Status:** done

**类别**：enhancement（发布） · **区域**：站名、logo 字样、页面标题、包名、i18n、项目外链、Pages 构建
**来源**：所有者 2026-11-19 裁定：仓库作为 MIT 开源仓公开，项目名用 Suwebo（leader 提议，所有者「按你的来」）。公开仓名定为 `LingXuanYin/suwebo`，源码公开后设置页的两个项目外链不再需要隐藏（leader 2026-11-20 裁定）。

## Agent Brief

**Category:** enhancement
**Summary:** 用户看得到的项目名从 `osu!web` 改成 `Suwebo`；内部存储名不动。

- **改**
  - `src/settings/buildInfo.ts` 的 `APP_NAME`、`index.html` 的 `<title>`、`package.json` 的 `name`（`suwebo`）、`README.md` 标题与正文里指项目本身的地方。
  - i18n：`src/i18n/strings/` 与 `src/i18n/locales/{zh,ja,ko}/` 里指项目本身的 `osu!web`（firstRun、generalSettings 的 learn more、settingsSearch 的检索词）。
  - 主菜单 logo 与启动预编译屏 logo 上的字样（`src/screens/menu/MenuLogo.svelte:255`、`src/boot/BootPrecompile.svelte:131`）改成 `suwebo`，字号按字数重调，让字样在圆内的占比与现在相当。视觉三轮照 CLAUDE.md。
  - `src/settings/projectLinks.ts` 的 `PROJECT_URL`（两个外链共用）指向 `https://github.com/LingXuanYin/suwebo`；`.env.pages` 删掉 `VITE_HIDE_PROJECT_LINKS=true` 及其注释（源码仓公开后外链可用）。隐藏开关的代码保留。
  - Pages：`vite.config.ts` 的 `PAGES_BASE` 改 `/suwebo/`，注释改成站点发在 `https://lingxuanyin.github.io/suwebo/`；`tools/check-pages-dist.mjs` 的默认前缀同步。`tools/local/pages-serve.mjs`、`pages-shot.mjs` 里的前缀同步。
  - `src/testing/demoBeatmaps.ts` 合成谱面的 Title/Artist/Creator/Tags 与文件名里的 `osu!web`/`osu-web` 改成 Suwebo；断言这些字样的单测与 spec（`tests/10b-storage-failure`、`22m-selected-mods-persist`、`253-settings-recheck` 等，以 `git grep -n "osu!web" -- tests src` 为准）同步。
- **不改**
  - IndexedDB 库名（`osu-web-*`）：GitHub Pages 新旧站同源（`lingxuanyin.github.io`），改名会让现有玩家的谱面库、成绩、皮肤读不到。不写迁移。
  - 官方 ruleset 名 `osu!`（`RulesetIcon`、`KeybindsPanel`、`settingsSearch` 的 `ruleset-osu`）照官方保留。
  - 注释里的 `/<agent-pool>/shared/osu-web-evidence/...` 占位路径。
  - `.scratch/`、`docs/`、`CLAUDE.md`：过程记录保留当时的名字。
- **行为**：除了字样、标题、外链和 Pages 前缀，产品行为一处不改。

**Acceptance criteria:**
- [ ] `git grep -n -i "osu!web" -- src tests tools index.html package.json README.md .env.pages vite.config.ts` 只剩上面「不改」所列的类别，报告逐条列出剩余命中与理由。
- [ ] `npm run check` 全绿；`npm run build:pages` 后 `node tools/check-pages-dist.mjs dist-pages /suwebo/` 通过。
- [ ] 改过的 spec 远端各跑一遍，全部通过。
- [ ] 主菜单 logo、启动屏 logo、设置页「了解 Suwebo」与首次设置页标题各截图，视觉三轮记录进报告。

## Comments

- 2026-11-20 leader 关票：并入集成分支 `da36aae7d`。报告 close-2026-11-14/c-rename313.md。用户可见的项目名改为 Suwebo，logo 字样 suwebo，外链指向公开仓，Pages 前缀 /suwebo/；IndexedDB 库名不改；check、build:pages + check-pages-dist、远端 14 份 spec 121 条全过。
