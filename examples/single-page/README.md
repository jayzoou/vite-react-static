# Landing page example

From the repository root, run `npm ci` and `npm run build` first. The example imports the locally built plugin.

| Command | Result |
| --- | --- |
| `npm run dev -w single-page` | Ordinary Vite development with HMR |
| `npm run build -w single-page` | Prerendered page with a working package manager picker after hydration |
| `npm run build:static -w single-page` | A single HTML file with inline CSS and no scripts |
| `npm run preview -w single-page` | Preview the last build |

Only the Vite config imports the plugin. The FAQ uses native details elements and works in both modes.
