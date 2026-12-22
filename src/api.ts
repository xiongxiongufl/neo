export type Attachment = {
  filename: string
  name: string
  type: string
  path: string
  size?: number
  missing?: boolean
}
export type NodeInfo = { id: string; title: string; type: string; file: string }
export type Summary = NodeInfo & { journal: boolean; version: string }
export type Entry = Summary & {
  body: string
  tags: string
  date: string
  created: string
  ai_access: boolean
  recipient: string
  files: Attachment[]
}
export type Note = Entry & { source: string; meta: Record<string, unknown> }
export type Status = {
  root: string
  issues: { file: string; message: string }[]
  count: number
  edges: number
  revision: string
}
export type GraphData = {
  nodes: NodeInfo[]
  edges: {
    from: string
    to: string
    record: string
    type: string
    valid_from: string | null
    valid_until: string | null
    evidence: string[]
  }[]
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(path, options)
  if (!response.ok) throw Error(await response.text())
  return response.status === 204 ? (undefined as T) : response.json()
}
export const api = {
  status: () => request<Status>('/vault'),
  rebuild: () => request<Status>('/vault/rebuild', { method: 'POST' }),
  entries: () => request<Entry[]>('/entries'),
  save: (body: FormData) =>
    request<Pick<Entry, 'id' | 'version' | 'files'>>('/entries', {
      method: 'POST',
      body,
    }),
  remove: (e: Entry) =>
    request<void>('/entries/' + e.id + '/' + e.version, { method: 'DELETE' }),
  records: (query: string) =>
    request<Summary[]>('/records?q=' + encodeURIComponent(query)),
  record: (id: string) => request<Note>('/records/' + id),
  saveRecord: (file: string, source: string, previous?: Note) =>
    request<Note>('/records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        file,
        source,
        id: previous?.id,
        version: previous?.version,
      }),
    }),
  graph: (date: string) => request<GraphData>('/graph?date=' + date),
  media: (id: string, f: Attachment) => '/media/' + id + '/' + f.filename,
  export: '/export',
}
