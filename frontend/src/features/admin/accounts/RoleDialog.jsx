import { useEffect, useRef, useState } from 'react'
import Avatar from '../../../components/Avatar.jsx'
import Icon from '../../../components/Icon.jsx'

export default function RoleDialog({ user, busy, error, onSubmit, onClose }) {
  const dialog = useRef(null)
  const targetRole = user.role === 'Admin' ? 'User' : 'Admin'
  const [reason, setReason] = useState('')

  useEffect(() => {
    const element = dialog.current
    const trigger = document.activeElement
    element.showModal()
    return () => {
      element.close()
      trigger?.focus()
    }
  }, [])

  const trimmed = reason.trim()
  const valid = trimmed.length >= 1 && trimmed.length <= 500

  return (
    <dialog
      ref={dialog}
      className="aw-dialog"
      aria-labelledby="aw-role-dialog-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}
    >
      <form
        onSubmit={async event => {
          event.preventDefault()
          if (busy || !valid) return
          await onSubmit(targetRole, trimmed)
        }}
        aria-busy={busy}
      >
        <header>
          <span className="aw-action-symbol"><Icon name="shield" /></span>
          <div>
            <h2 id="aw-role-dialog-title">
              {targetRole === 'Admin' ? 'Cấp quyền quản trị viên' : 'Hạ về tài khoản thường'}
            </h2>
            <p>Thay đổi quyền truy cập hệ thống</p>
          </div>
        </header>

        <div className="aw-dialog-person">
          <Avatar person={{ id: user.id, name: user.displayName }} />
          <div>
            <strong>{user.displayName}</strong>
            <small>@{user.username} - #{user.id}</small>
          </div>
          <span className={`aw-role ${user.role === 'Admin' ? 'is-admin' : ''}`}>
            {user.role === 'Admin' ? 'Quản trị viên' : 'Người dùng'}
          </span>
        </div>

        <p>
          {targetRole === 'Admin'
            ? 'Tài khoản này sẽ có quyền quản lý người dùng, theo dõi hoạt động và thay đổi cấu hình hệ thống.'
            : 'Tài khoản này sẽ bị thu hồi các phiên đang mở ngay lập tức và mất quyền truy cập trang Quản trị.'}
        </p>

        <label className="aw-reason-input">
          Lý do thay đổi quyền <span aria-hidden="true">*</span>
          <textarea
            autoFocus
            required
            maxLength={500}
            rows={3}
            value={reason}
            readOnly={busy}
            onChange={event => setReason(event.target.value)}
            placeholder="Ghi rõ lý do cấp hoặc thu hồi quyền quản trị…"
          />
          <small>{reason.length}/500 ký tự - Được ghi vào nhật ký hệ thống.</small>
        </label>

        {error && <p className="aw-alert aw-alert--error" role="alert">{error}</p>}

        <footer>
          <button className="btn" type="button" disabled={busy} onClick={onClose}>Hủy</button>
          <button
            className={`btn ${targetRole === 'User' ? 'aw-danger-button' : 'btn--primary'}`}
            type="submit"
            disabled={busy || !valid}
          >
            {busy ? 'Đang cập nhật…' : targetRole === 'Admin' ? 'Xác nhận cấp quyền' : 'Xác nhận hạ quyền'}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
