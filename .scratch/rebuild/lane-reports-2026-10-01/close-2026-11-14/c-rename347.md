# c-rename347：用户可见项目名 Suwebo → su!webo（347）

分支 `impl/c-rename347`，代码提交 `f7195eede`，已并入集成分支 `e541a7225`（只有票面文件）。证据在同名目录 `c-rename347/`（37 个文件，截图分四轮）。实现方没有写报告文件，本文由 leader 按它的返回落盘。

## 检查
- `npm run check`（`f7195eede`）rc=0：单测 9907 条，9906 过、0 失败、1 条既有网络门控跳过；test:tools 9/9。
- 远端（标签 `c-rename347-*`，逐文件计数，与 Playwright 总数对得上）：
  - 先红 `20d3e1978`：51 过 / 16 失。15 条是名字相关的先红。另 1 条（启动期副本首访）观察不到副本，与名字无关，已删，改由静态用例守着。
  - 绿 `3f1bab80a`：47 + 36 过。
  - 截图轮 `3dc3313fb`：8 过。
  - 终版 `f7195eede`：50 + 36 过。
  - 补跑 `42fea2339`：41、44e 共 36 过；121、335-locales 共 11 过。

## 处置
- 改了的：用户可见字样、读屏名、设置页外链行与副标题、演示谱元数据，以及相关断言。
- leftover grep 剩下的都是票面写「不改」的，或者是内部用名（`leftover-grep.txt`）。
- 设置搜索的 learn-more 行保留 `suwebo` 别名（`settingsSearch.ts:60`），这样用户搜旧名也能找到。
- 演示谱文件名 `suwebo-demo-<mode>.osz` 没改：只在测试里用，不显示。
- npm 包名不变：npm 包名不允许 `!`。

## 偏离
- 先红：`src/boot/bootPrecompileLogoFace.test.mts` 没有先红的提交。它是 e2e 观察失败后补的静态用例（e2e 观察不到启动期副本的 logo 部分），红只在副本上的三处变异里出现，M1–M3 各被抓到（`mutation-check.txt`）。记为偏离，不算满足。
- 123：只改了测试标题，断言没动，所以红阶段它不红；绿阶段照跑过。

## 字号
- 字样改为 0.0657 × 球径（改前 0.072），让 su!webo 和改前的 suwebo 同宽，约 113 px。代价是字小约 9%。
- 终版测量：suwebo 103.30 px、su!webo 113.13 px，比值 0.9131。
- leader 看过 `menu-logo-dpr4.png`，接受同宽方案。

## 视觉
- 三轮，关键 PNG 都看过：默认视口、1920×1080、1024×768、英文设置页、终版。
- 标签页标题 headless 截不到，只验证了 `document.title`。

## 旁支
1. 字重：`--font-weight-black` 声明为 900（`src/app.css:1413`），但 Poppins 只引入了 300/400/600/700 四个字面，所以 logo 字样按匹配规则落到 700。这一条是推断，没有直接量字面。归入开源后的字体议题。
2. 票面说官方 logo 的 `!` 和字体同款，这一条在官方代码里查不到出处：官方 logo 是贴图（`osu.Game/Screens/Menu/OsuLogo.cs:285`，读 `Menu/logo`）。
3. impeccable 4.6.0 报了 2 条 bounce-easing 提示，在 `SettingsScreen.svelte:2232`、`:2659`。都是既有行，347 没碰，是官方 OutElasticHalf、OutElasticQuarter 的近似，保留。

## 受影响面
- 已跑：10b、22m、253、33d、46a、347、123、260、41、44e、121、335-locales。
- 未跑，留给全量回归：用演示谱 helper 的另外 14 个 spec（清单见 `affected-surface.txt` §四）。演示谱 `.osz` 的内容与哈希变了，标题以小写 s 开头、含 `!`，排序可能也变了，这两点都没核。
