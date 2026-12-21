import { useLayoutEffect, useRef } from 'react'
import Icon from '../../components/Icon.jsx'

export function AccountState({ user }) {
  return (
    <span className={`aw-state ${user.isDisabled ? 'aw-state--danger' : 'aw-state--good'}`}>
      <i aria-hidden="true" />
      {user.isDisabled ? 'Bị khóa' : 'Được phép đăng nhập'}
    </span>
  )
}

export function RefreshButton({ onClick }) {
  return (
    <button className="aw-btn-xs aw-refresh" type="button" onClick={onClick} aria-label="Làm mới" title="Làm mới">
      <Icon name="refresh" size="ico-sm" />
    </button>
  )
}

export function KpiCard({ icon, label, value, sub, onClick }) {
  return (
    <button type="button" className="aw-kpi-card" onClick={onClick}>
      <span className="aw-kpi-label"><Icon name={icon} size="ico-sm" />{label}</span>
      <Icon name="arrow_up_right" size="ico-sm aw-kpi-open" />
      <strong className="aw-kpi-value">{value}</strong>
      {sub && <span className="aw-kpi-sub">{sub}</span>}
    </button>
  )
}

export function SlideOver({ open, title, subtitle, wide = false, onClose, feedback, children }) {
  const dialog = useRef(null)
  useLayoutEffect(() => {
    if (!open) return
    const panel = dialog.current
    panel.showModal()
    return () => panel.close()
  }, [open])

  if (!open) return null

  return (
    <dialog ref={dialog} className="aw-drawer-backdrop" aria-label={title}
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <div className={`aw-drawer-panel${wide ? ' is-wide' : ''}`}>
        <header className="aw-drawer-head">
          <div>
            <h2>{title}</h2>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          <button
            className="aw-detail-close"
            type="button"
            aria-label={`Đóng ${title}`}
            onClick={onClose}
          >
            <Icon name="close" size="ico-sm" />
          </button>
        </header>
        {feedback}
        <div className="aw-drawer-body">{children}</div>
      </div>
    </dialog>
  )
}

export function Feedback({ resource, onRetry }) {
  return (
    <>
      {resource.loading && !resource.data && <p className="aw-feedback" role="status">Đang tải dữ liệu…</p>}
      {resource.error && (
        <div className="aw-alert aw-alert--error" role="alert">
          <Icon name="info" />
          <span>{resource.error}</span>
          {onRetry && ![401, 403].includes(resource.status) && (
            <button className="aw-link" type="button" onClick={onRetry}>Thử lại</button>
          )}
        </div>
      )}
    </>
  )
}

export function Empty({ icon = 'search', title, children }) {
  return (
    <div className="aw-empty">
      <span className="aw-empty-symbol" aria-hidden="true"><Icon name={icon} /></span>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
    </div>
  )
}

export function Pager({ page, loading, hasNext, onPrevious, onNext }) {
  return (
    <div className="aw-pager">
      <span>Trang {page}</span>
      <div>
        <button className="btn" type="button" disabled={page === 1 || loading} onClick={onPrevious}>Trang trước</button>
        <button className="btn" type="button" disabled={!hasNext || loading} onClick={onNext}>Trang tiếp</button>
      </div>
    </div>
  )
}

export function Freshness({ seconds, label = 'Cập nhật' }) {
  const level = seconds == null ? 'unknown' : seconds <= 10 ? 'fresh' : seconds <= 20 ? 'late' : 'stale'
  return (
    <span className={`aw-freshness ${level}`} role="status">
      <i aria-hidden="true" />
      {seconds == null ? 'Đang kết nối…' : `${label} ${Math.floor(seconds)}s trước`}
    </span>
  )
}
