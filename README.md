# vite-react-static

> [!WARNING]
> **This project is no longer maintained.** The last published version is [vite-react-static 0.1.2](https://www.npmjs.com/package/vite-react-static/v/0.1.2). The 1.0.0 development version was never published.
>
> **本项目已停止维护。** 最后发布的版本为 `0.1.2`，开发版 `1.0.0` 从未发布。新项目推荐使用 [SidePages](https://jayzoou.github.io/sidepages/zh/)。两个包的 API 不兼容，请先阅读[中文迁移指南](https://jayzoou.github.io/sidepages/zh/docs/migration/)。

## Moving to SidePages

Development continues in [SidePages](https://jayzoou.github.io/sidepages/). It generates static HTML alongside an existing React or Vue SPA and keeps your router. Generated pages ship zero application JavaScript by default. You can enable hydration per page.

SidePages uses a different API. Replacing the package name alone will break the build. Restore your standard Vite entry and build command, then move the pages you want to generate into `src/static-pages/`. Check your hosting rules before switching traffic.

[Migration guide](https://jayzoou.github.io/sidepages/docs/migration/) · [GitHub](https://github.com/jayzoou/sidepages) · [npm](https://www.npmjs.com/package/sidepages)

## Legacy documentation for 0.1.2

The following instructions are for existing Vite and React projects using the [0.1.2 source](https://github.com/jayzoou/vite-react-static/tree/v0.1.2).

```sh
npm install -D vite-react-static@0.1.2
```

### React Router

```diff
// package.json
{
  "scripts": {
    "dev": "vite",
-   "build": "vite build"
+   "build": "vite-react-static build"
  }
}
```

For a custom Vite config, use `vite-react-static build -c another-vite.config.ts`.

```tsx
// src/main.tsx
import { viteReactStatic } from 'vite-react-static'
import Layout from './component/Layout'

export const createRoot = viteReactStatic({
  routes: [
    {
      path: '/',
      element: <Layout />,
      children: [
        // Add your routes here.
      ],
    },
  ],
})
```

### Single Page SSG

```tsx
// src/main.tsx
import { viteReactStatic } from 'vite-react-static'
import './index.css'
import App from './App.tsx'

export const createRoot = viteReactStatic(App)
```
