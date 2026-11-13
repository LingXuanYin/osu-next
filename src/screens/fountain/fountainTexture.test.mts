// 05c：喷泉粒子贴图的来源。粒子贴图是皮肤查找项：官方 `StarFountain` 先取皮肤里的那张，取不到才用资源库里的同名贴图（`StarFountain.cs:31-35`、`:63-67`），
// 旧版皮肤的 `GetTexture` 把这个名字映射到 `star2`（`LegacySkin.cs:549-551`）。本仓直接用旧版皮肤的元素名 `star2` 去查；官方资源库的名字属于
// `ppy.osu.Game.Resources`，不可抄，本仓代码里不出现。没有 `star2` 时仍用自绘粒子（已知偏离：官方此时落到后面的层——旧版皮肤后面追加的 classic 层或资源库的同名贴图，
// `SkinManager.AllSources`，两者的贴图都不是 MIT、不可抄；用例说明里写明，不当作官方行为来断言）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  FOUNTAIN_STAR_CLIP_PATH,
  FOUNTAIN_STAR_DISPLAY_SIZE,
  FOUNTAIN_STAR_ELEMENT,
  FOUNTAIN_STAR_FILL,
  pickFountainStarSource,
  selfDrawnFountainStarUri,
} from './fountainTexture.ts'

function lookup(textures: Record<string, { url: string; scale?: number }>) {
  const asked: string[] = []
  return {
    asked,
    getTextureUrl(name: string): string | null {
      asked.push(name)
      return textures[name]?.url ?? null
    },
    getTextureScale(name: string): number | undefined {
      return textures[name]?.scale
    },
  }
}

test('元素名是旧版皮肤的 star2，并且只问这一个名字', () => {
  assert.equal(FOUNTAIN_STAR_ELEMENT, 'star2')
  const l = lookup({})
  pickFountainStarSource(l)
  assert.deepEqual(l.asked, ['star2'])
})

test('皮肤里有 star2：用它，显示尺寸 = 原生像素 / ScaleAdjust（@2x 为 2）；没有标注缩放时按 1', () => {
  const plain = pickFountainStarSource(lookup({ star2: { url: 'data:image/png;base64,AAAA' } }))
  assert.deepEqual(plain, { fromSkin: true, url: 'data:image/png;base64,AAAA', scaleAdjust: 1 })
  const hd = pickFountainStarSource(lookup({ star2: { url: 'data:image/png;base64,BBBB', scale: 2 } }))
  assert.deepEqual(hd, { fromSkin: true, url: 'data:image/png;base64,BBBB', scaleAdjust: 2 })
})

test('皮肤里没有 star2：回到自绘粒子（14 × 14 的星形 SVG），不是皮肤来源', () => {
  const none = pickFountainStarSource(lookup({}))
  assert.equal(none.fromSkin, false)
  assert.equal(none.url, selfDrawnFountainStarUri())
  assert.equal(FOUNTAIN_STAR_DISPLAY_SIZE, 14)
})

test('自绘粒子是纯 ASCII 的 SVG data URI（svgDataUri 用 btoa，非 ASCII 会在运行期抛错），十个顶点的星形', () => {
  const uri = selfDrawnFountainStarUri()
  assert.ok(uri.startsWith('data:image/svg+xml;base64,'))
  const svg = Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
  // eslint-disable-next-line no-control-regex
  assert.ok(/^[\x00-\x7F]*$/.test(svg))
  const points = /<polygon[^>]*points="([^"]+)"/.exec(svg)?.[1]
  assert.ok(points, '有一个 polygon')
  assert.equal(points!.trim().split(/\s+/).length, 10, '五角星：十个顶点')
})

test('51 R3 / T1-15：主菜单喷泉的 clip-path 与自绘粒子的 SVG 共用同一份轮廓，旧的十个顶点一个没变', () => {
  assert.equal(FOUNTAIN_STAR_CLIP_PATH, 'polygon(50% 0%, 61% 35%, 98% 35%, 68% 57%, 79% 91%, 50% 70%, 21% 91%, 32% 57%, 2% 35%, 39% 35%)')
  assert.equal(FOUNTAIN_STAR_FILL, 'hsl(var(--accent-h, 268) 85% 72%)')
})

test('51 R3 / T1-15：自绘粒子的色相读 --accent-h 令牌（与主菜单喷泉同一个来源），读不到回落 268', () => {
  const g = globalThis as unknown as Record<string, unknown>
  const fillOf = (): string => {
    const uri = selfDrawnFountainStarUri()
    const svg = Buffer.from(uri.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8')
    return /fill="([^"]+)"/.exec(svg)![1]!
  }
  assert.equal(fillOf(), 'hsl(268,85%,72%)', '没有 DOM：缺省 268')
  g.document = { documentElement: {} }
  g.getComputedStyle = (): { getPropertyValue(name: string): string } => ({ getPropertyValue: (name) => (name === '--accent-h' ? ' 200' : '') })
  try {
    assert.equal(fillOf(), 'hsl(200,85%,72%)', '令牌改了，自绘粒子跟着改（不会停在缓存的旧色相上）')
  } finally {
    delete g.document
    delete g.getComputedStyle
  }
  assert.equal(fillOf(), 'hsl(268,85%,72%)')
})

test('版权：本票新增与改动的源码里不出现官方资源库的贴图名与样本名（它们属于 ppy.osu.Game.Resources，永不可抄）', () => {
  const forbidden = ['fountain-star', 'fountain-shoot', 'fountain-loop']
  const files = [
    'src/screens/fountain/gameplayFountain.ts',
    'src/screens/fountain/fountainTexture.ts',
    'src/screens/fountain/KiaiGameplayFountains.ts',
    'src/audio/starFountainSounds.ts',
    'src/audio/starFountainSoundOutput.ts',
    'src/screens/menu/StarFountain.svelte',
    'src/screens/menu/MainMenu.svelte',
  ]
  for (const f of files) {
    const text = readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8')
    for (const name of forbidden) assert.equal(text.includes(name), false, `${f} 不应出现 ${name}`)
  }
})
