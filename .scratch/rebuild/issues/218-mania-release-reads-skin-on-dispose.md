# 218：mania 渲染器销毁时读在用皮肤纹理，迫使谱面皮肤层延后清除

**Status:** done

**类别**：bug（资源生命周期） · **区域**：mania 渲染器 / 谱面皮肤层
**来源**：213（c-teardown，2026-11-18）的范围外发现，见 `close-2026-11-14/c-teardown.md`。

## 现象

`src/modes/mania/ManiaPlayfieldRenderer.ts:2500` 附近的 `releaseBarLine` 在销毁时同步读在用皮肤的纹理（为了还原默认纹理，而销毁时并不需要）。213 把渲染器销毁移到空闲时段后，若先清谱面皮肤层会报 `"mania-stage-hint" was not preloaded`，所以 213 把清层也入队排在最后。代价：退出游玩后约 0.5–1 s 内，读 `currentSkin` 的界面（主菜单、设置等）仍看到带谱面层的那套；这段时间换皮肤仍可能抛 `not preloaded`。

## Agent Brief

**Category:** bug
**Summary:** 销毁路径不读皮肤：`releaseBarLine` 等对象池归还函数在销毁时跳过「还原默认纹理」（或拆出只在复用时调用的还原步骤）；查其他模式渲染器的销毁路径有没有同类读皮肤。之后把谱面皮肤层的清除改回退出时同步做（不再入 213 的延后队列）。
**Acceptance criteria:**
- [ ] 先红：退出 mania 游玩后立即（延后队列未跑完时）清谱面层 / 换皮肤，改前抛 `not preloaded`，改后不抛；退出后同一帧 `currentSkin` 已不含谱面层。
- [ ] 36c、48u、213、141、39c-mania-skin 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `f9216494`。c-maniadispose 做完，并入 f9216494（树与实现方 check 9813/9813 相同）。mania 销毁不再读皮肤，谱面皮肤层清除改回退出时同步做；先红单测与 218 spec。远端相关 spec 全绿（20b-mania-pooling 的 canvas 计数属 217）。报告 close-2026-11-14/c-maniadispose.md。
