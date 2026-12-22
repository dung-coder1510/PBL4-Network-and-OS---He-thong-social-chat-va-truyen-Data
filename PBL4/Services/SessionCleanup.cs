using Microsoft.AspNetCore.SignalR;
using PBL4.Realtime;

namespace PBL4.Services;

// Dùng chung cho thao tác thu hồi của quản trị viên và khi người dùng tự đổi mật khẩu.
public sealed class SessionCleanup(PresenceService presence, IHubContext<ChatHub, IChatClient> hub,
    TextPeerSessionService text, FileTransferService files)
{
    public async Task RunAsync(int userId, IReadOnlyList<string> oldConnections, Func<Func<Task>, Task> attempt)
    {
        if (oldConnections.Count > 0)
            await attempt(() => hub.Clients.Clients(oldConnections).AccountUnavailable());
        await attempt(() => presence.RevokeUserAsync(userId, CancellationToken.None));
        await attempt(() => text.SweepAsync());
        await attempt(() => files.SweepAsync());
    }
}
