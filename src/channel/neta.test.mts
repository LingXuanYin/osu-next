import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { createNetaImporter, importableFileName, isCohubApp, NetaAccessError, parseImportCall, readSpaceFile } from './neta.ts'
import type { ImportSourceFile } from '../storage/importFlow.ts'

describe('isCohubApp', () => {
  it('matches only the Cohub App host', () => {
    assert.equal(isCohubApp('works.cohub.live'), true)
    assert.equal(isCohubApp('WORKS.cohub.live.'), true)
    assert.equal(isCohubApp('cohub.live'), false)
    assert.equal(isCohubApp('works.cohub.live.evil.example'), false)
    assert.equal(isCohubApp('lingxuanyin.github.io'), false)
  })
})

describe('importableFileName', () => {
  it('takes beatmap and skin archives only', () => {
    assert.equal(importableFileName('charts/HyuN - Grin.osz'), 'HyuN - Grin.osz')
    assert.equal(importableFileName('skins\\mine.OSK'), 'mine.OSK')
    assert.equal(importableFileName('charts/grin.osu'), null)
    assert.equal(importableFileName('charts/.osz'), null)
    assert.equal(importableFileName('music/song.mp3'), null)
  })
})

describe('parseImportCall', () => {
  it('accepts a path and an optional space id, nothing else', () => {
    assert.deepEqual(parseImportCall({ path: 'charts/a.osz' }), { path: 'charts/a.osz', spaceId: null })
    assert.deepEqual(parseImportCall({ path: 'charts/a.osz', spaceId: 's1' }), { path: 'charts/a.osz', spaceId: 's1' })
    assert.equal(parseImportCall({ path: 'charts/a.zip' }), null)
    assert.equal(parseImportCall({ path: 3 }), null)
    assert.equal(parseImportCall('charts/a.osz'), null)
    assert.equal(parseImportCall(null), null)
  })
})

function harness(opts: { denyFirstRead?: boolean; grant?: boolean; failRead?: boolean } = {}) {
  const imported: string[] = []
  const errors: string[] = []
  let reads = 0
  let asked = 0
  let release: () => void = () => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const importFrom = createNetaImporter({
    read: async (_space, path) => {
      reads++
      await gate
      if (opts.failRead) throw new Error('network down')
      if (opts.denyFirstRead && reads === 1) throw new NetaAccessError('403')
      return new TextEncoder().encode(path).buffer as ArrayBuffer
    },
    requestAccess: async () => {
      asked++
      return opts.grant ?? true
    },
    importFiles: async (files: readonly ImportSourceFile[]) => {
      for (const f of files) imported.push(`${f.name}:${new TextDecoder().decode(await f.arrayBuffer())}`)
    },
    reportError: (message) => errors.push(message),
  })
  return { importFrom, imported, errors, release, counts: () => ({ reads, asked }) }
}

describe('createNetaImporter', () => {
  it('reads the file and hands it to the import flow under its own name', async () => {
    const h = harness()
    h.release()
    assert.equal(await h.importFrom('s1', 'charts/x.osz'), true)
    assert.deepEqual(h.imported, ['x.osz:charts/x.osz'])
  })

  it('ignores files that are not beatmap or skin archives without reading them', async () => {
    const h = harness()
    h.release()
    assert.equal(await h.importFrom('s1', 'music/x.mp3'), false)
    assert.equal(h.counts().reads, 0)
  })

  it('imports a file only once while the same import is still running', async () => {
    const h = harness()
    const a = h.importFrom('s1', 'charts/x.osz')
    const b = h.importFrom('s1', 'charts/x.osz')
    h.release()
    assert.equal(await a, true)
    assert.equal(await b, true)
    assert.equal(h.imported.length, 1)
  })

  it('asks for access once when the world refuses the read, then retries', async () => {
    const h = harness({ denyFirstRead: true })
    h.release()
    assert.equal(await h.importFrom('s1', 'charts/x.osz'), true)
    assert.deepEqual(h.counts(), { reads: 2, asked: 1 })
    assert.equal(h.imported.length, 1)
  })

  it('stops quietly when the player declines access', async () => {
    const h = harness({ denyFirstRead: true, grant: false })
    h.release()
    assert.equal(await h.importFrom('s1', 'charts/x.osz'), false)
    assert.equal(h.imported.length, 0)
    assert.equal(h.errors.length, 0)
  })

  it('reports other read failures and does not import', async () => {
    const h = harness({ failRead: true })
    h.release()
    assert.equal(await h.importFrom('s1', 'charts/x.osz'), false)
    assert.deepEqual(h.errors, ['读取 x.osz 失败'])
    assert.equal(h.counts().asked, 0)
  })
})

describe('readSpaceFile', () => {
  // The SDK's download() goes through api.cohub.live/fs/download, which 302s to the sessions.cohub.live
  // file cache. After that cross-origin redirect the browser sends `Origin: null`, and the cache only
  // answers CORS for the real origin, so the fetch fails in the App. The direct URL from resolve() works.
  const bytes = (text: string) => new TextEncoder().encode(text).buffer
  function fakeFiles(url: string | null) {
    const calls: string[] = []
    return {
      calls,
      files: {
        resolve: async (path: string) => { calls.push(`resolve ${path}`); return url === null ? null : { url } },
        download: async (path: string) => { calls.push(`download ${path}`); return { blob: new Blob(['via-download']) } },
      },
    }
  }

  it('fetches the direct URL from resolve() and never uses the redirecting download()', async () => {
    const f = fakeFiles('https://cache.example/x.osz')
    const fetched: string[] = []
    const fetchImpl = async (u: string) => { fetched.push(u); return new Response(bytes('direct')) }
    const out = await readSpaceFile(f.files, 'charts/x.osz', fetchImpl)
    assert.equal(new TextDecoder().decode(out), 'direct')
    assert.deepEqual(fetched, ['https://cache.example/x.osz'])
    assert.deepEqual(f.calls, ['resolve charts/x.osz'])
  })

  it('falls back to download() when resolve() gives no URL in time', async () => {
    const f = fakeFiles(null)
    const out = await readSpaceFile(f.files, 'charts/x.osz', async () => { throw new Error('not called') })
    assert.equal(new TextDecoder().decode(out), 'via-download')
    assert.deepEqual(f.calls, ['resolve charts/x.osz', 'download charts/x.osz'])
  })

  it('reports a refused fetch with its HTTP status so access errors can be recognised', async () => {
    const f = fakeFiles('https://cache.example/x.osz')
    await assert.rejects(
      readSpaceFile(f.files, 'charts/x.osz', async () => new Response('no', { status: 403 })),
      (err: { status?: number }) => err.status === 403,
    )
  })
})
