# 48f：内置皮肤下鼓卷画在输入鼓面之上（遮罩关系未核）

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：18b：…内置皮肤下鼓卷画在输入鼓面之上（遮罩关系未核）。；收尾批量开票 2026-11-13，leader roster

## 现象

内置皮肤下鼓卷画在输入鼓面之上；报告方未核官方的遮罩关系。

## 证据

- src/modes/taiko/TaikoPlayfieldRenderer.ts:855 的层序：... drumBody → barLineLayer → objectsLayer → judgementLayer → proxyLayer → flyingLayer，物件层整体在输入鼓面之上
- src/modes/taiko/TaikoPlayfieldRenderer.ts:1665（鼓卷按是否 proxied 放 proxyLayer / objectsLayer）；objectsLayer 本身没有遮罩（该文件里 mask 只用于鼓面，:1522-1529、:1476）
- 官方：pinned-b11b274d osu.Game.Rulesets.Taiko/UI/TaikoPlayfield.cs:73、:80（输入鼓 CreateProxy 放在 Left overlay，在 Right area 之前，即画在其下）、:136-139（Masked hit objects content：Masking = true，HitObjectContainer 在内）、:173（drumRollHitContainer.CreateProxy() 在最上，不受该遮罩）

## 核实（2026-11-13，集成分支当前提交）

unknown。官方里鼓卷经 proxy 画在输入鼓之上（与本仓鼓卷在鼓面之上一致），普通物件则被遮罩在命中点中心以右；本仓 objectsLayer 无对应遮罩。只读代码判断不了「内置皮肤下」实际画面上哪一类物件越过鼓面、是否与官方不同。下一步：内置皮肤下截图鼓卷与普通 Hit 越过命中点中心的画面，与官方遮罩关系对照。
