using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;
using PBL4.Auth;
using PBL4.Contracts;
using PBL4.Models;
using PBL4.Services;

namespace PBL4.Controllers;

public sealed partial class UsersController
{
    private async Task<User?> ActiveUserAsync(SessionRegistry sessions, CancellationToken ct)
    {
        var validated = (User)HttpContext.Items["CurrentUser"]!;
        var user = await db.Users.SingleOrDefaultAsync(u => u.Id == validated.Id, ct);
        return user is { IsDisabled: false } && user.SessionVersion == validated.SessionVersion &&
            sessions.IsValid(User.FindFirstValue("sid")!, user.Id) ? user : null;
    }

    [HttpPut("me"), Authorize, RequestSizeLimit(160_000), EnableRateLimiting("auth")]
    public async Task<ActionResult<CurrentUserDto>> UpdateProfile(UpdateProfileDto request,
        [FromServices] UserAccessLock access, [FromServices] SessionRegistry sessions,
        [FromServices] AvatarStore avatars, CancellationToken ct)
    {
        if (request.DisplayName.Any(char.IsControl) || string.IsNullOrWhiteSpace(request.DisplayName))
            return Problem(statusCode: 400, detail: "Tên hiển thị không hợp lệ.");
        if (request.AvatarRgb != null && (request.AvatarRgb.Length != AvatarStore.Bytes || request.RemoveAvatar))
            return Problem(statusCode: 400, detail: "Ảnh đại diện không hợp lệ.");

        using var lease = await access.AcquireAsync(int.Parse(User.FindFirstValue("sub")!), ct);
        var user = await ActiveUserAsync(sessions, ct);
        if (user == null) return Unauthorized();
        string? previous = user.AvatarPath;
        user.DisplayName = request.DisplayName.Trim();
        if (request.AvatarRgb != null) user.AvatarPath = await avatars.SaveAsync(request.AvatarRgb, ct);
        else if (request.RemoveAvatar) user.AvatarPath = null;

        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException)
        {
            if (previous != user.AvatarPath) avatars.Remove(user.AvatarPath);
            return ConflictResult();
        }
        catch
        {
            if (previous != user.AvatarPath) avatars.Remove(user.AvatarPath);
            throw;
        }
        if (previous != user.AvatarPath) avatars.Remove(previous);
        return Ok(CurrentUserDto.From(user));
    }

    [HttpGet("avatars/{id:guid}.png"), Authorize]
    public async Task<IActionResult> Avatar(Guid id, [FromServices] AvatarStore avatars, CancellationToken ct)
    {
        var path = AvatarStore.RelativePath(id);
        if (!await db.Users.AnyAsync(u => !u.IsDisabled && u.AvatarPath == path, ct)) return NotFound();
        Response.Headers.CacheControl = "private, no-store";
        try { return File(await System.IO.File.ReadAllBytesAsync(avatars.FullPath(id), ct), "image/png"); }
        catch (FileNotFoundException) { return NotFound(); }
        catch (DirectoryNotFoundException) { return NotFound(); }
    }

    [HttpPut("me/password"), Authorize, RequestSizeLimit(8192), EnableRateLimiting("auth")]
    public async Task<IActionResult> ChangePassword(ChangePasswordDto request, [FromServices] UserAccessLock access,
        [FromServices] SessionRegistry sessions, [FromServices] SessionCleanup cleanup,
        [FromServices] ILogger<UsersController> logger, CancellationToken ct)
    {
        using var lease = await access.AcquireAsync(int.Parse(User.FindFirstValue("sub")!), ct);
        var user = await ActiveUserAsync(sessions, ct);
        if (user == null) return Unauthorized();
        if (passwords.Verify(user, request.CurrentPassword) == PasswordVerificationResult.Failed)
            return Problem(statusCode: 400, detail: "Mật khẩu hiện tại chưa đúng.");
        if (request.CurrentPassword == request.NewPassword)
            return Problem(statusCode: 400, detail: "Mật khẩu mới phải khác mật khẩu hiện tại.");

        user.PasswordHash = passwords.Hash(user, request.NewPassword);
        user.SessionVersion = checked(user.SessionVersion + 1);
        user.FailedLoginCount = 0;
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateConcurrencyException) { return ConflictResult(); }

        var connections = presence.GetValidConnectionIds([user.Id]);
        sessions.RevokeAll(user.Id);
        await cleanup.RunAsync(user.Id, connections, async action =>
        {
            try { await action(); }
            catch (Exception e) { logger.LogWarning(e, "Session cleanup pending for {UserId}", user.Id); }
        });
        return NoContent();
    }

    private ObjectResult ConflictResult() =>
        Problem(statusCode: 409, detail: "Thông tin tài khoản vừa thay đổi. Hãy tải lại và thử lại.");
}
