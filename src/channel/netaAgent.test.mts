import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { AgentChartDeclined, buildAgentPrompt, finishAgentChart, newChartsSince, startAgentChart, type AgentChartDeps, type FinishAgentChartDeps } from './netaAgent.ts'

describe('buildAgentPrompt', () => {
  const base = { audioPath: 'music/a.mp3', referencePath: null, songLabel: 'A - B', difficulty: 'hard' as const, instruction: '', language: 'zh' as const, appRef: 'app-1' }

  it('names the skill, the audio, the difficulty and how to hand the chart back', () => {
    const text = buildAgentPrompt(base)
    assert.match(text, /osu-chart-maker skill/)
    assert.match(text, /skills add @ncyg191125\/osu-chart-maker/)
    assert.match(text, /Audio: music\/a\.mp3/)
    assert.match(text, /Difficulty: Hard/)
    assert.match(text, /cohub desktop open app-1 --call importChart/)
    assert.match(text, /"source":"agent"/)
    assert.match(text, /Reply to the player in Chinese/)
    assert.match(text, /no extra request/)
  })

  it('quotes the instruction verbatim and marks a rewrite', () => {
    const text = buildAgentPrompt({ ...base, instruction: '  多一点跳，副歌用滑条  ', referencePath: 'work/x/old.osu', language: 'en' })
    assert.match(text, /«多一点跳，副歌用滑条»/)
    assert.match(text, /This is a rewrite.*work\/x\/old\.osu/)
    assert.match(text, /Reply to the player in English/)
  })

  it('leaves out the import call when the app reference is unknown', () => {
    assert.doesNotMatch(buildAgentPrompt({ ...base, appRef: null }), /desktop open/)
  })
})

function fakeDeps(over: Partial<AgentChartDeps> = {}) {
  const calls: string[] = []
  const deps: AgentChartDeps = {
    appRef: 'app-1',
    now: () => 1000,
    authorize: async (scopes) => {
      calls.push(`authorize ${scopes.join(',')}`)
      return true
    },
    upload: async (name, bytes, dir) => {
      calls.push(`upload ${name} ${bytes.byteLength} ${dir}`)
      return `${dir}/${name}`
    },
    writeText: async (path) => {
      calls.push(`write ${path}`)
    },
    prompt: async (title, text) => {
      calls.push(`prompt ${title} | ${text.split('\n').find((l) => l.startsWith('- Audio'))}`)
      return { sessionId: 's1', turnId: 't1' }
    },
    ...over,
  }
  return { deps, calls }
}

describe('startAgentChart', () => {
  it('uploads a local file into a per-run work dir, then prompts with its path', async () => {
    const { deps, calls } = fakeDeps()
    const started = await startAgentChart(
      { audio: { kind: 'local', file: { name: 'a b.mp3', arrayBuffer: async () => new ArrayBuffer(5) } }, songLabel: 'A / B', difficulty: 'hard', instruction: '', language: 'zh', authorizeReason: 'r' },
      deps,
    )
    assert.deepEqual(started, { sessionId: 's1', turnId: 't1', startedAt: 1000, workDir: 'work/agent-chart/A-B-1000' })
    assert.deepEqual(calls, [
      'authorize file.edit,session.prompt.fullaccess,session.view',
      'upload a b.mp3 5 work/agent-chart/A-B-1000',
      'prompt osu!next chart: A / B | - Audio: work/agent-chart/A-B-1000/a b.mp3',
    ])
  })

  it('uses a world file in place and writes the reference chart for a rewrite', async () => {
    const { deps, calls } = fakeDeps()
    await startAgentChart(
      { audio: { kind: 'space', path: 'music/x.ogg' }, reference: { name: 'X [Hard].osu', text: 'osu file format v14' }, songLabel: 'X', difficulty: 'normal', instruction: 'slower', language: 'en', authorizeReason: 'r' },
      deps,
    )
    assert.deepEqual(calls.slice(1), ['write work/agent-chart/X-1000/X-Hard.osu', 'prompt osu!next chart: X | - Audio: music/x.ogg'])
  })

  it('stops before touching the world when the player declines', async () => {
    const { deps, calls } = fakeDeps({ authorize: async () => false })
    await assert.rejects(
      startAgentChart({ audio: { kind: 'space', path: 'm.mp3' }, songLabel: 'm', difficulty: 'easy', instruction: '', language: 'zh', authorizeReason: 'r' }, deps),
      AgentChartDeclined,
    )
    assert.deepEqual(calls, [])
  })
})

describe('newChartsSince', () => {
  it('keeps only .osz written after the start (2 s clock slack), newest first', () => {
    assert.deepEqual(
      newChartsSince(
        [
          { path: 'charts/old.osz', mtimeMs: 500 },
          { path: 'charts/a.osz', mtimeMs: 9000 },
          { path: 'charts/b.osz', mtimeMs: 12000 },
          { path: 'charts/notes.txt', mtimeMs: 12000 },
          { path: 'charts/edge.osz', mtimeMs: 8500 },
        ],
        10000,
      ),
      ['charts/b.osz', 'charts/a.osz', 'charts/edge.osz'],
    )
  })
})

describe('finishAgentChart', () => {
  const started = { sessionId: 's1', turnId: 't1', startedAt: 10000, workDir: 'w' }
  const charts = [
    { path: 'charts/old.osz', mtimeMs: 100 },
    { path: 'charts/new.osz', mtimeMs: 20000 },
  ]
  const deps = (over: Partial<FinishAgentChartDeps> = {}): FinishAgentChartDeps => ({
    waitForTurn: async () => 'completed',
    listCharts: async () => charts,
    importedByAgent: () => false,
    importChart: async () => ({ setId: 'set-9' }),
    ...over,
  })

  it('imports the chart written during this turn', async () => {
    const imported: string[] = []
    const outcome = await finishAgentChart(started, deps({ importChart: async (p) => (imported.push(p), { setId: 'set-9' }) }))
    assert.deepEqual(outcome, { kind: 'imported', path: 'charts/new.osz', setId: 'set-9' })
    assert.deepEqual(imported, ['charts/new.osz'])
  })

  it('does not import twice when the agent already called importChart', async () => {
    let calls = 0
    const outcome = await finishAgentChart(started, deps({ importedByAgent: (p) => p === 'charts/new.osz', importChart: async () => (calls++, { setId: null }) }))
    assert.deepEqual(outcome, { kind: 'already-imported', path: 'charts/new.osz' })
    assert.equal(calls, 0)
  })

  it('reports no chart, with the turn status, when nothing new was written or the import failed', async () => {
    assert.deepEqual(await finishAgentChart(started, deps({ waitForTurn: async () => 'failed', listCharts: async () => [charts[0]!] })), { kind: 'no-chart', status: 'failed' })
    assert.deepEqual(await finishAgentChart(started, deps({ importChart: async () => false })), { kind: 'no-chart', status: 'completed' })
  })
})
