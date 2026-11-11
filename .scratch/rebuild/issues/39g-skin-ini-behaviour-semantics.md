# 39g：皮肤的 skin.ini 行为语义：光标族 / 滑条球 / 转盘 / 命中圈层级 / 逐帧动画（追加票）

**Status:** done

**阻塞于**：**17c**（光标族要消费的「游玩里先有光标精灵」由它建；没有光标，`CursorExpand` 一类的行为没有施加对象）；**39f**（转盘的旧版皮肤渲染，`SpinnerFrequencyModulate` 一族与它同一个渲染函数）。
**性质**：功能补漏（皮肤语义的消费层）。**起因**：45 号对账（2026-10-14）查出 spec 故事 289、290、291、293、295、299 从未开票，故事 287（光标部分）部分交付。

## 现象

`src/skin/ini/legacySkinDecoder.ts` 已经**解析**了一批 `skin.ini` 行为标志，但**没有任何消费方**（`:165-175` 一个函数里连着读十个键）：

| 键 | 解析位置 | 消费方 |
| --- | --- | --- |
| `CursorExpand` | `legacySkinDecoder.ts:165` | 无 |
| `CursorRotate` | `:166` | 无 |
| `CursorCentre` | `:167` | 无 |
| `CursorTrailRotate` | `:168` | 无 |
| `SpinnerFrequencyModulate` | `:169` | 无 |
| `SpinnerNoBlink` | `:170` | 无 |
| `SpinnerFadePlayfield` | `:171` | 无 |
| `LayeredHitSounds` | `:172` | 只有 mania 旧版皮肤静音 layered 一个特例（`tests/39b-imported-skin-gameplay.spec.ts:956`），**配置本身没被读** |
| `AllowSliderBallTint` | `:173` | 无 |
| `SliderBallFlip` | `:174` | 无 |
| `HitCircleOverlayAboveNumber` | `:175`（含官方的拼写错误 `HitCircleOverlayAboveNumer` 兼容分支） | 无 |

另外：

- **滑条球色 / 滑条边框色 / 转盘背景色**（故事 289）：`SliderBall` 色未解析（`src/modes/osu/OsuPlayfieldRenderer.ts:214` 一带的渲染器注释自陈）；`SliderBorder` / `SpinnerBackground` 全仓无痕。
- **逐帧动画**（故事 299）：只有 catch 接盘（`src/modes/catch/CatchPlayfieldRenderer.ts:208`）；osu! 的滑条球仍取首帧（`src/skin/import/legacyNames.ts:36` 只选 `sliderb0`）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Skinning/Legacy/LegacySkinConfiguration.cs`：每个键的默认值与语义。
   - `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyCursor.cs`、`LegacyCursorTrail.cs`、`LegacyCursorParticles.cs`：`CursorExpand`（点击放大倍数）、`CursorRotate`（跟随移动方向旋转）、`CursorCentre`（锚点）、`CursorTrailRotate` 各自的具体数值与生效条件。
   - `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacyMainCirclePiece.cs`：`HitCircleOverlayAboveNumber` 的层级。
   - `osu.Game.Rulesets.Osu/Skinning/Legacy/LegacySliderBall.cs`：`SliderBallFlip`（按方向镜像）、`AllowSliderBallTint`（是否吃连击色 tint）、`SliderBall` 色的取用。
   - `osu.Game/Skinning/GlobalSkinColours`：`SliderBorder` / `SpinnerBackground` 是不是在这一族里（核实命名与来源）。
   - `osu.Game/Skinning/Legacy/LegacySkin.cs` 一带的 `AnimationFrameExtension` / 动画帧扩展规则：逐帧动画怎么按帧率轮播、帧文件名的匹配。
2. **实现**：把这些键真正接到渲染器上。**每个键一个断言**，不写「一堆键一起接」。
3. **逐帧动画**：osu! 的滑条球等改成按皮肤声明的帧率轮播（catch 已有先例可复用）。
4. **分层打击音**（故事 295）：`LayeredHitSounds` 配置真的被读（现在只有一个 mania 特例）。与 28 号票的 `SamplePlayer` 接线。
5. **设置开关**：无（这些是皮肤声明的行为，不是用户设置）。

## 验收条件

1. 规则表逐条带出处，每行一个键。
2. 自造 `.osk` 夹具：每个键各一份「开着 / 关着」的对照。
3. 🔴 **端到端从真实入口**（设置页导入自造 `.osk` → 选歌 → 游玩）：
   - `CursorExpand=0` 时点击光标不放大、`=1` 时放大（读实际渲染尺寸）；拔线必须红。
   - `CursorRotate` / `CursorCentre` / `CursorTrailRotate` 各一条；拔线必须红。
   - `SliderBallFlip=1` 时向左移动的滑条球贴图镜像（读纹理翻转状态或像素）；拔线必须红。
   - `HitCircleOverlayAboveNumber` 两态下数字与外圈的遮挡关系（读层级或像素）；拔线必须红。
   - `SliderBall` / `SliderBorder` / `SpinnerBackground` 声明颜色后游玩画面上真的用上了（读实际色值）；拔线必须红。
   - 逐帧滑条球按帧率轮播（采多个时刻的纹理不同）；拔线必须红。
   - `LayeredHitSounds=0` 时不叠加附加音效（读播放器状态）；拔线必须红。
4. 回归：`tests/39b-imported-skin-gameplay.spec.ts`、`tests/39c-*.spec.ts`、`tests/39d-*.spec.ts`、`tests/gameplay-osu-pooling.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG，每个键至少一张。

## 红线 / 约束

- port 块：**42450**。
- **素材边界**：行为键（`CursorExpand` 一类）是**布尔配置**，值可抄；皮肤贴图本身来自用户导入，不进仓库。`src/skin/default/` 不得出现二进制。
- `OsuPlayfieldRenderer.ts` 与 17b / 17c / 39f 同一文件，必须串行（17b → 17c → 39f → 本票）。
- `src/skin/ini/legacySkinDecoder.ts` 与 39h 的 mania 版不同文件，可并行。

## 范围追加（2026-10-28，leader）：D313

- 没有 `skin.ini` 的 `.osk`：官方 `Version` 是最新版 2.7（`osu.Game/Skinning/Skin.cs:108-116`；导入时 `SkinImporter.cs:157-188` 把它写成 `Version: latest`），本仓 `src/skin/import/loadOsk.ts:53` 一律走 `parseSkinIni`，得 1.0（官方只在 `skin.ini` 在、没写 `Version` 时才是 1.0，`LegacySkinDecoder.cs:66-72`）。
- 改在解码与导入这一层，不在各个消费方各补一处。所有按 `Version` 分支的行为跟着变，验收时逐个列出受影响的消费方（39h 的右列线 `LegacyStageBackground.cs:101` 是其中一处），各加一条没有 `skin.ini` 的用例。

## D313 转出（2026-10-29，leader）

- D313 转给 39j 第二段 2a：39j 的鼓面按 `Version` 分两支（`osu.Game.Rulesets.Taiko/Skinning/Legacy/LegacyInputDrum.cs:69`），本票阻塞于 17c、39f，排得远。上面「范围追加 D313」的要求照旧由 39j 执行，本票不再承接。见 `rebuild/issues/39j-taiko-legacy-playfield-skin.md`「第一阶段审查」第 1 条。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `3d6b35a1`。impl/39g f7a8240d；leader 在合并树上 npm run check 8207/8207。实现方：39g spec 10/10（--gpu，合并后重建）；视觉三轮 + final（每键一张，LayeredHitSounds 无画面以 AudioBufferSourceNode.start 计数）；impeccable detect --json []（无 .svelte）。先红：单测接缝取得（光标族 9 条实现前全红等）；端到端未取得拔线先红。leader 裁定：SliderBallFlip、SpinnerFadePlayfield 官方无消费方（LegacySkinEncoder.cs:36 :45、RetroSkin.cs:44 只写不读；LegacySliderBall.cs:99-108 只撤销父级旋转），照 Q8「官方没有的不做」，票面「按方向镜像」作废。已知偏离：滑条体渐变离散 11 带、旧版拖尾淡出曲线按 Argon 推断。范围外：DEFAULT_SKIN_CONFIG 的 CursorTrailRotate=false 与官方 ?? true（LegacyCursorTrail.cs:37）相反，列入待开 needs-triage。规则表 .scratch/rebuild/lane-reports-2026-10-01/39g-evidence/rules.md。
