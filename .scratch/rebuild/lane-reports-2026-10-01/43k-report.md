# 43k 关票报告（2026-10-12）

## 1. 机制（直接证据）

- 导入皮肤、导入 `.osz` 各留一张 toast：托盘固定右上、工具栏下、宽 320、`z-index: 60`（`src/shell/NotificationTray.svelte:138-157`）。43c 把轮播挪进右列之后，**首行**的右端落在卡片下面。1280×720 实测：皮肤卡（39c 夹具皮肤名长，折成 3 行）[980,115,1260,204]；「导入完成」卡 [980,60,1260,107]（`geom-full.txt`）。
- 截图（leader 看过）：两张卡压在首行右端；搜索框右段与排序控件也被压住一部分。
- Playwright 的命中检查一直失败，直到 toast 在 12000 ms 自动消失（`src/shell/notifications.ts:136`）。一次真实点击实测 `CLICK_MS=12263`（`click.txt`）。每个用例两到三次「导入并开局」，于是吃满 30 s 默认预算（`:113`、`:2425`）或 `:1483` 自己的 `test.setTimeout(36_000)`（三轮共需约 51.7 s）。
- **不是悬停冻结**：点击重试期间指针事件日志为空（Playwright 在命中检查失败时不移动鼠标）；不悬停时 toast 约 12.1 s 消失（`freeze.txt`、`freeze2.txt`）。放宽超时后 `:113` 36.1 s、`:2425` 36.4 s 通过（`before-long.txt`），`:1483` 的预算写在用例里，放宽 CLI 超时救不了。

## 2. 和官方的对照（leader 已逐条回 `pinned-b11b274d` 核实）

- 自动消失：`NotificationOverlayToastTray.cs:113-133`，`IsImportant ? 12000 : 2500`，`Notification.cs:40` 默认 `true`。我方 12000 一致。完成态也是 12000（`ProgressNotification.cs:170-192` 另开一条 `IsImportant` 默认值的通知）——**实现方报告里「完成态略有出入」这一句不成立**。
- 悬停：官方到期时若仍悬停就再排完整延时，离开后 0–12 s 内消失；我方离开时重排满 12 s。差距登记为 D85，承接 [38b](../issues/38b-shell-toast-parity.md)。
- 点击：官方左键点卡片即关（`Notification.cs:247-255`，`Activated` 返回 false 时不关），非左键按下关（`:235-245`），进行中的进度卡左键不关、非左键按下=请求取消（`ProgressNotification.cs:231`、`:266-281`）。我方只有 `×`。同样归 38b。
- 托盘下面有没有可交互控件：官方也有。`SongSelect.cs:252-297` 右列顶部的 `FilterControl`（搜索框、星级滑条、排序 / 分组 / 收藏下拉）就在托盘足迹里。⇒ 「托盘盖住控件」本身两边同构。
- 但官方轮播首项从 `visibleHalfHeight` 开始排（`Carousel.cs:858`、`:897`、`:963`），首行不会落在托盘下面。实现方用仓库的 `officialChain(1280,720)` 推算官方首项约在 y≈502（`official-geometry.mts`；**读源码推算，没有在官方客户端里实测**）。⇒ 首行被盖是我方 D70 几何缺口的后果，产品侧修法归 **43g**（已在 43g 票面追加验收）。

## 3. 修法（只改测试）

`tests/helpers/skin39c-catch.ts` 新增 `waitForStartClickable(page, startButton)`：等按钮可见 → 等导入的进度卡完成（出现 `×`）→ 用产品自己的 `×` 关掉全部通知，并断言一张不剩。四处调用点一行替换（行号不变）：`39c-catch-gameplay.spec.ts` 的 `importOszAndStart`、`39c-mania-skin.spec.ts` 同名函数、`helpers/skin39c-manage.ts` 的两个 `prepare…StartButton`。

为什么要先等进度卡完成：第一版只用裸循环关通知，`:113` 的第二次导入红了。库里已有这套谱面时，按钮在导入落幕前就可见，裸循环发现还没有 `×` 就直接退出，随后「导入完成」卡又盖上来。

没有 `force: true`，没有删或放宽断言，新增两条断言。

## 4. 验证

| 谁 | 环境 | 内容 | 结果 |
| --- | --- | --- | --- |
| 实现方 | 本机，headless-shell 软件渲染（SwiftShader），主配置 | 修复前 HEAD（`git archive` 副本）三条 | 3/3 红，调用日志均点名通知托盘拦截指针（`before-default.txt`） |
| 实现方 | 同上 | 修复后三条 × 3 遍 | 9/9 绿（`after-repeat3.txt`） |
| 实现方 | 同上 | `39c-skin-manage` + `39c-catch-gameplay` + `39c-mania-skin` | 22/22 绿（`reg-39c.txt`） |
| 实现方 | 同上 | `43c-layout-seams`、`43c-songselect-columns`、`43d-songselect-details`、`43e-songselect-active-contrast`、`library-management` | 36/36 绿（只说明没有连带破坏；这些 spec 不走被改的 helper） |
| 实现方 | 本机 | `npm run check` | 退出 0（单测 2109 通过） |
| leader | 本机 D3D11 硬件渲染（RTX 4060，`node tools/local/e2e.mjs 43k 42011 --gpu`） | 三份 39c 全跑 | 21/22。`:113`、`:1483` 绿；`:2425` 红在**像素断言**（样本 2 的 R=217，预测 211.1±3），不是点击（`leader-gpu-39c.txt`） |
| leader | 同上 | `:2425` 单跑 | GPU 2/2 绿，软件渲染 1/1 绿 |

`:2425` 的像素红与本票机制无关：点击那一步已经过了，红在之后读截图像素。它读的是 `page.screenshot()` 合成帧，实测值比预测更接近渐变起点，像是截到了较早的一帧，属于 19g 要分辨的「读回 / 截图时机」一类。登记为 D86，承接 19g。

## 5. 没有验证的

- 官方首项位置是读源码推算的。
- 约 38 份 spec 在导入后点 `start-difficulty`，可能各自暗含一次 12 s 等待，没有测量（已写进 43g 的追加验收）。
- 实现方用临时 tsconfig 查三份被改 spec，发现 `39c-catch-gameplay.spec.ts:590`、`:2497` 两处既有类型错误。leader 对整个 `tests/` 跑出 29 处，登记为 D87，承接 [02d](../issues/02d-typecheck-tests.md)。
