import Avatar from '../../../components/Avatar.jsx'
import Icon from '../../../components/Icon.jsx'
import { AccountState, Feedback, Freshness, SlideOver } from '../AdminUi.jsx'
import { actionName, time } from '../format.js'
import { useAdminQuery, useElapsed } from '../useAdminQuery.js'

export default function AccountDetail({
  token,
  active,
  revision,
  onFailure,
  resource,
  selected,
  busy,
  onRetry,
  onClose,
  onChange,
  onResetPassword,
  onRoleChange,
  onRevokeSessions,
  onLogs,
  currentUserId,
  feedback,
}) {
  const connections = useAdminQuery(selected ? `/admin/users/${selected}/connections` : null, {
    token,
    active,
    revision,
    onFailure,
    interval: 5000,
  })
  const age = useElapsed(connections.receivedAt, active)
  const snapshot = connections.data?.userId === selected ? connections.data : null
  const detail = resource.data?.user.id === selected ? resource.data : null
  const user = detail?.user
  const isSelf = user != null && String(user.id) === String(currentUserId)

  return (
    <SlideOver
      open={Boolean(selected)}
      feedback={feedback}
      title="Chi tiết tài khoản"
      subtitle={user ? `@${user.username}` : 'Đang tải thông tin…'}
      onClose={onClose}
    >
      <Feedback resource={resource} onRetry={onRetry} />

      {user && (
        <>
          <div className="aw-profile">
            <Avatar size="lg" person={{ id: user.id, name: user.displayName, online: user.isOnline }} />
            <h3>{user.displayName}</h3>
            <p>@{user.username}</p>
            <div className="aw-profile-badges">
              <span className={`aw-role ${user.role === 'Admin' ? 'is-admin' : ''}`}>{user.role === 'Admin' ? 'Quản trị viên' : 'Người dùng'}</span>
              <AccountState user={user} />
            </div>
          </div>

          <dl className="aw-facts">
            <div>
              <dt>Hiện diện</dt>
              <dd>
                <span className={`aw-presence ${user.isOnline ? 'online' : ''}`}>
                  {user.isOnline ? 'Đang trực tuyến' : 'Ngoại tuyến'}
                </span>
              </dd>
            </div>
            <div><dt>Ngày tạo</dt><dd>{time(user.createdAt)}</dd></div>
            <div><dt>Đăng nhập gần nhất</dt><dd>{time(user.lastLoginAt)}</dd></div>
            <div><dt>Truy cập gần nhất</dt><dd>{user.isOnline ? 'Trực tuyến' : time(user.lastSeenAt)}</dd></div>
            <div>
              <dt>Nhập sai mật khẩu</dt>
              <dd className={user.failedLoginCount >= 5 ? 'aw-error' : ''}>
                {user.failedLoginCount > 0
                  ? `${user.failedLoginCount} lần (${time(user.lastFailedLoginAt)})`
                  : '0 lần'}
              </dd>
            </div>
          </dl>

          <section className="aw-profile-connections" aria-label="Kết nối hiện tại">
            <div className="aw-detail-section-heading">
              <h3>Kết nối SignalR</h3>
              {snapshot && <span className="aw-count">{snapshot.total}</span>}
            </div>
            <Feedback resource={{ ...connections, data: snapshot }} />
            {snapshot && (
              <>
                <Freshness seconds={age} />
                {snapshot.connections.length ? (
                  <ul>
                    {snapshot.connections.map(link => (
                      <li key={link.id}>
                        <code title={link.id}>{link.id.slice(0, 14)}…</code>
                        <dl>
                          <div><dt>Mở lúc</dt><dd>{time(link.connectedAt)}</dd></div>
                          <div><dt>Heartbeat</dt><dd>{time(link.lastHeartbeatAt)}</dd></div>
                        </dl>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="aw-caption" style={{ marginTop: 8 }}>Chưa có kết nối SignalR đang mở.</p>
                )}
              </>
            )}
          </section>

          <section className="aw-recent-history">
            <h3>Xử lý gần đây</h3>
            {detail.recentLogs.length ? (
              <ol>
                {detail.recentLogs.map(log => (
                  <li key={log.id}>
                    <strong>{actionName(log.action)} bởi @{log.adminUsername}</strong>
                    <time>{time(log.createdAt)}</time>
                    {log.detail && <p className="aw-caption">{log.detail}</p>}
                    <p>{log.reason}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="aw-caption">Chưa có thao tác quản trị nào.</p>
            )}
            <button
              className="aw-link"
              type="button"
              onClick={() => onLogs(user)}
            >
              Xem nhật ký của tài khoản
            </button>
          </section>

          {isSelf ? (
            <p className="aw-caption aw-self-note">Đây là tài khoản bạn đang dùng. Bạn không thể tự đổi quyền hoặc thu hồi phiên tại đây.</p>
          ) : (
            <section className="aw-account-access" aria-label="Quản lý quyền truy cập">
              <h3>Quản lý quyền truy cập</h3>
              <div className="aw-detail-actions">
                <div className="aw-detail-actions-row">
                  {user.role === 'User' && (
                    <button className="btn" type="button" disabled={busy || resource.loading}
                      onClick={() => onResetPassword(user)}>
                      Đặt lại mật khẩu
                    </button>
                  )}
                  <button className="btn" type="button" disabled={busy || resource.loading}
                    onClick={() => onRevokeSessions(user)}>
                    Đăng xuất mọi nơi
                  </button>
                </div>
                <details className="aw-advanced-access">
                  <summary>Quyền nâng cao</summary>
                  <button className="btn" type="button" disabled={busy || resource.loading}
                    onClick={() => onRoleChange(user)}>
                    <Icon name="shield" size="ico-sm" />
                    {user.role === 'Admin' ? 'Chuyển thành người dùng' : 'Cấp quyền quản trị'}
                  </button>
                </details>
                {user.role === 'User' && (
                  <div className="aw-account-restriction">
                    <button className={`btn ${user.isDisabled ? 'btn--primary' : 'aw-outline-danger'}`}
                      type="button" disabled={busy || resource.loading}
                      onClick={() => onChange(user, !user.isDisabled)}>
                      <Icon name={user.isDisabled ? 'unlock' : 'lock'} size="ico-sm" />
                      {user.isDisabled ? 'Mở khóa tài khoản' : 'Khóa tài khoản'}
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}
        </>
      )}
    </SlideOver>
  )
}
