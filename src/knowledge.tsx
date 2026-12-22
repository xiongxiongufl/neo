import { useEffect, useRef, useState } from 'react'
import { ChevronRight, FileText, Plus } from 'lucide-react'
import { api, type NodeInfo, type GraphData, type Summary } from './api'

type Props = { revision: string; open: (id: string) => void }
function RecordButton({
  record,
  open,
}: {
  record: NodeInfo
  open: Props['open']
}) {
  return (
    <button
      className="row"
      data-record={record.id}
      onClick={() => open(record.id)}
    >
      <FileText />
      <div>
        <b>{record.title || record.file}</b>
        <small>{record.file}</small>
      </div>
      <ChevronRight />
    </button>
  )
}
export function Knowledge({
  revision,
  open,
  create,
}: Props & { create: () => void }) {
  const [query, setQuery] = useState('')
  const [records, setRecords] = useState<Summary[]>([])
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    api
      .records(query)
      .then((rows) => {
        if (active) {
          setError(false)
          setRecords(rows.filter((r) => !r.journal))
        }
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [revision, query])
  return (
    <>
      <div className="heading">
        <h2>Knowledge</h2>
        <button id="newRecord" onClick={create}>
          <Plus />
          New record
        </button>
      </div>
      <input
        id="findRecord"
        type="search"
        placeholder="Search notes, properties and paths"
        aria-label="Find records"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <section id="library">
        {error ? (
          'Search unavailable'
        ) : records.length ? (
          records.map((r) => <RecordButton key={r.id} record={r} open={open} />)
        ) : (
          <div className="empty">No matching records</div>
        )}
      </section>
    </>
  )
}

function MapView({
  data,
  select,
}: {
  data: GraphData
  select: (id?: string) => void
}) {
  const canvas = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let active = true
    let network: import('vis-network/standalone').Network | undefined
    import('vis-network/standalone').then(({ Network }) => {
      if (!active || !canvas.current) return
      network = new Network(
        canvas.current,
        {
          nodes: data.nodes.map((n) => ({
            id: n.id,
            label: (n.title || n.file).slice(0, 32),
            color: n.type === 'journal' ? '#cc8367' : '#8066a5',
          })),
          edges: data.edges.map(({ from, to, type }) => ({
            from,
            to,
            label: type,
          })),
        },
        {
          nodes: { shape: 'dot', size: 13, font: { face: 'DM', size: 15 } },
          edges: {
            arrows: 'to',
            color: '#af9bbd',
            font: { size: 12, background: '#faf9f7' },
          },
          physics: { stabilization: { iterations: 120 } },
          interaction: { hover: true },
        },
      )
      network.on('click', (event) => select(event.nodes[0]))
    })
    return () => {
      active = false
      network?.destroy()
    }
  }, [data, select])
  return <div id="map" ref={canvas} />
}

export function Graph({ revision, open }: Props) {
  const [date, setDate] = useState('')
  const [selected, select] = useState<string>()
  const [data, setData] = useState<GraphData>({ nodes: [], edges: [] })
  const [error, setError] = useState(false)
  useEffect(() => {
    let active = true
    api
      .graph(date)
      .then((result) => {
        if (active) {
          setError(false)
          setData(result)
        }
      })
      .catch(() => {
        if (active) setError(true)
      })
    return () => {
      active = false
    }
  }, [revision, date])
  const { nodes, edges } = data
  const lookup = new Map(nodes.map((n) => [n.id, n]))
  const title = (id: string) => lookup.get(id)?.title || lookup.get(id)?.file
  const node = selected && lookup.get(selected)
  const related = edges.filter(
    (e) => !node || e.from === selected || e.to === selected,
  )
  return (
    <>
      <div className="heading">
        <h2>Knowledge graph</h2>
        <label>
          Relationships on{' '}
          <input
            id="asOf"
            type="date"
            value={date}
            onChange={(e) => {
              select(undefined)
              setDate(e.target.value)
            }}
          />
        </label>
      </div>
      {error ? (
        'Could not load graph'
      ) : (
        <div className="graph">
          <MapView data={data} select={select} />
          <aside>
            <h3>Connections</h3>
            <small id="count">
              {nodes.length} records · {edges.length}{' '}
              {edges.length === 1 ? 'link' : 'links'}
            </small>
            <section id="connections">
              {node && <RecordButton record={node} open={open} />}
              {related.map((edge, i) => (
                <div className="relation" key={i}>
                  <button
                    data-record={edge.record}
                    onClick={() => open(edge.record)}
                  >
                    {title(edge.from)} → {edge.type} → {title(edge.to)}
                  </button>
                  <small>
                    {edge.valid_from || '…'} – {edge.valid_until || '…'}
                  </small>
                  {edge.evidence.map((id, j) => (
                    <button key={j} data-record={id} onClick={() => open(id)}>
                      Evidence · {title(id)}
                    </button>
                  ))}
                </div>
              ))}
              {!related.length && (
                <p>
                  Connect records with [[Title]] in a journal entry or knowledge
                  note.
                </p>
              )}
            </section>
          </aside>
        </div>
      )}
    </>
  )
}
