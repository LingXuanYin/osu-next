# 谱面导入故障排除

## 问题：导入后看不到谱面

### 常见原因：模式筛选

**测试谱面的模式分布：**

1. **RainB - iL Download RMX** (0.33 MB)
   - 模式：catch, mania
   - ❌ 在 "osu!" 筛选下不显示
   - ✅ 在 "catch" / "mania" / "全部" 下显示

2. **UNDEAD CORPORATION** (2.01 MB)
   - 模式：osu, taiko, mania
   - ✅ 在 "osu!" / "taiko" / "mania" / "全部" 下显示

3. **Mothtek - Hope & Fate** (11.42 MB)
   - 模式：taiko
   - ❌ 在 "osu!" 筛选下不显示
   - ✅ 在 "taiko" / "全部" 下显示

4. **Imperial Circus Dead Decadence** (60.6 MB)
   - 模式：osu
   - ✅ 在 "osu!" / "全部" 下显示

### 解决方法

#### 方法 1：切换到"全部"模式
1. 查看界面上方或侧边的**模式筛选器**
2. 点击 **"全部"** (All)
3. 所有已导入的谱面都会显示

#### 方法 2：匹配谱面模式
- 导入 RainB → 切换到 "catch" 或 "mania"
- 导入 Mothtek → 切换到 "taiko"
- 导入 UNDEAD → 可以在 "osu", "taiko", "mania" 任意模式查看
- 导入 Imperial Circus → 在 "osu" 模式查看

### 验证导入是否成功

即使看不到谱面，可以通过以下方式验证：

#### 控制台检查
按 F12 打开控制台，执行：

```javascript
// 检查 IndexedDB 中的数据
const request = indexedDB.open('beatmap-db');
request.onsuccess = (e) => {
  const db = e.target.result;
  const tx = db.transaction('library', 'readonly');
  const store = tx.objectStore('library');
  const getAllRequest = store.getAll();
  getAllRequest.onsuccess = () => {
    console.log('Imported beatmaps:', getAllRequest.result.length);
    getAllRequest.result.forEach((entry, i) => {
      console.log(`${i + 1}. ${entry.filename} (ID: ${entry.id})`);
    });
  };
};
```

#### 检查导入错误
如果导入时有错误，界面应该显示错误消息。常见错误：
- "压缩包内没有可解析的 .osu 难度" → .osz 文件损坏或格式错误
- "Error: ..." → 解析失败，查看具体错误信息

### 已知问题

**自动模式切换可能不生效**
- 代码逻辑（SongSelect.svelte:561）应该在导入后自动切换到"全部"
- 但可能有时序问题导致切换失败
- **手动切换是最可靠的方法**

### 测试建议

按以下顺序测试：

1. **在"全部"模式下导入所有谱面** → 都应该显示
2. **切换到"osu!"模式** → 只显示 UNDEAD 和 Imperial Circus
3. **切换到"catch"模式** → 只显示 RainB
4. **切换到"taiko"模式** → 只显示 UNDEAD 和 Mothtek
5. **切换到"mania"模式** → 只显示 RainB 和 UNDEAD

### 如果仍然看不到

1. **清除 IndexedDB**
   - F12 → Application → IndexedDB → beatmap-db → 右键删除
   - 刷新页面
   - 重新导入

2. **检查浏览器控制台错误**
   - 是否有红色错误信息
   - 是否有 "Cannot read properties of null" 错误

3. **尝试其他谱面**
   - Imperial Circus 是标准 osu! 谱面，应该最容易显示
   - 先导入它，确认基本功能正常

## 快速验证命令

```bash
# 运行导入测试
cd <repo>
node test-import-debug.mjs

# 应该显示所有 4 个谱面的解析结果
# 确认每个谱面的模式正确识别
```

## 相关文件

- `src/ui/SongSelect.svelte:557-561` - 自动模式切换逻辑
- `src/ui/SongSelect.svelte:222-235` - 模式筛选逻辑
- `test-import-debug.mjs` - 导入测试脚本
