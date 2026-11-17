# c-flake2：160（37b 间奏减弱取样）与 161（19h:104、36c:696 偶发）

分支 `impl/c-flake2`（基于 f6ae2cf7，交付前并入集成分支 a7bba3bb）。远端日志在 `<gate-dir>/c-flake2-*.log`，副本放 `c-flake2/`（原 .log 改名 .txt，仓库忽略 *.log）。

## 160：37b 间奏减弱 :690 / :706 6/6 红——是 100 引入的，改测试

**成对读数（远端，37b :690 + :706 各 ×3 = 6 条）**
- `0b41314a`（`06112560^1`，100 之前）：6/6 过（`c-flake2-160-pre`，1.8 m）。
- `06112560`（100 整套 BreakOverlay）：6/6 红（`c-flake2-160-post`）。读数：`探针 (640,360)：截图 (192.2) 读回 (120.0)` 与 `截图 (187.7) 读回 (60.0)`，`probeRgb` 的截图与 GL 读回印证连抛三次不一致。

**判读**：画布中点 (640,360) 是间奏里 DOM 层 BreakOverlay 的中央阴影（官方 `BreakOverlay.cs` 的 `EdgeEffect`，覆盖本身是对的）；GL 读回只含 Pixi 画布，截图含 DOM。`:690` 的读回 120 = 200 × (1 − 0.4)、`:706` 的读回 60 = 200 × (1 − 0.7)，即产品压暗数值是对的，是取样位置被覆盖层盖住。

**修（只改测试，不动产品）**：`tests/helpers/pauseMenu.ts` 新增 `hideBreakOverlayForPixels`（同 `hideHudForPixels` 的 opacity:0 做法，两个节点 `break-overlay` 与加法混合的兄弟 `break-arrows-additive` 都藏）；`tests/37b-background-video.spec.ts` 的 `begin()` 在开始游玩后调用（该文件量的全是背景 / 故事板压暗后的亮度）。

**改后**：远端 37b 全份 ×3 = 93/93 绿（`c-flake2-160-fix`，0a39efa4，24 m）。

**拔线**：`Gameplay.svelte` 的 `computeIsBreakNow` 恒 false（临时分支 `tmp/c-flake2-wire` 71731505，不并入）：远端 :693 / :725 2/2 红，信息「背景 dim / σ 应该走到 {dim:0.4}」。
（第一次拔的是 `isBreakNow` 这个 `$derived`，远端 2/2 仍绿：背景压暗目标 `computeVisualTargets` 直接调 `computeIsBreakNow()`，不读那个 derived；该 derived 只给别处用。brief 里的「`isBreakNow` 恒 false」按函数理解。）

## 161：19h:104 与 36c:696 偶发——复现不出来

- **19h:104**：这个行号是 114 修复之前的文件（`5eb72a15`）里的「锚点」参数化用例；之后加了 parallaxOffAtBoot / hideHudForPixels，现在 :104 已不是用例行。当前版本 `--grep=锚点`（5 个视口）远端 ×20 = 100/100 绿（`c-flake2-161-19h-x20b`，0a39efa4，23.6 m）。没在 5eb72a15 上再复现（它当时的差分读到 0 的原因没取到证据）；114 / 101 之后该用例读 `sumW` 前已关视差、藏 HUD。
- **36c:696（用例 12，现 :648 起）**：远端 ×20 = 20/20 绿（`c-flake2-161-36c-x20`，f6ae2cf7，6.3 m）；本机整份 ×5 = 85/85 绿（21.0 m）。Esc 暂停路径读码：`requestPause` 只在 `localPlayingState === 'playing'` 内受 1000 ms 冷却（`PAUSE_COOLDOWN_MS`，`lastPauseTrackTimeMs` 初值 −Infinity，首次暂停不冷却）；没有读到会吞 Esc 的状态。照实记录，不改。

## 旁支

- 本机 37b :725（开场之前也算间奏……过了之后回到 0.7）本机稳定红：有改动 4/4 红（读数 108.7、77.1…），**去掉我的改动（基线）3/3 也红**（147.6 / 138.0 / 90.3 / 114.3 / 157.3），读数都比期望 60.4 亮，像是压暗 0.4→0.7 还没落下去就读了；远端 ×3 绿。与 160 无关，只在本机出现。
- 本机 37b :835（撤销顺序 ×10）本机整份里 900 s 超时（远端绿）。
