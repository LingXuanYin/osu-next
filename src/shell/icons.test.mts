// 46f 静态护栏：界面图标不再由系统字体画。
//
// 原先的字符图标（▶ ⚙ ● ◆ ▲ ▮ ‹ × ↓ ↑ ★ ☆ ✔ 🙈 ± ↝ ⋯，共 12 处）已换成 `Icon.svelte`（Font Awesome 5.15.4 矢量）或原创几何。
// 这里按锚点（组件里一段独有的属性）截出每处元素的区间，断言区间里不再有旧字符；锚点的出现次数也要对得上，
// 免得改了名之后护栏什么也不查却照样是绿的。
//
// 本护栏只挡「旧字符又回来」这一种回归。渲染出来的字体由 `tests/46f-icon-fonts.spec.ts` 用 CDP 读。
// 拔线：第二条用例在内存副本里把一处图标放回旧字符，护栏必须报出来。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ICONS } from './icons.ts'

const REPO_ROOT = new URL('../../', import.meta.url)

interface Site {
  /** 相对仓库根的路径。 */
  file: string
  /** 锚点：元素上一段独有的属性或函数签名。 */
  anchor: string
  /** 从锚点起截到这个结束标记为止（不含）。 */
  end: string
  /** 锚点应出现的次数（`row-star` 有两处：两份难度面板的分支）。 */
  count: number
  /** 这一区间里不得出现的旧字符。 */
  forbidden: string[]
}

const SITES: Site[] = [
  { file: 'src/screens/menu/MainMenuButton.svelte', anchor: 'class="mm-button-icon"', end: '</span>', count: 1, forbidden: ['▶', '⚙'] },
  { file: 'src/screens/menu/Intro.svelte', anchor: 'data-testid="intro-rulesets"', end: '</div>', count: 1, forbidden: ['●', '◆', '▲', '▮'] },
  { file: 'src/shell/ScreenBackButton.svelte', anchor: 'data-testid={testid}', end: '</button>', count: 1, forbidden: ['‹'] },
  { file: 'src/shell/NotificationTray.svelte', anchor: 'data-testid="notification-dismiss"', end: '</button>', count: 1, forbidden: ['×'] },
  { file: 'src/screens/songSelectFilter.ts', anchor: 'export function sortDirectionLabel', end: '}', count: 1, forbidden: ['↓', '↑'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="sort-direction"', end: '</button>', count: 1, forbidden: ['↓', '↑'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="selected-star"', end: '{/if}</span>', count: 1, forbidden: ['★'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="row-star"', end: '{/if}</span>', count: 2, forbidden: ['★'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="footer-mods"', end: '</button>', count: 1, forbidden: ['±'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="random-button"', end: '</button>', count: 1, forbidden: ['↝'] },
  { file: 'src/screens/SongSelect.svelte', anchor: 'data-testid="footer-options"', end: '</button>', count: 1, forbidden: ['⋯'] },
]

/** 从每一处锚点起，截到结束标记为止（没有结束标记就截到文件末尾）。 */
function regionsAfter(src: string, anchor: string, end: string): string[] {
  const out: string[] = []
  let from = 0
  for (;;) {
    const at = src.indexOf(anchor, from)
    if (at < 0) return out
    const stopAt = src.indexOf(end, at + anchor.length)
    const stop = stopAt < 0 ? src.length : stopAt
    out.push(src.slice(at, stop))
    from = stop
  }
}

/** 读取函数注入进来，便于在副本上跑同一套判据。返回的每一条是一处问题。 */
export function findOldGlyphs(read: (rel: string) => string): string[] {
  const problems: string[] = []
  for (const site of SITES) {
    const regions = regionsAfter(read(site.file), site.anchor, site.end)
    if (regions.length !== site.count) {
      problems.push(`${site.file}：锚点 ${site.anchor} 出现 ${regions.length} 次，期望 ${site.count}（改名了？）`)
      continue
    }
    for (const region of regions) {
      for (const glyph of site.forbidden) {
        if (region.includes(glyph)) problems.push(`${site.file}：锚点 ${site.anchor} 的区间里还有旧字符 ${glyph}`)
      }
    }
  }
  return problems
}

const readRepo = (rel: string): string => readFileSync(new URL(rel, REPO_ROOT), 'utf8')

test('12 处字符图标的源码位置都不再含旧字符', () => {
  assert.deepEqual(findOldGlyphs(readRepo), [])
})

test('护栏会红：把返回钮的矢量图标放回旧字符（副本），护栏必须报出来', () => {
  const restored = (rel: string): string => {
    const src = readRepo(rel)
    return rel === 'src/shell/ScreenBackButton.svelte' ? src.replace('<Icon name="chevron-left" />', '‹') : src
  }
  const problems = findOldGlyphs(restored)
  assert.ok(
    problems.some((p) => p.startsWith('src/shell/ScreenBackButton.svelte') && p.includes('‹')),
    `护栏应报出 ScreenBackButton 里的 ‹，实际：${JSON.stringify(problems)}`,
  )
})

// 49n：色块条悬停的眼睛（官方 `FontAwesome.Solid.Eye`，`PanelBeatmapSet.SpreadDisplay.cs:90`）。字形逐字取自 `@fortawesome/free-solid-svg-icons@5.15.4` 的 `faEye.js`
// （tgz 的 sha512 = npm 登记的 `dist.integrity`，`JLmQfz6tdtwxoihXLg6lT78BorrFyCf59SAwBM6qV/0zXyVeDygJVb3fk+j5Qat+Yvcxp1buLTY5iDh1ZSAQ8w==`）。
// 包不在仓库里，所以这里钉住包内三项读数：宽、高、`svgPathData` 的 SHA-256；原始比对读数（脚本与输出）在 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss3-evidence/49n-eye-verbatim.txt`。
test('图标数据：eye 与 free-solid-svg-icons@5.15.4 的 faEye 逐字一致（宽 576、高 512、path 的 SHA-256）', () => {
  const eye = ICONS.eye
  assert.equal(eye.width, 576)
  assert.equal(eye.height, 512)
  assert.equal(createHash('sha256').update(eye.path).digest('hex'), '94a46474b5b54d7a91ad7c4f90011e3ac6c6f6a6b41c1cdbcbd36c8862155eec')
  assert.ok(eye.path.startsWith('M572.52 241.4C518.29 135.59'), 'faEye 的 path 起笔')
  assert.ok(eye.path.endsWith('A95.78 95.78 0 1 0 288 160z'), 'faEye 的 path 收笔')
})

// 310：灯泡（官方 `FontAwesome.Solid.Lightbulb`，`MenuTipDisplay.cs:101`）。字形逐字取自同一个 tgz 的 `faLightbulb.js`（宽 352、高 512、unicode f0eb）；
// 抽取时先用同一个 tgz 复现了上面 eye 的 SHA-256，读数才采信。
test('图标数据：lightbulb 与 free-solid-svg-icons@5.15.4 的 faLightbulb 逐字一致（宽 352、高 512、path 的 SHA-256）', () => {
  const bulb = ICONS.lightbulb
  assert.equal(bulb.width, 352)
  assert.equal(bulb.height, 512)
  assert.equal(createHash('sha256').update(bulb.path).digest('hex'), '5b287e58da7da54daefc27ec723f1ad96e3fd8331b6eb0e0e7ab46c9918115d3')
  assert.ok(bulb.path.startsWith('M96.06 454.35c.01 6.29 1.87 12.45 5.36 1'), 'faLightbulb 的 path 起笔')
  assert.ok(bulb.path.endsWith('8.84 0 16 7.16 16 16s-7.16 16-16 16z'), 'faLightbulb 的 path 收笔')
})

test('图标数据：每个 path 只含 SVG 路径字符，视口宽高为正', () => {
  for (const [name, glyph] of Object.entries(ICONS)) {
    assert.match(glyph.path, /^[-MmLlHhVvCcSsQqTtAaZz0-9 .,]+$/, `${name} 的 path 含非 SVG 路径字符`)
    assert.ok(glyph.width > 0 && glyph.height > 0, `${name} 的视口宽高应为正`)
  }
})
