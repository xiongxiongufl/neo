const test = require('node:test')
const assert = require('node:assert/strict')
const { spawn, execFileSync } = require('node:child_process')
const { DatabaseSync } = require('node:sqlite')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { once } = require('node:events')
const { setTimeout: pause } = require('node:timers/promises')

function createVault() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neo-vault-'))
  const env = { ...process.env, NEO_VAULT: root }
  const run = () =>
    execFileSync('uv', ['run', 'python', '-m', 'neo', '--rebuild'], { env })
  return { root, env, run }
}
async function serve(t, env) {
  const port = 53000 + Math.floor(Math.random() * 10000)
  const origin = 'http://127.0.0.1:' + port
  const child = spawn('uv', ['run', 'python', '-m', 'neo'], {
    env: { ...env, PORT: port },
  })
  child.stderr.pipe(process.stderr)
  t.after(async () => {
    if (child.kill()) await once(child, 'exit')
  })
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Server stopped')
    }),
  ])
  const request = (route, options = {}) =>
    fetch(origin + route, {
      ...options,
      headers: { origin, ...options.headers },
    })
  const json = async (route) => (await request(route)).json()
  const rebuild = async () =>
    (await request('/vault/rebuild', { method: 'POST' })).json()
  return { request, json, rebuild }
}
test('legacy migration verifies originals and cannot resurrect a deleted note', (t) => {
  const { root, run } = createVault()
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const db = new DatabaseSync(path.join(root, 'journal.sqlite'))
  const entry = {
    id: 'abcd',
    date: '2024-04-01',
    title: 'Hello',
    created: '2024-04-01T12:00:00Z',
    tags: 'one, two',
    recipient: 'A',
    body: '日记\nhello',
    files: [{ filename: 'abc', name: 'song.mp3', type: 'audio/mpeg' }],
  }
  db.exec('CREATE TABLE entries(data TEXT)')
  db.prepare('INSERT INTO entries VALUES(?)').run(JSON.stringify(entry))
  db.close()
  fs.mkdirSync(path.join(root, 'originals'))
  fs.writeFileSync(path.join(root, 'originals/abc'), 'voice')
  run()
  const file = path.join(root, 'memory/journal/2024/04/2024-04-01-abcd.md')
  const note = fs.readFileSync(file, 'utf8')
  assert.ok(note.endsWith(entry.body))
  assert.match(note, /legacy_access: true/)
  assert.equal(
    fs.readFileSync(path.join(root, 'media/audio/abc.mp3'), 'utf8'),
    'voice',
  )
  fs.unlinkSync(file)
  fs.rmSync(path.join(root, '.derived'), { recursive: true })
  run()
  assert.equal(fs.existsSync(file), false)
  assert.equal(
    fs.readFileSync(path.join(root, 'originals/abc'), 'utf8'),
    'voice',
  )
})
test('external notes, conflicts, temporal links, export and privacy', async (t) => {
  const { root, env } = createVault()
  const { request, json, rebuild } = await serve(t, env)
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'memory/journal/diary.md')
  const write = (source) => fs.writeFileSync(file, source)
  const source =
    '---\nid: test\nrecipient: Alice\nprivacy: private\nlegacy_access: true\ncustom: kept\nrelationships:\n  - target: identity\n    type: knows\n    valid_from: 2020-01-01\n    valid_until: 2021-01-01\n    evidence: [values]\n---\n[[skills]] [work](../../professional/resume.md)'
  write(source)
  await rebuild()
  const [entry] = await json('/entries')
  assert.equal(entry.recipient, '')
  assert.equal((await json('/graph?date=2020-12-31')).edges.length, 3)
  assert.equal((await json('/graph?date=2021-01-01')).edges.length, 2)
  const form = new FormData()
  for (const name of [
    'id',
    'title',
    'version',
    'date',
    'tags',
    'body',
    'recipient',
  ])
    form.set(name, entry[name])
  form.set('keep', '')
  form.set('title', 'Revised')
  const save = () => request('/entries', { method: 'POST', body: form })
  assert.equal((await save()).status, 200)
  const updated = fs.readFileSync(file, 'utf8')
  assert.match(updated, /custom: kept/)
  write(updated + '\nExternal update')
  assert.equal((await save()).status, 409)
  for (let i = 0; i < 50; i++) {
    if ((await json('/entries'))[0]?.body.endsWith('External update')) break
    await pause(80)
  }
  assert.ok((await json('/entries'))[0].body.endsWith('External update'))
  const duplicate = path.join(root, 'memory/journal/duplicate.md')
  fs.copyFileSync(file, duplicate)
  assert.ok(
    (await rebuild()).issues.some((i) => i.message.includes('Duplicate')),
  )
  assert.deepEqual(await json('/entries'), [])
  fs.unlinkSync(duplicate)
  const moved = path.join(root, 'memory/journal/moved.md')
  fs.renameSync(file, moved)
  write('---\nid: [broken\n---\n')
  fs.symlinkSync(moved, path.join(root, 'knowledge/linked.md'))
  assert.equal((await rebuild()).issues.length, 1)
  assert.equal((await json('/entries'))[0].id, 'test')
  const archive = Buffer.from(await (await request('/export')).arrayBuffer())
  assert.ok(archive.includes('memory/journal/moved.md'))
  assert.ok(!archive.includes('linked.md'))
  assert.ok(!archive.includes('.derived/'))
  assert.ok(!archive.includes('journal.sqlite'))
  const create = (file, source) =>
    request('/records', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
      },
      body: JSON.stringify({ file, source }),
    })
  const topic = '---\nid: sample\n---\narchaeology'
  assert.equal((await create('knowledge/../outside.md', topic)).status, 400)
  assert.equal((await create('knowledge/topic.md', topic)).status, 200)
  assert.equal((await json('/records?q=archaeo'))[0].id, 'sample')
  assert.equal((await create('knowledge/second.md', topic)).status, 409)
  fs.writeFileSync(path.join(root, 'My Note.md'), 'A [[sample]]')
  await rebuild()
  assert.ok((await json('/graph')).edges.some((edge) => edge.to === 'sample'))
  const missing = {
    filename: 'absent',
    name: 'gone.mp3',
    path: 'media/audio/absent.mp3',
    type: 'audio/mpeg',
  }
  write(
    '---\nid: missing\nfiles: ' +
      JSON.stringify([missing]) +
      '\n---\n[[unknown]]',
  )
  const { issues } = await rebuild()
  assert.ok(issues.some((i) => i.message.includes('Missing attachment')))
  assert.ok(issues.some((i) => i.message.includes('Unresolved link')))
  assert.equal((await request('/media/missing/absent')).status, 404)
  fs.unlinkSync(file)
  fs.unlinkSync(moved)
  await rebuild()
  assert.deepEqual(await json('/entries'), [])
})
