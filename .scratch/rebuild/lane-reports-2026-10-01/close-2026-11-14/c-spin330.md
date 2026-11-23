# 330 报告：osu 转盘的层序照官方（在跟随点和判定层之下）

实现方的交付记录，由 leader 整理存入。证据在同名目录 `c-spin330/`。

**分支与提交**：`impl/c-spin330`，代码头 `17a88f1c6`。集成分支 `<pruned>` 已并入一次（`bc961a3c5`，no-ff，文件无交集）。未推送，票面 Status 未改。

## 结果

转盘挪到单独的 `osu-spinner-layer`，位于边框和跟随点之间，没有写 `zIndex`。

- 先红：单测 U1、U2、U3 红。U4（失败淡出）在基线上就过，是刻画用例。e2e 的「同屏」和「往回 seek」红。
- 票面核对：Brief 与代码、官方一致（`OsuPlayfield.cs:68` 的 spinnerProxies 在 `:69` 的 FollowPoints 之下）。
- 变异：去掉渲染路径上的 alpha 镜像，U4 红（`转盘的世界 alpha 1 应等于物件层的 0.6`），U1 到 U3 仍绿。`setFailDrop(null)` 的复位没有做变异。
- 失败淡出（读源码，未运行）：官方 `FailAnimationContainer.cs:133` 只淡出 `HitObjectContainer`。转盘经 `spinnerProxies` 代理，framework 的 `ProxyDrawable` 复用原来的 draw node，所以官方转盘也随这一层淡出。本仓的 alpha 镜像在 `OsuPlayfieldRenderer.ts:782`、`:2187`。
- 物件层审计：挪动没有丢掉这一层的属性或遍历。失败下落按每个 visual 施加（`OsuPlayfieldRenderer.ts:2261`），复位和读数也覆盖转盘（`:2202`、`:2312`，`releaseSpinner` 在 `:1507`）。

## 门禁

- `npm run check`（`17a88f1c6`）退出 0：9801 条，9800 过，0 失败，1 跳过（既有联网用例）；tools 9/9。
- 远端 GPU（标签 `c-spin330-*`）：
  - `red1`（`712947324`）：2 条红，都在转盘层序断言上（转盘在 `osu-objects` 下，索引 3，应低于索引 1 的跟随点）。
  - `final-x3`（`ea26ae809`）：6/6。`m-x3`（`bc961a3c5`，并入后）：6/6。
  - `reg1`（`0b042e0e7`，并入前，16 个 spec）：119/120，唯一失败是 `39m:526`。
  - `39m-base`（`<pruned>`）：3/3。`39m-final`（`ea26ae809`）：3/3。
  - `m-reg1`（`bc961a3c5`，含 330 共 17 个 spec）：122/122，含 `39m:526`。

**受影响的 spec**：`17b`、`17f`、`21e`、`326`、`39m`、`39f`、`39g`、`39d-osu`、`173`、`185`、`22h4-hd-alpha`、`22h4-flashlight`、`16b`、`22g`、`gameplay-osu-pooling`、`gameplay-osu-slider-spinner-pooling`，以及新增的 `tests/330-osu-spinner-layering.spec.ts`。期望值改动在 `failDrop` 和 `feedback`（`原值 → 新值` 见 `c-spin330/baseline-changes.txt`）。没有重截截图基线。osu 单测目录 759/759。

## 截图

三轮，都看过。

- R1 基线 `t2098`，取自临时提交 `11024e932`（`712947324` 加最终夹具），不在分支上。
- R2 本机 e2e `t2090`。
- R3 远端 `t2104`、`t2112`、`t2116`，以及并入后的 `t2112`。

340 px 下能看到判定环压在转盘中心环上。唯一的跟随点落在半透明填充上。前后只有环爆小点的遮挡关系不同（两张截图时刻差 6 ms，不能严格比对），所以层序靠显示树断言。夹具压的是中心环，不是外环；`ea26ae809` 的提交信息写错了，spec 注释已在 `17a88f1c6` 改正。

## 范围外发现

1. 官方有 Smoke 层（`OsuPlayfield.cs:44`、`:67`，pinned `b11b274d`），本仓没有对应的层（`src/modes/osu/OsuPlayfieldRenderer.ts:605` 有记录）。未动。
2. `tests/39m-osu-legacy-feedback.spec.ts:590`：容差 0.04，一次读到 0.0406（S1 t=1507）。
3. `CLAUDE.md:5-7` 写的执行环境与实际的工作方式不一致。
4. `tools/local/shot.mjs:10-12` 只能跑单独的 `.mjs`，不能复用 TypeScript 的 e2e 辅助函数，三轮截图没有用它。
