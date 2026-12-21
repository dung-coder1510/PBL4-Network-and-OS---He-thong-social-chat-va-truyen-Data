import { useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import { bytes, failureName, number, parseDate } from '../format.js'

const WINDOWS = { '24h': '24 giờ', '7d': '7 ngày', '30d': '30 ngày' }
const zone = 'Asia/Ho_Chi_Minh'
const date = new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', timeZone: zone })
const clock = new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone: zone })

// Older servers only provide the last 50 rows. Never draw an incomplete sample as a total.
function getTimeline(data) {
  if (data.summary.timeline) return data.summary.timeline
  const until = parseDate(data.metrics?.generatedAt)?.getTime()
  if (!until) return null
  const count = data.window === '24h' ? 24 : parseInt(data.window, 10)
  const bucketSeconds = count === 24 ? 3600 : 86400
  const step = bucketSeconds * 1000
  const since = until - count * step
  const completedBytes = Array(count).fill(0)
  let found = 0
  for (const file of data.files ?? []) {
    const at = parseDate(file.createdAt)?.getTime()
    if (file.status !== 'completed' || !at || at < since || at >= until) continue
    completedBytes[Math.floor((at - since) / step)] += file.fileSizeBytes
    found++
  }
  return found === data.summary.completed24h ? { since, bucketSeconds, completedBytes } : null
}

function VolumeChart({ timeline }) {
  const [selected, setSelected] = useState(null)
  const { completedBytes: series, bucketSeconds } = timeline
  const start = parseDate(timeline.since).getTime()
  const step = bucketSeconds * 1000
  const peak = Math.max(...series)
  const total = series.reduce((sum, value) => sum + value, 0)
  const formatTick = bucketSeconds === 3600 ? clock : date
  const at = index => start + index * step
  const range = i => {
    const from = at(i)
    const to = at(i + 1)
    return date.format(from) + ' ' + clock.format(from) + ' – '
      + (date.format(from) === date.format(to) ? '' : date.format(to) + ' ') + clock.format(to)
  }

  function move(event) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      const delta = event.key === 'ArrowLeft' ? -1 : 1
      setSelected(i => Math.min(series.length - 1, Math.max(0, (i ?? 0) + delta)))
    }
  }

  return (
    <div className="aw-volume">
      <div className="aw-volume-head">
        <strong>{bytes(total)}</strong>
        <span aria-live="polite">{selected == null ? 'Tệp đã gửi thành công' : range(selected) + ' · ' + bytes(series[selected])}</span>
      </div>
      <div className="aw-volume-chart" role="group" tabIndex={0}
        aria-label="Dung lượng tệp hoàn tất theo thời điểm tạo phiên. Dùng phím trái và phải để xem từng khoảng."
        onKeyDown={move} onFocus={() => setSelected(i => i ?? 0)}
        onBlur={() => setSelected(null)} onPointerLeave={() => setSelected(null)}>
        <div className="aw-volume-scale">
          <span>{bytes(peak)}</span><span>{bytes(peak / 2)}</span><span>0 B</span>
        </div>
        <div className="aw-bars">
          {series.map((amount, i) => (
            <div key={i} className={selected === i ? 'is-selected' : ''}
              onPointerEnter={() => setSelected(i)} onPointerDown={() => setSelected(i)}>
              <i style={{ height: amount && peak ? Math.max(2, amount / peak * 100) + '%' : 0 }} />
            </div>
          ))}
        </div>
        <div className="aw-volume-ticks">
          {[0, 1, 2, 3, 4].map(i =>
            <span key={i}>{i === 4 ? 'Hiện tại' : formatTick.format(at(i * series.length / 4))}</span>)}
        </div>
      </div>
    </div>
  )
}

function RouteBreakdown({ summary }) {
  const routes = [
    ['P2P trực tiếp', summary.transports.webrtcDirect, 'var(--accent)'],
    ['WebRTC TURN', summary.transports.webrtcTurn, 'var(--indigo)'],
    ['HTTPS Relay', summary.transports.httpsRelay, 'var(--green)'],
  ]
  const known = routes.reduce((sum, [, count]) => sum + count, 0)
  if (summary.total24h > known) routes.push(['Chưa xác định', summary.total24h - known, 'var(--text-3)'])
  return (
    <div className="aw-routes">
      <h3>Phương thức truyền</h3>
      {routes.map(([label, count, color]) => {
        const percent = count * 100 / summary.total24h
        return (
          <div className="aw-route" key={label}>
            <span>{label}</span>
            <span><strong>{number(count)}</strong> ({number(percent)}%)</span>
            <div><i style={{ width: percent + '%', background: color }} /></div>
          </div>
        )
      })}
    </div>
  )
}

export default function TransferActivity({ data, windowKey, onWindow, onFailures }) {
  // The live counters can stay visible while a new time range loads.
  const ready = data?.window === windowKey
  const summary = ready ? data.summary : null
  const other = summary ? summary.total24h - summary.completed24h - summary.failed24h : 0
  const timeline = summary?.completed24h ? getTimeline(data) : null
  return (
    <section className="aw-card aw-activity" aria-label="Hoạt động truyền tệp">
      <header className="aw-section-heading">
        <h2>Hoạt động truyền tệp</h2>
        <div className="aw-period" role="group" aria-label="Khoảng thời gian thống kê">
          {Object.entries(WINDOWS).map(([key, label]) => (
            <button type="button" key={key} aria-pressed={key === windowKey}
              onClick={() => onWindow(key)}>{label}</button>
          ))}
        </div>
      </header>
      {!summary ? <p className="aw-caption">Chưa nhận được thống kê cho khoảng thời gian này.</p>
        : !summary.total24h ? (
          <div className="aw-quiet">
            <Icon name="activity" />
            <span>Không có phiên truyền tệp nào trong {WINDOWS[windowKey]} qua.</span>
            {windowKey !== '30d' && <button className="aw-link" type="button" onClick={() => onWindow('30d')}>Xem 30 ngày</button>}
          </div>
        ) : (
          <>
            <div className="aw-activity-body">
              <div>
                {timeline
                  ? <VolumeChart key={windowKey} timeline={timeline} />
                  : <p className="aw-caption">{summary.completed24h
                    ? 'Máy chủ chưa trả đủ dữ liệu để vẽ biểu đồ.'
                    : 'Chưa có tệp nào được gửi thành công trong khoảng này.'}</p>}
                <div className="aw-activity-stats">
                  <span><strong>{number(summary.total24h)}</strong> phiên</span>
                  <span><strong>{number(summary.completed24h)}</strong> hoàn tất</span>
                  <span className={summary.failed24h ? 'aw-error' : ''}><strong>{number(summary.failed24h)}</strong> lỗi hoặc hết hạn</span>
                  {other > 0 && <span><strong>{number(other)}</strong> phiên khác</span>}
                  <span>Qua HTTPS Relay <strong>{bytes(summary.relayBytes24h)}</strong></span>
                </div>
              </div>
              <RouteBreakdown summary={summary} />
            </div>
            {summary.failed24h > 0 && summary.topErrors?.length > 0 && (
              <div className="aw-error-chips">
                {summary.topErrors.map(item => (
                  <button key={item.code} type="button" className="aw-error-chip"
                    onClick={() => onFailures({ code: item.code, windowKey })}>
                    {failureName(item.code)} <strong>{item.count}</strong>
                  </button>
                ))}
              </div>
            )}
          </>
        )}
    </section>
  )
}
