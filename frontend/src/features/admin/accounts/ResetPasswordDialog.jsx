import { useEffect, useRef, useState } from 'react'
import Avatar from '../../../components/Avatar.jsx'
import Icon from '../../../components/Icon.jsx'

export default function ResetPasswordDialog({ user, busy, error, onSubmit, onClose }) {
  const dialog = useRef(null)
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    element.showModal()
    return () => {
      element.close()
      trigger?.focus()
    }
  }, [])

  const trimmed = password.trim()
  const valid = password.length >= 8 && password.length <= 128 && trimmed.length > 0

  return (
    <dialog
      ref={dialog}
      className="aw-dialog"
      aria-labelledby="aw-reset-pw-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    >
      <form
        onSubmit={async event => {
          event.preventDefault()
          if (busy || !valid) return
          await onSubmit(password)
        }}
        aria-busy={busy}
      >
        <header>
          <span className="aw-action-symbol"><Icon name="lock" /></span>
          <div>
            <h2 id="aw-reset-pw-title">Đặt lại mật khẩu</h2>
            <p>Hỗ trợ người dùng quên mật khẩu</p>
          </div>
        </header>

        <div className="aw-dialog-person">
          <Avatar person={{ id: user.id, name: user.displayName }} />
          <div>
            <strong>{user.displayName}</strong>
            <small>@{user.username} - #{user.id}</small>
          </div>
        </div>

        <p>
          Đặt mật khẩu mới cho tài khoản này. Toàn bộ thiết bị đang đăng nhập của người dùng sẽ bị đăng xuất ngay lập tức.
        </p>

        <label className="aw-reason-input">
          Mật khẩu mới <span aria-hidden="true">*</span>
          <div className="aw-password-box">
            <input
              autoFocus
              type={visible ? 'text' : 'password'}
              required
              minLength={8}
              maxLength={128}
              value={password}
              readOnly={busy}
              onChange={event => setPassword(event.target.value)}
              placeholder="Ít nhất 8 ký tự…"
              onKeyDown={event => {
                if (event.key === 'Enter' && valid && !busy) {
                  event.preventDefault()
                  void onSubmit(password)
                }
              }}
            />
            <button
              type="button"
              className="aw-password-toggle"
              aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
              onClick={() => setVisible(v => !v)}
            >
              <Icon name="eye" size="ico-sm" />
            </button>
          </div>
          <small>{password.length}/128 ký tự (tối thiểu 8 ký tự).</small>
        </label>

        {error && <p className="aw-alert aw-alert--error" role="alert">{error}</p>}

        <footer>
          <button className="btn" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button className="btn btn--primary" type="submit" disabled={busy || !valid}>
            {busy ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
