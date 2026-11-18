// tools/local/gpu-adapter.mjs 的单测。不起浏览器：探测子进程用 probeArgv 换成桩，缓存文件与临时目录指进 .tmp 下自己的子目录。
// 跑法（tools/local/README.md「临时文件不出工作区」）：
//   TEMP=<仓库>/.tmp/<槽位>-tmp TMP=… TMPDIR=… node --test tools/local/gpu-adapter.test.mjs
// tools/ 不在 npm run check 的单测范围内（check 只跑 src/**/*.test.mts），这份要手动跑。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { HANDOFF_ENV, adapterLine, discreteAdapterArgsSync } from './gpu-adapter.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const LUID = '0,86649'
const ARG = `--use-adapter-luid=${LUID}`

// 桩探测的写法：用 fs.writeSync 同步写 stdout（与真探测一致；异步写在被结束的进程里可能丢）。
const PRINT_LUID_AND_EXIT = ['-e', `require('fs').writeSync(1, '${LUID}\\n')`]
// 207 的现场：LUID 已经在 stdout 里，进程却不退出，直到父进程的超时把它结束。
const PRINT_LUID_THEN_HANG = ['-e', `require('fs').writeSync(1, '${LUID}\\n'); setInterval(() => {}, 1 << 30)`]
// LUID 已经在 stdout 里，但子进程以非零码退出（关浏览器途中出错之类）。
const PRINT_LUID_THEN_FAIL = ['-e', `require('fs').writeSync(1, '${LUID}\\n'); process.exit(3)`]
const EXIT_WITHOUT_LUID = ['-e', `process.stderr.write('[gpu-adapter] 探测没读到独显\\n')`]
const EXIT_FAILURE = ['-e', 'process.exit(1)']

/**
 * 每个用例一个干净的沙盒（缓存文件与探测的临时目录都在里面），用完即删。
 * 交接环境变量先拿掉：单测走的是探测与缓存，不能被外面的运行环境短路。
 */
function inSandbox(fn) {
  mkdirSync(join(ROOT, '.tmp'), { recursive: true })
  const dir = mkdtempSync(join(ROOT, '.tmp', 'gpu-adapter-test-'))
  const saved = process.env[HANDOFF_ENV]
  delete process.env[HANDOFF_ENV]
  try {
    return fn({ dir, cacheFile: join(dir, 'cache.json') })
  } finally {
    if (saved !== undefined) process.env[HANDOFF_ENV] = saved
    rmSync(dir, { recursive: true, force: true })
  }
}

test('子进程打出 LUID 后被超时结束：仍采用独显 LUID，并写缓存', () => {
  inSandbox(({ dir, cacheFile }) => {
    // 超时取 5 s：要留够桩子进程启动、写出 LUID 的时间（负载下 Node 启动可能要一两秒），超时本身是测试的一部分，不是靠它快。
    const args = discreteAdapterArgsSync({ probeArgv: PRINT_LUID_THEN_HANG, timeoutMs: 5_000, cacheFile, tempDir: dir })
    assert.deepEqual(args, [ARG])
    assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).luid, LUID)
  })
})

test('子进程打出 LUID 后以非零码退出：仍采用独显 LUID，并写缓存', () => {
  inSandbox(({ dir, cacheFile }) => {
    const args = discreteAdapterArgsSync({ probeArgv: PRINT_LUID_THEN_FAIL, cacheFile, tempDir: dir })
    assert.deepEqual(args, [ARG])
    assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).luid, LUID)
  })
})

test('子进程打出 LUID 并正常退出：采用，并写缓存', () => {
  inSandbox(({ dir, cacheFile }) => {
    const args = discreteAdapterArgsSync({ probeArgv: PRINT_LUID_AND_EXIT, cacheFile, tempDir: dir })
    assert.deepEqual(args, [ARG])
    assert.equal(JSON.parse(readFileSync(cacheFile, 'utf8')).luid, LUID)
  })
})

test('探测没读到独显（正常退出、stdout 为空）：不带参数，不写缓存', () => {
  inSandbox(({ dir, cacheFile }) => {
    assert.deepEqual(discreteAdapterArgsSync({ probeArgv: EXIT_WITHOUT_LUID, cacheFile, tempDir: dir }), [])
    assert.equal(existsSync(cacheFile), false)
  })
})

test('探测子进程失败退出（exit 1，没有 LUID）：不带参数，不写缓存', () => {
  inSandbox(({ dir, cacheFile }) => {
    assert.deepEqual(discreteAdapterArgsSync({ probeArgv: EXIT_FAILURE, cacheFile, tempDir: dir }), [])
    assert.equal(existsSync(cacheFile), false)
  })
})

test('缓存里已有本次开机的 LUID：直接用，不再探测', () => {
  inSandbox(({ dir, cacheFile }) => {
    assert.deepEqual(discreteAdapterArgsSync({ probeArgv: PRINT_LUID_AND_EXIT, cacheFile, tempDir: dir }), [ARG])
    // 第二次的探测桩一定失败：拿到 LUID 说明走的是缓存。
    assert.deepEqual(discreteAdapterArgsSync({ probeArgv: EXIT_FAILURE, cacheFile, tempDir: dir }), [ARG])
  })
})

test('父进程已交接结果（HANDOFF_ENV）：直接用，不探测、不写缓存；空串就是没有独显', () => {
  inSandbox(({ cacheFile }) => {
    process.env[HANDOFF_ENV] = LUID
    try {
      assert.deepEqual(discreteAdapterArgsSync({ probeArgv: EXIT_FAILURE, cacheFile }), [ARG])
      process.env[HANDOFF_ENV] = ''
      assert.deepEqual(discreteAdapterArgsSync({ probeArgv: PRINT_LUID_AND_EXIT, cacheFile }), [])
      assert.equal(existsSync(cacheFile), false)
    } finally {
      delete process.env[HANDOFF_ENV]
    }
  })
})

test('HANDOFF_ENV 不是 LUID：报错，不静默退回探测', () => {
  inSandbox(() => {
    process.env[HANDOFF_ENV] = 'not-a-luid'
    try {
      assert.throws(() => discreteAdapterArgsSync(), /不是 LUID/)
    } finally {
      delete process.env[HANDOFF_ENV]
    }
  })
})

test('运行开头的说明：找到独显写 LUID；没用上独显是醒目的警告，写明读数不是独显读数', () => {
  assert.equal(adapterLine(LUID, '本次探测，已写缓存'), `[gpu-adapter] 本次用独显 LUID=${LUID}（本次探测，已写缓存）`)
  const warn = adapterLine('', '探测失败（status=null signal=SIGTERM error=ETIMEDOUT），未写缓存')
  assert.match(warn, /^\[gpu-adapter\] !!! /)
  assert.match(warn, /默认适配器/)
  assert.match(warn, /不是独显读数/)
})
