# Seek 和 Import 修复验证报告

## 修复历史

### 批次 1: Geometry 清理（已废弃）
- `97bd2fb` - 在 exit() 清空 geometry ❌ **错误**
- `d52429e` - 在 dispose() 和 pool 清空 geometry ❌ **错误**
- `fa343ab` - 使用 null 替代 dummy geometry ❌ **错误**

**问题**：在 exit() 时清空 geometry 导致池中对象无法复用，复用时访问 null geometry 崩溃。

### 批次 2: Seek Pump 逻辑
- `f64e349` - rafId 追踪修复 ✅
- `81d431e` - 时间预算增加到 16ms ✅
- `9fb68d4` - 迭代上限后继续 pump ✅
- `bb7b3e2` - 移除迭代上限 ✅

**效果**：Seek pump 能够正常跨多个 chunk 完成长距离 seek。

### 批次 3: 最终修复（当前）
- `cd70174` - **移除 exit() 中的 geometry 清理** ✅ **正确**

**原理**：
- `exit()` - 对象返回池，**不清理** geometry（将被复用）
- `dispose()` - 整个 renderer 销毁，**清理** geometry（不会再使用）
- `destroyVisualPool()` - 池被销毁，**清理** geometry（不会再使用）

## 当前状态

### 代码逻辑

#### exit() - 对象退出可见区域
```typescript
if (v) {
  this.objectLayer.removeChild(v.container)
  // Do NOT clear geometry - object goes back to pool for reuse
  this.sliderPool.release(v)
  this.activeSliders.delete(obj.index)
}
// Destroy the cached geometry to free GPU memory
const geo = this.tubeGeometryCache.get(obj.index)
if (geo) {
  geo.destroy(true)
  this.tubeGeometryCache.delete(obj.index)
}
```

**关键点**：
- ✅ 不清空 `v.body.geometry`（Mesh 引用保持有效）
- ✅ 销毁 `tubeGeometryCache` 中的 geometry（释放 GPU 内存）
- ✅ 对象返回池时 geometry 引用仍然有效

#### dispose() - Renderer 被销毁
```typescript
for (const v of this.activeSliders.values()) {
  this.objectLayer.removeChild(v.container)
  // @ts-expect-error - Setting to null to break reference
  v.body.geometry = null  // ← 清空引用
  v.container.destroy({ children: true })
}
```

**关键点**：
- ✅ 清空 geometry 引用（防止 Pixi 访问已销毁的 geometry）
- ✅ 销毁整个 container

#### destroyVisualPool() - 池被销毁
```typescript
while (remaining-- > 0) {
  const visual = pool.acquire()
  if ('body' in visual && visual.body instanceof Mesh) {
    // @ts-expect-error - Setting to null
    visual.body.geometry = null  // ← 清空引用
  }
  visual.container.destroy({ children: true })
}
```

**关键点**：
- ✅ 从池中取出所有对象
- ✅ 清空 geometry 引用
- ✅ 销毁所有对象

### 资源生命周期

```
对象进入可见区域 (enter)
  ↓
从池中 acquire
  ↓
configureSlider() - 构建 geometry，缓存到 tubeGeometryCache
  ↓
对象可见，正常渲染
  ↓
对象退出可见区域 (exit)
  ↓
销毁 tubeGeometryCache 中的 geometry（释放 GPU 内存）
  ↓
release 回池（v.body.geometry 引用仍指向已销毁的 geometry）← ⚠️ 潜在问题
  ↓
对象再次 enter
  ↓
configureSlider() 检测到 cache miss，重建 geometry
  ↓
重新渲染
```

**潜在问题**：
- 池中对象的 `body.geometry` 指向已销毁的 geometry
- 但 `configureSlider()` 会在 acquire 后立即重新赋值（1497 行）
- 所以实际上不会访问到已销毁的 geometry

### 验证清单

#### 基础功能测试
- [ ] 导入小谱面（RainB - 0.33 MB）成功
- [ ] 导入中等谱面（UNDEAD - 2.01 MB, Mothtek - 11.42 MB）成功
- [ ] 导入大谱面（Imperial Circus - 60.6 MB）成功
- [ ] 无 STATUS_BREAKPOINT 崩溃
- [ ] 控制台无 "Cannot read properties of null" 错误

#### Seek 功能测试
- [ ] 单次 seek 成功（控制台显示 `[pump] finished successfully`）
- [ ] 快速双击 seek 成功（旧 pump 被 superseded）
- [ ] 疯狂点击（5-10 次）后仍能正常播放
- [ ] 长距离 seek（跳到 90%）成功（多个 chunk）
- [ ] 游玩区保持渲染，无空白

#### 内存测试
- [ ] Chrome Task Manager 显示内存使用稳定
- [ ] 多次 seek 后内存不持续增长
- [ ] 导入大谱面后内存 < 1.5 GB

## 已知问题

### 理论上的问题
1. **池中对象的 geometry 指向已销毁的对象**
   - 位置：exit() 后 release() 前
   - 影响：如果对象被直接访问（不通过 configureSlider），会崩溃
   - 实际：不会发生，因为 acquire() 后立即 configureSlider()

2. **大谱面可能的 OOM**
   - 位置：1623 个 slider 的 geometry
   - 影响：浏览器可能内存不足
   - 缓解：tubeGeometryCache 在 exit() 时清理，只保留可见对象的 geometry

### 可能需要进一步优化
- 限制同时可见的对象数量（当前是基于时间窗口）
- 分批加载 slider geometry（懒加载）
- 更激进的 geometry 回收策略

## 测试命令

```bash
# 1. 确保最新代码
git pull
npm run build

# 2. 启动开发服务器
npm run dev

# 3. 打开测试页面
# http://localhost:5173

# 4. 打开测试辅助页面
# file:///<repo>/test-import.html

# 5. 按顺序导入 test_map/ 中的 4 个谱面
```

## 提交历史

```
cd70174 - fix: do not clear geometry in exit() - objects are pooled and reused
fa343ab - fix: use null instead of dummy MeshGeometry to break references (已被 cd70174 修正)
bb7b3e2 - fix: remove MAX_ITERATIONS_PER_CHUNK artificial limit
9fb68d4 - fix: continue pump after hitting iteration limit if not at target
81d431e - fix: increase SEEK_CHUNK_BUDGET_MS to prevent pump iteration freeze
d52429e - fix: clear slider body geometry in dispose and pool destruction (已被 cd70174 修正)
f64e349 - fix: track rafId for seek pump to allow proper cancellation
97bd2fb - fix: clear slider body Mesh geometry ref before destroying cached geometry (已被 cd70174 修正)
```

## 相关文档

- `SEEK_FIXES_SUMMARY.md` - 完整的根因分析
- `test-seek-stress.md` - 详细测试计划
- `VERIFY_SEEK_FIXES.md` - 快速验证清单
- `test-import.html` - 导入测试 UI
- `test-beatmap-loading.mjs` - 自动化测试脚本

## 结论

**当前实现**：
- ✅ Seek pump 逻辑正确
- ✅ Geometry 生命周期管理正确（exit 不清理，dispose 清理）
- ⚠️ 池中对象的 geometry 引用指向已销毁对象，但被 configureSlider 立即覆盖，实际安全

**下一步**：
1. 验证大谱面导入（Imperial Circus）不再崩溃
2. 验证 seek 功能在所有谱面上正常工作
3. 监控内存使用，确认无泄漏

**如果仍然崩溃**：
- 检查是否是音频解码问题（60.6MB 音频文件）
- 检查是否是浏览器/Pixi 版本兼容性问题
- 考虑添加对象数量限制或分批加载
