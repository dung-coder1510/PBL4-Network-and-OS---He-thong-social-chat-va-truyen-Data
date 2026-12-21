import Icon from '../../../components/Icon.jsx'
import LogTable from '../audit/LogTable.jsx'
import { Feedback } from '../AdminUi.jsx'

export default function RecentLogs({ audit, onRetry, onNavigate }) {
  const logs = audit.data?.items ?? []
  return (
    <section className="aw-card aw-recent-logs" aria-labelledby="aw-recent-logs-title">
      <header className="aw-section-heading">
        <h2 id="aw-recent-logs-title">Nhật ký gần đây</h2>
        <button className="aw-link" type="button" onClick={() => onNavigate({ section: 'logs', logTarget: null })}>
          Xem nhật ký <Icon name="arrow_up_right" size="ico-sm" />
        </button>
      </header>
      <Feedback resource={audit} onRetry={onRetry} />
      {audit.data && !logs.length && <p className="aw-caption">Chưa có thao tác quản trị.</p>}
      {logs.length > 0 && (
        <LogTable items={logs} onUser={userId => onNavigate({ section: 'users', userId })} />
      )}
    </section>
  )
}
