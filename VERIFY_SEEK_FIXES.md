# Seek 修复验证清单

## 前置准备
- [ ] 硬刷新（Ctrl+Shift+R）清除旧代码
- [ ] 清除 IndexedDB（F12 → Application → Clear site data）
- [ ] 重新导入测试谱面（建议：3分钟以上，包含滑条）
- [ ] 打开浏览器控制台（F12）

## 快速验证（5分钟）

### 测试 1：单次 seek
- [ ] 开始 autoplay
- [ ] 点击进度条跳转到中间位置
- [ ] **预期：游玩继续，无错误**
- [ ] 控制台最后一条日志是 `[pump] finished successfully`

### 测试 2：快速双击 seek
- [ ] 开始 autoplay
- [ ] 快速点击进度条两次（不同位置）
- [ ] **预期：第二次 seek 生效，游玩继续**
- [ ] 控制台显示 `[pump] superseded, exiting`（第一次被取消）
- [ ] 最后显示 `[pump] finished successfully`（第二次完成）

### 测试 3：疯狂点击（压力测试）
- [ ] 开始 autoplay
- [ ] 在 2 秒内快速点击进度条 5-10 次（随机位置）
- [ ] **预期：最后一次 seek 完成，游玩继续**
- [ ] **不应出现以下问题：**
  - [ ] ❌ 游玩区空白
  - [ ] ❌ 音乐停止（但视频继续）
  - [ ] ❌ 浏览器卡死/标签页无响应
  - [ ] ❌ `Cannot read properties of null` 错误
  - [ ] ❌ `Seek pump hit iteration limit` 后卡死（有日志但游玩恢复是正常的）

### 测试 4：长距离 seek
- [ ] 开始 autoplay
- [ ] 立即跳转到 90% 位置
- [ ] **预期：pump 会执行多个 chunk（控制台显示多条 `[pump] start` 日志，`t` 逐步递增）**
- [ ] 最终到达 target 并显示 `[pump] finished successfully`

## 自动化压力测试（可选）

在控制台执行：
```javascript
async function stressTestSeek(count = 10) {
  const progressBar = document.querySelector('.progress-bar');
  if (!progressBar) {
    console.error('Progress bar not found');
    return;
  }
  
  console.log(`Starting ${count} random seeks...`);
  for (let i = 0; i < count; i++) {
    const randomPos = Math.random();
    const rect = progressBar.getBoundingClientRect();
    const clickX = rect.left + rect.width * randomPos;
    
    progressBar.dispatchEvent(new MouseEvent('mousedown', {
      bubbles: true,
      clientX: clickX,
      clientY: rect.top + rect.height / 2
    }));
    
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  console.log('Stress test completed. Check for errors above.');
}

stressTestSeek(10);
```

- [ ] 执行脚本
- [ ] **预期：10 次 seek 后游玩仍正常，控制台无红色错误**

## 如果测试失败

### 收集以下信息：
1. **哪个测试失败了？**
2. **控制台完整日志**（特别是最后 20 条）
3. **具体现象**（游玩区空白/卡死/错误信息）
4. **浏览器信息**（Chrome/Edge 版本）

### 日志模式检查

#### ✅ 正常模式（seek 成功）
```
[pump] start: {gen: N, seekGeneration: N, t: 0, target: XXXXX}
[pump] start: {gen: N, seekGeneration: N, t: 16000, target: XXXXX}
[pump] start: {gen: N, seekGeneration: N, t: 32000, target: XXXXX}
...
[pump] finishing at target: {t: XXXXX, target: XXXXX}
[pump] calling player.advanceTo(target)
[pump] calling ruleset.update(target)
[pump] setting state
[pump] calling syncHudFrom
[pump] calling audioClock.play
[pump] scheduling next tick or pausing
[pump] finished successfully
```

#### ⚠️ 取消模式（被新 seek 打断，正常）
```
[pump] start: {gen: 5, seekGeneration: 5, t: 16000, target: 100000}
[pump] start: {gen: 5, seekGeneration: 6, t: 16000, target: 100000}
[pump] superseded, exiting
[pump] start: {gen: 6, seekGeneration: 6, t: 0, target: 150000}
...
[pump] finished successfully
```

#### ❌ 异常模式（需要报告）
- `[pump]` 日志序列突然中断（没有 `finished successfully`）
- 控制台出现红色错误
- `Cannot read properties of null`
- 游玩区空白但控制台无错误

## 测试结果
- [ ] **所有测试通过** → Seek 功能已修复
- [ ] **部分测试失败** → 提供上述"收集信息"给开发者

---

## 开发者备注

### 已修复的问题
- Slider body Mesh geometry 引用清理（exit/dispose/pool）
- Seek pump rafId 追踪
- Seek pump chunk 继续机制
- 时间预算调整（6ms → 16ms）
- 移除冗余迭代上限

### 涉及的提交
`fd35bf6` `97bd2fb` `f64e349` `d52429e` `81d431e` `9fb68d4` `bb7b3e2`

### 相关文档
- `SEEK_FIXES_SUMMARY.md` - 完整修复说明
- `test-seek-stress.md` - 详细测试计划
