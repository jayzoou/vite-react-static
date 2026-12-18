import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import staticReact from 'vite-react-static/plugin'

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    staticReact({
      hydrate: mode !== 'static',
      inlineCssLimit: 4096,
    }),
  ],
}))
