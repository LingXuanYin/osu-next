# 25c：25b 核实挖出的输入缺陷（追加票）

**Status:** done

**阻塞于**：25b（已完成，`e1f259f`）。
**性质**：追加票。25b 的实现 agent 中途中断在报告之前，门禁全绿后才补跑了唯一一道
对抗性核实（opus），核实**证伪成立**——主干接线是通的，但下面这些缺陷是真的。
核实方的复现方式：node 24 `--input-type=module`，把 `window`/`target` 桩成 `EventTarget`，
直接 import `src/engine/InputCapture.ts` 喂事件序列。

## 要修什么（按严重度）

### 1. 🔴 [高] 同时按住鼠标左右键会卡键

**依据**：W3C Pointer Events 规范——同一指针上第二个按键按下或松开时，浏览器**不再单独发**
`pointerdown`/`pointerup`；这类"和弦"按键变化通过 `pointermove` 送达（`button` 字段指明变化的
那个键），`pointerup` **只在最后一个键松开时发一次**。本仓三处指针处理都只看 `e.button`：
`src/engine/InputCapture.ts`、`src/modes/catch/input.ts`、`TaikoPlayfieldRenderer.attachInput`。

**核实方的复现**：按下左键 → 按下右键（只来一次 move）→ 松开左键（只来一次 move）→
松开右键（`pointerup`，`button=2`）→ 再连点两次左键。实际只产出 `[down, up, down]`：
`pointerup(button=2)` 在持有集合里找不到可松开的动作，于是 `'up'` 没发，按下区间永不闭合，
转盘在没按任何键时继续累计旋转；随后那次左键点击又被当成"已按住"吞掉。
**osu! 纯鼠标玩家左右键交替时有重叠是常态**；taiko 默认把左右键绑在 centreLeft/rimLeft 上，同样卡；
catch 的 dash 会卡在按住。

**修法方向**：比对 `e.buttons` 位掩码与"上一次已经据以行动的掩码"，逐位算出新按下与新松开。
**做成一份共享实现**（例如从 `InputCapture.ts` 导出），三处共用，不各写一份。
- `buttons` 位与 `button` 索引的对应关系**去规范原文里核对并在注释里引出处**，不要凭记忆写
  （位 0/1/2 对应的并不是 button 0/1/2 的直觉顺序）。
- **按下只认发生在 `target` 内的事件，松开从任何地方都认**：未在 `target` 内据以行动的按下，
  它的松开也不应该产出松开。
- `pointercancel` 等价于"所有按键都已松开"（`buttons` 当 0 处理）——这顺带修掉第 4 条。

### 2. 🟠 [中] mania 下按键盘 Z/X 会打中光标所在的那一列

`InputCapture` 固定用 osu! 键位作用域，Z/X 在所有模式都产出 `'down'`；`Gameplay.svelte` 把它交给
`ManiaPlayfieldRenderer.toModelInput`，后者对 `'down'` 返回光标下的那一列。
`ModeRenderer.ts` 头注释只论证了"鼠标键与 mania 键位不相交"，漏了 osu! 作用域里的**键盘键**也会走
这条后备通道。后果：光标停在某列上按 Z/X 能判中音符；若玩家把 mania 某列改绑到 Z，一次按键判两次。

**修法方向**：先去参照树确认官方 mania 在桌面端**有没有**"鼠标点列"这种输入
（`osu.Game.Rulesets.Mania` 下找触屏输入区域相关的类，确认它是触屏专属还是也吃鼠标）。
- 若官方只有触屏：`ManiaPlayfieldRenderer.toModelInput` **恒返回 `null`**，与 taiko/catch 一致。
- 若官方桌面也吃鼠标：给 `InputPress` 带上来源（指针 / 键盘），mania 只接受指针来源。
**两条都行，按查到的事实选，把出处写进注释。**

### 3. 🟡 [低] 组合键的松开与官方 `Unique` 语义不一致

`HeldActionTracker.press()` 只把**触发键**记为贡献者，所以组合键中**先按下的那个成员**松开时，
动作不释放。复现：按 control 再按 x（命中绑定 `control+x` 的动作）→ `release('control')` → 返回 `[]`。
官方 `osu-framework` `KeyBindingContainer`（`pinned-framework-2026.629.0`）在该组合键
**不再处于按下状态**时就释放。默认游玩键位里没有组合键，只影响改键；现有单测只测了组合键的按下。

**修法方向**：松开时对每个激活中的动作检查"它绑定的组合里还有没有一个仍然完整按着"，一个都没有才释放。
这需要松开时拿得到绑定表，签名随之改；四个调用方一起改。

### 4. 🟡 [低] `pointercancel` 基本不起作用

三处 `onPointerCancel` 都用 `physicalKeyFromMouseButton(e.button)`，`button` 为 -1 时返回 `null`，
什么都不做，按键卡住。**由第 1 条的修法一并收掉**，不单独处理。

### 5. 🟡 [低] 只按 C（smoke）会多发一次 `'up'`

按下 C 再松开：`released=['smoke']`，`activeClickActions` 本来就空，于是 `emit('up')`。
它会进 `CursorTrack`，也会被录进回放。**只有这次松开确实让某个 click 动作退出激活、且集合因此清空时才发。**

### 6. 🟡 键位表里有物理键在键盘上按不到

`src/settings/inputEvents.ts` 的 `CODE_TO_PHYSICAL` 没有 `BracketLeft`，双舞台 mania
舞台 0 的最后一列（`[`）按不到。**不要只补这一个**：写一条结构性测试，遍历**所有**默认键位表
（四个模式、mania 单/双舞台全部变体、全局快捷键）里出现的每一个物理键，断言它要么能从某个
`KeyboardEvent.code` 换算出来，要么是鼠标/滚轮键——然后按测试结果补齐。

### 7. 🟡 双舞台 mania 键位写死，不走改键

`src/modes/mania/input.ts` 的 `buildBindings` 对双舞台硬编码，不读 `resolveRulesetBindings`、
不订阅覆盖值变化。去参照树确认官方双舞台的变体编号与默认键位来源
（`ManiaRuleset.GetDefaultKeyBindings`、`PlayfieldType`、`DualStageVariantGenerator`），
让双舞台走与单舞台同一条改键通路。`src/settings/keybinds.ts` 允许**只为此新增**有官方出处的双舞台默认表，
不许改动既有条目。

### 8. 清理

- `src/modes/catch/input.ts` 的 `CATCH_INPUT_WIRING` 已无人读取——确认后删除。
- 过时注释：`src/replay/patch.ts` 头注释仍说 catch"还没接这条线"、taiko 在构造函数里挂监听；
  `src/modes/mania/input.test.mts` 引用了不存在的 `tests/gameplay-mania-input.spec.ts`。

## 明确不在范围内

- 按键计数器的 `playState` 闸门——leader 已在 `Gameplay.svelte` 修掉（`59aa1d4`）。
- `KeyCounter.svelte` 挂载到游玩 HUD——归 40 号票。
- 设置页入口与持久化端到端——归 38 号票（`bindPersistence` 已由 leader 接进 `main.ts`）。

## 验收条件

1. **和弦按键的单测复现核实方那条序列**，修复后 osu! 产出 `[down, up, down, up, down, up]`
   （或按你查到的规范语义推出的精确序列——**写死精确序列，不许写 `length > 0`**）；
   catch 与 taiko 各有对应的单测，断言松开右键后动作确实退出激活。
2. **和弦按键的端到端**：`page.mouse.down({button:'left'})` → `down({button:'right'})` →
   `up({button:'left'})` → `up({button:'right'})`，之后在转盘上继续移动指针，
   **累计旋转量不再增加**；再点一下左键能正常产出一次判定。
   ⚠️ 若 Playwright 经 CDP 合成的鼠标事件与真实浏览器的和弦语义不同，**照实写进报告**，
   不要为了让用例绿而改成绕开和弦的写法。
3. mania 下光标停在有音符的列上、按 Z，**分数保持 0**（绝对值断言）。
4. 组合键：按 control → 按 x → 松开 control，动作**已释放**（单测，精确断言返回值）。
5. 只按 C：**不产出任何事件**（单测，精确断言空数组）。
6. 键位可达性结构测试通过，且它**在补齐之前是红的**——报告里写出补齐前它列出的缺失键。
7. 双舞台改键生效：单测覆盖"改绑双舞台某一列后，新键命中、旧键不命中"。
8. `npm run check` 退出 0；**不许放宽 25b 已有的任何一条断言**。

## 三条红线

- **不许把"合理推断"的官方行为写进注释当依据、再用测试把它锁死。** 浏览器事件语义去 W3C 规范原文，
  osu!/framework 行为去 `$OW_REF_ROOT/osu` @ `pinned-b11b274d` 与
  `$OW_REF_ROOT/osu-framework` @ `pinned-framework-2026.629.0`
  （`git show <tag>:<path>`，**只读，不许 checkout/switch/reset/stash**）。
- **不许写"怎么错都是绿"的断言。** 每条断言都要能指出"实现错了它会怎么红"。
- **不许在本机跑 playwright / preview / dev**（端口冲突）。写好用例交给 leader 跑。
