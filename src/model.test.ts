import { test, expect } from 'vitest'
import { initialSource, matches } from './model'
import type { Entry } from './api'

test('filters match dates, body, tags, and original filenames together with format', () => {
  const e: Entry = {
    id: 'abc',
    journal: true,
    version: 'v1',
    date: '2020-10-01',
    file: 'note.md',
    created: '',
    type: 'journal',
    title: '',
    tags: 'first',
    body: 'music',
    recipient: '',
    ai_access: false,
    files: [
      {
        type: 'audio/mp4',
        name: 'Song.m4a',
        filename: 'id',
        path: 'media/audio/id.m4a',
      },
    ],
  }
  for (const q of ['2020-10', 'FIRST', 'Music', ' song '])
    expect(matches(e, q, 'Audio')).toBe(true)
  expect(matches(e, 'song', 'Video')).toBe(false)
  expect(matches(e, '', 'Writing')).toBe(true)
  expect(matches(e, '', 'Attachments')).toBe(true)
})
test('editing a path-based note adds its stable ID once and keeps other fields', () => {
  for (const [file, source] of [
    ['a.md', 'text'],
    ['a.md', '---\r\ncustom: yes\r\n---\r\ntext'],
    ['a.yml', 'custom: yes'],
  ]) {
    const updated = initialSource('abc', { file, source, meta: {} })
    expect(updated).toContain('id: abc')
    expect(updated).toContain(source.replace(/^---\r?\n/, ''))
    expect(
      initialSource('abc', { file, source: updated, meta: { id: 'abc' } }),
    ).toBe(updated)
  }
  expect(initialSource('new')).toContain('ai_access: false')
})
