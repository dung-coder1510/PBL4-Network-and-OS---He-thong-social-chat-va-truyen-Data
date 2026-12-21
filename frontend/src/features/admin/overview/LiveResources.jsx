import { useState } from 'react'
import { bytes, number, parseDate } from '../format.js'

const WINDOW_MS = 300000

function nextHistory(history, data, receivedAt) {
  const at = parseDate(data.generatedAt)?.getTime() ?? receivedAt
  const last = history.at(-1)
  const elapsed = at - last?.at
  const contiguous = elapsed > 0 && elapsed < 16000
  const rows = contiguous ? history.filter(row => at - row.at <= WINDOW_MS).slice(-59) : []
  const net = data.network
  const prev = last?.network
  const ratesValid = contiguous && net && prev && net.interfaceSet === prev.interfaceSet
    && net.receivedBytes >= prev.receivedBytes && net.sentBytes >= prev.sentBytes
  const incoming = ratesValid ? (net.receivedBytes - prev.receivedBytes) * 1000 / elapsed : null
  const outgoing = ratesValid ? (net.sentBytes - prev.sentBytes) * 1000 / elapsed : null
  const { usedBytes, totalBytes } = data.memory
  return [...rows, {
    at, receivedAt, network: net, incoming, outgoing,
    traffic: ratesValid ? incoming + outgoing : null,
    cpu: data.runtime.cpuPercent,
    ram: totalBytes > 0 && usedBytes != null ? 100 * usedBytes / totalBytes : null,
  }]
}

function Graph({ title, history, field, color, children }) {
  const current = history.at(-1)
  const value = current[field]
  const format = field === 'traffic' ? n => bytes(n) + '/s' : n => number(n) + '%'
  const values = history.map(row => row[field]).filter(Number.isFinite)
  const peak = Math.max(0, ...values)
  const limit = field === 'traffic' ? Math.max(1, peak * 1.1) : 100
  const span = Math.max(30000, current.at - history[0].at)
  const line = history.map((row, index) => {
    if (!Number.isFinite(row[field])) return ''
    const connected = Number.isFinite(history[index - 1]?.[field])
    const point = (connected ? 'L' : 'M') + (300 - 300 * (current.at - row.at) / span) + ',' +
      (62 - 58 * Math.min(1, row[field] / limit))
    return point
  }).join(' ')
  return (
    <figure className="aw-live-graph" style={{ '--trace': color }}>
      <figcaption>
        <span>{title}</span>
        <strong>{value == null ? '—' : format(value)}</strong>
      </figcaption>
      <div className="aw-live-plot">
        <svg viewBox="0 0 300 66" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 4 H300 M0 33 H300 M0 62 H300" stroke="var(--border-soft)" fill="none" />
          <path d={line} fill="none" stroke="var(--trace)" strokeLinejoin="round" strokeWidth="2" vectorEffect="non-scaling-stroke" />
          {value != null && <circle cx="300" cy={62 - 58 * Math.min(1, value / limit)} r="3" fill="var(--trace)" />}
        </svg>
        {values.length < 2 && <small>{children == null ? 'Chưa có dữ liệu' : 'Đang lấy mẫu…'}</small>}
      </div>
      <div className="aw-live-meta">{children ?? 'Chưa có số liệu'}</div>
    </figure>
  )
}

export default function LiveResources({ data, receivedAt }) {
  const [history, setHistory] = useState(() => nextHistory([], data, receivedAt))
  const current = history.at(-1)
  if (current.receivedAt !== receivedAt) setHistory(nextHistory(history, data, receivedAt))
  const hasNetwork = Object.hasOwn(data, 'network')
  const processCpu = data.runtime.cpuScope ? data.runtime.cpuScope === 'process' : /windows/i.test(data.host.osName)
  const seconds = Math.round((current.at - history[0].at) / 1000)
  const minutes = Math.floor(seconds / 60)
  const duration = [minutes && minutes + ' phút', seconds % 60 && seconds % 60 + ' giây']
    .filter(Boolean).join(' ')
  return (
    <section className="aw-card aw-live-resources" aria-label="Tài nguyên máy chủ">
      <header className="aw-section-heading">
        <h2>Tài nguyên máy chủ</h2>
        <span className="aw-caption">{duration && duration + ' gần nhất · '}Cập nhật mỗi 5 giây</span>
      </header>
      <div className="aw-live-grid" data-network={hasNetwork}>
        <Graph title={processCpu ? 'CPU ứng dụng' : 'CPU'} field="cpu" history={history} color="var(--accent)">
          {data.host.logicalCores} luồng · Đỉnh {number(Math.max(...history.map(row => row.cpu)))}%
        </Graph>
        <Graph title="Bộ nhớ RAM" field="ram" history={history} color="var(--indigo)">
          {current.ram != null ? bytes(data.memory.usedBytes) + ' / ' + bytes(data.memory.totalBytes) : null}
        </Graph>
        {hasNetwork && (
          <Graph title="Mạng (nhận + gửi)" field="traffic" history={history} color="var(--green)">
            {current.traffic != null
              ? `Nhận ${bytes(current.incoming)}/s · Gửi ${bytes(current.outgoing)}/s`
              : current.network ? 'Đang đo tốc độ nhận và gửi' : null}
          </Graph>
        )}
      </div>
    </section>
  )
}
