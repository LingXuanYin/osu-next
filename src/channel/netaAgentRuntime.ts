// 「让 Agent 写谱」在 Cohub App 里的接线（只由 `neta.ts` 的 `startNetaChannel` 调用）：
//   · 入口：本地拖入 / 选取的音频（`hooks.ts` 的文件认领）、世界里拖入 / 打开的音频、选歌页难度菜单与点唱机的「让 Agent 重写谱面」；
//   · 流程：对话框 → `startAgentChart`（授权、上传、开对话）→ `finishAgentChart`（等这一轮结束、导入新谱面）；
//   · 进度：任务表（`agentJobs.ts`）落 IndexedDB，刷新后接着轮询；顶栏进度块（`AgentJobsToolbar.svelte`）读它。
//     阶段从这一轮的流快照里 agent 跑过的命令推出（每 20 秒一次），通知只在开始与结束各出一次。
// 逻辑在 `netaAgent.ts` / `agentJobs.ts`（有单测），这里只把 SDK、库、通知接上。
import type { createCohubClient } from '@neta-art/cohub'
import { t, currentLanguage } from '../i18n/index.ts'
import { NetaStrings } from '../i18n/strings/neta.ts'
import { getArchiveFile, loadOszEntries } from '../beatmap/osz.ts'
import { setSource } from '../roam/appRoamCache.ts'
import { derived, writable } from 'svelte/store'
import { createIdbStore } from '../storage/kvStore.ts'
import { pushError, pushInfo } from '../shell/notifications.ts'
import { registerDifficultyAction, registerFileClaimer, registerNowPlayingAction, registerToolbarItem, type ChannelFile } from './hooks.ts'
import { createAgentJobList, parseStoredJob, pruneJobs, signalsFromContent, stageFromSignals, type AgentJob } from './agentJobs.ts'
import { agentJobsToolbarItem, type AgentJobsPanelState } from './agentJobsToolbar.ts'
import { openAgentChartDialog } from './agentChartDialog.ts'
import { AgentChartDeclined, finishAgentChart, startAgentChart, type AgentChartRequest, type StartedAgentChart } from './netaAgent.ts'
import type { NetaImport } from './neta.ts'

type CohubClient = ReturnType<typeof createCohubClient>

export const AUDIO_EXTENSIONS = ['.mp3', '.ogg', '.wav', '.flac', '.m4a', '.opus'] as const

export function isAudioName(name: string): boolean {
  const lower = name.toLowerCase()
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

const SETTLED = new Set(['completed', 'failed', 'interrupted', 'cancelled', 'merged'])
const POLL_MS = 10_000
/** 流快照带着这一轮全部中间消息，比 `turns.get` 重得多：隔一次轮询才拉一次。 */
const SNAPSHOT_MS = 20_000
const TURN_TIMEOUT_MS = 45 * 60_000

/** 任务表落在自己的库里（整表一条记录）。名字钉在 `storage/storageNames.test.mts`。 */
const jobStore = createIdbStore<unknown>('osu-web-neta-agent-jobs', 'jobs')
const JOB_LIST_KEY = 'list'

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

function newJob(fields: Pick<AgentJob, 'id' | 'spaceId' | 'sessionId' | 'songLabel' | 'difficulty' | 'stage'> & Partial<AgentJob>): AgentJob {
  return { startedAt: Date.now(), status: 'running', finishedAt: null, setId: null, canOpenChat: false, seen: false, ...fields }
}

export interface AgentRuntimeContext {
  readonly client: CohubClient
  readonly currentSpace: () => string | null
  readonly appRef: string | null
  readonly importFrom: NetaImport
  /** 世界内路径：agent 自己调 `importChart` 导入过的（那边已弹过通知）。 */
  readonly agentImported: ReadonlySet<string>
  readonly showImported: (notice: { setId: string | null; name: string }) => void
  /** 跳到选歌页并选中这一集。 */
  readonly presentSet: (setId: string) => void
}

export interface AgentChartRuntime {
  offerSpaceAudio(spaceId: string, path: string): void
  /** agent 自己调 `importChart` 导入了一张：记到这个世界里最早开始、还没进库的那个任务上。 */
  noteAgentImport(spaceId: string, setId: string | null): void
}

const stem = (name: string): string => name.replace(/[.][^.]+$/, '')

export function installAgentChart(ctx: AgentRuntimeContext): AgentChartRuntime {
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  const jobs = createAgentJobList([], (list) => {
    if (persistTimer !== null) clearTimeout(persistTimer)
    persistTimer = setTimeout(() => {
      persistTimer = null
      // 上传中的任务（还没有对话）刷新后接不上，不落盘。
      jobStore.set(JOB_LIST_KEY, list.filter((j) => j.sessionId !== '')).catch((err: unknown) => console.warn('[neta] save agent jobs', err))
    }, 300)
  })
  const panel = writable<AgentJobsPanelState>('closed')

  const openChat = async (spaceId: string, sessionId: string, turnId: string): Promise<boolean> => {
    try {
      return (await ctx.client.navigation.open({ kind: 'session', spaceId, sessionId, turnId })).handled
    } catch {
      return false
    }
  }

  /** 轮询这一轮直到结束（刷新后接着来：截止时间从任务开始算），顺带更新阶段；结束后找新谱面导入。 */
  const track = async (job: AgentJob): Promise<void> => {
    const space = ctx.client.space(job.spaceId)
    const session = space.session(job.sessionId)
    let lastSnapshot = 0
    let snapshotOk = true
    let measured = false
    const refreshStage = async (): Promise<void> => {
      const { snapshot } = await session.turns.streamSnapshot()
      if (!measured) {
        measured = true
        console.info('[neta] stream snapshot size', JSON.stringify(snapshot).length)
      }
      // 没在流的会话快照为 null（这一轮已经结束或还没开始）。
      if (snapshot === null || (snapshot.turnId !== null && snapshot.turnId !== job.id)) return
      const signals = [...snapshot.intermediateMessages.flatMap((m) => signalsFromContent(m.content)), ...signalsFromContent(snapshot.current.content)]
      const current = jobs.get().find((j) => j.id === job.id)
      if (!current || current.status !== 'running') return
      const next = stageFromSignals(signals, current.stage)
      if (next !== current.stage) jobs.update(job.id, { stage: next })
    }
    const fail = (): void => {
      jobs.update(job.id, { status: 'failed', finishedAt: Date.now() })
      pushError(t(NetaStrings.agentNoChart, { title: job.songLabel }), job.canOpenChat ? { onActivate: () => void openChat(job.spaceId, job.sessionId, job.id) } : undefined)
    }
    try {
      const outcome = await finishAgentChart(
        { sessionId: job.sessionId, turnId: job.id, startedAt: job.startedAt, workDir: '' },
        {
          waitForTurn: async (sessionId, turnId) => {
            const deadline = job.startedAt + TURN_TIMEOUT_MS
            for (;;) {
              try {
                const { turn } = await space.session(sessionId).turns.get(turnId)
                if (SETTLED.has(turn.status)) return turn.status
              } catch (err) {
                console.warn('[neta] turn poll', err)
              }
              if (snapshotOk && Date.now() - lastSnapshot >= SNAPSHOT_MS) {
                lastSnapshot = Date.now()
                try {
                  await refreshStage()
                } catch (err) {
                  // 拿不到就只显示已用时，不再拉。
                  snapshotOk = false
                  console.warn('[neta] stream snapshot', err)
                }
              }
              if (Date.now() > deadline) return 'timeout'
              await sleep(POLL_MS)
            }
          },
          listCharts: async () => {
            try {
              return (await space.files.list('charts')).entries.filter((e) => e.type === 'file').map((e) => ({ path: e.path, mtimeMs: e.mtimeMs }))
            } catch {
              return []
            }
          },
          importedByAgent: (path) => ctx.agentImported.has(path),
          importChart: async (path) => {
            jobs.update(job.id, { stage: 'import' })
            const result = await ctx.importFrom(job.spaceId, path, { quiet: true })
            return result.ok ? { setId: result.setId } : false
          },
        },
      )
      if (outcome.kind === 'no-chart') return fail()
      const setId = outcome.kind === 'imported' ? outcome.setId : (jobs.get().find((j) => j.id === job.id)?.setId ?? null)
      jobs.update(job.id, { status: 'done', stage: 'import', setId, finishedAt: Date.now() })
      if (outcome.kind === 'imported') ctx.showImported({ setId: outcome.setId, name: outcome.path.split('/').pop() ?? outcome.path })
    } catch (err) {
      console.error('[neta] agent finish', err)
      fail()
    }
  }

  const visibleJobs = derived(jobs, (list) => list.filter((j) => j.spaceId === ctx.currentSpace()))
  registerToolbarItem(
    agentJobsToolbarItem({
      jobs: visibleJobs,
      panel,
      openChat: (job) => void openChat(job.spaceId, job.sessionId, job.id),
      openInSongSelect: (job) => {
        if (job.setId !== null) ctx.presentSet(job.setId)
      },
      remove: (job) => jobs.remove(job.id),
      markSeen: () => jobs.markSeen(),
    }),
  )

  // 刷新 / 重开之前没结束的任务：读回来，这个世界的接着轮询。
  void (async () => {
    let stored: unknown
    try {
      stored = await jobStore.get(JOB_LIST_KEY)
    } catch (err) {
      console.warn('[neta] load agent jobs', err)
      return
    }
    const loaded = pruneJobs((Array.isArray(stored) ? stored : []).map(parseStoredJob).filter((j): j is AgentJob => j !== null), Date.now())
    for (const job of loaded) {
      if (jobs.get().some((j) => j.id === job.id)) continue
      jobs.put(job)
      if (job.status === 'running' && job.spaceId === ctx.currentSpace()) void track(job)
    }
  })()

  const run = async (mode: 'new' | 'rewrite', songLabel: string, audio: AgentChartRequest['audio'], reference?: AgentChartRequest['reference']): Promise<void> => {
    const spaceId = ctx.currentSpace()
    if (!spaceId) return
    const choice = await openAgentChartDialog({ mode, songLabel })
    if (!choice) return
    const space = ctx.client.space(spaceId)
    const uploadJobId = `upload-${Date.now()}`
    let started: StartedAgentChart
    try {
      started = await startAgentChart(
        { audio, reference, songLabel, difficulty: choice.difficulty, instruction: choice.instruction, language: currentLanguage(), authorizeReason: t(NetaStrings.agentAuthorizeReason) },
        {
          appRef: ctx.appRef,
          now: () => Date.now(),
          authorize: async (scopes, reason) => (await ctx.client.auth.authorize({ target: { kind: 'space', spaceId }, scopes: [...scopes], reason })).status === 'granted',
          // 一次 multipart 请求，没有字节进度（实测 25 MB 约 167 s）：顶栏先放一个「上传中」的任务。
          upload: async (name, bytes, dir) => {
            jobs.put(newJob({ id: uploadJobId, spaceId, sessionId: '', songLabel, difficulty: choice.difficulty, stage: 'upload' }))
            panel.set('peek')
            const res = await space.files.upload([new File([bytes], name)], dir)
            const entry = res.uploaded[0]
            if (!entry) throw new Error(`upload failed: ${res.errors[0]?.code ?? 'unknown'}`)
            return entry.path
          },
          writeText: async (path, text) => {
            await space.files.write({ path, content: text, encoding: 'utf-8' })
          },
          prompt: async (title, text) => {
            const res = await space.prompt({ content: [{ type: 'text', text }], title, accessMode: 'full_access' })
            if (!('session' in res) || !res.session || !res.turn) throw new Error('prompt did not start a turn')
            return { sessionId: res.session.id, turnId: res.turn.id }
          },
        },
      )
    } catch (err) {
      jobs.remove(uploadJobId)
      if (err instanceof AgentChartDeclined) return
      console.error('[neta] agent start', err)
      pushError(t(NetaStrings.agentStartFailed, { title: songLabel }))
      return
    }
    jobs.remove(uploadJobId)
    // 独立的 `/w/...` 页面上宿主不支持打开对话（S1 实测 `{handled:false, reason:'unsupported'}`）：那时不给打开对话的动作。
    const canOpenChat = await openChat(spaceId, started.sessionId, started.turnId)
    const job = newJob({ id: started.turnId, spaceId, sessionId: started.sessionId, songLabel, difficulty: choice.difficulty, stage: 'analyse', startedAt: started.startedAt, canOpenChat })
    jobs.put(job)
    panel.set('peek')
    if (canOpenChat) pushInfo(t(NetaStrings.agentWorking, { title: songLabel }), { onActivate: () => void openChat(spaceId, started.sessionId, started.turnId) })
    else pushInfo(t(NetaStrings.agentWorkingBackground, { title: songLabel }))
    await track(job)
  }

  /** 曲库或漫游缓存里一集的音频（和点名的那份难度）：重写用。 */
  const rewriteFromLibrary = async (setId: string, difficultyFilename: string | null): Promise<void> => {
    const meta = await setSource.metaOf(setId)
    const diff = meta?.sets.find((d) => d.difficultyFilename === difficultyFilename) ?? meta?.sets[0]
    if (!diff) return
    const raw = await setSource.rawOf(setId)
    const archive = raw ? await loadOszEntries(raw.data, difficultyFilename ? [diff.audioFilename, diff.difficultyFilename] : [diff.audioFilename]) : null
    const audio = archive ? getArchiveFile(archive, diff.audioFilename) : undefined
    if (!archive || !audio) {
      pushError(t(NetaStrings.agentNoAudio))
      return
    }
    const osu = difficultyFilename ? getArchiveFile(archive, diff.difficultyFilename) : undefined
    const songLabel = diff.artist ? `${diff.artist} - ${diff.title}` : diff.title
    const audioName = diff.audioFilename.split('/').pop() ?? diff.audioFilename
    const bytes = audio.slice().buffer as ArrayBuffer
    await run(
      'rewrite',
      songLabel,
      { kind: 'local', file: { name: audioName, arrayBuffer: async () => bytes } },
      osu ? { name: diff.difficultyFilename, text: new TextDecoder().decode(osu) } : undefined,
    )
  }

  registerFileClaimer({
    accept: AUDIO_EXTENSIONS,
    claim: (files: readonly ChannelFile[]) => {
      const audio = files.filter((f) => isAudioName(f.name))
      const first = audio[0]
      if (first) void run('new', stem(first.name), { kind: 'local', file: first })
      return audio
    },
  })
  registerDifficultyAction({
    id: 'neta-agent-rewrite',
    label: t(NetaStrings.rewriteAction),
    run: ({ setId, difficultyFilename }) => void rewriteFromLibrary(setId, difficultyFilename),
  })
  registerNowPlayingAction({
    id: 'neta-agent-rewrite',
    label: t(NetaStrings.rewriteAction),
    run: ({ setId }) => void rewriteFromLibrary(setId, null),
  })

  return {
    offerSpaceAudio: (spaceId, path) => {
      if (spaceId !== ctx.currentSpace()) return
      const name = path.split(/[\\/]/).pop() ?? path
      void run('new', stem(name), { kind: 'space', path })
    },
    noteAgentImport: (spaceId, setId) => {
      const waiting = jobs.get().filter((j) => j.spaceId === spaceId && j.status === 'running' && j.setId === null)
      const oldest = waiting.reduce<AgentJob | null>((a, b) => (a === null || b.startedAt < a.startedAt ? b : a), null)
      if (oldest) jobs.update(oldest.id, { setId, stage: 'import' })
    },
  }
}
