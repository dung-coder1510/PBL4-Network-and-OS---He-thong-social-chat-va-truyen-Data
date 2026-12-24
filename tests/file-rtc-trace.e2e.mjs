import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer, preview } from '../frontend/node_modules/vite/dist/node/index.js'
import { api, origin, sql, testRun } from './text-test-helpers.mjs'

// TEXT_TEST_ORIGIN points to the isolated local backend. Three independent browser contexts.
const { chromium } = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'package.json'))('playwright')
const run = testRun()
const options = { host: '127.0.0.1', port: 0, proxy: { '/api': { target: origin }, '/hubs': { target: origin, ws: true } } }
const dist = process.env.RTC_TEST_DIST
const server = await (dist ? preview : createServer)({
  root: fileURLToPath(new URL('../frontend', import.meta.url)),
  cacheDir: 'node_modules/.vite-rtc-trace-test',
  ...(dist ? { build: { outDir: dist }, preview: options } : { server: options }),
})
let browser
try {
  await run.register()
  sql(`UPDATE dbo.Users SET Role='Admin' WHERE Id=${run.users[2].id}`)
  const conversation = await api('/conversations', { token: run.tokens[0], method: 'POST', body: { peerUserId: run.users[1].id } })
  assert.equal(conversation.status, 201)
  if (!dist) await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const errors = []
  const [sender, receiver, admin] = await Promise.all(run.names.map(async (name, index) => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    page.setDefaultTimeout(18000)
    page.on('pageerror', error => errors.push(error.message))
    await page.addInitScript(() => {
      window.showSaveFilePicker = async options =>
        (await navigator.storage.getDirectory()).getFileHandle(options.suggestedName, { create: true })
      // Keep SDP negotiation alive but simulate no usable ICE candidates for the second file.
      const Peer = window.RTCPeerConnection
      window.RTCPeerConnection = class extends Peer {
        constructor() { super({ iceServers: [] }) }
        setRemoteDescription(desc) {
          return super.setRemoteDescription(window.noIce ?
            { ...desc, sdp: desc.sdp.replace(/^a=candidate:.*\r?\n/gm, '') } : desc)
        }
        addIceCandidate(candidate) { return window.noIce ? Promise.resolve() : super.addIceCandidate(candidate) }
      }
    })
    await page.goto('http://127.0.0.1:' + server.httpServer.address().port)
    await page.getByLabel('Tên đăng nhập').fill(name)
    await page.getByLabel('Mật khẩu').fill(run.password)
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click()
    if (index < 2) {
      await page.getByRole('button', { name: 'Mở cuộc trò chuyện với ' + run.names[1 - index], exact: true }).click()
      await page.locator('textarea:enabled').waitFor()
    }
    return page
  }))
  for (const name of ['direct.bin', 'timeout.bin']) {
    if (name === 'timeout.bin') {
      for (const page of [sender, receiver]) await page.evaluate(() => { window.noIce = true })
    }
    await sender.locator('.composer input[type=file]').setInputFiles({
      name, mimeType: 'application/octet-stream', buffer: Buffer.alloc(10763, 42),
    })
    const card = receiver.locator('.file-message-card').filter({ hasText: name })
    await card.getByRole('button', { name: 'Nhận file', exact: true }).click()
    await card.locator(':scope[data-status="completed"]').waitFor({ timeout: 35000 })
    assert.equal(await card.getAttribute('data-transport') === 'https', name === 'timeout.bin')
    assert.equal(await receiver.evaluate(async n =>
      (await (await (await navigator.storage.getDirectory()).getFileHandle(n)).getFile()).size, name), 10763)
    console.log('PASS transfer', name)
  }
  await admin.getByRole('button', { name: 'Quản trị', exact: true }).click()
  await admin.getByRole('tab', { name: 'Truyền tệp', exact: true }).click()
  await admin.getByRole('button', { name: 'timeout.bin', exact: true }).click()
  await admin.getByText(/đã chuyển sang HTTPS lúc/).waitFor()
  const timeline = admin.getByRole('region', { name: 'Diễn biến phiên truyền tệp' })
  assert.equal(await timeline.getByText('Khởi tạo WebRTC', { exact: true }).count(), 2)
  assert.equal(await timeline.getByText('Vẫn chờ mở kênh WebRTC', { exact: true }).count(), 2)
  await timeline.getByText('Trạng thái khi bên kia chuyển sang HTTPS', { exact: true }).waitFor()
  const event = timeline.getByRole('listitem').filter({ has: admin.getByText('Chuyển sang HTTPS', { exact: true }) })
  await event.locator('summary').click()
  await event.getByText(/HANDSHAKE_TIMEOUT/).waitFor()
  await event.getByText(/DataChannel/).first().waitFor()
  assert.equal(await admin.locator('.aw-xfer-log-row.is-error').count(), 0)
  await admin.evaluate(() => { navigator.clipboard.writeText = async text => { window.testLog = text } })
  await admin.getByRole('button', { name: 'Sao chép nhật ký' }).click()
  await admin.getByRole('button', { name: 'Đã sao chép' }).waitFor()
  const log = await admin.evaluate(() => window.testLog)
  assert.match(log, /HANDSHAKE_TIMEOUT/)
  assert.match(log, /Trạng thái khi bên kia/)
  assert.doesNotMatch(log, /candidate:|v=0|127\.0\.0\.1|192\.168\./)
  for (const width of [1440, 390]) {
    await admin.setViewportSize({ width, height: 950 })
    assert.ok(await event.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    if (process.env.RTC_SCREENSHOTS) {
      await event.screenshot({ path: path.join(process.env.RTC_SCREENSHOTS, width + '-detail.png') })
      await admin.locator('.aw-xfer-banner').first().screenshot({ path: path.join(process.env.RTC_SCREENSHOTS, width + '-summary.png') })
    }
  }
  assert.deepEqual(errors, [])
  console.log('PASS Admin transfer timeline, expanded diagnostics, desktop and mobile')
} finally {
  await browser?.close()
  if (dist) server.httpServer.close()
  else await server.close()
  await run.cleanup()
}
