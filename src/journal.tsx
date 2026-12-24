import { Fragment, useState } from 'react'
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Heart,
  Image,
  Mic,
  Paperclip,
  PenLine,
  Plus,
  Shuffle,
  Video,
} from 'lucide-react'
import type { Entry } from './api'
import { Actions, type Mode } from './media'
import { matches, pretty } from './model'
const prompts = [
  [1, 'Memories', 'What place has always felt like home to you?'],
  [5, 'Connection', 'Who made you smile recently, and why?'],
  [3, 'Reflection', 'What would you tell your younger self?'],
  [2, 'Growth', 'When did you last change your mind?'],
  [4, 'Everyday life', 'What does a perfect morning look like?'],
  [0, 'Legacy', 'What story do you want to pass on?'],
] as const

type Props = {
  entries: Entry[]
  view: (entry: Entry) => void
  write: (mode: Mode, prompt?: string) => void
}
function Row({ entry: e, view }: { entry: Entry; view: Props['view'] }) {
  const type = e.files[0]?.type.split('/')[0]
  const Icon = !type
    ? PenLine
    : type === 'audio'
      ? Mic
      : type === 'video'
        ? Video
        : type === 'image'
          ? Image
          : Paperclip
  return (
    <button className="row" data-id={e.id} onClick={() => view(e)}>
      <Icon />
      <div>
        <b>{e.title || e.body || e.files[0]?.name}</b>
        <small>
          {pretty(e.date)} ·{' '}
          {e.files.length ? e.files.length + ' attached' : 'Writing'}
        </small>
      </div>
      <ChevronRight />
    </button>
  )
}
export function Journal({
  entries,
  view,
  write,
  timeline,
}: Props & { timeline: () => void }) {
  const [offset, setOffset] = useState(0)
  return (
    <>
      <section className="hero">
        <div className="date">
          {new Date().toLocaleDateString('en-US', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            year: 'numeric',
          })}
        </div>
        <h1>What’s on your mind?</h1>
        <Actions choose={write} />
      </section>
      {!!entries.length && (
        <>
          <div className="heading">
            <h2>Recent entries</h2>
            <button data-page="Timeline" onClick={timeline}>
              View all <ArrowRight />
            </button>
          </div>
          <div id="recent">
            {entries.slice(0, 3).map((e) => (
              <Row key={e.id} entry={e} view={view} />
            ))}
          </div>
        </>
      )}
      <div className="heading">
        <h2>Journal prompts</h2>
        <button
          id="shuffle"
          onClick={() => setOffset((offset + 1) % prompts.length)}
        >
          <Shuffle />
          Shuffle
        </button>
      </div>
      <div className="cards">
        {[0, 1, 2].map((n) => {
          const index = (n + offset) % prompts.length
          const [photo, category, question] = prompts[index]
          return (
            <button
              className="card"
              key={index}
              data-prompt={index}
              onClick={() => write('Write', question)}
            >
              <img src={'/' + photo + '.jpg'} alt="" />
              <div>
                <small>{category}</small>
                <h3>{question}</h3>
                <span>
                  <ArrowUpRight />
                </span>
              </div>
            </button>
          )
        })}
      </div>
    </>
  )
}

function Heading({ title, write }: { title: string; write: Props['write'] }) {
  return (
    <div className="heading">
      <h2>{title}</h2>
      <button data-mode="Write" onClick={() => write('Write')}>
        <Plus />
        New entry
      </button>
    </div>
  )
}

export function Timeline({ entries, write, view }: Props) {
  const [query, setQuery] = useState('')
  const [format, setFormat] = useState('All formats')
  const rows = entries.filter((e) => matches(e, query, format))
  return (
    <>
      <Heading title="Timeline" write={write} />
      <div className="filters">
        <input
          type="search"
          placeholder="Search entries, tags and files"
          aria-label="Search entries"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select
          aria-label="Format"
          value={format}
          onChange={(e) => setFormat(e.target.value)}
        >
          {[
            'All formats',
            'Writing',
            'Audio',
            'Video',
            'Image',
            'Attachments',
          ].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </div>
      <section id="results">
        {rows.map((e, i) => (
          <Fragment key={e.id}>
            {e.date.slice(0, 7) !== rows[i - 1]?.date.slice(0, 7) && (
              <h3>{pretty(e.date).replace(/ \d+,/, '')}</h3>
            )}
            <Row entry={e} view={view} />
          </Fragment>
        ))}
        {!rows.length && (
          <div className="empty">
            {entries.length
              ? 'No matching entries.'
              : 'Your first entry will appear here.'}
          </div>
        )}
      </section>
    </>
  )
}

export function Legacy({ entries, write, view }: Props) {
  const [selected, setSelected] = useState('')
  const people = [...new Set(entries.map((e) => e.recipient).filter(Boolean))]
  const person = people.includes(selected) ? selected : people[0]
  return (
    <>
      <Heading title="Legacy" write={write} />
      <p>
        Preview the whole entries and attachments you’ve set aside for someone.
        Only you can see this preview.
      </p>
      {person ? (
        <>
          <select
            aria-label="Preview for"
            value={person}
            onChange={(e) => setSelected(e.target.value)}
          >
            {people.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <section id="results">
            {entries
              .filter((e) => e.recipient === person)
              .map((e) => (
                <Row key={e.id} entry={e} view={view} />
              ))}
          </section>
        </>
      ) : (
        <div className="empty">
          <Heart />
          <h3>Who would you like to remember this?</h3>Fill in “Legacy preview
          for” when writing or editing an entry.
        </div>
      )}
    </>
  )
}
