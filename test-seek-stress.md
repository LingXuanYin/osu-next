# Seek Stress Test Plan

## 目标
验证多次快速 seek 操作不会导致卡死、渲染错误或资源泄漏。

## 测试环境准备
1. 清除浏览器缓存（Ctrl+Shift+R）
2. 清除 IndexedDB（F12 → Application → Clear site data）
3. 导入测试谱面（建议：3分钟以上，包含大量滑条）
4. 打开浏览器控制台（F12）

## 测试用例

### Test 1: 单次 seek
**步骤：**
1. 开始 autoplay
2. 点击进度条跳转到 50% 位置
3. 等待 seek 完成（观察"定位中"指示器消失）
4. 观察游玩是否正常继续

**预期结果：**
- 控制台显示 `[pump]` 日志序列
- 最后显示 `[pump] finished successfully`
- 游玩区正常渲染
- 音乐从新位置开始播放
- 无红色错误

### Test 2: 快速连续 seek（2次）
**步骤：**
1. 开始 autoplay
2. 快速点击进度条 2 次（不同位置）
3. 等待最后一次 seek 完成

**预期结果：**
- 控制台可能显示 `[pump] superseded, exiting`（旧 seek 被取消）
- 最后一次 seek 的 `[pump] finished successfully`
- 游玩继续
- 无卡死

### Test 3: 快速连续 seek（5次）
**步骤：**
1. 开始 autoplay
2. 在 2 秒内快速点击进度条 5 次（随机位置）
3. 等待最后一次 seek 完成

**预期结果：**
- 多个 `[pump] superseded` 消息
- 最后一次 seek 完成
- 无卡死
- 无 `null.updateElement` 或 `Cannot read properties of null` 错误

### Test 4: 极端距离 seek
**步骤：**
1. 开始 autoplay
2. 立即 seek 到 95% 位置（接近结束）
3. 等待 seek 完成

**预期结果：**
- pump 会运行多个 chunk（观察 `[pump] start` 日志中 `t` 的递增）
- 最终到达 target
- 显示 `[pump] finished successfully`
- 游玩从新位置继续

### Test 5: 往返 seek
**步骤：**
1. 开始 autoplay，等待到达 30%
2. Seek 到 80%
3. 等待 2 秒
4. Seek 回 20%
5. 等待完成

**预期结果：**
- 两次 seek 都正常完成
- 无资源泄漏（Chrome DevTools → Memory → Take heap snapshot，检查 detached 节点数量）

## 需要检查的错误模式

### 已修复的问题（不应再出现）：
- ❌ `Cannot read properties of null (reading 'updateElement')`
- ❌ `Cannot read properties of null (reading '0')`
- ❌ `Seek pump hit iteration limit` 后卡死
- ❌ 游玩区变空白
- ❌ 音乐停止但视频继续

### 正常的日志模式：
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

### 异常日志模式（需要报告）：
- 任何红色错误
- `[pump]` 日志序列中断（最后一条不是 `finished successfully`）
- 控制台无限输出相同的 `[pump] start` 消息
- 浏览器标签页"无响应"

## 性能检查
打开 Chrome DevTools → Performance：
1. 点击 Record
2. 执行 Test 3（5次快速 seek）
3. 停止录制
4. 检查：
   - 主线程是否有长时间阻塞（红色块）
   - seek 期间的 rAF 调度是否正常（应该看到规律的 pump 调用）
   - 是否有内存泄漏（Memory timeline 持续上升）

## 自动化测试脚本（可选）
在控制台执行以下代码进行自动化测试：

```javascript
// 快速 seek 压力测试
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

// 执行测试
stressTestSeek(10);
```

## 报告格式
如果测试失败，提供：
1. 哪个测试用例失败
2. 控制台完整日志（特别是最后 20 条）
3. 错误堆栈（如果有）
4. 浏览器和操作系统信息
