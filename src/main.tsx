import { useEffect, useState, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import {
  BookOpen,
  History,
  Library,
  Waypoints,
  Heart,
  LockKeyhole,
  Settings2,
  Download,
  RefreshCw,
} from 'lucide-react'
import { api, type Status, type Entry, type Note } from './api'
import { Journal, Timeline, Legacy } from './journal'
import { Knowledge, Graph } from './knowledge'
import {
  JournalEditor,
  SourceEditor,
  Modal,
  Viewer,
  type Draft,
} from './editors'
import type { Mode } from './media'
import './style.css'

const pages = {
  Journal: BookOpen,
  Timeline: History,
  Knowledge: Library,
  Graph: Waypoints,
  Legacy: Heart,
}
type Page = keyof typeof pages
type Panel =
  | { kind: 'settings' }
  | { kind: 'source'; record?: Note }
  | { kind: 'view'; entry: Entry }
  | ({ kind: 'edit' } & Draft)

function Settings({
  status,
  close,
  refresh,
}: {
  status: Status
  close: () => void
  refresh: () => void
}) {
  async function rebuild() {
    try {
      await api.rebuild()
      refresh()
    } catch {
      alert('Could not rebuild the index. Check vault access.')
    }
  }
  return (
    <Modal title="Local vault" close={close}>
      <p>
        <code>{status.root}</code>
      </p>
      <p>
        {status.count} records · {status.edges} connections
      </p>
      {status.issues.map((issue, i) => (
        <p key={i}>
          {issue.file} — {issue.message}
        </p>
      ))}
      <button id="rebuild" onClick={rebuild}>
        <RefreshCw />
        Rebuild index
      </button>
      <p>
        Anyone with access to the running app can read your vault. The ZIP
        includes private records and original files in readable form.
      </p>
      <a className="primary" href={api.export}>
        <Download />
        Export entire archive
      </a>
    </Modal>
  )
}

function App() {
  const [page, navigate] = useState<Page>('Journal')
  const [panel, show] = useState<Panel>()
  const [status, setStatus] = useState<Status>()
  const [entries, setEntries] = useState<Entry[]>([])
  const [offline, setOffline] = useState(false)
  const [message, notify] = useState('')
  const [refresh, setRefresh] = useState(0)
  const revision = useRef('')
  const reload = () => setRefresh((n) => n + 1)
  useEffect(() => {
    document.title = 'Neo · ' + page
  }, [page])
  useEffect(() => {
    const timer = setTimeout(() => notify(''), 3600)
    return () => clearTimeout(timer)
  }, [message])
  useEffect(() => {
    let active = true,
      timer: number
    async function sync() {
      try {
        const next = await api.status()
        if (active && revision.current !== next.revision) {
          const rows = await api.entries()
          if (!active) return
          setEntries(
            rows.sort(
              (a, b) =>
                b.date.localeCompare(a.date) ||
                b.created.localeCompare(a.created),
            ),
          )
          setStatus(next)
          revision.current = next.revision
        }
        if (active) setOffline(false)
      } catch {
        if (active) setOffline(true)
      }
      if (active) timer = window.setTimeout(sync, 1800)
    }
    sync()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [refresh])
  const view = (entry: Entry) => show({ kind: 'view', entry })
  const write = (mode: Mode, prompt?: string) =>
    show({ kind: 'edit', mode, prompt })
  const journal = { entries, view, write }
  const controls = {
    close: () => show(undefined),
    done: (msg: string) => {
      show(undefined)
      notify(msg)
      reload()
    },
  }
  const knowledge = {
    revision: status?.revision ?? '',
    open: async (id: string) => {
      try {
        const record = await api.record(id)
        if (record.journal) view(record)
        else show({ kind: 'source', record })
      } catch {
        notify('Record unavailable. Refresh the vault.')
      }
    },
  }
  return (
    <>
      <header>
        <div className="bar">
          <button
            className="brand"
            data-page="Journal"
            onClick={() => navigate('Journal')}
          >
            <span>✳</span>Neo
          </button>
          <nav>
            {(Object.keys(pages) as Page[]).map((name) => {
              const Icon = pages[name]
              return (
                <button
                  key={name}
                  data-page={name}
                  className={page === name ? 'active' : ''}
                  onClick={() => navigate(name)}
                >
                  <Icon />
                  {name}
                </button>
              )
            })}
          </nav>
          <div className="end">
            <small>
              <LockKeyhole />
              Local only
            </small>
            <button
              id="settings"
              aria-label="Vault settings"
              className={status?.issues.length ? 'issues' : ''}
              disabled={!status}
              onClick={() => show({ kind: 'settings' })}
            >
              <Settings2 />
            </button>
          </div>
        </div>
      </header>
      <main>
        {offline && <p>Cannot connect to the vault. Retrying…</p>}
        {page === 'Journal' && (
          <Journal {...journal} timeline={() => navigate('Timeline')} />
        )}
        {page === 'Timeline' && <Timeline {...journal} />}
        {page === 'Knowledge' && (
          <Knowledge {...knowledge} create={() => show({ kind: 'source' })} />
        )}
        {page === 'Graph' && <Graph {...knowledge} />}
        {page === 'Legacy' && <Legacy {...journal} />}
      </main>
      {panel?.kind === 'settings' && status && (
        <Settings status={status} close={controls.close} refresh={reload} />
      )}
      {panel?.kind === 'view' && (
        <Viewer
          {...controls}
          entry={panel.entry}
          edit={() => show({ kind: 'edit', entry: panel.entry, mode: 'Write' })}
        />
      )}
      {panel?.kind === 'edit' && <JournalEditor {...controls} {...panel} />}
      {panel?.kind === 'source' && (
        <SourceEditor {...controls} record={panel.record} />
      )}
      <output hidden={!message}>{message}</output>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
