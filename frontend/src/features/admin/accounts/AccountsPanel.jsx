import { useEffect, useState } from 'react'
import Avatar from '../../../components/Avatar.jsx'
import Icon from '../../../components/Icon.jsx'
import { useChatRealtime } from '../../../realtime/chatRealtimeContext.js'
import { request } from '../../../services/apiClient.js'
import { listenForPresence } from '../../../services/chatConnection.js'
import { createClientMessageId } from '../../../utils/chatState.js'
import { AccountState, Empty, Feedback, Pager } from '../AdminUi.jsx'
import { actionName, number, queryString, time, usernameTerm } from '../format.js'
import { useAdminQuery } from '../useAdminQuery.js'
import AccountActionDialog from './AccountActionDialog.jsx'
import AccountDetail from './AccountDetail.jsx'
import ResetPasswordDialog from './ResetPasswordDialog.jsx'
import RoleDialog from './RoleDialog.jsx'

const FILTER_PILLS = [
  ['all', 'Tất cả'],
  ['online', 'Đang trực tuyến'],
  ['anomaly', 'Bất thường'],
  ['disabled', 'Bị khóa'],
  ['admin', 'Quản trị viên'],
]

export default function AccountsPanel({
  token,
  active,
  revision,
  onFailure,
  onChanged,
  onLogs,
  selected,
  onSelected,
  onClose,
  currentUserId,
  accountView,
  quickFilter = 'all',
  onQuickFilter,
}) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [lastView, setLastView] = useState(accountView)
  const [pages, setPages] = useState([0])
  const [refresh, setRefresh] = useState(0)
  const [intent, setIntent] = useState(null)
  const [modal, setModal] = useState(false)
  const [resetTarget, setResetTarget] = useState(null)
  const [resetError, setResetError] = useState('')
  const [roleTarget, setRoleTarget] = useState(null)
  const [roleError, setRoleError] = useState('')
  const [busy, setBusy] = useState(false)
  const [changeError, setChangeError] = useState('')
  const [notice, setNotice] = useState('')
  const [errorBanner, setErrorBanner] = useState('')
  const [lastSelected, setLastSelected] = useState(selected)

  if (lastSelected !== selected) {
    setLastSelected(selected)
    setNotice('')
    setErrorBanner('')
  }

  // Dashboard shortcuts always start a new search, even when the same pill was selected.
  if (accountView !== lastView) {
    setLastView(accountView)
    setQuery('')
    setSearch('')
    setPages([0])
  }

  useEffect(() => {
    if (usernameTerm(query) === search) return undefined
    const timer = setTimeout(() => {
      setSearch(usernameTerm(query))
      setPages([0])
    }, 300)
    return () => clearTimeout(timer)
  }, [query, search])

  const role = quickFilter === 'admin' ? 'Admin' : ''
  const state = quickFilter === 'disabled' ? 'disabled' : ''
  const online = quickFilter === 'online' ? 'online' : ''
  const anomaly = quickFilter === 'anomaly' ? 'true' : ''

  const options = { token, active, revision: `${revision}:${refresh}`, onFailure }
  const list = useAdminQuery('/admin/users?' + queryString({ search, role, state, online, anomaly, afterId: pages.at(-1) }), options)
  const detail = useAdminQuery(selected ? `/admin/users/${selected}` : null, options)
  const { connection } = useChatRealtime()

  // Presence events only cover the current user's contacts and conversations.
  // Re-query the server so filtering, counts and the selected profile stay consistent.
  useEffect(() => {
    if (!connection) return
    let timer
    const unsubscribe = listenForPresence(connection, ({ userId }) => {
      if (!active || timer) return
      if (!online && userId !== selected && !list.data?.items?.some(user => user.id === userId)) return
      timer = setTimeout(() => {
        timer = undefined
        setRefresh(value => value + 1)
      }, 600)
    })
    return () => { clearTimeout(timer); unsubscribe() }
  }, [connection, active, online, selected, list.data])

  function reload() { setRefresh(value => value + 1) }

  function applyFilter(next) {
    setPages([0])
    onQuickFilter?.(next)
  }

  function prepare(user, disabled) {
    if (intent?.mode === 'unknown' && intent.user.id !== user.id) {
      setNotice(`Vui lòng kiểm tra kết quả với @${intent.user.username} trước.`)
      return
    }
    if (intent?.mode !== 'unknown') {
      setIntent({ user, disabled, reason: '', requestId: createClientMessageId(), mode: 'confirm' })
    }
    setChangeError('')
    setModal(true)
  }

  async function confirm() {
    if (busy || !intent) return
    setBusy(true)
    setChangeError('')
    try {
      const result = await request(`/admin/users/${intent.user.id}/${intent.disabled ? 'disable' : 'enable'}`, {
        token,
        method: 'POST',
        body: { requestId: intent.requestId, expectedVersion: intent.user.version, reason: intent.reason },
      })
      setNotice(result.replayed
        ? `Thao tác ${actionName(result.operation.action).toLowerCase()} @${result.user.username} đã được ghi nhận.`
        : `Đã ${intent.disabled ? 'khóa' : 'mở khóa'} tài khoản @${result.user.username}.`)
      setIntent(null)
      setModal(false)
      onChanged()
    } catch (failure) {
      onFailure(failure)
      setChangeError(failure.message)
      setIntent(current => ({
        ...current,
        mode: !failure.status || failure.status >= 500 ? 'unknown' : failure.status === 409 ? 'conflict' : 'confirm',
      }))
    } finally { setBusy(false) }
  }

  async function reloadIntent() {
    setBusy(true)
    try {
      const result = await request(`/admin/users/${intent.user.id}`, { token })
      setIntent(current => ({ ...current, user: result.user, requestId: createClientMessageId(), mode: 'confirm' }))
      setChangeError('')
      reload()
    } catch (failure) {
      setChangeError(failure.message)
      onFailure(failure)
    } finally { setBusy(false) }
  }

  async function submitResetPassword(newPassword) {
    if (busy || !resetTarget) return
    setBusy(true)
    setResetError('')
    try {
      await request(`/admin/users/${resetTarget.id}/reset-password`, {
        token,
        method: 'POST',
        body: { newPassword },
      })
      setNotice(`Đã đặt lại mật khẩu và đăng xuất mọi phiên của @${resetTarget.username}.`)
      setResetTarget(null)
      onChanged()
    } catch (failure) {
      onFailure(failure)
      setResetError(failure.message)
    } finally { setBusy(false) }
  }

  async function submitRoleChange(nextRole, reason) {
    if (busy || !roleTarget) return
    setBusy(true)
    setRoleError('')
    try {
      const updated = await request(`/admin/users/${roleTarget.id}/role`, {
        token,
        method: 'POST',
        body: { role: nextRole, expectedVersion: roleTarget.version, reason },
      })
      setNotice(`Đã chuyển @${updated.username} thành ${updated.role === 'Admin' ? 'quản trị viên' : 'người dùng'}.`)
      setRoleTarget(null)
      onChanged()
    } catch (failure) {
      onFailure(failure)
      setRoleError(failure.message)
    } finally { setBusy(false) }
  }

  async function revokeSessions(user) {
    if (busy || !window.confirm(`Đăng xuất @${user.username} trên tất cả thiết bị? Người dùng sẽ phải đăng nhập lại.`)) return
    setBusy(true)
    setErrorBanner('')
    setNotice('')
    try {
      const result = await request(`/admin/users/${user.id}/revoke-sessions`, { token, method: 'POST' })
      setNotice(`Đã đăng xuất tất cả thiết bị của @${user.username} (${result.revokedConnections} kết nối đang mở).`)
      onChanged()
    } catch (failure) {
      onFailure(failure)
      setErrorBanner(failure.message)
    } finally { setBusy(false) }
  }

  function clearFilters() {
    setQuery('')
    setSearch('')
    applyFilter('all')
  }

  const rows = list.data?.items || []
  const hasActiveFilter = Boolean(search || quickFilter !== 'all')

  const feedback = (
    <>
      {notice && (
        <div className="aw-alert" role="status">
          <Icon name="check" />
          <span>{notice}</span>
          <button className="icon-btn" type="button" aria-label="Đóng thông báo" onClick={() => setNotice('')}>
            <Icon name="close" size="ico-sm" />
          </button>
        </div>
      )}
      {errorBanner && (
        <div className="aw-alert aw-alert--error" role="alert">
          <Icon name="info" />
          <span>{errorBanner}</span>
          <button className="icon-btn" type="button" aria-label="Đóng thông báo lỗi" onClick={() => setErrorBanner('')}>
            <Icon name="close" size="ico-sm" />
          </button>
        </div>
      )}
      {intent?.mode === 'unknown' && !modal && (
        <div className="aw-alert aw-alert--warning" role="status">
          <span>Cần kiểm tra kết quả với @{intent.user.username}.</span>
          <button className="aw-link" type="button" onClick={() => setModal(true)}>Kiểm tra kết quả</button>
        </div>
      )}
    </>
  )

  return (
    <div className="aw-accounts">
      {!selected && feedback}

      <div className="aw-card" aria-busy={list.loading}>
        <header className="aw-section-heading">
          <div>
            <h2>Danh sách tài khoản</h2>
          </div>
          <button className="aw-btn-xs" type="button" disabled={list.loading} onClick={reload}>
            Làm mới
          </button>
        </header>

        <div className="aw-toolbar aw-user-filters">
          <label className="aw-search">
            <Icon name="search" />
            <input
              aria-label="Tìm tài khoản"
              value={query}
              maxLength={100}
              onChange={event => setQuery(event.target.value)}
              placeholder="Tìm tên hoặc @username…"
            />
          </label>
          <select aria-label="Lọc tài khoản" value={quickFilter} onChange={event => applyFilter(event.target.value)}>
            {FILTER_PILLS.map(([key, label]) => (
              <option key={key} value={key}>{key === 'all' ? 'Tất cả tài khoản' : label}</option>
            ))}
          </select>
          <div className="aw-pills" role="group" aria-label="Lọc nhanh tài khoản">
            {FILTER_PILLS.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`aw-pill${quickFilter === key ? ' is-active' : ''}`}
                aria-pressed={quickFilter === key}
                onClick={() => applyFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <Feedback resource={list} onRetry={reload} />

        {list.data && (
          <>
            <div className="aw-list-caption">
              <span>{number(list.data.total)} tài khoản{hasActiveFilter ? ' phù hợp' : ''}</span>
              {hasActiveFilter ? (
                <button className="aw-link" type="button" onClick={clearFilters}>Xóa bộ lọc</button>
              ) : (
                <span>Tối đa 25 tài khoản mỗi trang</span>
              )}
            </div>

            <div className="aw-table-wrap">
              <table className="aw-accounts-table">
                <thead>
                  <tr>
                    <th>Người dùng</th>
                    <th>Vai trò</th>
                    <th>Trạng thái tài khoản</th>
                    <th>Hoạt động gần nhất</th>
                    <th className="aw-num">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(user => {
                    const manyConns = user.activeConnections >= 4
                    const failedLogins = user.failedLoginCount >= 5
                    return (
                      <tr
                        key={user.id}
                        data-user-id={user.id}
                        className={`is-clickable${selected === user.id ? ' is-selected' : ''}`}
                        onClick={() => onSelected(user.id)}
                      >
                        <td>
                          <div className="aw-identity">
                            <Avatar size="sm" person={{ id: user.id, name: user.displayName, online: user.isOnline }} />
                            <div>
                              <div className="aw-identity-name">
                                <strong className="aw-person-name">{user.displayName}</strong>
                                {manyConns && (
                                  <span className="aw-warn-badge">{user.activeConnections} kết nối</span>
                                )}
                                {failedLogins && (
                                  <span className="aw-warn-badge is-danger">Sai mật khẩu {user.failedLoginCount} lần</span>
                                )}
                              </div>
                              <small>@{user.username}</small>
                            </div>
                          </div>
                        </td>
                        <td>
                          {user.role === 'Admin'
                            ? <span className="aw-role is-admin">Quản trị viên</span>
                            : <span className="aw-user-role">Người dùng</span>}
                        </td>
                        <td>
                          <AccountState user={user} />
                        </td>
                        <td>
                          {user.isOnline ? (
                            <span className="aw-presence online">
                              Trực tuyến{user.activeConnections > 1 ? ` (${user.activeConnections})` : ''}
                            </span>
                          ) : (
                            <span className="aw-caption">{user.lastSeenAt ? time(user.lastSeenAt) : 'Chưa ghi nhận'}</span>
                          )}
                        </td>
                        <td className="aw-num">
                          <div className="aw-row-actions">
                            <button
                              className="aw-btn-xs"
                              type="button"
                              onClick={event => {
                                event.stopPropagation()
                                onSelected(user.id)
                              }}
                            >
                              Quản lý
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {!list.loading && !rows.length && (
                <Empty title="Không tìm thấy tài khoản">
                  Thử tên khác hoặc chọn "Tất cả" để xem toàn bộ danh sách.
                </Empty>
              )}
            </div>

            {(pages.length > 1 || list.data.nextCursor) && <Pager
              page={pages.length}
              loading={list.loading}
              hasNext={!!list.data.nextCursor}
              onPrevious={() => setPages(values => values.slice(0, -1))}
              onNext={() => setPages(values => [...values, list.data.nextCursor])}
            />}
          </>
        )}
      </div>

      <AccountDetail
        token={token}
        active={active && Boolean(selected)}
        revision={`${revision}:${refresh}`}
        onFailure={onFailure}
        resource={detail}
        selected={selected}
        busy={busy}
        onRetry={reload}
        onClose={onClose}
        feedback={feedback}
        currentUserId={currentUserId}
        onChange={prepare}
        onResetPassword={user => { setResetError(''); setResetTarget(user) }}
        onRoleChange={user => { setRoleError(''); setRoleTarget(user) }}
        onRevokeSessions={revokeSessions}
        onLogs={onLogs}
      />

      {modal && intent && (
        <AccountActionDialog
          intent={intent}
          busy={busy}
          error={changeError}
          onConfirm={confirm}
          onReload={reloadIntent}
          onReason={reason => setIntent(current => ({ ...current, reason, requestId: createClientMessageId() }))}
          onClose={() => { setModal(false); if (intent.mode !== 'unknown') setIntent(null) }}
        />
      )}

      {resetTarget && (
        <ResetPasswordDialog
          user={resetTarget}
          busy={busy}
          error={resetError}
          onSubmit={submitResetPassword}
          onClose={() => setResetTarget(null)}
        />
      )}

      {roleTarget && (
        <RoleDialog
          user={roleTarget}
          busy={busy}
          error={roleError}
          onSubmit={submitRoleChange}
          onClose={() => setRoleTarget(null)}
        />
      )}
    </div>
  )
}
