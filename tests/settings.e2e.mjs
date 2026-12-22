import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import path from 'node:path'
import { origin, testRun, api } from './text-test-helpers.mjs'
import { preferences, transferOptions } from '../frontend/src/utils/preferences.js'

const require = createRequire(path.join(process.env.CODEX_NODE_MODULES, 'package.json'))
const { chromium } = require('playwright')
const run = testRun()
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] })
const context = await browser.newContext({ locale: 'vi-VN', viewport: { width: 1440, height: 900 } })
const page = await context.newPage()
page.setDefaultTimeout(9000)
const errors = []
page.on('pageerror', error => errors.push(error.message))
const button = name => page.getByRole('button', { name, exact: true })
const toggle = name => page.getByRole('switch', { name, exact: true })
const choice = name => page.getByRole('combobox', { name, exact: true })
const tab = name => page.getByRole('navigation', { name: 'Nhóm cài đặt' }).getByRole('button', { name, exact: true })
async function login(i) {
  await page.locator('input[name=username]:visible').fill(run.names[i])
  await page.locator('#auth-password').fill(run.password)
  await button('Đăng nhập').click()
  await page.locator('.prefs').waitFor()
}
async function capture(name) {
  if (process.env.TEST_ARTIFACTS) await page.screenshot({
    path: path.join(process.env.TEST_ARTIFACTS, name + '.png'), animations: 'disabled',
  })
  assert.equal(await page.evaluate(() => ['html','#main','.prefs','.pref-tabs','.settings-card'].some(
    selector => [...document.querySelectorAll(selector)].some(e => e.scrollWidth > e.clientWidth + 1))), false, name)
}
try {
  await run.register()
  await page.goto(origin + '/#settings')
  await login(0)
  await capture('appearance')
  await button('Hệ thống').click()
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.locator('html[data-theme=dark]').waitFor()
  await capture('dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await page.locator('html[data-theme=light]').waitFor()
  await toggle('Giao diện gọn').click()
  await choice('Phím gửi tin nhắn').selectOption('button')
  await tab('Thông báo').click()
  await capture('notifications')
  await toggle('Âm thanh thông báo').click()
  await toggle('Thông báo trong ứng dụng').click()
  assert(await button('Gửi thử thông báo').isDisabled())
  await context.grantPermissions(['notifications'], { origin })
  await page.getByText(/Đã cấp quyền/).waitFor()
  await toggle('Thông báo trên màn hình').click()
  await button('Gửi thử thông báo').click()
  assert.equal(await page.locator('.app-toast').count(), 0)
  await toggle('Thông báo trên màn hình').click()
  console.log('PASS system theme, compact, send key, notification permissions and disabled channels')

  await tab('Nhà phát triển').click()
  await toggle('Hiện thông số truyền tệp').click()
  assert.equal(await choice('Chế độ WebRTC').inputValue(), 'auto')
  const {developer} = await page.evaluate(id => JSON.parse(localStorage.getItem('pbl4-settings:v2:' + id)), run.users[0].id)
  assert.deepEqual(transferOptions(developer), { ...transferOptions(preferences().developer), developerMode: true })
  await choice('Chế độ WebRTC').selectOption('connections')
  await choice('Số kết nối WebRTC').selectOption('4')
  await choice('Số kết nối HTTPS').selectOption('1')
  await page.reload({ waitUntil: 'networkidle' })
  assert.equal(await choice('Số kết nối WebRTC').inputValue(), '4')
  await capture('developer')
  for (const width of [320,390,768,1024,1280,1920]) {
    await page.setViewportSize({ width, height: 844 })
    for (const [i,label] of ['Giao diện','Thông báo','Tài khoản','Nhà phát triển'].entries()) {
      await tab(label).click()
      await capture('settings-' + width + '-' + i)
    }
  }
  console.log('PASS reload, independent developer switch, responsive layout on all tabs')
  await page.setViewportSize({ width: 1440, height: 900 })
  await button('Đăng xuất').click()
  await login(1)
  assert.equal(await toggle('Giao diện gọn').getAttribute('aria-checked'), 'false')
  assert.equal(await choice('Phím gửi tin nhắn').inputValue(), 'enter')
  await tab('Nhà phát triển').click()
  assert.equal(await choice('Chế độ WebRTC').inputValue(), 'auto')
  await button('Đăng xuất').click()
  await login(0)
  assert.equal(await choice('Số kết nối WebRTC').inputValue(), '4')
  await button('Khôi phục mặc định').click()
  await button('Khôi phục').click()
  assert.equal(await choice('Chế độ WebRTC').inputValue(), 'auto')
  console.log('PASS user isolation and reset')

  const session = await api('/sessions', { method: 'POST', body: { username:run.names[0], password:run.password } })
  const token = session.data.accessToken
  await tab('Tài khoản').click()
  await page.locator('#display-name').fill('Minh Châu')
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 50
    canvas.height = 90
    canvas.getContext('2d').fillRect(0, 0, 50, 90)
    return canvas.toDataURL().split(',')[1]
  })
  await page.locator('.prefs-upload input').setInputFiles({ name:'test.png', mimeType:'image/png', buffer: Buffer.from(data,'base64') })
  await page.getByAltText('Ảnh đại diện đã chọn').waitFor()
  await button('Lưu thay đổi').click()
  await page.getByText('Đã lưu hồ sơ.').waitFor()
  await page.waitForFunction(() => document.querySelector('.sidebar-account-card img')?.naturalWidth === 192)
  const profile = await api('/users/me', {token})
  assert.equal(profile.data.displayName,'Minh Châu')
  const avatarUrl = origin + '/api/v1/users/' + profile.data.avatarPath
  assert.equal((await fetch(avatarUrl)).status,401)
  await button('Gỡ ảnh').click()
  await button('Lưu thay đổi').click()
  await page.getByText('Đã lưu hồ sơ.').waitFor()
  assert.equal((await fetch(avatarUrl, {headers:{Authorization:'Bearer '+token}})).status,404)
  console.log('PASS profile, avatar upload, signed-in access and deletion')
  await page.fill('#currentPassword','incorrect12345')
  await page.fill('#newPassword',run.password+'x')
  await page.fill('#repeat',run.password+'x')
  await button('Đổi mật khẩu').click()
  await page.getByText('Mật khẩu hiện tại chưa đúng.').waitFor()
  await page.fill('#currentPassword',run.password)
  await button('Đổi mật khẩu').click()
  await page.locator('#auth-password').waitFor()
  assert.equal((await api('/users/me',{token})).status,401)
  assert.equal((await api('/sessions',{method:'POST',body:{username:run.names[0],password:run.password+'x'}})).status,201)
  assert.deepEqual(errors,[])
  console.log('PASS password checks, revocation and new sign in')
} finally {
  await browser.close()
  await run.cleanup()
}
