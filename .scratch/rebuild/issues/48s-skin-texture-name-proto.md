# 48s：ComposedSkin.getTextureUrl('constructor' / '__proto__') 抛 entry.build is not a function

**Status:** needs-triage

**类别建议**：bug · **区域**：皮肤
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （37c）…ComposedSkin.getTextureUrl('constructor' / '__proto__') 抛 entry.build is not a function（TEXTURE_CATALOGUE / LEGACY_TEXTURE_CANDIDATES 按名查普通对象），只在故事板适配器兜住；…

## 现象

按名字查普通对象会命中原型属性：`getTextureUrl('constructor')` 之类的名字在查表时拿到 `Object` 的函数，随后抛 `entry.build is not a function`。目前只有故事板适配器兜住。

## 证据

- `src/skin/DefaultSkin.ts:27-29`：`const entry = TEXTURE_CATALOGUE[key]; const url = entry ? entry.build() : null`；`src/skin/svg/catalogue.ts:73` 的 `TEXTURE_CATALOGUE` 是 `Object.freeze({...})` 字面量，有 Object 原型。
- `src/skin/import/LegacySkinLayer.ts:150`、`:218`：`LEGACY_TEXTURE_CANDIDATES[key] ?? [key]`，`legacyNames.ts:24` 同为 `Object.freeze` 字面量，`constructor` 会命中函数，后面 `for (const base of candidates)` 对函数迭代会抛 TypeError。
- `src/skin/import/ComposedSkin.ts:108-117` 把名字原样交给各层，没有挡。

## 核实（2026-11-13，集成分支当前提交）

仍存在（读码）：三处查表都是普通对象字面量，没有 hasOwn 或 Map。没有实际调用复现，推断来自查表写法。
