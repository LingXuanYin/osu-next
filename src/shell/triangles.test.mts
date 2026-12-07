// `src/shell/triangles.ts` 的单测：官方 `Triangles`（v1）与 `TrianglesV2`（v2）的布局与运动参数（pinned-b11b274d
// `osu.Game/Graphics/Backgrounds/Triangles.cs`、`TrianglesV2.cs`）。seam 只有三个纯函数 `triangleCount`、`layoutTriangles`、
// `ringPath` / `fillPath` 的输出。
//
// 期望值的来源：
//   · 数量、尺寸分布、速度公式、最小值：官方源码里的常量与公式，字面值写在这里，不从被测代码里导入。
//   · 带种子的前几个三角形：`.tmp/43n-tri-dotnet/Program.cs` 把官方两个类的 Reset / CreateTriangle / getRandomPosition 逐行转写成 C#，
//     在 .NET 10 上用微软自己的 `new Random(seed)` 跑出来的值（C# 全程 float），逐字抄在下面。它们是 .NET 的输出，不是 TS 自己算的。
//     C# 的 y 是相对位置（0 = 顶，1 = 底），本仓的 y0 是单位值，所以期望值写成「相对值 × 高」。
//   · 容差：C# 每一步 float32，TS 只在每次抽取与几个常量处 `Math.fround`，其后用 double 运算，差在 1e-7 量级；y 按相对值（÷ 高）比，容差 1e-6。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { fillPath, layoutTriangles, ringPath, triangleCount, triangleTopAt } from './triangles.ts'

function near(actual: number, expected: number, what: string, tolerance = 1e-5): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}：期望 ${expected}，实际 ${actual}`)
}

// ── 数量 ───────────────────────────────────────────────────────────────────────────────────

test('v1 数量：宽 × 高 × 0.002 ÷ TriangleScale² × SpawnRatio，向零取整（Triangles.cs Reset）', () => {
  // 64 × 32 × 0.002 = 4.096
  assert.equal(triangleCount({ variant: 'v1', width: 64, height: 32 }), 4)
  // 1000 × 70 × 0.002 ÷ 16 = 8.75
  assert.equal(triangleCount({ variant: 'v1', width: 1000, height: 70, triangleScale: 4 }), 8)
  // 1000 × 70 × 0.002 × 0.5 = 70
  assert.equal(triangleCount({ variant: 'v1', width: 1000, height: 70, spawnRatio: 0.5 }), 70)
  // v1 没有「至少 1 个」的下限
  assert.equal(triangleCount({ variant: 'v1', width: 10, height: 10 }), 0)
})

test('v2 数量：宽 × 0.02 × SpawnRatio，夹在 [1, 上限]，向零取整（TrianglesV2.cs addTriangles）', () => {
  assert.equal(triangleCount({ variant: 'v2', width: 60, height: 60 }), 1) // 1.2
  assert.equal(triangleCount({ variant: 'v2', width: 400, height: 45 }), 8)
  assert.equal(triangleCount({ variant: 'v2', width: 1366, height: 45 }), 27) // 27.32
  assert.equal(triangleCount({ variant: 'v2', width: 400, height: 45, spawnRatio: 2.5 }), 20)
  assert.equal(triangleCount({ variant: 'v2', width: 10, height: 45 }), 1) // 0.2 被夹到 1
  assert.equal(triangleCount({ variant: 'v2', width: 0, height: 45 }), 1)
})

test('数量上限：ushort.MaxValue / (VERTICES_PER_QUAD 4 + 2) = 10922（两个类的 max_triangles）', () => {
  assert.equal(triangleCount({ variant: 'v1', width: 100000, height: 100000 }), 10922)
  assert.equal(triangleCount({ variant: 'v2', width: 10_000_000, height: 45 }), 10922)
})

// ── 带种子的逐值核对（.NET 输出） ────────────────────────────────────────────────────────────

test('v1 种子 1，64×32，TriangleScale 1：前三个三角形的 scale、y、x、shade 与 .NET 一致', () => {
  const list = layoutTriangles({ variant: 'v1', seed: 1, width: 64, height: 32 })
  assert.equal(list.length, 4)
  const expected = [
    { scale: 0.4224433, y: -0.14232266, x: 0.7716041, shade: 0.6575189 },
    { scale: 0.3647705, y: 0.88844526, x: 0.10126645, shade: 0.6424556 },
    { scale: 0.46143344, y: -0.5289052, x: 0.98976713, shade: 0.6821231 },
  ]
  expected.forEach((e, i) => {
    const t = list[i]!
    near(t.size, e.scale, `#${i} scale`)
    near(t.width, 100 * e.scale, `#${i} 宽`)
    near(t.height, 100 * e.scale * 0.866, `#${i} 高`)
    near(t.y0 / 32, e.y, `#${i} y0 ÷ 高`, 1e-6)
    near(t.x, e.x, `#${i} x`)
    near(t.shade, e.shade, `#${i} shade`)
  })
})

test('v1 种子 7，1000×70，TriangleScale 4：8 个，前三个与 .NET 一致', () => {
  const list = layoutTriangles({ variant: 'v1', seed: 7, width: 1000, height: 70, triangleScale: 4 })
  assert.equal(list.length, 8)
  const expected = [
    { scale: 2.4552433, y: -0.3689556, x: 0.052261706, shade: 0.36643332 },
    { scale: 1.7468395, y: 0.854491, x: 0.84356666, shade: 0.85496217 },
    { scale: 2.2882936, y: -1.1268783, x: 0.11129876, shade: 0.8819543 },
  ]
  expected.forEach((e, i) => {
    const t = list[i]!
    near(t.size, e.scale, `#${i} scale`)
    near(t.y0 / 70, e.y, `#${i} y0 ÷ 高`, 1e-6)
    near(t.x, e.x, `#${i} x`)
    near(t.shade, e.shade, `#${i} shade`)
  })
})

test('v2 种子 1，60×60：1 个；速度乘数 0.4224433 低于 0.5，按 max(0.5, m) 取 0.5 → 25 单位/秒；尺寸是 ScaleAdjust', () => {
  const list = layoutTriangles({ variant: 'v2', seed: 1, width: 60, height: 60 })
  assert.equal(list.length, 1)
  const t = list[0]!
  near(t.y0 / 60, -0.30227065, 'y0 ÷ 高', 1e-6)
  near(t.x, 0.7716041, 'x')
  near(t.size, 1, 'size = ScaleAdjust')
  near(t.speed, 25, '速度 = max(0.5, 0.4224433) × 1 × 50')
  assert.equal(t.shade, 0, 'v2 没有深浅')
})

test('v2 种子 42，400×45，ScaleAdjust 1.2：8 个；前三个的 y、x 与 .NET 一致；速度 = max(0.5, 乘数) × 50', () => {
  const list = layoutTriangles({ variant: 'v2', seed: 42, width: 400, height: 45, scaleAdjust: 1.2 })
  assert.equal(list.length, 8)
  const expected = [
    { m: 0.31603825, y: -1.8939517, x: 0.52276427 },
    { m: 0.40312594, y: 0.0879755, x: 0.51292276 },
    { m: 0.59857523, y: -1.5330021, x: 0.2573214 },
  ]
  expected.forEach((e, i) => {
    const t = list[i]!
    near(t.y0 / 45, e.y, `#${i} y0 ÷ 高`, 1e-6)
    near(t.x, e.x, `#${i} x`)
    near(t.size, 1.2, `#${i} size`)
    near(t.width, 120, `#${i} 宽`)
    near(t.height, 120 * 0.866, `#${i} 高`)
    near(t.speed, Math.max(0.5, e.m) * 50, `#${i} 速度`)
  })
})

// ── 确定性与前缀稳定 ────────────────────────────────────────────────────────────────────────

test('同种子同结果，不同种子不同结果', () => {
  const a = layoutTriangles({ variant: 'v2', seed: 5, width: 400, height: 45 })
  const b = layoutTriangles({ variant: 'v2', seed: 5, width: 400, height: 45 })
  const c = layoutTriangles({ variant: 'v2', seed: 6, width: 400, height: 45 })
  assert.deepEqual(a, b)
  assert.notDeepEqual(a, c)
})

test('宽度变大只在末尾追加三角形：已有的那几个（下标相同）x、y0、尺寸、速度不变', () => {
  // 面板的宽度会随布局变；DOM 按下标做 key，前缀不能变，否则每个三角形的动画都会重启。
  for (const variant of ['v1', 'v2'] as const) {
    const narrow = layoutTriangles({ variant, seed: 9, width: 300, height: 70 })
    const wide = layoutTriangles({ variant, seed: 9, width: 900, height: 70 })
    assert.ok(wide.length > narrow.length, `${variant}：变宽之后数量应增加`)
    narrow.forEach((t, i) => {
      const w = wide[i]!
      assert.equal(w.x, t.x, `${variant} #${i} x`)
      assert.equal(w.y0, t.y0, `${variant} #${i} y0`)
      assert.equal(w.size, t.size, `${variant} #${i} size`)
      assert.equal(w.speed, t.speed, `${variant} #${i} speed`)
    })
  }
})

// ── 分布与常量 ──────────────────────────────────────────────────────────────────────────────

test('v1 尺寸分布：scale = max(TriangleScale × (0.5 + 0.16 × 标准正态), 0.1)；大样本的均值约 0.5、标准差约 0.16', () => {
  const list = layoutTriangles({ variant: 'v1', seed: 3, width: 100000, height: 100000 })
  assert.equal(list.length, 10922)
  const mean = list.reduce((s, t) => s + t.size, 0) / list.length
  const variance = list.reduce((s, t) => s + (t.size - mean) ** 2, 0) / list.length
  near(mean, 0.5, '均值', 0.01)
  near(Math.sqrt(variance), 0.16, '标准差', 0.01)
  assert.ok(Math.min(...list.map((t) => t.size)) >= 0.1 - 1e-7, '最小 0.1')
})

test('v1 最小尺寸 0.1 不随 TriangleScale 放大：scale = max(TriangleScale × (…), 0.1)', () => {
  // TriangleScale 0.05：均值项只有 0.025，几乎全部被夹到 0.1。
  const list = layoutTriangles({ variant: 'v1', seed: 3, width: 100000, height: 100000, triangleScale: 0.05 })
  assert.ok(list.length > 100)
  assert.ok(list.every((t) => t.size >= 0.1 - 1e-7))
  assert.ok(list.filter((t) => Math.abs(t.size - 0.1) < 1e-7).length > list.length * 0.9)
})

test('v2 速度乘数：均值 0.5、标准差 0.16、最小 0.1；运动速度 = max(0.5, 乘数) × Velocity × 50', () => {
  const list = layoutTriangles({ variant: 'v2', seed: 3, width: 10_000_000, height: 45, velocity: 0.3 })
  assert.equal(list.length, 10922)
  assert.ok(Math.min(...list.map((t) => t.speed)) >= 0.5 * 0.3 * 50 - 1e-9, '速度下限 = 0.5 × 0.3 × 50 = 7.5')
  assert.ok(list.some((t) => Math.abs(t.speed - 7.5) < 1e-9), '低于 0.5 的乘数被夹到 0.5')
})

test('v1 速度 = max(0.5, scale) × Velocity × 50 ÷ TriangleScale（Triangles.cs Update 的 movedDistance）', () => {
  const list = layoutTriangles({ variant: 'v1', seed: 7, width: 1000, height: 70, triangleScale: 4, velocity: 0.25 })
  for (const t of list) near(t.speed, (Math.max(0.5, t.size) * 0.25 * 50) / 4, '速度')
})

test('初始 y0 落在 [−高 × 0.866 × 100 × 尺寸, 高]（顶端允许露在上方一点，getRandomPosition）', () => {
  for (const variant of ['v1', 'v2'] as const) {
    const list = layoutTriangles({ variant, seed: 11, width: 2000, height: 80 })
    for (const t of list) {
      assert.ok(t.y0 >= -100 * t.size * 0.866 - 1e-9 && t.y0 <= 80, `${variant} y0=${t.y0} size=${t.size}`)
      assert.ok(t.x >= 0 && t.x < 1)
    }
  }
})

// ── 循环：周期与相位 ────────────────────────────────────────────────────────────────────────

test('循环：从底边（y = 高）上升到整个三角形越过顶边（y = −三角形高），周期 = (高 + 三角形高) ÷ 速度，相位 = (高 − y0) ÷ 速度', () => {
  const list = layoutTriangles({ variant: 'v2', seed: 1, width: 60, height: 60 })
  const t = list[0]!
  // 速度 25，三角形高 86.6：(60 + 86.6) ÷ 25
  near(t.period, (60 + 86.6) / 25, '周期')
  near(t.phase, (60 - t.y0) / 25, '相位')
  assert.ok(t.phase >= 0 && t.phase <= t.period, '相位落在一个周期内')
})

test('v1 绘制顺序：大的在下、小的在上（Triangles.cs 的 CompareTo 按 scale 从大到小）；z 是名次，0 在最下', () => {
  const list = layoutTriangles({ variant: 'v1', seed: 7, width: 1000, height: 70, triangleScale: 4 })
  const byZ = [...list].sort((a, b) => a.z - b.z)
  assert.deepEqual(
    byZ.map((t) => t.z),
    list.map((_, i) => i),
    'z 是 0..n-1 的一个排列',
  )
  for (let i = 1; i < byZ.length; i++) assert.ok(byZ[i - 1]!.size >= byZ[i]!.size)
})

// ── 逐帧位置（285：单个画布逐帧画） ──────────────────────────────────────────────────────────────

test('逐帧位置：t = 0 时顶边在初始 y0；匀速上升；整个三角形越过顶边（顶边 = −高）后回到底边（顶边 = 层高）重来', () => {
  // 手算的一个三角形：层高 70，三角形高 30，速度 10 单位/秒 → 一圈 (70 + 30) / 10 = 10 s；初始 y0 = 20 → 起点在一圈里的 (70 − 20) / 10 = 5 s。
  const t = { index: 0, x: 0.5, y0: 20, size: 0.35, width: 34.64, height: 30, shade: 0, speed: 10, period: 10, phase: 5, z: 0 }
  near(triangleTopAt(t, 70, 0), 20, 't = 0')
  near(triangleTopAt(t, 70, 1.5), 5, '1.5 s 后上升 15 单位')
  // 5 s 之后顶边到 20 − 50 = −30（整个越过顶边），此刻从底边 70 重来。
  near(triangleTopAt(t, 70, 5 - 1e-6), -30, '一圈的末尾', 1e-4)
  near(triangleTopAt(t, 70, 5), 70, '回到底边')
  near(triangleTopAt(t, 70, 10), 20, '整一圈后回到 y0')
  // 负时间（时钟从挂载起算，不会出现，但取模要落在 [0, 一圈)）。
  near(triangleTopAt(t, 70, -1), 30, '倒退 1 s')
})

// ── 形状 ───────────────────────────────────────────────────────────────────────────────────

// 形状是 SVG 路径数据，坐标系 = 三角形元素盒的百分比（viewBox 0 0 100 100、preserveAspectRatio none，盒宽 100 : 高 86.6）。
// 234 起不再用 `clip-path` 多边形（每个三角形一个蒙版 render pass）；点与 43n 的多边形逐个相同。

test('填充三角形：顶点居中、底边铺满（等边，高:宽 = 0.866）', () => {
  assert.equal(fillPath(), 'M50 0L100 100L0 100Z')
})

test('描边三角形：外三角 + 以重心为中心缩放 k 的内三角两条子路径，evenodd 掏空；k = 1 − 3 × Thickness（环宽 = Thickness × 三角形高，内切圆半径 = 高 ÷ 3）', () => {
  // Thickness 0.01 → k = 0.97。内三角（百分比，盒 = 100 × 86.6）：顶 (50, 200/3 × 0.03 = 2)，底边 y = 200/3 + 100/3 × 0.97 = 99，x = 50 ± 48.5。
  assert.equal(ringPath(0.01), 'M50 0L100 100L0 100ZM50 2L98.5 99L1.5 99Z')
  // Thickness 0.02（TrianglesV2 默认）→ k = 0.94：顶 4，底边 98，x = 50 ± 47。
  assert.equal(ringPath(0.02), 'M50 0L100 100L0 100ZM50 4L97 98L3 98Z')
})

// ── 没有二进制资源 ──────────────────────────────────────────────────────────────────────────

test('三角纹不引入二进制资源：src/shell/ 下只有 .ts / .mts / .svelte 文本，且不含空字节（三角形是行内 SVG 路径，不是位图，也没有 SVG 文件）', () => {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  // #192：`src/shell/mobile/` 这类子目录本身不是文件，逐层走进去查里面的文件。
  const files = readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
  assert.ok(files.includes('Triangles.svelte') && files.includes('triangles.ts'))
  const offenders = files.filter((f) => !['.ts', '.mts', '.svelte'].includes(path.extname(f)) || readFileSync(path.join(dir, f)).includes(0))
  assert.deepEqual(offenders, [])
})
