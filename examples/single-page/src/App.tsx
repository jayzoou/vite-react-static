import { useState, useSyncExternalStore } from 'react'

const commands = {
  npm: 'npm i -D vite-react-static',
  pnpm: 'pnpm add -D vite-react-static',
  yarn: 'yarn add -D vite-react-static',
}

const project = 'https://github.com/jayzoou/vite-react-static'
const subscribe = () => () => {}

export default function App() {
  const interactive = useSyncExternalStore(subscribe, () => true, () => false)
  const [manager, setManager] = useState<keyof typeof commands>('npm')

  return (
    <>
      <title>Vite React Static — React landing pages, ready at build time</title>
      <meta name="description" content="Generate a static landing page with a Vite plugin. Keep React interactivity or ship just HTML and CSS." />
      <header>
        <strong><span className="mark" aria-hidden="true" />vite-react-static</strong>
        <a href={project}>GitHub ↗</a>
      </header>
      <main>
        <section>
          <small>VITE PLUGIN &nbsp; / &nbsp; 1.0</small>
          <h1>Ship the page.<br />Skip the wait<span>.</span></h1>
          <p>Turn your React landing page into HTML at build time. Keep the interactions you need, or leave the JavaScript behind.</p>
          <div className="install">
            <code>{commands[manager]}</code>
            {interactive && (
              <select aria-label="Package manager" value={manager}
                onChange={event => setManager(event.target.value as keyof typeof commands)}>
                {Object.keys(commands).map(name => <option key={name}>{name}</option>)}
              </select>
            )}
          </div>
        </section>
        <aside aria-label="Setup">
          <details open>
            <summary>How do I get started?</summary>
            <p>Import the plugin from <code>vite-react-static/plugin</code> and add <code>staticReact()</code> to your Vite plugins. Run <code>vite build</code>.</p>
          </details>
          <details>
            <summary>Can I skip client JavaScript?</summary>
            <p>Use <code>{'staticReact({ hydrate: false })'}</code>. Links and these expandable sections still work. The interactive package picker only appears with React enabled.</p>
          </details>
          <details>
            <summary>Do I need a server?</summary>
            <p>Deploy the generated <code>dist/</code> directory to any static host. Node.js is only needed during the build.</p>
          </details>
        </aside>
      </main>
      <footer>MIT license <a href={project + '#readme'}>Documentation ↗</a></footer>
    </>
  )
}
