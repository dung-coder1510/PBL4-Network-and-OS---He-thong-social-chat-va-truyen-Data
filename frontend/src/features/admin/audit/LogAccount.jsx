export default function LogAccount({ id, username, onUser }) {
  const name = username ? '@' + username : id ? '#' + id : 'Hệ thống'
  return id ? (
    <button type="button" className="aw-link" onClick={() => onUser?.(id)}>{name}</button>
  ) : <span>{name}</span>
}
