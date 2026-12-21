const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const YAML = require('yaml')

const digest = (value) => createHash('sha256').update(value).digest('hex')
const validId = (id) =>
  typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)
const datePattern = /^\d{4}-\d\d-\d\d$/
const validDate = (value) =>
  typeof value === 'string' &&
  datePattern.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value)
const yaml = (file) => /\.ya?ml$/i.test(file)
const serialize = (value) => YAML.stringify(value, { lineWidth: 0 })

function parseRecord(file, source, created) {
  const front = /^---\r?\n([\s\S]*?)^---[ \t]*(?:\r?\n|$)/m.exec(source)
  const structured = yaml(file)
  const hasHeader = !structured && /^---\r?\n/.test(source)
  if (hasHeader && !front) throw Error('Unclosed front matter')
  const data = structured ? source : hasHeader ? front[1] : ''
  const meta = data.trim() ? YAML.parse(data, { maxAliasCount: 0 }) : {}
  if (!meta || typeof meta !== 'object' || Array.isArray(meta))
    throw Error('Expected YAML fields')
  const body = structured
    ? ''
    : hasHeader
      ? source.slice(front[0].length)
      : source
  const journal = file.startsWith('memory/journal/') && !structured
  const id = meta.id ?? digest(file)
  if (!validId(id)) throw Error('Invalid record ID')
  for (const key of ['title', 'created', 'recipient', 'type']) {
    if (meta[key] != null && typeof meta[key] !== 'string')
      throw Error('Invalid ' + key)
  }
  const date =
    meta.date ??
    (validDate(path.basename(file).slice(0, 10))
      ? path.basename(file).slice(0, 10)
      : created.slice(0, 10))
  if (journal && !validDate(date)) throw Error('Invalid journal date')
  const files = meta.files ?? []
  if (
    !Array.isArray(files) ||
    files.some(
      (f) =>
        !f ||
        !validId(f.filename) ||
        typeof f.name !== 'string' ||
        typeof f.type !== 'string' ||
        typeof f.path !== 'string' ||
        !f.path.startsWith('media/'),
    )
  )
    throw Error('Invalid attachment')
  const title = meta.title ?? path.parse(file).name
  const tags = Array.isArray(meta.tags)
    ? meta.tags.join(', ')
    : String(meta.tags ?? '')
  const legacy = meta.privacy === 'legacy' && meta.legacy_access === true
  return {
    file,
    source,
    meta,
    journal,
    id,
    version: digest(source),
    title,
    body,
    tags,
    date,
    created: meta.created || created,
    type: meta.type || (journal ? 'journal' : file.split('/')[0]),
    files,
    recipient: legacy ? meta.recipient || '' : '',
    ai_access: meta.ai_access === true,
  }
}

function journalSource(entry, previous = {}) {
  const { id, date, title, created, recipient, files, ai_access } = entry
  const meta = {
    ...previous,
    id,
    type: 'journal',
    date,
    title,
    created,
    tags: entry.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean),
    privacy: recipient ? 'legacy' : 'private',
    legacy_access: Boolean(recipient),
    recipient,
    ai_access: ai_access === true,
    files,
  }
  return '---\n' + serialize(meta) + '---\n' + entry.body
}
function journalPath(date, id) {
  return (
    'memory/journal/' +
    date.slice(0, 4) +
    '/' +
    date.slice(5, 7) +
    '/' +
    date +
    '-' +
    id +
    '.md'
  )
}
function template(file) {
  const meta = {
    id: randomUUID(),
    title: path.parse(file).name.replaceAll('-', ' '),
    privacy: 'private',
    ai_access: false,
    legacy_access: false,
  }
  const defaults = {
    'core/identity.yaml': { name: '', languages: [], values: [] },
    'knowledge/skills.yaml': { skills: [] },
    'legacy/permissions.yaml': { recipients: [], release_enabled: false },
    'graph/ontology.yaml': {
      relations: [
        'mentions',
        'knows',
        'created',
        'influenced',
        'believes',
        'participated_in',
      ],
    },
  }
  return yaml(file)
    ? serialize({ ...meta, ...defaults[file] })
    : '---\n' + serialize(meta) + '---\n'
}

function graphFor(records, issues) {
  const aliases = new Map()
  const byId = new Map(records.map((r) => [r.id, r]))
  const stem = (name) => name.replace(/\.(md|ya?ml)$/i, '').toLowerCase()
  for (const record of records) {
    for (const name of [
      record.file,
      path.basename(record.file),
      record.title,
    ]) {
      if (!name) continue
      const key = stem(name)
      if (!aliases.has(key)) aliases.set(key, record.id)
      else if (aliases.get(key) !== record.id) aliases.set(key, null)
    }
  }
  const edges = []
  function resolve(record, raw) {
    if (typeof raw !== 'string') return
    let name = raw.split(/[|#]/)[0].trim()
    try {
      name = decodeURIComponent(name)
    } catch {
      return
    }
    if (byId.has(name)) return name
    return (
      aliases.get(stem(path.join(path.dirname(record.file), name))) ||
      aliases.get(stem(name))
    )
  }
  for (const record of records) {
    const report = (message) => issues.push({ file: record.file, message })
    const links = record.meta.relationships ?? []
    if (!Array.isArray(links)) report('Expected a list of relationships')
    function connect(link) {
      const target = resolve(record, link?.target)
      const from = link?.source ? resolve(record, link.source) : record.id
      const start = link?.valid_from ?? null,
        end = link?.valid_until ?? null
      if (!from || !target)
        return report('Unresolved link to ' + String(link?.target))
      if (
        (start !== null && !validDate(start)) ||
        (end !== null && !validDate(end)) ||
        (start && end && end < start)
      )
        return report('Invalid relationship dates')
      const evidence = Array.isArray(link.evidence) ? link.evidence : []
      const references = evidence.map((item) => resolve(record, item))
      if (references.includes(undefined) || references.includes(null))
        report('Unresolved evidence')
      edges.push({
        from,
        to: target,
        type: typeof link.type === 'string' ? link.type : 'mentions',
        valid_from: start,
        valid_until: end,
        evidence: references.filter(Boolean),
        record: record.id,
      })
    }
    if (Array.isArray(links)) links.forEach(connect)
    for (const match of record.body.matchAll(
      /\[\[([^\]\n]+)\]\]|\[[^\]\n]*\]\(([^)\n]+)\)/g,
    )) {
      const name = match[1] || match[2]
      if (
        !/^(?:[a-z]+:|#)/i.test(name) &&
        !(/\.[a-z0-9]+$/i.test(name) && !/\.(md|ya?ml)$/i.test(name))
      )
        connect({ target: name })
    }
  }
  return edges
}
module.exports = {
  digest,
  parseRecord,
  validId,
  validDate,
  template,
  journalSource,
  journalPath,
  graphFor,
}
