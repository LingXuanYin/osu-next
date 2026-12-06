// `pixi.js/unsafe-eval` 是只有副作用的入口（把 Pixi 里靠 `new Function` 生成代码的地方换成不靠 eval 的实现），pixi.js 的 exports 没给它类型。
// `main.ts` 只在 Discord Activity 的主机上动态导入它（那里的 CSP 不放行 eval）。
declare module 'pixi.js/unsafe-eval'
