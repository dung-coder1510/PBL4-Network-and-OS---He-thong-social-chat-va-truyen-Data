import Icon from '../../../components/Icon.jsx'
import { Empty } from '../AdminUi.jsx'
import { bytes, fileStatus, time, transportName } from '../format.js'

function Person({ id, username, onNavigate }) {
  const label = username ? '@' + username : '#' + id
  return (
    <button type="button" className="aw-link aw-person-name" title={label}
      onClick={() => onNavigate({ section: 'users', userId: id })}>{label}</button>
  )
}

export default function RecentTransfers({ files, events, onNavigate, onOpen }) {
  const latest = new Map(events.map(event => [event.transferId, event.bytes]))
  return (
    <section className="aw-card aw-recent" aria-label="Phiên truyền gần nhất">
      <header className="aw-section-heading">
        <div className="aw-history-title">
          <h2>Phiên truyền gần nhất</h2>
          <span>Mọi thời điểm</span>
        </div>
        <button type="button" className="aw-link" onClick={() => onNavigate({ section: 'transfers', transferFilter: 'all' })}>
          Xem tất cả <Icon name="arrow_up_right" size="ico-sm" />
        </button>
      </header>
      {!files.length ? <Empty icon="file" title="Chưa có phiên truyền tệp" /> : (
        <div className="aw-table-wrap">
          <table>
            <thead>
              <tr><th>Tệp</th><th>Người gửi → Người nhận</th><th>Phương thức</th><th>Trạng thái</th><th>Thời gian bắt đầu</th></tr>
            </thead>
            <tbody>
              {files.slice(0, 6).map(file => {
                const title = file.fileName || 'Tệp #' + file.id
                const sent = latest.get(file.id)
                const progress = file.status === 'transferring' && sent != null && file.fileSizeBytes > 0
                  ? Math.min(100, Math.round(sent / file.fileSizeBytes * 100)) : null
                return (
                  <tr key={file.id}>
                    <td>
                      <button className="aw-file-link" type="button" title={title} onClick={() => onOpen(file.id)}>
                        <Icon name="file" />
                        <span><strong>{title}</strong><small>{bytes(file.fileSizeBytes)}</small></span>
                      </button>
                    </td>
                    <td>
                      <div className="aw-transfer-peers">
                        <Person id={file.senderId} username={file.senderUsername} onNavigate={onNavigate} />
                        <span aria-hidden="true">→</span>
                        <Person id={file.receiverId} username={file.receiverUsername} onNavigate={onNavigate} />
                      </div>
                    </td>
                    <td>{transportName(file.transport) || 'Chưa xác định'}</td>
                    <td>
                      <span className={'aw-state aw-file-state--' + file.status}>
                        <i aria-hidden="true" />{fileStatus(file.status)}
                        {progress != null && ' ' + progress + '%'}
                      </span>
                    </td>
                    <td><time dateTime={file.createdAt}>{time(file.createdAt)}</time></td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
