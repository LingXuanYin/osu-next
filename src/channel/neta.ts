// Neta Studio / Cohub App（`channel/neta`）：本站作为 Cohub App 发布在 `works.cohub.live/w/<space>/suwebo/`。
// 只在这个主机名上多做一件事：把 Cohub 世界（Space）里的谱面文件交给现有的导入流程，三个入口：
//   1. 文件打开：在 Cohub 里打开一个 `.osz` / `.osk`（点击、链接、`cohub desktop open`），宿主经 `onLaunch` 交来 { spaceId, path }；
//   2. 拖入：把世界里的文件拖到本站窗口上（`onDrop`）；
//   3. 调用：世界里的 agent 做完谱面后 `cohub desktop open <app> --call importChart --data '{"path":"charts/x.osz"}'`。
// 文件字节经 SDK 取直链后直接读（见 `readSpaceFile`），之后与玩家自己拖入的 `.osz` 走同一条导入路径（`appImportFlow.importPickedFiles`）：
// 导入器本来就按不可信的社区文件处理，这里不给世界里来的文件任何额外信任，也不做别的事。
// 其余主机名上这个模块不加载（`main.ts` 动态导入），SDK 不进主包。
import type { ImportSourceFile } from '../storage/importFlow.ts'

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

/** agent 调用 `importChart` 时带的参数：只取 `path`（必填，世界内相对路径）与可选的 `spaceId`。 */
export function parseImportCall(input: unknown): { path: string; spaceId: string | null } | null {
  if (typeof input !== 'object' || input === null) return null
  const { path, spaceId } = input as { path?: unknown; spaceId?: unknown }
  if (typeof path !== 'string' || importableFileName(path) === null) return null
  return { path, spaceId: typeof spaceId === 'string' && spaceId.length > 0 ? spaceId : null }
}

export class NetaAccessError extends Error {}

export interface NetaImporterDeps {
  /** 读世界里的文件；没有读权限时抛 `NetaAccessError`。 */
  readonly read: (spaceId: string, path: string) => Promise<ArrayBuffer>
  /** 向玩家申请这个世界的读文件权限，玩家同意返回 true。 */
  readonly requestAccess: (spaceId: string) => Promise<boolean>
  readonly importFiles: (files: readonly ImportSourceFile[]) => Promise<void>
  readonly reportError: (message: string, err: unknown) => void
}

/** 从世界里取一个文件并导入。同一个文件在导入中再次到来（宿主重放 launch、连点）只导入一次。 */
export function createNetaImporter(deps: NetaImporterDeps): (spaceId: string, path: string) => Promise<boolean> {
  const inFlight = new Map<string, Promise<boolean>>()
  const run = async (spaceId: string, path: string, name: string): Promise<boolean> => {
    let bytes: ArrayBuffer
    try {
      bytes = await deps.read(spaceId, path)
    } catch (err) {
      if (!(err instanceof NetaAccessError)) {
        deps.reportError(`读取 ${name} 失败`, err)
        return false
      }
      if (!(await deps.requestAccess(spaceId))) return false
      try {
        bytes = await deps.read(spaceId, path)
      } catch (retryErr) {
        deps.reportError(`读取 ${name} 失败`, retryErr)
        return false
      }
    }
    await deps.importFiles([{ name, arrayBuffer: async () => bytes }])
    return true
  }
  return (spaceId, path) => {
    const name = importableFileName(path)
    if (name === null) return Promise.resolve(false)
    const key = `${spaceId}\n${path}`
    const pending = inFlight.get(key)
    if (pending) return pending
    const job = run(spaceId, path, name).finally(() => inFlight.delete(key))
    inFlight.set(key, job)
    return job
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
  if (!res.ok) throw Object.assign(new Error(`读取 ${path} 失败（HTTP ${res.status}）`), { status: res.status })
  return res.arrayBuffer()
}

function isAccessError(err: unknown): boolean {
  const status = (err as { status?: unknown; statusCode?: unknown } | null)?.status ?? (err as { statusCode?: unknown } | null)?.statusCode
  return status === 401 || status === 403
}

/** 挂载之后调用；不在 Cohub 的 App 运行时里（本地打开、预览页）时什么也不做。 */
export async function startNetaChannel(): Promise<void> {
  const [{ createCohubClient }, { appImportFlow }, { pushError }] = await Promise.all([
    import('@neta-art/cohub'),
    import('../storage/appImportFlow.ts'),
    import('../shell/notifications.ts'),
  ])
  const client = createCohubClient()
  const context = await client.context()
  if (!context) return
  let currentSpace: string | null = context.invocation?.spaceId ?? context.shell?.space?.id ?? null
  client.app.onContextChanged((next) => {
    currentSpace = next?.invocation?.spaceId ?? next?.shell?.space?.id ?? currentSpace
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
        reason: '读取这个世界里的谱面文件，导入到 su!webo 的本地谱面库（只读，不上传任何东西）。',
      })
      return result.status === 'granted'
    },
    importFiles: (files) => appImportFlow.importPickedFiles(files, { origin: 'user' }),
    reportError: (message, err) => {
      console.error('[neta]', message, err)
      pushError(message)
    },
  })

  client.app.onLaunch(({ file }) => {
    void importFrom(file.spaceId, file.path)
  })
  client.app.onDrop({
    accept: ['file'],
    drop: (event) => {
      if (!currentSpace) return
      for (const resource of event.resources) {
        if (resource.type !== 'file') continue
        void importFrom(currentSpace, resource.path ?? resource.ref)
      }
    },
  })
  client.app.surface.handle('importChart', async (input) => {
    const call = parseImportCall(input)
    const spaceId = call?.spaceId ?? currentSpace
    if (!call || !spaceId) return { ok: false, error: 'expected {"path": "<file>.osz"} inside a world' }
    return { ok: await importFrom(spaceId, call.path) }
  })
}
