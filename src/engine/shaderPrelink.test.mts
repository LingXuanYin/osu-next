/**
 * 247：WebGL 程序在后台异步链接（`KHR_parallel_shader_compile`）。接缝是 `prelinkPrograms(gl, sources, options)`；GL 用假的，只记调用。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prelinkPrograms } from './shaderPrelink.ts'

const COMPLETION_STATUS_KHR = 0x91b1

interface FakeProgram {
  id: number
  shaders: string[]
  linked: boolean
  /** 还要问几次完成状态才返回真。 */
  pendingPolls: number
  deleted: boolean
}

function fakeGl(opts: { parallel: boolean; pollsPerProgram?: number }) {
  const calls: string[] = []
  const programs: FakeProgram[] = []
  const shaderSource = new Map<object, string>()
  let lost = false
  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    LINK_STATUS: 0x8b82,
    isContextLost: () => lost,
    getExtension(name: string) {
      calls.push(`getExtension ${name}`)
      return name === 'KHR_parallel_shader_compile' && opts.parallel ? { COMPLETION_STATUS_KHR } : null
    },
    createShader(type: number) {
      const s = { type }
      return s
    },
    shaderSource(s: object, src: string) {
      shaderSource.set(s, src)
    },
    compileShader() {},
    createProgram() {
      const p: FakeProgram = { id: programs.length, shaders: [], linked: false, pendingPolls: opts.pollsPerProgram ?? 2, deleted: false }
      programs.push(p)
      calls.push(`createProgram ${p.id}`)
      return p
    },
    attachShader(p: FakeProgram, s: object) {
      p.shaders.push(shaderSource.get(s)!)
    },
    linkProgram(p: FakeProgram) {
      calls.push(`link ${p.id}`)
      p.linked = true
    },
    getProgramParameter(p: FakeProgram, pname: number) {
      if (pname === COMPLETION_STATUS_KHR) {
        calls.push(`poll ${p.id}`)
        if (p.pendingPolls > 0) {
          p.pendingPolls--
          return false
        }
        return true
      }
      // 同步查询（会让调用方等链接完成），预链接不应该调
      calls.push(`SYNC-QUERY ${p.id}`)
      return true
    },
    deleteShader() {},
    deleteProgram(p: FakeProgram) {
      p.deleted = true
      calls.push(`delete ${p.id}`)
    },
  }
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    calls,
    programs,
    loseContext: () => {
      lost = true
    },
  }
}

const A = { vertex: 'va', fragment: 'fa' }
const B = { vertex: 'vb', fragment: 'fb' }
const frame = (): Promise<void> => Promise.resolve()

test('247：没有 KHR_parallel_shader_compile 时什么也不做（不建程序；之后 Pixi 照旧同步链接）', async () => {
  const f = fakeGl({ parallel: false })
  const r = await prelinkPrograms(f.gl, [A, B], { alive: () => true, nextFrame: frame })
  assert.deepEqual(r, { parallel: false, linked: 0 })
  assert.equal(f.programs.length, 0)
})

test('247：逐个链接，上一个完成之前不起下一个；只问完成状态，从不做会阻塞的同步查询；完成后删掉自己的程序对象', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 2 })
  const r = await prelinkPrograms(f.gl, [A, B], { alive: () => true, nextFrame: frame })
  assert.deepEqual(r, { parallel: true, linked: 2 })
  assert.deepEqual(
    f.calls.filter((c) => !c.startsWith('getExtension')),
    ['createProgram 0', 'link 0', 'poll 0', 'poll 0', 'poll 0', 'delete 0', 'createProgram 1', 'link 1', 'poll 1', 'poll 1', 'poll 1', 'delete 1'],
  )
  assert.deepEqual(f.programs[0]!.shaders, ['va', 'fa'], '源码原样交给 GL（与 Pixi 之后链接的源码逐字相同，才能命中程序缓存）')
})

test('247：链接完成后交给 adopt；收下的（返回真）不删，没收下的照删', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 1 })
  const adopted: unknown[] = []
  const r = await prelinkPrograms(
    f.gl,
    [
      { ...A, adopt: (p) => (adopted.push(p), true) },
      { ...B, adopt: () => false },
    ],
    { alive: () => true, nextFrame: frame },
  )
  assert.equal(r.linked, 2)
  assert.deepEqual(adopted, [f.programs[0]])
  assert.equal(f.programs[0]!.deleted, false, '收下的程序留着')
  assert.equal(f.programs[1]!.deleted, true)
})

test('247：没链完就停下（应用销毁）时不交出去', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 5 })
  let adopted = 0
  let alive = true
  await prelinkPrograms(f.gl, [{ ...A, adopt: () => (adopted++, true) }], {
    alive: () => alive,
    nextFrame: async () => {
      alive = false
    },
  })
  assert.equal(adopted, 0)
  assert.equal(f.programs[0]!.deleted, true)
})

test('247：同一份源码只链一次', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 0 })
  const r = await prelinkPrograms(f.gl, [A, { ...A }, B, A], { alive: () => true, nextFrame: frame })
  assert.equal(r.linked, 2)
  assert.equal(f.programs.length, 2)
})

test('247：alive() 变假（应用销毁）就停下，在途的程序对象照样删掉', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 5 })
  let alive = true
  let frames = 0
  const r = await prelinkPrograms(f.gl, [A, B], {
    alive: () => alive,
    nextFrame: async () => {
      if (++frames === 2) alive = false
    },
  })
  assert.equal(r.linked, 0)
  assert.equal(f.programs.length, 1, '不再起下一个')
  assert.equal(f.programs[0]!.deleted, true)
})

test('247：上下文丢了就停下', async () => {
  const f = fakeGl({ parallel: true, pollsPerProgram: 5 })
  let frames = 0
  const r = await prelinkPrograms(f.gl, [A, B], {
    alive: () => true,
    nextFrame: async () => {
      if (++frames === 1) f.loseContext()
    },
  })
  assert.equal(r.linked, 0)
  assert.equal(f.programs.length, 1)
})
