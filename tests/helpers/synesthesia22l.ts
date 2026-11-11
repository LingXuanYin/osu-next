// 22l：Synesthesia（SY）端到端与视觉循环共用的夹具与页面侧 helper。
//
// 纪律（照 17b / 22h4 的做法）：谱面是自造的合成谱（纯 ASCII，可提交），从真实入口（首页 → 选歌导入 `.osz` → Mods 浮层点芯片 → 开始）进游玩；
// 预期色值是本文件自己写的字面量（时值色板 1 白、2 红、3 紫、4 蓝、8 黄，来自 `beatDivisorColour.ts` 的表，不 import 产品里的色板函数）。

import { expect, type Page } from '@playwright/test'
import { createOsuPlayfieldTransform } from '../../src/engine/PlayfieldTransform.ts'
import { gotoSongSelect } from './navigation'
import { closeSongSelectMods, openSongSelectMods } from './songSelect43d'
import { installTrackTimeCapture } from './trackTime'
import { waitForGameplayPlaying } from './gameplayReady'
import { hidePauseMenuForPixels } from './pauseMenu'
import { buildOsz17b, type StageBox } from './osu17b-fixtures'
import { buildConcentricRingsPng, buildFramedSquarePng, buildOsuSkinOsk, buildSolidColorPng } from './skin39d'
import { parkPointerOffLoaderColumn } from './framebuffer36c'

/** 时值色板（字面量）：除数 → 0xRRGGBB。 */
export const SY_TINT = { one: 0xffffff, two: 0xe0435c, three: 0xb864e8, four: 0x4d8cff, eight: 0xf2e34d } as const
/** 水滴的固定色（osuTK `Color4.LightGreen`）。 */
export const SY_DROPLET = 0x90ee90

const TIMING = '0,1000,4,1,1,100,1,0' // 拍长 1000 ms、偏移 0

function mapText(mode: 0 | 2, title: string, setId: number, objects: readonly string[]): string {
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mode}
StackLeniency: 0.7

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:22l
ArtistUnicode:22l
Creator:22l
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
${TIMING}

[HitObjects]
${objects.join('\n')}
`
}

/**
 * osu! 夹具（拍长 1000 ms）。一排五个圆（y = 120，同一连击，所以不开 SY 时五个同色）：
 *   4000（1 / 1，白）、4250（1 / 4，蓝）、4500（1 / 2，红）、4667（2 / 3 拍，1 / 3，紫）、5000（1 / 1，白）。
 * 一条单段滑条（96,280 → 201,280，105 px = 750 ms）：头 4250（蓝），尾 5000（白）。
 * 一条往返滑条（300,280 → 370,280，70 px 两段，一段 500 ms）：头 4000（白），折返 4500（红），尾 5000（白）。
 * 一条头尾异色的单段滑条（100,200 → 152,200，52.5 px = 375 ms）：头 4125（1 / 8，黄），尾 4500（红）——旧版皮肤才画滑条尾，靠它读尾的取色。
 * 4200 ms 时它们都在场（AR 5，TimePreempt 1200）。
 */
export const OSU_CIRCLES = [
  { x: 64, y: 120, timeMs: 4000, tint: SY_TINT.one },
  { x: 160, y: 120, timeMs: 4250, tint: SY_TINT.four },
  { x: 256, y: 120, timeMs: 4500, tint: SY_TINT.two },
  { x: 352, y: 120, timeMs: 4667, tint: SY_TINT.three },
  { x: 448, y: 120, timeMs: 5000, tint: SY_TINT.one },
] as const
export const OSU_SLIDER_A = { headMs: 4250, tailMs: 5000, headTint: SY_TINT.four, tailTint: SY_TINT.one } as const
export const OSU_SLIDER_B = { headMs: 4000, repeatMs: 4500, tailMs: 5000, headTint: SY_TINT.one, repeatTint: SY_TINT.two, tailTint: SY_TINT.one } as const
export const OSU_SLIDER_C = { headMs: 4125, tailMs: 4500, headTint: SY_TINT.eight, tailTint: SY_TINT.two } as const
export const OSU_SEE_ALL_MS = 4200

export function osuSynesthesiaOsz(): Buffer {
  const objects = [
    ...OSU_CIRCLES.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`),
    '96,280,4250,2,0,L|201:280,1,105',
    '300,280,4000,2,0,L|370:280,2,70',
    '100,200,4125,2,0,L|152:200,1,52.5',
  ]
  return buildOsz17b(mapText(0, '22l OSU', 922001, objects), '22l-osu.osu', 12000)
}

/**
 * catch 夹具（拍长 1000 ms）：果实 4000（白）/ 4250（蓝）/ 4500（红）/ 4667（紫）；果汁流（头果 5500 红、水滴与小水滴固定淡绿、尾果 7000 白）与香蕉雨 8000–8600。
 * 只给视觉循环与面板用；果实的时值色在单测里按字面量钉住。
 */
export function catchSynesthesiaOsz(): Buffer {
  const objects = [
    '100,100,4000,5,0,0:0:0:0:',
    '200,100,4250,1,0,0:0:0:0:',
    '300,100,4500,1,0,0:0:0:0:',
    '400,100,4667,1,0,0:0:0:0:',
    '150,200,5500,6,0,L|360:200,1,210',
    '256,192,8000,12,0,8600,0:0:0:0:',
  ]
  return buildOsz17b(mapText(2, '22l CATCH', 922002, objects), '22l-catch.osu', 12000)
}

/** 设置页导入皮肤（同 `39d-osu-legacy-texture-sizes.spec.ts`），回到选歌页。 */
async function importSkinViaSettings(page: Page, osk: Buffer): Promise<void> {
  await page.getByTestId('toolbar-settings').click()
  await expect(page.getByTestId('settings-screen')).toBeVisible()
  await page.getByTestId('settings-skin-import').setInputFiles({ name: 'fixture-22l.osk', mimeType: 'application/octet-stream', buffer: osk })
  await expect(page.getByTestId('settings-skin-import-label')).toBeVisible({ timeout: 10000 })
  const closeButton = page.getByTestId('settings-close')
  if (await closeButton.count()) await closeButton.click()
  else await page.keyboard.press('Escape')
  await expect(page.getByTestId('song-select')).toBeVisible()
}

/**
 * 旧版皮肤夹具：白色的圆 / 滑条球 / 滑条尾贴图（不透明方块，只为让「染色 = 强调色」肉眼可见），接近圈用透明小图藏起来，`AllowSliderBallTint: 1` 让球跟强调色。
 * 贴图是代码里现生成的纯色 PNG，不是任何官方资源。
 */
export function legacySkinOsk22l(): Buffer {
  return buildOsuSkinOsk(
    {
      'hitcircle.png': buildConcentricRingsPng(128, 14, [255, 255, 255], [215, 215, 215]),
      'approachcircle.png': buildSolidColorPng(8, 8, [0, 0, 0, 0]),
      'sliderb0.png': buildFramedSquarePng(64, 8, [255, 255, 255], [190, 190, 190]),
      'sliderendcircle.png': buildConcentricRingsPng(128, 14, [255, 255, 255], [215, 215, 215]),
    },
    [200, 200, 200],
    { AllowSliderBallTint: 1 },
  )
}

/** 首页 → 选歌导入 `.osz` → Mods 浮层点 `chips` → 关浮层 → 开始 → 等时钟真的在走。返回舞台矩形与 osu!px → 视口坐标换算（同 `startPlay17b`）。 */
export async function startPlayWithChips(page: Page, osz: Buffer, fileName: string, chips: readonly string[], osk?: Buffer): Promise<{ box: StageBox; toClient: (x: number, y: number) => { x: number; y: number } }> {
  await installTrackTimeCapture(page)
  await gotoSongSelect(page)
  if (osk) await importSkinViaSettings(page, osk)
  await page.getByTestId('osz-file-input').setInputFiles({ name: `${fileName}.osz`, mimeType: 'application/octet-stream', buffer: osz })
  await expect(page.getByTestId('start-difficulty').first()).toBeVisible({ timeout: 20000 })
  if (chips.length > 0) {
    await openSongSelectMods(page)
    for (const chip of chips) {
      const el = page.getByTestId(`mod-chip-${chip}`)
      await el.click()
      await expect(el).toHaveClass(/active/)
    }
  }
  await page.evaluate(() => (window as unknown as { __owResetTrackTimeCapture?: () => void }).__owResetTrackTimeCapture?.())
  await closeSongSelectMods(page)
  await page.getByTestId('start-difficulty').first().click()
  await parkPointerOffLoaderColumn(page)
  await expect(page.getByTestId('playfield-stage')).toBeVisible({ timeout: 20000 })
  await expect(page.getByTestId('hud-health')).toBeVisible()
  await waitForGameplayPlaying(page)
  const box = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="playfield-stage"]') as HTMLElement
    const rect = el.getBoundingClientRect()
    return { width: el.clientWidth, height: el.clientHeight, left: rect.left, top: rect.top }
  })
  const transform = createOsuPlayfieldTransform(box.width, box.height)
  return {
    box,
    toClient: (x, y) => {
      const p = transform.toCanvas(x, y)
      return { x: box.left + p.x, y: box.top + p.y }
    },
  }
}

/** 开局立刻暂停（一局只能暂停一次），藏掉暂停菜单并等游玩光标与菜单光标淡完（读游玩区之前的规矩）。
 *  原先靠 `mouse.move(1, 1)` 把光标挪到视口角：17e 之后光标按指针下的元素显隐，指针在暂停叠层上时光标本来就淡出，挪到角上只会在那里露出菜单光标，所以不再挪。末尾 1.5 s 的等待沿用原值。 */
export async function pauseAndClearCursor(page: Page): Promise<void> {
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('gameplay')).toHaveAttribute('data-play-state', 'paused', { timeout: 5000 })
  await hidePauseMenuForPixels(page)
  await page.waitForTimeout(1500)
}
