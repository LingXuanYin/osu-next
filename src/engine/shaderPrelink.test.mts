/**
 * 247：WebGL 程序先全部发出去编译、链接，再逐个收（查链接结果、交给 adopt）。接缝是 `issuePrograms(gl, sources)` 与它返回的 `collect(alive)`；GL 用假的，只记调用。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { issuePrograms } from './shaderPrelink.ts'

const COMPLETION_STATUS_KHR = 0x91b1

interface FakeProgram {
  id: number
  shaders: string[]
  linked: boolean
  deleted: boolean
}

function fakeGl(opts: { parallel: boolean }) {
  const calls: string[] = []
  const programs: FakeProgram[] = []
  const shaderSource = new Map<object, string>()
  let lost = false
  let deletedShaders = 0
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
      return { type }
    },
    shaderSource(s: object, src: string) {
      shaderSource.set(s, src)
    },
    compileShader() {},
    createProgram() {
      const p: FakeProgram = { id: programs.length, shaders: [], linked: false, deleted: false }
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
    // 任何查询都要往 GPU 进程跑一趟、等它答（它正忙着编别的程序时主线程就跟着停），发出去的阶段一次也不该有。
    getProgramParameter(p: FakeProgram) {
      calls.push(`QUERY ${p.id}`)
      return true
    },
    getShaderParameter() {
      calls.push('QUERY shader')
      return true
    },
    deleteShader() {
      deletedShaders++
    },
    deleteProgram(p: FakeProgram) {
      p.deleted = true
      calls.push(`delete ${p.id}`)
    },
  }
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    calls,
    programs,
    deletedShaders: () => deletedShaders,
    loseContext: () => {
      lost = true
    },
  }
}

const A = { vertex: 'va', fragment: 'fa' }
const B = { vertex: 'vb', fragment: 'fb' }
const alive = (): boolean => true

test('247：没有 KHR_parallel_shader_compile 也照样发、照样收（只是驱动不并行编；启动期挂载之前做，不在乎同步等）', () => {
  const f = fakeGl({ parallel: false })
  const pending = issuePrograms(f.gl, [{ ...A, adopt: () => true }, B])
  assert.equal(pending.parallel, false)
  assert.equal(pending.issued, 2)
  assert.equal(pending.collect(alive), 1)
})

test('247：有 KHR_parallel_shader_compile 时先打开它（全部发完再收，驱动可以并行编）', () => {
  const f = fakeGl({ parallel: true })
  const pending = issuePrograms(f.gl, [A])
  assert.equal(pending.parallel, true)
  assert.equal(f.calls[0], 'getExtension KHR_parallel_shader_compile')
})

test('247：发出去的阶段只编译、链接，一次查询也不做；同一份源码只发一次；源码原样交给 GL', () => {
  const f = fakeGl({ parallel: true })
  const pending = issuePrograms(f.gl, [A, { ...A }, B, A])
  assert.equal(pending.issued, 2)
  assert.deepEqual(
    f.calls.filter((c) => !c.startsWith('getExtension')),
    ['createProgram 0', 'link 0', 'createProgram 1', 'link 1'],
  )
  assert.deepEqual(f.programs[0]!.shaders, ['va', 'fa'], '与 Pixi 之后取用的源码逐字相同')
})

test('247：收的时候逐个交给 adopt；收下的（返回真）留着，没收下的删掉；着色器对象都删；只收一次', () => {
  const f = fakeGl({ parallel: true })
  const adopted: unknown[] = []
  const pending = issuePrograms(f.gl, [
    { ...A, adopt: (p) => (adopted.push(p), true) },
    { ...B, adopt: () => false },
  ])
  assert.equal(pending.collect(alive), 1)
  assert.deepEqual(adopted, [f.programs[0]])
  assert.equal(f.programs[0]!.deleted, false, '收下的程序留着')
  assert.equal(f.programs[1]!.deleted, true)
  assert.equal(f.deletedShaders(), 4)
  assert.equal(pending.collect(alive), 0, '第二次收什么也不做')
  assert.equal(adopted.length, 1)
})

test('247：adopt 抛错时删掉这一个，其余照收', () => {
  const f = fakeGl({ parallel: true })
  let second = 0
  const pending = issuePrograms(f.gl, [
    {
      ...A,
      adopt: () => {
        throw new Error('boom')
      },
    },
    { ...B, adopt: () => (second++, true) },
  ])
  assert.equal(pending.collect(alive), 1)
  assert.equal(second, 1)
  assert.equal(f.programs[0]!.deleted, true)
})

test('247：收的时候应用已销毁：不交给 adopt，程序对象删掉', () => {
  const f = fakeGl({ parallel: true })
  let adopted = 0
  const pending = issuePrograms(f.gl, [{ ...A, adopt: () => (adopted++, true) }])
  assert.equal(pending.collect(() => false), 0)
  assert.equal(adopted, 0)
  assert.equal(f.programs[0]!.deleted, true)
})

test('247：收的时候上下文丢了：不交给 adopt，也不再调 GL', () => {
  const f = fakeGl({ parallel: true })
  let adopted = 0
  const pending = issuePrograms(f.gl, [{ ...A, adopt: () => (adopted++, true) }])
  f.loseContext()
  const before = f.calls.length
  assert.equal(pending.collect(alive), 0)
  assert.equal(adopted, 0)
  assert.equal(f.calls.length, before)
})
