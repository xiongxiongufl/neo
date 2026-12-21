const express = require('express')
const multer = require('multer')
const { ZipFile } = require('yazl')
const chokidar = require('chokidar')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { validDate, journalPath, journalSource } = require('./records')

process.umask(0o077)
const vault = require('./vault')
const { safe, fail, read, rebuild } = vault
const media = safe('.derived')
if (process.argv.includes('--rebuild')) {
  console.log(rebuild())
  process.exit(0)
}
rebuild()
let debounce
const watcher = chokidar.watch(vault.root, {
  ignoreInitial: true,
  followSymlinks: false,
  ignored: (file) => vault.ignored(path.relative(vault.root, file)),
})
watcher.on('ready', rebuild)
watcher.on('all', () => {
  clearTimeout(debounce)
  debounce = setTimeout(() => {
    try {
      rebuild()
    } catch {
      console.error('Vault refresh failed')
    }
  }, 150)
})
watcher.on('error', () => console.error('Vault watcher error'))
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
    "default-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; img-src 'self' blob: data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  )
  res.set('X-Content-Type-Options', 'nosniff')
  res.set('Cache-Control', 'no-store')
  next()
})
app.use(express.static(path.join(__dirname, 'public')))
for (const [route, file] of Object.entries({
  'network.js': 'vis-network/standalone/umd/vis-network.min.js',
  'icons.js': 'lucide/dist/umd/lucide.min.js',
  'sans.woff2':
    '@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2',
  'serif.woff2':
    '@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2',
}))
  app.get('/' + route, (req, res) =>
    res.sendFile(path.join(__dirname, 'node_modules', file)),
  )

const journals = () =>
  vault
    .list()
    .filter((r) => r.journal)
    .map(({ meta, source, ...entry }) => entry)
app.get('/entries', (req, res) => res.json(journals()))
app.get('/vault', (req, res) => res.json(vault.status()))
app.post('/vault/rebuild', (req, res) => res.json(rebuild()))
app.get('/records', (req, res) =>
  res.json(
    vault
      .search(req.query.q)
      .map(({ id, title, file, type, version, journal }) => ({
        id,
        title,
        file,
        type,
        version,
        journal,
      })),
  ),
)
app.get('/records/:id', (req, res) => {
  const record = read(req.params.id)
  if (!record) return res.sendStatus(404)
  res.json(record)
})
app.post('/records', express.json({ limit: '8mb' }), (req, res) =>
  res.json(vault.saveRecord(req.body)),
)
app.get('/graph', (req, res) => {
  const date = req.query.date
  if (date && !validDate(date)) fail('Invalid date')
  const edges = vault
    .edges()
    .filter(
      (edge) =>
        !date ||
        ((!edge.valid_from || edge.valid_from <= date) &&
          (!edge.valid_until || date < edge.valid_until)),
    )
  res.json({
    edges,
    nodes: vault.list().map(({ id, title, file, type, body, files }) => ({
      id,
      title: title || body.slice(0, 40) || files[0]?.name || file,
      file,
      type,
    })),
  })
})

function removeDetached(files) {
  if (!files.length) return
  const records = vault.list()
  for (const file of files) {
    if (
      !/^media\/(audio|video|photos|documents)\/[a-f0-9]{32}(\.[a-z0-9]+)?$/i.test(
        file.path,
      )
    )
      continue
    if (
      records.some(
        (r) =>
          r.files.some((f) => f.path === file.path) ||
          r.source.includes(path.basename(file.path)),
      )
    )
      continue
    fs.rmSync(safe(file.path), { force: true })
  }
}
app.post('/entries', upload.array('files'), (req, res) => {
  const staged = []
  let committed = false
  try {
    const { id, version, date, title, body, tags, recipient, keep, ai_access } =
      req.body
    if (
      ![id, version, title, date, body, tags, recipient, keep].every(
        (x) => typeof x === 'string',
      ) ||
      !validDate(date)
    )
      fail('Check the entry and date.')
    const old = id ? vault.recordForEdit(id, version) : null
    if (old && !old.journal) fail('Expected journal entry')
    const retained = new Set(keep.split(','))
    const files = (old?.meta.files || []).filter((f) =>
      retained.has(f.filename),
    )
    if (!files.length && !req.files.length && !title.trim() && !body.trim())
      fail('Add a memory or file first.')
    for (const f of req.files) {
      const name = Buffer.from(f.originalname, 'latin1')
        .toString('utf8')
        .replace(/[\\/\x00-\x1f]/g, '_')
      const file = {
        filename: f.filename,
        name,
        type: f.mimetype,
        size: f.size,
      }
      file.path = vault.mediaPath(file)
      const dest = safe(file.path)
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.linkSync(f.path, dest)
      staged.push(dest)
      files.push(file)
    }
    const entry = {
      id: id || randomUUID(),
      date,
      title,
      body,
      tags,
      recipient: recipient.trim(),
      ai_access:
        ai_access === undefined ? old?.ai_access : ai_access === 'true',
      created: old?.created || new Date().toISOString(),
      files,
    }
    const file = old?.file || journalPath(date, entry.id)
    vault.atomic(file, journalSource(entry, old?.meta), old?.version)
    committed = true
    rebuild()
    removeDetached((old?.files || []).filter((f) => !retained.has(f.filename)))
    const saved = read(entry.id)
    if (!saved) fail('Saved file needs review in vault settings', 409)
    res.json({ ...entry, version: saved.version })
  } finally {
    for (const f of req.files) fs.rmSync(f.path, { force: true })
    if (!committed) for (const dest of staged) fs.rmSync(dest, { force: true })
  }
})
app.delete('/entries/:id/:version', (req, res) => {
  const old = vault.recordForEdit(req.params.id, req.params.version)
  if (!old.journal) fail('Expected journal entry')
  fs.unlinkSync(safe(old.file))
  rebuild()
  removeDetached(old.files)
  res.sendStatus(204)
})
app.get('/media/:id/:key', (req, res) => {
  const f = read(req.params.id)?.files.find(
    (x) => x.filename === req.params.key,
  )
  if (!f || f.missing) return res.sendStatus(404)
  const original = safe(f.path)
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
  rebuild()
  const zip = new ZipFile()
  zip.on('error', () => res.destroy())
  res.attachment('neo-private-archive.zip')
  zip.outputStream.pipe(res)
  const entries = journals()
  zip.addBuffer(Buffer.from(JSON.stringify(entries, null, 2)), 'entries.json')
  for (const e of entries) {
    zip.addBuffer(
      Buffer.from(
        '# ' + e.title + '\n\n' + e.date + '\n\n' + e.tags + '\n\n' + e.body,
      ),
      e.date + '-' + e.id + '/journal.md',
    )
  }
  for (const file of vault.sources())
    zip.addFile(safe(file), file, { compress: !file.startsWith('media/') })
  zip.end()
})
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err)
  res
    .status(err.status || 400)
    .type('text')
    .send(
      err.status
        ? err.message
        : 'Could not complete request. Check files and available disk space.',
    )
})
app.listen(port, '127.0.0.1', () =>
  console.log('Neo at http://127.0.0.1:' + port),
)
