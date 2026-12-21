const $ = (selector) => document.querySelector(selector)
const main = $('main')
const dialog = $('dialog')
dialog.addEventListener('close', () => {
  dialog.querySelectorAll('video,audio').forEach((player) => player.pause())
})
const icon = (name) => '<i data-lucide="' + name + '"></i>'
const paint = () => lucide.createIcons()
const escapeText = (text) =>
  String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
const today = () => new Date().toLocaleDateString('sv-SE')
const pretty = (date) =>
  new Date(date + 'T12:00').toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
const modes = [
  ['pen-line', 'Write'],
  ['mic', 'Voice'],
  ['video', 'Video'],
  ['paperclip', 'Upload'],
]
const prompts = [
  [1, 'Memories', 'What place has always felt like home to you?'],
  [5, 'Connection', 'Who made you smile recently, and why?'],
  [3, 'Reflection', 'What would you tell your younger self?'],
  [2, 'Growth', 'When did you last change your mind?'],
  [4, 'Everyday life', 'What does a perfect morning look like?'],
  [0, 'Legacy', 'What story do you want to pass on?'],
]
let entries = [],
  page = 'Journal',
  offset = 0,
  person = '',
  timer
function notify(text) {
  clearTimeout(timer)
  $('output').hidden = false
  $('output').textContent = text
  timer = setTimeout(() => ($('output').hidden = true), 3600)
}
function actions() {
  return (
    '<div class="actions">' +
    modes
      .map(
        ([name, label]) =>
          '<button data-mode="' +
          label +
          '">' +
          icon(name) +
          label +
          '</button>',
      )
      .join('') +
    '</div>'
  )
}
let network, revision
function render() {
  network?.destroy()
  network = null
  document.title = 'Neo · ' + page
  $('nav').innerHTML = [
    ['book-open', 'Journal'],
    ['history', 'Timeline'],
    ['library', 'Knowledge'],
    ['waypoints', 'Graph'],
    ['heart', 'Legacy'],
  ]
    .map(
      ([name, label]) =>
        '<button data-page="' +
        label +
        '" class="' +
        (page === label ? 'active' : '') +
        '">' +
        icon(name) +
        label +
        '</button>',
    )
    .join('')
  if (page === 'Journal') {
    main.innerHTML =
      '<section class="hero"><div class="date">' +
      new Date().toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }) +
      '</div><h1>What’s on your mind?</h1>' +
      actions() +
      '</section>' +
      (entries.length
        ? '<div class="heading"><h2>Recent entries</h2><button data-page="Timeline">View all ' +
          icon('arrow-right') +
          '</button></div><div id="recent"></div>'
        : '') +
      '<div class="heading"><h2>Journal prompts</h2><button id="shuffle">' +
      icon('shuffle') +
      'Shuffle</button></div><div class="cards"></div>'
    if (entries.length)
      $('#recent').innerHTML = entries.slice(0, 3).map(row).join('')
    $('#shuffle').onclick = () => {
      offset = (offset + 1) % prompts.length
      drawPrompts()
    }
    drawPrompts()
  } else if (page === 'Timeline') {
    main.innerHTML =
      '<div class="heading"><h2>Timeline</h2><button data-mode="Write">' +
      icon('plus') +
      'New entry</button></div><div class="filters"><input type="search" placeholder="Search entries, tags and files" aria-label="Search entries"><select aria-label="Format"><option>All formats</option><option>Writing</option><option>Audio</option><option>Video</option><option>Image</option><option>Attachments</option></select></div><section id="results"></section>'
    $('input').oninput = $('select').onchange = filter
    filter()
  } else if (page === 'Knowledge') {
    knowledge().catch(() => notify('Could not load records'))
  } else if (page === 'Graph') {
    graph().catch(() => notify('Could not load graph'))
  } else {
    const people = [...new Set(entries.map((e) => e.recipient).filter(Boolean))]
    if (!people.includes(person)) person = people[0] || ''
    main.innerHTML =
      '<div class="heading"><h2>Legacy</h2><button data-mode="Write">' +
      icon('plus') +
      'New entry</button></div><p>Preview the whole entries and attachments you’ve set aside for someone. Only you can see this preview.</p>' +
      (person
        ? '<select aria-label="Preview for">' +
          people.map((p) => '<option>' + escapeText(p) + '</option>').join('') +
          '</select><section id="results">' +
          entries
            .filter((e) => e.recipient === person)
            .map(row)
            .join('') +
          '</section>'
        : '<div class="empty">' +
          icon('heart') +
          '<h3>Who would you like to remember this?</h3>Fill in “Legacy preview for” when writing or editing an entry.</div>')
    if (person) {
      $('select').value = person
      $('select').onchange = (event) => {
        person = event.target.value
        render()
      }
    }
  }
  paint()
}
function drawPrompts() {
  $('.cards').innerHTML = [0, 1, 2]
    .map((n) => {
      const index = (n + offset) % prompts.length
      const [photo, category, question] = prompts[index]
      return (
        '<button class="card" data-prompt="' +
        index +
        '"><img src="/' +
        photo +
        '.jpg" alt=""><div><small>' +
        category +
        '</small><h3>' +
        question +
        '</h3><span>' +
        icon('arrow-up-right') +
        '</span></div></button>'
      )
    })
    .join('')
  paint()
}
function fileIcon(f) {
  return (
    { audio: 'mic', video: 'video', image: 'image' }[f.type.split('/')[0]] ||
    'paperclip'
  )
}
function row(e) {
  return (
    '<button class="row" data-id="' +
    e.id +
    '">' +
    icon(e.files.length ? fileIcon(e.files[0]) : 'pen-line') +
    '<div><b>' +
    escapeText(e.title || e.body || e.files[0]?.name) +
    '</b><small>' +
    pretty(e.date) +
    ' · ' +
    (e.files.length ? e.files.length + ' attached' : 'Writing') +
    '</small></div>' +
    icon('chevron-right') +
    '</button>'
  )
}
function filter() {
  const query = $('input').value.trim().toLowerCase()
  const type = $('select').value
  const matches = entries.filter(
    (e) =>
      [e.title, e.date, e.tags, e.body, ...e.files.map((f) => f.name)]
        .join(' ')
        .toLowerCase()
        .includes(query) &&
      (type === 'All formats' ||
        (type === 'Writing' && e.body) ||
        (type === 'Attachments' && e.files.length) ||
        e.files.some((f) => f.type.startsWith(type.toLowerCase() + '/'))),
  )
  let last = ''
  $('#results').innerHTML =
    matches
      .map((e) => {
        const month = pretty(e.date).replace(/ \d+,/, '')
        const heading = month === last ? '' : '<h3>' + month + '</h3>'
        last = month
        return heading + row(e)
      })
      .join('') ||
    '<div class="empty">' +
      (entries.length
        ? 'No matching entries.'
        : 'Your first entry will appear here.') +
      '</div>'
  paint()
}
function modal(title, content) {
  dialog.innerHTML =
    '<div class="heading"><h2>' +
    title +
    '</h2><button id="close" aria-label="Close">' +
    icon('x') +
    '</button></div>' +
    content
  $('#close').onclick = () => dialog.requestClose()
  paint()
  if (!dialog.open) dialog.showModal()
  dialog.scrollTop = 0
}
function attachment(file, url) {
  if (file.missing) return 'Missing file · ' + escapeText(file.name)
  const name = escapeText(file.name)
  const media =
    file.type.startsWith('image/') && !file.type.includes('svg')
      ? '<img src="' + url + '" alt="' + name + '">'
      : file.type.startsWith('audio/')
        ? '<audio controls src="' + url + '"></audio>'
        : file.type.startsWith('video/')
          ? '<video controls playsinline src="' + url + '"></video>'
          : ''
  return (
    media +
    '<a download="' +
    name +
    '" href="' +
    url +
    (url.startsWith('/') ? '?download=1' : '') +
    '">' +
    icon('download') +
    name +
    '</a>'
  )
}
const source = (e, f) => '/media/' + e.id + '/' + f.filename
function view(e) {
  modal(
    pretty(e.date),
    '<article><h3>' +
      escapeText(e.title) +
      '</h3><p>' +
      escapeText(e.body) +
      '</p><small>' +
      escapeText(e.tags) +
      '</small>' +
      e.files
        .map(
          (f) => '<div class="file">' + attachment(f, source(e, f)) + '</div>',
        )
        .join('') +
      '</article>' +
      '<div class="foot"><button id="remove">Delete</button><button class="primary" id="edit">' +
      icon('pen-line') +
      'Edit entry</button></div>',
  )
  $('#edit').onclick = () => editor('Write', e)
  $('#remove').onclick = async () => {
    if (!confirm('Permanently delete this entry and its original files?'))
      return
    try {
      const result = await fetch('/entries/' + e.id + '/' + e.version, {
        method: 'DELETE',
      })
      if (!result.ok) throw Error()
      dialog.close()
      await refresh()
    } catch {
      alert('Could not verify deletion. Reload to check the vault.')
    }
  }
}
function editor(mode, e = {}, prompt = '') {
  const files = (e.files || []).map((f) => ({ file: f, url: source(e, f) }))
  let recording,
    stream,
    interval,
    pending = false,
    dirty = false,
    saving = false
  function warnBeforeLeaving(event) {
    if (dirty || recording || saving) {
      event.preventDefault()
      event.returnValue = true
    }
  }
  window.addEventListener('beforeunload', warnBeforeLeaving)
  modal(
    e.id ? 'Edit entry' : 'New entry',
    '<form><input name="date" aria-label="Entry date" type="date" required value="' +
      (e.date || today()) +
      '">' +
      '<input name="title" placeholder="Add a title" aria-label="Title" value="' +
      escapeText(e.title || prompt) +
      '">' +
      '<textarea name="body" aria-label="Journal text" placeholder="Start writing…">' +
      escapeText(e.body || '') +
      '</textarea>' +
      '<div id="recorder"></div><div id="files"></div><input hidden multiple type="file">' +
      actions() +
      '<label>Tags<input name="tags" placeholder="Family, travel, everyday life" value="' +
      escapeText(e.tags || '') +
      '"></label>' +
      '<label>Legacy preview for<input name="recipient" placeholder="Private to me" value="' +
      escapeText(e.recipient || '') +
      '"></label>' +
      '<small>Leave blank to keep private. A name enables preview with all attachments.</small>' +
      '<label class="check"><input type="checkbox" name="ai_access" ' +
      (e.ai_access ? 'checked' : '') +
      '> Allow future local AI processing</label><div role="alert"></div>' +
      '<div class="foot"><button type="button" id="cancel">Cancel</button><button class="primary" type="submit">Save entry</button></div></form>',
  )
  const form = $('form'),
    picker = $('[type=file]'),
    panel = $('#recorder'),
    error = $('[role=alert]')
  form.oninput = () => (dirty = true)
  function showFiles() {
    $('#files').innerHTML = files
      .map(
        ({ file, url }, i) =>
          '<div class="file">' +
          attachment(file, url) +
          '<button type="button" data-drop="' +
          i +
          '" aria-label="Remove file">' +
          icon('x') +
          '</button></div>',
      )
      .join('')
    paint()
  }
  function add(file) {
    files.push({ file, url: URL.createObjectURL(file) })
    dirty = true
    showFiles()
  }
  picker.onchange = () => {
    Array.from(picker.files).forEach(add)
    picker.value = ''
  }
  $('#files').onclick = (event) => {
    const btn = event.target.closest('button')
    if (!btn || saving) return
    const [removed] = files.splice(Number(btn.dataset.drop), 1)
    URL.revokeObjectURL(removed.url)
    dirty = true
    showFiles()
  }
  function release() {
    clearInterval(interval)
    stream?.getTracks().forEach((track) => track.stop())
    panel.innerHTML = ''
  }
  async function capture(kind) {
    if (saving || pending || recording) return
    error.textContent = ''
    if (kind === 'Write') return form.elements.body.focus()
    if (kind === 'Upload') return picker.click()
    const video = kind === 'Video'
    pending = true
    panel.textContent = 'Waiting for device access…'
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true, video })
      if (!form.isConnected || !dialog.open) return release()
      recording = new MediaRecorder(stream)
      const chunks = []
      recording.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      recording.onstop = () => {
        if (!form.isConnected) return
        const type = recording.mimeType.split(';')[0]
        release()
        recording = null
        if (chunks.length)
          add(
            new File(
              chunks,
              [kind + '-' + Date.now() + '.' + type.split('/')[1]],
              { type },
            ),
          )
        else error.textContent = 'No recording captured. Try again.'
      }
      panel.innerHTML =
        (video ? '<video autoplay playsinline muted></video>' : '') +
        '<button type="button" class="stop">Stop recording · 0s</button>'
      if (video) panel.querySelector('video').srcObject = stream
      const stop = panel.querySelector('button')
      stop.onclick = () => {
        if (recording.state !== 'inactive') recording.stop()
      }
      const start = Date.now()
      interval = setInterval(
        () =>
          (stop.textContent =
            'Stop recording · ' +
            Math.floor((Date.now() - start) / 1000) +
            's'),
        1000,
      )
      recording.start(1000)
    } catch {
      release()
      recording = null
      error.textContent =
        'Recording unavailable. Check device permissions or upload a recording.'
    } finally {
      pending = false
    }
  }
  form.querySelectorAll('[data-mode]').forEach((button) => {
    button.type = 'button'
    button.onclick = () => capture(button.dataset.mode)
  })
  $('#cancel').onclick = () => dialog.requestClose()
  dialog.oncancel = (event) => {
    if (
      saving ||
      ((dirty || recording) && !confirm('Discard this unsaved entry?'))
    )
      event.preventDefault()
  }
  dialog.onclose = () => {
    window.removeEventListener('beforeunload', warnBeforeLeaving)
    release()
    files.forEach((f) => URL.revokeObjectURL(f.url))
    dialog.oncancel = null
    dialog.onclose = null
    dialog.innerHTML = ''
  }
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (saving) return
    if (pending || recording) {
      error.textContent = 'Finish recording before saving.'
      return
    }
    const data = new FormData(form)
    data.set('ai_access', String(form.elements.ai_access.checked))
    data.set('id', e.id || '')
    data.set('version', e.version || '')
    data.set(
      'keep',
      files
        .filter((f) => f.file.filename)
        .map((f) => f.file.filename)
        .join(','),
    )
    for (const { file } of files)
      if (file instanceof File) data.append('files', file)
    saving = true
    form.inert = true
    error.textContent = 'Saving…'
    try {
      const result = await fetch('/entries', { method: 'POST', body: data })
      if (!result.ok) throw Error(await result.text())
      dialog.close()
      notify('Entry saved')
      await refresh()
    } catch (err) {
      error.textContent = err.message
    } finally {
      saving = false
      form.inert = false
    }
  }
  showFiles()
  capture(mode)
}
document.addEventListener('click', (event) => {
  const button = event.target.closest('button')
  if (!button || dialog.contains(button)) return
  const { mode, page: next, id, prompt } = button.dataset
  if (next) {
    page = next
    render()
  }
  if (mode) editor(mode)
  if (id) view(entries.find((e) => e.id === id))
  if (button.dataset.record) openRecord(button.dataset.record)
  if (prompt !== undefined) editor('Write', {}, prompts[prompt][2])
})
async function refresh() {
  try {
    const response = await fetch('/entries')
    entries = (await response.json()).sort(
      (a, b) =>
        b.date.localeCompare(a.date) || b.created.localeCompare(a.created),
    )
    const query = $('main input[type=search]')?.value
    const format = $('main select')?.value
    render()
    if (page === 'Timeline' && query !== undefined) {
      $('main input').value = query
      $('main select').value = format
      filter()
    }
  } catch {
    main.textContent =
      'Cannot load the vault. Check that Neo is running and reload.'
  }
}

async function request(route, options) {
  const response = await fetch(route, options)
  if (!response.ok) throw Error(await response.text())
  return response.json()
}
function recordButton(record) {
  return (
    '<button class="row" data-record="' +
    record.id +
    '">' +
    icon('file-text') +
    '<div><b>' +
    escapeText(record.title || record.file) +
    '</b><small>' +
    escapeText(record.file) +
    '</small></div>' +
    icon('chevron-right') +
    '</button>'
  )
}
async function knowledge() {
  const query = $('#findRecord')?.value || ''
  main.innerHTML =
    '<div class="heading"><h2>Knowledge</h2><button id="newRecord">' +
    icon('plus') +
    'New record</button></div><input id="findRecord" type="search" placeholder="Search notes, properties and paths" aria-label="Find records"><section id="library"></section>'
  const library = $('#library'),
    search = $('#findRecord')
  $('#newRecord').onclick = () => editSource()
  search.value = query
  async function find() {
    const query = search.value
    const records = await request('/records?q=' + encodeURIComponent(query))
    if (!library.isConnected || search.value !== query) return
    const result = records.filter((r) => !r.journal)
    library.innerHTML =
      result.map(recordButton).join('') ||
      '<div class="empty">No matching records</div>'
    paint()
  }
  search.oninput = () => find().catch(() => notify('Search unavailable'))
  await find()
}
async function openRecord(id) {
  try {
    const record = await request('/records/' + id)
    if (record.journal) return view(record)
    editSource(record)
  } catch {
    notify('Record unavailable. Refresh the vault.')
  }
}
function editSource(record) {
  const id = record?.id || crypto.randomUUID()
  const note =
    '---\nid: ' +
    id +
    '\ntitle: New record\nprivacy: private\nai_access: false\nlegacy_access: false\n---\n'
  let source = record?.source ?? note
  if (record && !record.meta.id) {
    if (/\.ya?ml$/i.test(record.file)) source = 'id: ' + id + '\n' + source
    else if (/^---\r?\n/.test(source))
      source = source.replace(/^---\r?\n/, '---\nid: ' + id + '\n')
    else source = '---\nid: ' + id + '\n---\n' + source
  }
  modal(
    record ? 'Edit record' : 'New record',
    '<form><label>Vault path<input name="file" required value="' +
      escapeText(record?.file || 'knowledge/new-record.md') +
      '" ' +
      (record ? 'readonly' : '') +
      '></label>' +
      '<label>Markdown or YAML<textarea class="source" name="source" spellcheck="false">' +
      escapeText(source) +
      '</textarea></label>' +
      '<small>Use [[Title]] for links. Keep the record ID when editing.</small><div role="alert"></div><div class="foot"><button type="button" id="cancel">Cancel</button><button class="primary">Save record</button></div></form>',
  )
  const form = $('form')
  let dirty = false
  form.oninput = () => (dirty = true)
  dialog.oncancel = (event) => {
    if (dirty && !confirm('Discard unsaved changes?')) event.preventDefault()
  }
  dialog.onclose = () => {
    dialog.oncancel = null
    dialog.onclose = null
  }
  $('#cancel').onclick = () => dialog.requestClose()
  if (!record)
    form.elements.file.onchange = () => {
      if (
        form.elements.source.value === note &&
        /\.ya?ml$/i.test(form.elements.file.value)
      )
        form.elements.source.value = note.slice(4, -4)
    }
  form.onsubmit = async (event) => {
    event.preventDefault()
    const payload = {
      ...Object.fromEntries(new FormData(form)),
      id: record?.id,
      version: record?.version,
    }
    form.inert = true
    try {
      await request('/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      dialog.close()
      notify('Record saved')
      await refresh()
    } catch (err) {
      form.querySelector('[role=alert]').textContent = err.message
    } finally {
      form.inert = false
    }
  }
}
async function graph() {
  const date = $('#asOf')?.value || ''
  main.innerHTML =
    '<div class="heading"><h2>Knowledge graph</h2><label>Relationships on <input id="asOf" type="date" value="' +
    date +
    '"></label></div>' +
    '<div class="graph"><div id="map"></div><aside><h3>Connections</h3><small id="count"></small><section id="connections"></section></aside></div>'
  const canvas = $('#map')
  $('#asOf').onchange = render
  const { nodes, edges } = await request('/graph?date=' + date)
  if (!canvas.isConnected) return
  const lookup = new Map(nodes.map((n) => [n.id, n]))
  const title = (id) => lookup.get(id)?.title || lookup.get(id)?.file
  const dots = nodes.map((n) => ({
    id: n.id,
    label: title(n.id).slice(0, 32),
    color: n.type === 'journal' ? '#cc8367' : '#8066a5',
  }))
  network = new vis.Network(
    canvas,
    {
      nodes: dots,
      edges: edges.map(({ from, to, type }) => ({ from, to, label: type })),
    },
    {
      nodes: { shape: 'dot', size: 13, font: { face: 'DM', size: 15 } },
      edges: {
        arrows: 'to',
        color: '#af9bbd',
        font: { size: 12, background: '#faf9f7' },
      },
      physics: { stabilization: { iterations: 120 } },
      interaction: { hover: true },
    },
  )
  $('#count').textContent =
    nodes.length +
    ' records · ' +
    edges.length +
    (edges.length === 1 ? ' link' : ' links')
  const side = $('#connections')
  function show(id) {
    const related = edges.filter(
      (edge) => !id || edge.from === id || edge.to === id,
    )
    side.innerHTML =
      (id ? recordButton(lookup.get(id)) : '') +
      (related
        .map(
          (edge) =>
            '<div class="relation"><button data-record="' +
            edge.record +
            '">' +
            escapeText(
              title(edge.from) + ' → ' + edge.type + ' → ' + title(edge.to),
            ) +
            '</button>' +
            '<small>' +
            escapeText(
              [edge.valid_from, edge.valid_until]
                .map((d) => d || '…')
                .join(' – '),
            ) +
            '</small>' +
            edge.evidence
              .map(
                (item) =>
                  '<button data-record="' +
                  item +
                  '">Evidence · ' +
                  escapeText(title(item)) +
                  '</button>',
              )
              .join('') +
            '</div>',
        )
        .join('') ||
        '<p>Connect records with [[Title]] in a journal entry or knowledge note.</p>')
    paint()
  }
  network.on('click', (event) => show(event.nodes[0]))
  show()
}
async function settings() {
  const status = await request('/vault')
  modal(
    'Local vault',
    '<p><code>' +
      escapeText(status.root) +
      '</code></p><p>' +
      status.count +
      ' records · ' +
      status.edges +
      ' connections</p>' +
      status.issues
        .map(
          (issue) =>
            '<p>' + escapeText(issue.file + ' — ' + issue.message) + '</p>',
        )
        .join('') +
      '<button id="rebuild">' +
      icon('refresh-cw') +
      'Rebuild index</button><p>Anyone with access to the running app can read your vault. The ZIP includes private records and original files in readable form.</p><a class="primary" href="/export">' +
      icon('download') +
      'Export entire archive</a>',
  )
  $('#rebuild').onclick = async () => {
    try {
      await request('/vault/rebuild', { method: 'POST' })
      await settings()
    } catch {
      alert('Could not rebuild the index. Check vault access.')
    }
  }
}
$('#settings').onclick = () =>
  settings().catch(() => notify('Vault unavailable'))
async function sync() {
  try {
    const status = await request('/vault')
    $('#settings').classList.toggle('issues', Boolean(status.issues.length))
    if (!dialog.open && revision !== status.revision) {
      revision = status.revision
      await refresh()
    }
  } catch {
    if (revision === undefined)
      main.textContent = 'Cannot connect to the vault. Retrying…'
    revision = null
  }
  setTimeout(sync, 1800)
}
sync()
