import { useEffect, useState, useRef, useCallback, type ReactNode } from 'react'
import { PenLine, X } from 'lucide-react'
import { api, type Entry, type Note, type Attachment } from './api'
import { Actions, Playback, Recorder, type Mode } from './media'
import { initialSource, pretty } from './model'

type Controls = { close: () => void; done: (message: string) => void }
type ModalProps = {
  title: string
  close: () => void
  children: ReactNode
  dirty?: boolean
  saving?: boolean
}
export function Modal({ title, close, children, dirty, saving }: ModalProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  useEffect(() => {
    if (!dirty && !saving) return
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty, saving])
  function cancel() {
    if (!saving && (!dirty || confirm('Discard unsaved changes?'))) close()
  }
  return (
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
    >
      <div className="heading">
        <h2>{title}</h2>
        <button id="close" aria-label="Close" onClick={cancel}>
          <X />
        </button>
      </div>
      {children}
    </dialog>
  )
}

export function Viewer({
  entry,
  edit,
  close,
  done,
}: Controls & { entry: Entry; edit: () => void }) {
  async function remove() {
    if (!confirm('Permanently delete this entry and its original files?'))
      return
    try {
      await api.remove(entry)
      done('Entry deleted')
    } catch {
      alert('Could not verify deletion. Reload to check the vault.')
    }
  }
  return (
    <Modal title={pretty(entry.date)} close={close}>
      <article>
        <h3>{entry.title}</h3>
        <p>{entry.body}</p>
        <small>{entry.tags}</small>
        {entry.files.map((f) => (
          <div key={f.filename} className="file">
            <Playback file={f} id={entry.id} />
          </div>
        ))}
      </article>
      <div className="foot">
        <button id="remove" onClick={remove}>
          Delete
        </button>
        <button className="primary" id="edit" onClick={edit}>
          <PenLine />
          Edit entry
        </button>
      </div>
    </Modal>
  )
}

function Editor({
  title,
  close,
  children,
  save,
  label,
  dirty = false,
  busy = false,
  error = '',
  clearError,
}: Omit<ModalProps, 'saving'> & {
  label: string
  save: (data: FormData) => Promise<void>
  busy?: boolean
  error?: string
  clearError?: () => void
}) {
  const [changed, setChanged] = useState(false)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  return (
    <Modal
      title={title}
      close={close}
      dirty={changed || dirty || busy}
      saving={saving}
    >
      <form
        inert={saving}
        onInput={() => setChanged(true)}
        onSubmit={async (e) => {
          e.preventDefault()
          if (saving) return
          clearError?.()
          if (busy) {
            setMessage('Finish recording before saving.')
            return
          }
          setSaving(true)
          try {
            await save(new FormData(e.currentTarget))
          } catch (err) {
            setMessage((err as Error).message)
          } finally {
            setSaving(false)
          }
        }}
      >
        {children}
        <div role="alert">{saving ? 'Saving…' : error || message}</div>
        <div className="foot">
          <button
            type="button"
            id="cancel"
            onClick={(e) => e.currentTarget.closest('dialog')?.requestClose()}
          >
            Cancel
          </button>
          <button className="primary" type="submit">
            {label}
          </button>
        </div>
      </form>
    </Modal>
  )
}

export type Draft = { entry?: Entry; prompt?: string; mode: Mode }
export function JournalEditor({
  entry,
  mode,
  prompt,
  done,
  close,
}: Controls & Draft) {
  const picker = useRef<HTMLInputElement>(null)
  const text = useRef<HTMLTextAreaElement>(null)
  const [files, setFiles] = useState<(File | Attachment)[]>(entry?.files ?? [])
  const [recording, setRecording] = useState<'Voice' | 'Video'>()
  const [error, setError] = useState('')
  function capture(kind: Mode) {
    if (recording) return
    setError('')
    if (kind === 'Write') text.current?.focus()
    else if (kind === 'Upload') picker.current?.click()
    else setRecording(kind)
  }
  useEffect(() => capture(mode), [mode])
  const finish = useCallback((file?: File, error?: string) => {
    setRecording(undefined)
    if (file) setFiles((old) => [...old, file])
    setError(error ?? '')
  }, [])
  async function save(data: FormData) {
    data.set('id', entry?.id ?? '')
    data.set('version', entry?.version ?? '')
    data.set('ai_access', String(data.has('ai_access')))
    data.set(
      'keep',
      files.flatMap((f) => (f instanceof File ? [] : [f.filename])).join(','),
    )
    for (const f of files) if (f instanceof File) data.append('files', f)
    await api.save(data)
    done('Entry saved')
  }
  return (
    <Editor
      title={entry ? 'Edit entry' : 'New entry'}
      label="Save entry"
      save={save}
      close={close}
      dirty={files !== entry?.files && (!!entry || files.length > 0)}
      busy={!!recording}
      error={error}
      clearError={() => setError('')}
    >
      <input
        name="date"
        aria-label="Entry date"
        type="date"
        required
        defaultValue={entry?.date || new Date().toLocaleDateString('sv-SE')}
      />
      <input
        name="title"
        placeholder="Add a title"
        aria-label="Title"
        defaultValue={entry?.title ?? prompt}
      />
      <textarea
        ref={text}
        name="body"
        aria-label="Journal text"
        placeholder="Start writing…"
        defaultValue={entry?.body}
      />
      {recording && <Recorder kind={recording} finish={finish} />}
      <div id="files">
        {files.map((file, i) => (
          <div
            className="file"
            key={file instanceof File ? file.name + i : file.filename}
          >
            <Playback file={file} id={entry?.id ?? ''} />
            <button
              type="button"
              data-drop={i}
              aria-label="Remove file"
              onClick={() => setFiles(files.filter((_, j) => i !== j))}
            >
              <X />
            </button>
          </div>
        ))}
      </div>
      <input
        ref={picker}
        hidden
        multiple
        type="file"
        onChange={(e) => {
          const added = Array.from(e.target.files ?? [])
          setFiles((old) => [...old, ...added])
          e.target.value = ''
        }}
      />
      <Actions choose={capture} />
      <label>
        Tags
        <input
          name="tags"
          placeholder="Family, travel, everyday life"
          defaultValue={entry?.tags}
        />
      </label>
      <label>
        Legacy preview for
        <input
          name="recipient"
          placeholder="Private to me"
          defaultValue={entry?.recipient}
        />
      </label>
      <small>
        Leave blank to keep private. A name enables preview with all
        attachments.
      </small>
      <label className="check">
        <input
          type="checkbox"
          name="ai_access"
          defaultChecked={entry?.ai_access}
        />{' '}
        Allow future local AI processing
      </label>
    </Editor>
  )
}

export function SourceEditor({
  record,
  close,
  done,
}: Controls & { record?: Note }) {
  const [initial] = useState(() =>
    initialSource(record?.id ?? crypto.randomUUID(), record),
  )
  const [source, setSource] = useState(initial)
  async function save(data: FormData) {
    await api.saveRecord(String(data.get('file')), source, record)
    done('Record saved')
  }
  return (
    <Editor
      title={record ? 'Edit record' : 'New record'}
      label="Save record"
      close={close}
      save={save}
    >
      <label>
        Vault path
        <input
          name="file"
          required
          defaultValue={record?.file ?? 'knowledge/new-record.md'}
          readOnly={!!record}
          onChange={(e) => {
            if (
              !record &&
              (source === initial || source === initial.slice(4, -4))
            )
              setSource(
                /\.ya?ml$/i.test(e.target.value)
                  ? initial.slice(4, -4)
                  : initial,
              )
          }}
        />
      </label>
      <label>
        Markdown or YAML
        <textarea
          className="source"
          name="source"
          spellCheck={false}
          value={source}
          onChange={(e) => setSource(e.target.value)}
        />
      </label>
      <small>Use [[Title]] for links. Keep the record ID when editing.</small>
    </Editor>
  )
}
