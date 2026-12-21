using System.ComponentModel.DataAnnotations;

namespace PBL4.Contracts;

public sealed record AdminUserDto(
    int Id,
    string Username,
    string DisplayName,
    string Role,
    bool IsDisabled,
    bool IsOnline,
    DateTime CreatedAt,
    DateTime? LastSeenAt,
    string Version,
    DateTime? LastLoginAt = null,
    int FailedLoginCount = 0,
    DateTime? LastFailedLoginAt = null,
    int ActiveConnections = 0);

public sealed record AdminUserPageDto(IReadOnlyList<AdminUserDto> Items, int? NextCursor, int Total);

public sealed record AdminOverviewDto(int Total, int Enabled, int Disabled, int Online, DateTime UpdatedAt);

public sealed record AdminAuditDto(
    string Id,
    Guid RequestId,
    int AdminUserId,
    string AdminUsername,
    string AdminName,
    int? TargetUserId,
    string? TargetUsername,
    string? TargetName,
    string Action,
    bool OldIsDisabled,
    bool NewIsDisabled,
    string Reason,
    DateTime CreatedAt,
    string? Detail = null);

public sealed record AdminAuditPageDto(IReadOnlyList<AdminAuditDto> Items, string? NextCursor);

public sealed record AdminUserDetailDto(AdminUserDto User, IReadOnlyList<AdminAuditDto> RecentLogs);

public sealed record AdminChangeResult(
    AdminUserDto User,
    AdminAuditDto Operation,
    bool Replayed,
    bool RuntimeCleanupPending);

public sealed record AdminRevokeResult(AdminUserDto User, int RevokedConnections);

public sealed record AdminSettingsDto(
    bool AllowRegistration,
    bool AllowHttpsRelay,
    int MaxLiveRelays,
    DateTime UpdatedAt);

public sealed class AdminChangeRequest
{
    public Guid RequestId { get; set; }
    [Required, StringLength(32)] public string ExpectedVersion { get; set; } = "";
    [Required, StringLength(500)] public string Reason { get; set; } = "";
}

public sealed class AdminResetPasswordRequest
{
    [Required, StringLength(128, MinimumLength = 8)] public string NewPassword { get; set; } = "";
    [StringLength(500)] public string? Reason { get; set; }
}

public sealed class AdminRoleChangeRequest
{
    [Required] public string Role { get; set; } = "";
    [Required, StringLength(32)] public string ExpectedVersion { get; set; } = "";
    [Required, StringLength(500)] public string Reason { get; set; } = "";
}

public sealed class AdminUpdateSettingsRequest
{
    public bool AllowRegistration { get; set; } = true;
    public bool AllowHttpsRelay { get; set; } = true;
    [Range(1, 64)] public int MaxLiveRelays { get; set; } = 16;
    [Required, StringLength(500)] public string Reason { get; set; } = "";
}
