import { useState } from 'react'
import Icon from '../../../components/Icon.jsx'
import { Feedback, Freshness, KpiCard, RefreshButton } from '../AdminUi.jsx'
import { bytes, number } from '../format.js'
import { useAdminQuery, useElapsed } from '../useAdminQuery.js'
import TransferFullDetail from '../monitoring/TransferFullDetail.jsx'
import RecentLogs from './RecentLogs.jsx'
import RecentTransfers from './RecentTransfers.jsx'
import TransferActivity from './TransferActivity.jsx'

function Alerts({ data, onNavigate }) {
  const alerts = data?.alerts || []
  const { highConnections = [], bruteForce = [], rateLimitHits = [] } = data?.anomalies || {}
  const hasAnomalies = highConnections.length || bruteForce.length || rateLimitHits.length
  if (!alerts.length && !hasAnomalies) return null

  return (
    <section className="aw-alert-stack" aria-label="Cảnh báo vận hành">
      {alerts.map(alert => (
        <div key={alert.title} className={'aw-alert ' + (alert.level === 'error' ? 'aw-alert--error' : 'aw-alert--warning')}
          role={alert.level === 'error' ? 'alert' : 'status'}>
          <Icon name="info" />
          <div><strong>{alert.title}</strong> {alert.detail}</div>
        </div>
      ))}
      {Boolean(hasAnomalies) && (
        <div className="aw-card">
          <header className="aw-section-heading">
            <h2>Tài khoản bất thường</h2>
            <button className="aw-link" type="button" onClick={() => onNavigate({ section: 'users', quickFilter: 'anomaly', userId: null })}>
              Lọc tài khoản
            </button>
          </header>
          <ul className="aw-anomaly-list">
            {highConnections.map(item => (
              <li key={`conn-${item.userId}`} className="aw-anomaly-item">
                <button
                  type="button"
                  className="aw-link aw-person-name"
                  onClick={() => onNavigate({ section: 'users', userId: item.userId })}
                >
                  @{item.username || `#${item.userId}`}
                </button>
                <span className="aw-warn">{item.connections} kết nối SignalR mở cùng lúc</span>
              </li>
            ))}
            {bruteForce.map(item => (
              <li key={`bf-${item.userId}`} className="aw-anomaly-item">
                <button
                  type="button"
                  className="aw-link aw-person-name"
                  onClick={() => onNavigate({ section: 'users', userId: item.userId })}
                >
                  @{item.username}
                </button>
                <span className="aw-error">Sai mật khẩu {item.failedLoginCount} lần liên tiếp</span>
              </li>
            ))}
            {rateLimitHits.map((item, idx) => (
              <li key={`rl-${idx}`} className="aw-anomaly-item">
                {item.userId ? (
                  <button
                    type="button"
                    className="aw-link aw-person-name"
                    onClick={() => onNavigate({ section: 'users', userId: item.userId })}
                  >
                    @{item.username || `#${item.userId}`}
                  </button>
                ) : (
                  <strong>{item.source}</strong>
                )}
                <span className="aw-warn">
                  {item.count} lượt {item.kind === '5xx' ? 'lỗi máy chủ' : 'vượt giới hạn yêu cầu'} trong 15 phút
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

export default function OverviewPanel({ token, active, revision, onFailure, onNavigate }) {
  const [windowKey, setWindowKey] = useState('24h')
  const [manualTick, setManualTick] = useState(0)
  const [detailId, setDetailId] = useState(null)
  const options = { token, active, revision: revision + ':' + manualTick, interval: 15000, onFailure }
  const overview = useAdminQuery('/admin/overview', options)
  const monitoring = useAdminQuery('/admin/monitoring?window=' + windowKey, { ...options, interval: 5000 })
  const audit = useAdminQuery('/admin/audit-logs?limit=5', options)
  const age = useElapsed(monitoring.receivedAt, active)
  const mon = monitoring.data
  const summary = mon?.summary
  const os = mon?.os
  const files = mon?.files || []
  const events = mon?.metrics?.fileEvents || []
  const detail = files.find(file => file.id === detailId)
  if (detailId && mon && !detail) setDetailId(null)
  const refresh = () => setManualTick(value => value + 1)

  if (detail) return (
    <>
      <Feedback resource={monitoring} onRetry={refresh} />
      <TransferFullDetail file={detail} events={events} token={token} age={age}
        onBack={() => setDetailId(null)} onRefresh={refresh} onChanged={refresh}
        onUser={userId => onNavigate({ section: 'users', userId })} />
    </>
  )

  return (
    <div className="aw-dashboard">
      <section className="aw-live" aria-label="Trạng thái dịch vụ">
        <div className="aw-health-services">
          {mon?.services?.map(svc => (
            <span key={svc.key} className={'aw-service-chip is-' + svc.status} title={svc.detail} aria-label={svc.label + ' · ' + (svc.detail || svc.status)}>
              <i aria-hidden="true" />{svc.label}
              {svc.status !== 'healthy' && <span>{svc.detail}</span>}
            </span>
          ))}
        </div>
        <div className="aw-heading-actions">
          <Freshness seconds={age} />
          <RefreshButton onClick={refresh} />
        </div>
      </section>

      <Feedback resource={monitoring} onRetry={refresh} />
      {overview.error && <Feedback resource={overview} onRetry={refresh} />}
      <Alerts data={mon} onNavigate={onNavigate} />

      <section className="aw-kpi-grid" aria-label="Tình trạng hiện tại">
        <KpiCard icon="users" label="Đang trực tuyến" value={number(overview.data?.online)}
          sub={mon && number(mon.metrics?.totalConnections) + ' kết nối SignalR'}
          onClick={() => onNavigate({ section: 'users', quickFilter: 'online', userId: null })} />
        <KpiCard icon="file" label="Phiên đang mở" value={number(summary?.activeNow)}
          sub="Kể cả đang chờ nhận"
          onClick={() => onNavigate({ section: 'transfers', transferFilter: 'active' })} />
        <KpiCard icon="activity" label="HTTPS Relay"
          value={summary ? <>{number(summary.activeRelays)}<small> / {number(summary.maxLiveRelays)}</small></> : '—'}
          sub="Phiên qua máy chủ"
          onClick={() => onNavigate({ section: 'server' })} />
        <KpiCard icon="shield" label="CPU máy chủ"
          value={os?.cpuPercent != null ? number(os.cpuPercent) + '%' : '—'}
          sub={os && 'RAM ứng dụng ' + bytes(os.processMemoryBytes)}
          onClick={() => onNavigate({ section: 'server' })} />
      </section>

      {mon && (
        <>
          <TransferActivity data={mon} windowKey={windowKey} onWindow={setWindowKey}
            onFailures={failure => onNavigate({ section: 'transfers', transferFilter: 'failed', failure })} />
          <RecentTransfers files={files} events={events} onNavigate={onNavigate} onOpen={setDetailId} />
        </>
      )}

      <RecentLogs audit={audit} onRetry={refresh} onNavigate={onNavigate} />
    </div>
  )
}
