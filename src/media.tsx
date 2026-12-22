import { useState, useRef, useEffect } from 'react'
import { PenLine, Mic, Video, Paperclip, Download } from 'lucide-react'
import { api, type Attachment } from './api'

const modes = { Write: PenLine, Voice: Mic, Video, Upload: Paperclip }
export type Mode = keyof typeof modes
export function Actions({ choose }: { choose: (mode: Mode) => void }) {
  return (
    <div className="actions">
      {(Object.keys(modes) as Mode[]).map((mode) => {
        const Icon = modes[mode]
        return (
          <button
            type="button"
            key={mode}
            data-mode={mode}
            onClick={() => choose(mode)}
          >
            <Icon />
            {mode}
          </button>
        )
      })}
    </div>
  )
}

export function Playback({
  file,
  id,
}: {
  file: File | Attachment
  id: string
}) {
  const [blob, setBlob] = useState('')
  useEffect(() => {
    if (file instanceof File) {
      const url = URL.createObjectURL(file)
      setBlob(url)
      return () => URL.revokeObjectURL(url)
    }
  }, [file])
  if ('missing' in file && file.missing) return <>Missing file · {file.name}</>
  const url = file instanceof File ? blob : api.media(id, file)
  if (!url) return null
  return (
    <>
      {file.type.startsWith('image/') && !file.type.includes('svg') && (
        <img src={url} alt={file.name} />
      )}
      {file.type.startsWith('audio/') && <audio controls src={url} />}
      {file.type.startsWith('video/') && (
        <video controls playsInline src={url} />
      )}
      <a
        download={file.name}
        href={url + (file instanceof File ? '' : '?download=1')}
      >
        <Download />
        {file.name}
      </a>
    </>
  )
}

export function Recorder({
  kind,
  finish,
}: {
  kind: 'Video' | 'Voice'
  finish: (file?: File, error?: string) => void
}) {
  const preview = useRef<HTMLVideoElement>(null)
  const [recorder, setRecorder] = useState<MediaRecorder>()
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    let active = true,
      stream: MediaStream | undefined,
      timer: number | undefined
    const release = () => {
      window.clearInterval(timer)
      stream?.getTracks().forEach((track) => track.stop())
    }
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: kind === 'Video',
        })
        if (!active) return release()
        const device = new MediaRecorder(stream)
        const chunks: Blob[] = []
        device.ondataavailable = (event) => {
          if (event.data.size) chunks.push(event.data)
        }
        device.onstop = () => {
          if (!active) return
          const type = device.mimeType.split(';')[0]
          if (chunks.length)
            finish(
              new File(
                chunks,
                kind + '-' + Date.now() + '.' + type.split('/')[1],
                { type },
              ),
            )
          else finish(undefined, 'No recording captured. Try again.')
        }
        device.onerror = () => {
          if (active) finish(undefined, 'Recording failed. Try again.')
        }
        if (preview.current) preview.current.srcObject = stream
        device.start(1000)
        setRecorder(device)
        const started = Date.now()
        timer = window.setInterval(
          () => setSeconds(Math.floor((Date.now() - started) / 1000)),
          1000,
        )
      } catch {
        if (active)
          finish(
            undefined,
            'Recording unavailable. Check device permissions or upload a recording.',
          )
      }
    }
    start()
    return () => {
      active = false
      release()
    }
  }, [kind, finish])
  return (
    <div id="recorder">
      {kind === 'Video' && (
        <video ref={preview} hidden={!recorder} autoPlay playsInline muted />
      )}
      {recorder ? (
        <button
          type="button"
          className="stop"
          onClick={() => {
            if (recorder.state !== 'inactive') recorder.stop()
          }}
        >
          Stop recording · {seconds}s
        </button>
      ) : (
        'Waiting for device access…'
      )}
    </div>
  )
}
