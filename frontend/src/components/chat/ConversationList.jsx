import Avatar from '../Avatar.jsx'
import Icon from '../Icon.jsx'
import MobileMenuButton from '../layout/MobileMenuButton.jsx'
import { latestConversationActivity } from '../../utils/chatState.js'

function formatActivityTime(value) {
  const date = new Date(value)
  const today = new Date()
  if (date.toDateString() === today.toDateString())
    return date.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
  return date.toLocaleDateString('vi-VN', {
    day: '2-digit', month: '2-digit',
    ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }),
  })
}

export default function ConversationList({ items, loading, error, query, onQueryChange, unreadOnly, onUnreadOnly,
  currentUserId, selectedId, onSelect, onCreate, onRefresh, onLoadMore, hasMore }) {
  const unread = items.filter(item => item.unreadCount > 0)
  const visible = unreadOnly ? unread : items
  return (
    <aside className="conv-list" aria-label="Cuộc trò chuyện">
      <div className="conv-list-header">
        <div className="conv-list-title">
          <div className="workspace-title"><MobileMenuButton /><h2>Trò chuyện</h2></div>
          <div className="thread-actions">
            <button className="icon-btn" type="button" onClick={onRefresh} disabled={loading} aria-label="Làm mới cuộc trò chuyện" title="Làm mới"><Icon name="refresh" size="ico-sm" /></button>
            <button className="icon-btn" type="button" onClick={onCreate} aria-label="Cuộc trò chuyện mới" title="Cuộc trò chuyện mới"><Icon name="edit" size="ico-sm" /></button>
          </div>
        </div>
        <label className="field-wrap"><Icon name="search" />
          <input value={query} onChange={e => onQueryChange(e.target.value)} maxLength={100}
            placeholder="Tìm cuộc trò chuyện…" aria-label="Tìm cuộc trò chuyện" />
        </label>
        <div className="conv-filters" role="group" aria-label="Lọc cuộc trò chuyện">
          <button type="button" aria-pressed={!unreadOnly} onClick={() => onUnreadOnly(false)}>Tất cả</button>
          <button type="button" aria-pressed={unreadOnly} onClick={() => onUnreadOnly(true)}>
            Chưa đọc{unread.length > 0 && <span>{unread.length}{hasMore ? '+' : ''}</span>}
          </button>
        </div>
      </div>
      <div className="conv-items" aria-busy={loading}>
        {error && <div className="conversation-feedback" role="alert"><p>{error}</p><button className="btn" onClick={onRefresh}>Thử lại</button></div>}
        {visible.map(item => {
          const activity = latestConversationActivity(item)
          const activityAt = activity?.createdAt || item.createdAt
          const preview = item.peer.isDisabled ? 'Tài khoản không khả dụng'
            : activity ? `${activity.senderId === currentUserId ? 'Bạn: ' : ''}${activity.fileName ? '[Tệp] ' + activity.fileName : activity.content}`
            : 'Chưa có tin nhắn'
          return (
          <button className={`conv-item${selectedId === item.id ? ' selected' : ''}${item.unreadCount > 0 ? ' has-unread' : ''}`} type="button"
            key={item.id} onClick={() => onSelect(item.id)} aria-current={selectedId === item.id ? 'true' : undefined}
            aria-label={`Mở cuộc trò chuyện với ${item.peer.displayName}`}>
            <Avatar person={{ avatarPath: item.peer.avatarPath, id: item.peer.id, name: item.peer.displayName, online: item.peer.isOnline }} />
            <span className="conv-body">
              <span className="conv-row1"><span className="conv-name">{item.peer.displayName}</span>
                <time className="conv-time" dateTime={activityAt}>{formatActivityTime(activityAt)}</time>
              </span>
              <span className="conv-row2">
                <span className="conv-preview">{preview}</span>
                {item.unreadCount > 0 && <span className="unread-badge" aria-label={`${item.unreadCount} tin chưa đọc`}>
                  {item.unreadCount > 99 ? '99+' : item.unreadCount}
                </span>}
              </span>
            </span>
          </button>
          )
        })}
        {loading && <p className="conversation-feedback" role="status">Đang tải cuộc trò chuyện…</p>}
        {!loading && !error && unreadOnly && !hasMore && !visible.length && (
          <p className="conversation-feedback">Không có cuộc trò chuyện chưa đọc.</p>
        )}
        {!loading && !error && !unreadOnly && !items.length && (
          <div className="conversation-feedback">
            <p>{query.trim() ? 'Không tìm thấy cuộc trò chuyện phù hợp.' : 'Bạn chưa có cuộc trò chuyện nào.'}</p>
            <button className="btn btn--primary" type="button" onClick={onCreate}>Bắt đầu trò chuyện</button>
          </div>
        )}
        {hasMore && !error && !unreadOnly && <button className="btn conversation-more" type="button" onClick={onLoadMore} disabled={loading}>Xem thêm</button>}
      </div>
    </aside>
  )
}
