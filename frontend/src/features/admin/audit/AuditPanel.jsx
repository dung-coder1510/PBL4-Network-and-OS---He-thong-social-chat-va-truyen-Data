import { useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import { Empty, Feedback, Pager } from '../AdminUi.jsx'
import { queryString, usernameTerm } from '../format.js'
import LogTree from './LogTree.jsx'
import { useAdminQuery } from '../useAdminQuery.js'

const EMPTY_FILTERS = {
  action: '',
  actor: '',
  target: '',
  from: '',
  to: '',
}

function toUtcParam(localDateTime) {
  if (!localDateTime) return ''
  // Match the day headings and timestamps even when the browser runs abroad.
  const date = new Date(localDateTime + '+07:00')
  return Number.isNaN(date.getTime()) ? '' : date.toISOString()
}

export default function AuditPanel({
  token,
  active = true,
  revision = 0,
  onFailure,
  target = null,
  onClearTarget,
  onUser,
}) {
  const [draft, setDraft] = useState(EMPTY_FILTERS)
  const [filters, setFilters] = useState(EMPTY_FILTERS)
  const [cursors, setCursors] = useState([null])
  const [expanded, setExpanded] = useState(false)
  const [manualTick, setManualTick] = useState(0)
  const [prevTargetId, setPrevTargetId] = useState(target?.id ?? null)

  if ((target?.id ?? null) !== prevTargetId) {
    setPrevTargetId(target?.id ?? null)
    setCursors([null])
  }

  const beforeId = cursors.at(-1)
  const targetInput = target ? `@${target.username}` : draft.target

  const invalidDates = draft.from && draft.to && draft.from >= draft.to
  const canReset = target || Object.values(draft).some(Boolean) || Object.values(filters).some(Boolean)

  const query = queryString({
    userId: target?.id ?? undefined,
    target: target ? undefined : filters.target,
    actor: filters.actor,
    action: filters.action,
    from: toUtcParam(filters.from),
    to: toUtcParam(filters.to),
    beforeId: beforeId ?? undefined,
    limit: 20,
  })

  const resource = useAdminQuery(`/admin/audit-logs?${query}`, {
    token,
    active,
    revision: revision + manualTick,
    onFailure,
  })
  const data = resource.data
  const items = data?.items || []

  function applyFilters(event) {
    event.preventDefault()
    if (invalidDates) {
      setExpanded(true)
      return
    }
    setFilters({ ...draft, target: usernameTerm(draft.target), actor: usernameTerm(draft.actor) })
    setCursors([null])
  }

  function resetFilters() {
    onClearTarget?.()
    setExpanded(false)
    setDraft(EMPTY_FILTERS)
    setFilters(EMPTY_FILTERS)
    setCursors([null])
  }

  function updateDraft(field, value) {
    if (field === 'target' && target) onClearTarget?.()
    setDraft(previous => ({ ...previous, [field]: value }))
  }

  return (
    <div className="aw-card aw-journal">
      <header className="aw-section-heading">
        <h2>Nhật ký quản trị</h2>
        <div className="aw-heading-actions">
          <button
            className="aw-btn-xs"
            type="button"
            onClick={() => setManualTick(value => value + 1)}
          >
            Làm mới
          </button>
        </div>
      </header>

      <form className="aw-audit-filters-wrap" onSubmit={applyFilters}>
        <div className="aw-audit-bar">
          <label className="aw-search">
            <Icon name="search" />
            <input
              aria-label="Tìm người bị tác động"
              placeholder="Tìm tài khoản liên quan…"
              maxLength={100}
              value={targetInput}
              onChange={event => updateDraft('target', event.target.value)}
            />
          </label>

          <select
            aria-label="Hành động"
            value={draft.action}
            onChange={event => updateDraft('action', event.target.value)}
          >
            <option value="">Tất cả thao tác</option>
            <option value="DisableUser">Khóa tài khoản</option>
            <option value="EnableUser">Mở khóa tài khoản</option>
            <option value="ResetPassword">Đặt lại mật khẩu</option>
            <option value="RevokeSessions">Thu hồi phiên</option>
            <option value="ChangeRole">Đổi quyền</option>
            <option value="CancelTransfer">Hủy phiên truyền tệp</option>
            <option value="UpdateSettings">Đổi cấu hình</option>
          </select>

          <button
            className="aw-btn-xs"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            {expanded ? 'Thu gọn' : 'Thêm bộ lọc'}
          </button>
          <button className="btn btn--primary" type="submit">Lọc</button>
          {canReset && (
            <button className="aw-link" type="button" onClick={resetFilters}>Đặt lại</button>
          )}
        </div>

        {!expanded && (filters.actor || filters.from || filters.to) && (
          <p className="aw-caption aw-applied-filters">
            {[
              filters.actor && 'Quản trị viên @' + filters.actor,
              filters.from && 'Từ ' + filters.from.replace('T', ' '),
              filters.to && 'Đến trước ' + filters.to.replace('T', ' '),
            ].filter(Boolean).join(' · ')}
          </p>
        )}
        {expanded && (
          <div className="aw-audit-date-row">
            <label>
              Quản trị viên
              <input
                aria-label="Tìm quản trị viên"
                placeholder="Tên hoặc @username"
                maxLength={100}
                value={draft.actor}
                onChange={event => updateDraft('actor', event.target.value)}
              />
            </label>
            <label>
              Từ (giờ Việt Nam)
              <input
                type="datetime-local"
                value={draft.from}
                onChange={event => updateDraft('from', event.target.value)}
              />
            </label>
            <label>
              Đến trước
              <input
                type="datetime-local"
                value={draft.to}
                onChange={event => updateDraft('to', event.target.value)}
              />
            </label>
            {invalidDates && (
              <span className="aw-error" role="alert">Ngày bắt đầu phải trước ngày kết thúc.</span>
            )}
          </div>
        )}
      </form>

      <Feedback resource={resource} onRetry={() => setManualTick(value => value + 1)} />

      {data && items.length === 0 ? (
        <Empty icon="history" title="Chưa có bản ghi nhật ký phù hợp">
          {canReset ? 'Thử đổi khoảng thời gian hoặc đặt lại bộ lọc.' : 'Các thao tác quản trị sẽ xuất hiện tại đây.'}
        </Empty>
      ) : null}

      {items.length > 0 && (
        <>
          <LogTree key={query} items={items} onUser={onUser} />

          {(cursors.length > 1 || data?.nextCursor) && <Pager
            page={cursors.length}
            loading={resource.loading}
            hasNext={Boolean(data?.nextCursor)}
            onPrevious={() => setCursors(values => values.length > 1 ? values.slice(0, -1) : values)}
            onNext={() => {
              if (data?.nextCursor) setCursors(values => [...values, data.nextCursor])
            }}
          />}
        </>
      )}
    </div>
  )
}
