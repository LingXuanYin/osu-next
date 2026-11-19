// Single source of truth for the "try to get real GPU" Chromium launch args, imported by both
// playwright.isolated.config.ts (under OW_E2E_GPU=1) and any screenshot/.tmp.mjs script that
// needs the same flags.
//
// The args branch on platform.
//
// Windows: ANGLE D3D11, pinned to the discrete GPU with `--use-adapter-luid` (the LUID is probed
// on demand by tools/local/gpu-adapter.mjs when OW_E2E_GPU=1 and cached per boot; see that
// file's header for the reasoning and measurements).
//
// Linux + NVIDIA (headless): verified for WebGL, which is what this project's renderer
// (PixiJS 8) uses. The key is pinning the GLVND EGL vendor library to NVIDIA
// (`__EGL_VENDOR_LIBRARY_FILENAMES`) and routing ANGLE through the EGL device-platform path
// (`--use-angle=gl-egl`) rather than Vulkan. Vulkan did not work on the NVIDIA driver builds
// tried: `libnvidia-eglcore.so` failed symbol lookups (glibc >= 2.34 removed `__malloc_hook` and
// friends, which that driver build still references) while loading its Wayland/GBM/D-Bus
// helpers, which do not apply headless. The EGL device-platform path bypasses that code, which
// is why it works while `--use-angle=vulkan` does not. Consequently WebGPU (Dawn needs Vulkan
// on Linux) is unavailable there; this project does not use it.
// Re-verify after any driver change by reading `glRenderer` (it must name the NVIDIA GPU, not
// SwiftShader) from a real `canvas.getContext('webgl2')` + `WEBGL_debug_renderer_info` call.
import { discreteAdapterArgsSync } from './gpu-adapter.mjs'

const IS_WINDOWS = process.platform === 'win32'

export const OW_GPU_CHANNEL = 'chromium'

// Windows 只在真要用 GPU 时探测（探测要起一次浏览器），没设 OW_E2E_GPU 时不付这个代价。
export const OW_GPU_LAUNCH_ARGS = IS_WINDOWS
  ? ['--use-angle=d3d11', '--ignore-gpu-blocklist', ...(process.env.OW_E2E_GPU === '1' ? discreteAdapterArgsSync() : [])]
  : ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--ozone-platform=headless']

// Chromium must see this to route ANGLE's EGL device-platform lookup to the NVIDIA vendor
// library instead of the Mesa software one that `libegl1`/`libegl-mesa0` also registers
// (`/usr/share/glvnd/egl_vendor.d/50_mesa.json`).
export const OW_GPU_LAUNCH_ENV = IS_WINDOWS
  ? {}
  : {
      __EGL_VENDOR_LIBRARY_FILENAMES: '/usr/share/glvnd/egl_vendor.d/10_nvidia.json',
    }

// Playwright injects `--enable-unsafe-swiftshader` into every Chromium launch by default. If
// NVIDIA init ever fails for any reason with the args above, Chromium silently falls back to
// SwiftShader software rendering instead of failing loud — the "fell back to SwiftShader and
// claimed it works" outcome the GPU deliverable forbids, except latent (tests still pass, just
// not on real GPU). Pass this to `launchOptions.ignoreDefaultArgs` under OW_E2E_GPU=1 so a real
// driver regression makes WebGL context creation fail instead of quietly degrading.
export const OW_GPU_IGNORE_DEFAULT_ARGS = ['--enable-unsafe-swiftshader']
