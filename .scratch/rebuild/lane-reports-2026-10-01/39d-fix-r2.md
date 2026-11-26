# 39d 修复轮 2（实现）—— 工作文件

leader 裁定 2026-09-26：D12 暂不核销，首轮登记的 6 项里只有转盘（39f/D24）能另开票，其余 5 项 + 1 处
离题观察全部本轮做掉。裁定原文见 `<leader-scratch>/resume-2026-09-24/lane-39d.md` 「修复轮 2」一节。

## 待做清单（对应 lane 文件 1-10 条）

1. 滑条球（`sliderb*`）：钉住 `DrawableSliderBall.cs`/`DrawableSlider.cs`/`LegacySliderBall.cs` 的 CS 缩放行号，实现。
2. 反向箭头（`LegacyReverseArrow.cs`）：按显示尺寸 + 256 上限。
3. taiko overlay（`taikohitcircleoverlay`）：新增第二层精灵，`legacyNames.ts` 加映射。
4. taiko 大鼓（`taikobighitcircle`/`taikobighitcircleoverlay`）：查找+回落。
5. mania `WidthForNoteHeightScale`：接进 `maniaSkinConfig.ts`→渲染器；另核 0.9 宽度因子在官方旧版皮肤路径下有没有依据。
6. taiko 默认鼓点方块问题：A/B（纯 HEAD vs overlay），本轮无论谁的锅都修，官方默认应为圆。
7. 每条：尺寸表补行、端到端、拔线、视觉 ≥1 轮（`.tmp/39d-shots/round-D/`）。
8. 转盘不做，交 39f/D24。
9. 回归面（最后一次改源码之后跑）。
10. 完成后才派核实方。

## 进度

（每完成一项追加一行）

- **第 6 项（taiko 默认鼓点方块）：真实回归，已定位根因并修复。** A/B 实测：纯 HEAD 是正常圆形
  （`.tmp/39d-shots/round-D-ab/default-taiko-purehead.png`），HEAD+overlay 是直角方块——**是本票
  首轮引入的真实缺陷**，不是既有问题、也不是环境态。根因：`src/modes/{osu,taiko}/
  skinTextureBridge.ts` 里 `getSkinTexture()` 的裁切逻辑写成 `getSkinTextureScale(name) ?? 1`
  再无条件裁切——默认皮肤（`DefaultSkin`）从不实现 `getTextureScale`，恒回落 `?? 1`，于是默认
  SVG 贴图（`RASTER_SCALE=3` 光栅化，128 逻辑单位×3=384 原生像素，纯粹是内部提高清晰度的实现
  细节，不是 legacy 皮肤的 `@2x` 概念）被当成"原生 384、scale=1"硬裁到上限（taiko 160、osu 256）
  ——圆形贴图裁掉外圈后中心只剩纯色填充区域，肉眼看起来像直角方块；taiko 裁得更狠（160/384≈42%）
  比 osu（256/384≈67%）更明显，这也是为什么只在 taiko 上一眼看出、osu 那张此前看着"差不多正常"
  （其实也被裁了一点，只是没那么显眼）。**修复**：两个 `skinTextureBridge.ts` 改成
  `scale===undefined` 时完全跳过裁切（用原始纹理），只有真的从导入/谱面层解析到时才裁——与尺寸
  公式那条判据统一。修复后云端复测：HEAD+overlay 下 taiko/osu 默认贴图都恢复成圆形，与纯 HEAD
  逐像素一致；9/9 既有 39d spec 仍全绿（裁切逻辑对"scale 有定义"的分支完全没变，非默认皮肤的
  裁切测试不受影响）。

- **第 1/2/3/4/5 项：三份子 agent 委派 brief 已写好并派发。**
  - `brief-osu-r2.txt`：滑条球（sliderball，384 上限，`OsuLegacySkinTransformer.cs:38`）+
    反向箭头（reversearrow，256 上限，`LegacyReverseArrow.cs:49`），复用已有的 `legacyCircleElementSize`，
    `maxDisplaySizeFor()` 按元素名区分上限。
  - `brief-taiko-r2.txt`：taiko overlay 第二层精灵（`taikohitcircleoverlay`）+ 大鼓
    （`taikobigcircle`/`taikobigcircleoverlay`，回落到普通尺寸贴图），`legacyNames.ts` 加映射，
    `HitVisual` 加 `overlaySprite`，新增 `optionalTextures`/`tryLoadOptionalTexture()`。
  - `brief-mania-r2.txt`：`WidthForNoteHeightScale`（`LegacyNotePiece.cs`）接入 `Layout`/
    `createLayout()`，tap/head/tail 宽度公式按 `getSkinTextureScale!==undefined` 分支——导入
    legacy 皮肤时官方宽度恒等于列宽（`DrawWidth`），本仓的 0.9 系数**核查确认官方无出处**（搜遍
    `osu.Game.Rulesets.Mania/` 未见 legacy note 渲染路径上有 0.9 常量；仅有的几处 0.9 要么是
    Argon/Default 皮肤类、要么是 playfield 级 `side_gap`，都不是这条路径），只在未导入皮肤（走
    默认几何）时保留 0.9。
  - 三个都已交子 agent 后台派发，日志分别在
    `.tmp/39d-shots/agent-{osu,taiko,mania}-r2.log`。派发时间 2026-09-26。
  - **完成后核实**：`git status --short -- src/` 逐文件核对 mtime，确认三个子 agent 调用只写了各自
    该写的文件（osu 两个/taiko 三个/mania 一个），`src/modes/osu/OsuRuleset.ts`/`cursorTrack.ts`
    的并发变动（24c 道在同一时间窗口内活跃编辑）不是本票的子 agent 调用写的（grep 三份日志确认，只在
    osu-r2 日志里出现过一次 `OsuRuleset` 字样，是 import 行上下文，不是对该文件的写入）。
  - advisor 复核发现 mania `noteHeightScaleOverrideLogical` 的回落值写错了——子 agent 按 brief 字面
    落成"未声明时回落 `undefined`→列宽"，但官方真实回落链（`LegacySkin.cs:147-150`）是"回落
    `MinimumColumnWidth`（全体列宽最小值），只有完全没导入皮肤时才回落列宽"——手工改正
    `ManiaPlayfieldRenderer.ts` 对应那几行，`npx tsc --noEmit -p tsconfig.app.json` 复核 EXIT=0。
  - 尺寸表新增行（追加进本文件"尺寸规则表"，出处见子 agent brief 里逐行钉的 C# 行号）：
    | 模式 | 元素 | 官方规则 | 出处 | 结论 |
    | osu | 滑条球 `sliderb`/`sliderb0` | `WithMaximumSize(OBJECT_DIMENSIONS*3=384)`，外层乘
      `HitObject.Scale`（`radius/OBJECT_RADIUS`） | `LegacySliderBall.cs:38-51`、
      `OsuLegacySkinTransformer.cs:38`、`DrawableSlider.cs:132,348` | 已实现，复用
      `legacyCircleElementSize`，裁切上限单独 384（`maxDisplaySizeFor`） |
    | osu | 反向箭头 `reversearrow` | `WithMaximumSize(256)`，同一个 `Scale`，**官方没有额外 0.5
      倍数** | `LegacyReverseArrow.cs:49` | 已实现，本仓旧的 `*0.5` 只在未导入皮肤时保留 |
    | taiko | 鼓点 overlay `taikohitcircleoverlay` | 独立 Sprite，同一 `maxSize:160`、同一
      `DrawHeight/128` 系数，不吃 tint | `LegacyCirclePiece.cs:56-64,104-109` | 已实现，新增
      `overlaySprite`+`legacyNames.ts` 映射 |
    | taiko | 大鼓 `taikobigcircle`/`taikobigcircleoverlay` | 同一套公式，prefix 换成
      `taikobig`，缺失回落普通尺寸 | `LegacyCirclePiece.cs:53-64` | 已实现，`optionalTextures`+
      `tryLoadOptionalTexture` 找不到时整体回落 |
    | mania | `WidthForNoteHeightScale` | 未声明时回落 `MinimumColumnWidth`（全体列宽最小值），
      只有完全没导入皮肤时才回落 `DrawWidth`（列宽） | `LegacySkin.cs:147-150`、
      `LegacyManiaSkinConfiguration.cs:82` | 已实现（advisor 核实修正回落值） |
    | mania | note 宽度 0.9 系数 | 搜遍 `osu.Game.Rulesets.Mania/` 全部源码，legacy note 渲染路径
      上没有任何 0.9 官方出处（`ManiaPlayfieldAdjustmentContainer.cs:48` 是 playfield 级
      `side_gap`，`Argon`/`Default` 皮肤类的 0.9 是另一套皮肤，不是 Legacy 类） | 无官方出处 |
      结论：0.9 是本仓自造近似，只在未导入皮肤时保留，导入皮肤时改用整列宽（无 0.9） |
  - 三份测试追加子 agent brief 已并行派发（osu 2 条：非标准尺寸+384 裁切；taiko 3 条：overlay+大鼓
    查找+大鼓回落；mania 2 条：WidthForNoteHeightScale+MinimumColumnWidth 回落），日志
    `.tmp/39d-shots/agent-{osu,taiko,mania}-tests-r2.log`。

- **修复轮 2 收尾：全部完成，16/16 新增+既有 39d 用例连续 3 轮云端全绿，60/60 全量回归全绿，
  `npm run check` EXIT=0（1948/1948 单测）。**

  **云端首跑发现并修复的 3 处纯测试设计 bug（不是产品代码 bug，逐条记录避免同类事故复发）：**
  1. osu 滑条球/反向箭头测试最初假设"不吃连击色 tint"——云端实测发现 `OsuPlayfieldRenderer.ts:188-189`
     `visual.ball.tint = tint; visual.arrow.tint = tint` 确实吃 tint，且**纯白连击色也不是恒等映射**
     （`normaliseComboColour` 的 HSPA 感知亮度公式对纯白会算出 P>1，仍会向目标亮度 0.6 校正一截，
     实测约压暗到 92%）。改成显式调用 `normaliseComboColour` 算出真正的预期色。
  2. taiko 大鼓「找到」用例最初用 `BIG_NATIVE=180`——忘了 `'taiko-big'` 走的是跟 `'taiko-don'` 同一条
     `getSkinTexture()` 管线，会被同一个 `MAX_DISPLAY_SIZE=160` 裁切（官方行为的正确镜像，不是本票的
     锅），改成 150（< 160，不触发裁切），裁切行为本身已有专门用例覆盖。
  3. mania tap 精灵头注释抄错——写成"顶边贴判定线往下长 anchor(0.5,0)"（那是 hold 头/尾/body 的
     锚点），实际 `ManiaPlayfieldRenderer.ts:454` 是 `sprite.anchor.set(0.5)`——**居中锚定**（round 1
     自己的注释其实早就写对了这一点，round 2 新用例没查就照抄错了），导致横向扫描的 y 坐标算错，
     往下偏移了整整半个音符高度、扫到判定线以下的空白区。改成直接用 `hitLineYCanvas`（居中点）扫描。

  另有 1 处云端实测确认的诊断线索被 advisor 提前拦下（未落地就改正）：mania
  `noteHeightScaleOverrideLogical` 未声明 `WidthForNoteHeightScale` 时的回落值——子 agent 按 brief 字面
  写成回落 `columnWidthLogical`（当前列自己的列宽），advisor 复核官方 `LegacySkin.cs:147-150`
  （`width=existing.WidthForNoteHeightScale; if(width<=0) width=existing.MinimumColumnWidth;`）
  指出应回落 `MinimumColumnWidth`（全体列宽最小值）——已在子 agent 落地的代码基础上手工改正，并通过
  「列宽不等的夹具（20,50,50,20）+ 音符放在非最小宽度的列」这条新增用例（用例 2）的变异测试验证
  （变异：强制 override 恒为 null → 两条新用例全部转红，其中用例 2 的错误值证实回落链走对了地方）。

  **尺寸表新增行**（追加进"尺寸规则表"，出处已逐行核对官方 C# 源码）：

  | 模式 | 元素 | 官方规则 | 出处 | 结论 |
  | --- | --- | --- | --- | --- |
  | osu | 滑条球 `sliderb`/`sliderb0` | `WithMaximumSize(OBJECT_DIMENSIONS*3=384)`，外层乘 `HitObject.Scale`（`radius/OBJECT_RADIUS`），复用 `legacyCircleElementSize` | `LegacySliderBall.cs:38-51`、`OsuLegacySkinTransformer.cs:38`、`DrawableSlider.cs:132,348` | 已实现+测试+拔线+视觉，全绿 |
  | osu | 反向箭头 `reversearrow` | `WithMaximumSize(256)`，同一个 `Scale`，**官方没有额外 0.5 倍数** | `LegacyReverseArrow.cs:49` | 已实现+测试+拔线+视觉，全绿；本仓旧的 `*0.5` 只在未导入皮肤时保留 |
  | taiko | 鼓点 overlay `taikohitcircleoverlay` | 独立 Sprite，同一 `maxSize:160`、同一 `DrawHeight/128` 系数，不吃 tint | `LegacyCirclePiece.cs:56-64,104-109` | 已实现+测试+拔线+视觉，全绿；新增 `overlaySprite`+`legacyNames.ts` 映射 |
  | taiko | 大鼓 `taikobigcircle`/`taikobigcircleoverlay` | 同一套公式，prefix 换成 `taikobig`，缺失回落普通尺寸 | `LegacyCirclePiece.cs:53-64` | 已实现+测试(查找+回落各一条)+拔线+视觉，全绿；`optionalTextures`+`tryLoadOptionalTexture` |
  | mania | `WidthForNoteHeightScale` | 未声明时回落 `MinimumColumnWidth`（全体列宽最小值），只有完全没导入皮肤时才回落列宽 | `LegacySkin.cs:147-150`、`LegacyManiaSkinConfiguration.cs:82` | 已实现+测试(声明值+回落各一条)+拔线+视觉，全绿 |
  | mania | note 宽度 0.9 系数 | 搜遍 `osu.Game.Rulesets.Mania/` 无官方出处（`ManiaPlayfieldAdjustmentContainer.cs:48` 是 playfield 级 `side_gap`，Argon/Default 皮肤类的 0.9 是另一套皮肤） | 无官方出处 | 结论：本仓自造近似，只在未导入皮肤时保留；导入皮肤时改用整列宽（无 0.9）——**round 1 自己的 tap 测试因此需要更新期望值**（widthBasis 去掉 ×0.9，改用 `MinimumColumnWidth` 作高度基准，已修复并验证） |
  | taiko | 默认鼓点方块（第 6 项，见上一条进度） | — | — | 已修复（round 1 自己引入的裁切条件 bug），已验证 |
  | osu/taiko/mania | 转盘 | 完整 legacy 动画架构，超出本票范围 | `LegacyNewStyleSpinner.cs` | 交 39f/D24，不在本票 |

  **拔线证据**（服务器副本 `39d-m1`~`39d-m5`，逐个 sed/perl 变异→跑 spec→确认精准变红→清理，全部完成后
  只剩 `39d-r2main` 一个槽位）：
  1. 滑条球尺寸公式回退旧几何 → 两条 osu 用例精准变红，其余不受影响。
  2. 反向箭头尺寸公式回退旧 `*0.5` → 仅箭头用例变红，其余 3 条不受影响。
  3. taiko overlay 强制 `visible=false` → 仅 overlay 用例变红，大鼓两条不受影响。
  4. taiko `bigBaseTexture` 强制 `null`（模拟"查找失效"）→ 仅"找到"用例变红，"回落"用例不受影响
     （证明两条用例各自独立覆盖查找/回落两条分支，不是同一条断言在打两次）。
  5. mania `noteHeightScaleOverrideLogical` 强制 `null` → 两条新 mania 用例同时变红。

  **视觉验证**（预测先写、后看图，`.tmp/cloud-39d-r2main/test-results/39d-visual/`）：滑条球（150 原生，
  非标准+384 裁切两张）、taiko overlay（大方块套小方块，小方块未被压暗）、taiko 大鼓（找到/回落两张，
  尺寸随原生贴图差异可见）、mania（WidthForNoteHeightScale 声明值用例 + MinimumColumnWidth 回落用例，
  后者在宽列里看到明显偏矮的音符）——全部符合预测，无一处"看了没看出来"。

  **D12 相关 6 项交后续票检查**：转盘（39f/D24）本票不做，其余 5 项（滑条球/反向箭头/taiko
  overlay/taiko 大鼓/mania WidthForNoteHeightScale）本轮全部完成，均有尺寸表出处+测试+拔线+视觉
  四件套，符合票面"要建什么"原文范围。修复轮 2 到此完成，槽位已清空，等待 leader 核实方验收。
