/** 39l 修复轮 A2：SHA-256（sha256.ts）的单测。期望值是 NIST / FIPS 180-4 的字面量向量，不用被测代码算期望。 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sha256, sha256Hex, sha256HexPure } from './sha256.ts'

const EMPTY = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const ABC = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
const TWO_BLOCKS = '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
const MILLION_A = 'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0'

const bytesOf = (s: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(s)

test('sha256HexPure 与 NIST 向量一致（空串、abc、两块的消息、一百万个 a）', () => {
  assert.equal(sha256HexPure(bytesOf('')), EMPTY)
  assert.equal(sha256HexPure(bytesOf('abc')), ABC)
  assert.equal(sha256HexPure(bytesOf('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')), TWO_BLOCKS)
  assert.equal(sha256HexPure(bytesOf('a'.repeat(1000000))), MILLION_A)
})

test('sha256Hex（这个环境有 crypto.subtle，走它）与 NIST 向量一致', async () => {
  assert.ok(Reflect.get(globalThis.crypto, 'subtle'), '前提：这个环境里有 crypto.subtle')
  assert.equal(await sha256Hex(bytesOf('')), EMPTY)
  assert.equal(await sha256Hex(bytesOf('abc')), ABC)
})

test('没有 crypto.subtle（局域网 http）时 sha256Hex 退到纯 JS，结果仍是 NIST 向量，用完还原 globalThis.crypto', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  assert.ok(original, '前提：globalThis 上有 crypto 属性')
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true, writable: true })
  try {
    assert.equal(Reflect.get(globalThis.crypto, 'subtle'), undefined, '前提：此时 crypto.subtle 不存在')
    assert.equal(await sha256Hex(bytesOf('')), EMPTY)
    assert.equal(await sha256Hex(bytesOf('abc')), ABC)
    assert.equal(await sha256Hex(bytesOf('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')), TWO_BLOCKS)
  } finally {
    Object.defineProperty(globalThis, 'crypto', original)
  }
  assert.ok(Reflect.get(globalThis.crypto, 'subtle'), '还原后 crypto.subtle 又在了')
})

test('Uint8Array 输入只取视图自己的字节（byteOffset 与 length 有效）：纯 JS 与 crypto.subtle 两条路径都是', async () => {
  // 底层缓冲是 [ff 'a' 'b' 'c' ff]，视图只取中间的 'abc'。
  const view = new Uint8Array([0xff, 0x61, 0x62, 0x63, 0xff]).subarray(1, 4)
  assert.equal(sha256HexPure(view), ABC)
  assert.equal(await sha256Hex(view), ABC)
  const bytes = await sha256(view)
  assert.equal(bytes.length, 32)
})
