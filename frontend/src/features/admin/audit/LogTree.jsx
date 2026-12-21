import { useId, useState } from 'react'
import { actionName, parseDate, timeShort } from '../format.js'
import LogAccount from './LogAccount.jsx'

const localDay = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'long',
})

function LogEntry({ item, date, onUser }) {
  const [open, setOpen] = useState(false)
  const detailId = useId()
  const lockChange = ['DisableUser', 'EnableUser'].includes(item.action)
    && typeof item.oldIsDisabled === 'boolean' && typeof item.newIsDisabled === 'boolean'
  const hasTarget = item.targetUserId != null || item.targetUsername
  const action = item.action === 'UpdateSettings' ? 'Cập nhật cấu hình hệ thống'
    : item.action === 'CancelTransfer' ? 'Hủy phiên truyền tệp'
      : actionName(item.action)
  const targetName = item.targetUsername ? '@' + item.targetUsername : '#' + item.targetUserId
  const clock = timeShort(date)

  return (
    <li className="aw-tree-entry">
      <div className="aw-tree-row">
        <div className="aw-tree-text">
          <div className="aw-tree-title">
            <button type="button" className="aw-tree-toggle"
              aria-label={[action, hasTarget && targetName, date && clock].filter(Boolean).join(' ')}
              aria-expanded={open} aria-controls={detailId} onClick={() => setOpen(!open)}>
              {action}
            </button>
            {hasTarget && <LogAccount id={item.targetUserId} username={item.targetUsername} onUser={onUser} />}
          </div>
          <div className="aw-tree-meta">
            <LogAccount id={item.adminUserId} username={item.adminUsername} onUser={onUser} />
            {!open && item.reason && <span className="aw-tree-reason">{item.reason}</span>}
          </div>
        </div>
        <time dateTime={date?.toISOString()}>{clock}</time>
        <span className="aw-tree-chevron" aria-hidden="true" />
      </div>
      <dl className="aw-tree-detail" id={detailId} hidden={!open}>
        {lockChange && (
          <>
            <dt>Trạng thái</dt>
            <dd>{item.oldIsDisabled ? 'Bị khóa' : 'Được phép đăng nhập'} → {item.newIsDisabled ? 'Bị khóa' : 'Được phép đăng nhập'}</dd>
          </>
        )}
        <dt>Lý do</dt><dd>{item.reason || 'Không ghi lý do'}</dd>
        {item.detail && <><dt>Chi tiết</dt><dd>{item.detail}</dd></>}
      </dl>
    </li>
  )
}

function LogDay({ day, rows, onUser }) {
  const [expanded, setExpanded] = useState(true)
  const listId = useId()
  return (
    <div className="aw-tree-day">
      <h3>
        <button type="button" aria-expanded={expanded} aria-controls={listId} onClick={() => setExpanded(!expanded)}>
          {day}
          <span className="aw-tree-chevron" aria-hidden="true" />
        </button>
      </h3>
      <ol id={listId} hidden={!expanded}>
        {rows.map(({ item, date }) => (
          <LogEntry key={item.id} item={item} date={date} onUser={onUser} />
        ))}
      </ol>
    </div>
  )
}

export default function LogTree({ items, onUser }) {
  // Keep the server's newest-first ordering, including entries with equal timestamps.
  const days = new Map()
  for (const item of items) {
    const date = parseDate(item.createdAt)
    const day = date ? localDay.format(date) : 'Chưa rõ ngày'
    if (!days.has(day)) days.set(day, [])
    days.get(day).push({ item, date })
  }
  return (
    <section className="aw-log-tree" aria-label="Nhật ký theo ngày">
      {Array.from(days, ([day, rows]) => (
        <LogDay key={day} day={day} rows={rows} onUser={onUser} />
      ))}
    </section>
  )
}
