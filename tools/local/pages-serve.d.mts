// tools/local/pages-serve.mjs 的类型声明，供 tests/ 的 TypeScript 使用（tsconfig.tests.json 不开 allowJs）。
import type { Server } from 'node:http'

export interface PagesServer {
  /** 底层 HTTP 服务。 */
  readonly server: Server
  /** 带前缀的地址，形如 `http://127.0.0.1:<端口>/osu-next/`；端口传 0 时是系统分配的那个。 */
  readonly url: string
  close(): Promise<void>
}

export interface PagesServeOptions {
  /** 产物目录（含 index.html）。 */
  dir: string
  /** 监听端口，0 为系统分配。 */
  port: number
  /** 子路径前缀，形如 `/osu-next/`。 */
  prefix?: string
  host?: string
}

/** 在 `dir` 上按 `prefix` 起一个 Pages 形状的静态服务（子路径、缺文件真 404、无跨源隔离头）。 */
export declare function startPagesServer(options: PagesServeOptions): Promise<PagesServer>
