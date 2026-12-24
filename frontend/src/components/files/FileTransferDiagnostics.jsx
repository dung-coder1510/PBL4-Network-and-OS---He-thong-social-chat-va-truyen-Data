import { formatTransferSize as size } from '../../utils/fileDetails.js'

const speed = value => value == null ? '—' : `${size(value)}/s`
const ms = value => value == null ? '—' : `${Math.round(value)} ms`
const duration = value => value < 1000 ? ms(value) : `${(value / 1000).toFixed(2).replace('.', ',')} giây`

function Metrics({ title, children }) {
  return <div className="transfer-metrics">
    {title && <h4>{title}</h4>}
    <dl>{children}</dl>
  </div>
}

function Metric({ label, children }) {
  return <div><dt>{label}</dt><dd>{children}</dd></div>
}

function WebRtcStats({ stats, sending, highSpeed }) {
  const mixed = new Set(stats.connections.map(item => item.route)).size > 1
  const hasWaits = stats.ackWaitMs != null || stats.bufferWaitMs != null
  const unit = highSpeed ? 'khối' : 'lô'
  return <>
    <table aria-label="Lưu lượng mạng trên từng kết nối WebRTC">
      <thead><tr><th>Kết nối</th><th>ICE</th><th>RTT</th><th>Tốc độ mạng</th></tr></thead>
      <tbody>{stats.connections.map((item, i) => <tr key={i}>
        <th scope="row">{i + 1}{mixed && <small>{item.route === 'turn' ? 'TURN'
          : item.route === 'direct' ? 'Trực tiếp' : 'Chưa rõ'}</small>}</th>
        <td>{item.protocol?.toUpperCase() || '—'}
          {item.relayProtocol && <small>TURN {item.relayProtocol.toUpperCase()}</small>}
        </td>
        <td>{ms(item.roundTripMs)}</td>
        <td>{speed(item.bytesPerSecond)}</td>
      </tr>)}</tbody>
    </table>
    {stats.maximumWindowBytes != null && <Metrics title="Điều khiển luồng">
      {stats.chunkBytes != null && <Metric label="Dữ liệu tối đa mỗi khung">{size(stats.chunkBytes)}</Metric>}
      {stats.windowBytes != null && <Metric label="Cửa sổ ACK">
        {size(stats.windowBytes)} | {stats.adaptive ? 'Tự điều chỉnh' : 'Cố định'}
      </Metric>}
      <Metric label="Cửa sổ ACK tối đa">{size(stats.maximumWindowBytes)}</Metric>
      {stats.inFlightBytes != null && <Metric label="Dữ liệu chờ xác nhận">{size(stats.inFlightBytes)}</Metric>}
      {stats.bufferedBytes != null && <Metric label="Bộ đệm gửi">{size(stats.bufferedBytes)}</Metric>}
      {stats.queuedBytes != null && <Metric label="Dữ liệu chờ ghi">{size(stats.queuedBytes)}</Metric>}
    </Metrics>}
    {(hasWaits || stats.receiverWriteMs != null) && <Metrics title="Thời gian xử lý">
      {stats.ackWaitMs != null && <Metric label="Chờ ACK tích lũy">{duration(stats.ackWaitMs)}</Metric>}
      {stats.bufferWaitMs != null && <Metric label="Chờ bộ đệm gửi tích lũy">{duration(stats.bufferWaitMs)}</Metric>}
      {stats.receiverWriteMs != null && <Metric label={sending ? `Ghi ${unit} trung bình gần đây` : `Ghi ${unit} gần nhất`}>
        {ms(stats.receiverWriteMs)}
      </Metric>}
    </Metrics>}
    {sending && stats.inFlightBytes != null && <p>Tiến độ tính theo ACK. Bảng trên đo lưu lượng mạng của từng kết nối.</p>}
  </>
}

function integrityLabel(transfer, active) {
  if (transfer.verifiedSha256Hex || transfer.savedLocally || transfer.status === 'completed') return 'Đã khớp'
  if (!active || transfer.localFailure) return 'Chưa xác minh'
  if (transfer.localPhase === 'saving') return 'Đã khớp'
  if (transfer.localPhase === 'verifying') return 'Đang xác minh'
  return transfer.sha256Hex ? 'Chờ đối chiếu' : 'Đang tính'
}

function HttpsStats({ transfer, sending, active }) {
  const stats = transfer.relayDiagnostics
  const { multipart, uploadedBytes, forwardedBytes, partBytes } = stats
  return <>
    <Metrics title={active ? 'Tốc độ truyền' : 'Tốc độ trung bình phiên'}>
      {uploadedBytes != null && <Metric label="Tải lên máy chủ">{speed(stats.uploadBytesPerSecond)}</Metric>}
      {!sending && <Metric label="Tải xuống máy này">{speed(stats.downloadBytesPerSecond)}</Metric>}
      <Metric label={multipart ? 'Theo xác nhận của bên nhận' : 'Máy chủ chuyển tiếp'}>{speed(stats.forwardBytesPerSecond)}</Metric>
    </Metrics>
    <Metrics title="Dung lượng">
      {uploadedBytes != null && <Metric label="Máy chủ đã nhận">{size(uploadedBytes)}</Metric>}
      <Metric label={multipart ? 'Bên nhận đã xác nhận' : 'Máy chủ đã chuyển tiếp'}>{size(forwardedBytes)}</Metric>
      {uploadedBytes != null && <Metric label={active ? 'Đang chờ xác nhận' : 'Chưa được xác nhận'}>
        {size(uploadedBytes - forwardedBytes)}
      </Metric>}
    </Metrics>
    <Metrics title={sending ? 'Phía gửi' : 'Phía nhận'}>
      {multipart && <>
        <Metric label="Kích thước mỗi phần">{(partBytes / 1_000_000).toFixed(2).replace('.', ',')} MB</Metric>
        <Metric label={sending ? 'Gửi mỗi phần trung bình' : 'Tải mỗi phần trung bình'}>{ms(stats.averagePartMs)}</Metric>
        <Metric label="Số lần thử lại">{stats.retries}</Metric>
      </>}
      <Metric label="SHA-256">{integrityLabel(transfer, active)}</Metric>
    </Metrics>
    {multipart && active && <p>Bên nhận có thể xác nhận từng phần trước khi ghi xong tệp.</p>}
  </>
}

export default function FileTransferDiagnostics({ transfer, sending, active }) {
  const relay = transfer.transport === 'https'
  if (relay ? !transfer.relayDiagnostics : !transfer.rtcDiagnostics?.connections?.length) return null
  return <details className={`transfer-stats ${relay ? 'file-https-diagnostics' : 'file-rtc-diagnostics'}`} aria-live="off">
    <summary>Thống kê {relay ? 'HTTPS' : 'WebRTC'}{!active && <small> | Số liệu cuối phiên</small>}</summary>
    {relay ? <HttpsStats transfer={transfer} sending={sending} active={active} />
      : <WebRtcStats stats={transfer.rtcDiagnostics} sending={sending} highSpeed={transfer.protocolVersion === 'file-v7'} />}
  </details>
}
