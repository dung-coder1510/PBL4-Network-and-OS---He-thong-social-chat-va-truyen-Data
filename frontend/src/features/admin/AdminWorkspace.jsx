import { useCallback, useRef, useState } from 'react'
import Icon from '../../components/Icon.jsx'
import MobileMenuButton from '../../components/layout/MobileMenuButton.jsx'
import AccountsPanel from './accounts/AccountsPanel.jsx'
import AuditPanel from './audit/AuditPanel.jsx'
import MonitoringPanel from './monitoring/MonitoringPanel.jsx'
import OverviewPanel from './overview/OverviewPanel.jsx'
import ServerPanel from './overview/ServerPanel.jsx'
import './admin.css'
import './overview/overview.css'
import './panels.css'

const sections = [
  ['overview', 'Tổng quan', 'activity'],
  ['users', 'Tài khoản', 'users'],
  ['transfers', 'Truyền tệp', 'file'],
  ['server', 'Máy chủ', 'shield'],
  ['logs', 'Nhật ký', 'history'],
]

export default function AdminWorkspace({ token, currentUserId, onSessionExpired, onAccessLost }) {
  const [section, setSection] = useState('overview')
  const [revision, setRevision] = useState(0)
  const [logTarget, setLogTarget] = useState(null)
  const [logView, setLogView] = useState(0)
  const [selectedUser, setSelectedUser] = useState(null)
  const returnTo = useRef(null)
  const [quickFilter, setQuickFilter] = useState('all')
  const [accountView, setAccountView] = useState(0)
  const [transferView, setTransferView] = useState({ filter: 'all', key: 0 })

  const fail = useCallback(error => {
    if (error.status === 401) onSessionExpired?.()
    else if (error.status === 403) onAccessLost?.()
  }, [onSessionExpired, onAccessLost])

  const changed = useCallback(() => setRevision(value => value + 1), [])

  const showUser = useCallback(id => {
    const main = document.getElementById('main')
    returnTo.current = { section, trigger: document.activeElement, scrollTop: main?.scrollTop }
    setSelectedUser(id)
    setSection('users')
  }, [section])

  function closeUser() {
    const origin = returnTo.current
    returnTo.current = null
    setSelectedUser(null)
    if (!origin) return
    setSection(origin.section)
    requestAnimationFrame(() => {
      document.getElementById('main')?.scrollTo(0, origin.scrollTop ?? 0)
      origin.trigger?.focus({ preventScroll: true })
    })
  }

  const openLogs = useCallback(user => {
    returnTo.current = null
    setSelectedUser(null)
    setLogTarget(user)
    setLogView(key => key + 1)
    setSection('logs')
  }, [])

  const navigate = useCallback(({
    section: nextSection,
    quickFilter: nextQuickFilter,
    transferFilter: nextTransferFilter,
    failure,
    userId,
    logTarget: nextLogTarget,
  }) => {
    if (userId != null) return showUser(userId)
    if (nextSection === 'logs') return openLogs(nextLogTarget ?? null)
    if (nextQuickFilter !== undefined) {
      setQuickFilter(nextQuickFilter)
      setAccountView(key => key + 1)
    }
    if (nextTransferFilter !== undefined) setTransferView(view => ({ filter: nextTransferFilter, failure, key: view.key + 1 }))
    if (nextSection) setSection(nextSection)
  }, [openLogs, showUser])

  function navigateByKey(event, index) {
    let next
    if (['ArrowDown', 'ArrowRight'].includes(event.key)) next = (index + 1) % sections.length
    if (['ArrowUp', 'ArrowLeft'].includes(event.key)) next = (index + sections.length - 1) % sections.length
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = sections.length - 1
    if (next == null) return
    event.preventDefault()
    setSection(sections[next][0])
    document.getElementById(`aw-tab-${sections[next][0]}`)?.focus()
  }

  return (
    <div className="page admin-workspace">
      <header className="aw-header">
        <div className="aw-title">
          <MobileMenuButton />
          <h1>Quản trị hệ thống</h1>
        </div>
        <div className="aw-navigation" role="tablist" aria-label="Chức năng quản trị" aria-orientation="horizontal">
          {sections.map(([key, label, icon], index) => (
            <button
              key={key}
              id={`aw-tab-${key}`}
              role="tab"
              type="button"
              aria-label={label}
              aria-selected={section === key}
              aria-controls={`aw-panel-${key}`}
              tabIndex={section === key ? 0 : -1}
              onKeyDown={event => navigateByKey(event, index)}
              onClick={() => setSection(key)}
            >
              <Icon name={icon} size="ico-sm" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="aw-main">
        <section id="aw-panel-overview" role="tabpanel" aria-labelledby="aw-tab-overview" hidden={section !== 'overview'}>
          <OverviewPanel
            token={token}
            active={section === 'overview'}
            revision={revision}
            onFailure={fail}
            onNavigate={navigate}
          />
        </section>

        <section id="aw-panel-users" role="tabpanel" aria-labelledby="aw-tab-users" hidden={section !== 'users'}>
          <AccountsPanel
            token={token}
            currentUserId={currentUserId}
            accountView={accountView}
            active={section === 'users'}
            revision={revision}
            onFailure={fail}
            onChanged={changed}
            selected={selectedUser}
            onSelected={setSelectedUser}
            onClose={closeUser}
            quickFilter={quickFilter}
            onQuickFilter={setQuickFilter}
            onLogs={openLogs}
          />
        </section>

        <section id="aw-panel-transfers" role="tabpanel" aria-labelledby="aw-tab-transfers" hidden={section !== 'transfers'}>
          <MonitoringPanel
            token={token}
            active={section === 'transfers'}
            key={transferView.key}
            initialFilter={transferView.filter}
            initialFailure={transferView.failure}
            onFailure={fail}
            onUser={showUser}
          />
        </section>

        <section id="aw-panel-server" role="tabpanel" aria-labelledby="aw-tab-server" hidden={section !== 'server'}>
          <ServerPanel
            token={token}
            active={section === 'server'}
            onChanged={changed}
            onFailure={fail}
          />
        </section>

        <section id="aw-panel-logs" role="tabpanel" aria-labelledby="aw-tab-logs" hidden={section !== 'logs'}>
          <AuditPanel
            key={logView}
            token={token}
            active={section === 'logs'}
            revision={revision}
            onFailure={fail}
            target={logTarget}
            onClearTarget={() => setLogTarget(null)}
            onUser={showUser}
          />
        </section>
      </div>
    </div>
  )
}
