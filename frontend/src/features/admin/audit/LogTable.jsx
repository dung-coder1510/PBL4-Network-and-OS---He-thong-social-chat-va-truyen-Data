import LogAccount from './LogAccount.jsx'
import Icon from '../../../components/Icon.jsx'
import { actionIcon, actionName, parseDate, timeShort } from '../format.js'

const dayFormat = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric',
})

function LogRow({ item, onUser }) {
  const [icon, tone] = actionIcon(item.action)
  const date = parseDate(item.createdAt)
  return (
    <tr className={tone}>
      <td>
        <div className="aw-log-action">
          <span className="aw-audit-marker" aria-hidden="true"><Icon name={icon} /></span>
          {actionName(item.action)}
        </div>
      </td>
      <td className="aw-log-target">
        <LogAccount id={item.targetUserId} username={item.targetUsername} onUser={onUser} />
      </td>
      <td className="aw-log-actor">
        <span className="aw-log-by">Bởi </span>
        <LogAccount id={item.adminUserId} username={item.adminUsername} onUser={onUser} />
      </td>
      <td>
        {date ? (
          <time dateTime={date.toISOString()}>
            <span>{timeShort(date)}</span>
            <span>{dayFormat.format(date)}</span>
          </time>
        ) : '—'}
      </td>
    </tr>
  )
}

export default function LogTable({ items, onUser }) {
  return (
    <div className="aw-table-wrap">
      <table aria-label="Nhật ký gần đây">
        <thead>
          <tr>
            <th scope="col">Thao tác</th>
            <th scope="col">Đối tượng</th>
            <th scope="col">Người thực hiện</th>
            <th scope="col">Thời gian</th>
          </tr>
        </thead>
        <tbody>
          {items.map(item => <LogRow key={item.id} item={item} onUser={onUser} />)}
        </tbody>
      </table>
    </div>
  )
}
