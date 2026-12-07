// 「让 Agent 写谱」在 Cohub App 里的接线（只由 `neta.ts` 的 `startNetaChannel` 调用）：
//   · 入口：本地拖入 / 选取的音频（`hooks.ts` 的文件认领）、世界里拖入 / 打开的音频、选歌页难度菜单与点唱机的「让 Agent 重写谱面」；
//   · 流程：对话框 → `startAgentChart`（授权、上传、开对话）→ 「正在写」通知（点开看对话）→ `finishAgentChart`（等这一轮结束、导入新谱面）。
// 逻辑在 `netaAgent.ts`（有单测），这里只把 SDK、库、通知接上。
import type { createCohubClient } from '@neta-art/cohub'
import { t, currentLanguage } from '../i18n/index.ts'
import { NetaStrings } from '../i18n/strings/neta.ts'
import { getArchiveFile, loadOszEntries } from '../beatmap/osz.ts'
import { setSource } from '../roam/appRoamCache.ts'
import { dismiss, pushError, pushInfo, pushProgress } from '../shell/notifications.ts'
import { registerDifficultyAction, registerFileClaimer, registerNowPlayingAction, type ChannelFile } from './hooks.ts'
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
const TURN_TIMEOUT_MS = 45 * 60_000

export interface AgentRuntimeContext {
  readonly client: CohubClient
  readonly currentSpace: () => string | null
  readonly appRef: string | null
  readonly importFrom: NetaImport
  /** 世界内路径：agent 自己调 `importChart` 导入过的（那边已弹过通知）。 */
  readonly agentImported: ReadonlySet<string>
  readonly showImported: (notice: { setId: string | null; name: string }) => void
}

const stem = (name: string): string => name.replace(/[.][^.]+$/, '')

export function installAgentChart(ctx: AgentRuntimeContext): { offerSpaceAudio(spaceId: string, path: string): void } {
  const run = async (mode: 'new' | 'rewrite', songLabel: string, audio: AgentChartRequest['audio'], reference?: AgentChartRequest['reference']): Promise<void> => {
    const spaceId = ctx.currentSpace()
    if (!spaceId) return
    const choice = await openAgentChartDialog({ mode, songLabel })
    if (!choice) return
    const space = ctx.client.space(spaceId)
    let started: StartedAgentChart
    try {
      started = await startAgentChart(
        { audio, reference, songLabel, difficulty: choice.difficulty, instruction: choice.instruction, language: currentLanguage(), authorizeReason: t(NetaStrings.agentAuthorizeReason) },
        {
          appRef: ctx.appRef,
          now: () => Date.now(),
          authorize: async (scopes, reason) => (await ctx.client.auth.authorize({ target: { kind: 'space', spaceId }, scopes: [...scopes], reason })).status === 'granted',
          // 一次 multipart 请求，没有字节进度：给一张不定进度的卡（实测 25 MB 约 167 s），不可取消（请求取消不了）。
          upload: async (name, bytes, dir) => {
            const progressId = `neta-agent-upload-${Date.now()}`
            pushProgress(progressId, t(NetaStrings.agentUploading, { name, size: (bytes.byteLength / 1048576).toFixed(1) }), undefined, () => false)
            try {
              const res = await space.files.upload([new File([bytes], name)], dir)
              const entry = res.uploaded[0]
              if (!entry) throw new Error(`upload failed: ${res.errors[0]?.code ?? 'unknown'}`)
              return entry.path
            } finally {
              dismiss(progressId)
            }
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
      if (err instanceof AgentChartDeclined) return
      console.error('[neta] agent start', err)
      pushError(t(NetaStrings.agentStartFailed, { title: songLabel }))
      return
    }
    // 独立的 `/w/...` 页面上宿主不支持打开对话（S1 实测 `{handled:false, reason:'unsupported'}`）：那时通知不给点击动作，只说明在后台写、写好自动导入。
    const openChatNow = async (): Promise<boolean> => {
      try {
        const res = await ctx.client.navigation.open({ kind: 'session', spaceId, sessionId: started.sessionId, turnId: started.turnId })
        return res.handled
      } catch {
        return false
      }
    }
    const canOpenChat = await openChatNow()
    const openChat = canOpenChat ? (): void => void openChatNow() : undefined
    const workingId = canOpenChat
      ? pushInfo(t(NetaStrings.agentWorking, { title: songLabel }), { autoDismissMs: null, onActivate: openChat })
      : pushInfo(t(NetaStrings.agentWorkingBackground, { title: songLabel }), { autoDismissMs: null })
    try {
      const outcome = await finishAgentChart(started, {
        waitForTurn: async (sessionId, turnId) => {
          const deadline = Date.now() + TURN_TIMEOUT_MS
          for (;;) {
            try {
              const { turn } = await space.session(sessionId).turns.get(turnId)
              if (SETTLED.has(turn.status)) return turn.status
            } catch (err) {
              console.warn('[neta] turn poll', err)
            }
            if (Date.now() > deadline) return 'timeout'
            await new Promise((r) => setTimeout(r, POLL_MS))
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
          const result = await ctx.importFrom(spaceId, path, { quiet: true })
          return result.ok ? { setId: result.setId } : false
        },
      })
      dismiss(workingId)
      if (outcome.kind === 'imported') ctx.showImported({ setId: outcome.setId, name: outcome.path.split('/').pop() ?? outcome.path })
      else if (outcome.kind === 'no-chart') pushError(t(NetaStrings.agentNoChart, { title: songLabel }), { onActivate: openChat })
    } catch (err) {
      dismiss(workingId)
      console.error('[neta] agent finish', err)
      pushError(t(NetaStrings.agentNoChart, { title: songLabel }), { onActivate: openChat })
    }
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
  }
}
