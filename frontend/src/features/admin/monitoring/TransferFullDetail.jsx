import { useEffect, useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import { request } from '../../../services/apiClient.js'
import { Empty, Freshness, RefreshButton } from '../AdminUi.jsx'
import {
  bytes,
  durationMs,
  failureName,
  fileStatus,
  parseTransferTopology,
  sourceName,
  stageName,
  time,
  timeShort,
  transportName,
  transportTone,
} from '../format.js'
import { analyzeTransfer, formatPlainLog, rtcLogLines } from './transferDiagnostics.js'

const ACTIVE_STATUSES = new Set(['offered', 'accepted', 'transferring'])

function personLabel(username, id) {
  return username ? `@${username}` : `#${id}`
}

export default function TransferFullDetail({
  file,
  events = [],
  token,
  age,
  onRefresh,
  onBack,
  onUser,
  onChanged,
}) {
  const [showAllEvents, setShowAllEvents] = useState(false)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState('')

  useEffect(() => {
    if (!copied) return undefined
    const timer = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(timer)
  }, [copied])

  const analysis = analyzeTransfer(file, events)
  const topology = parseTransferTopology(file, analysis.rows)
  const isActive = ACTIVE_STATUSES.has(file.status)
  const transport = transportName(file.transport)
  const tone = transportTone(file.transport)
  const visibleItems = showAllEvents ? analysis.rows.map(r => ({ kind: 'event', ...r })) : analysis.collapsedRows

  async function handleCopy() {
    setCopyError(false)
    try {
      await navigator.clipboard.writeText(formatPlainLog(file, analysis))
      setCopied(true)
    } catch {
      setCopied(false)
      setCopyError(true)
    }
  }

  async function handleCancel() {
    if (cancelling || !window.confirm(`Hủy phiên truyền “${file.fileName || '#' + file.id}” cho cả hai bên?`)) return
    setCancelling(true)
    setCancelError('')
    try {
      await request(`/admin/files/${file.id}/cancel`, { token, method: 'POST' })
      onChanged?.()
    } catch (error) {
      setCancelError(error.message || `Không hủy được phiên #${file.id}.`)
    } finally {
      setCancelling(false)
    }
  }

  return (
    <div className="aw-xfer-detail">
      <div className="aw-xfer-detail-bar">
        <div className="aw-xfer-detail-title">
          <button className="aw-back-btn" type="button" onClick={onBack}>
            ← Quay lại
          </button>
          <div className="aw-xfer-detail-heading">
            <h2>{file.fileName || `Tệp #${file.id}`}</h2>
            <div className="aw-profile-badges">
              <span className="aw-caption">#{file.id}</span>
              <span className={`aw-state aw-file-state--${file.status}`}>
                <i aria-hidden="true" />
                {fileStatus(file.status)}
              </span>
              {transport && (
                <span className={`aw-transport-pill is-${tone}`}>{transport}</span>
              )}
              {topology.compactTag && (
                <span className="aw-protocol-tag">{topology.compactTag}</span>
              )}
            </div>
          </div>
        </div>

        <div className="aw-heading-actions">
          <Freshness seconds={age} />
          <RefreshButton onClick={onRefresh} />
          <button className="aw-btn-xs" type="button" onClick={handleCopy}>
            {copied ? 'Đã sao chép' : 'Sao chép nhật ký'}
          </button>
          {isActive && (
            <button
              className="aw-btn-xs is-danger"
              type="button"
              disabled={cancelling}
              onClick={handleCancel}
            >
              {cancelling ? 'Đang hủy…' : 'Hủy phiên'}
            </button>
          )}
        </div>
      </div>

      {copyError && (
        <div className="aw-alert aw-alert--error" role="alert">
          Không thể sao chép nhật ký. Hãy kiểm tra quyền truy cập bộ nhớ tạm của trình duyệt.
        </div>
      )}
      {cancelError && (
        <div className="aw-alert aw-alert--error" role="alert">
          <Icon name="info" />
          <span>{cancelError}</span>
        </div>
      )}

      {analysis.fallback && (
        <div className="aw-xfer-banner">
          <Icon name="info" />
          <div>
            <strong>{sourceName(analysis.fallback.source)} đã chuyển sang HTTPS lúc {timeShort(analysis.fallback.at)}</strong>
            <p>{analysis.fallbackSummary}</p>
          </div>
        </div>
      )}

      {analysis.diagnosis && (
        <div
          className={`aw-xfer-banner is-${analysis.diagnosis.tone}`}
          role={analysis.diagnosis.tone === 'error' ? 'alert' : 'status'}
        >
          <Icon name="info" />
          <div>
            <strong>{analysis.diagnosis.headline}</strong>
            <p>{analysis.diagnosis.detail}</p>
          </div>
        </div>
      )}

      <div className="aw-xfer-stats">
        <div className="aw-xfer-stat">
          <span className="aw-xfer-stat-label">Gửi → Nhận</span>
          <div className="aw-xfer-stat-peers">
            <button
              className="aw-link aw-person-name"
              type="button"
              onClick={() => onUser?.(file.senderId)}
            >
              {personLabel(file.senderUsername, file.senderId)}
            </button>
            <span>→</span>
            <button
              className="aw-link aw-person-name"
              type="button"
              onClick={() => onUser?.(file.receiverId)}
            >
              {personLabel(file.receiverUsername, file.receiverId)}
            </button>
          </div>
          <span className="aw-caption">Bấm tên để mở tài khoản</span>
        </div>

        <div className="aw-xfer-stat">
          <span className="aw-xfer-stat-label">Tiến độ &amp; Dung lượng</span>
          <strong className="aw-xfer-stat-val">
            {bytes(analysis.transferredBytes)} / {bytes(file.fileSizeBytes)}
          </strong>
          <div className="aw-progress">
            <div className="aw-progress-track">
              <div className="aw-progress-fill" style={{ width: `${analysis.progressPct}%` }} />
            </div>
            <span className="aw-progress-pct">{analysis.progressPct}%</span>
          </div>
        </div>

        <div className="aw-xfer-stat">
          <span className="aw-xfer-stat-label">Thời gian &amp; Độ trễ</span>
          <strong className="aw-xfer-stat-val">{durationMs(analysis.totalMs)}</strong>
          <span className="aw-caption">
            Chờ nhận: {durationMs(analysis.waitAcceptMs)}
            {analysis.waitStartMs != null
              ? ` - Chờ truyền: ${durationMs(analysis.waitStartMs)}`
              : analysis.transferMs != null
                ? ` - Truyền: ${durationMs(analysis.transferMs)}`
                : ''}
          </span>
        </div>

        <div className="aw-xfer-stat">
          <span className="aw-xfer-stat-label">Tốc độ &amp; Phương thức</span>
          <strong className="aw-xfer-stat-val">
            {analysis.avgSpeedBps ? `${bytes(analysis.avgSpeedBps)}/s` : topology.methodLabel}
          </strong>
          <span className="aw-caption">
            {topology.methodLabel}{topology.summaryLine ? ` - ${topology.summaryLine}` : ''}
          </span>
        </div>
      </div>

      <div className="aw-xfer-detail-grid">
        <section className="aw-card" aria-label="Diễn biến phiên truyền tệp">
          <header className="aw-section-heading">
            <div>
              <h2>Diễn biến phiên truyền</h2>
              <p>
                {analysis.synthesized
                  ? 'Các mốc từ cơ sở dữ liệu (mẫu bộ nhớ chi tiết đã xoay vòng).'
                  : `${analysis.rows.length} mốc ghi nhận trên máy chủ và hai đầu cuối.`}
              </p>
            </div>
            {analysis.collapsedRows.length < analysis.rows.length && (
              <button
                className="aw-btn-xs"
                type="button"
                onClick={() => setShowAllEvents(value => !value)}
              >
                {showAllEvents ? 'Thu gọn nhịp giữa' : `Mở rộng toàn bộ (${analysis.rows.length})`}
              </button>
            )}
          </header>

          {visibleItems.length === 0 ? (
            <Empty icon="file" title="Chưa có mốc chi tiết">
              Chưa có sự kiện nào được ghi nhận cho phiên này.
            </Empty>
          ) : (
            <ol className="aw-xfer-log">
              {visibleItems.map(item => {
                if (item.kind === 'collapsed') {
                  return (
                    <li key={item.key} className="aw-xfer-log-collapsed">
                      <button
                        className="aw-xfer-collapse-btn"
                        type="button"
                        onClick={() => setShowAllEvents(true)}
                      >
                        … Ẩn {item.count} nhịp truyền ở giữa (
                        {item.fromBytes != null ? bytes(item.fromBytes) : '—'} →{' '}
                        {item.toBytes != null ? bytes(item.toBytes) : '—'}
                        {item.spanMs != null ? ` trong ${durationMs(item.spanMs)}` : ''}) - Bấm để mở
                      </button>
                    </li>
                  )
                }

                const pct = file.fileSizeBytes > 0 && item.bytes != null
                  ? Math.min(100, Math.round((item.bytes / file.fileSizeBytes) * 100))
                  : null

                return (
                  <li
                    key={item.key}
                    className={`aw-xfer-log-row${item.reason ? ' is-error' : item.isStall ? ' is-stall' : item.isSlow ? ' is-slow' : ''}`}
                  >
                    <time className="aw-xfer-log-time" dateTime={item.at}>
                      {timeShort(item.at)}
                    </time>
                    <span
                      className={`aw-delta${item.isStall ? ' is-stall' : item.isSlow ? ' is-slow' : ''}`}
                    >
                      {item.deltaMs == null ? '0s' : `+${durationMs(item.deltaMs)}`}
                    </span>
                    <span className="aw-source">{sourceName(item.source)}</span>
                    <div className="aw-xfer-log-main">
                      <span className="aw-xfer-log-stage">
                        <strong>{stageName(item.stage)}</strong>
                        {item.bytes != null && item.bytes > 0 && (
                          <span className="aw-num">
                            {' '}- {bytes(item.bytes)}{pct != null ? ` (${pct}%)` : ''}
                          </span>
                        )}
                      </span>
                      {item.reason && (
                        <span className="aw-xfer-log-reason">
                          {failureName(item.reason)} ({item.reason})
                        </span>
                      )}
                      {item.rtc?.connectionCount > 0 && (
                        <details className="aw-rtc-trace">
                          <summary>Thông số WebRTC</summary>
                          {rtcLogLines(item.rtc).map((line, index) => <p key={index}>{line}</p>)}
                        </details>
                      )}
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </section>

        <div className="aw-xfer-side">
          <section className="aw-card" aria-label="Thông số phiên truyền tệp">
            <header className="aw-section-heading">
              <h2>Thông số phiên</h2>
            </header>

            <dl className="aw-facts aw-facts--plain">
              <div><dt>Mã phiên</dt><dd>#{file.id}</dd></div>
              <div><dt>Trạng thái</dt><dd>{fileStatus(file.status)}</dd></div>
              <div><dt>Phương thức</dt><dd>{topology.methodLabel}</dd></div>
              <div><dt>Chế độ / Giao thức</dt><dd>{topology.modeLabel || 'Chưa ghi nhận'}</dd></div>
              <div>
                <dt>Số kết nối</dt>
                <dd>
                  {topology.connections != null
                    ? (file.transport === 'https'
                        ? `${topology.connections} kết nối HTTP`
                        : `${topology.connections} kết nối WebRTC`)
                    : 'Chưa ghi nhận'}
                </dd>
              </div>
              <div>
                <dt>Số luồng</dt>
                <dd>
                  {topology.streams != null
                    ? (file.transport === 'https'
                        ? `${topology.streams} luồng song song`
                        : `${topology.streams} luồng DataChannel`)
                    : 'Chưa ghi nhận'}
                </dd>
              </div>
              <div><dt>Kích thước tệp</dt><dd>{bytes(file.fileSizeBytes)}</dd></div>
              {file.relayBytes != null && (
                <div><dt>Qua HTTPS Relay</dt><dd>{bytes(file.relayBytes)}</dd></div>
              )}
              <div><dt>Tạo lời mời</dt><dd>{time(file.createdAt)}</dd></div>
              <div><dt>Chấp nhận</dt><dd>{time(analysis.acceptedAt)}</dd></div>
              <div><dt>Kết thúc</dt><dd>{time(file.finishedAt)}</dd></div>
              {analysis.errorCode && (
                <div>
                  <dt>Mã nguyên nhân</dt>
                  <dd className="aw-error">{analysis.errorCode}</dd>
                </div>
              )}
            </dl>
          </section>

          {file.cancelAudit && (
            <section className="aw-card" aria-label="Nhật ký quản trị liên quan">
              <header className="aw-section-heading">
                <h2>Nhật ký quản trị liên quan</h2>
              </header>

              <dl className="aw-facts aw-facts--plain">
                <div><dt>Người hủy</dt><dd>@{file.cancelAudit.adminUsername}</dd></div>
                <div><dt>Thời điểm</dt><dd>{time(file.cancelAudit.createdAt)}</dd></div>
                <div><dt>Lý do</dt><dd>{file.cancelAudit.reason}</dd></div>
              </dl>
            </section>
          )}
        </div>
      </div>
    </div>
  )
}
