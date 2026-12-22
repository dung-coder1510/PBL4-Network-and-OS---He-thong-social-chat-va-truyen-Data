import { useSyncExternalStore } from 'react'
import Sidebar from './Sidebar.jsx'
import Icon from '../Icon.jsx'

const narrow = window.matchMedia('(max-width: 600px)')
function watchWidth(notify) {
  narrow.addEventListener('change', notify)
  return () => narrow.removeEventListener('change', notify)
}

function CollapsibleNavigation({ children }) {
  const compact = useSyncExternalStore(watchWidth, () => narrow.matches)
  if (!compact) return children

  return (
    <dialog className="aw-mobile-nav" id="aw-mobile-nav" aria-label="Điều hướng chính"
      onClick={event => {
        if (event.target === event.currentTarget || event.target.closest('.nav-item, .brand')) event.currentTarget.close()
      }}>
      <div className="aw-mobile-nav-body">
        <button className="icon-btn aw-mobile-close" type="button" aria-label="Đóng menu"
          onClick={event => event.currentTarget.closest('dialog').close()}>
          <Icon name="close" />
        </button>
        {children}
      </div>
    </dialog>
  )
}

function AppShell({ children, currentPage, onLogout, onNavigate, user, loggingOut, theme, onThemeChange }) {
  const collapsible = ['admin', 'contacts', 'files', 'chat', 'settings'].includes(currentPage)
  const sidebar = <Sidebar currentPage={currentPage} onLogout={onLogout} onNavigate={onNavigate}
    user={user} loggingOut={loggingOut} theme={theme} onThemeChange={onThemeChange} />
  return (
    <div className={collapsible ? 'app-shell app-shell--collapsible' : 'app-shell'}>
      {collapsible ? <CollapsibleNavigation>{sidebar}</CollapsibleNavigation> : sidebar}
      <main id="main" tabIndex="-1">{children}</main>
    </div>
  )
}

export default AppShell
