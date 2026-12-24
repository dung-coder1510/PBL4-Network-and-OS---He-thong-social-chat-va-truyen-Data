namespace PBL4.Contracts;

// Chỉ nhận các giá trị đã biết. Không lưu SDP, địa chỉ, URL máy chủ hay exception của máy khách.
public sealed record IceCounts(int Host, int Srflx, int Prflx, int Relay)
{
    internal bool Valid() => Host is >= 0 and <= 65535 && Srflx is >= 0 and <= 65535 &&
        Prflx is >= 0 and <= 65535 && Relay is >= 0 and <= 65535;
}

public sealed record FileRtcConnection(
    bool LocalSdp, bool RemoteSdp, string? Gathering, string? Ice, string? Peer, string? Dtls, string? Sctp,
    string? Channel, IceCounts? Local, IceCounts? Remote, int AddErrors, int SendErrors, int? IceError,
    string? SelectedLocal, string? SelectedRemote, string? Protocol,
    int? CheckingMs, int? IceConnectedMs, int? PeerConnectedMs, string? ChannelError)
{
    private static bool CandidateType(string? type) => type is null or "host" or "srflx" or "prflx" or "relay";

    internal bool Valid() =>
        Gathering is (null or "new" or "gathering" or "complete") &&
        Ice is (null or "new" or "checking" or "connected" or "completed" or "disconnected" or "failed" or "closed") &&
        Peer is (null or "new" or "connecting" or "connected" or "disconnected" or "failed" or "closed") &&
        Dtls is (null or "new" or "connecting" or "connected" or "failed" or "closed") &&
        Sctp is (null or "connecting" or "connected" or "closed") &&
        Channel is (null or "connecting" or "open" or "closing" or "closed") &&
        Local?.Valid() == true && Remote?.Valid() == true &&
        AddErrors is >= 0 and <= 65535 && SendErrors is >= 0 and <= 65535 &&
        IceError is (null or (>= 300 and <= 799)) && CandidateType(SelectedLocal) &&
        CandidateType(SelectedRemote) && Protocol is (null or "udp" or "tcp") &&
        CheckingMs is not < 0 && IceConnectedMs is not < 0 && PeerConnectedMs is not < 0 &&
        ChannelError is (null or "sctp-failure" or "dtls-failure" or "data-channel-failure");
}

public sealed record FileRtcTrace(string? Trigger, int? ConnectionIndex, int ElapsedMs, int TimeoutMs,
    bool TurnAllowed, int ConnectionCount, FileRtcConnection[]? Connections)
{
    public FileRtcTrace? Validated(bool fallback)
    {
        if (fallback ? Trigger is not ("HANDSHAKE_TIMEOUT" or "PROGRESS_TIMEOUT" or "ICE_FAILED" or
            "PEER_FAILED" or "CHANNEL_ERROR" or "CHANNEL_CLOSED" or "CHANNEL_LIMIT" or "FRAME_LIMIT" or
            "INIT_FAILED" or "OFFER_FAILED" or "REMOTE_SDP_FAILED" or "ANSWER_FAILED" or "SIGNAL_FAILED" or
            "READY_FAILED" or "SEND_FAILED" or "TURN_DISABLED") : Trigger != null) return null;
        if (ConnectionCount is not (1 or 2 or 4) || ConnectionIndex < 0 || ConnectionIndex >= ConnectionCount ||
            ElapsedMs < 0 || TimeoutMs is not (12000 or 20000) || Connections is null ||
            Connections.Length > ConnectionCount || !Connections.All(c => c?.Valid() == true))
            return fallback ? new(Trigger, null, 0, 0, false, 0, []) : null;
        return this;
    }
}
