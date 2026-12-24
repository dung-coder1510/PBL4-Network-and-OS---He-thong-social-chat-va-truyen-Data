using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using PBL4.Contracts;
using PBL4.Data;
using PBL4.Models;
using PBL4.Realtime;

namespace PBL4.Services;

public sealed record TransferMemorySnapshot(
    long HttpsCurrentBytes,
    long HttpsPeakBytes,
    long HttpsMultipartBytes,
    int HttpsMultipartParts,
    long HttpsMultipartCapBytes,
    long HttpsStreamAllocatedBytes,
    long HttpsStreamInFlightBytes,
    int HttpsActiveSessions,
    int HttpsTransferringSessions,
    int MaxLiveRelays,
    int WebRtcDirectSessions,
    int WebRtcTurnSessions);

public sealed partial class FileTransferService(IServiceScopeFactory scopes,
    IHubContext<ChatHub, IChatClient> hub, PresenceTracker presence, MonitoringService monitoring,
    SystemSettingsService? settings = null)
{
    public const long MaximumFileBytes = 10L * 1024 * 1024 * 1024;
    public const long LegacyMaximumFileBytes = 100L * 1024 * 1024;
    public const int MaximumFileChannels = 8;
    public const int MaximumParallelFileConnections = 4;
    private const int ParallelConnectionCount = 2;
    private const string DeferredHashProtocol = "file-v4";
    private const string MultichannelProtocol = "file-v5";
    private const string ParallelConnectionsProtocol = "file-v6";
    private const string HighSpeedProtocol = "file-v7";

    private int EffectiveMaxLiveRelays => settings?.Current.MaxLiveRelays ?? MaximumLiveRelays;
    private bool IsHttpsRelayEnabled => settings?.Current.AllowHttpsRelay ?? true;

    private static bool IsDeferredCapableProtocol(string protocol) => protocol is
        DeferredHashProtocol or MultichannelProtocol or ParallelConnectionsProtocol or HighSpeedProtocol;

    private static bool IsLargeCapableProtocol(string protocol) => protocol is
        "file-v3" or DeferredHashProtocol or MultichannelProtocol or ParallelConnectionsProtocol or HighSpeedProtocol;

    private static string FormatWebRtcProtocol(string protocol, int connections, int channels) =>
        $"{protocol}:{Math.Max(1, connections)}c/{Math.Max(1, channels)}s";

    private static string FormatRelayProtocol(bool multipart, int connections) =>
        $"{(multipart ? "https-multipart" : "https-stream")}:{Math.Max(1, connections)}c";
    private readonly SemaphoreSlim gate = new(1, 1);
    private readonly Dictionary<long, EndpointPair> active = [];
    private long peakHttpsTransferBytes;

    private void RecordHttpsTransferPeak(long currentBytes)
    {
        long existing;
        while (currentBytes > (existing = Interlocked.Read(ref peakHttpsTransferBytes)))
        {
            if (Interlocked.CompareExchange(ref peakHttpsTransferBytes, currentBytes, existing) == existing)
                break;
        }
    }

    private sealed class EndpointPair(int senderId, int receiverId, string senderConnection)
    {
        public int SenderId { get; } = senderId;
        public int ReceiverId { get; } = receiverId;
        public string Sender { get; } = senderConnection;
        public string? Receiver { get; set; }
        public string? SenderSession { get; init; }
        public string? ReceiverSession { get; set; }
        public RelaySession? Relay { get; set; }
        public bool AllowTurn { get; set; }
        public string[] SupportedProtocols { get; init; } = ["file-v1"];
        public string ProtocolVersion { get; set; } = "file-v1";
        public int RequestedChannelCount { get; init; } = 1;
        public int ChannelCount { get; set; } = 1;
        public DateTime Deadline { get; set; } = DateTime.UtcNow.AddSeconds(60);
        public ConnectionSignals[] Signals { get; set; } = [];
        public DateTime LastSenderReport { get; set; }
        public DateTime LastReceiverReport { get; set; }
        public string? SenderStage { get; set; }
        public string? ReceiverStage { get; set; }
        public long Size { get; set; }
        public long SenderBytes { get; set; }
        public long ReceiverBytes { get; set; }
        public string? ReportedTransport { get; set; }
        public bool? FallbackBySender { get; set; }
        public HashSet<(bool Sender, string Stage)> RtcReports { get; } = [];
    }

    private sealed class ConnectionSignals
    {
        public bool Offered { get; set; }
        public bool Answered { get; set; }
        public int SenderCandidates { get; set; }
        public int ReceiverCandidates { get; set; }
    }

    // Database chưa chạy migration vẫn nhận/gửi được bằng các phiên bản cũ.
    public static async Task<bool> SupportsDeferredHashAsync(AppDbContext db, CancellationToken ct = default)
        => await db.Database.SqlQueryRaw<int>(
            "SELECT ISNULL(COLUMNPROPERTY(OBJECT_ID(N'dbo.FileTransfers'), N'Sha256', 'AllowsNull'), 0) AS [Value]")
            .SingleAsync(ct) == 1;

    public Task<FileTransferDto> OfferAsync(int userId, string connectionId, OfferFileDto request, string? sessionId = null) =>
        CreateOfferAsync(userId, connectionId, request, sessionId, false);

    private async Task<FileTransferDto> CreateOfferAsync(int userId, string connectionId, OfferFileDto request,
        string? sessionId, bool relay)
    {
        if (relay && !IsHttpsRelayEnabled)
            throw new FileRelayException(403, "HTTPS Relay hiện đang tạm tắt bởi quản trị viên.");
        if (!long.TryParse(request.ConversationId, NumberStyles.None, CultureInfo.InvariantCulture,
                out var conversationId) || conversationId <= 0 || request.ClientTransferId == Guid.Empty ||
            request.FileSizeBytes is < 0 or > MaximumFileBytes ||
            string.IsNullOrWhiteSpace(request.FileName) || request.FileName.Length > 255 ||
            request.FileName.Any(character => char.IsControl(character) || character is '/' or '\\'))
            throw new HubException("Thông tin tệp không hợp lệ (tối đa 10737.4 MB).");
        if (request.RequestedChannelCount is < 1 or > MaximumFileChannels ||
            request.SupportedProtocols is { Length: > 6 } || request.SupportedProtocols?.Any(protocol =>
                protocol is not ("file-v1" or "file-v2" or "file-v3" or DeferredHashProtocol or
                    MultichannelProtocol or ParallelConnectionsProtocol or HighSpeedProtocol)) == true)
            throw new HubException("Giao thức hoặc số kênh truyền file không hợp lệ.");
        if (request.RelayMode is not null && (!relay || request.RelayMode != "multipart"))
            throw new HubException("Chế độ chuyển tiếp tệp không hợp lệ.");
        if (request.RelayMode == "multipart" && request.RelayConnectionCount is not (1 or 2 or 4))
            throw new HubException("Chế độ đa phần cần 1, 2 hoặc 4 kết nối.");
        var protocols = request.SupportedProtocols is { Length: > 0 }
            ? request.SupportedProtocols.Distinct().ToArray() : ["file-v1"];
        var offersParallelConnections = protocols.Contains(ParallelConnectionsProtocol);
        var offersHighSpeed = protocols.Contains(HighSpeedProtocol);
        if (offersParallelConnections && request.RequestedChannelCount != ParallelConnectionCount)
            throw new HubException("Chế độ hai kết nối cần đúng hai kênh.");
        if (offersHighSpeed && !offersParallelConnections && !protocols.Contains(MultichannelProtocol) &&
            request.RequestedChannelCount is not (1 or 2 or MaximumParallelFileConnections))
            throw new HubException("Giao thức file-v7 cần 1, 2 hoặc 4 kết nối.");
        if (request.RequestedChannelCount > 1 && !offersParallelConnections &&
            !protocols.Contains(MultichannelProtocol) && !offersHighSpeed)
            throw new HubException("Truyền từ 2 đến 8 kênh cần giao thức đa kênh.");
        var multipartRelay = relay && request.RelayMode == "multipart";
        var deferredHash = (!relay && request.Sha256Hex is null &&
            protocols.All(IsDeferredCapableProtocol)) ||
            (multipartRelay && request.Sha256Hex is null);
        if (protocols.Contains(DeferredHashProtocol) && (!deferredHash || request.FileSizeBytes <= LegacyMaximumFileBytes))
            throw new HubException("Lời mời file-v4 chỉ dùng cho tệp lớn và chốt SHA-256 trong lúc truyền.");
        if (!relay && request.FileSizeBytes > LegacyMaximumFileBytes && !protocols.Any(IsLargeCapableProtocol))
            throw new HubException("Tệp trên 104.9 MB cần phiên bản truyền theo luồng mới ở cả hai máy.");
        var hash = deferredHash ? null : ParseHash(request.Sha256Hex);
        await gate.WaitAsync();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var conversation = await db.DirectConversations.AsNoTracking()
                .SingleOrDefaultAsync(item => item.Id == conversationId &&
                    (item.UserAID == userId || item.UserBID == userId));
            if (conversation is null) throw new HubException("Không tìm thấy cuộc trò chuyện.");
            var receiverId = conversation.UserAID == userId ? conversation.UserBID : conversation.UserAID;
            if (!await db.Users.AnyAsync(item => item.Id == receiverId && !item.IsDisabled))
                throw new HubException("Người nhận không khả dụng.");
            var existing = await db.FileTransfers.SingleOrDefaultAsync(item =>
                item.SenderId == userId && item.ClientTransferId == request.ClientTransferId);
            if (existing is not null)
            {
                if (existing.ConversationId != conversationId || existing.FileName != request.FileName ||
                    existing.FileSizeBytes != request.FileSizeBytes ||
                    (hash is not null && (existing.Sha256 is null || !existing.Sha256.SequenceEqual(hash))))
                    throw new HubException("Mã truyền tệp đã được dùng cho tệp khác.");
                return ToDto(existing, receiverId, active.GetValueOrDefault(existing.Id));
            }
            if (!relay && presence.GetValidConnectionIds([receiverId]).Count == 0)
                throw new HubException("Người nhận cần mở ứng dụng để nhận tệp.");
            if (active.Count >= 1000 || active.Values.Count(item =>
                    item.SenderId == userId || item.ReceiverId == userId) >= 2 ||
                active.Values.Count(item => item.SenderId == receiverId || item.ReceiverId == receiverId) >= 2)
                throw new HubException("Tối đa 2 phiên truyền đang chờ hoặc đang chạy mỗi tài khoản.");
            if (deferredHash && !await SupportsDeferredHashAsync(db))
                throw new HubException("Database chưa hỗ trợ chốt SHA-256 trong lúc truyền. Vui lòng tải lại trang.");
            var offerConnections = protocols[0] is ParallelConnectionsProtocol or HighSpeedProtocol
                ? request.RequestedChannelCount : 1;
            var transfer = new FileTransfer
            {
                ConversationId = conversationId, ClientTransferId = request.ClientTransferId,
                SenderId = userId, FileName = request.FileName, FileSizeBytes = request.FileSizeBytes,
                Sha256 = hash, CreatedAt = DateTime.UtcNow,
                Transport = relay ? "https" : "webrtc",
                Protocol = relay
                    ? FormatRelayProtocol(multipartRelay, multipartRelay ? request.RelayConnectionCount : 1)
                    : FormatWebRtcProtocol(protocols[0], offerConnections, request.RequestedChannelCount)
            };
            db.FileTransfers.Add(transfer);
            await db.SaveChangesAsync();
            var endpoints = new EndpointPair(userId, receiverId, connectionId)
            {
                Size = transfer.FileSizeBytes,
                SupportedProtocols = protocols,
                RequestedChannelCount = request.RequestedChannelCount,
                SenderSession = sessionId,
                AllowTurn = request.AllowTurn,
                Relay = relay ? new RelaySession(sessionId!, multipartRelay, multipartRelay ? request.RelayConnectionCount : 1) : null
            };
            if (endpoints.Relay is not null && hash is not null)
                endpoints.Relay.HashReady.TrySetResult(Convert.ToHexString(hash).ToLowerInvariant());
            active.Add(transfer.Id, endpoints);
            if (relay && request.RelayOrigin is "manual" or "no-webrtc" or "no-signalr")
                monitoring.File(transfer.Id.ToString(CultureInfo.InvariantCulture), "client-A", "https-" + request.RelayOrigin);
            return await PublishAsync(transfer, endpoints);
        }
        finally { gate.Release(); }
    }

    public async Task<FileTransferDto> ActAsync(int userId, string connectionId,
        FileActionDto request, string action, CompleteFileDto? completed = null, string? sourceHash = null,
        string? sessionId = null)
    {
        var id = ParseId(request.TransferId);
        await gate.WaitAsync();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var transfer = await db.FileTransfers.Include(item => item.Conversation)
                .SingleOrDefaultAsync(item => item.Id == id &&
                    (item.Conversation.UserAID == userId || item.Conversation.UserBID == userId));
            if (transfer is null) throw new HubException("Không tìm thấy phiên truyền.");
            var endpoints = active.GetValueOrDefault(id);
            if (endpoints is null)
                throw new HubException("Phiên truyền đã kết thúc. Hãy tải lại danh sách.");
            if (endpoints.Relay is not null)
                throw new HubException("Phiên truyền đang dùng HTTPS.");
            if (Convert.ToBase64String(transfer.RowVersion) != request.ExpectedVersion)
                throw new HubException("Trạng thái đã thay đổi ở tab khác. Hãy thử lại.");
            var sender = userId == endpoints.SenderId && connectionId == endpoints.Sender;
            var receiver = userId == endpoints.ReceiverId &&
                (endpoints.Receiver is null || connectionId == endpoints.Receiver);
            if (!sender && !receiver) throw new HubException("Phiên truyền thuộc tab khác.");
            if (action is not ("fail" or "cancel") &&
                await db.Users.AnyAsync(item => (item.Id == endpoints.SenderId ||
                    item.Id == endpoints.ReceiverId) && item.IsDisabled))
                throw new HubException("Tài khoản không khả dụng.");
            if (endpoints.Deadline <= DateTime.UtcNow)
                throw new HubException("Phiên truyền đã hết thời gian chờ.");
            switch (action)
            {
                case "accept" when receiver && transfer.Status == "offered":
                    if (!presence.GetValidConnectionIds([endpoints.SenderId]).Contains(endpoints.Sender))
                        throw new HubException("Tab gửi đã ngắt kết nối.");
                    var protocol = request.ProtocolVersion ?? "file-v1";
                    var parallelConnections = protocol == ParallelConnectionsProtocol;
                    var highSpeed = protocol == HighSpeedProtocol;
                    var maxChannels = protocol is MultichannelProtocol or ParallelConnectionsProtocol or HighSpeedProtocol
                        ? endpoints.RequestedChannelCount : 1;
                    if (request.ChannelCount < 1 || request.ChannelCount > maxChannels ||
                        (parallelConnections && request.ChannelCount != ParallelConnectionCount) ||
                        (highSpeed && request.ChannelCount is not (1 or 2 or MaximumParallelFileConnections)) ||
                        !endpoints.SupportedProtocols.Contains(protocol) ||
                        (transfer.FileSizeBytes > LegacyMaximumFileBytes && !IsLargeCapableProtocol(protocol)))
                        throw new HubException("Hai tab chưa hỗ trợ cùng giao thức truyền file.");
                    endpoints.ProtocolVersion = protocol;
                    endpoints.ChannelCount = request.ChannelCount;
                    endpoints.Signals = parallelConnections || (highSpeed && request.ChannelCount > 1)
                        ? Enumerable.Range(0, request.ChannelCount).Select(_ => new ConnectionSignals()).ToArray()
                        : [new()];
                    endpoints.Receiver = connectionId;
                    endpoints.ReceiverSession = sessionId;
                    endpoints.AllowTurn = endpoints.AllowTurn || request.AllowTurn;
                    endpoints.Deadline = DateTime.UtcNow.AddSeconds(60);
                    transfer.AcceptedAt = DateTime.UtcNow;
                    transfer.Status = "accepted";
                    transfer.Protocol = FormatWebRtcProtocol(protocol, endpoints.Signals.Length, request.ChannelCount);
                    break;
                case "reject" when receiver && transfer.Status == "offered":
                    transfer.Status = "rejected";
                    transfer.FailureCode = "USER_REJECTED";
                    break;
                case "begin" when sender && transfer.Status == "accepted" &&
                    (endpoints.Signals.All(signals => signals.Answered) ||
                     (endpoints.ProtocolVersion == HighSpeedProtocol && endpoints.Signals.Length > 0 && endpoints.Signals[0].Answered)):
                    transfer.Status = "transferring";
                    endpoints.Deadline = DateTime.UtcNow.AddMinutes(30);
                    break;
                case "hash" when sender && transfer.Status == "transferring" &&
                    IsDeferredCapableProtocol(endpoints.ProtocolVersion):
                    var digest = ParseHash(sourceHash);
                    if (transfer.Sha256 is not null)
                    {
                        if (!transfer.Sha256.SequenceEqual(digest))
                            throw new HubException("SHA-256 của bên gửi đã được chốt.");
                        return ToDto(transfer, endpoints.ReceiverId, endpoints);
                    }
                    transfer.Sha256 = digest;
                    break;
                case "complete" when receiver && transfer.Status == "transferring" && completed is not null:
                    var verified = ParseHash(completed.VerifiedSha256Hex);
                    if (transfer.Sha256 is null)
                        throw new HubException("Bên gửi chưa chốt SHA-256 cho phiên truyền.");
                    if (completed.ReceivedBytes != transfer.FileSizeBytes || !verified.SequenceEqual(transfer.Sha256))
                        throw new HubException("Số byte hoặc SHA-256 không khớp.");
                    transfer.VerifiedSha256 = verified;
                    transfer.Status = "completed";
                    break;
                case "cancel" when sender || receiver:
                    transfer.Status = "cancelled";
                    transfer.FailureCode = "USER_CANCELLED";
                    break;
                case "fail" when sender || receiver:
                    // Chỉ lưu mã thuộc allowlist, không lưu thông báo lỗi tùy ý từ client.
                    // Gắn nguồn báo cáo; đây là lời khai client, không phải chẩn đoán chắc chắn.
                    var reason = request.FailureCode is "HASH_MISMATCH" or "WEBRTC_FAILED" or "TRANSFER_TIMEOUT" or "INVALID_CHUNK"
                        ? request.FailureCode : "UNKNOWN";
                    monitoring.File(request.TransferId, sender ? "client-A" : "client-B", "failure-report", reason: reason);
                    transfer.Status = "failed";
                    transfer.FailureCode = reason;
                    break;
                default: throw new HubException("Thao tác không phù hợp trạng thái phiên truyền.");
            }
            if (transfer.Status is not ("offered" or "accepted" or "transferring"))
                transfer.FinishedAt = DateTime.UtcNow;
            await db.SaveChangesAsync();
            if (transfer.FinishedAt.HasValue) active.Remove(id);
            return await PublishAsync(transfer, endpoints);
        }
        finally { gate.Release(); }
    }

    // Telemetry không thay đổi trạng thái nghiệp vụ. Giới hạn 1 mẫu/5 giây mỗi đầu,
    // kiểm tra đúng tài khoản/tab và phiên còn hoạt động trước khi nhận báo cáo.
    public async Task ReportAsync(int userId, string connectionId, FileObservationDto report)
    {
        var id = ParseId(report.TransferId);
        var diagnostic = report.Stage is "rtc-start" or "rtc-wait" or "rtc-peer";
        if (!diagnostic && report.Stage is not ("channel-open" or "transferring" or "verifying" or "failed") ||
            report.Bytes < 0 || report.Bytes > MaximumFileBytes ||
            report.Reason is not (null or "UNKNOWN" or "HASH_MISMATCH" or "WEBRTC_FAILED" or "TRANSFER_TIMEOUT" or "INVALID_CHUNK") ||
            report.Route is not (null or "direct" or "turn"))
            throw new HubException("Báo cáo không hợp lệ.");
        string? transportToPersist = null;
        await gate.WaitAsync();
        try
        {
            if (!active.TryGetValue(id, out var pair)) return;
            var sender = pair.SenderId == userId && pair.Sender == connectionId;
            var receiver = pair.ReceiverId == userId && pair.Receiver == connectionId;
            if (!sender && !receiver) throw new HubException("Báo cáo thuộc tab khác.");
            // Mỗi mốc một lần mỗi đầu. Không cập nhật byte, đường truyền hay gia hạn phiên từ log.
            if (diagnostic)
            {
                if (pair.Receiver is null || report.Rtc is null || report.Bytes != null ||
                    report.Route != null || report.Reason != null) return;
                if (report.Stage == "rtc-peer"
                    ? pair.FallbackBySender is null || pair.FallbackBySender == sender
                    : pair.Relay is not null || pair.Deadline <= DateTime.UtcNow) return;
                if (pair.RtcReports.Add((sender, report.Stage)))
                    monitoring.File(id.ToString(CultureInfo.InvariantCulture), sender ? "client-A" : "client-B",
                        report.Stage, rtc: report.Rtc);
                return;
            }
            if (pair.Relay is not null) return;
            if (report.Route is "direct" or "turn")
            {
                var nextRoute = report.Route == "turn" ? "webrtc-turn" : "webrtc-direct";
                if (pair.ReportedTransport != nextRoute)
                {
                    pair.ReportedTransport = nextRoute;
                    transportToPersist = nextRoute;
                }
            }
            var now = DateTime.UtcNow;
            var previousBytes = sender ? pair.SenderBytes : pair.ReceiverBytes;
            if (pair.Deadline <= now || report.Bytes > pair.Size ||
                report.Bytes < previousBytes) return;
            static int Rank(string? stage) => stage switch { "channel-open" => 1, "transferring" => 2, "verifying" => 3, "failed" => 4, _ => 0 };
            var previousStage = sender ? pair.SenderStage : pair.ReceiverStage;
            if (Rank(report.Stage) < Rank(previousStage) || sender && report.Stage == "verifying") return;
            // Gia hạn trượt khi vẫn đang có tiến độ thật để tệp 4–10 GiB qua mạng chậm không bị ngắt ở phút thứ 30.
            if ((report.Bytes.HasValue && report.Bytes.Value > previousBytes) ||
                (report.Stage == "verifying" && previousStage != "verifying"))
            {
                var extended = now.AddMinutes(30);
                if (extended > pair.Deadline) pair.Deadline = extended;
            }
            // Đổi giai đoạn được báo ngay; mẫu tiến độ cùng giai đoạn tối đa mỗi 5 giây.
            if (report.Stage == previousStage && now - (sender ? pair.LastSenderReport : pair.LastReceiverReport) < TimeSpan.FromSeconds(5)) return;
            if (sender) { pair.LastSenderReport = now; pair.SenderStage = report.Stage; pair.SenderBytes = report.Bytes ?? pair.SenderBytes; }
            else { pair.LastReceiverReport = now; pair.ReceiverStage = report.Stage; pair.ReceiverBytes = report.Bytes ?? pair.ReceiverBytes; }
            monitoring.File(report.TransferId, sender ? "client-A" : "client-B", report.Stage, report.Bytes, report.Reason,
                report.Stage == "channel-open" ? report.Rtc : null);
        }
        finally { gate.Release(); }
        if (transportToPersist is not null)
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            await db.FileTransfers.Where(item => item.Id == id)
                .ExecuteUpdateAsync(setters => setters.SetProperty(t => t.Transport, transportToPersist));
        }
    }

    public async Task SignalAsync(int userId, string connectionId, FileSignalDto signal)
    {
        var id = ParseId(signal.TransferId);
        if (signal.Payload is null || signal.Payload.Length > (signal.Kind == "ice" ? 4096 : 24000))
            throw new HubException("Báo hiệu quá lớn.");
        string targetConnection;
        await gate.WaitAsync();
        try
        {
            if (!active.TryGetValue(id, out var endpoints) || endpoints.Relay is not null || endpoints.Receiver is null ||
                endpoints.Deadline <= DateTime.UtcNow)
                throw new HubException("Phiên báo hiệu không còn hiệu lực.");
            var sender = userId == endpoints.SenderId && connectionId == endpoints.Sender;
            var receiver = userId == endpoints.ReceiverId && connectionId == endpoints.Receiver;
            if (!sender && !receiver) throw new HubException("Báo hiệu thuộc tab khác.");
            if (signal.ConnectionIndex < 0 || signal.ConnectionIndex >= endpoints.Signals.Length)
                throw new HubException("Chỉ số kết nối báo hiệu không hợp lệ.");
            var signals = endpoints.Signals[signal.ConnectionIndex];
            targetConnection = sender ? endpoints.Receiver : endpoints.Sender;
            if (!presence.GetValidConnectionIds([endpoints.SenderId, endpoints.ReceiverId])
                    .Contains(targetConnection))
                throw new HubException("Tab bên kia đã ngắt kết nối.");
            if (signal.Kind != "ice")
            {
                using var scope = scopes.CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                if (await db.Users.AnyAsync(item =>
                        (item.Id == endpoints.SenderId || item.Id == endpoints.ReceiverId) && item.IsDisabled))
                    throw new HubException("Tài khoản không khả dụng.");
            }
            if (signal.Kind == "offer" && sender && !signals.Offered)
                signals.Offered = true;
            else if (signal.Kind == "answer" && receiver && signals.Offered && !signals.Answered)
                signals.Answered = true;
            else if (signal.Kind == "ice")
            {
                if (sender ? ++signals.SenderCandidates > 128 : ++signals.ReceiverCandidates > 128)
                    throw new HubException("Quá nhiều ICE candidate.");
                try
                {
                    using var document = JsonDocument.Parse(signal.Payload);
                    if (document.RootElement.ValueKind != JsonValueKind.Object)
                        throw new JsonException();
                }
                catch (JsonException) { throw new HubException("ICE candidate không hợp lệ."); }
            }
            else throw new HubException("Thứ tự báo hiệu không hợp lệ.");
        }
        finally { gate.Release(); }
        await hub.Clients.Client(targetConnection).FileSignal(signal);
        if (signal.Kind != "ice") monitoring.File(signal.TransferId, "backend", signal.Kind);
    }

    public async Task SweepAsync(string? disconnectedConnection = null)
    {
        await gate.WaitAsync();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var query = db.FileTransfers.Include(item => item.Conversation)
                .Where(item => item.Status == "offered" || item.Status == "accepted" ||
                    item.Status == "transferring");
            if (disconnectedConnection is not null)
            {
                var affected = active.Where(pair => pair.Value.Relay is null &&
                    (pair.Value.Sender == disconnectedConnection || pair.Value.Receiver == disconnectedConnection))
                    .Select(pair => pair.Key).ToArray();
                if (affected.Length == 0) return;
                query = query.Where(item => affected.Contains(item.Id));
            }
            var transfers = await query.ToListAsync();
            if (transfers.Count == 0) return;
            var userIds = transfers.SelectMany(item =>
                new[] { item.Conversation.UserAID, item.Conversation.UserBID }).Distinct().ToArray();
            var disabled = await db.Users.Where(item => item.IsDisabled && userIds.Contains(item.Id))
                .Select(item => item.Id).ToListAsync();
            foreach (var transfer in transfers)
            {
                var endpoints = active.GetValueOrDefault(transfer.Id);
                var receiverId = transfer.Conversation.UserAID == transfer.SenderId
                    ? transfer.Conversation.UserBID : transfer.Conversation.UserAID;
                if (endpoints?.Relay is { } relay)
                {
                    if (!relay.IsIdle && !disabled.Contains(endpoints.SenderId) && !disabled.Contains(endpoints.ReceiverId))
                        continue;
                    var relayStatus = transfer.Status == "offered" ? "expired" : "failed";
                    var relayFailure = disabled.Contains(endpoints.SenderId) || disabled.Contains(endpoints.ReceiverId)
                        ? "ACCOUNT_DISABLED"
                        : transfer.Status == "offered" ? "RELAY_EXPIRED" : "RELAY_IDLE_TIMEOUT";
                    await FinishRelayAsync(db, transfer, endpoints, relayStatus, relayFailure);
                    continue;
                }
                var connected = presence.GetValidConnectionIds([transfer.SenderId, receiverId]);
                if (endpoints is not null && endpoints.Deadline > DateTime.UtcNow &&
                    endpoints.Sender != disconnectedConnection &&
                    (disconnectedConnection is null || endpoints.Receiver != disconnectedConnection) &&
                    connected.Contains(endpoints.Sender) &&
                    (endpoints.Receiver is null || connected.Contains(endpoints.Receiver)) &&
                    !disabled.Contains(transfer.SenderId) && !disabled.Contains(receiverId)) continue;
                var failureReason = endpoints is null ? "SERVER_STATE_LOST"
                    : disabled.Contains(transfer.SenderId) || disabled.Contains(receiverId) ? "ACCOUNT_DISABLED"
                    : endpoints.Deadline <= DateTime.UtcNow ? (transfer.Status == "offered" ? "OFFER_TIMEOUT" : "TRANSFER_TIMEOUT")
                    : "ENDPOINT_DISCONNECTED";
                monitoring.File(transfer.Id.ToString(CultureInfo.InvariantCulture), "backend", "failure-report", reason: failureReason);
                transfer.Status = transfer.Status == "offered" ? "expired" : "failed";
                transfer.FailureCode = failureReason;
                transfer.FinishedAt = DateTime.UtcNow;
                await db.SaveChangesAsync();
                active.Remove(transfer.Id);
                await PublishAsync(transfer, endpoints ??
                    new EndpointPair(transfer.SenderId, receiverId, ""));
            }
        }
        finally { gate.Release(); }
    }

    public async Task<(int ActiveTransfers, int ActiveRelays, Dictionary<long, string> ActiveTransports)> GetRuntimeStatusAsync(
        CancellationToken ct = default)
    {
        await gate.WaitAsync(ct);
        try
        {
            var activeRelays = active.Values.Count(pair => pair.Relay is not null);
            var transports = active.ToDictionary(
                pair => pair.Key,
                pair => pair.Value.Relay is not null ? "https" : (pair.Value.ReportedTransport ?? "webrtc"));
            return (active.Count, activeRelays, transports);
        }
        finally { gate.Release(); }
    }

    public async Task<TransferMemorySnapshot> GetTransferMemorySnapshotAsync(CancellationToken ct = default)
    {
        await gate.WaitAsync(ct);
        try
        {
            long httpsStreamAllocatedBytes = 0;
            long httpsStreamInFlightBytes = 0;
            int httpsActiveSessions = 0;
            int httpsTransferringSessions = 0;
            int webRtcDirectSessions = 0;
            int webRtcTurnSessions = 0;

            foreach (var pair in active.Values)
            {
                if (pair.Relay is { } relay)
                {
                    httpsActiveSessions++;
                    if (relay.IsTransferring) httpsTransferringSessions++;
                    if (!relay.IsMultipart && relay.Started.Task.IsCompletedSuccessfully)
                    {
                        var pipe = relay.Started.Task.Result.Pipe;
                        httpsStreamAllocatedBytes += pipe.AllocatedBytes;
                        httpsStreamInFlightBytes += pipe.InFlightBytes;
                    }
                }
                else if (string.Equals(pair.ReportedTransport, "webrtc-turn", StringComparison.OrdinalIgnoreCase))
                {
                    webRtcTurnSessions++;
                }
                else
                {
                    webRtcDirectSessions++;
                }
            }

            var httpsMultipartBytes = FileRelayPartStore.GlobalBufferedBytes;
            var httpsMultipartParts = FileRelayPartStore.GlobalBufferedParts;
            var httpsCurrentBytes = httpsMultipartBytes + httpsStreamAllocatedBytes;
            RecordHttpsTransferPeak(httpsCurrentBytes);
            var httpsPeakBytes = Math.Max(
                Interlocked.Read(ref peakHttpsTransferBytes),
                FileRelayPartStore.GlobalPeakBufferedBytes);

            return new TransferMemorySnapshot(
                httpsCurrentBytes,
                httpsPeakBytes,
                httpsMultipartBytes,
                httpsMultipartParts,
                FileRelayPartStore.GlobalMaxBufferBytes,
                httpsStreamAllocatedBytes,
                httpsStreamInFlightBytes,
                httpsActiveSessions,
                httpsTransferringSessions,
                EffectiveMaxLiveRelays,
                webRtcDirectSessions,
                webRtcTurnSessions);
        }
        finally { gate.Release(); }
    }

    public async Task<FileTransferDto> AdminCancelAsync(long id, int actorId = 0, string? reason = null,
        CancellationToken ct = default)
    {
        await gate.WaitAsync(ct);
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var transfer = await db.FileTransfers.Include(item => item.Conversation)
                .SingleOrDefaultAsync(item => item.Id == id, ct)
                ?? throw new AdminException(404, "TRANSFER_NOT_FOUND", "Không tìm thấy phiên truyền.");
            if (transfer.Status is not ("offered" or "accepted" or "transferring"))
                throw new AdminException(409, "TRANSFER_FINISHED", "Phiên truyền đã kết thúc.");

            var receiverId = transfer.Conversation.UserAID == transfer.SenderId
                ? transfer.Conversation.UserBID : transfer.Conversation.UserAID;
            if (actorId > 0)
            {
                int? auditTargetId = transfer.SenderId != actorId ? transfer.SenderId
                    : receiverId != actorId ? receiverId : null;
                db.AdminAuditLogs.Add(new AdminAuditLog
                {
                    RequestId = Guid.NewGuid(),
                    AdminUserId = actorId,
                    TargetUserId = auditTargetId,
                    Action = "CancelTransfer",
                    OldIsDisabled = false,
                    NewIsDisabled = false,
                    Reason = string.IsNullOrWhiteSpace(reason) ? "Hủy phiên truyền tệp từ trang quản trị." : reason.Trim(),
                    Detail = $"Phiên #{transfer.Id} ({transfer.FileName})",
                    CreatedAt = DateTime.UtcNow
                });
            }

            if (active.TryGetValue(id, out var endpoints) && endpoints.Relay is not null)
                return await FinishRelayAsync(db, transfer, endpoints, "cancelled", "ADMIN_CANCELLED");

            transfer.Status = "cancelled";
            transfer.FailureCode = "ADMIN_CANCELLED";
            transfer.FinishedAt = DateTime.UtcNow;
            await db.SaveChangesAsync(ct);
            active.Remove(id);
            return await PublishAsync(transfer, endpoints ?? new EndpointPair(transfer.SenderId, receiverId, ""));
        }
        finally { gate.Release(); }
    }

    // Loc rieng conversation khi mo chat; van kiem tra thanh vien o moi truy van lich su file.
    public async Task<FilePageDto> ListAsync(int userId, long? beforeId, long? conversationId = null)
    {
        await gate.WaitAsync();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rows = await db.FileTransfers.AsNoTracking().Include(item => item.Conversation)
                .Where(item => (item.Conversation.UserAID == userId || item.Conversation.UserBID == userId) &&
                    (!conversationId.HasValue || item.ConversationId == conversationId.Value) &&
                    (!beforeId.HasValue || item.Id < beforeId.Value))
                .OrderByDescending(item => item.Id).Take(51).ToListAsync();
            var more = rows.Count > 50;
            var items = rows.Take(50).Select(item => ToDto(item,
                item.Conversation.UserAID == item.SenderId ? item.Conversation.UserBID : item.Conversation.UserAID,
                active.GetValueOrDefault(item.Id))).ToArray();
            return new FilePageDto(items, more ? items[^1].Id : null);
        }
        finally { gate.Release(); }
    }

    private async Task<FileTransferDto> PublishAsync(FileTransfer transfer, EndpointPair endpoints)
    {
        var dto = ToDto(transfer, endpoints.ReceiverId, endpoints);
        var eventReason = dto.Status is "failed" or "expired" or "cancelled" or "rejected"
            ? (transfer.FailureCode ?? (dto.Status == "failed" ? "UNKNOWN" : null))
            : null;
        monitoring.File(dto.Id, "backend", dto.Status, reason: eventReason);
        var connections = presence.GetValidConnectionIds([endpoints.SenderId, endpoints.ReceiverId]);
        if (connections.Count > 0) await hub.Clients.Clients(connections).FileChanged(dto);
        return dto;
    }

    private static FileTransferDto ToDto(FileTransfer transfer, int receiverId, EndpointPair? endpoints) => new(
        transfer.Id.ToString(CultureInfo.InvariantCulture), transfer.ClientTransferId,
        transfer.ConversationId.ToString(CultureInfo.InvariantCulture), transfer.SenderId, receiverId,
        transfer.FileName, transfer.FileSizeBytes,
        transfer.Sha256 is null ? null : Convert.ToHexString(transfer.Sha256).ToLowerInvariant(),
        transfer.VerifiedSha256 is null ? null : Convert.ToHexString(transfer.VerifiedSha256).ToLowerInvariant(),
        transfer.Status, DateTime.SpecifyKind(transfer.CreatedAt, DateTimeKind.Utc),
        transfer.AcceptedAt.HasValue ? DateTime.SpecifyKind(transfer.AcceptedAt.Value, DateTimeKind.Utc) : null,
        transfer.FinishedAt.HasValue ? DateTime.SpecifyKind(transfer.FinishedAt.Value, DateTimeKind.Utc) : null,
        Convert.ToBase64String(transfer.RowVersion), endpoints?.Sender, endpoints?.Receiver,
        endpoints?.SupportedProtocols ?? ["file-v1"],
        endpoints?.ProtocolVersion, endpoints?.ChannelCount ?? 1, endpoints?.RequestedChannelCount ?? 1,
        endpoints?.Relay is not null || transfer.Transport == "https" ? "https" : null, endpoints?.Relay?.ReceiverReady ?? false,
        endpoints?.Relay?.ForwardedBytes ?? transfer.RelayBytes ?? 0, endpoints?.Relay?.ConnectionCount ?? 1,
        endpoints?.Relay?.Mode, endpoints?.Relay?.PartBytes, endpoints?.AllowTurn ?? false,
        endpoints?.Relay?.PartStore?.UploadedBytes);

    private static long ParseId(string value) =>
        long.TryParse(value, NumberStyles.None, CultureInfo.InvariantCulture, out var id) && id > 0
            ? id : throw new HubException("Mã phiên truyền không hợp lệ.");

    private static byte[] ParseHash(string? value)
    {
        if (value is null || value.Length != 64 || !value.All(Uri.IsHexDigit))
            throw new HubException("SHA-256 phải gồm 64 ký tự hex.");
        return Convert.FromHexString(value);
    }
}
