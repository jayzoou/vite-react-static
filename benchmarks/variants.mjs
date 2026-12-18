export function pluginConfig(original, mode) {
  const options = {}
  if (mode.endsWith('zero')) options.hydrate = false
  if (mode.startsWith('images')) options.images = 'auto'
  if (mode.startsWith('webp')) options.images = { responsive: true }
  if (mode.startsWith('avif')) options.images = { responsive: { format: 'avif' } }
  const arg = Object.keys(options).length ? JSON.stringify(options) : ''
  return (
    original.replace('plugins: [react()]', `plugins: [react(),staticReact(${arg})]`) +
    '\nimport staticReact from "vite-react-static/plugin"\n'
  )
}
