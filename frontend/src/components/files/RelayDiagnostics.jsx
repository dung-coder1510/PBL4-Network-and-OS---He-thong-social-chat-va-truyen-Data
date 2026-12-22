import { useEffect, useRef, useState } from 'react'
import { pickFileDestination } from '../../services/fileStorage.js'
import { measureRelayPath } from '../../services/fileRelayDiagnostics.js'
import { useFileTransfers } from '../../realtime/fileTransferContext.js'
import Icon from '../Icon.jsx'

export default function RelayDiagnostics({ token, connections }) {
  const active = useRef(null)
  const [status, setStatus] = useState('')
  const [result, setResult] = useState(null)
  const [busy, setBusy] = useState(false)
  const transfers = useFileTransfers()
  const transferring = transfers?.items.some(t => ['accepted', 'transferring'].includes(t.status))
  const supported = globalThis.isSecureContext && typeof globalThis.showSaveFilePicker === 'function'
  useEffect(() => () => {
    active.current?.abort()
    active.current = null
  }, [])

  async function measure() {
    if (active.current || transferring || !supported) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setResult(null)
    setStatus('Chọn nơi lưu tệp thử…')
    try {
      const target = await pickFileDestination('wiremess-speed-test-110mb.bin')
      const value = await measureRelayPath(token, target, controller.signal, setStatus, connections)
      if (controller.signal.aborted) return
      setResult(value)
      setStatus('Đã đo xong và lưu tệp thử 110 MB. SHA-256 khớp.')
    } catch (error) {
      if (active.current === controller)
        setStatus(error.name === 'AbortError' ? 'Đã dừng phép đo.' : error.status === 429
          ? 'Máy chủ đang bận hoặc đã đến giới hạn đo. Vui lòng thử lại sau một phút.' : error.message)
    } finally {
      if (active.current === controller) {
        active.current = null
        setBusy(false)
      }
    }
  }

  return <section className="settings-card prefs-diagnostics">
    <h2>Kiểm tra đường truyền HTTPS</h2>
    <p>Đo với {connections} yêu cầu{connections > 1 ? ' song song' : ''} mỗi chiều. Tải lên 110 MB, sau đó tải xuống và lưu tệp thử 110 MB.</p>
    <div className="prefs-actions">
      {busy ? <button className="btn btn--danger" type="button" onClick={() => active.current?.abort()}>Dừng đo</button>
        : <button className="btn" type="button" disabled={!supported || transferring} onClick={measure}>
          <Icon name="activity" />Đo đường truyền HTTPS
        </button>}
      {!supported && <p>Hãy mở bằng Chrome hoặc Edge trên HTTPS hoặc localhost để chọn nơi lưu.</p>}
      {transferring && !busy && <p>Hãy chờ các phiên truyền tệp kết thúc trước khi đo.</p>}
    </div>
    {status && <p role="status">{status}</p>}
    {result && <>
      <dl className="prefs-results">
        <div><dt>Tải lên</dt><dd>{result.uploadMBps.toFixed(2)} MB/s</dd><dt>{result.uploadSeconds.toFixed(1)} giây</dt></div>
        <div><dt>Tải xuống và ghi đĩa</dt><dd>{result.downloadMBps.toFixed(2)} MB/s</dd><dt>{result.downloadSeconds.toFixed(1)} giây</dt></div>
      </dl>
      <p>{new Date(result.measuredAt).toLocaleString('vi-VN')} · {result.connections} yêu cầu mỗi chiều</p>
    </>}
  </section>
}
