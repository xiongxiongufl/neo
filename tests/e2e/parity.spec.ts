import { test, expect } from '@playwright/test'
import { spawn } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'

test.use({
  launchOptions: {
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
    ],
  },
})
test('local vault parity', async ({ page, request }) => {
  const root = mkdtempSync(join(tmpdir(), 'neo-browser-'))
  const port = 20000 + Math.floor(Math.random() * 10000)
  const origin = 'http://127.0.0.1:' + port
  mkdirSync(join(root, 'memory/journal'), { recursive: true })
  writeFileSync(join(root, 'topic.yaml'), 'id: topic\ntitle: Rain\n')
  const file = join(root, 'memory/journal/private.md')
  writeFileSync(
    file,
    '---\nid: mine\ntitle: Secret\nprivacy: private\nrecipient: Bob\nrelationships:\n  - target: topic\n    valid_from: 2025-01-01\n    evidence: [topic]\n---\nprivate',
  )
  const server = spawn('uv', ['run', 'python', '-m', 'neo'], {
    env: { ...process.env, PORT: String(port), NEO_VAULT: root },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  try {
    await expect
      .poll(async () =>
        (await request.get(origin + '/vault').catch(() => null))?.status(),
      )
      .toBe(200)
    for (const recipient of ['Bob', 'Alice']) {
      const res = await request.post(origin + '/entries', {
        headers: { origin },
        multipart: {
          id: '',
          version: '',
          title: 'For ' + recipient,
          body: 'memory',
          recipient,
          keep: '',
          tags: 'snow',
          date: '2025-02-02',
          ai_access: 'true',
          files: {
            name: 'sound.wav',
            mimeType: 'audio/wav',
            buffer: Buffer.from('abcdef'),
          },
        },
      })
      expect(res.status()).toBe(200)
      const e = await res.json()
      const range = await request.get(
        origin + '/media/' + e.id + '/' + e.files[0].filename,
        { headers: { Range: 'bytes=1-3' } },
      )
      expect(range.status()).toBe(206)
      expect(await range.text()).toBe('bcd')
    }
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(origin)
    const click = (name: string) =>
      page.getByRole('button', { name, exact: true }).click()
    await click('Legacy')
    await page.getByLabel('Preview for').selectOption('Bob')
    await expect(page.locator('.row')).toHaveCount(1)
    await expect(page.locator('.row')).toContainText('For Bob')
    await click('Graph')
    await page.locator('#asOf').fill('2024-12-31')
    await expect(page.locator('#count')).toContainText('0 links')
    await page.locator('#asOf').fill('2025-01-01')
    await expect(page.locator('#map canvas')).toBeVisible()
    await page.getByText('Evidence · Rain').click()
    await expect(page.locator('.source')).toHaveValue(/id: topic/)
    await click('Close')
    await click('Timeline')
    await page.getByLabel('Search entries').fill('Secret')
    await page.locator('.row').click()
    await click('Edit entry')
    await page.getByLabel('Journal text').fill('unsaved')
    writeFileSync(file, '---\nid: mine\n---\nexternal')
    await expect
      .poll(
        async () =>
          (await (await request.get(origin + '/records/mine')).json()).body,
      )
      .toBe('external')
    await expect(page.locator('main .row')).toHaveCount(0)
    await click('Save entry')
    await expect(page.locator('[role=alert]')).toContainText('changed')
    await expect(page.getByLabel('Journal text')).toHaveValue('unsaved')
    page.on('dialog', (d) => d.accept())
    await click('Cancel')
    await click('Journal')
    for (const mode of ['Voice', 'Video']) {
      await click(mode)
      await expect(page.locator('.stop')).toBeVisible()
      await page.waitForTimeout(1300)
      await page.locator('.stop').click()
      await expect(page.locator('.file a')).toHaveCount(1)
      await page.getByLabel('Title', { exact: true }).fill(mode + ' clip')
      await click('Save entry')
      await page
        .locator('.row')
        .filter({ hasText: mode + ' clip' })
        .click()
      const player = page.locator(
        mode === 'Video' ? 'article video' : 'article audio',
      )
      await expect
        .poll(() => player.evaluate((el: HTMLMediaElement) => el.readyState))
        .toBeGreaterThan(0)
      await click('Edit entry')
      await page.getByLabel('Journal text').fill('caption')
      await click('Save entry')
      await page
        .locator('.row')
        .filter({ hasText: mode + ' clip' })
        .click()
      await expect(page.locator('article p')).toHaveText('caption')
      await click('Delete')
      await expect(page.locator('dialog')).not.toBeVisible()
    }
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.locator('.card')).toHaveCount(3)
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(375)
    await click('Write')
    await page.getByLabel('Title', { exact: true }).fill('Mobile note')
    await page.getByLabel('Journal text').fill('Yesterday')
    await page.getByLabel('Allow future local AI processing').check()
    await click('Save entry')
    await page.locator('.row').filter({ hasText: 'Mobile note' }).click()
    await click('Edit entry')
    await expect(
      page.getByLabel('Allow future local AI processing'),
    ).toBeChecked()
    await page
      .locator('input[type=file]')
      .setInputFiles(['public/0.jpg', 'vault-guide.md'])
    await click('Save entry')
    await click('Timeline')
    await page.getByLabel('Format').selectOption('Image')
    await page.locator('.row').filter({ hasText: 'Mobile note' }).click()
    await expect(page.locator('article .file')).toHaveCount(2)
    await click('Delete')
    await expect(page.locator('dialog')).not.toBeVisible()
    await click('Knowledge')
    await click('New record')
    await page.getByLabel('Vault path').fill('knowledge/clouds.yaml')
    const source = page.locator('.source')
    await source.fill(
      (await source.inputValue()).replace('New record', 'Nimbus'),
    )
    await click('Save record')
    await page.getByLabel('Find records').fill('Nimb')
    await page.locator('#library .row').filter({ hasText: 'Nimbus' }).click()
    await expect(source).toHaveValue(/Nimbus/)
    await click('Close')
    await click('Vault settings')
    await click('Rebuild index')
    await expect(page.locator('dialog code')).toHaveText(root)
    expect(errors).toEqual([])
  } finally {
    if (server.kill()) await once(server, 'exit')
    rmSync(root, { recursive: true, force: true })
  }
})
