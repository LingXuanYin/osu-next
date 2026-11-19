// tools/local/chromium-gpu-args.mjs 的类型声明。平台分支（Windows 的 D3D11 + 独显 LUID，Linux 历史分支）与出处
// 见同名 .mjs 头注释；这里只声明导出的形状，供 tests/ 的 TypeScript 使用。

/** GPU 路径要完整 Chromium，不用 headless shell。 */
export declare const OW_GPU_CHANNEL: 'chromium';
/** Chromium 启动参数；Windows 下 `OW_E2E_GPU=1` 时末尾追加独显 LUID 参数。 */
export declare const OW_GPU_LAUNCH_ARGS: string[];
/** 启动时追加的环境变量（Windows 为空；历史 Linux 分支钉 NVIDIA 的 EGL vendor 库）。 */
export declare const OW_GPU_LAUNCH_ENV: Record<string, string>;
/** 要从 Playwright 默认启动参数里去掉的项。 */
export declare const OW_GPU_IGNORE_DEFAULT_ARGS: string[];
