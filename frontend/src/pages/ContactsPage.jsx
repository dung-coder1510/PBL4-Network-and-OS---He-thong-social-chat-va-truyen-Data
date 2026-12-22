import { useEffect, useMemo, useRef, useState } from 'react'
import Avatar from '../components/Avatar.jsx'
import ActionMenu from '../components/ActionMenu.jsx'
import MobileMenuButton from '../components/layout/MobileMenuButton.jsx'
import '../styles/contacts.css'
import Icon from '../components/Icon.jsx'
import AddContactDialog from '../components/contacts/AddContactDialog.jsx'
import { contactsApi } from '../services/contactsApi.js'
import { conversationsApi } from '../services/conversationsApi.js'
import { listenForPresence } from '../services/chatConnection.js'
import { useChatRealtime } from '../realtime/chatRealtimeContext.js'

function activityLabel(user) {
  if (user.isOnline) return 'Đang hoạt động'
  if (!user.lastSeenAt) return 'Ngoại tuyến'
  const seen = new Date(user.lastSeenAt)
  const minutes = Math.max(0, Math.floor((Date.now() - seen.getTime()) / 60000))
  if (minutes < 1) return 'Vừa hoạt động'
  if (minutes < 60) return `Hoạt động ${minutes} phút trước`
  if (minutes < 1440) return `Hoạt động ${Math.floor(minutes / 60)} giờ trước`
  return `Hoạt động ngày ${seen.toLocaleDateString('vi-VN')}`
}

export default function ContactsPage({ token, onSessionExpired, onOpenConversation }) {
  const { connection, subscribeSync } = useChatRealtime()
  const [contacts, setContacts] = useState([])
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [revision, setRevision] = useState(0)
  useEffect(() => subscribeSync(() => setRevision(value => value + 1)), [subscribeSync])
  const [error, setError] = useState('')
  const [showAdd, setShowAdd] = useState(false)
  const [action, setAction] = useState(null)
  const [actionError, setActionError] = useState('')
  const dialog = useRef(null)
  useEffect(() => {
    if (!action) return
    const element = dialog.current
    element.showModal()
    if (action.mode === 'edit') element.querySelector('input').select()
    return () => element.close()
  }, [action])

  function showAction(contact, mode) {
    setAlias(contact.alias || '')
    setActionError('')
    setAction({ contact, mode })
  }
  const [alias, setAlias] = useState('')
  const [busyId, setBusyId] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    contactsApi.list(token, controller.signal).then(items => {
      if (controller.signal.aborted) return
      setContacts(items)
      setError('')
    }).catch(failure => {
      if (controller.signal.aborted) return
      if (failure.status === 401) onSessionExpired()
      else setError(failure.message)
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })
    return () => controller.abort()
  }, [token, onSessionExpired, revision])

  useEffect(() => {
    if (!connection) return undefined
    const removePresence = listenForPresence(connection, presence => {
      setContacts(current => current.map(contact => contact.user.id === presence.userId
        ? { ...contact, user: { ...contact.user, ...presence } } : contact))
    })
    return removePresence
  }, [connection])

  const filtered = useMemo(() => contacts.filter(contact => {
    const term = query.trim().toLowerCase()
    const matchesQuery = term.startsWith('@')
      ? contact.user.username.toLowerCase().includes(term.slice(1))
      : [contact.alias, contact.user.displayName, contact.user.username]
        .some(value => value?.toLowerCase().includes(term))
    const matchesFilter = filter === 'all' ||
      (filter === 'online' && contact.user.isOnline) ||
      (filter === 'offline' && !contact.user.isOnline)
    return matchesQuery && matchesFilter
  }), [contacts, filter, query])
  const existingIds = useMemo(() => new Set(contacts.map(contact => contact.user.id)), [contacts])

  async function openConversation(contact) {
    setBusyId(contact.user.id)
    setError('')
    try {
      const conversation = await conversationsApi.create(token, contact.user.id)
      onOpenConversation(conversation.id)
    } catch (failure) {
      if (failure.status === 401) onSessionExpired()
      else setError(failure.message)
    } finally {
      setBusyId(null)
    }
  }

  async function submitAction(event) {
    event.preventDefault()
    if (busyId !== null) return
    const id = action.contact.user.id
    setBusyId(id)
    setActionError('')
    try {
      if (action.mode === 'edit') {
        const updated = await contactsApi.update(token, id, alias.trim())
        setContacts(current => current.map(item => item.user.id === id ? updated : item))
      } else {
        await contactsApi.remove(token, id)
        setContacts(current => current.filter(item => item.user.id !== id))
      }
      setAction(null)
      setError('')
    } catch (failure) {
      if (failure.status === 401) onSessionExpired()
      else setActionError(failure.message)
    } finally {
      setBusyId(null)
    }
  }

  const onlineCount = contacts.filter(contact => contact.user.isOnline).length
  return (
    <div className="page contacts-page">
      <div className="page-header">
        <div className="workspace-title"><MobileMenuButton /><h1>Danh bạ</h1></div>
        <button className="btn btn--primary" type="button" onClick={() => setShowAdd(true)}>
          <Icon name="plus" size="ico-sm" />Thêm liên hệ
        </button>
      </div>
      <div className="page-toolbar">
        <div className="tabs" role="group" aria-label="Lọc liên hệ">
          <button className={`tab${filter === 'all' ? ' active' : ''}`} type="button"
            aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>Tất cả <span className="tab-count">{contacts.length}</span></button>
          <button className={`tab${filter === 'online' ? ' active' : ''}`} type="button"
            aria-pressed={filter === 'online'} onClick={() => setFilter('online')}>Trực tuyến <span className="tab-count">{onlineCount}</span></button>
          <button className={`tab${filter === 'offline' ? ' active' : ''}`} type="button"
            aria-pressed={filter === 'offline'} onClick={() => setFilter('offline')}>Ngoại tuyến <span className="tab-count">{contacts.length - onlineCount}</span></button>
        </div>
        <label className="field-wrap contact-search"><Icon name="search" />
          <input value={query} onChange={event => setQuery(event.target.value)}
            placeholder="Tìm theo tên, @username…" aria-label="Tìm liên hệ" />
        </label>
      </div>
      {error && <p className="conversation-feedback" role="alert">{error}</p>}
      <div className="contact-list-wrap" aria-busy={loading}>
        {loading && <p className="conversation-feedback" role="status">Đang tải danh bạ…</p>}
        {!loading && filtered.map(contact => {
          const { user } = contact
          return <div className="contact-list-item" key={user.id}>
            <div className="contact-info-col">
              <Avatar person={{ avatarPath: user.avatarPath, id: user.id, name: user.displayName, online: user.isOnline }} />
              <div className="contact-meta">
                <span className="contact-name" title={contact.alias || user.displayName}>{contact.alias || user.displayName}</span>
                <div className="contact-subline">
                  <span className="contact-uname" title={user.displayName}>@{user.username}</span>
                  <span className={`contact-status-pill${user.isOnline ? ' online' : ''}`}>{activityLabel(user)}</span>
                </div>
              </div>
            </div>
            <div className="contact-actions-col">
              <button className="btn contact-message" type="button" aria-label={`Nhắn tin với ${user.displayName}`}
                onClick={() => openConversation(contact)} disabled={busyId !== null}>
                <Icon name="chat" size="ico-sm" /><span>Nhắn tin</span>
              </button>
              <ActionMenu label={`Tùy chọn của @${user.username}`} icon="more" disabled={busyId !== null}>
                <button type="button" onClick={() => showAction(contact, 'edit')}>Đổi tên</button>
                <button type="button" className="danger" onClick={() => showAction(contact, 'delete')}>Xóa liên hệ</button>
              </ActionMenu>
            </div>
          </div>
        })}
        {!loading && !filtered.length && <div className="empty"><Icon name="users" />
          <p>{contacts.length ? 'Không tìm thấy liên hệ phù hợp.' : 'Bạn chưa có liên hệ nào.'}</p>
        </div>}
      </div>
      {action && <dialog ref={dialog} className="new-conversation-dialog contact-dialog"
        aria-labelledby="contact-action-title" onCancel={event => {
          event.preventDefault()
          if (busyId === null) setAction(null)
        }}>
        <form onSubmit={submitAction}>
          <h2 id="contact-action-title">{action.mode === 'edit' ? 'Đổi tên gợi nhớ' : 'Xóa liên hệ?'}</h2>
          <p>{action.contact.user.displayName} (@{action.contact.user.username})</p>
          {action.mode === 'edit' ? <label className="form-field">
            <span>Tên gợi nhớ</span>
            <input value={alias} onChange={event => setAlias(event.target.value)} maxLength={100}
              placeholder="Để trống để dùng tên gốc" disabled={busyId !== null} />
          </label> : <p>Người này sẽ được xóa khỏi danh bạ của bạn. Lịch sử trò chuyện vẫn được giữ lại.</p>}
          {actionError && <p className="form-error" role="alert">{actionError}</p>}
          <footer className="new-conversation-actions">
            <button className="btn" type="button" disabled={busyId !== null} onClick={() => setAction(null)}>Hủy</button>
            <button className={`btn ${action.mode === 'edit' ? 'btn--primary' : 'btn--danger'}`} disabled={busyId !== null}>
              {action.mode === 'edit' ? 'Lưu' : 'Xóa'}
            </button>
          </footer>
        </form>
      </dialog>}
      {showAdd && <AddContactDialog token={token}
        existingIds={existingIds}
        onClose={() => setShowAdd(false)} onSessionExpired={onSessionExpired}
        onAdded={contact => {
          setContacts(current => [contact, ...current.filter(item => item.user.id !== contact.user.id)])
          setQuery('')
          setFilter('all')
          setShowAdd(false)
        }} />}
    </div>
  )
}
