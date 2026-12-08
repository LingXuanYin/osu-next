import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createAgentJobList, formatElapsed, headlineJob, parseStoredJob, pruneJobs, signalsFromContent, stageFromSignals, type AgentJob } from './agentJobs.ts'

const job = (over: Partial<AgentJob> = {}): AgentJob => ({
  id: 't1',
  spaceId: 's',
  sessionId: 'x',
  songLabel: 'A - B',
  difficulty: 'hard',
  startedAt: 1000,
  stage: 'analyse',
  status: 'running',
  finishedAt: null,
  setId: null,
  canOpenChat: false,
  seen: false,
  ...over,
})

describe('stage parsing', () => {
  it('reads shell commands and tool inputs, ignoring text and thinking', () => {
    const signals = signalsFromContent([
      { type: 'text', text: 'I will run analyze.py now' },
      { type: 'thinking', thinking: 'chart.py pack later' },
      { type: 'shell_command', command: 'python skill/scripts/analyze.py music/a.mp3', rawText: '' },
      { type: 'tool_use', id: '1', name: 'write', input: { path: 'work/a/brief.md', content: 'x', n: 3 } },
      null,
    ])
    assert.deepEqual(signals, ['python skill/scripts/analyze.py music/a.mp3', 'work/a/brief.md', 'x'])
  })

  it('follows the skill steps forward and never goes back', () => {
    assert.equal(stageFromSignals([], 'upload'), 'upload')
    assert.equal(stageFromSignals(['bash .agents/skills/osu-chart-maker/scripts/setup.sh'], 'upload'), 'analyse')
    assert.equal(stageFromSignals(['python scripts/chart.py draft work/a/plan.txt'], 'analyse'), 'chart')
    assert.equal(stageFromSignals(['node scripts/validate.mjs work/a/chart.osu'], 'chart'), 'check')
    assert.equal(stageFromSignals(['python scripts/chart.py pack work/a/chart.osu a.mp3 charts/'], 'check'), 'pack')
    assert.equal(stageFromSignals(["cohub desktop open app --call importChart --data '{}'"], 'pack'), 'import')
    assert.equal(stageFromSignals(['python scripts/analyze.py again'], 'pack'), 'pack', 'a re-run of an early step does not move the stage back')
    assert.equal(stageFromSignals(['analyze.py', 'chart.py build x', 'validate.mjs'], 'upload'), 'check', 'the furthest step in one batch wins')
  })
})

describe('display', () => {
  it('formats elapsed time', () => {
    assert.equal(formatElapsed(0), '00:00')
    assert.equal(formatElapsed(134_900), '02:14')
    assert.equal(formatElapsed(3_725_000), '1:02:05')
    assert.equal(formatElapsed(-5), '00:00')
  })

  it('headlines the oldest running job with the running count, else the latest unseen result, else nothing', () => {
    assert.equal(headlineJob([]), null)
    const a = job({ id: 'a', startedAt: 5 })
    const b = job({ id: 'b', startedAt: 2 })
    assert.deepEqual(headlineJob([a, b]), { job: b, running: 2 })
    const done1 = job({ id: 'd1', status: 'done', finishedAt: 10 })
    const done2 = job({ id: 'd2', status: 'failed', finishedAt: 20 })
    assert.deepEqual(headlineJob([done1, done2]), { job: done2, running: 0 })
    assert.equal(headlineJob([{ ...done1, seen: true }]), null, 'seen results take no toolbar space')
  })
})

describe('stored jobs', () => {
  it('keeps valid fields and drops records missing ids', () => {
    const parsed = parseStoredJob({ ...job(), stage: 'bogus', status: 'weird', songLabel: 'x'.repeat(300), extra: 1 })
    assert.equal(parsed?.stage, 'analyse')
    assert.equal(parsed?.status, 'running')
    assert.equal(parsed?.songLabel.length, 200)
    assert.equal(parseStoredJob({ ...job(), id: '' }), null)
    assert.equal(parseStoredJob({ ...job(), startedAt: 'now' }), null)
    assert.equal(parseStoredJob('nope'), null)
  })

  it('prunes old jobs and keeps the newest ten', () => {
    const now = 100 * 60 * 60_000
    const old = job({ id: 'old', startedAt: 0, status: 'done', finishedAt: 1 })
    const many = Array.from({ length: 12 }, (_, i) => job({ id: `j${i}`, startedAt: now - i }))
    const kept = pruneJobs([old, ...many], now)
    assert.equal(kept.length, 10)
    assert.equal(kept[0]!.id, 'j0')
    assert.ok(!kept.some((j) => j.id === 'old'))
  })
})

describe('job list', () => {
  it('puts, updates, removes and persists each change', () => {
    const saved: number[] = []
    const list = createAgentJobList([], (jobs) => saved.push(jobs.length))
    let seen: readonly AgentJob[] = []
    const off = list.subscribe((jobs) => (seen = jobs))
    list.put(job({ id: 'a' }))
    list.put(job({ id: 'b' }))
    list.update('a', { stage: 'pack' })
    list.update('missing', { stage: 'pack' })
    assert.deepEqual(seen.map((j) => [j.id, j.stage]), [['b', 'analyse'], ['a', 'pack']])
    list.remove('b')
    off()
    assert.deepEqual(saved, [1, 2, 2, 1])
  })

  it('marks finished jobs seen, leaves running ones alone', () => {
    const list = createAgentJobList([job({ id: 'r' }), job({ id: 'd', status: 'done' })])
    list.markSeen()
    assert.deepEqual(list.get().map((j) => [j.id, j.seen]), [['r', false], ['d', true]])
  })
})
