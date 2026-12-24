import type { Entry, Note } from './api'
export const pretty = (date: string) =>
  new Date(date + 'T12:00').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
export function matches(e: Entry, query: string, type: string) {
  return (
    [e.title, e.date, e.tags, e.body, ...e.files.map((f) => f.name)]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()) &&
    (type === 'All formats' ||
      (type === 'Writing' && !!e.body) ||
      (type === 'Attachments' && !!e.files.length) ||
      e.files.some((f) => f.type.startsWith(type.toLowerCase() + '/')))
  )
}
export function initialSource(
  id: string,
  record?: Pick<Note, 'source' | 'file' | 'meta'>,
) {
  if (!record)
    return (
      '---\nid: ' +
      id +
      '\ntitle: New record\nprivacy: private\nai_access: false\nlegacy_access: false\n---\n'
    )
  const { source, file, meta } = record
  if (meta.id) return source
  if (/\.ya?ml$/i.test(file)) return 'id: ' + id + '\n' + source
  if (/^---\r?\n/.test(source))
    return source.replace(/^---\r?\n/, '---\nid: ' + id + '\n')
  return '---\nid: ' + id + '\n---\n' + source
}
