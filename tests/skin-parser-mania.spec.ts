// Regression for the [Mania] skin.ini indexing bug: NoteImage*/KeyImage* (image filenames) are
// 0-indexed per column (NoteImage0..NoteImage{N-1}), while Colour*/ColourLight* are 1-indexed
// (Colour1..ColourN) — this project previously applied the colour convention to the image keys
// too, an off-by-one that silently dropped every mapper/skinner-authored NoteImage0/KeyImage0
// value (and misattributed NoteImage{N-1} to a nonexistent column N).
//
// Verified live against the real official source during this pass:
//   osu.Game/Skinning/LegacySkin.cs GetManiaSkinConfig —
//     ColumnBackgroundColour: getCustomColour(existing, $"Colour{maniaLookup.ColumnIndex + 1}")
//     ColumnLightColour:      getCustomColour(existing, $"ColourLight{maniaLookup.ColumnIndex + 1}")
//     NoteImage:              getManiaImage(existing, $"NoteImage{maniaLookup.ColumnIndex}")
//     KeyImage:               getManiaImage(existing, $"KeyImage{maniaLookup.ColumnIndex}")
//   (https://raw.githubusercontent.com/ppy/osu/master/osu.Game/Skinning/LegacySkin.cs)
//
// Runs against a throwaway dev-mode Vite server (same technique as
// hitsound-beatmap-samples.spec.ts) so `src/skin/parser.ts` — a plain, DOM-free module — can be
// imported at a stable path; the preview build's code-splitting makes it unreachable there.
import { test, expect } from '@playwright/test'
import { createServer, type ViteDevServer } from 'vite'
import { join } from 'node:path'

const DEV_PORT = 5918
const BASE_URL = `http://127.0.0.1:${DEV_PORT}`

let devServer: ViteDevServer

test.beforeAll(async () => {
  devServer = await createServer({
    configFile: join(process.cwd(), 'vite.config.ts'),
    root: process.cwd(),
    server: { port: DEV_PORT, strictPort: true, host: '127.0.0.1' },
    logLevel: 'error',
  })
  await devServer.listen()
})

test.afterAll(async () => {
  await devServer.close()
})

test.describe('[Mania] skin.ini indexing (FORMATS.md §3.5 / LegacySkin.cs GetManiaSkinConfig)', () => {
  test('NoteImage*/KeyImage* are 0-indexed by column; Colour*/ColourLight* stay 1-indexed', async ({ page }) => {
    await page.goto(`${BASE_URL}/`)

    const result = await page.evaluate(async () => {
      const { parseSkinIni } = await import('/src/skin/parser.ts')
      const ini = [
        '[Mania]',
        'Keys: 4',
        // Colours: 1-indexed (Colour1..Colour4).
        'Colour1: 255,0,0',
        'Colour2: 0,255,0',
        'Colour3: 0,0,255',
        'Colour4: 255,255,0',
        // Images: 0-indexed (NoteImage0..NoteImage3, KeyImage0..KeyImage3).
        'NoteImage0: note-col0',
        'NoteImage1: note-col1',
        'NoteImage2: note-col2',
        'NoteImage3: note-col3',
        'KeyImage0: key-col0',
        'KeyImage1: key-col1',
        'KeyImage2: key-col2',
        'KeyImage3: key-col3',
      ].join('\n')

      const manifest = parseSkinIni(ini)
      const mania = manifest.mania['4']
      return {
        colour: mania?.colour.map((c) => (c ? [c.r, c.g, c.b] : null)),
        noteImage: mania?.noteImage,
        keyImage: mania?.keyImage,
      }
    })

    // array[i] = column i+1 in both cases (the in-memory array is always 0-indexed by column),
    // but the *underlying skin.ini key* each array slot is read from differs by convention.
    expect(result.colour).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0]])
    expect(result.noteImage, 'NoteImage0..NoteImage3 (0-indexed) must fill columns 1..4 in order').toEqual(['note-col0', 'note-col1', 'note-col2', 'note-col3'])
    expect(result.keyImage, 'KeyImage0..KeyImage3 (0-indexed) must fill columns 1..4 in order').toEqual(['key-col0', 'key-col1', 'key-col2', 'key-col3'])
  })
})
