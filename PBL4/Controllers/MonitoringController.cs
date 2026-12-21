using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using PBL4.Auth;
using PBL4.Data;
using PBL4.Services;

namespace PBL4.Controllers;

// Quyền được kiểm tra ở server. Không trả hash, nội dung tin nhắn, token hoặc SDP.
[ApiController, Authorize(Policy = "Admin"), Microsoft.AspNetCore.RateLimiting.EnableRateLimiting("monitoring")]
[Route("api/v1/admin/monitoring")]
public sealed class MonitoringController(
    MonitoringService monitoring,
    AppDbContext db,
    FileTransferService filesService,
    SessionRegistry sessions,
    SystemHealthService health,
    SystemSettingsService runtimeSettings) : ControllerBase
{
    public sealed record AlertDto(string Level, string Title, string Detail);

    [HttpGet]
    public async Task<IActionResult> Get(
        [FromQuery] int afterUserId = 0,
        [FromQuery] long? beforeFileId = null,
        [FromQuery] string window = "24h",
        [FromQuery] string? fileSearch = null,
        [FromQuery] string fileStatus = "all",
        [FromQuery] string fileRoute = "all",
        [FromQuery] string? fileFailureCode = null,
        CancellationToken ct = default)
    {
        if (afterUserId < 0 || beforeFileId <= 0 || window is not ("24h" or "7d" or "30d"))
            return BadRequest();

        if (fileSearch?.Length > 100 || fileFailureCode?.Length > 64
            || (fileFailureCode != null && fileStatus != "failed")
            || fileStatus is not ("all" or "active" or "completed" or "failed" or "cancelled")
            || fileRoute is not ("all" or "webrtc" or "turn" or "https"))
            return BadRequest();

        // Use one UTC interval for all figures, independent of the paged transfer list.
        var until = DateTime.UnixEpoch.AddSeconds(DateTimeOffset.UtcNow.ToUnixTimeSeconds());
        int bucketCount = window switch { "7d" => 7, "30d" => 30, _ => 24 };
        int bucketSeconds = window == "24h" ? 3600 : 86400;
        var since = until.AddSeconds(-bucketCount * bucketSeconds);

        var users = await db.Users.AsNoTracking().Where(x => x.Id > afterUserId)
            .OrderBy(x => x.Id).Take(51)
            .Select(x => new { x.Id, x.Username, x.DisplayName, x.Role, x.IsDisabled, x.LastSeenAt })
            .ToListAsync(ct);

        // Filter history before pagination. Dashboard totals always cover the entire time window.
        var runtime = await filesService.GetRuntimeStatusAsync(ct);
        var inWindow = db.FileTransfers.AsNoTracking()
            .Where(x => x.CreatedAt >= since && x.CreatedAt < until);
        // Only a drill-down from the chart restricts history to the selected interval.
        var source = fileFailureCode == null
            ? db.FileTransfers.AsNoTracking()
            : inWindow.Where(x => x.FailureCode == fileFailureCode);
        var history = source
            .Where(x => !beforeFileId.HasValue || x.Id < beforeFileId.Value);
        history = fileStatus switch
        {
            "active" => history.Where(x => x.Status == "offered" || x.Status == "accepted" || x.Status == "transferring"),
            "completed" => history.Where(x => x.Status == "completed"),
            "failed" => history.Where(x => x.Status == "failed" || x.Status == "expired"),
            "cancelled" => history.Where(x => x.Status == "cancelled" || x.Status == "rejected"),
            _ => history
        };
        if (fileRoute != "all")
        {
            string[] routes = fileRoute switch
            {
                "webrtc" => ["webrtc-direct", "webrtc"],
                "turn" => ["webrtc-turn"],
                _ => ["https"]
            };
            // A live session may have switched to HTTPS before the record is finalized.
            var activeIds = runtime.ActiveTransports.Keys.ToArray();
            var matchingIds = runtime.ActiveTransports.Where(p => routes.Contains(p.Value)).Select(p => p.Key).ToArray();
            history = history.Where(x => matchingIds.Contains(x.Id)
                || (!activeIds.Contains(x.Id) && routes.Contains(x.Transport!)));
        }
        if (!string.IsNullOrWhiteSpace(fileSearch))
        {
            var term = fileSearch.Trim();
            var user = term.TrimStart('@');
            history = history.Where(x => x.FileName.Contains(term)
                || (user != "" && (x.Conversation.UserA.Username.Contains(user) || x.Conversation.UserB.Username.Contains(user)
                    || x.Conversation.UserA.DisplayName.Contains(user) || x.Conversation.UserB.DisplayName.Contains(user)))
                || x.Id.ToString().Contains(term)
                || (x.Protocol != null && x.Protocol.Contains(term))
                || (x.Transport != null && x.Transport.Contains(term))
                || (x.FailureCode != null && x.FailureCode.Contains(term)));
        }
        var rawFiles = await history.OrderByDescending(x => x.Id).Take(51)
            .Select(x => new
            {
                x.Id,
                x.SenderId,
                SenderUsername = x.Sender.Username,
                SenderDisplayName = x.Sender.DisplayName,
                ReceiverId = x.Conversation.UserAID == x.SenderId ? x.Conversation.UserBID : x.Conversation.UserAID,
                ReceiverUsername = x.Conversation.UserAID == x.SenderId ? x.Conversation.UserB.Username : x.Conversation.UserA.Username,
                ReceiverDisplayName = x.Conversation.UserAID == x.SenderId ? x.Conversation.UserB.DisplayName : x.Conversation.UserA.DisplayName,
                x.FileName,
                x.FileSizeBytes,
                x.Status,
                x.Transport,
                x.Protocol,
                x.FailureCode,
                x.RelayBytes,
                x.CreatedAt,
                x.AcceptedAt,
                x.FinishedAt
            }).ToListAsync(ct);

        // Aggregate once in SQL. Only completed files contribute to the volume chart.
        var buckets = await inWindow
            .GroupBy(x => EF.Functions.DateDiffSecond(since, x.CreatedAt) / bucketSeconds)
            .Select(g => new
            {
                Index = g.Key,
                CompletedBytes = g.Sum(x => x.Status == "completed" ? x.FileSizeBytes : 0L),
                Total = g.Count(),
                Completed = g.Count(x => x.Status == "completed"),
                Failed = g.Count(x => x.Status == "failed" || x.Status == "expired"),
                TotalBytes = g.Sum(x => (long?)x.FileSizeBytes) ?? 0L,
                RelayBytes = g.Sum(x => (long?)x.RelayBytes) ?? 0L,
                WebRtcDirect = g.Count(x => x.Transport == "webrtc-direct" || x.Transport == "webrtc"),
                WebRtcTurn = g.Count(x => x.Transport == "webrtc-turn"),
                HttpsRelay = g.Count(x => x.Transport == "https")
            }).ToListAsync(ct);

        var completedBytes = new long[bucketCount];
        foreach (var bucket in buckets) completedBytes[bucket.Index] = bucket.CompletedBytes;

        var topErrors = await inWindow
            .Where(x => (x.Status == "failed" || x.Status == "expired") && x.FailureCode != null)
            .GroupBy(x => x.FailureCode!)
            .Select(g => new { code = g.Key, count = g.Count() })
            .OrderByDescending(x => x.count)
            .Take(6)
            .ToListAsync(ct);

        var services = await health.GetServicesHealthAsync(ct);
        var os = health.GetOsTelemetry();
        var security = monitoring.GetTrafficSecuritySummary();
        var currentSettings = await runtimeSettings.GetAsync(ct);

        var bruteForceUsers = await db.Users.AsNoTracking()
            .Where(x => x.FailedLoginCount >= 5)
            .OrderByDescending(x => x.FailedLoginCount)
            .Take(10)
            .Select(x => new { x.Id, x.Username, x.DisplayName, x.FailedLoginCount, x.LastFailedLoginAt })
            .ToListAsync(ct);

        var highConnUserIds = security.HighConnectionUsers.Select(x => x.UserId)
            .Concat(security.TopHits.Where(x => x.UserId.HasValue).Select(x => x.UserId!.Value))
            .Distinct()
            .ToArray();

        var lookupNames = highConnUserIds.Length > 0
            ? await db.Users.AsNoTracking()
                .Where(x => highConnUserIds.Contains(x.Id))
                .ToDictionaryAsync(x => x.Id, x => new { x.Username, x.DisplayName }, ct)
            : [];

        var adminCancelledIds = rawFiles.Take(50)
            .Where(x => x.FailureCode == "ADMIN_CANCELLED")
            .Select(x => x.Id)
            .ToHashSet();

        var cancelAudits = new Dictionary<long, object>();
        if (adminCancelledIds.Count > 0)
        {
            var recentCancelLogs = await db.AdminAuditLogs.AsNoTracking()
                .Where(x => x.Action == "CancelTransfer" && x.Detail != null)
                .OrderByDescending(x => x.Id)
                .Take(100)
                .Select(x => new
                {
                    x.Detail,
                    x.Reason,
                    x.CreatedAt,
                    AdminUsername = x.AdminUser.Username
                })
                .ToListAsync(ct);

            foreach (var log in recentCancelLogs)
            {
                if (!log.Detail!.StartsWith("Phiên #", StringComparison.Ordinal)) continue;
                var rest = log.Detail.AsSpan("Phiên #".Length);
                var spaceIdx = rest.IndexOf(' ');
                var numSpan = spaceIdx >= 0 ? rest[..spaceIdx] : rest;
                if (long.TryParse(numSpan, out var tid) &&
                    adminCancelledIds.Contains(tid) &&
                    !cancelAudits.ContainsKey(tid))
                {
                    cancelAudits[tid] = new
                    {
                        adminUsername = log.AdminUsername,
                        reason = log.Reason,
                        createdAt = DateTime.SpecifyKind(log.CreatedAt, DateTimeKind.Utc)
                    };
                }
            }
        }

        var filePage = rawFiles.Take(50).Select(x => new
        {
            Id = x.Id.ToString(),
            x.SenderId,
            x.SenderUsername,
            x.SenderDisplayName,
            x.ReceiverId,
            x.ReceiverUsername,
            x.ReceiverDisplayName,
            x.FileName,
            x.FileSizeBytes,
            x.Status,
            Transport = runtime.ActiveTransports.GetValueOrDefault(x.Id) ?? x.Transport,
            x.Protocol,
            x.FailureCode,
            x.RelayBytes,
            CreatedAt = DateTime.SpecifyKind(x.CreatedAt, DateTimeKind.Utc),
            AcceptedAt = x.AcceptedAt.HasValue ? DateTime.SpecifyKind(x.AcceptedAt.Value, DateTimeKind.Utc) : (DateTime?)null,
            FinishedAt = x.FinishedAt.HasValue ? DateTime.SpecifyKind(x.FinishedAt.Value, DateTimeKind.Utc) : (DateTime?)null,
            CancelAudit = cancelAudits.GetValueOrDefault(x.Id)
        }).ToArray();

        var totalWindow = buckets.Sum(b => b.Total);
        var completedWindow = buckets.Sum(b => b.Completed);
        var failedWindow = buckets.Sum(b => b.Failed);
        var alerts = BuildAlerts(services, os, security, totalWindow, completedWindow, failedWindow,
            runtime.ActiveRelays, currentSettings.MaxLiveRelays, bruteForceUsers.Count);

        return Ok(new
        {
            window,
            metrics = monitoring.Snapshot(users.Take(50).Select(x => x.Id), filePage.Select(x => x.Id)),
            services,
            os,
            trafficHealth = new
            {
                http5xx15m = security.Http5xx15m,
                rateLimited15m = security.RateLimited15m
            },
            alerts,
            anomalies = new
            {
                highConnections = security.HighConnectionUsers.Select(x => new
                {
                    userId = x.UserId,
                    username = lookupNames.GetValueOrDefault(x.UserId)?.Username,
                    displayName = lookupNames.GetValueOrDefault(x.UserId)?.DisplayName,
                    connections = x.ConnectionCount
                }).ToArray(),
                bruteForce = bruteForceUsers.Select(x => new
                {
                    userId = x.Id,
                    username = x.Username,
                    displayName = x.DisplayName,
                    failedLoginCount = x.FailedLoginCount,
                    lastFailedLoginAt = x.LastFailedLoginAt
                }).ToArray(),
                rateLimitHits = security.TopHits.Select(x => new
                {
                    userId = x.UserId,
                    username = x.UserId.HasValue ? lookupNames.GetValueOrDefault(x.UserId.Value)?.Username : null,
                    source = x.Source,
                    count = x.Count,
                    kind = x.Kind
                }).ToArray()
            },
            settings = new
            {
                allowRegistration = currentSettings.AllowRegistration,
                allowHttpsRelay = currentSettings.AllowHttpsRelay,
                maxLiveRelays = currentSettings.MaxLiveRelays,
                updatedAt = currentSettings.UpdatedAt
            },
            summary = new
            {
                timeline = new { since, bucketSeconds, completedBytes },
                total24h = totalWindow,
                completed24h = completedWindow,
                failed24h = failedWindow,
                totalBytes24h = buckets.Sum(b => b.TotalBytes),
                relayBytes24h = buckets.Sum(b => b.RelayBytes),
                activeNow = runtime.ActiveTransfers,
                activeRelays = runtime.ActiveRelays,
                maxLiveRelays = currentSettings.MaxLiveRelays,
                activeSessions = sessions.ActiveCount,
                transports = new
                {
                    webrtcDirect = buckets.Sum(b => b.WebRtcDirect),
                    webrtcTurn = buckets.Sum(b => b.WebRtcTurn),
                    httpsRelay = buckets.Sum(b => b.HttpsRelay)
                },
                topErrors
            },
            users = users.Take(50),
            files = filePage,
            nextUserId = users.Count > 50 ? users[49].Id : (int?)null,
            fileFiltersApplied = true,
            fileFailureCode,
            nextFileId = rawFiles.Count > 50 ? rawFiles[49].Id.ToString() : null
        });
    }

    private static List<AlertDto> BuildAlerts(
        ServiceStatusDto[] services,
        OsTelemetryDto os,
        MonitoringService.TrafficSecuritySummary security,
        int totalWindow,
        int completedWindow,
        int failedWindow,
        int activeRelays,
        int maxRelays,
        int bruteForceCount)
    {
        var list = new List<AlertDto>();

        foreach (var svc in services)
        {
            if (svc.Status == "error")
                list.Add(new("error", $"{svc.Label} gặp sự cố", svc.Detail ?? "Không thể kết nối dịch vụ lõi."));
            else if (svc.Status == "degraded")
                list.Add(new("warn", $"{svc.Label} phản hồi chậm hoặc mất kết nối", svc.Detail ?? "Kiểm tra kết nối TURN."));
        }

        if (security.Http5xx15m > 0)
            list.Add(new("error", $"Phát hiện {security.Http5xx15m} lỗi máy chủ (HTTP 5xx)", "Trong 15 phút gần nhất có request lỗi nội bộ."));

        if (security.RateLimited15m >= 5)
            list.Add(new("warn", $"{security.RateLimited15m} lượt chạm giới hạn tốc độ (429)", "Có dấu hiệu gửi yêu cầu dồn dập trong 15 phút gần nhất."));

        if (maxRelays > 0 && activeRelays >= Math.Max(1, (int)Math.Ceiling(maxRelays * 0.8)))
            list.Add(new("warn", $"Tải HTTPS Relay cao ({activeRelays}/{maxRelays})", "Nhiều phiên đang truyền qua máy chủ thay vì P2P trực tiếp."));

        if (os.DiskFreeBytes.HasValue && os.DiskTotalBytes is > 0 && (double)os.DiskFreeBytes.Value / os.DiskTotalBytes.Value < 0.15)
            list.Add(new("warn", "Dung lượng đĩa còn dưới 15%", "Kiểm tra lại không gian lưu trữ trên máy chủ."));

        var finished = completedWindow + failedWindow;
        if (finished >= 5 && (double)failedWindow / finished >= 0.25)
            list.Add(new("warn", $"Tỷ lệ truyền tệp lỗi cao ({failedWindow}/{finished})", $"Thống kê trong cửa sổ hiện tại ({totalWindow} phiên)."));

        if (bruteForceCount > 0)
            list.Add(new("warn", $"{bruteForceCount} tài khoản nhập sai mật khẩu ≥ 5 lần", "Xem chi tiết ở mục Tài khoản bất thường."));

        return list;
    }
}
