# Seek 功能修复总结

## 问题背景

用户在 autoplay 模式下多次快速点击进度条（seek）后，出现以下问题：
1. 游玩区完全空白，音乐停止
2. 控制台报错 `Cannot read properties of null (reading 'updateElement')` 和 `Cannot read properties of null (reading '0')`
3. 浏览器卡死或无响应

## 根本原因分析

### 问题 1：Pixi 渲染器访问已销毁的 Geometry 对象
**症状：** `Cannot read properties of null (reading '0')` 在 `Geometry.setResource`

**根因：**
- OsuRenderer 的 slider visual 包含 `body` Mesh，持有 MeshGeometry 引用
- 在 `exit()` / `dispose()` / `destroyVisualPool()` 时，container 被销毁但 Mesh 仍引用已销毁的 geometry
- Pixi 的渲染循环在下一帧尝试更新 Mesh 时访问 null geometry

**影响范围：**
- `exit()` - 单个 slider 退出时
- `dispose()` - 整个 renderer 被销毁时（seek 会触发）
- `destroyVisualPool()` - 池化的 slider 被清理时

### 问题 2：Seek pump rafId 未追踪
**症状：** 多次快速 seek 后状态混乱

**根因：**
- `pump` 函数通过 `requestAnimationFrame(pump)` 调度下一个 chunk
- 但返回的 rafId 没有赋值给全局 `rafId` 变量
- 新 seek 在 `cancelAnimationFrame(rafId)` 时无法取消旧 pump 的调度
- 旧 pump 继续运行并操作已被新 seek 重建的 ruleset，导致状态损坏

### 问题 3：Seek pump 达到迭代上限后停止
**症状：** `[GameplayScreen] Seek pump hit iteration limit: {t: 16000, ...}`，然后卡死

**根因：**
- 设置了 `MAX_ITERATIONS_PER_CHUNK = 1000` 作为安全阀
- 每个 chunk 跑满 1000 次迭代后返回，但**没有调度下一个 pump**
- `t` 停留在 16000ms，无法继续推进到 target

### 问题 4：时间预算过小
**症状：** 循环几乎不执行任何迭代就超时

**根因：**
- `SEEK_CHUNK_BUDGET_MS = 6` 毫秒
- 单次 `player.advanceTo() + ruleset.update()` 耗时约 3-4ms
- 循环在第一次迭代后就超过时间预算，导致每个 chunk 只能处理极少量数据

## 修复方案

### 提交记录

#### `fd35bf6` - TaikoRuleset 资源清理修复
**内容：** 在 `resetGameplayState()` 中先销毁独立 Graphics 对象再销毁 root
**理由：** 防止 Pixi 访问已销毁的 Graphics 内部 geometry

#### `4c426b6` - 4 批功能重建
**内容：** Results/History/SongSelect/Settings 界面重建
**说明：** 与 seek 问题无关，是并行的功能开发工作

#### `9044976` - Parser 防御性修复
**内容：** parseHitSample 添加 undefined 检查
**说明：** 防止解析错误导致崩溃

#### `97bd2fb` - Slider geometry 清理修复（exit 时）
**内容：** 在 `exit()` 中清空 `v.body.geometry` 引用
```typescript
v.body.geometry = new MeshGeometry({ positions: new Float32Array(4), uvs: new Float32Array(4), indices: new Uint32Array(3) })
```
**理由：** 防止 Mesh 引用被销毁的 geometry

#### `f64e349` - Seek pump rafId 追踪修复
**内容：** `rafId = requestAnimationFrame(pump)` 而不是只调用不赋值
**理由：** 允许新 seek 取消旧 pump 的调度

#### `8c95db9` - Seek pump 错误恢复（已部分撤销）
**内容：** 添加 try-catch 捕获 pump 错误并尝试 restartPlay()
**后续：** 在 `81d431e` 中部分撤销，因为 catch 吞掉了有用的错误信息

#### `d52429e` - Slider geometry 清理修复（dispose 和 pool 时）
**内容：**
1. `dispose()` 中处理 active sliders：清空 geometry 再销毁
2. `destroyVisualPool()` 中处理 pooled sliders：检测 SliderVisual 并清空 geometry
```typescript
if ('body' in visual && visual.body instanceof Mesh) {
  visual.body.geometry = new MeshGeometry({ ... })
}
```
**理由：** 覆盖所有 slider 销毁路径

#### `81d431e` - SEEK_CHUNK_BUDGET_MS 增加到 16ms
**内容：** `SEEK_CHUNK_BUDGET_MS` 从 6ms 增加到 16ms
**理由：** 单次迭代耗时 3-4ms，6ms 预算几乎不允许任何迭代
**副作用：** 每个 chunk 会占用更多时间，但能实际推进进度

#### `9fb68d4` - Iteration limit 后继续调度 pump
**内容：** 达到 `MAX_ITERATIONS_PER_CHUNK` 后，如果 `t <= target`，调度下一个 pump
```typescript
if (iterations >= MAX_ITERATIONS_PER_CHUNK) {
  if (t <= target) {
    rafId = requestAnimationFrame(pump)
    return
  }
  // else: force exit
}
```
**理由：** 允许长距离 seek 跨多个 chunk 完成

#### `bb7b3e2` - 移除 MAX_ITERATIONS_PER_CHUNK 人工限制
**内容：** 完全移除迭代上限，只保留时间预算
**理由：**
- 迭代上限与时间预算冗余（时间预算已经足够防止卡顿）
- 简化逻辑，减少边界条件
- 时间预算自然限制每个 chunk 的工作量

## 当前状态

### 已修复
✅ Slider geometry 在所有销毁路径上正确清理（exit/dispose/pool）
✅ Seek pump rafId 正确追踪，允许新 seek 取消旧 pump
✅ Seek pump 能够跨多个 chunk 完成长距离 seek
✅ 时间预算增加到合理值（16ms）
✅ 移除冗余的迭代上限

### 保留的调试工具
- `[pump] start:` - 记录每个 pump 的 gen/seekGeneration/t/target
- `[pump] superseded, exiting` - 旧 pump 被新 seek 取消
- `[pump] finishing at target:` - 进入完成阶段
- `[pump] calling X` - 详细的完成步骤日志
- `[pump] finished successfully` - 成功完成标记

### 测试方法
参见 `test-seek-stress.md` 的详细测试计划。

## 技术细节

### Pixi.js 资源管理原则
1. **在销毁容器前先清理子对象的资源引用**
   - Graphics 内部有 geometry
   - Mesh 引用外部 geometry
   - Sprite 引用 texture（但 texture 通常是共享的，不应销毁）

2. **销毁顺序**
   ```
   removeChild → 清空资源引用 → destroy({ children: true })
   ```

3. **池化对象的特殊处理**
   - 从池中 release 的对象不会立即销毁
   - 在 dispose() 时需要显式 drain + destroy 整个池

### Seek 的分块模拟机制
```
用户点击进度条 (targetMs)
  ↓
seekReplayTo() 被调用
  ↓
ruleset.loadBeatmap() 重建状态
  ↓
pump() 开始分块模拟
  ↓
每个 chunk（16ms 预算）：
  while (t <= target && 时间未超预算) {
    player.advanceTo(t)
    ruleset.update(t)
    t += 16ms
  }
  ↓
如果 t <= target：调度下一个 pump
否则：完成并恢复播放
```

### 为什么不一次性模拟到 target？
- 避免长时间阻塞主线程（用户会感觉浏览器"卡死"）
- 分块模拟允许浏览器在 chunk 之间处理其他事件（UI 更新、用户输入）
- 16ms 预算对应约 60fps，每帧一个 chunk，用户感知流畅

## 遗留问题

### 可能仍存在的问题
1. **渲染器错误仍可能出现** - 虽然修复了 slider geometry，但其他对象（circle/spinner）如果有类似问题仍会触发
2. **OOM（内存耗尽）** - 高难度长谱面仍可能触发，但这是容量问题而非 bug
3. **完成阶段可能卡住** - pump 的最后阶段（`player.advanceTo(target)` + `ruleset.update(target)`）如果本身有 bug，仍会卡住

### 需要进一步监控
- 控制台中 `[pump]` 日志的完整性（是否总是以 `finished successfully` 结束）
- 是否有其他 `Cannot read properties of null` 错误
- 内存使用是否稳定（Chrome DevTools → Memory）

## 对比官方实现

### 为什么官方 osu! 不会有这个问题？
1. **不同的渲染框架** - 官方使用 osu!framework，不是 Pixi.js
2. **不同的 seek 实现** - 官方可能不会频繁 dispose/rebuild renderer
3. **不同的资源管理策略** - framework 可能有更严格的资源生命周期管理

### 这个项目的特殊性
- 使用 Pixi.js（Web 渲染引擎）而非原生框架
- 每次 seek 都完全重建 ruleset 和 renderer（更简单但更重量级）
- 依赖对象池复用视觉对象（官方也用，但实现细节不同）

## 相关文档
- `test-seek-stress.md` - 详细测试计划
- `docs/SPEC.md` - 对象池和资源管理规范
- Pixi.js 文档 - Mesh / Graphics / Container 销毁机制
