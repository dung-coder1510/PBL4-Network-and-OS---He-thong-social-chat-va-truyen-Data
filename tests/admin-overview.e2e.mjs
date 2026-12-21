// Real AdminPage and app styles with isolated API fixtures. Never connects to a live API.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { createServer } from '../frontend/node_modules/vite/dist/node/index.js'
import react from '../frontend/node_modules/@vitejs/plugin-react/dist/index.js'

const require = createRequire(process.env.CODEX_NODE_MODULES
  ? path.join(process.env.CODEX_NODE_MODULES, 'package.json') : import.meta.url)
const { chromium } = require('playwright')
const fixture = `
  import React from 'react'
  import { createRoot } from 'react-dom/client'
  import '/src/index.css'
  import '/src/styles/app.css'
  import Page from '/src/pages/AdminPage.jsx'
  import Shell from '/src/components/layout/AppShell.jsx'
  import { ChatRealtimeContext } from '/src/realtime/chatRealtimeContext.js'
  const events = new EventTarget()
  const connection = {
    on(name, handler) { events.addEventListener(name, handler) },
    off(name, handler) { events.removeEventListener(name, handler) },
  }
  window.emitPresence = userId => events.dispatchEvent(Object.assign(new Event('PresenceChanged'), { userId }))
  createRoot(document.getElementById('root')).render(
    React.createElement(ChatRealtimeContext.Provider, { value: { connectionState: 'connected', connection } },
      React.createElement(Shell, { currentPage: 'admin', user: { displayName: 'Quản trị viên', role: 'Admin' } },
        React.createElement(Page, { token: 'fixture', currentUserId: 2 })))
  )`
const server = await createServer({
  root: fileURLToPath(new URL('../frontend', import.meta.url)), configFile: false,
  cacheDir: 'node_modules/.vite-admin-overview', server: { host: '127.0.0.1', port: 0 },
  plugins: [react(), {
    name: 'admin-overview-test',
    resolveId(id) { if (id === '/fixture.jsx') return '\0fixture.jsx' },
    load(id) { if (id === '\0fixture.jsx') return fixture },
    configureServer(vite) {
      vite.middlewares.use('/test', async (_req, res) => {
        res.setHeader('Content-Type', 'text/html')
        res.end(await vite.transformIndexHtml('/test', '<div id="root"></div><script type="module" src="/fixture.jsx"></script>'))
      })
    },
  }],
})

const at = Date.now()
const iso = offset => new Date(at - offset).toISOString()
const users = ['trung', 'duy', 'dung'].map((username, i) => ({
  id: i + 1, displayName: ['Nguyễn Thành Trung', 'Nguyễn Hoàng Duy', 'Nguyễn Hoàng Dũng'][i],
  username, role: i === 1 ? 'Admin' : 'User', isOnline: i === 0, isDisabled: i === 2, lastSeenAt: iso(120000), createdAt: iso(86400000),
}))
const files = ['wiremess-speed-test-110mb.bin', 'Báo cáo PBL4.pdf', 'Bản thiết kế.zip'].map((fileName, i) => ({
  id: String(10 - i), fileName, fileSizeBytes: [110000000, 4700000, 16000000][i],
  senderId: 1, senderUsername: 'trung', receiverId: i === 1 ? 2 : 3, receiverUsername: i === 1 ? 'duy' : 'dung',
  status: i === 2 ? 'cancelled' : 'completed', transport: ['https', 'webrtc-direct', 'webrtc-turn'][i],
  acceptedAt: i === 2 ? null : iso(10 * 86400000 + i * 90000 - 1000),
  createdAt: iso(10 * 86400000 + i * 90000), finishedAt: iso(10 * 86400000 + i * 90000 - 5000),
}))
const settings = { allowRegistration: true, allowHttpsRelay: true, maxLiveRelays: 16 }
const entries = [
  ['DisableUser', 'test01', '11T07:32:35'],
  ['EnableUser', 'test01', '11T07:32:19'],
  ['DisableUser', 'user02', '10T22:12:59'],
  ['DisableUser', 'test01', '10T22:12:46'],
  ['EnableUser', 'nguyenvan123', '10T15:03:44'],
].map(([action, targetUsername, date], i) => ({
  id: String(5 - i), action, adminUserId: 4, adminUsername: 'admin',
  targetUserId: targetUsername === 'test01' ? 1 : i + 1,
  oldIsDisabled: action === 'EnableUser', newIsDisabled: action === 'DisableUser',
  reason: action === 'EnableUser' ? 'Đã xác minh tài khoản' : 'Đăng nhập bất thường',
  targetUsername, createdAt: '2026-11-' + date + '+07:00',
}))
const journal = [
  entries[0], entries[1],
  { ...entries[0], id: '12', action: 'UpdateSettings', targetUserId: null, targetUsername: null,
    reason: 'Điều chỉnh giới hạn truyền tệp', detail: 'Giới hạn mới: 16 phiên', createdAt: '2026-11-10T23:18:00Z' },
  { ...entries[2], action: 'RevokeSessions', reason: 'Yêu cầu đăng nhập lại' },
  entries[3],
  { ...entries[4], createdAt: '2026-11-09T14:03:21+07:00' },
]
const updates = []
let legacy = false
let partial = false
let browser
let serverSample = 0
let legacyPanel = true
let transferCancelled = false
const queries = []
try {
  await server.listen()
  browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  page.setDefaultTimeout(4500)
  const errors = []
  page.on('pageerror', error => { errors.push(error.message); console.error(error.message) })
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    const endpoint = url.pathname.split('/admin/')[1]
    queries.push(url)
    const reply = json => route.fulfill({ json })
    if (endpoint === 'overview') return reply({ total: 38, online: 3 })
    if (endpoint === 'audit-logs') {
      const params = url.searchParams
      if (params.get('limit') === '5') return reply({ items: entries })
      if (params.get('beforeId')) return reply({ items: [{ ...entries[3], id: '0', createdAt: '2026-11-08T21:00:00+07:00' }] })
      const items = journal.filter(item => (!params.get('target') || item.targetUsername === params.get('target'))
        && (!params.get('actor') || item.adminUsername === params.get('actor'))
        && (!params.get('action') || item.action === params.get('action')))
      return reply({ items, nextCursor: items.length === journal.length ? items.at(-1).id : null })
    }
    if (endpoint === 'users') return reply({ items: users, total: 3 })
    if (endpoint === 'users/2') return reply({ user: users[1], recentLogs: [] })
    if (endpoint === 'users/2/connections') return reply({ userId: 2, connections: [], total: 0 })
    if (endpoint === 'users/1/disable' || endpoint === 'users/1/enable') {
      users[0].isDisabled = endpoint.endsWith('/disable')
      return reply({ user: users[0], replayed: false })
    }
    if (endpoint === 'files/11/cancel') {
      transferCancelled = true
      return reply({})
    }
    if (endpoint === 'users/1') return reply({ user: users[0], recentLogs: [] })
    if (endpoint === 'users/1/connections') return reply({ userId: 1, connections: [], total: 0 })
    if (endpoint === 'monitoring') {
      const window = url.searchParams.get('window')
      const filled = window === '30d'
      const n = filled ? 30 : window === '7d' ? 7 : 24
      const bucketSeconds = n === 24 ? 3600 : 86400
      const completedBytes = Array.from({ length: n }, (_, i) => filled ? (i % 6 + 1) * (1 + i % 4) * 1000000 : 0)
      if (filled) completedBytes[19] = 114700000
      const older = { ...files[0], id: '7', fileName: 'Lịch sử.pdf' }
      const active = { ...files[0], id: '11', fileName: 'Bản ghi cuộc họp.mp4', status: 'transferring',
        createdAt: iso(5000), acceptedAt: iso(4000), finishedAt: null, relayBytes: 33000000 }
      const historySearch = !legacyPanel && url.searchParams.get('fileSearch') === 'Lịch sử'
      const previousPage = url.searchParams.has('beforeFileId')
      const fileFailureCode = url.searchParams.get('fileFailureCode')
      const failed = { ...older, status: 'failed', failureCode: fileFailureCode, fileName: 'Lỗi thử nghiệm.pdf' }
      const current = transferCancelled ? { ...active, status: 'cancelled' } : active
      const pageFiles = previousPage || historySearch ? [older] : legacyPanel ? files : [current, ...files]
      return reply({
        window, fileFiltersApplied: !legacyPanel, fileFailureCode,
        files: fileFailureCode ? [failed] : url.searchParams.get('fileStatus') === 'active'
          ? pageFiles.filter(f => f.status === 'transferring') : pageFiles,
        nextFileId: previousPage || historySearch ? null : '8',
        metrics: {
          totalConnections: 5, activeHttp: 1, activeHub: 0, generatedAt: iso(0), fileEvents: [],
          series: [{ kind: 'HTTP', at: iso(15000), requestsPerSecond: 2 }, { kind: 'SignalR', at: iso(5000), requestsPerSecond: 1 }],
          operations: [
            { kind: 'SignalR', operation: 'Heartbeat', count: 12, errors: 0, cancelled: 0, rejected: 0, averageMs: 1, p95Ms: 2 },
            { kind: 'HTTP', operation: 'GET /api/v1/admin/monitoring', count: 125, errors: 0, cancelled: 1,
            rejected: 0, averageMs: 13, p95Ms: 35, inBytes: 2200, outBytes: 320000 }],
        },
        services: ['HTTP API', 'SQL Server', 'SignalR Hub', 'STUN/TURN'].map(label => ({ key: label, label, status: 'healthy' })),
        os: { cpuPercent: 1.3, processMemoryBytes: 233200000 },
        summary: {
          topErrors: filled ? [{ code: 'HASH_MISMATCH', count: 1 }, { code: 'WEBRTC_FAILED', count: 1 }] : [],
          activeRelays: 0, maxLiveRelays: 16, activeNow: 0, total24h: filled ? 62 : 0,
          completed24h: filled ? (legacy && !partial ? 2 : 59) : 0, failed24h: filled ? 2 : 0, relayBytes24h: filled ? 110000000 : 0,
          transports: { webrtcDirect: filled ? 46 : 0, webrtcTurn: filled ? 6 : 0, httpsRelay: filled ? 10 : 0 },
          timeline: legacy ? undefined : { since: iso(bucketSeconds * 1000 * n), bucketSeconds, completedBytes },
        },
        anomalies: window === '7d' ? { highConnections: [{ userId: 1, username: 'trung', connections: 24 }] } : {},
      })
    }
    if (endpoint === 'server-details') return reply({
      generatedAt: iso(-5000 * ++serverSample),
      host: { hostname: 'localhost', osName: 'Windows 11', logicalCores: 8, osUptimeSeconds: 12202, processUptimeSeconds: 806,
        architecture: 'x64', cpuModel: 'Intel Core i5', dotNetVersion: '.NET 10' },
      runtime: { cpuPercent: [3, 12, 8, 21, 9][serverSample % 5], threadPoolWorkers: 4, osThreads: 21, threadPoolPending: 0 },
      network: legacyPanel ? undefined : { receivedBytes: 1e7 * serverSample, sentBytes: 5e6 * serverSample, interfaceSet: 3 },
      transfers: { httpsCurrentBytes: 8388608, httpsPeakBytes: 16777216, httpsMultipartBytes: 8388608,
        httpsMultipartParts: 2, httpsMultipartCapBytes: 268435456, httpsStreamAllocatedBytes: 0,
        httpsTransferringSessions: 1, maxLiveRelays: 16, webRtcDirectBytes: 0, webRtcDirectSessions: 2,
        webRtcTurnSessions: 1, webRtcTurnProcessBytes: 22000000, webRtcTurnPeakBytes: 31000000 },
      storage: { totalBytes: 1e11, usedBytes: 1e10, freeBytes: 9e10, volumes: [], appDriveName: 'D', sqlDataBytes: 1e9, sqlLogBytes: 0, appFilesBytes: 0, otherUsedBytes: 9e9 },
      memory: { totalBytes: 8e9, usedBytes: 3e9,
        topProcesses: [{ name: 'PBL4', count: 1, memoryBytes: 2e8, percentOfHost: 2.5 }],
        breakdown: { pbl4Bytes: 2e8, coreServicesBytes: 8e8, otherUsedBytes: 2e9, freeBytes: 5e9 } },
    })
    if (endpoint === 'settings') {
      if (route.request().method() === 'PUT') {
        updates.push(route.request().postDataJSON())
        Object.assign(settings, updates.at(-1))
      }
      return reply(settings)
    }
    errors.push('Unexpected endpoint ' + endpoint)
    return route.fulfill({ status: 404 })
  })

  const button = name => page.getByRole('button', { name, exact: true })
  const tab = name => page.getByRole('tab', { name, exact: true })
  const capture = async name => {
    if (process.env.ADMIN_SCREENSHOTS) await page.screenshot({ path: path.join(process.env.ADMIN_SCREENSHOTS, name + '.png'), animations: 'disabled' })
  }
  const fits = async () => {
    const overflow = await page.locator('#main, .aw-dashboard, .aw-table-wrap, .aw-navigation, .aw-activity, .aw-header, .aw-card, .aw-kpi-grid, .aw-drawer-body, .aw-tree-day, .aw-tree-entry, .aw-audit-bar').evaluateAll(
      elements => elements.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.id))
    assert.deepEqual(overflow, [], 'Overflow at ' + page.viewportSize().width + 'px: ' + overflow.join(', '))
  }
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port + '/test')
  await button('Xem 30 ngày').waitFor()
  await page.evaluate(() => document.fonts.ready)
  assert.equal(await page.locator('.aw-recent tbody tr').count(), 3)
  assert.match(await page.locator('.aw-recent').innerText(), /110 MB/)
  assert.equal(await page.locator('.aw-alert-stack').count(), 0)
  const recent = page.getByRole('table', { name: 'Nhật ký gần đây' })
  const captureLogs = async name => {
    if (process.env.ADMIN_SCREENSHOTS) {
      await page.locator('.aw-dashboard .aw-recent-logs').screenshot({ path: path.join(process.env.ADMIN_SCREENSHOTS, name + '.png') })
      await page.locator('#main').evaluate(el => el.scrollTo(0, 0))
    }
  }
  await recent.waitFor()
  assert.equal(await recent.locator('tbody tr').count(), 5)
  assert.equal(await recent.locator('time span').first().textContent(), '07:32:35')
  await captureLogs('recent-logs')
  await capture('overview-empty')
  await button('Xem 30 ngày').click()
  await page.locator('.aw-bars').waitFor()
  assert.equal(await page.locator('.aw-bars > div').count(), 30)
  await capture('overview')
  await page.locator('.aw-volume-chart').focus()
  await page.keyboard.press('ArrowRight')
  assert.match(await page.locator('.aw-volume-head').innerText(), /4 MB/)
  await page.locator('.aw-volume-chart').blur()
  for (const width of [1536, 1280, 1100, 960, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    if ([1280, 390].includes(width)) await capture('overview-' + width)
    await fits()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await button('Mở menu').click()
  await page.getByRole('dialog', { name: 'Điều hướng chính' }).waitFor()
  await capture('navigation')
  await button('Đóng menu').click()
  assert.equal(await page.locator('#main').evaluate(el => el.clientWidth), 390)
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await capture('overview-dark')
  await captureLogs('recent-logs-mobile')
  await recent.getByRole('button', { name: '@test01' }).first().click()
  await page.getByRole('region', { name: 'Kết nối hiện tại' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  await tab('Tổng quan').click()
  await button('Xem nhật ký').click()
  assert.equal(await tab('Nhật ký').getAttribute('aria-selected'), 'true')
  await tab('Tổng quan').click()
  legacy = true
  await button('Làm mới').click()
  await page.locator('.aw-volume-head strong', { hasText: '114,7 MB' }).waitFor()
  partial = true
  await button('Làm mới').click()
  await page.getByText(/chưa trả đủ dữ liệu/).waitFor()
  assert.equal(await page.locator('.aw-bars').count(), 0)
  legacy = false
  await button('7 ngày').click()
  await page.getByText('Tài khoản bất thường').waitFor()
  await fits()
  await button('24 giờ').click()
  await button('Xem 30 ngày').waitFor()
  await page.locator('.aw-file-link').first().click()
  await page.getByRole('button', { name: /Quay lại/ }).waitFor()
  await capture('detail')
  await page.getByRole('button', { name: /Quay lại/ }).click()
  await page.locator('.aw-recent .aw-person-name').first().click()
  assert.equal(await tab('Tài khoản').getAttribute('aria-selected'), 'true')
  await page.getByRole('region', { name: 'Kết nối hiện tại' }).waitFor()
  await capture('profile')
  const presence = page.getByRole('dialog').locator('.aw-presence')
  await presence.filter({ hasText: 'Đang trực tuyến' }).waitFor()
  users[0].isOnline = false
  await page.evaluate(() => window.emitPresence(1))
  await presence.filter({ hasText: 'Ngoại tuyến' }).waitFor()
  await page.locator('.aw-accounts-table .aw-presence.online').waitFor({ state: 'detached' })
  users[0].isOnline = true
  await page.evaluate(() => window.emitPresence(1))
  await presence.filter({ hasText: 'Đang trực tuyến' }).waitFor()
  let revoked = false
  page.once('dialog', async dialog => {
    revoked = dialog.message().includes('@trung')
    await dialog.dismiss()
  })
  await button('Đăng xuất mọi nơi').click()
  assert.ok(revoked)
  assert.ok(!queries.some(url => url.pathname.includes('revoke-sessions')))
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({state: 'hidden'})
  assert.equal(await tab('Tổng quan').getAttribute('aria-selected'), 'true')
  await tab('Tài khoản').click()
  await page.locator('.aw-accounts-table').waitFor()
  const accountSearch = page.getByLabel('Tìm tài khoản')
  const accountResult = page.waitForResponse(response => new URL(response.url()).searchParams.get('search') === 'trung')
  await accountSearch.fill('@trung')
  await accountResult
  await tab('Tổng quan').click()
  await page.getByRole('button', {name: /Đang trực tuyến/}).click()
  assert.equal(await accountSearch.inputValue(), '')
  await page.getByLabel('Lọc tài khoản', {exact:true}).selectOption('all')
  await page.getByText('Tối đa 25 tài khoản mỗi trang').waitFor()
  await button('Quản lý').nth(1).click()
  await page.getByText(/Đây là tài khoản bạn đang dùng/).waitFor()
  assert.equal(await button('Đăng xuất mọi nơi').count(), 0)
  assert.equal(await button('Chuyển thành người dùng').count(), 0)
  await page.keyboard.press('Escape')
  await button('Quản lý').first().click()
  await page.locator('.aw-profile').getByText('@trung', { exact: true }).waitFor()
  assert.equal(await page.locator('.aw-drawer-head').getByText('@trung', { exact: true }).count(), 1)
  await page.getByText('Quyền nâng cao').click()
  await button('Cấp quyền quản trị').click()
  await page.keyboard.press('Escape')
  await page.locator('dialog.aw-dialog').waitFor({state:'hidden'})
  await button('Đặt lại mật khẩu').click()
  await page.keyboard.press('Escape')
  await page.locator('dialog.aw-dialog').waitFor({state:'hidden'})
  await button('Khóa tài khoản').click()
  await page.keyboard.press('Escape')
  await page.locator('dialog.aw-dialog').waitFor({state:'hidden'})
  assert.ok(await page.getByRole('dialog', {name:'Chi tiết tài khoản'}).isVisible())
  for (const verb of ['khóa', 'mở khóa']) {
    await button(verb === 'khóa' ? 'Khóa tài khoản' : 'Mở khóa tài khoản').click()
    await page.locator('dialog.aw-dialog textarea').fill('Thử với tài khoản mẫu')
    await button('Xác nhận ' + verb).click()
    const result = page.getByRole('dialog').getByText('Đã ' + verb + ' tài khoản @trung.')
    await result.waitFor()
    assert.ok(await result.evaluate(el => el.getBoundingClientRect().bottom < window.innerHeight))
  }
  await page.keyboard.press('Escape')
  await accountSearch.blur()
  await capture('accounts')
  await fits()
  await tab('Máy chủ').click()
  await page.locator('.aw-live-graph').first().waitFor()
  assert.equal(await page.locator('.aw-live-graph').count(), 2)
  legacyPanel = false
  await button('Làm mới').click()
  await page.getByText('Đang đo tốc độ nhận và gửi').waitFor()
  await button('Làm mới').click()
  await page.getByText('3 MB/s', { exact: true }).waitFor()
  assert.equal(await page.locator('.aw-proc-list .aw-proc-bar > div').first().evaluate(el => el.style.width), '2.5%')
  await page.getByText('HTTP API và SignalR Hub', {exact:true}).click()
  await page.locator('.aw-traffic-table').waitFor()
  await page.getByText('SignalR Hub (1 req/s)', { exact: true }).waitFor()
  await page.getByLabel('Giao thức', { exact: true }).selectOption('hub')
  assert.equal(await page.locator('.aw-traffic-table tbody tr').count(), 1)
  assert.match(await page.locator('.aw-traffic-table').innerText(), /Heartbeat/)
  await page.getByLabel('Giao thức', { exact: true }).selectOption('all')
  await fits()
  await page.getByText('HTTP API và SignalR Hub', {exact:true}).click()
  await button('Cấu hình').click()
  await page.getByRole('spinbutton').fill('12')
  await page.getByLabel('Lý do thay đổi').fill('Kiểm tra giao diện')
  await capture('settings')
  await fits()
  await button('Lưu cấu hình').click()
  await page.getByText(/Đã lưu cấu hình/).waitFor()
  assert.deepEqual(updates, [{ allowRegistration: true, allowHttpsRelay: true, maxLiveRelays: 12, reason: 'Kiểm tra giao diện' }])
  await button('Đóng cấu hình').click()
  legacyPanel = true
  await tab('Truyền tệp').click()
  await page.getByLabel('Tìm phiên truyền tệp').waitFor()
  await page.locator('.aw-transfers-table').waitFor()
  await capture('transfers')
  await fits()
  const transferRows = page.locator('.aw-transfers-table tbody tr')
  assert.match(await transferRows.first().textContent(), /27,5 MB\/s/)
  const searchFile = page.getByLabel('Tìm phiên truyền tệp')
  await searchFile.fill('@trung')
  assert.equal(await transferRows.count(), 3)
  await searchFile.fill('@duy')
  assert.equal(await transferRows.count(), 1)
  await searchFile.fill('')
  await page.getByLabel('Trạng thái truyền tệp').selectOption('cancelled')
  assert.equal(await transferRows.count(), 1)
  await page.getByLabel('Trạng thái truyền tệp').selectOption('all')
  await page.getByLabel('Phương thức truyền').selectOption('https')
  assert.equal(await transferRows.count(), 1)
  await button('Xóa bộ lọc').click()
  await button('Trang tiếp').click()
  await page.getByText('Lịch sử.pdf', { exact: true }).waitFor()
  await button('Trang trước').click()
  await transferRows.nth(2).waitFor()
  legacyPanel = false
  await searchFile.fill('Lịch sử')
  await page.getByText('Lịch sử.pdf', { exact: true }).waitFor()
  assert.equal(await page.locator('.aw-filter-scope').count(), 0)
  await button('Xóa bộ lọc').click()
  await page.getByText('30%', { exact: true }).waitFor()
  let cancelled = false
  page.once('dialog', async dialog => {
    cancelled = dialog.message().includes('Bản ghi cuộc họp.mp4')
    await dialog.dismiss()
  })
  assert.equal(await button('Hủy').count(), 0)
  await transferRows.first().locator('.aw-file-name').click()
  await button('Hủy phiên').click()
  assert.ok(cancelled)
  assert.ok(!queries.some(url => url.pathname.endsWith('/cancel')))
  await page.getByRole('button', {name:/Quay lại/}).click()
  await tab('Nhật ký').click()
  await page.getByRole('heading', { name: 'Nhật ký quản trị' }).waitFor()
  const tree = page.getByRole('region', { name: 'Nhật ký theo ngày' })
  await tree.waitFor()
  const days = tree.locator('.aw-tree-day')
  assert.equal(await days.count(), 3)
  assert.equal(await days.first().getByRole('listitem').count(), 3)
  assert.equal(await days.first().locator('time').last().textContent(), '06:18:00')
  const firstDay = days.first().getByRole('button', { name: /11 tháng 11/ })
  await firstDay.click()
  assert.equal(await firstDay.getAttribute('aria-expanded'), 'false')
  assert.equal(await tree.getByRole('listitem').count(), 3)
  await firstDay.press('Enter')
  const firstLog = tree.getByRole('button', { name: /Khóa tài khoản @test01 07:32:35/ })
  const arrow = tree.locator('.aw-tree-row .aw-tree-chevron').first()
  const box = await arrow.boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await days.first().getByText('Được phép đăng nhập → Bị khóa').waitFor()
  await fits()
  await firstLog.click()
  await tree.getByRole('button', { name: /Cập nhật cấu hình hệ thống/ }).click()
  await tree.getByText('Giới hạn mới: 16 phiên').waitFor()
  assert.equal(await tree.locator('.aw-tree-detail:visible').count(), 1)
  await tree.getByRole('button', { name: /Cập nhật cấu hình hệ thống/ }).click()
  await tree.getByRole('button', { name: '@test01', exact: true }).first().click()
  await page.getByRole('region', { name: 'Kết nối hiện tại' }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.equal(await tab('Nhật ký').getAttribute('aria-selected'), 'true')
  await button('Trang tiếp').click()
  await tree.getByText(/8 tháng 11/).waitFor()
  assert.equal(await days.count(), 1)
  await button('Trang trước').click()
  await firstLog.waitFor()
  await button('Thêm bộ lọc').click()
  const dates = page.locator('.aw-audit-date-row input[type=datetime-local]')
  await dates.first().fill('2026-11-22T07:30')
  await dates.last().fill('2026-11-19T07:30')
  await button('Lọc').click()
  await page.getByText('Ngày bắt đầu phải trước ngày kết thúc.').waitFor()
  await fits()
  await dates.last().fill('2026-11-23T08:15')
  const rangeQuery = page.waitForResponse(response => new URL(response.url()).searchParams.has('from'))
  await button('Lọc').click()
  const range = new URL((await rangeQuery).url()).searchParams
  assert.equal(range.get('from'), '2026-11-22T00:30:00.000Z')
  assert.equal(range.get('to'), '2026-11-23T01:15:00.000Z')
  await button('Đặt lại').click()
  await button('Thêm bộ lọc').click()
  await page.getByLabel('Tìm quản trị viên').fill('@admin')
  await page.getByLabel('Tìm người bị tác động').fill('@test01')
  const auditResult = page.waitForResponse(response => new URL(response.url()).searchParams.get('target') === 'test01')
  await button('Lọc').click()
  assert.equal(new URL((await auditResult).url()).searchParams.get('actor'), 'admin')
  await tree.getByRole('listitem').nth(3).waitFor({ state: 'hidden' })
  assert.equal(await tree.getByRole('listitem').count(), 3)
  await button('Đặt lại').click()
  await tree.getByRole('listitem').nth(5).waitFor()
  await page.locator('#main').evaluate(el => el.scrollTo(0, 0))
  await capture('logs')
  await fits()
  await page.evaluate(() => document.documentElement.removeAttribute('data-theme'))
  for (const [key, label] of Object.entries({ users: 'Tài khoản', transfers: 'Truyền tệp', logs: 'Nhật ký', server: 'Máy chủ' })) {
    await tab(label).click()
    if (key === 'server') {
      for (let i = 0; i < 5; i++) {
        const before = await page.locator('.aw-live-resources .aw-caption').textContent()
        await button('Làm mới').click()
        await page.waitForFunction(text => document.querySelector('.aw-live-resources .aw-caption')?.textContent !== text, before)
      }
    }
    await page.mouse.move(0, 0)
    await page.locator('#main').evaluate(el => el.scrollTo(0, 0))
    for (const width of [320, 390, 768, 1024, 1100, 1280, 1440]) {
      await page.setViewportSize({ width, height: 900 })
      await fits()
      if (width === 1440 || width === 390) await capture(key + (width === 1440 ? '-desktop' : '-mobile'))
    }
  }
  await tab('Nhật ký').click()
  await firstLog.click()
  await page.mouse.move(0, 0)
  await page.locator('#main').evaluate(el => el.scrollTo(0, 0))
  await capture('logs-expanded')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await capture('logs-dark')
  await firstLog.click()
  await page.getByLabel('Hành động', { exact: true }).selectOption('CancelTransfer')
  await button('Lọc').click()
  await page.getByText('Chưa có bản ghi nhật ký phù hợp').waitFor()
  await tab('Tài khoản').click()
  await button('Quản lý').first().click()
  const userLogs = page.waitForResponse(res => new URL(res.url()).searchParams.has('userId'))
  await button('Xem nhật ký của tài khoản').click()
  assert.equal(new URL((await userLogs).url()).search, '?userId=1&limit=20')
  await button('Đặt lại').click()
  await firstLog.waitFor()
  await tab('Tổng quan').click()
  await button('30 ngày').click()
  const errorResults = page.waitForResponse(res => new URL(res.url()).searchParams.has('fileFailureCode'))
  await page.getByRole('button', {name: /Sai SHA-256/}).click()
  const errorParams = new URL((await errorResults).url()).searchParams
  assert.equal(errorParams.get('fileFailureCode'), 'HASH_MISMATCH')
  assert.equal(errorParams.get('window'), '30d')
  await page.getByText('Lỗi thử nghiệm.pdf').waitFor()
  await button('Xóa bộ lọc').click()
  await page.getByLabel('Trạng thái truyền tệp').selectOption('active')
  await page.locator('.aw-transfers-table tbody tr:only-child').waitFor()
  await button('Chi tiết').click()
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: async () => { throw Error('denied') } }
  }))
  await button('Sao chép nhật ký').click()
  await page.getByText(/Không thể sao chép nhật ký/).waitFor()
  await page.evaluate(() => { navigator.clipboard.writeText = async text => { window.testLog = text } })
  await button('Sao chép nhật ký').click()
  await button('Đã sao chép').waitFor()
  assert.ok(await page.evaluate(() => window.testLog.length > 0))
  assert.equal(await page.getByText(/Không thể sao chép nhật ký/).count(), 0)
  page.once('dialog', dialog => dialog.accept())
  await button('Hủy phiên').click()
  await page.getByText('Không có phiên truyền tệp phù hợp').waitFor()
  await page.getByLabel('Trạng thái truyền tệp').selectOption('all')
  await transferRows.nth(3).waitFor()
  assert.equal(await page.getByRole('button', {name:/Quay lại/}).count(), 0)
  assert.deepEqual(errors, [])
  console.log('Admin overview, audit tree, transfer details, account link, alerts, settings and responsive layouts passed.')
} finally {
  await browser?.close()
  await server.close()
}
