# c-hudfix：248（measurePlayfield 缩放 / 休息段阴影位图 GPU 回读）

分支 `impl/c-hudfix`，基于集成分支 `2c308a56`。证据在 `c-hudfix/`。

## 核对

- 票面说 `ArgonHud.svelte:187-210` 的 `measurePlayfield` 在祖先带缩放时量错。当前代码核实：根节点（在 `.hud` 里，`Gameplay.svelte:3333-3345`，`.hud` 带入场缩放 0.7 与失败演出的缩放）与舞台（`.stage`，`playfield-stage`，`Gameplay.svelte:3359`，与 `.hud` 是兄弟、不缩）不在同一棵变换子树里。旧版用两者 `getBoundingClientRect` 的比值，`.hud` 缩着时百分比里混进 1/0.7，`ResizeObserver` 不监视变换，错值一直留到下一次布局尺寸变化。说法成立，注释里「入场动画（缩放）不影响」也确实不成立。
- 阴影：`shadowTexture.ts:19` 用默认 canvas，243 的 profile 里 `toDataURL` 等 GPU 回读 51 ms。说法成立。
- 修的是原因：量布局坐标（`offsetLeft` / `offsetWidth` 沿 `offsetParent` 链累加，不受任何变换影响），不是在旧量法上再补偿缩放（补偿不了：根节点以中心为原点缩放，位置偏移需要变换原点，量不出来）。

## 改动

- 新 `src/screens/hud/playfieldFrame.ts`：`layoutBoxOf`、`playfieldFrameStyle`（osu 取 512×384 的 playfield 边框，其余玩法整个舞台；尺寸为 0 时返回 null、保持上一次值）。`ArgonHud.measurePlayfield` 改调它们。
- `shadowTexture.ts`：`getContext('2d', { willReadFrequently: true })`，画布留在 CPU。像素循环不动。

## 先红

- 项 1：`tests/248-playfield-frame-under-scale.spec.ts`，先红提交 `47f39743`（模块在、未接线）。远端 RTX 4090 D：1 failed 1 passed。红的是「HUD 根节点 0.7 缩放下重量」：`0.7 缩放下重量.left：期望 256，实测 91`（布局盒 `offsetLeft`，偏 165 px），日志 `c-hudfix/spec-red-remote.txt`。同缩（整个 gameplay 根 0.7）那条旧版本来就对，作不退化对照，红绿都过。
- 项 2：`src/screens/breakOverlay/shadowTexture.test.mts`，假 `document` 记 `getContext` 参数。未改时红：`actual ['2d']，expected ['2d', {willReadFrequently:true}]`（`c-hudfix/shadow-unit-red.txt`）。改后绿，且同一用例逐像素对手算公式（300×262、rgb 51、alpha = round(手算 × 0.8 × 255)）全部相等，即输出像素不变。
- 另有 `playfieldFrame.test.mts`（5 条，手算 osu 边框 (256,84)–(1024,660)）。

## 改后与回归

- 远端（RTX 4090 D）`3fe933e7`：248、39i、122-ux-hud、243、21e、100-break-overlay、48j-hud-overlay 共 45 passed（`regression-remote-04e83076.txt`）。
- 248 spec 两条缩放用例远端 ×3 全绿（`spec-remote-eabfa7f5-canvas-bytes-differ.txt`）。
- **发现与处置**：我原先在 248 spec 里断言两种画布的 PNG data URI 逐字节相同，远端红了（长度 19538 对 19446）。查：解码回像素后逐通道比，`differing = 0`、maxRgb = 0、maxAlpha = 0（`canvas-compare-remote.json`，×3）。即 GPU 画布与 CPU 画布的 PNG 编码路径不同、字节不同，像素相同；票面「输出像素不变」按像素成立。该断言改为解码后像素逐通道相同。
- 耗时读数（远端，同一台、冷首次）：默认 GPU 画布 108–206 ms，willReadFrequently 画布 2.3–4.7 ms（写像素 + toDataURL，300×262）。本机读数没有量（本机浏览器锁排队，且这是 GPU 回读的现象，远端已出数）。
- `npm run check` 退出 0（末尾 20 行 `check-tail.txt`）。
- 受影响的 spec 面：39i-legacy-hud-skin（Playfield 层）、122-ux-hud、243、21e、100-break-overlay、48j-hud-overlay、34c（注释引用）。

## impeccable

`detect --json src/screens/hud/ArgonHud.svelte`：`[]`（`c-hudfix/impeccable-ArgonHud.json`）。本票无用户可见的视觉改动（外框是不可见的定位盒，稳态数值不变），不走截图三轮；稳态像素位置由 39i 的 Playfield 层用例（读真实屏幕矩形）回归。
