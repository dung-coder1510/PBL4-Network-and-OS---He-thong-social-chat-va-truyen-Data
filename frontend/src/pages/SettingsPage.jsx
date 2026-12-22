import { useEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import MobileMenuButton from '../components/layout/MobileMenuButton.jsx'
import RelayDiagnostics from '../components/files/RelayDiagnostics.jsx'
import AccountSettings from '../features/settings/AccountSettings.jsx'
import { MAX_FILE_CHANNELS, V7_CONNECTION_COUNTS } from '../services/fileProtocol.js'
import { RELAY_CONNECTION_COUNTS } from '../services/fileRelayProtocol.js'
import { DEFAULT_MULTIPART_CONNECTIONS } from '../services/fileRelayMultipart.js'
import { useNotifications } from '../realtime/notificationContext.js'
import '../styles/settings.css'

const tabs = [
  ['appearance', 'Giao diện', 'sun'],
  ['profile', 'Tài khoản', 'users'],
  ['notifications', 'Thông báo', 'bell'],
  ['developer', 'Nhà phát triển', 'activity'],
]

function Switch({ title, description, checked, disabled, change }) {
  return <button className="pref-row pref-switch" type="button" role="switch"
    aria-checked={checked} aria-label={title} disabled={disabled} onClick={() => change(!checked)}>
    <span><strong>{title}</strong><span className="pref-hint">{description}</span></span>
    <span className="pref-track" aria-hidden="true" />
  </button>
}

function Choice({ title, description, value, change, children }) {
  return <label className="pref-row pref-choice">
    <span><strong>{title}</strong><span className="pref-hint">{description}</span></span>
    <select aria-label={title} value={value} onChange={e => change(e.target.value)}>{children}</select>
  </label>
}

function ThemePreview({ dark }) {
  return <span className={'pref-sample' + (dark ? ' is-dark' : '')} aria-hidden="true">
    <span className="sample-sidebar"><i /><i /><i /></span>
    <span className="sample-chat"><i /><i /><i /></span>
  </span>
}

function Appearance({ prefs }) {
  const { value: { theme, ui }, update } = prefs
  return <div className="prefs-columns">
    <section className="settings-card">
      <h2>Chủ đề</h2>
      <p>Chọn giao diện cho Nối trên trình duyệt này.</p>
      <div className="prefs-themes">
        {[['light', 'Sáng'], ['dark', 'Tối'], ['system', 'Hệ thống']].map(([key, label]) =>
          <button type="button" key={key} aria-pressed={theme === key} onClick={() => update('theme', key)}>
            <span className={'sample-frame sample-' + key}>
              <ThemePreview dark={key === 'dark'} />
              {key === 'system' && <ThemePreview dark />}
            </span>
            <span className="pref-sample-name">{label}<span>{theme === key && <Icon name="check" />}</span></span>
          </button>)}
      </div>
    </section>
    <section className="settings-card">
      <h2>Hiển thị và thao tác</h2>
      <Switch title="Giao diện gọn" description="Giảm khoảng cách giữa các tin nhắn và các cuộc trò chuyện."
        checked={ui.compactMode} change={compactMode => update('ui', { compactMode })} />
      <Choice title="Phím gửi tin nhắn" value={ui.sendWithEnter ? 'enter' : 'button'}
        description={ui.sendWithEnter ? 'Nhấn Shift + Enter để xuống dòng.' : 'Nhấn Enter để xuống dòng. Bấm nút gửi để gửi tin.'}
        change={value => update('ui', { sendWithEnter: value === 'enter' })}>
        <option value="enter">Enter để gửi</option>
        <option value="button">Dùng nút gửi</option>
      </Choice>
    </section>
  </div>
}

function permissionNow() {
  return typeof window.Notification === 'function' ? Notification.permission : 'unsupported'
}

function Notifications({ value, change }) {
  const { sendTest } = useNotifications()
  const [permission, setPermission] = useState(permissionNow)
  const [requesting, setRequesting] = useState(false)
  const [status, setStatus] = useState('')
  const allowed = permission === 'granted'
  const blocked = permission === 'denied' || permission === 'unsupported'
  useEffect(() => {
    let mounted = true
    let access
    const sync = () => { setPermission(permissionNow()); setStatus('') }
    window.addEventListener('focus', sync)
    document.addEventListener('visibilitychange', sync)
    navigator.permissions?.query({ name: 'notifications' }).then(result => {
      if (!mounted) return
      access = result
      access.addEventListener('change', sync)
      sync()
    }).catch(() => {})
    return () => {
      mounted = false
      access?.removeEventListener('change', sync)
      window.removeEventListener('focus', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [])

  function set(patch) {
    change(patch)
    setStatus('')
  }

  async function toggleDesktop(enabled) {
    if (!enabled || allowed) return set({ desktopEnabled: enabled })
    setRequesting(true)
    try {
      const result = await Notification.requestPermission()
      setPermission(result)
      set({ desktopEnabled: result === 'granted' })
    } catch {
      setPermission(permissionNow())
      setStatus('Không xin được quyền thông báo. Hãy kiểm tra cài đặt trang web.')
    } finally { setRequesting(false) }
  }

  const description = {
    unsupported: 'Trình duyệt này không hỗ trợ thông báo trên màn hình.',
    denied: 'Đang bị chặn. Mở quyền của trang web trên thanh địa chỉ và cho phép thông báo.',
    default: 'Bật để xin quyền gửi thông báo khi bạn chuyển sang cửa sổ khác.',
    granted: 'Đã cấp quyền. Nhận thông báo khi bạn dùng tab hoặc cửa sổ khác.',
  }
  const canTest = value.inAppEnabled || value.soundEnabled || (value.desktopEnabled && allowed)
  return <div className="prefs-columns prefs-split">
    <section className="settings-card">
      <h2>Thông báo tin nhắn và tệp</h2>
      <Switch title="Thông báo trong ứng dụng" description="Hiện thẻ thông báo khi có tin mới hoặc lời mời nhận tệp."
        checked={value.inAppEnabled} change={inAppEnabled => set({ inAppEnabled })} />
      <Switch title="Âm thanh thông báo" description="Phát âm báo khi nhận tin nhắn hoặc tệp."
        checked={value.soundEnabled} change={soundEnabled => set({ soundEnabled })} />
      <Switch title="Thông báo trên màn hình" description={description[permission]}
        checked={allowed && value.desktopEnabled} disabled={blocked || requesting} change={toggleDesktop} />
    </section>
    <section className="settings-card">
      <h2>Kiểm tra thông báo</h2>
      <p>{canTest ? 'Chỉ thử các loại thông báo đang bật trên trình duyệt này.' : 'Bật ít nhất một loại thông báo để gửi thử.'}</p>
      <div className="prefs-actions">
        <button className="btn" type="button" onClick={() => setStatus(sendTest())} disabled={!canTest || requesting}>
          <Icon name="bell" />Gửi thử thông báo
        </button>
      </div>
      {status && <p role="status">{status}</p>}
    </section>
  </div>
}

function Developer({ value, change, token }) {
  const connections = value.relayConnectionCount ?? DEFAULT_MULTIPART_CONNECTIONS
  return <div className="prefs-columns prefs-split">
    <section className="settings-card">
      <h2>Cấu hình truyền tệp</h2>
      <p>Thay đổi sẽ áp dụng từ lần gửi tiếp theo.</p>
      <Choice title="Chế độ WebRTC" description={value.mode === 'auto'
        ? 'Ứng dụng tự chọn theo dung lượng tệp và khả năng của hai máy.'
        : value.mode === 'channels' ? 'Nhiều kênh dùng chung một kết nối WebRTC.' : 'Mỗi kết nối có một kênh truyền riêng.'}
        value={value.mode} change={mode => change({ mode })}>
        <option value="auto">Tự động</option>
        <option value="connections">Kết nối riêng</option>
        <option value="channels">Chia theo kênh</option>
      </Choice>
      {value.mode === 'connections' && <Choice title="Số kết nối WebRTC" value={value.webrtcConnectionCount}
        change={v => change({ webrtcConnectionCount: Number(v) })}>
        {V7_CONNECTION_COUNTS.map(n => <option key={n} value={n}>{n} kết nối</option>)}
      </Choice>}
      {value.mode === 'channels' && <Choice title="Số kênh truyền tệp" value={value.fileChannelCount}
        change={v => change({ fileChannelCount: Number(v) })}>
        {Array.from({ length: MAX_FILE_CHANNELS }, (_, i) => <option key={i} value={i + 1}>{i + 1} kênh</option>)}
      </Choice>}
      <Switch title="Cho phép chuyển tiếp qua TURN" checked={value.allowTurnForFiles}
        change={allowTurnForFiles => change({ allowTurnForFiles })}
        description="Cho phép WebRTC dùng máy chủ TURN khi không kết nối trực tiếp được. Nếu WebRTC thất bại, ứng dụng sẽ thử HTTPS khi có hỗ trợ." />
      <Choice title="Số kết nối HTTPS" description="Dùng khi truyền tệp qua máy chủ và khi đo tốc độ."
        value={value.relayConnectionCount ?? ''} change={v => change({ relayConnectionCount: v ? Number(v) : null })}>
        <option value="">Mặc định ({DEFAULT_MULTIPART_CONNECTIONS})</option>
        {RELAY_CONNECTION_COUNTS.map(n => <option key={n} value={n}>{n} kết nối</option>)}
      </Choice>
    </section>
    <div className="prefs-stack">
      <section className="settings-card">
        <h2>Theo dõi kỹ thuật</h2>
        <Switch title="Hiện thông số truyền tệp" checked={value.enabled} change={enabled => change({ enabled })}
          description="Xem độ trễ, bộ đệm và tốc độ trong chi tiết phiên truyền. Cấu hình truyền tệp được giữ nguyên." />
      </section>
      <RelayDiagnostics token={token} connections={connections} />
    </div>
  </div>
}

function initialTab(key) {
  try {
    const saved = sessionStorage.getItem(key)
    if (tabs.some(([id]) => id === saved)) return saved
  } catch { /* Không lưu được khi trình duyệt chặn bộ nhớ trang. */ }
  return 'appearance'
}

export default function SettingsPage({ prefs, user, token, onProfileChange, onPasswordChange }) {
  const key = 'pbl4-settings-tab:' + user.id
  const [tab, setTab] = useState(() => initialTab(key))
  const [reset, setReset] = useState(false)
  const dialog = useRef(null)
  function select(id) {
    setTab(id)
    setReset(false)
    try { sessionStorage.setItem(key, id) } catch { /* Giữ tab trong phiên hiện tại. */ }
  }
  function change(group, patch) {
    prefs.update(group, patch)
    setReset(false)
  }
  return <div className="page prefs">
    <div className="page-header">
      <div className="workspace-title"><MobileMenuButton /><h1>Cài đặt</h1></div>
      <button className="btn prefs-reset" type="button" onClick={() => dialog.current.showModal()}>
        <Icon name="refresh" />Khôi phục mặc định
      </button>
    </div>
    <nav className="pref-tabs" aria-label="Nhóm cài đặt">
      {tabs.map(([id, label, icon]) => <button type="button" key={id}
        aria-current={tab === id ? 'page' : undefined} onClick={() => select(id)}><Icon name={icon} />{label}</button>)}
    </nav>
    {prefs.unsaved ? <p className="prefs-status" role="alert">Trình duyệt chặn lưu cài đặt. Thay đổi chỉ áp dụng trong tab này.</p>
      : reset && <p role="status" className="prefs-status">Đã khôi phục cài đặt mặc định.</p>}
    {tab === 'appearance' && <Appearance prefs={{ ...prefs, update: change }} />}
    {tab === 'profile' && <AccountSettings user={user} token={token}
      onProfileChange={onProfileChange} onPasswordChange={onPasswordChange} />}
    {tab === 'notifications' && <Notifications value={prefs.value.notifications} change={patch => change('notifications', patch)} />}
    {tab === 'developer' && <Developer token={token} value={prefs.value.developer} change={patch => change('developer', patch)} />}
    <dialog ref={dialog} className="prefs-dialog" aria-labelledby="reset-title">
      <h2 id="reset-title">Khôi phục cài đặt mặc định?</h2>
      <p>Giao diện, thông báo và tùy chọn truyền tệp của @{user.username} trên trình duyệt này sẽ trở về mặc định. Hồ sơ và mật khẩu được giữ nguyên.</p>
      <div className="prefs-actions">
        <button className="btn" type="button" onClick={() => dialog.current.close()}>Hủy</button>
        <button className="btn btn--primary" type="button"
          onClick={() => { prefs.update('reset'); setReset(true); dialog.current.close() }}>Khôi phục</button>
      </div>
    </dialog>
  </div>
}
