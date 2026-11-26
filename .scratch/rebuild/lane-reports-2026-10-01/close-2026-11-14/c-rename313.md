# c-rename313 报告：313 项目改名 Suwebo

分支 `impl/c-rename313`，基于集成分支 `rebuild/lanes-2026-10-01` @ <pruned>（开工时 worktree 在旧提交 95172218 上，已 `reset --hard` 到集成分支）。提交 `d2e9157f`。

## 核对

brief 的说法与代码一致，逐条做了，没有跳过的：
- `git grep -n -i "osu!web" -- src tests tools index.html package.json README.md .env.pages vite.config.ts THIRD-PARTY-NOTICES.md` 现在 **0 命中**。
- 同一范围里 `osu-web` 的剩余命中，全部在「不改」类别：
  - IndexedDB 库名 `osu-web-{library,library-meta,library-hidden,library-lastplayed,scores,scores-replays,favorites,skin,skin-library,skin-library-meta,mod-presets}`（`src/storage/*`、`src/scores/scoreStore.ts`、`src/skin/currentSkin.ts`、`src/mods/modPresets.ts`、`src/screens/songSelectFavorites.ts`）以及 `tests/` 里直接 `indexedDB.open('osu-web-…')` 的几十处，理由：同源，改名会让现有玩家的数据读不到；
  - 注释里的占位路径 `/<agent-pool>/shared/osu-web-evidence/...`（`CatchPlayfieldRenderer.ts`、`CatchPlayfieldRenderer.hitLighting.test.mts`、`SongSelect.svelte`）；
  - `src/settings/schema.ts`、`src/skin/currentSkin.ts` 注释里提到的旧库名（`osu-web-skin-switches` 等），是历史说明；
- 官方 ruleset 名 `osu!`（`RulesetIcon`、`KeybindsPanel`、`settingsSearch` 的 `ruleset-osu`）未动。演示谱面标题里的 `osu!standard` 是模式名，保留。

范围外多改的一处：`THIRD-PARTY-NOTICES.md:13` 的 `osu!web ports ...` 改成 `Suwebo ports ...`（它随 Pages 产物发布，是公开可见的项目名；文件不在 312 的范围里）。

## 改动要点

- `APP_NAME`、`index.html` 标题、`package.json` / `package-lock.json` 的 name、README 标题与英文摘要。
- i18n（`strings/` 与 `locales/{zh,ja,ko}/`）：firstRun 两条、generalSettings 的 learn more、settingsSearch 的检索词。韩文助词按发音调整：`Suwebo를`（原 `osu!web을`，web 收辅音，Suwebo 收元音）。
- 演示谱面：Title/TitleUnicode 改 `Suwebo Demo Track — <模式>`，Artist `Suwebo project`，Creator `Suwebo`，Tags `suwebo`，文件名 `suwebo-demo-<mode>.osz`；单测与 spec 同步（`10b`、`22m`、`249` 注释、`253`、`gameplay-hitsounds` 注释）。
- logo 字样：`MenuLogo.svelte:255` 与 `BootPrecompile.svelte:131` 的 `osu!` -> `suwebo`，字号系数 0.128 -> 0.072。依据：在浏览器里量字宽（同字体、同球径），`osu!` 在 0.128 下宽 112.8 px / 球径 405.4 px = 27.8%；`suwebo` 等宽的系数是 0.0714，取 0.072，实测 28.0%（`measure.tmp.mjs`、`shot-rename.tmp.mjs` 输出）。
- 外链：`PROJECT_URL` -> `https://github.com/LingXuanYin/suwebo`；`.env.pages` 不再设 `VITE_HIDE_PROJECT_LINKS`（只留说明）；开关代码保留；`projectLinks.test.mts` 里「Pages mode 不启用」改成「Pages mode 启用，且 `.env.pages` 里读不到该变量」（有人写回开关就红）。`projectLinks.ts`、`SettingsScreen.svelte` 的注释同步成「公开源码仓」。
- Pages：前缀 `/<站点子路径>/` -> `/suwebo/`（`vite.config.ts` 的 `PAGES_BASE` 与注释、`check-pages-dist.mjs` 默认前缀、`pages-serve.mjs`、`pages-shot.mjs`）；`check-pages-dist.mjs` 只拦旧仓 `旧仓地址`（后接 `-`/字母数字/`_` 不算）。

## 先红

纯字样与常量改名，没有新增行为。红灯由已有断言承担：先改 `src/testing/demoBeatmaps.test.mts`、`src/settings/projectLinks.test.mts`、`tests/253`、`tests/41`、`tests/10b`、`tests/22m` 的期望，对应的 `src` 改完之前它们断言新名字、产品还是旧名字，即红；改后绿。`projectLinks.test.mts` 里新写的「`.env.pages` 读不到 `VITE_HIDE_PROJECT_LINKS`」在 `.env.pages` 仍有开关时红。没有另建变异副本。
`check-pages-dist.mjs` 的新判据用人为缺陷验证（`check-pages-dist-negative.txt`）：往产物 JS 里塞旧仓地址 -> 退出 1；塞新公开仓地址与 旧站点仓 地址 -> 退出 0。

## 验证

- `npm run check`：退出 0（末尾 20 行见 `c-rename313/check-tail.txt`）。
- `npm run build:pages` 后 `MSYS_NO_PATHCONV=1 node tools/check-pages-dist.mjs dist-pages /suwebo/`：通过（`check-pages-dist.txt`）。注意：Git Bash 会把参数 `/suwebo/` 转成 `C:/Program Files/Git/suwebo/`，调用时要带 `MSYS_NO_PATHCONV=1`。新外链地址 `LingXuanYin/suwebo` 在 Pages 产物 `assets/index-*.js` 里（外链不再隐藏）。
- 视觉三轮（`tools/local/shot.mjs c-rename313 42900 --gpu`，1280x720 @2x，PNG 在 `c-rename313/shots/`，每张亲眼看过）：
  - 第 1 轮：主菜单 logo 球、设置页、首次运行向导。球内 `suwebo` 居中、字宽约 28% 球径，与改名前 `osu!` 的占比相当；字高比 `osu!` 矮（6 个字母的代价）。向导页头「按你的习惯设置 Suwebo」、第二步「Suwebo 没有预装任何谱面」、设置页「了解更多关于 Suwebo」、页脚名 `Suwebo` 都正常，无折行、无溢出。
  - 第 2 轮：启动预编副本（透明度 0.001，肉眼本来看不见）用脚本把节点捞回来拉满透明度再看：第一次带闪光层，球被加法闪光洗白；第二次隐藏闪光、ripple、频谱环后，字样位置与字宽比（28.1%）和真 logo 一致。
  - 第 3 轮：回读测得数据（`face`、`boot logo` 两行）与图对照，字样在球内居中，没有再改。
- impeccable `detect --json`（`MenuLogo.svelte`、`BootPrecompile.svelte`、`SettingsScreen.svelte`，输出 `impeccable-detect.json`）：2 条 advisory，均为 `SettingsScreen.svelte:2090`、`:2511` 的 `cubic-bezier(0.3, 1.6, 0.55, 1)` / `(0.3, 1.5, 0.5, 1)`（bounce-easing），不是本票改动，是设置页开关与滑块的官方 OutBack 类缓动，保留。

## 受影响面（远端回归）

清单 `.tmp/c-rename313-tmp/list.txt`（14 个 spec）：10b-storage-failure、22m-selected-mods-persist、249-catch-autoplay-hyperdash、253-settings-recheck、41-first-run、123-settings-drawer、260-boot-precompile、gameplay-hitsounds、05e-shared-logo-handoff、43j-logo-fade-additive、134-logo-diameter-hit-area、44e-ui-sounds-overlays、190-stage-inert、33d-i18n。
结果：见文末「远端结果」。

## 旁支（范围外）

1. 设置页副标题与工具栏设置按钮提示里的 `osu!` 指的是本游戏：`src/i18n/strings/settingsScreen.ts:15`、`src/i18n/strings/shell.ts:21` 是官方 `SettingsStrings.HeaderDescription`「change the way osu! behaves」（`SettingsOverlay.cs:30`、`:61`）的原文，zh/ja/ko 的 `settingsScreen.ts:7`、`shell.ts:12` 是它的译文。brief 只点名了 `osu!web`，这几处没动。要不要也改成 Suwebo 请 leader 定（改的话 `strings/settingsScreen.ts:15` 的出处注释同步）。
2. Pages 站地址改变：旧站 `旧站地址` 与新站 `.../suwebo/` 同源，IndexedDB 数据共用（所以库名不能改）；公开仓要在 GitHub 上真的建 `LingXuanYin/suwebo` 并开 Pages，才与 `PAGES_BASE` 对得上，这是账号侧操作。

## 远端结果

`<remote-runner> d2e9157f`（标签 c-rename313-reg-1，14 个 spec，RTX 4090 D 槽位）：块 1 共 88 条通过（15.7 分钟），块 2 共 33 条通过（5.8 分钟），共 121 条，rc 均为 0，无失败。汇总见 `c-rename313/remote-reg-1.txt`。
本机 e2e 只跑了截图（shot.mjs），没有跑 spec；spec 的验收依据是远端。
