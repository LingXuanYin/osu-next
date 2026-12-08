// Neta Studio / Cohub App（`channel/neta`）：本站作为 Cohub App 发布在 `works.cohub.live/w/<space>/suwebo/`。
// 只在这个主机名上多做一件事：把 Cohub 世界（Space）里的谱面文件交给现有的导入流程，三个入口：
//   1. 文件打开：在 Cohub 里打开一个 `.osz` / `.osk`（点击、链接、`cohub desktop open`），宿主经 `onLaunch` 交来 { spaceId, path }；
//   2. 拖入：把世界里的文件拖到本站窗口上（`onDrop`）；
//   3. 调用：世界里的 agent 做完谱面后 `cohub desktop open <app> --call importChart --data '{"path":"charts/x.osz","source":"agent"}'`；
//      带 `source: "agent"` 时导入后弹「Agent 写的谱面」特殊通知（可带 `summary: {version, stars, note}`）。
// 文件字节经 SDK 取直链后直接读（见 `readSpaceFile`），之后与玩家自己拖入的 `.osz` 走同一条导入路径（`appImportFlow.importPickedFiles`）：
// 导入器本来就按不可信的社区文件处理，这里不给世界里来的文件任何额外信任，也不做别的事。
// 其余主机名上这个模块不加载（`main.ts` 动态导入），SDK 不进主包。
import type { ImportSourceFile } from '../storage/importFlow.ts'
import { t } from '../i18n/index.ts'
import { NetaStrings } from '../i18n/strings/neta.ts'

export const COHUB_APP_HOST = 'works.cohub.live'

/** 当前页面是否跑在 Cohub 的 App 宿主上（Neta Studio 与 Cohub 共用这个主机名）。 */
export function isCohubApp(hostname: string = location.hostname): boolean {
  return hostname.toLowerCase().replace(/\.$/, '') === COHUB_APP_HOST
}

const IMPORTABLE = /\.(osz|osk)$/i

/** 世界里的路径能不能交给导入流程：只认谱面包与皮肤包；返回文件名，不认的返回 null。 */
export function importableFileName(path: string): string | null {
  const name = path.split(/[\\/]/).pop() ?? ''
  return name.length > 4 && IMPORTABLE.test(name) ? name : null
}

export interface AgentChartSummary {
  readonly version: string | null
  readonly stars: number | null
  readonly note: string | null
}

export interface ImportCall {
  readonly path: string
  readonly spaceId: string | null
  /** `'agent'` = 世界里的 agent 写好的谱面：导入后给特殊通知。 */
  readonly source: 'agent' | null
  readonly summary: AgentChartSummary | null
}

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim().slice(0, max) : null)

/** agent 调用 `importChart` 时带的参数：`path`（必填，世界内相对路径），可选 `spaceId`、`source`、`summary`；格式不对的可选项当作没给。 */
export function parseImportCall(input: unknown): ImportCall | null {
  if (typeof input !== 'object' || input === null) return null
  const { path, spaceId, source, summary } = input as { path?: unknown; spaceId?: unknown; source?: unknown; summary?: unknown }
  if (typeof path !== 'string' || importableFileName(path) === null) return null
  let parsedSummary: AgentChartSummary | null = null
  if (typeof summary === 'object' && summary !== null) {
    const { version, stars, note } = summary as { version?: unknown; stars?: unknown; note?: unknown }
    parsedSummary = {
      version: text(version, 60),
      stars: typeof stars === 'number' && Number.isFinite(stars) && stars >= 0 && stars < 100 ? Math.round(stars * 100) / 100 : null,
      note: text(note, 200),
    }
  }
  return { path, spaceId: typeof spaceId === 'string' && spaceId.length > 0 ? spaceId : null, source: source === 'agent' ? 'agent' : null, summary: parsedSummary }
}

export class NetaAccessError extends Error {}

export interface NetaImporterDeps {
  /** 读世界里的文件；没有读权限时抛 `NetaAccessError`。 */
  readonly read: (spaceId: string, path: string) => Promise<ArrayBuffer>
  /** 向玩家申请这个世界的读文件权限，玩家同意返回 true。 */
  readonly requestAccess: (spaceId: string) => Promise<boolean>
  /** 交给导入流程；返回导入（或已存在）的谱面集 id，不知道时为 null。 */
  readonly importFiles: (files: readonly ImportSourceFile[], quiet: boolean) => Promise<string | null>
  readonly reportError: (message: string, err: unknown) => void
}

export type NetaImportResult = { readonly ok: false } | { readonly ok: true; readonly setId: string | null }
/** `quiet`：成功时不出普通的「导入完成」卡（Agent 写的谱面另出琥珀通知）。 */
export type NetaImport = (spaceId: string, path: string, options?: { readonly quiet?: boolean }) => Promise<NetaImportResult>
const FAILED: NetaImportResult = { ok: false }

/** 从世界里取一个文件并导入。同一个文件在导入中再次到来（宿主重放 launch、连点）只导入一次。 */
export function createNetaImporter(deps: NetaImporterDeps): NetaImport {
  const inFlight = new Map<string, Promise<NetaImportResult>>()
  const run = async (spaceId: string, path: string, name: string, quiet: boolean): Promise<NetaImportResult> => {
    let bytes: ArrayBuffer
    try {
      bytes = await deps.read(spaceId, path)
    } catch (err) {
      if (!(err instanceof NetaAccessError)) {
        deps.reportError(t(NetaStrings.readFailed, { name }), err)
        return FAILED
      }
      if (!(await deps.requestAccess(spaceId))) return FAILED
      try {
        bytes = await deps.read(spaceId, path)
      } catch (retryErr) {
        deps.reportError(t(NetaStrings.readFailed, { name }), retryErr)
        return FAILED
      }
    }
    return { ok: true, setId: await deps.importFiles([{ name, arrayBuffer: async () => bytes }], quiet) }
  }
  return (spaceId, path, options) => {
    const name = importableFileName(path)
    if (name === null) return Promise.resolve(FAILED)
    const key = `${spaceId}\n${path}`
    const pending = inFlight.get(key)
    if (pending) return pending
    const job = run(spaceId, path, name, options?.quiet === true).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
    return job
  }
}

export interface AgentImportNotice {
  readonly setId: string | null
  /** 世界内路径。 */
  readonly path: string
  readonly name: string
  readonly summary: AgentChartSummary | null
}

/**
 * `importChart` 的处理函数（`client.app.surface.handle`）。宿主会丢掉处理函数的返回值，只回 `{ok, error?}`，
 * 所以失败只能用 throw 报告（`return {ok:false}` 会被当成成功）。
 */
export function createImportChartHandler(deps: {
  readonly importFrom: NetaImport
  readonly currentSpace: () => string | null
  readonly onAgentImport: (notice: AgentImportNotice) => void
}): (input: unknown) => Promise<void> {
  return async (input) => {
    const call = parseImportCall(input)
    if (!call) throw new Error('expected {"path": "<file>.osz"}')
    const spaceId = call.spaceId ?? deps.currentSpace()
    if (!spaceId) throw new Error('not inside a world')
    const result = await deps.importFrom(spaceId, call.path, { quiet: call.source === 'agent' })
    if (!result.ok) throw new Error(`could not import ${call.path}`)
    if (call.source === 'agent') deps.onAgentImport({ setId: result.setId, path: call.path, name: importableFileName(call.path)!, summary: call.summary })
  }
}

/** The part of the SDK's `client.space(id).files` this module uses. */
export interface SpaceFilesReader {
  resolve(path: string, options?: { timeoutMs?: number }): Promise<{ url: string } | null>
  download(path: string): Promise<{ blob: Blob }>
}

type FetchLike = (url: string) => Promise<Response>

/**
 * Read a world file's bytes inside the App iframe.
 * Does not use `files.download()`: it requests `api.cohub.live/.../fs/download`, which 302s to the
 * `sessions.cohub.live` file cache. After a cross-origin redirect the browser sends `Origin: null`,
 * and the cache only returns CORS headers for the real origin (`works.cohub.live`), so the fetch
 * is blocked in the App (found in the real-device test, 2026-12-07).
 * The URL from `resolve()` is the cache's direct link (or a data: URL for small files), and fetching
 * it directly causes no redirect. Only when `resolve()` gives no URL in time does it fall back to
 * `download()`.
 */
export async function readSpaceFile(files: SpaceFilesReader, path: string, fetchImpl: FetchLike = (u) => fetch(u)): Promise<ArrayBuffer> {
  const resolved = await files.resolve(path, { timeoutMs: 60_000 })
  if (resolved === null) return (await files.download(path)).blob.arrayBuffer()
  const res = await fetchImpl(resolved.url)
  if (!res.ok) throw Object.assign(new Error(`read ${path} failed (HTTP ${res.status})`), { status: res.status })
  return res.arrayBuffer()
}

function isAccessError(err: unknown): boolean {
  const status = (err as { status?: unknown; statusCode?: unknown } | null)?.status ?? (err as { statusCode?: unknown } | null)?.statusCode
  return status === 401 || status === 403
}

/** 挂载之后调用；不在 Cohub 的 App 运行时里（本地打开、预览页）时什么也不做。 */
export async function startNetaChannel(): Promise<void> {
  const [{ createCohubClient }, { appImportFlow }, { pushError, pushInfo }, { requestPresentBeatmapSet }] = await Promise.all([
    import('@neta-art/cohub'),
    import('../storage/appImportFlow.ts'),
    import('../shell/notifications.ts'),
    import('../shell/presentBeatmap.ts'),
  ])
  const client = createCohubClient()
  const context = await client.context()
  if (!context) return
  let currentSpace: string | null = context.invocation?.spaceId ?? context.shell?.space?.id ?? context.space?.id ?? null
  client.app.onContextChanged((next) => {
    currentSpace = next?.invocation?.spaceId ?? next?.shell?.space?.id ?? next?.space?.id ?? currentSpace
  })

  const importFrom = createNetaImporter({
    read: async (spaceId, path) => {
      try {
        return await readSpaceFile(client.space(spaceId).files, path)
      } catch (err) {
        if (isAccessError(err)) throw new NetaAccessError(String(err))
        throw err
      }
    },
    requestAccess: async (spaceId) => {
      const result = await client.auth.authorize({
        target: { kind: 'space', spaceId },
        scopes: ['file.view'],
        reason: t(NetaStrings.readAccessReason),
      })
      return result.status === 'granted'
    },
    // 走拖放那条：按扩展名分谱面 / 皮肤两批（`importPickedFiles` 不看扩展名，`.osk` 会被当成坏谱面）。
    importFiles: async (files, quiet) => {
      const names = new Set(files.map((f) => f.name))
      let setId: string | null = null
      const off = appImportFlow.subscribe((report) => {
        for (const o of report.outcomes) {
          if (setId !== null || !names.has(o.filename)) continue
          if (o.kind === 'imported' || o.kind === 'replaced') setId = o.id
          else if (o.kind === 'duplicate') setId = o.existingId
        }
      })
      try {
        await appImportFlow.importDroppedFiles(files, { quietSuccess: quiet })
      } finally {
        off()
      }
      return setId
    },
    reportError: (message, err) => {
      console.error('[neta]', message, err)
      pushError(message)
    },
  })

  // 「让 Agent 写谱」：agent 自己调 importChart 导入过的路径记下来，兜底扫描时不重复导入。
  const agentImported = new Set<string>()
  const showImported = (notice: AgentImportNotice): void => showAgentImportNotice(notice, { pushInfo, requestPresentBeatmapSet })
  const { installAgentChart, isAudioName } = await import('./netaAgentRuntime.ts')
  const agent = installAgentChart({
    client,
    currentSpace: () => currentSpace,
    appRef: context.app?.url ?? context.app?.id ?? null,
    importFrom,
    agentImported,
    showImported: ({ setId, name }) => showImported({ setId, path: name, name, summary: null }),
    presentSet: requestPresentBeatmapSet,
  })
  const openWorldFile = (spaceId: string, path: string): void => {
    if (isAudioName(path)) agent.offerSpaceAudio(spaceId, path)
    else void importFrom(spaceId, path)
  }

  client.app.onLaunch(({ file }) => openWorldFile(file.spaceId, file.path))
  client.app.onDrop({
    accept: ['file'],
    drop: (event) => {
      if (!currentSpace) return
      for (const resource of event.resources) {
        if (resource.type !== 'file') continue
        openWorldFile(currentSpace, resource.path ?? resource.ref)
      }
    },
  })
  client.app.surface.handle(
    'importChart',
    createImportChartHandler({
      importFrom,
      currentSpace: () => currentSpace,
      onAgentImport: (notice) => {
        agentImported.add(notice.path)
        if (currentSpace) agent.noteAgentImport(currentSpace, notice.setId)
        showImported(notice)
      },
    }),
  )
}

/** 「Agent 写的谱面已导入」的文字：标题、难度、星级，可带 agent 的一句说明。 */
export function agentImportMessage(notice: AgentImportNotice): string {
  const title = notice.name.replace(/[.]osz$/i, '')
  const parts = [notice.summary?.version ? `[${notice.summary.version}]` : '', notice.summary?.stars != null ? `★${notice.summary.stars.toFixed(2)}` : ''].filter(Boolean)
  const head = `${t(NetaStrings.agentImported, { title })}${parts.length ? ' ' + parts.join(' ') : ''}`
  return notice.summary?.note ? `${head} — ${notice.summary.note.slice(0, 80)}` : head
}

/** 琥珀强调的常驻通知（不自动消失）；点击在选歌页打开这张谱面。 */
function showAgentImportNotice(
  notice: AgentImportNotice,
  ui: {
    pushInfo: (message: string, options: { accent: 'agent'; autoDismissMs: number | null; onActivate?: () => void }) => string
    requestPresentBeatmapSet: (setId: string) => void
  },
): void {
  const setId = notice.setId
  ui.pushInfo(agentImportMessage(notice) + (setId ? ` · ${t(NetaStrings.agentImportedOpen)}` : ''), {
    accent: 'agent',
    autoDismissMs: null,
    onActivate: setId ? () => ui.requestPresentBeatmapSet(setId) : undefined,
  })
}
