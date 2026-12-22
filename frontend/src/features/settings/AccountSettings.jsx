import { useState } from 'react'
import Avatar from '../../components/Avatar.jsx'
import Icon from '../../components/Icon.jsx'
import { authApi } from '../../services/authApi.js'
import { useFileTransfers } from '../../realtime/fileTransferContext.js'

async function prepareAvatar(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5_000_000)
    throw new Error('Chọn ảnh JPG, PNG hoặc WebP tối đa 5 MB.')
  const image = await createImageBitmap(file).catch(() => { throw new Error('Không đọc được ảnh này.') })
  try {
    const canvas = document.createElement('canvas')
    const size = 192
    canvas.width = canvas.height = size
    const ctx = canvas.getContext('2d')
    const edge = Math.min(image.width, image.height)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, size, size)
    ctx.drawImage(image, (image.width - edge) / 2, (image.height - edge) / 2, edge, edge, 0, 0, size, size)
    const { data } = ctx.getImageData(0, 0, size, size)
    let rgb = ''
    for (let i = 0; i < data.length; i += 4) rgb += String.fromCharCode(data[i], data[i + 1], data[i + 2])
    return { preview: canvas.toDataURL(), rgb: btoa(rgb) }
  } finally { image.close() }
}

function message(error) {
  if (error.status === 429) return 'Bạn vừa thao tác nhiều lần. Vui lòng thử lại sau một phút.'
  if (error.status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'
  return error.message
}

function ProfileForm({ token, user, onProfileChange }) {
  const [name, setName] = useState(user.displayName)
  const [photo, setPhoto] = useState(null)
  const [remove, setRemove] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const dirty = photo || remove || name.trim() !== user.displayName

  async function choose(file) {
    if (!file) return
    setBusy(true)
    setError('')
    setSaved(false)
    try { setPhoto(await prepareAvatar(file)); setRemove(false) }
    catch (e) { setError(e.message) }
    finally { setBusy(false) }
  }
  async function save(event) {
    event.preventDefault()
    if (busy || !dirty || !name.trim()) return
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const updated = await authApi.updateProfile(token, {
        displayName: name.trim(), avatarRgb: photo?.rgb, removeAvatar: remove,
      })
      setName(updated.displayName)
      setPhoto(null)
      setRemove(false)
      onProfileChange(updated)
      setSaved(true)
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }

  return <form className="settings-card profile-settings" onSubmit={save}>
    <h2>Hồ sơ cá nhân</h2>
    <div className="prefs-profile">
      {photo ? <img alt="Ảnh đại diện đã chọn" src={photo.preview} /> :
        <Avatar person={{ id: user.id, name: user.displayName, avatarPath: remove ? null : user.avatarPath }} size="xl" />}
      <div>
        <strong>{user.displayName}</strong>
        <p>@{user.username} · {user.role === 'Admin' ? 'Quản trị viên' : 'Người dùng'}</p>
      </div>
    </div>
    <div className="prefs-actions">
      <label className="btn prefs-upload">
        <Icon name="edit" />Đổi ảnh
        <input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy}
          onChange={event => { void choose(event.target.files[0]); event.target.value = '' }} />
      </label>
      {(photo || (user.avatarPath && !remove)) && <button type="button" className="btn btn--ghost"
        disabled={busy} onClick={() => { setPhoto(null); setRemove(Boolean(user.avatarPath)); setError(''); setSaved(false) }}>Gỡ ảnh</button>}
    </div>
    <p>Ảnh JPG, PNG hoặc WebP tối đa 5 MB. Ảnh được cắt vuông từ giữa.</p>
    <div className="form-field">
      <label htmlFor="display-name">Tên hiển thị</label>
      <input id="display-name" value={name} required maxLength={100} autoComplete="nickname" disabled={busy}
        onChange={event => { setName(event.target.value); setError(''); setSaved(false) }} />
    </div>
    <div className="prefs-actions">
      <button className="btn btn--primary" disabled={!dirty || !name.trim() || busy}>Lưu thay đổi</button>
      {dirty && <button className="btn btn--ghost" type="button" disabled={busy}
        onClick={() => { setName(user.displayName); setPhoto(null); setRemove(false); setError('') }}>Hủy</button>}
      {saved && <p role="status">Đã lưu hồ sơ.</p>}
    </div>
    {error && <p role="alert">{error}</p>}
  </form>
}

function PasswordForm({ token, user, onPasswordChange }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [visible, setVisible] = useState(false)
  const transfers = useFileTransfers()
  const transferring = transfers?.items.some(t => ['transferring', 'accepted'].includes(t.status))

  async function submit(event) {
    event.preventDefault()
    if (busy || transferring) return
    const { currentPassword, newPassword, repeat } = Object.fromEntries(new FormData(event.currentTarget))
    if (currentPassword === newPassword) return setError('Mật khẩu mới phải khác mật khẩu hiện tại.')
    if (!newPassword.trim()) return setError('Mật khẩu mới không được chỉ gồm khoảng trắng.')
    if (repeat !== newPassword) return setError('Hai lần nhập mật khẩu mới chưa khớp.')
    setError('')
    setBusy(true)
    try {
      await authApi.changePassword(token, { currentPassword, newPassword })
      onPasswordChange()
    } catch (e) { setError(message(e)) }
    finally { setBusy(false) }
  }

  return <form className="settings-card" onSubmit={submit} onChange={() => setError('')}>
    <h2>Đổi mật khẩu</h2>
    <p>Bạn sẽ cần đăng nhập lại trên tất cả thiết bị sau khi đổi mật khẩu.</p>
    <input hidden name="username" autoComplete="username" readOnly value={user.username} />
    {[
      ['currentPassword', 'Mật khẩu hiện tại'],
      ['newPassword', 'Mật khẩu mới'],
      ['repeat', 'Xác nhận mật khẩu mới'],
    ].map(([key, label]) => <div key={key} className="form-field">
      <label htmlFor={key}>{label}</label>
      <input id={key} name={key} type={visible ? 'text' : 'password'} required disabled={busy}
        autoComplete={key === 'currentPassword' ? 'current-password' : 'new-password'}
        minLength={key === 'currentPassword' ? 1 : 12} maxLength={128}
        placeholder={key === 'newPassword' ? 'Từ 12 đến 128 ký tự' : undefined} />
    </div>)}
    <div className="prefs-actions">
      <button className="btn btn--primary" disabled={busy || transferring}>Đổi mật khẩu</button>
      <label className="prefs-check"><input type="checkbox" checked={visible}
        onChange={event => setVisible(event.target.checked)} />Hiện mật khẩu</label>
    </div>
    {transferring && <p role="status">Hãy đợi truyền tệp xong để đổi mật khẩu.</p>}
    {error && <p role="alert">{error}</p>}
  </form>
}

export default function AccountSettings(props) {
  return <div className="prefs-columns">
    <ProfileForm {...props} />
    <PasswordForm {...props} />
  </div>
}
