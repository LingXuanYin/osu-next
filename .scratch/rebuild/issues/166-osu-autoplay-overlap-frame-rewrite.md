# 166：osu! autoplay 在重叠物件上的帧删改没有照官方做

**Status:** ready-for-agent

**类别**：enhancement（功能 parity，回放帧逐帧一致） · **区域**：回放 / autoplay（osu!）
**来源**：c-auto（153/156/154，2026-11-17）的旁支，见 `close-2026-11-14/c-auto.md`。

## 现象

官方 `OsuAutoGenerator.cs:321-338` 遇到重叠物件时，会删掉夹在中间的帧，并改写按键（左右键交替）。本仓的按下、抬键、采样帧各自独立生成，判定靠 `withKeyActions`，所以夹具判定不受影响；但回放帧序列与官方 AT 不是逐帧一致，观看 AT 时按键显示（KPS / 按键叠层）可能和官方不同。

## Agent Brief

**Category:** enhancement
**Summary:** 照 `OsuAutoGenerator.cs:321-338` 补上重叠物件的帧删改与按键改写，生成的帧序列与官方逐帧一致。
**Acceptance criteria:**
- [ ] 先红：选一组重叠物件夹具，对官方逐帧手算出帧序列（时刻、位置、按键），写成单测。
- [ ] 12 组计分夹具判定与总分逐位不变。
- [ ] `npm run check` 退出 0；22g、27-2、106 在远端全绿。
