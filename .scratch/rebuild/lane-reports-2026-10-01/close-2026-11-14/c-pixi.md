# c-pixi 段报告（141）

分支 `impl/c-pixi`。证据目录 `c-pixi/`（下文文件名都相对于它）。

## 141 Pixi 应用跨局复用

### 结论

做了。`src/engine/PixiApp.ts` 改成模块级单槽池（`acquirePixiApp`），`Gameplay.svelte` 改调它。第一局建应用，之后各局（含重开、换模式）取同一个；归还时 canvas 移出 DOM、舞台摘空（不销毁子节点）、托管纹理从 GPU 卸下（离屏渲染面除外）。远端读数：第 2 局起过渡屏期间不再有 `import.then`（`app.init`）长帧，装配耗时少约 500 ms。

途中查出并修掉两处只有复用才会暴露的问题（第一版提交 `5b270a4c` 有，后两次提交修掉）：

1. **清 `TexturePool` 毁掉滤镜全局绑定组**（`f5c23277`）：第一版归还时 `TexturePool.clear(true)`，池里被销毁的离屏纹理仍被 `FilterSystem._globalFilterBindGroup` 引用，`BindGroup.onResourceChange` 见资源已销毁就把绑定组自己销毁（`resources = null`），复用的渲染器第二局画背景模糊时抛「Cannot read properties of null (reading '2')」，装配失败、过渡屏退回选歌（通知条可见）。CDP 在异常处停取的栈：`FilterSystem._applyFiltersToTexture → BindGroup.setResource`（`141-diag-bindgroup-stack.json`）。远端第一版 20 个 spec 的回归里 26 条红全是多局用例（重开、结算重试、池化多轮），见 `141-remote-green-1-texturepool-bug.log.txt`。改为不清池（池按尺寸取用，局间复用，不逐局增长）。
2. **每局 7 张皮肤纹理留在 GPU 上**（`590b6ed2`）：`setBeatmapSkinLayer` 每局调用 → `notifySkinChanged` → 各模式纹理桥换一套新的（`src/modes/osu/skinTextureBridge.ts` 的 `onSkinChanged(() => { live = new OsuSkinTextures(currentSkin) })` 等），旧的一套只是不再引用、不销毁。以前它们随上下文一起释放；复用后 `GlTextureSystem` 的托管表还拿着强引用，`TextureSource.autoGarbageCollect` 默认 false，Pixi GC 不卸，JS 也回收不了。诊断（`141-diag-textures-before-unload.json`，四局同一谱面，`_initSource` 记首次上传的栈）：相邻两局结算时多出的源全是 `IMG`，6 张 384×384（默认皮肤 SVG 按 3 倍光栅化）+ 1 张 36×24，`destroyed=false`；游玩中多出的 1280×720 画布源与离屏纹理是当局背景（兜底渐变与模糊缓存），归还时 `Backdrop.dispose` 已销毁，不是泄漏。
   改法：归还时把托管表里的纹理源全部 `unload()`（只放 GPU 那份与托管表引用，不销毁源；共享的皮肤缓存下一局第一次画时重新上传，与以前每局新上下文时一样），离屏渲染面（`renderTarget._renderSurfaceToRenderTargetHash` 里各渲染目标的 `colorTextures`）不卸——`RenderTargetSystem` 不跟踪源的卸载，帧缓冲会指向已删除的纹理。根因（纹理桥换套不销毁旧套）在各模式纹理桥，没在本票改，见「范围外」。

### 核对（开工时，对着 ce46698a）

| brief 说法 | 当前代码 | 结论 |
| --- | --- | --- |
| `PixiApp.ts:53` createPixiApp 每次 `new Application()` + `app.init()` | 同 | 成立 |
| `Gameplay.svelte:2622` 每局调用 | 行号已漂到 `:2701`（同一处） | 成立 |
| cleanup `:3095-3110` 顺序 renderer → fountains → scene → entryLayers → pixiApp | 行号漂到 `:3175-3183`，顺序相同 | 成立，顺序未改 |
| 全仓只此一处 `new Application` | `git grep` 确认 | 成立 |
| `shaderWarmup.ts:37` warmGameplayShaders | 同 | 成立；只在新建时跑 |
| `failVisual21e.ts:459` installPixiAppCapture 靠 `__PIXI_APP_INIT__` | `:459-465` | 成立；复用后整页触发一次，`__owTestPixiApp` 不变 |
| `gameplay-osu-pooling.spec.ts:102,118` 游玩 canvas 恒 1、结算后 0 | `:103,:119` | 成立；归还时 canvas 移出 DOM |
| 官方 `osu.Game/Screens/Loader.cs:117-144` ShaderPrecompiler | pinned-b11b274d 同 | 成立 |
| brief 第 2 条「清空 RenderTexture 池」 | — | **不照做**：见上「问题 1」，清池会毁掉滤镜绑定组；池按尺寸复用、不逐局增长（远端读数第 2–4 局纹理数稳定） |

### 做法（`src/engine/PixiApp.ts`）

- `createPixiAppPool(deps)` 是可注入的池（Application 工厂、预热、上下文丢失探针、DPR、归还时的纹理回收），模块级实例经 `acquirePixiApp` / `resetPixiAppForTests` 导出。
- 复用条件：槽里有、没借出、没销毁、`backgroundAlpha` 相同（它定在上下文创建时）、上下文没丢（`webglcontextlost` 收到过或 `context.isLost`）。否则销毁旧的、新建。
- 复用时：设背景色、`renderer.resize(w, h, 当前 devicePixelRatio)`、挂 canvas、同步清一帧（舞台此时是空的，不露上一局最后一帧）。
- 归还：canvas 移出 DOM、`stage.removeChildren()`（不销毁）、卸托管纹理（见上）、`gc.run()`。归还后的旧句柄 `render` / `resize` / `dispose` 为空操作（不碰下一局手里的同一个应用）。
- 上一局还没归还就再取（重开时上一局的装配还在途），或第一次创建还在途：另建一个不入池的，归还即销毁。
- 预热（124）只在新建时跑，`warmed` 是同一个 promise。
- 四个模式共用；应用选项与模式无关。

### 先红

- 单测 `src/engine/PixiApp.test.mts` 7 条（brief ①–④ 加旧句柄空操作、未归还时另建、reset）。接线前（池保持「每次新建、归还即销毁」语义）5 红 2 绿（③ 上下文丢失重建、reset 两条在旧语义下本来就成立）：`141-unit-red.txt`；接线后 7/7：`141-unit-green.txt`。
- 端到端 `tests/141-pixi-app-reuse.spec.ts`，在旧产品代码上（`tmp/c-pixi-141-red2` = 复用之前的产品代码 + 当前用例）远端红在真判据上：「第二局（含重开）不再创建 Pixi 应用 Expected 1 Received 3」（`141-remote-red-2.log.txt`、`141-remote-red-3.log.txt`）。`141-remote-red-1.log.txt` 是用例早期版本红在探针读空 renderer 上（错的红因），已修。

### 用例与判据

一个页面连打五局：同一份 osu 难度 ×3 到结算 → 第 4 局暂停「重开」后到结算 → 同集 taiko 难度暂停「退出」。断言：`__PIXI_APP_INIT__` 整页 1 次；各局同一块 canvas；游玩中 canvas 恒 1、局间 0；taiko 局舞台确为 taiko 渲染器；**第 3 局与第 2 局在同一 track 时刻（1500 ms）与结算时，还在 GPU 上的纹理源数不增长**。

- 只数非空项：`managedTextures` 是 `GCManagedHash.items` 的值，移除的纹理留 null 墓碑（`GCManagedHash.remove`），直接数 `.length` 会把已释放的也算进去。
- 比第 2、3 局而不是第 1、2 局：滤镜离屏纹理池第 2 局才补齐（诊断：第 2 局多两张 2048×1024 池纹理，之后不变）。
- 判据仍能抓真泄漏（人为制造的缺陷，远端）：
  - `tmp/c-pixi-141-mut-rt`（每局多建一张离屏纹理不释放）：红，「游玩中纹理源：第 3 局 30、第 2 局 29」，恰好多 1（`c-pixi-141-mut-rt-1-1.log.txt`）。
  - `tmp/c-pixi-141-mut-plain`（每局多建一张普通纹理、画一次、JS 侧挂在 window 上不放）：绿，归还时被卸下，各局归还后都是 7（`c-pixi-141-mut-plain-1-1.log.txt`）。这说明归还的卸载对「丢了没销毁的普通纹理」兜得住；GPU 上会累积的只剩离屏渲染面，判据正好抓它。

### 改后

- 远端 `c-pixi-141-green-4`（`590b6ed2`，×3）：3/3 过（`c-pixi-141-green-4-1.log.txt`）。三次读数相同：游玩中纹理源 28 / 27 / 27 / 27（第 1–4 局）、taiko 14，归还后均为 7。
- 本机：见「合并后」。

### 读数（远端 RTX 4090 D，`c-pixi-141-green-4-art/141-reuse.json`，最后一次重复）

| 局 | 点开始 → playing（ms） | 期间 LoAF 条数 / 最长（ms） | `import.then`（Pixi `app.init`） |
| --- | --- | --- | --- |
| osu-1 | 2960 | 9 / 290 | 有，184 ms 帧里脚本 152 ms |
| osu-2 | 2393 | 1 / 54 | 无 |
| osu-3 | 2454 | 2 / 75 | 无 |
| osu-4 | 2420 | 1 / 52 | 无 |
| osu-4 重开 | 1478 | 4 / 152 | 无 |
| taiko-5 | 2412 | 2 / 62 | 无 |

对照 c-ux-perf `remote/green5/E-loader.json`：每局都有 `import.then` 188 ms 那一帧。三次重复的装配耗时：第 1 局 2775–2960，之后各局 2376–2454。用例走真实过渡屏时钟，装配耗时含过渡屏的最短展示时间，所以差值（约 500 ms）比 `app.init` + 首个程序编译小不了多少，是主要收益的量级。

### 回归

- 第一版（`5b270a4c`）的远端回归 `c-pixi-141-green-1` 只跑完第一块：26 红全是多局用例，原因是问题 1（已修），日志留作证据。
- 修后（`590b6ed2`，合并前）远端 `c-pixi-141-reg-2`，20 个 spec：192 过 3 红（`c-pixi-141-reg-2-1.log.txt`、`-2.log.txt`）。清单：141、gameplay-osu-pooling、gameplay-osu-slider-spinner-pooling、20b-mania-pooling、124-ux-perf、21e-fail-visuals、36c-gameplay-framebuffer、16d-restart-loader、48m-results-retry-restart、49f-restart-track-cache、39c-catch-gameplay、shell-toolbar-jukebox、gameplay-pause-fail、87-restart-sound-probe、16b-loader-flow、19e-hit-lighting、39f-legacy-spinner、36b-storyboard-gameplay、37b-background-video、46c-scaling-chain。三条红都与本票无关：
  - `36c:244` 用例 7 σ=5 最大偏差 17.7：就是 95 修掉的 Linux fp16 mediump（c-repro2 报告同一个 17.7），`590b6ed2` 还没并入 95；合并后的复核见下。
  - `37b:690`、`37b:706`（截图与 GL 读回持续不一致，截图 192.2 / 读回 120、截图 187.7 / 读回 60）：同一天别的段在不含本票的提交上读到逐字相同的值并红——c-frames `f74e13cc`（`<gate-dir>/c-frames-159reg-1-1.log`）、c-flake2 `06112560`（`<gate-dir>/c-flake2-160-post-1.log`），两者 `git merge-base --is-ancestor 5b270a4c` 都为否。
- 多局相关的 spec（16d 重开、48m 结算重试、49f 重开缓存、池化三份、36c 用例 10 / 12 连续进出与 mania 重开、21e S3 重试）在第一版全红，修后全过。

### 合并后

- 并入集成分支 `57aa905f`（含 c-repro2 的 95 / 110），无冲突，合并提交 `603abd79`。
- `npm run check` 退出 0，9719/9719（`check-merged-tail20.txt`）。
- 本机 `node tools/local/e2e.mjs c-pixi 42901 --gpu tests/141-pixi-app-reuse.spec.ts tests/gameplay-osu-pooling.spec.ts`：3/3 过（`141-local-merged.txt`）。本机纹理读数与远端逐项相同；本机装配耗时第 1 局 2473、第 2 局 2418 ms，差得比远端少（本机 `app.init` 与首个程序编译本来就快）。
- 远端 `c-pixi-141-merged-1`（`603abd79`，141 + 36c 全文件）：18/18 过，36c 用例 7 合并 95 之后绿（`c-pixi-141-merged-1-1.log.txt`）。

### impeccable

`Gameplay.svelte` 只改了 import 名与注释，`detect --json`：0 条（`141-impeccable.json`）。

### 风险与说明

- 共享皮肤纹理每局重新上传一次（与改前每局新上下文时相同），上传发生在该纹理第一次被画的那一帧。
- `renderer.renderTarget._renderSurfaceToRenderTargetHash` 是 Pixi 私有字段（8.19.0）；升级 Pixi 时要核。
- 上下文丢失：丢过的画布不再复用，下一局新建；当局中途丢失的恢复行为与改前相同（未改）。

## 范围外（交 leader）

1. **各模式纹理桥换套时不销毁旧套**：`src/modes/osu/skinTextureBridge.ts`（`onSkinChanged(() => { live = new OsuSkinTextures(currentSkin) })`），taiko / catch / mania 的同名文件同构。每局 `setBeatmapSkinLayer` 都触发换套，旧纹理只靠 GC。复用之后由归还时的卸载兜住 GPU 那一份；根因在纹理桥（换套提交之后、旧套不再被任何渲染器持有时销毁）。官方的皮肤纹理归 `Skin` 所有，`Skin.Dispose` 释放它的 `TextureStore`（`osu.Game/Skinning/Skin.cs:350-361`）；换皮肤时由谁、在哪一刻调用 `Dispose`，`SkinManager.cs:120-131` 的换值回调里没有直接写，未逐一核实。
