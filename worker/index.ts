// #50：Worker 入口。与静态站同一个 Worker 部署：wrangler 配置 `assets.run_worker_first` 只放 `/api/osu/*`，
// 其余请求不经脚本、直接由静态资源服务；万一有别的请求进来，这里也原样交给静态资源。逻辑全在 `osuRelay.ts`。

import { handleOsuRelay, type RelayEnv } from './osuRelay.ts'

interface Env extends RelayEnv {
  /** wrangler `assets.binding`。 */
  ASSETS: { fetch(request: Request): Promise<Response> }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    return (await handleOsuRelay(request, env, (input, init) => fetch(input, init))) ?? env.ASSETS.fetch(request)
  },
}
