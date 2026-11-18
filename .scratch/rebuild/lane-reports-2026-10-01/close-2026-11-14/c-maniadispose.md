# c-maniadispose：218 mania 渲染器销毁不读在用皮肤（2026-11-18）

分支 `impl/c-maniadispose`。证据在 `c-maniadispose/218/`。

## 核对
- `ManiaPlayfieldRenderer.ts` `releaseBarLine` 的 `getSkinTextureSync('mania-stage-hint')`（当前约 2500 行）属实：`dispose()` 对在场小节线调它，`legacyLook` 为真时才取。
- 其他模式的销毁路径：osu `release/releaseSlider/releaseSpinner/releaseFollow`、catch `release*`、taiko `releaseHit/releaseBarLine/...`、mania `releaseTap/releaseHold/releaseJudgementVisual`、mania 的 legacyStage / argonStage / argonTextures 的 dispose，都不读皮肤纹理（读皮肤的 `getSkinTextureSync` 全在 acquire / 每帧更新里）。同类问题只有 mania `releaseBarLine` 一处。
- 渲染器不订阅皮肤变化（纹理桥各自订阅）；Pixi 应用 `autoStart:false`，卸载后不再渲染，所以谱面层先清、渲染器后销毁时，旧纹理集被回收而精灵尚未销毁不会被画。

## 改动
- `ManiaPlayfieldRenderer.dispose()`：在场小节线直接 `sprite.destroy({children:true})`，不走 `releaseBarLine`。
- `Gameplay.svelte`：`setBeatmapSkinLayer(null)` 从 213 的延后队列移回卸载同步段（渲染器 / 场景 / 归还之后，`clock?.dispose()` 之前）；原来为它写的「必须排最后」注释删掉。
- `tests/213-gameplay-teardown.spec.ts`：切片数判据 6 -> 5（清层不再是队列里的一项）。

## 先红 / 改后
| 用例 | 改前（`932635c7`，只有测试） | 改后（`c5c5aa45`） |
| --- | --- | --- |
| `src/modes/mania/ManiaPlayfieldRenderer.dispose.test.mts`（旧版外观小节线在场、清用户皮肤后销毁） | 红：`mania-stage-hint was not preloaded`，栈 `releaseBarLine <- dispose`（`218/red-unit.txt`） | 绿 |
| `tests/218-mania-dispose-skin.spec.ts`（空闲回调永不触发；谱面 `[Colours]` 声明连击色；退出后 `__owSkinProbe().comboColour0` 回到基线；再开一局全程无 pageerror） | 红：远端退出后仍是谱面层连击色 {10,200,30}（`218/red-e2e-remote.txt`，`c-maniadispose-red-1`） | 绿（远端、本机） |

## 回归
- 远端 `c-maniadispose-green-1`（`c5c5aa45`；36c、48u、213、141、39c-mania-skin、218、39b、gameplay-osu-pooling、20b-mania-pooling）：37 passed、1 failed（`218/remote-green-1.txt`）。
  失败是 `tests/20b-mania-pooling.spec.ts:103`（`locator('canvas')` 期望 0 得 1）：205 起结算页自带 `results-accuracy-ring` 画布，c-teardown 报告已预言过这一处，与本票无关，没改（见下）。
- 本机 `node tools/local/e2e.mjs c-maniadispose 42850 --gpu tests/218-mania-dispose-skin.spec.ts tests/213-gameplay-teardown.spec.ts`：3 passed（`218/local-e2e.txt`）。
- `npm run check` 退出 0（单测 9813 个），末 20 行 `218/check-tail.txt`。
- `impeccable detect --json src/screens/Gameplay.svelte`：`[]`（`218/impeccable-Gameplay.json`）。无用户可见界面改动，未走截图三轮。

## 范围外
- `tests/20b-mania-pooling.spec.ts:103` 红在 205 结算页的准确率圈 canvas（同 c-teardown 报告列出的几处：`gameplay-osu-slider-spinner-pooling.spec.ts:127`、`shell-toolbar-jukebox.spec.ts:399/403`）；修法同 141，计数排除 `[data-testid="results-accuracy-ring"]`。
