import Icon from '../../../components/Icon.jsx'
import { Empty } from '../AdminUi.jsx'
import {
  bytes,
  failureName,
  fileStatus,
  parseDate,
  time,
  transportName,
  transportTone,
  usernameTerm,
} from '../format.js'
import { analyzeTransfer } from './transferDiagnostics.js'

const ACTIVE_STATUSES = new Set(['offered', 'accepted', 'transferring'])
const FAILED_STATUSES = new Set(['failed', 'expired'])

const STATUS_FILTERS = [
  ['all', 'Tất cả trạng thái'],
  ['active', 'Đang mở'],
  ['completed', 'Hoàn tất'],
  ['failed', 'Lỗi hoặc hết hạn'],
  ['cancelled', 'Hủy hoặc từ chối'],
]

function matchesStatusFilter(status, filter) {
  if (filter === 'active') return ACTIVE_STATUSES.has(status)
  if (filter === 'completed') return status === 'completed'
  if (filter === 'cancelled') return status === 'cancelled' || status === 'rejected'
  if (filter === 'failed') return FAILED_STATUSES.has(status)
  return true
}

function personLabel(username, id) {
  return username ? `@${username}` : `#${id}`
}

export default function TransfersView({
  files = [],
  events = [],
  search,
  onSearch,
  filters,
  onFilter,
  onReset,
  filteredOnServer,
  generatedAt,
  paged,
  onUser,
  onOpenDetail,
}) {
  const { fileStatus: statusFilter, fileRoute, fileFailureCode, window: windowKey } = filters
  const until = parseDate(generatedAt)?.getTime()
  const windowDays = windowKey === '24h' ? 1 : parseInt(windowKey, 10)
  // Older local servers return one unfiltered page at a time.
  const term = search.trim().toLowerCase()
  const filtering = term || fileRoute !== 'all' || statusFilter !== 'all'
  const user = usernameTerm(term)
  const filtered = filteredOnServer ? files : files.filter(file => {
    if (fileFailureCode) {
      const created = parseDate(file.createdAt)?.getTime()
      if (file.failureCode !== fileFailureCode || !created || !until || created < until - windowDays * 86400000 || created >= until) return false
    }
    if (!matchesStatusFilter(file.status, statusFilter)) return false
    if (fileRoute !== 'all' && transportTone(file.transport) !== fileRoute) return false
    if (!term) return true
    const people = [file.senderUsername, file.senderDisplayName, file.receiverUsername, file.receiverDisplayName]
    const fields = [file.fileName, file.transport, file.protocol, file.failureCode, file.id]
    return (user && people.some(value => value?.toLowerCase().includes(user)))
      || fields.some(value => value != null && String(value).toLowerCase().includes(term))
  })

  return (
    <>
      <div className="aw-toolbar aw-transfer-filters">
        <label className="aw-search">
          <Icon name="search" />
          <input
            aria-label="Tìm phiên truyền tệp"
            value={search}
            maxLength={100}
            onChange={event => onSearch(event.target.value)}
            placeholder="Tìm tên tệp hoặc @username…"
          />
        </label>

        <select aria-label="Trạng thái truyền tệp" value={statusFilter}
          onChange={event => onFilter({ fileStatus: event.target.value, fileFailureCode: null, window: '24h' })}>
          {STATUS_FILTERS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <select aria-label="Phương thức truyền" value={fileRoute}
          onChange={event => onFilter({ fileRoute: event.target.value })}>
          <option value="all">Tất cả phương thức</option>
          <option value="webrtc">WebRTC trực tiếp</option>
          <option value="turn">WebRTC qua TURN</option>
          <option value="https">HTTPS Relay</option>
        </select>
        {filtering && (
          <button type="button" className="aw-link" onClick={onReset}>Xóa bộ lọc</button>
        )}
      </div>

      {fileFailureCode && (
        <div className="aw-filter-context">
          <span>{failureName(fileFailureCode)} · {windowKey === '24h' ? '24 giờ' : windowDays + ' ngày'} qua</span>
          <button type="button" className="aw-link" onClick={() => onFilter({ fileFailureCode: null, window: '24h' })}>
            Xem tất cả lỗi
          </button>
        </div>
      )}
      {!filteredOnServer && paged && filtering && (
        <p className="aw-caption aw-filter-scope">Đang lọc trong trang hiện tại. Chọn trang khác để xem thêm kết quả.</p>
      )}

      {filtered.length === 0 ? (
        <Empty icon="file" title="Không có phiên truyền tệp phù hợp">
          Thử đổi từ khóa hoặc chọn phương thức truyền khác.
        </Empty>
      ) : (
        <div className="aw-table-wrap" role="region" aria-label="Phiên truyền tệp gần đây">
          <table className="aw-transfers-table">
            <colgroup>
              <col style={{ width: '23%' }} />
              <col style={{ width: '22%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '17%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '12%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>Tệp</th>
                <th>Gửi → Nhận</th>
                <th>Phương thức</th>
                <th>Trạng thái</th>
                <th className="aw-num">Tốc độ TB</th>
                <th className="aw-num">Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(file => {
                const analysis = analyzeTransfer(file, events)
                const transport = transportName(file.transport)
                const tone = transportTone(file.transport)
                const active = ACTIVE_STATUSES.has(file.status)
                const pct = analysis.transferredBytes > 0 && file.fileSizeBytes > 0 ? analysis.progressPct : null
                const title = file.fileName || `Tệp #${file.id}`
                const errorCode = analysis.errorCode

                return (
                  <tr
                    key={file.id}
                    className="is-clickable"
                    onClick={() => onOpenDetail(file.id)}
                  >
                    <td>
                      <button type="button" className="aw-file-name" title={title}>{title}</button>
                      <small>{bytes(file.fileSizeBytes)} · #{file.id}</small>
                    </td>
                    <td>
                      <div className="aw-transfer-peers">
                        <button
                          className="aw-link aw-person-name"
                          type="button"
                          onClick={event => {
                            event.stopPropagation()
                            onUser?.(file.senderId)
                          }}
                        >
                          {personLabel(file.senderUsername, file.senderId)}
                        </button>
                        <span>→</span>
                        <button
                          className="aw-link aw-person-name"
                          type="button"
                          onClick={event => {
                            event.stopPropagation()
                            onUser?.(file.receiverId)
                          }}
                        >
                          {personLabel(file.receiverUsername, file.receiverId)}
                        </button>
                      </div>
                      <small>{time(file.createdAt)}</small>
                    </td>
                    <td>
                      {transport
                        ? <span className={`aw-transport-pill is-${tone}`}>{transport}</span>
                        : <span className="aw-caption">Chưa xác định</span>}
                    </td>
                    <td>
                      <span className={`aw-state aw-file-state--${file.status}`}>
                        <i aria-hidden="true" />{fileStatus(file.status)}
                      </span>
                      {active && pct != null && (
                        <div className="aw-progress">
                          <div className="aw-progress-track">
                            <div className="aw-progress-fill" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="aw-progress-pct">{pct}%</span>
                        </div>
                      )}
                      {errorCode && <small className={FAILED_STATUSES.has(file.status) ? 'aw-error' : 'aw-caption'}>{failureName(errorCode)}</small>}
                    </td>
                    <td className="aw-num aw-transfer-speed">
                      <span>Tốc độ TB </span>{analysis.avgSpeedBps ? bytes(analysis.avgSpeedBps) + '/s' : '—'}
                    </td>
                    <td className="aw-num">
                      <div className="aw-row-actions">
                        <button className="aw-btn-xs" type="button">
                          Chi tiết
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
