# vite-react-static

[English](README.md) · [示例项目](https://github.com/jayzoou/vite-react-static/tree/main/examples/single-page) · [React Router 对比](#对比-react-router-官方预渲染) · [性能测试](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md)

**为现有 Vite + React 项目添加静态生成（SSG）。** 在 `vite.config.ts` 注册插件，照常执行 `vite build`，就能生成可直接部署的静态 HTML。

浏览器收到 HTML 就能显示正文。插件默认自动水合，保留 React 交互。只用原生链接和表单时，可选择 **0 JS**。图片较多的页面还可在构建时生成响应式 WebP 或 AVIF。

尤其适合重视首屏速度的官网、产品介绍页和营销落地页。在[三个开源项目的 Chrome 限速测试](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md)中，相比普通 Vite，自动水合让首次内容绘制（FCP）时间缩短了 **42%–56%**，gzip 后的 JS 仅增加 **215–232 B**。

## 快速开始

需要 Node.js 22.12+、React 和 React DOM 19，以及 Vite 6.4、7 或 8。无需安装路由库或在构建时启动浏览器。

如果项目使用 React Router，请同时满足路由库的 Node.js 版本要求。本项目测试的 `react-router@8.5.5` 需要 Node.js 22.22.0 或更高版本。

**1. 安装插件**

如果 npm 上仍是 0.x，先在本仓库运行 `npm ci` 和 `npm pack`，再到你的 Vite 项目中安装生成的本地包。

```sh
npm install -D /path/to/vite-react-static-1.0.0.tgz
```

1.0 上架 npm 后，直接运行 `npm install -D vite-react-static@^1.0.0`。

**2. 在 `vite.config.ts` 注册插件**

如果项目使用标准 `createRoot` 入口且能在 Node.js 中完成首次渲染，只需修改这一处。保留原有的 `main.tsx`、Provider 和兼容的路由配置。

```ts
// vite.config.ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import staticReact from 'vite-react-static/plugin'

export default defineConfig({
  plugins: [react(), staticReact()],
})
```

**3. 构建并预览**

```sh
npx vite build
npx vite preview
```

在 `dist/index.html` 中可以直接看到正文。预览时检查交互，然后将 `dist/` 部署到静态托管服务。插件只在构建时运行，开发和热更新流程保持不变。

## 对比 React Router 官方预渲染

**保留现有 Vite 入口和构建流程。** 在 [Nike 和 HooBank 的接入测试](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md#sources-and-controls)中，统一依赖版本后，使用插件只需修改 **Vite 配置**。我们的 [React Router 对照组](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/build.mjs)也修改了 Vite 配置，另加了 4 个文件（`react-router.config.ts`、`app/root.tsx`、`app/routes.ts` 和 `app/home.tsx`）。

| 接入与功能 | vite-react-static 插件 | React Router Framework Mode |
| --- | --- | --- |
| Vite 配置 | 在 `react()` 后添加 `staticReact()` | [将 `react()` 换成 `reactRouter()`](https://reactrouter.com/upgrading/component-routes)，配置 `prerender` |
| 入口与路由 | 保留 `index.html`、`main.tsx` 和兼容的路由配置，路由库可选 | 由 `root.tsx` 定义文档，用 `routes.ts` 配置路由 |
| 静态构建与部署 | `vite build` → `dist/` | `react-router build` → `build/client/` |
| 预渲染范围 | 应用首页或路由 `basename` 的根路径 | 可生成多个路径，支持静态路由、路径列表和异步枚举 |
| 水合与纯 HTML | 默认自动水合，`hydrate: false` 移除应用 JS | 默认水合，省略 [`<Scripts />`](https://reactrouter.com/api/components/Scripts) 可跳过 React Router 客户端脚本加载 |
| 响应式图片 | 用 `images.responsive` 生成 WebP 或 AVIF | 通过组件或其他构建工具另行处理 |

**已使用 Framework Mode，或需要为每篇文章、每个商品生成独立 HTML？** 优先使用 [React Router 官方预渲染](https://reactrouter.com/how-to/pre-rendering)。纯静态部署可在 `react-router.config.ts` 中设置 `ssr: false` 和 `prerender: true`，动态路由需提供具体路径。

## 选择渲染模式

在 `plugins` 中选用一项。两种模式都可以开启图片优化。

| 场景 | 配置 | 浏览器行为 |
| --- | --- | --- |
| 商品切换、交互菜单、客户端路由 | `staticReact()` | React 复用预渲染 DOM，绑定事件 |
| 文章、普通链接、原生表单、`<details>` | `staticReact({ hydrate: false })` | 直接使用 HTML 和 CSS，不加载应用 JS |

**0 JS 移除的是 React 应用脚本。** 原生链接、带提交地址的表单和 `<details>` 仍可用，React 事件、Effect 和客户端路由不再运行。模板中的独立脚本会保留，引入本地文件的内联模块会单独构建。如果要求整个页面零脚本请求，请同时检查模板和浏览器网络面板。

## 优化图片

无需替换 `<img>` 组件。根据页面需求，把 `staticReact()` 换成以下任一配置。

| 目标 | 配置 |
| --- | --- |
| 补齐图片尺寸，延迟加载首屏外的大图 | `staticReact({ images: 'auto' })` |
| 同时生成多尺寸 WebP | `staticReact({ images: { responsive: true } })` |
| 生成多尺寸 AVIF | `staticReact({ images: { responsive: { format: 'avif' } } })` |
| 0 JS 配合响应式 WebP | `staticReact({ hydrate: false, images: { responsive: true } })` |

自动模式处理符合条件且至少 **96 KiB** 的本地 PNG、JPEG 和 WebP。插件保护首张大图，根据标题和区块顺序判断哪些图片可以延迟加载。响应式模式会同步生成 `srcset`、`sizes` 和对应的预加载信息，无需客户端图片库。

<details>
<summary>自定义图片规则、尺寸和编码质量</summary>

```ts
staticReact({
  images: {
    critical: ['src/assets/hero.png'],
    lazy: ['src/assets/pricing.png'],
    exclude: ['public/logo.png'],
    responsive: {
      format: 'avif',
      quality: 65,
      widths: [480, 768, 1024],
      sizes: { 'src/assets/hero.png': '(min-width: 1024px) 50vw, 100vw' },
    },
  },
})
```

- 路径相对项目根目录。`critical` 防止延迟加载，`lazy` 指定懒加载，`exclude` 跳过处理。设置 `images.mode: 'manual'` 可仅处理明确列出的图片。
- 优先保留已有的加载和响应式属性。可识别静态导入、简单的转导出和字面量公共路径。跳过动态或有歧义的绑定、重复引用、远程图片、内联资源和 `<picture>`。
- 默认给无样式的图片或 CSS 已明确指定宽高的图片补齐尺寸。单边或无法判断的样式会跳过尺寸注入，仍可进行延迟加载和编码。`images.dimensions: false` 可关闭补齐，确认布局后可用 `true` 主动开启。请在手机和桌面断点检查布局。
- `sizes` 默认是 `100vw`，可传统一字符串或按路径指定。默认候选宽度为 480、768、1024、1440、1920 像素和原宽。插件不会放大图片，会剔除没有体积优势的候选图。
- 每次构建选择一种格式。WebP 默认质量 88，AVIF 默认 65，可设为 1–100。原图保留在 `src`，支持 `srcset` 但无法解码目标格式的浏览器可能无法回退。
- npm 通常会安装可选原生依赖 `sharp`，插件仅在编码时加载。加载或编码失败会告警并保留原图。原图和候选图一起部署。编码结果缓存在 Vite 的 `cacheDir`，可用 `responsive.cache: false` 关闭。

</details>

## 性能实测

以下数据来自本地 Chrome 移动端限速测试，下行 4 Mbps、延迟 80 ms、CPU 降速 4 倍，每组取 5 次冷启动中位数。

### 首次内容绘制（FCP）

| 项目 | 普通 Vite | React Router 预渲染 | 自动水合 | 0 JS |
| --- | ---: | ---: | ---: | ---: |
| Nike | 516 ms | 324 ms | **296 ms** | **292 ms** |
| HooBank | 520 ms | 320 ms | **300 ms** | **300 ms** |
| shadcn | 720 ms | 416 ms | **316 ms** | **312 ms** |

这组测试未开启图片优化。React Router 使用 Framework Mode 并保留 `<Scripts />`，其余构建未引入路由库。相比普通 Vite，自动水合增加了 9.5–38.8 KiB 的 gzip HTML。

在三个项目的[纯静态构建测试](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md#transfer-and-build-output)中，`hydrate: false` 和移除 `<Scripts />` 的 React Router 均实现了 **0 次脚本请求**。插件生成 **0 个应用 JS 文件**，React Router 的 `build/client/` 中仍保留 JS 文件。

### HooBank 首屏大图

自动水合下，从仅启用图片调度改为响应式 AVIF，最大内容绘制（LCP）时间缩短 **81.1%**。浏览器只下载了 44,701 B 的首屏图，原 PNG 为 1,090,500 B。

| 图片策略 | 自动水合 LCP | 0 JS LCP | 自动水合首屏传输量 |
| --- | ---: | ---: | ---: |
| 关闭图片优化 | 5,104 ms | 4,948 ms | 2,393 KiB |
| 仅自动调度 | 2,772 ms | 2,616 ms | 1,258 KiB |
| 响应式 WebP | 852 ms | 688 ms | 318 KiB |
| 响应式 AVIF | **524 ms** | **472 ms** | **238 KiB** |

移动端 Lighthouse 使用另一套模拟条件，AVIF 版自动水合得 **99 分**，0 JS 得 **100 分**。其自动水合模拟 LCP 为 2,252 ms，普通 Vite 为 1,800 ms。AVIF 候选图使部署目录增加 429 KiB，自动水合冷构建耗时 1.92 秒，缓存命中后为 0.47 秒。Nike 和 shadcn 没有符合条件的图片，开启前后产物逐字节相同。

[完整基准与复现步骤](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/README.md) · [图片调度测试](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/IMAGES.md) · [画质、体积与构建耗时](https://github.com/jayzoou/vite-react-static/blob/main/benchmarks/RESPONSIVE.md)

## 配置参考

| 选项 | 默认值 | 作用 |
| --- | --- | --- |
| `hydrate` | `true` | 自动水合。设为 `false` 可移除应用 JS。 |
| `images` | `false` | 传入 `'auto'` 或图片配置对象。 |
| `inlineCssLimit` | `0` | 允许内联的单个独立样式表大小上限，单位为字节。 |
| `rootId` | 自动推断 | 指定挂载节点 ID，无需加 `#`。 |
| `timeout` | `30000` | 入口导入、路由 loader 和预渲染共用的超时时间，单位为毫秒。 |

## 兼容性

- **入口要求**　插件从一个 `index.html` 和一个本地模块入口生成静态 HTML。支持顶层 `createRoot(container).render(tree)`，也支持先创建 root 再调用 `root.render(tree)`，请在 render 之后再使用 root。暂不支持多入口、多根节点、库模式和监听构建。
- **首次渲染**　构建时和浏览器的首次渲染应一致。将 `window`、`document` 和 `localStorage` 的访问移到 Effect 或仅客户端加载的模块。仅在 Effect 中请求的数据不会写入 HTML。
- **React Router**　支持 React Router 7 和 8 的 `BrowserRouter` 和 `createBrowserRouter`。预渲染范围见[接入对比](#对比-react-router-官方预渲染)。旧版 CLI 用户可参考[多页面示例](https://github.com/jayzoou/vite-react-static/tree/main/examples/multiple-pages)。

<details>
<summary>路由数据、深层链接和构建细节</summary>

- 首屏匹配到 `route.lazy` 时，插件会等待异步路由就绪再水合路由内容。相同地址复用普通 loader 数据，并保留显式的 `loader.hydrate` 行为。写入 HTML 的数据必须可公开且能用 JSON 表示。构建请求使用 `https://localhost/` 加 `basename`。重定向、错误响应和路由异常会使构建失败。不支持自定义 `hydrationData`、`window` 和运行时路由发现。
- 访问路径、查询参数或哈希与构建地址不同时，客户端会重新挂载并加载当前地址的数据。深层链接需要配置静态服务器回退。0 JS 模式下，指向同一 HTML 的地址显示相同内容。
- 插件等待 Suspense 完成，将 React 19 的标题、描述、canonical 链接和图片预加载放入文档头部，并补齐异步模块所需的 CSS。含 URL 或导入的样式表保持外链，配置 `html.cspNonce` 后关闭样式内联。
- 服务端编译使用 `write: false`。只有客户端构建触发 `writeBundle`，`closeBundle` 等钩子可能执行两次。上传插件可用 `apply: (_, env) => env.command === 'build' && !env.isSsrBuild` 限制执行范围。

</details>

<details>
<summary>从 0.1.x 迁移</summary>

旧版 CLI 仍支持 `vite-react-static build` 和 `vite-react-static/node`，旧客户端入口需要 `react-router-dom@7`。包提供 `viteReactStatic`，应用入口负责导出 `createRoot`，写法为 `export const createRoot = viteReactStatic(App)` 或 `export const createRoot = viteReactStatic({ routes })`。

迁移到插件时，恢复 `react-dom/client` 的标准入口，在 Vite 配置中注册插件，将构建命令改为 `vite build`。两种构建方式选用一种即可。旧版未生效的 mock、状态转换和组件注册选项已移除。

</details>

<details>
<summary>运行示例与测试</summary>

开发本仓库建议使用 Node.js 24，以兼容 ESLint 10 并覆盖 React Router 8 的测试。在仓库根目录运行以下命令。[插件示例](https://github.com/jayzoou/vite-react-static/tree/main/examples/single-page)的两种模式共用一个入口，[多页面示例](https://github.com/jayzoou/vite-react-static/tree/main/examples/multiple-pages)使用旧版 CLI。

```sh
npm ci
npm run build
npm run build -w single-page
npm run build:static -w single-page
npm run build -w multiple-pages

npm run typecheck
npm run lint
npm test
npx playwright-core install chromium firefox webkit
npm run test:browser
VRS_BROWSER=firefox npm run test:browser
VRS_BROWSER=webkit npm run test:browser
VRS_PACKAGE_BROWSER=1 npm run test:package
```

</details>

## 许可证

MIT
