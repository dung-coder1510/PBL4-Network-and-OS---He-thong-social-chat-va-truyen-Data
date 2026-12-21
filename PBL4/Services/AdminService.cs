using Microsoft.AspNetCore.SignalR;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using PBL4.Auth;
using PBL4.Contracts;
using PBL4.Data;
using PBL4.Models;
using PBL4.Realtime;

namespace PBL4.Services;

public sealed class AdminException(int status, string code, string message) : Exception(message)
{
    public int Status { get; } = status;
    public string Code { get; } = code;
}

public sealed class AdminService(AppDbContext db, PresenceTracker presence, PresenceService presenceService,
    SessionRegistry sessions, UserAccessLock access, IHubContext<ChatHub, IChatClient> hub,
    TextPeerSessionService text, FileTransferService files, PasswordService passwords,
    MonitoringService monitoring, ILogger<AdminService> logger)
{
    public static IQueryable<AdminAuditDto> ProjectLogs(IQueryable<AdminAuditLog> query) => query.Select(x =>
        new AdminAuditDto(
            x.Id.ToString(),
            x.RequestId,
            x.AdminUserId,
            x.AdminUser.Username,
            x.AdminUser.DisplayName,
            x.TargetUserId,
            x.TargetUser != null ? x.TargetUser.Username : null,
            x.TargetUser != null ? x.TargetUser.DisplayName : null,
            x.Action,
            x.OldIsDisabled,
            x.NewIsDisabled,
            x.Reason,
            DateTime.SpecifyKind(x.CreatedAt, DateTimeKind.Utc),
            x.Detail));

    public AdminUserDto ToUser(User user, int? connectionsOverride = null) => new(
        user.Id,
        user.Username,
        user.DisplayName,
        user.Role,
        user.IsDisabled,
        !user.IsDisabled && presence.IsOnline(user.Id),
        DateTime.SpecifyKind(user.CreatedAt, DateTimeKind.Utc),
        user.LastSeenAt.HasValue ? DateTime.SpecifyKind(user.LastSeenAt.Value, DateTimeKind.Utc) : null,
        Convert.ToBase64String(user.RowVersion),
        user.LastLoginAt.HasValue ? DateTime.SpecifyKind(user.LastLoginAt.Value, DateTimeKind.Utc) : null,
        user.FailedLoginCount,
        user.LastFailedLoginAt.HasValue ? DateTime.SpecifyKind(user.LastFailedLoginAt.Value, DateTimeKind.Utc) : null,
        connectionsOverride ?? monitoring.ConnectionsFor(user.Id).Total);

    public async Task<AdminUserDto> GetUserAsync(int id, CancellationToken ct)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, ct)
            ?? throw new AdminException(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
        return ToUser(user);
    }

    public async Task<AdminChangeResult> ChangeAsync(int actorId, string actorSession, int userId,
        bool disabled, AdminChangeRequest request, CancellationToken ct)
    {
        var reason = request.Reason.Trim();
        byte[] version;
        try { version = Convert.FromBase64String(request.ExpectedVersion); }
        catch (FormatException) { throw new AdminException(400, "INVALID_VERSION", "Phiên bản tài khoản không hợp lệ."); }
        if (request.RequestId == Guid.Empty || version.Length != 8 || reason.Length is < 1 or > 500)
            throw new AdminException(400, "INVALID_REQUEST", "Vui lòng nhập lý do hợp lệ và tải lại thông tin tài khoản.");
        var action = disabled ? "DisableUser" : "EnableUser";
        using var lease = await access.AcquireAsync(userId, ct);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (!sessions.IsValid(actorSession, actorId) || !await db.Users.AsNoTracking()
                .AnyAsync(x => x.Id == actorId && x.Role == "Admin" && !x.IsDisabled, ct))
            throw new AdminException(403, "FORBIDDEN", "Bạn không còn quyền quản trị.");

        var previous = await db.AdminAuditLogs.AsNoTracking().SingleOrDefaultAsync(x =>
            x.AdminUserId == actorId && x.RequestId == request.RequestId, ct);
        if (previous is not null)
        {
            if (previous.TargetUserId != userId || previous.Action != action || previous.Reason != reason)
                throw new AdminException(400, "REQUEST_ID_REUSED", "Mã thao tác đã được dùng cho nội dung khác.");
            await transaction.RollbackAsync(CancellationToken.None);
            return await ResultAsync(previous.Id, userId, true, false, ct);
        }
        var target = await db.Users.SingleOrDefaultAsync(x => x.Id == userId, ct)
            ?? throw new AdminException(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
        if (target.Id == actorId || target.Role != "User")
            throw new AdminException(409, "TARGET_NOT_MANAGEABLE", "Chỉ có thể khóa/mở khóa tài khoản User.");
        if (target.IsDisabled == disabled)
            throw new AdminException(409, "STATE_CHANGED", "Tài khoản đã ở trạng thái được yêu cầu. Vui lòng tải lại.");
        if (!target.RowVersion.SequenceEqual(version))
            throw new AdminException(409, "VERSION_CONFLICT", "Thông tin tài khoản đã thay đổi. Vui lòng tải lại trước khi xác nhận.");
        var log = new AdminAuditLog
        {
            AdminUserId = actorId,
            TargetUserId = userId,
            RequestId = request.RequestId,
            Action = action,
            OldIsDisabled = target.IsDisabled,
            NewIsDisabled = disabled,
            Reason = reason,
            CreatedAt = DateTime.UtcNow
        };
        target.IsDisabled = disabled;
        if (disabled) target.SessionVersion = checked(target.SessionVersion + 1);
        db.AdminAuditLogs.Add(log);
        try
        {
            await db.SaveChangesAsync(ct);
            try { await transaction.CommitAsync(CancellationToken.None); }
            catch
            {
                if (disabled) sessions.RevokeAll(userId);
                throw;
            }
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new AdminException(409, "VERSION_CONFLICT", "Thông tin tài khoản đã thay đổi. Vui lòng tải lại.");
        }
        catch (DbUpdateException ex) when (ex.InnerException is SqlException { Number: 2601 or 2627 })
        {
            throw new AdminException(409, "REQUEST_ID_REUSED", "Mã thao tác đang được xử lý. Hãy kiểm tra lại cùng yêu cầu.");
        }

        IReadOnlyList<string> oldConnections = disabled ? presence.GetValidConnectionIds([userId]) : [];
        if (disabled) sessions.RevokeAll(userId);
        var pending = false;
        async Task Attempt(Func<Task> operation)
        {
            try { await operation(); }
            catch (Exception error) { pending = true; logger.LogWarning(error, "Account runtime cleanup pending for user {UserId}", userId); }
        }
        if (disabled)
            await RevokeRuntimeSessionsAsync(userId, oldConnections, Attempt);
        await Attempt(async () =>
        {
            var peers = await db.DirectConversations.AsNoTracking().Where(c => c.UserAID == userId || c.UserBID == userId)
                .Select(c => c.UserAID == userId ? c.UserBID : c.UserAID)
                .Concat(db.Contacts.Where(c => c.UserId == userId).Select(c => c.ContactUserId))
                .Concat(db.Contacts.Where(c => c.ContactUserId == userId).Select(c => c.UserId)).Distinct().ToListAsync();
            var ids = presence.GetValidConnectionIds(peers);
            if (ids.Count > 0) await hub.Clients.Clients(ids).AccountAvailabilityChanged();
        });
        return await ResultAsync(log.Id, userId, false, pending, CancellationToken.None);
    }

    public async Task<AdminRevokeResult> RevokeSessionsAsync(int actorId, string actorSession, int userId,
        CancellationToken ct)
    {
        using var lease = await access.AcquireAsync(userId, ct);
        if (!sessions.IsValid(actorSession, actorId) || !await db.Users.AsNoTracking()
                .AnyAsync(x => x.Id == actorId && x.Role == "Admin" && !x.IsDisabled, ct))
            throw new AdminException(403, "FORBIDDEN", "Bạn không còn quyền quản trị.");

        var target = await db.Users.SingleOrDefaultAsync(x => x.Id == userId, ct)
            ?? throw new AdminException(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
        if (target.Id == actorId)
            throw new AdminException(409, "TARGET_NOT_MANAGEABLE", "Không thể thu hồi phiên của chính tài khoản đang thao tác.");

        var oldConnections = presence.GetValidConnectionIds([userId]);
        target.SessionVersion = checked(target.SessionVersion + 1);
        db.AdminAuditLogs.Add(new AdminAuditLog
        {
            RequestId = Guid.NewGuid(),
            AdminUserId = actorId,
            TargetUserId = userId,
            Action = "RevokeSessions",
            OldIsDisabled = target.IsDisabled,
            NewIsDisabled = target.IsDisabled,
            Reason = "Thu hồi toàn bộ phiên đăng nhập từ trang quản trị.",
            Detail = $"Ngắt {oldConnections.Count} kết nối SignalR đang mở",
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync(ct);

        sessions.RevokeAll(userId);
        await RevokeRuntimeSessionsAsync(userId, oldConnections, async op =>
        {
            try { await op(); }
            catch (Exception error) { logger.LogWarning(error, "Session revoke cleanup pending for user {UserId}", userId); }
        });

        return new AdminRevokeResult(ToUser(target, 0), oldConnections.Count);
    }

    public async Task<AdminUserDto> ResetPasswordAsync(int actorId, string actorSession, int userId,
        AdminResetPasswordRequest request, CancellationToken ct)
    {
        if (string.IsNullOrEmpty(request.NewPassword) || request.NewPassword.Length is < 8 or > 128)
            throw new AdminException(400, "INVALID_PASSWORD", "Mật khẩu mới phải từ 8 đến 128 ký tự.");

        using var lease = await access.AcquireAsync(userId, ct);
        if (!sessions.IsValid(actorSession, actorId) || !await db.Users.AsNoTracking()
                .AnyAsync(x => x.Id == actorId && x.Role == "Admin" && !x.IsDisabled, ct))
            throw new AdminException(403, "FORBIDDEN", "Bạn không còn quyền quản trị.");

        var target = await db.Users.SingleOrDefaultAsync(x => x.Id == userId, ct)
            ?? throw new AdminException(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
        if (target.Id == actorId || target.Role != "User")
            throw new AdminException(409, "TARGET_NOT_MANAGEABLE", "Chỉ có thể đặt lại mật khẩu cho tài khoản User.");

        target.PasswordHash = passwords.Hash(target, request.NewPassword);
        target.FailedLoginCount = 0;
        target.SessionVersion = checked(target.SessionVersion + 1);
        db.AdminAuditLogs.Add(new AdminAuditLog
        {
            RequestId = Guid.NewGuid(),
            AdminUserId = actorId,
            TargetUserId = userId,
            Action = "ResetPassword",
            OldIsDisabled = target.IsDisabled,
            NewIsDisabled = target.IsDisabled,
            Reason = string.IsNullOrWhiteSpace(request.Reason)
                ? "Đặt lại mật khẩu hỗ trợ người dùng từ trang quản trị."
                : request.Reason.Trim(),
            Detail = "Đã cấp mật khẩu mới và thu hồi toàn bộ phiên",
            CreatedAt = DateTime.UtcNow
        });
        await db.SaveChangesAsync(ct);

        var oldConnections = presence.GetValidConnectionIds([userId]);
        sessions.RevokeAll(userId);
        await RevokeRuntimeSessionsAsync(userId, oldConnections, async op =>
        {
            try { await op(); }
            catch (Exception error) { logger.LogWarning(error, "Password reset cleanup pending for user {UserId}", userId); }
        });

        return ToUser(target, 0);
    }

    public async Task<AdminUserDto> ChangeRoleAsync(int actorId, string actorSession, int userId,
        AdminRoleChangeRequest request, CancellationToken ct)
    {
        if (request.Role is not ("User" or "Admin"))
            throw new AdminException(400, "INVALID_ROLE", "Vai trò chỉ chấp nhận User hoặc Admin.");
        var reason = request.Reason.Trim();
        byte[] version;
        try { version = Convert.FromBase64String(request.ExpectedVersion); }
        catch (FormatException) { throw new AdminException(400, "INVALID_VERSION", "Phiên bản tài khoản không hợp lệ."); }
        if (version.Length != 8 || reason.Length is < 1 or > 500)
            throw new AdminException(400, "INVALID_REQUEST", "Vui lòng nhập lý do hợp lệ.");

        using var lease = await access.AcquireAsync(userId, ct);
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        if (!sessions.IsValid(actorSession, actorId) || !await db.Users.AsNoTracking()
                .AnyAsync(x => x.Id == actorId && x.Role == "Admin" && !x.IsDisabled, ct))
            throw new AdminException(403, "FORBIDDEN", "Bạn không còn quyền quản trị.");

        var target = await db.Users.SingleOrDefaultAsync(x => x.Id == userId, ct)
            ?? throw new AdminException(404, "USER_NOT_FOUND", "Không tìm thấy tài khoản.");
        if (target.Id == actorId)
            throw new AdminException(409, "SELF_ROLE_CHANGE_FORBIDDEN", "Không thể tự thay đổi vai trò của chính mình.");
        if (target.Role == request.Role)
            throw new AdminException(409, "STATE_CHANGED", "Tài khoản đã ở vai trò được yêu cầu.");
        if (!target.RowVersion.SequenceEqual(version))
            throw new AdminException(409, "VERSION_CONFLICT", "Thông tin tài khoản đã thay đổi. Vui lòng tải lại.");

        if (target.Role == "Admin" && request.Role == "User")
        {
            var remainingAdmins = await db.Users.AsNoTracking()
                .CountAsync(x => x.Role == "Admin" && !x.IsDisabled && x.Id != target.Id, ct);
            if (remainingAdmins == 0)
                throw new AdminException(409, "LAST_ADMIN", "Không thể hạ quyền quản trị viên hoạt động cuối cùng.");
        }

        var oldRole = target.Role;
        var demoted = oldRole == "Admin" && request.Role == "User";
        target.Role = request.Role;
        if (demoted) target.SessionVersion = checked(target.SessionVersion + 1);

        db.AdminAuditLogs.Add(new AdminAuditLog
        {
            RequestId = Guid.NewGuid(),
            AdminUserId = actorId,
            TargetUserId = userId,
            Action = "ChangeRole",
            OldIsDisabled = target.IsDisabled,
            NewIsDisabled = target.IsDisabled,
            Reason = reason,
            Detail = $"{oldRole} → {request.Role}",
            CreatedAt = DateTime.UtcNow
        });

        try
        {
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(CancellationToken.None);
        }
        catch (DbUpdateConcurrencyException)
        {
            throw new AdminException(409, "VERSION_CONFLICT", "Thông tin tài khoản đã thay đổi. Vui lòng tải lại.");
        }

        if (demoted)
        {
            var oldConnections = presence.GetValidConnectionIds([userId]);
            sessions.RevokeAll(userId);
            await RevokeRuntimeSessionsAsync(userId, oldConnections, async op =>
            {
                try { await op(); }
                catch (Exception error) { logger.LogWarning(error, "Role demotion cleanup pending for user {UserId}", userId); }
            });
        }

        return ToUser(target);
    }

    private async Task RevokeRuntimeSessionsAsync(int userId, IReadOnlyList<string> oldConnections,
        Func<Func<Task>, Task> attempt)
    {
        if (oldConnections.Count > 0)
            await attempt(() => hub.Clients.Clients(oldConnections).AccountUnavailable());
        await attempt(() => presenceService.RevokeUserAsync(userId, CancellationToken.None));
        await attempt(() => text.SweepAsync());
        await attempt(() => files.SweepAsync());
    }

    private async Task<AdminChangeResult> ResultAsync(long logId, int userId, bool replayed, bool pending, CancellationToken ct) =>
        new(await GetUserAsync(userId, ct), await ProjectLogs(db.AdminAuditLogs.AsNoTracking().Where(x => x.Id == logId))
            .SingleAsync(ct), replayed, pending);
}
