const express = require('express')
const multer = require('multer')
const archiver = require('archiver')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { homedir } = require('node:os')

process.umask(0o077)
const vault = path.resolve(
  process.env.NEO_VAULT || path.join(homedir(), '.neo'),
)
const media = path.join(vault, 'originals')
fs.mkdirSync(media, { recursive: true })
const db = new DatabaseSync(path.join(vault, 'journal.sqlite'))
db.exec(
  'CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, data TEXT NOT NULL)',
)
const list = () =>
  db
    .prepare('SELECT data FROM entries')
    .all()
    .map((row) => JSON.parse(row.data))
const read = (id) =>
  JSON.parse(
    db.prepare('SELECT data FROM entries WHERE id=?').get(id)?.data || 'null',
  )
const upload = multer({
  dest: media,
  limits: { files: 50, fieldSize: 8000000 },
})
const app = express()
const port = Number(process.env.PORT || 4317)
app.use((req, res, next) => {
  const host = req.headers.host
  if (!['127.0.0.1:' + port, 'localhost:' + port].includes(host))
    return res.sendStatus(403)
  if (
    req.headers['sec-fetch-site'] === 'cross-site' ||
    (req.method !== 'GET' && req.headers.origin !== 'http://' + host)
  )
    return res.sendStatus(403)
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; media-src 'self' blob:; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  )
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'no-store')
  next()
})
app.use(express.static(path.join(__dirname, 'public')))
for (const [route, file] of Object.entries({
  'icons.js': 'lucide/dist/umd/lucide.min.js',
  'sans.woff2':
    '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  'serif.woff2':
    '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
}))
  app.get('/' + route, (req, res) =>
    res.sendFile(path.join(__dirname, 'node_modules', file)),
  )

app.get('/entries', (req, res) => res.json(list()))
function discard(files) {
  for (const file of files)
    fs.unlink(path.join(media, file.filename), (err) => {
      if (err && err.code !== 'ENOENT')
        console.error('Could not remove original', file.filename)
    })
}
app.post('/entries', upload.array('files'), (req, res) => {
  const reject = (code, message) => {
    discard(req.files)
    res.status(code).send(message)
  }
  const { id, version, date, title, body, tags, recipient, keep } = req.body
  const old = id ? read(id) : null
  if (id && old?.version !== version)
    return reject(409, 'Entry changed. Reload before editing.')
  if (
    ![id, version, title, date, body, tags, recipient, keep].every(
      (x) => typeof x === 'string',
    ) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(date)
  )
    return reject(400, 'Check the entry and date.')
  const retained = new Set(keep.split(','))
  const previous = old?.files || []
  const files = previous.filter((f) => retained.has(f.filename))
  for (const f of req.files) {
    const name = Buffer.from(f.originalname, 'latin1')
      .toString('utf8')
      .replace(/[\\/\x00-\x1f]/g, '_')
    files.push({ filename: f.filename, name, type: f.mimetype, size: f.size })
  }
  if (!files.length && !title.trim() && !body.trim())
    return reject(400, 'Add a memory or file first.')
  const entry = {
    id: id || randomUUID(),
    version: randomUUID(),
    date,
    title,
    body,
    tags,
    recipient: recipient.trim(),
    created: old?.created || new Date().toISOString(),
    files,
  }
  try {
    db.prepare('INSERT OR REPLACE INTO entries VALUES (?,?)').run(
      entry.id,
      JSON.stringify(entry),
    )
  } catch {
    return reject(500, 'Could not save to the vault.')
  }
  discard(previous.filter((f) => !retained.has(f.filename)))
  res.json(entry)
})
app.delete('/entries/:id/:version', (req, res) => {
  const old = read(req.params.id)
  if (old?.version !== req.params.version) return res.sendStatus(409)
  db.prepare('DELETE FROM entries WHERE id=?').run(old.id)
  discard(old.files)
  res.sendStatus(204)
})
app.get('/media/:id/:key', (req, res) => {
  const f = read(req.params.id)?.files.find(
    (x) => x.filename === req.params.key,
  )
  if (!f) return res.sendStatus(404)
  const original = path.join(media, f.filename)
  if (
    req.query.download ||
    !/^(image\/(jpeg|png|webp|gif|avif)|audio\/(mp4|webm|ogg|mpeg|wav|x-wav|x-m4a)|video\/(mp4|webm|quicktime|ogg))$/.test(
      f.type,
    )
  )
    return res.download(original, f.name)
  res.type(f.type).sendFile(original)
})
app.get('/export', (req, res) => {
  const entries = list()
  const zip = archiver('zip', { store: true })
  zip.on('error', () => res.destroy())
  zip.on('warning', () => res.destroy())
  res.attachment('neo-private-archive.zip')
  zip.pipe(res)
  zip.append(JSON.stringify(entries, null, 2), { name: 'entries.json' })
  for (const e of entries) {
    const folder = e.date + '-' + e.id + '/'
    zip.append(
      '# ' + e.title + '\n\n' + e.date + '\n\n' + e.tags + '\n\n' + e.body,
      { name: folder + 'journal.md' },
    )
    e.files.forEach((f, i) =>
      zip.file(path.join(media, f.filename), {
        name: folder + (i + 1) + '-' + f.name,
      }),
    )
  }
  zip.finalize()
})
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  res
    .status(err.status || 400)
    .send('Could not complete request. Check files and available disk space.')
})
app.listen(port, '127.0.0.1', () =>
  console.log('Neo at http://127.0.0.1:' + port),
)
