using System.Globalization;
using Microsoft.EntityFrameworkCore;
using PBL4.Data;
using PBL4.Models;

namespace PBL4.Services;

public sealed record RuntimeSettings(
    bool AllowRegistration,
    bool AllowHttpsRelay,
    int MaxLiveRelays,
    DateTime UpdatedAt);

public sealed class SystemSettingsService(IServiceScopeFactory scopes, ILogger<SystemSettingsService> logger)
{
    private const string KeyAllowRegistration = "AllowRegistration";
    private const string KeyAllowHttpsRelay = "AllowHttpsRelay";
    private const string KeyMaxLiveRelays = "MaxLiveRelays";

    private readonly object gate = new();
    private RuntimeSettings cached = new(true, true, 16, DateTime.UtcNow);
    private long loadedAtTicks;

    public RuntimeSettings Current
    {
        get
        {
            lock (gate) return cached;
        }
    }

    public async Task<RuntimeSettings> GetAsync(CancellationToken ct = default)
    {
        var nowTicks = Environment.TickCount64;
        lock (gate)
        {
            if (loadedAtTicks != 0 && nowTicks - loadedAtTicks < 5_000)
                return cached;
        }

        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rows = await db.SystemSettings.AsNoTracking().ToListAsync(ct);
            var map = rows.ToDictionary(x => x.SettingKey, x => x.SettingValue, StringComparer.OrdinalIgnoreCase);

            var allowRegistration = !map.TryGetValue(KeyAllowRegistration, out var regRaw) ||
                !bool.TryParse(regRaw, out var regVal) || regVal;
            var allowHttpsRelay = !map.TryGetValue(KeyAllowHttpsRelay, out var relayRaw) ||
                !bool.TryParse(relayRaw, out var relayVal) || relayVal;
            var maxRelays = map.TryGetValue(KeyMaxLiveRelays, out var maxRaw) &&
                int.TryParse(maxRaw, NumberStyles.Integer, CultureInfo.InvariantCulture, out var maxVal)
                ? Math.Clamp(maxVal, 1, 64)
                : 16;
            var updatedAt = rows.Count > 0
                ? DateTime.SpecifyKind(rows.Max(x => x.UpdatedAt), DateTimeKind.Utc)
                : DateTime.UtcNow;

            var next = new RuntimeSettings(allowRegistration, allowHttpsRelay, maxRelays, updatedAt);
            lock (gate)
            {
                cached = next;
                loadedAtTicks = Environment.TickCount64;
                return cached;
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogDebug(ex, "Falling back to cached SystemSettings");
            lock (gate)
            {
                if (loadedAtTicks == 0) loadedAtTicks = Environment.TickCount64;
                return cached;
            }
        }
    }

    public async Task<RuntimeSettings> UpdateAsync(int actorId, bool allowRegistration, bool allowHttpsRelay,
        int maxLiveRelays, string reason, CancellationToken ct = default)
    {
        var clampedMax = Math.Clamp(maxLiveRelays, 1, 64);
        var trimmedReason = reason.Trim();
        if (trimmedReason.Length is < 1 or > 500)
            throw new AdminException(400, "INVALID_REASON", "Vui lòng nhập lý do thay đổi cấu hình.");

        using var scope = scopes.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        var previous = await GetAsync(ct);
        var now = DateTime.UtcNow;

        await UpsertAsync(db, KeyAllowRegistration, allowRegistration ? "true" : "false", actorId, now, ct);
        await UpsertAsync(db, KeyAllowHttpsRelay, allowHttpsRelay ? "true" : "false", actorId, now, ct);
        await UpsertAsync(db, KeyMaxLiveRelays, clampedMax.ToString(CultureInfo.InvariantCulture), actorId, now, ct);

        var detail = string.Join("; ",
            $"Đăng ký: {(previous.AllowRegistration ? "Mở" : "Đóng")} → {(allowRegistration ? "Mở" : "Đóng")}",
            $"HTTPS Relay: {(previous.AllowHttpsRelay ? "Bật" : "Tắt")} → {(allowHttpsRelay ? "Bật" : "Tắt")}",
            $"Trần Relay: {previous.MaxLiveRelays} → {clampedMax}");

        db.AdminAuditLogs.Add(new AdminAuditLog
        {
            RequestId = Guid.NewGuid(),
            AdminUserId = actorId,
            TargetUserId = null,
            Action = "UpdateSettings",
            OldIsDisabled = false,
            NewIsDisabled = false,
            Reason = trimmedReason,
            Detail = detail,
            CreatedAt = now
        });

        await db.SaveChangesAsync(ct);

        var next = new RuntimeSettings(allowRegistration, allowHttpsRelay, clampedMax, now);
        lock (gate)
        {
            cached = next;
            loadedAtTicks = Environment.TickCount64;
        }
        return next;
    }

    private static async Task UpsertAsync(AppDbContext db, string key, string value, int actorId, DateTime now, CancellationToken ct)
    {
        var existing = await db.SystemSettings.SingleOrDefaultAsync(x => x.SettingKey == key, ct);
        if (existing is null)
        {
            db.SystemSettings.Add(new SystemSetting
            {
                SettingKey = key,
                SettingValue = value,
                UpdatedAt = now,
                UpdatedByUserId = actorId
            });
        }
        else
        {
            existing.SettingValue = value;
            existing.UpdatedAt = now;
            existing.UpdatedByUserId = actorId;
        }
    }
}
