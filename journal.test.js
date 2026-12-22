const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn } = require('node:child_process')
const { once } = require('node:events')

test('private entry lifecycle with mixed media', async (t) => {
  const vault = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-test-'))
  const port = 33000 + Math.floor(Math.random() * 20000)
  const origin = 'http://127.0.0.1:' + port
  const child = spawn('uv', ['run', 'python', '-m', 'neo'], {
    env: { ...process.env, PORT: port, NEO_VAULT: vault },
  })
  t.after(async () => {
    if (child.kill()) await once(child, 'exit')
    fs.rmSync(vault, { recursive: true, force: true })
  })
  await once(child.stdout, 'data')
  const request = (url, options = {}) =>
    fetch(origin + url, { headers: { origin }, ...options })
  assert.equal(
    (
      await request('/entries', {
        method: 'POST',
        headers: { origin: 'https://example.com' },
      })
    ).status,
    403,
  )
  const body = new FormData()
  const fields = {
    id: '',
    version: '',
    date: '2026-01-01',
    title: 'test',
    body: 'memory',
    tags: 'winter',
    recipient: '',
    keep: '',
  }
  for (const [k, v] of Object.entries(fields)) body.set(k, v)
  body.append('files', new Blob(['document']), 'record.dat')
  body.append('files', new Blob(['image'], { type: 'image/jpeg' }), 'photo.jpg')
  const save = () => request('/entries', { method: 'POST', body })
  const entry = await (await save()).json()
  assert.equal(entry.files.length, 2)
  const original = '/media/' + entry.id + '/' + entry.files[0].filename
  assert.equal(await (await request(original)).text(), 'document')
  body.delete('files')
  body.set('keep', entry.files[1].filename)
  body.set('id', entry.id)
  body.set('version', entry.version)
  const updated = await (await save()).json()
  assert.equal(updated.files.length, 1)
  assert.equal((await request(original)).status, 404)
  assert.equal((await save()).status, 409)
  const archive = await (await request('/export')).arrayBuffer()
  assert.ok(Buffer.from(archive).includes('journal.md'))
  const remove = (version) =>
    request('/entries/' + entry.id + '/' + version, { method: 'DELETE' })
  assert.equal((await remove(entry.version)).status, 409)
  assert.equal((await remove(updated.version)).status, 204)
  assert.deepEqual(await (await request('/entries')).json(), [])
})
