# c-replayui 报告（2026-11-17）

分支 `impl/c-replayui`，基于集成分支 ce46698a。只有一张票：157。

## 157：核对不成立，没有改产品代码

票面说法：回放标题行（`WatchBanner`）叠在游玩设置面板的「播放速度」行上，要求三个视口里两者包围盒不相交。

### 官方怎么排的（`../ppy-osu-ref/osu` @ `pinned-b11b274d`）

- `ReplayPlayer.cs:111-127`：横幅是 `ScrollingMessage`，`Y = 96`，`Anchor/Origin = TopCentre`。
- `ScrollingMessage.cs:15-45`：横幅宽度铺满，文字从右缘外 `DrawWidth + 10` 起每帧左移 `ElapsedFrameTime × 0.05`，整段越过左缘后回到右缘外。它是一条走马灯，会整段扫过屏幕。
- `ReplayOverlay.cs:30-43`：横幅所在的 `messageContainer` 是 `Depth = float.MaxValue`，画在 `ReplaySettingsOverlay` 后面；设置面板自带 0 到 0.8 的黑色渐变底（`ReplaySettingsOverlay.cs:79-87`），各组背景静止透明度 0.1（`SettingsToolboxGroup.cs:89-94`、`:197-203`）。官方里走马灯的文字本来就是从半透明面板底下穿过。
- 面板内纵向位置：`ReplaySettingsOverlay.cs` 内容外边距 10，组头高 30（`SettingsToolboxGroup.cs:24`），内容上内边距 5（`:42`），按钮行 `IconButton` 缩放 1.4 后约 42，`PlaybackSettings.cs` 竖排间距 10。推出「播放速度」行顶在 10 + 30 + 5 + 42 + 10 = 97 个官方单位，横幅顶在 96。官方里横幅与速度行就是同一行高度。

### 本仓实测（`157/measure.tmp.spec.ts.txt`，本机 `--gpu`，面板展开后量 `getBoundingClientRect`，换算成官方单位）

| 视口 | 横幅顶 | 横幅底 | 速度行顶 | 速度行底 | 按钮行底 |
| --- | --- | --- | --- | --- | --- |
| 1280×720 | 97.07 | 121.07 | 97 | 118 | 87 |
| 1366×768 | 96 | 120 | 97 | 118 | 87 |
| 1920×1080 | 96 | 120 | 97 | 118 | 87 |

数值与上面对官方的推算逐项一致（1280×720 的横幅顶 97.07 是走马灯所在帧的亚像素取整）。原始读数在 `c-replayui/157/measure-banner-vs-rate-row.txt`。

### 结论

- 重叠是官方的版式本身：官方的横幅同样在 Y = 96，面板里速度行同样在 97 起。本仓两处与官方同位，横幅也在面板之下（DOM 里 `WatchBanner` 在 `WatchControls` 前，面板的渐变底盖在横幅上），层次同官方。
- 面板收起时（官方 `ExpandingContainer` 收起宽度 0，只剩齿轮）横幅不与任何东西相交，面板展开且指针在面板内时，走马灯扫过面板区域才会和速度行文字叠上。所以「包围盒不相交」的断言在照官方的前提下写不出来：横幅整段扫过的区域必然穿过展开面板的横向范围，纵向又同行。
- 照票面要求让两者不相交，只能挪横幅的 Y、改面板内行距，或把横幅排到面板之上：每一种都偏离官方，等于观感 parity 倒退。brief 要求「先找到官方两者的相对位置再改」，找到的结果是官方本来就叠。按工单「说法与代码不符的不硬改」，跳过，没有写先红用例，没有改 `WatchBanner.svelte` / `WatchControls.svelte` / `Gameplay.svelte`。
- 票面截图里「正在观看」与「1.00x」叠在一起，截图时指针停在面板内（面板展开）；换皮肤前后一样，因为与皮肤无关，是同一个固定的 Y。

### 若所有者要求偏离官方（建议票面改成这一条再动手）

- 观感 parity 的判据是「照结构不照像素」，横幅位置、层次属于结构，不建议改。
- 如果仍要避开重叠，成本最小的是面板展开且指针在面板内时，让横幅文字在面板横向范围内遮罩淡出（只影响本仓体验，不动 Y 与层次）。这是本仓补充，官方没有，要所有者另有明确决定（CLAUDE.md 范围判据）。

## 其余

- 没有改动产品代码，不需要 impeccable、截图三轮与 `npm run check`（无改动；基线是集成分支 ce46698a，check 9681/9681 见该提交信息）。
- 本机 e2e 只跑了一条临时测量 spec（`node tools/local/e2e.mjs c-replayui 42910 --gpu --no-build tests/c-replayui-157-measure.tmp.spec.ts`，1 passed，已从 `tests/` 删除，内容留在 `157/measure.tmp.spec.ts.txt`）。
- 受影响的 spec 面：无。

## 范围外发现

- 票面截图（1280×720，面板展开）里 HUD 右上的「准确率」和左下的 0:38 时钟会透过面板显示在面板文字旁。官方也是 `ReplaySettingsOverlay` 的渐变底与组背景 0.1 盖在 HUD 之上，没有证据说明偏离，不开票。
