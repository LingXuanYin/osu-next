# 339：taiko 打击音符照官方 Argon 的样子

**Status:** needs-triage

**类别**：观感 · **区域**：游玩 / taiko
**来源**：2026-11-25，细节盘点（对照官方源码 `pinned-b11b274d`，证据截图和逐帧采样留在 leader 暂存目录 `polish-audit/`）。所有者同日原话：「还是有各种细节不够精致，osu官方客户端在很多细节上做的很精致，我们尽可能还原（但是考虑成本，消耗太大就算了）」。

## 现象

- 打击音符是纯色圆：don 是红圆加深色内圆，kat 是中间镂空的蓝圆环（`src/skin/svg/taikoTextures.ts:48-58`，用在 `src/modes/taiko/TaikoPlayfieldRenderer.ts:1752`、`:2025` 的 `layoutCirclePiece`）。
- 官方 Argon：竖向渐变底色，黑底加两层环，中间一个横向压到 0.8 的 `‹` 图标。`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonCentreCirclePiece.cs:18-31`，渐变 (241,0,0)→(167,0,0)；`ArgonRimCirclePiece.cs:18-31`，渐变 (0,161,241)→(0,111,167)；两者都继承 `ArgonCirclePiece`。
- 同一条轨道上的鼓卷和摇铃中心已经是 Argon 结构（18g），只有打击音符不一样。现成零件：`ArgonCirclePiece` 的黑底和环常量在 `TaikoPlayfieldRenderer.ts:252-258`，摇铃中心的画法在 `:2322`，`‹` 图标在 `:2232`。

## 待定（要所有者一句话）

`docs/SPEC.md:17` 要求视觉原创，不用官方 Argon 皮肤的具体设计。但 18g 的摇铃中心已经照 Argon 的结构和渐变色做了（`TaikoPlayfieldRenderer.ts:249-251`），2026-11-16 所有者也裁定过判定色照官方。这张票是照 Argon（结构 + 渐变色）做，还是只取结构、颜色自选，要所有者定。

成本估 M：只动 taiko 渲染器和贴图，没有开着的票会撞。导入旧版皮肤走 39j 的路径，不受影响。
