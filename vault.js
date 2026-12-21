const fs = require('node:fs')
const path = require('node:path')
const { homedir } = require('node:os')
const { randomUUID, createHash } = require('node:crypto')
const { DatabaseSync } = require('node:sqlite')
const YAML = require('yaml')
const {
  digest,
  parseRecord,
  validId,
  validDate,
  template,
  journalSource,
  journalPath,
  graphFor,
} = require('./records')

const root = path.resolve(process.env.NEO_VAULT || path.join(homedir(), 'Neo'))
const oldRoot = process.env.NEO_VAULT ? root : path.join(homedir(), '.neo')
const groups =
  'core knowledge professional personal relationships memory media behavior graph legacy'.split(
    ' ',
  )
const folders =
  `knowledge/beliefs knowledge/mental-models professional/education professional/projects
personal/goals personal/health personal/finances relationships/people relationships/organizations
memory/journal memory/decisions memory/events memory/reflections media/audio media/video media/photos
media/documents media/transcripts behavior/writing-samples behavior/conversations graph/relationships
legacy/letters`.split(/\s+/)
const templates =
  `core/identity.yaml core/biography.md core/personality.yaml core/communication.md core/values.md
knowledge/worldview.md knowledge/skills.yaml professional/resume.md personal/routines.md graph/ontology.yaml
legacy/wishes.md legacy/permissions.yaml legacy/reconstruction.md`.split(/\s+/)
const ignored = (file) =>
  file
    .split('/')
    .some(
      (name) => name.startsWith('.') || /(~|\.tmp|\.swp|\.bak)$/i.test(name),
    )
const fail = (message, status = 400) => {
  throw Object.assign(Error(message), { status })
}
function safe(file) {
  let current = root
  for (const segment of file.split('/')) {
    if (
      !segment ||
      segment === '.' ||
      segment === '..' ||
      segment.includes('\\') ||
      segment.includes('\0')
    )
      fail('Invalid vault path')
    current = path.join(current, segment)
    if (fs.lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      fail('Symlink excluded')
  }
  return current
}
function mkdir(dir) {
  fs.mkdirSync(safe(dir), { recursive: true })
}
function atomic(file, source, expected) {
  const target = safe(file)
  const dir = path.dirname(target)
  fs.mkdirSync(dir, { recursive: true })
  const temp = path.join(dir, '.' + randomUUID() + '.tmp')
  try {
    fs.writeFileSync(temp, source, { flag: 'wx', flush: true })
    if (expected) {
      check(file, expected)
      fs.renameSync(temp, target)
    } else {
      if (fs.existsSync(target)) fail('Path already exists', 409)
      fs.linkSync(temp, target)
    }
  } finally {
    fs.rmSync(temp, { force: true })
  }
}
function check(file, version) {
  const target = safe(file)
  if (!fs.existsSync(target) || digest(fs.readFileSync(target)) !== version)
    fail('File changed on disk. Copy your edits before reloading.', 409)
}
function hashFile(file) {
  const hash = createHash('sha256')
  const buffer = Buffer.alloc(1024 * 1024)
  const fd = fs.openSync(file, 'r')
  try {
    let size
    while ((size = fs.readSync(fd, buffer)))
      hash.update(buffer.subarray(0, size))
    return hash.digest('hex')
  } finally {
    fs.closeSync(fd)
  }
}
function mediaPath(f) {
  const folder =
    { audio: 'audio', video: 'video', image: 'photos' }[f.type.split('/')[0]] ||
    'documents'
  const ext = path.extname(f.name)
  return (
    'media/' +
    folder +
    '/' +
    f.filename +
    (/^\.[a-z0-9]{1,12}$/i.test(ext) ? ext : '')
  )
}
function migrate() {
  const database = path.join(oldRoot, 'journal.sqlite')
  const marker = 'MIGRATION.yaml'
  if (!fs.existsSync(database) || fs.existsSync(safe(marker))) return
  const old = new DatabaseSync(database, { readOnly: true })
  try {
    const rows = old.prepare('SELECT data FROM entries').all()
    for (const row of rows) {
      const entry = JSON.parse(row.data)
      if (!validId(entry.id) || !validDate(entry.date))
        fail('Invalid legacy record')
      for (const file of entry.files) {
        if (!validId(file.filename)) fail('Invalid legacy attachment')
        const original = path.join(oldRoot, 'originals', file.filename)
        if (!fs.lstatSync(original).isFile()) fail('Missing legacy file')
        file.path = mediaPath(file)
        const target = safe(file.path)
        if (!fs.existsSync(target)) {
          const tmp = safe('.derived/' + randomUUID())
          try {
            fs.copyFileSync(original, tmp)
            fs.linkSync(tmp, target)
          } finally {
            fs.rmSync(tmp, { force: true })
          }
        }
        if (hashFile(target) !== hashFile(original))
          fail('Migration file mismatch')
      }
      const file = journalPath(entry.date, entry.id)
      const source = journalSource(entry)
      if (!fs.existsSync(safe(file))) atomic(file, source)
      check(file, digest(source))
      parseRecord(file, source, entry.created)
    }
    atomic(
      marker,
      YAML.stringify({ version: 1, entries: rows.length, verified: true }),
    )
  } finally {
    old.close()
  }
}

fs.mkdirSync(root, { recursive: true })
if (fs.lstatSync(root).isSymbolicLink()) fail('Choose a regular directory')
mkdir('.derived')
if (!fs.existsSync(safe('MANIFEST.yaml'))) {
  for (const dir of folders) mkdir(dir)
  for (const file of templates)
    if (!fs.existsSync(safe(file))) atomic(file, template(file))
  if (!fs.existsSync(safe('README.md')))
    atomic('README.md', fs.readFileSync(path.join(__dirname, 'vault-guide.md')))
  atomic('MANIFEST.yaml', YAML.stringify({ format: 'neo', version: 1 }))
}
if (YAML.parse(fs.readFileSync(safe('MANIFEST.yaml'), 'utf8'))?.version !== 1)
  fail('Unsupported vault version')
for (const dir of ['audio', 'photos', 'video', 'documents'])
  mkdir('media/' + dir)
migrate()
const db = new DatabaseSync(safe('.derived/index.sqlite'))
db.exec(`CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, data TEXT);
CREATE TABLE IF NOT EXISTS edges(data TEXT);
CREATE VIRTUAL TABLE IF NOT EXISTS search USING fts5(id UNINDEXED, file, content);`)
function* walk(dir) {
  if (
    fs
      .lstatSync(path.join(root, dir), { throwIfNoEntry: false })
      ?.isSymbolicLink()
  )
    return
  const folder = safe(dir)
  if (!fs.existsSync(folder)) return
  for (const item of fs.readdirSync(folder, { withFileTypes: true })) {
    const file = dir + '/' + item.name
    if (ignored(file) || item.isSymbolicLink()) continue
    if (item.isDirectory()) yield* walk(file)
    else if (item.isFile()) yield file
  }
}
function* rootNotes() {
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (
      item.isFile() &&
      !ignored(item.name) &&
      /\.(md|ya?ml)$/i.test(item.name) &&
      !['README.md', 'MIGRATION.yaml', 'MANIFEST.yaml'].includes(item.name)
    )
      yield item.name
  }
}
function* sources() {
  yield* rootNotes()
  for (const file of ['README.md', 'MANIFEST.yaml', 'MIGRATION.yaml'])
    if (fs.existsSync(safe(file))) yield file
  for (const dir of groups) yield* walk(dir)
}
let status = {}
function rebuild() {
  const issues = [],
    records = [],
    counts = new Map()
  for (const folder of [...groups, ''])
    for (const file of folder ? walk(folder) : rootNotes()) {
      if (folder === 'media' && !file.startsWith('media/transcripts/')) continue
      if (!/\.(md|ya?ml)$/i.test(file)) continue
      try {
        const target = safe(file)
        const record = parseRecord(
          file,
          fs.readFileSync(target, 'utf8'),
          fs.statSync(target).birthtime.toISOString(),
        )
        record.files = record.files.map((f) => ({ ...f }))
        for (const attachment of record.files) {
          if (
            !fs
              .statSync(safe(attachment.path), { throwIfNoEntry: false })
              ?.isFile()
          ) {
            attachment.missing = true
            issues.push({
              file,
              message: 'Missing attachment ' + attachment.name,
            })
          }
        }
        records.push(record)
        counts.set(record.id, (counts.get(record.id) || 0) + 1)
      } catch (err) {
        issues.push({ file, message: err.message.split('\n')[0] })
      }
    }
  const unique = records.filter((r) => {
    if (counts.get(r.id) === 1) return true
    issues.push({ file: r.file, message: 'Duplicate ID ' + r.id })
    return false
  })
  const edges = graphFor(unique, issues)
  db.exec('BEGIN')
  try {
    db.exec('DELETE FROM records; DELETE FROM edges; DELETE FROM search')
    const insert = db.prepare('INSERT INTO records VALUES (?,?)')
    const index = db.prepare('INSERT INTO search VALUES (?,?,?)')
    for (const record of unique) {
      insert.run(record.id, JSON.stringify(record))
      index.run(record.id, record.file, record.source)
    }
    const link = db.prepare('INSERT INTO edges VALUES (?)')
    for (const edge of edges) link.run(JSON.stringify(edge))
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  status = {
    root,
    issues,
    count: unique.length,
    edges: edges.length,
    revision: randomUUID(),
  }
  return status
}
const list = () =>
  db
    .prepare('SELECT data FROM records')
    .all()
    .map((row) => JSON.parse(row.data))
function search(query) {
  const words = String(query || '').match(/[\p{L}\p{N}]+/gu)
  if (!words) return list()
  const match = words
    .slice(0, 32)
    .map((word) => '"' + word + '"*')
    .join(' AND ')
  return db
    .prepare(
      'SELECT data FROM search JOIN records USING(id) WHERE search MATCH ? ORDER BY rank',
    )
    .all(match)
    .map((row) => JSON.parse(row.data))
}
const edges = () =>
  db
    .prepare('SELECT data FROM edges')
    .all()
    .map((row) => JSON.parse(row.data))
const read = (id) =>
  JSON.parse(
    db.prepare('SELECT data FROM records WHERE id=?').get(id)?.data || 'null',
  )
function recordForEdit(id, version) {
  const record = read(id)
  if (!record || record.version !== version)
    fail('Record changed. Copy your edits before reloading.', 409)
  check(record.file, version)
  return record
}
function saveRecord({ file, id, source, version }) {
  if (
    typeof file !== 'string' ||
    typeof source !== 'string' ||
    (file.includes('/') && !groups.includes(file.split('/')[0])) ||
    ['readme.md', 'migration.yaml', 'manifest.yaml'].includes(
      file.toLowerCase(),
    ) ||
    ignored(file) ||
    (file.startsWith('media/') && !file.startsWith('media/transcripts/')) ||
    !/^.+\.(md|ya?ml)$/i.test(file) ||
    file.startsWith('memory/journal/')
  )
    fail('Choose a Markdown or YAML path in a knowledge folder')
  const previous = id ? recordForEdit(id, version) : null
  if (previous && previous.file !== file) fail('File moved', 409)
  let record
  try {
    record = parseRecord(file, source, new Date().toISOString())
  } catch (err) {
    fail(err.message)
  }
  for (const f of record.files) safe(f.path)
  if (!record.meta.id || (previous && record.id !== id))
    fail('Keep the stable record ID')
  if (!previous && read(record.id)) fail('Duplicate record ID', 409)
  atomic(file, source, previous?.version)
  rebuild()
  return read(record.id)
}
module.exports = {
  safe,
  root,
  ignored,
  search,
  sources,
  list,
  edges,
  read,
  recordForEdit,
  atomic,
  saveRecord,
  rebuild,
  mediaPath,
  fail,
  status: () => status,
}
