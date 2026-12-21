import { useState } from 'react'
import { Empty } from '../AdminUi.jsx'
import { bytes, number, parseDate, time, timeShort } from '../format.js'

const WIDTH = 640
const HEIGHT = 160
const PAD_X = 6
const PAD_Y = 8

function computeCoords(items, peak, bucketCount) {
  if (items.length === 0) return []
  const denom = Math.max(1, bucketCount - 1)
  return items.map((item, index) => {
    const x = PAD_X + (index / denom) * (WIDTH - PAD_X * 2)
    const y = HEIGHT - PAD_Y - (item.requestsPerSecond / peak) * (HEIGHT - PAD_Y * 2)
    return { x, y, item }
  })
}

function toLinePoints(coords) {
  return coords.map(point => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
}

function toAreaPath(coords) {
  if (coords.length < 2) return ''
  const baseline = HEIGHT - PAD_Y
  const first = coords[0]
  const last = coords[coords.length - 1]
  const line = coords.map(point => `L${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ')
  return `M${first.x.toFixed(1)},${baseline} ${line} L${last.x.toFixed(1)},${baseline} Z`
}

function protocolKey(value) {
  return value === 'SignalR' || value === 'hub' ? 'hub' : 'http'
}

function RequestChart({ series = [] }) {
  const [hoverIndex, setHoverIndex] = useState(null)

  // The API omits empty five-second buckets. Use the same time axis for both protocols.
  const samples = new Map()
  for (const item of series) {
    const at = parseDate(item.at)?.getTime()
    if (at == null) continue
    if (!samples.has(at)) samples.set(at, {})
    samples.get(at)[protocolKey(item.kind)] = item.requestsPerSecond
  }
  const end = Math.max(...samples.keys())
  const start = Math.max(end - 895000, Math.min(...samples.keys()))
  const bucketCount = samples.size ? Math.floor((end - start) / 5000) + 1 : 0
  const protocolSeries = kind => Array.from({ length: bucketCount }, (_, index) => {
    const at = start + index * 5000
    return { at, requestsPerSecond: samples.get(at)?.[kind] ?? 0 }
  })
  const http = protocolSeries('http')
  const hub = protocolSeries('hub')

  if (bucketCount === 0) {
    return (
      <Empty icon="activity" title="Chưa có dữ liệu chuỗi thời gian">
        Biểu đồ lưu lượng HTTP và SignalR sẽ xuất hiện khi có yêu cầu gửi đến máy chủ.
      </Empty>
    )
  }

  const allValues = [...http, ...hub].map(item => item.requestsPerSecond)
  const peak = Math.max(...allValues) || 1
  const mid = peak / 2

  const httpCoords = computeCoords(http, peak, bucketCount)
  const hubCoords = computeCoords(hub, peak, bucketCount)

  const latestHttp = http[http.length - 1]?.requestsPerSecond ?? 0
  const latestHub = hub[hub.length - 1]?.requestsPerSecond ?? 0

  const activeIndex = hoverIndex != null && hoverIndex < bucketCount ? hoverIndex : null
  const hoveredHttp = activeIndex != null ? httpCoords[activeIndex] : null
  const hoveredHub = activeIndex != null ? hubCoords[activeIndex] : null
  const cursorX = hoveredHttp?.x ?? hoveredHub?.x
  const hoveredAt = hoveredHttp?.item.at ?? hoveredHub?.item.at

  function handleMouseMove(event) {
    if (bucketCount <= 1) {
      setHoverIndex(0)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.width) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    setHoverIndex(Math.round(ratio * (bucketCount - 1)))
  }

  const timelineRef = http.length > 0 ? http : hub
  const firstAt = timelineRef[0]?.at
  const lastAt = timelineRef[timelineRef.length - 1]?.at

  return (
    <figure className="aw-traffic-graph">
      <figcaption>
        <div>
          <h3>Lưu lượng yêu cầu mỗi giây (req/s)</h3>
          <p>Mức cao nhất: {number(peak)} req/s</p>
        </div>
        <div className="aw-graph-legend">
          <span>
            <i className="aw-http-key" aria-hidden="true" />
            HTTP API ({number(latestHttp)} req/s)
          </span>
          <span>
            <i className="aw-hub-key" aria-hidden="true" />
            SignalR Hub ({number(latestHub)} req/s)
          </span>
        </div>
      </figcaption>

      <div className="aw-graph-body">
        <div className="aw-graph-scale" aria-hidden="true">
          <span>{number(peak)}</span>
          <span>{number(mid)}</span>
          <span>0</span>
        </div>

        <svg
          viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`Biểu đồ lưu lượng HTTP và SignalR Hub, đỉnh ${number(peak)} yêu cầu/giây`}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoverIndex(null)}
        >
          <defs>
            <linearGradient id="aw-http-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.24" />
              <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.01" />
            </linearGradient>
            <linearGradient id="aw-hub-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--green)" stopOpacity="0.2" />
              <stop offset="100%" stopColor="var(--green)" stopOpacity="0.01" />
            </linearGradient>
          </defs>

          <line className="aw-graph-grid" x1="0" y1={PAD_Y} x2={WIDTH} y2={PAD_Y} />
          <line className="aw-graph-grid" x1="0" y1={HEIGHT / 2} x2={WIDTH} y2={HEIGHT / 2} />
          <line className="aw-graph-grid" x1="0" y1={HEIGHT - PAD_Y} x2={WIDTH} y2={HEIGHT - PAD_Y} />

          {bucketCount === 1 && (
            <>
              <circle cx={httpCoords[0].x} cy={httpCoords[0].y} r="4" fill="var(--accent)" />
              <circle cx={hubCoords[0].x} cy={hubCoords[0].y} r="4" fill="var(--green)" />
            </>
          )}
          {httpCoords.length > 1 && (
            <>
              <path d={toAreaPath(httpCoords)} fill="url(#aw-http-fill)" />
              <polyline
                className="aw-http-line"
                fill="none"
                strokeWidth="2.2"
                points={toLinePoints(httpCoords)}
              />
            </>
          )}

          {hubCoords.length > 1 && (
            <>
              <path d={toAreaPath(hubCoords)} fill="url(#aw-hub-fill)" />
              <polyline
                className="aw-hub-line"
                fill="none"
                strokeWidth="2.2"
                points={toLinePoints(hubCoords)}
              />
            </>
          )}

          {cursorX != null && (
            <>
              <line className="aw-graph-cursor" x1={cursorX} y1={4} x2={cursorX} y2={HEIGHT - 4} />
              {hoveredHttp && (
                <circle cx={hoveredHttp.x} cy={hoveredHttp.y} r="4" fill="var(--accent)" />
              )}
              {hoveredHub && (
                <circle cx={hoveredHub.x} cy={hoveredHub.y} r="4" fill="var(--green)" />
              )}
            </>
          )}
        </svg>

        {activeIndex != null && (
          <div className="aw-graph-tooltip" role="status">
            <span>{hoveredAt ? time(hoveredAt) : ''}</span>
            <span>HTTP: <strong>{number(hoveredHttp?.item.requestsPerSecond ?? 0)}</strong>/s</span>
            <span>SignalR: <strong>{number(hoveredHub?.item.requestsPerSecond ?? 0)}</strong>/s</span>
          </div>
        )}
      </div>

      <div className="aw-graph-axis" aria-hidden="true">
        <span>{firstAt ? timeShort(firstAt) : ''}</span>
        <span>{lastAt ? timeShort(lastAt) : ''}</span>
      </div>
    </figure>
  )
}

export default function TrafficView({ metrics }) {
  const [kindFilter, setKindFilter] = useState('all')
  const operations = (metrics?.operations || [])
    .map(item => ({ ...item, kind: protocolKey(item.kind) }))
    .filter(item => kindFilter === 'all' || item.kind === kindFilter)

  return (
    <>
      <RequestChart series={metrics?.series || []} />

      <div className="aw-toolbar">
        <span className="aw-caption">Chi tiết thao tác HTTP API & SignalR Hub</span>
        <label className="aw-inline-select">
          Giao thức
          <select aria-label="Giao thức" value={kindFilter} onChange={event => setKindFilter(event.target.value)}>
            <option value="all">Tất cả</option>
            <option value="http">HTTP API</option>
            <option value="hub">SignalR Hub</option>
          </select>
        </label>
      </div>

      {operations.length === 0 ? (
        <Empty icon="activity" title="Chưa ghi nhận thao tác nào">
          Chưa có lệnh HTTP hoặc SignalR nào khớp bộ lọc hiện tại.
        </Empty>
      ) : (
        <div className="aw-table-wrap" role="region" aria-label="Bảng hiệu năng thao tác">
          <table className="aw-traffic-table">
            <colgroup>
              <col style={{ width: '30%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '14%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '21%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>Thao tác</th>
                <th className="aw-num">Lượt</th>
                <th className="aw-num">Lỗi</th>
                <th className="aw-num">Hủy / Từ chối</th>
                <th className="aw-num">TB</th>
                <th className="aw-num">P95</th>
                <th className="aw-num">Vào / Ra</th>
              </tr>
            </thead>
            <tbody>
              {operations.map(item => (
                <tr key={`${item.kind}-${item.operation}`}>
                  <td>
                    <span className={`aw-protocol${item.kind === 'hub' ? ' is-hub' : ''}`}>
                      {item.kind === 'hub' ? 'HUB' : 'HTTP'}
                    </span>
                    <span className="aw-operation-name" title={item.operation}>{item.operation}</span>
                  </td>
                  <td className="aw-num">{number(item.count)}</td>
                  <td className={`aw-num${item.errors > 0 ? ' aw-error' : ''}`}>
                    {number(item.errors)}
                  </td>
                  <td className="aw-num">
                    {number(item.cancelled)} / {number(item.rejected)}
                  </td>
                  <td className="aw-num">{number(item.averageMs)} ms</td>
                  <td className={`aw-num${item.p95Ms > 500 ? ' aw-warn' : ''}`}>
                    {number(item.p95Ms)} ms
                  </td>
                  <td className="aw-num">
                    {bytes(item.inBytes)} / {bytes(item.outBytes)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
