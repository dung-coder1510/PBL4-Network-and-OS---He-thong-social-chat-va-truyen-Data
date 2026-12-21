import { useState } from 'react'
import { request } from '../../../services/apiClient.js'
import { Feedback } from '../AdminUi.jsx'
import { useAdminQuery } from '../useAdminQuery.js'

export default function SettingsPanel({ token, active, onFailure, onChanged }) {
  const [revision, setRevision] = useState(0)
  const [draft, setDraft] = useState(null)
  const [reason, setReason] = useState('')
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const settings = useAdminQuery('/admin/settings', { token, active, revision, onFailure })
  const current = draft ?? settings.data

  function change(patch) {
    setNotice('')
    setError('')
    setDraft({ ...current, ...patch })
  }

  async function save(event) {
    event.preventDefault()
    if (!draft || saving) return
    setSaving(true)
    setError('')
    try {
      const updated = await request('/admin/settings', {
        token, method: 'PUT',
        body: {
          allowRegistration: draft.allowRegistration,
          allowHttpsRelay: draft.allowHttpsRelay,
          maxLiveRelays: Number(draft.maxLiveRelays),
          reason: reason.trim() || 'Điều chỉnh cấu hình từ trang quản trị',
        },
      })
      setDraft(null)
      setReason('')
      setNotice(`Đã lưu cấu hình. Giới hạn hiện tại là ${updated.maxLiveRelays} phiên chuyển tiếp đồng thời.`)
      setRevision(value => value + 1)
      onChanged()
    } catch (failure) {
      setError(failure.message || 'Không lưu được cấu hình.')
      onFailure(failure)
    } finally {
      setSaving(false)
    }
  }

  return (
    <section id="aw-settings" hidden={!active} className="aw-card aw-server-block" aria-label="Cấu hình vận hành">
      <header className="aw-section-heading">
        <div>
          <h2>Cấu hình vận hành</h2>
          <p>Thay đổi có hiệu lực ngay sau khi lưu và được ghi vào nhật ký quản trị.</p>
        </div>
      </header>
      <Feedback resource={settings} onRetry={() => setRevision(value => value + 1)} />
      {current && (
        <form className="aw-settings-form" onSubmit={save}>
          <fieldset disabled={saving || settings.loading}>
            <label className="aw-toggle-row">
              Cho phép đăng ký tài khoản mới
              <input className="aw-switch" type="checkbox" checked={current.allowRegistration}
                onChange={event => change({ allowRegistration: event.target.checked })} />
            </label>
            <label className="aw-toggle-row">
              Cho phép truyền qua HTTPS Relay
              <input className="aw-switch" type="checkbox" checked={current.allowHttpsRelay}
                onChange={event => change({ allowHttpsRelay: event.target.checked })} />
            </label>
            <label className="aw-setting-inline">
              Số phiên chuyển tiếp tối đa (1–64)
              <input className="aw-input-compact" type="number" min="1" max="64" required
                value={current.maxLiveRelays} onChange={event => change({ maxLiveRelays: event.target.value })} />
            </label>
          </fieldset>
          <div>
            <label className="aw-setting-field">
              Lý do thay đổi
              <input type="text" maxLength={500} value={reason} disabled={saving}
                placeholder="Điều chỉnh cấu hình từ trang quản trị" onChange={event => setReason(event.target.value)} />
            </label>
            {notice && <p className="aw-caption aw-good" role="status">{notice}</p>}
            {error && <p className="aw-caption aw-error" role="alert">{error}</p>}
            <div className="aw-heading-actions">
              <button className="btn btn--primary" type="submit" disabled={!draft || saving || settings.loading}>
                {saving ? 'Đang lưu…' : 'Lưu cấu hình'}
              </button>
              {draft && <button className="aw-link" type="button" disabled={saving}
                onClick={() => { setDraft(null); setReason(''); setError('') }}>Bỏ thay đổi</button>}
            </div>
          </div>
        </form>
      )}
    </section>
  )
}
