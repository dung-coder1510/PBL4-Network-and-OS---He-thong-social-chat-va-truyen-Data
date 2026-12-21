import { useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import LiveResources from './LiveResources.jsx'
import TrafficView from '../monitoring/TrafficView.jsx'
import SettingsPanel from './SettingsPanel.jsx'
import { Feedback, Freshness, RefreshButton } from '../AdminUi.jsx'
import { bytes, number, uptime } from '../format.js'
import { useAdminQuery, useElapsed } from '../useAdminQuery.js'

const RADIUS = 44
const CIRCUMFERENCE = 2 * Math.PI * RADIUS

function DonutChart({ title, total, used, segments, footer }) {
  const safeTotal = total > 0 ? total : 1
  const pct = total > 0 && used != null ? Math.min(100, used * 100 / safeTotal) : null
  const toneClass = pct >= 85 ? 'is-danger' : pct >= 70 ? 'is-warn' : ''

  const arcs = segments.reduce((acc, seg) => {
    if (!total || !seg.value || seg.value <= 0) return acc
    const dash = (seg.value / safeTotal) * CIRCUMFERENCE
    const offset = acc.offset
    acc.items.push({ ...seg, dash, offset })
    acc.offset += dash
    return acc
  }, { offset: 0, items: [] }).items

  return (
    <section className="aw-card aw-donut-panel">
      <header className="aw-section-heading aw-donut-panel-head">
        <h2>{title}</h2>
        <span className="aw-caption aw-num">{bytes(used)} / {bytes(total)}</span>
      </header>

      <div className="aw-donut-split">
        <div className="aw-donut-wrap">
          <svg viewBox="0 0 116 116" role="img" aria-label={pct == null ? title : `${title}: đã dùng ${number(pct)}%`}>
            <circle
              cx="58"
              cy="58"
              r={RADIUS}
              fill="none"
              stroke="var(--surface-2)"
              strokeWidth="13"
            />
            {arcs.map(arc => (
              <circle
                key={arc.key}
                cx="58"
                cy="58"
                r={RADIUS}
                fill="none"
                stroke={arc.color}
                strokeWidth="13"
                strokeDasharray={`${arc.dash} ${CIRCUMFERENCE}`}
                strokeDashoffset={-arc.offset}
                transform="rotate(-90 58 58)"
              />
            ))}
          </svg>
          <div className={`aw-donut-center ${toneClass}`}>
            <strong>{pct == null ? '—' : number(pct) + '%'}</strong>
            <span>đã dùng</span>
          </div>
        </div>

        <div className="aw-donut-details">
          <ul className="aw-donut-legend">
            {segments.map(seg => (
              <li key={seg.key}>
                <span className="aw-legend-key">
                  <i
                    className={seg.isEmpty ? 'is-empty' : undefined}
                    style={{ background: seg.color }}
                    aria-hidden="true"
                  />
                  {seg.label}
                </span>
                <strong>{bytes(seg.value)}</strong>
              </li>
            ))}
          </ul>

          {footer && <div className="aw-donut-foot">{footer}</div>}
        </div>
      </div>
    </section>
  )
}

export default function ServerPanel({ token, active, onFailure, onChanged }) {
  const [configuring, setConfiguring] = useState(false)
  const [manualTick, setManualTick] = useState(0)

  const resource = useAdminQuery('/admin/server-details', {
    token,
    active,
    revision: manualTick,
    interval: 5000,
    onFailure,
  })
  const [showTraffic, setShowTraffic] = useState(false)
  const traffic = useAdminQuery('/admin/monitoring?window=24h', {
    token, active: active && showTraffic, revision: manualTick, interval: 5000, onFailure,
  })
  const metrics = traffic.data?.metrics
  const age = useElapsed(resource.receivedAt, active)
  const data = resource.data

  const host = data?.host
  const mem = data?.memory
  const storage = data?.storage
  const runtime = data?.runtime
  const transfers = data?.transfers

  const ramTotal = mem?.totalBytes
  const ramUsed = mem?.usedBytes
  const ramPct = ramTotal > 0 ? Math.min(100, Math.round((ramUsed / ramTotal) * 100)) : 0

  const diskTotal = storage?.totalBytes
  const diskUsed = storage?.usedBytes
  const diskPct = diskTotal > 0 ? Math.min(100, Math.round((diskUsed / diskTotal) * 100)) : 0

  const ramSegments = mem ? [
    { key: 'pbl4', label: 'PBL4 Backend', value: mem.breakdown.pbl4Bytes, color: 'var(--accent)' },
    { key: 'core', label: 'Dịch vụ lõi', value: mem.breakdown.coreServicesBytes, color: 'var(--indigo)' },
    {
      key: 'other',
      label: 'HĐH & khác',
      value: mem.breakdown.otherUsedBytes,
      color: ramPct >= 85 ? 'var(--amber)' : '#94a3b8',
    },
    { key: 'free', label: 'Còn trống', value: mem.breakdown.freeBytes, color: 'var(--surface-2)', isEmpty: true },
  ] : []

  const diskSegments = storage ? [
    { key: 'sql', label: 'CSDL SQL Server', value: storage.sqlDataBytes + storage.sqlLogBytes, color: 'var(--indigo)' },
    { key: 'app', label: 'Tệp PBL4', value: storage.appFilesBytes, color: 'var(--accent)' },
    {
      key: 'other',
      label: 'HĐH & dữ liệu khác',
      value: storage.otherUsedBytes,
      color: diskPct >= 85 ? 'var(--amber)' : '#94a3b8',
    },
    { key: 'free', label: 'Còn trống', value: storage.freeBytes ?? 0, color: 'var(--surface-2)', isEmpty: true },
  ] : []

  const topProcs = mem?.topProcesses ?? []
  const httpsPct = transfers?.httpsMultipartCapBytes > 0
    ? Math.min(100, (transfers.httpsMultipartBytes / transfers.httpsMultipartCapBytes) * 100)
    : 0

  const refresh = () => setManualTick(value => value + 1)

  return (
    <>
      <div className="aw-health-strip" role="status" aria-label="Trạng thái máy chủ">
        <div className="aw-health-services">
          <span className="aw-service-chip is-healthy">
            <i aria-hidden="true" />
            <strong>{host ? host.hostname : 'Máy chủ'}</strong>
            <span>{host ? host.osName : 'Đang tải…'}</span>
          </span>

          <span className="aw-service-chip is-healthy">
            <i aria-hidden="true" />
            <strong>Đã chạy</strong>
            <span>
              {host
                ? `${host.osUptimeSeconds != null ? `HĐH ${uptime(host.osUptimeSeconds)} · ` : ''}Backend ${uptime(host.processUptimeSeconds)}`
                : '—'}
            </span>
          </span>
        </div>

        <div className="aw-heading-actions">
          <button type="button" className="aw-btn-xs" aria-expanded={configuring} aria-controls="aw-settings"
            onClick={() => setConfiguring(value => !value)}>
            <Icon name="settings" size="ico-sm" /> {configuring ? 'Đóng cấu hình' : 'Cấu hình'}
          </button>
          <Freshness seconds={age} />
          <RefreshButton onClick={refresh} />
        </div>
      </div>

      <SettingsPanel token={token} active={active && configuring} onFailure={onFailure}
        onChanged={() => { refresh(); onChanged() }} />
      <Feedback resource={resource} onRetry={refresh} />

      {data && (
        <>
          <LiveResources data={data} receivedAt={resource.receivedAt} />

          <div className="aw-server-row">
            <DonutChart
              title="Phân bổ RAM"
              total={ramTotal}
              used={ramUsed}
              segments={ramSegments}
              footer={
                <>
                  {mem.breakdown.cacheAndBuffersBytes > 0 && (
                    <span>Cache/Buffers: {bytes(mem.breakdown.cacheAndBuffersBytes)}</span>
                  )}
                  {mem.swapTotalBytes > 0 && (
                    <span>Swap: {bytes(mem.swapUsedBytes)} / {bytes(mem.swapTotalBytes)}</span>
                  )}
                  {transfers && transfers.httpsCurrentBytes > 0 && (
                    <span>Đệm HTTPS Relay: {bytes(transfers.httpsCurrentBytes)}</span>
                  )}
                </>
              }
            />

            <DonutChart
              title={`Ổ đĩa (${storage.appDriveName})`}
              total={diskTotal}
              used={diskUsed}
              segments={diskSegments}
              footer={
                <span>
                  SQL Data: {bytes(storage.sqlDataBytes)} - Log: {bytes(storage.sqlLogBytes)}
                </span>
              }
            />
          </div>

          {transfers && (
            <section className="aw-card aw-server-block" aria-label="Tài nguyên truyền tệp">
              <header className="aw-section-heading">
                <div>
                  <h2>Tài nguyên truyền tệp</h2>
                </div>
                <span className="aw-caption aw-num">
                  Đệm đa phần HTTPS: {bytes(transfers.httpsMultipartBytes)} / {bytes(transfers.httpsMultipartCapBytes)}
                </span>
              </header>

              <div className="aw-xfer-mem-grid">
                <div className="aw-xfer-mem-item">
                  <div className="aw-xfer-mem-head">
                    <strong>HTTPS Relay</strong>
                    <span className={`aw-xfer-badge${transfers.httpsTransferringSessions > 0 ? ' is-active' : ''}`}>
                      {transfers.httpsTransferringSessions}/{transfers.maxLiveRelays} phiên
                    </span>
                  </div>
                  <div className="aw-xfer-mem-val">{bytes(transfers.httpsCurrentBytes)}</div>
                  <div className="aw-proc-bar" aria-hidden="true">
                    <div
                      className={httpsPct >= 85 ? 'is-danger' : ''}
                      style={{ width: `${httpsPct}%` }}
                    />
                  </div>
                  <div className="aw-xfer-mem-meta">
                    <span>Multipart: {bytes(transfers.httpsMultipartBytes)} ({transfers.httpsMultipartParts} mảnh)</span>
                    <span>
                      Stream: {bytes(transfers.httpsStreamAllocatedBytes)}
                      {transfers.httpsStreamInFlightBytes > 0
                        ? ` (đang chờ ${bytes(transfers.httpsStreamInFlightBytes)})`
                        : ''}
                    </span>
                    <span>Đỉnh từ lúc chạy: {bytes(transfers.httpsPeakBytes)}</span>
                  </div>
                </div>

                <div className="aw-xfer-mem-item">
                  <div className="aw-xfer-mem-head">
                    <strong>WebRTC qua TURN</strong>
                    <span className={`aw-xfer-badge${transfers.webRtcTurnSessions > 0 ? ' is-active' : ''}`}>
                      {transfers.webRtcTurnSessions} phiên
                    </span>
                  </div>
                  <div className="aw-xfer-mem-val">{bytes(transfers.webRtcTurnProcessBytes)}</div>
                  <div className="aw-xfer-mem-meta">
                    {transfers.webRtcTurnProcessBytes > 0 ? (
                      <span>
                        Đỉnh RAM của coturn: {bytes(transfers.webRtcTurnPeakBytes)}
                      </span>
                    ) : (
                      <span>
                        Chưa ghi nhận tiến trình coturn trên máy chủ này.
                      </span>
                    )}
                  </div>
                </div>

                <div className="aw-xfer-mem-item">
                  <div className="aw-xfer-mem-head">
                    <strong>WebRTC trực tiếp</strong>
                    <span className={`aw-xfer-badge${transfers.webRtcDirectSessions > 0 ? ' is-active' : ''}`}>
                      {transfers.webRtcDirectSessions} phiên
                    </span>
                  </div>
                  <div className="aw-xfer-mem-val">{bytes(transfers.webRtcDirectBytes)}</div>
                  <div className="aw-xfer-mem-meta">
                    <span>
                      Hai thiết bị trao đổi tệp trực tiếp. Máy chủ chỉ điều phối kết nối.
                    </span>
                  </div>
                </div>
              </div>
            </section>
          )}

          <details className="aw-tech-details aw-server-block" onToggle={event => setShowTraffic(event.currentTarget.open)}>
            <summary>
              <span>HTTP API và SignalR Hub</span>
              <span className="aw-caption">
                {showTraffic && metrics
                  ? `${number(metrics.totalConnections)} kết nối · ${number(metrics.activeHttp)} HTTP · ${number(metrics.activeHub)} Hub`
                  : 'Xem lưu lượng và thời gian phản hồi'}
              </span>
            </summary>
            <div className="aw-tech-details-body">
              <Feedback resource={traffic} onRetry={refresh} />
              {metrics && <TrafficView metrics={metrics} />}
            </div>
          </details>

          <div className="aw-server-row">
            <section className="aw-card" aria-label="Tiến trình tiêu tốn RAM nhiều nhất">
              <header className="aw-section-heading">
                <h2>Tiến trình tiêu tốn RAM</h2>
                {topProcs.length > 0 && <span className="aw-caption">Top {topProcs.length}</span>}
              </header>

              {topProcs.length > 0 ? (
                <ul className="aw-proc-list">
                  {topProcs.map(proc => {
                    const barPct = proc.percentOfHost ?? (mem.totalBytes > 0 ? 100 * proc.memoryBytes / mem.totalBytes : null)
                    return (
                      <li key={proc.name} className="aw-proc-row">
                        <div className="aw-proc-head">
                          <span>
                            <strong>{proc.name}</strong>
                            {proc.count > 1 ? ` (${proc.count})` : ''}
                          </span>
                          <span className="aw-num">
                            {bytes(proc.memoryBytes)}
                            {barPct != null ? ` (${number(barPct)}%)` : ''}
                          </span>
                        </div>
                        <div className="aw-proc-bar">
                          <div style={{ width: `${Math.min(100, barPct ?? 0)}%` }} />
                        </div>
                      </li>
                    )
                  })}
                </ul>
              ) : (
                <p className="aw-caption">Chưa thu thập được danh sách tiến trình.</p>
              )}
            </section>

            <section className="aw-card" aria-label="Cấu hình máy chủ">
              <header className="aw-section-heading">
                <h2>Cấu hình máy chủ</h2>
              </header>

              <dl className="aw-facts aw-facts--plain">
                <div><dt>Máy chủ</dt><dd>{host.hostname}</dd></div>
                <div><dt>Hệ điều hành</dt><dd>{host.osName} ({host.architecture})</dd></div>
                <div><dt>CPU</dt><dd>{host.cpuModel} ({host.logicalCores} luồng)</dd></div>
                {runtime.loadAverage && (
                  <div><dt>Load Average (1/5/15p)</dt><dd>{runtime.loadAverage}</dd></div>
                )}
                <div><dt>Nền tảng</dt><dd>{host.dotNetVersion}</dd></div>
                <div>
                  <dt>Uptime hệ điều hành</dt>
                  <dd>{host.osUptimeSeconds != null ? uptime(host.osUptimeSeconds) : '—'}</dd>
                </div>
                <div><dt>Uptime PBL4 Backend</dt><dd>{uptime(host.processUptimeSeconds)}</dd></div>
                <div>
                  <dt>Luồng thực thi</dt>
                  <dd>{runtime.osThreads} OS - {runtime.threadPoolWorkers} Pool (chờ: {runtime.threadPoolPending})</dd>
                </div>
                <div>
                  <dt>.NET GC Heap</dt>
                  <dd>{bytes(mem.gcHeapBytes)} - Gen {runtime.gcGen0}/{runtime.gcGen1}/{runtime.gcGen2}</dd>
                </div>
              </dl>
            </section>
          </div>

          {storage.volumes.length > 0 && (
            <details className="aw-tech-details aw-server-block">
              <summary>
                <span>Phân vùng ổ đĩa</span>
                <span className="aw-caption">{storage.volumes.length} phân vùng</span>
              </summary>
              <ul className="aw-vol-grid">
                {storage.volumes.map(vol => {
                  const pct = vol.totalBytes > 0 ? Math.round((vol.usedBytes / vol.totalBytes) * 100) : 0
                  return (
                    <li key={vol.name} className="aw-vol-item">
                      <div className="aw-proc-head">
                        <span>
                          <strong>{vol.name}</strong> <span className="aw-caption">({vol.format})</span>
                        </span>
                        <span className="aw-num">
                          Đã dùng {bytes(vol.usedBytes)} / {bytes(vol.totalBytes)} ({pct}%)
                        </span>
                      </div>
                      <div className="aw-proc-bar">
                        <div
                          className={pct >= 85 ? 'is-danger' : ''}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </details>
          )}
        </>
      )}
    </>
  )
}
