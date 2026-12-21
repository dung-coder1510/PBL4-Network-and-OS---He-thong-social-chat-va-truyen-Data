using System.Diagnostics;
using System.Globalization;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using Microsoft.EntityFrameworkCore;
using PBL4.Data;

namespace PBL4.Services;

public sealed record ServiceStatusDto(
    string Key,
    string Label,
    string Status,
    double? LatencyMs = null,
    string? Detail = null);

public sealed record OsTelemetryDto(
    DateTime StartedAt,
    long UptimeSeconds,
    double CpuPercent,
    long ProcessMemoryBytes,
    long? HostMemoryUsedBytes,
    long? HostMemoryTotalBytes,
    long? DiskFreeBytes,
    long? DiskTotalBytes);

public sealed record ServerHostDto(
    string Hostname,
    string OsName,
    string Architecture,
    string CpuModel,
    int LogicalCores,
    string DotNetVersion,
    long? OsUptimeSeconds,
    long ProcessUptimeSeconds);

public sealed record TopProcessDto(
    string Name,
    int Count,
    long MemoryBytes,
    double? PercentOfHost);

public sealed record MemoryBreakdownDto(
    long Pbl4Bytes,
    long CoreServicesBytes,
    long OtherUsedBytes,
    long FreeBytes,
    long? CacheAndBuffersBytes);

public sealed record ServerMemoryDto(
    long? TotalBytes,
    long? UsedBytes,
    long? FreeBytes,
    long? SwapTotalBytes,
    long? SwapUsedBytes,
    long ProcessWorkingSetBytes,
    long GcHeapBytes,
    MemoryBreakdownDto Breakdown,
    TopProcessDto[] TopProcesses);

public sealed record DiskVolumeDto(
    string Name,
    string Format,
    long TotalBytes,
    long UsedBytes,
    long FreeBytes);

public sealed record ServerStorageDto(
    string AppDriveName,
    long? TotalBytes,
    long? UsedBytes,
    long? FreeBytes,
    long SqlDataBytes,
    long SqlLogBytes,
    long AppFilesBytes,
    long OtherUsedBytes,
    DiskVolumeDto[] Volumes);

public sealed record ServerRuntimeDto(
    double CpuPercent,
    string? LoadAverage,
    int OsThreads,
    int ThreadPoolWorkers,
    long ThreadPoolPending,
    int GcGen0,
    int GcGen1,
    int GcGen2,
    string CpuScope);

public sealed record ServerTransferMemoryDto(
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
    long WebRtcDirectBytes,
    int WebRtcDirectSessions,
    long WebRtcTurnProcessBytes,
    long WebRtcTurnPeakBytes,
    int WebRtcTurnSessions);

public sealed record NetworkCountersDto(long ReceivedBytes, long SentBytes, int InterfaceSet);

public sealed record ServerDetailsDto(
    DateTime GeneratedAt,
    ServerHostDto Host,
    ServerMemoryDto Memory,
    ServerStorageDto Storage,
    ServerRuntimeDto Runtime,
    ServerTransferMemoryDto Transfers,
    NetworkCountersDto? Network);

public sealed class SystemHealthService(
    IServiceScopeFactory scopes,
    IConfiguration configuration,
    MonitoringService monitoring,
    FileTransferService transfers)
{
    private static readonly DateTime StartedAt = DateTime.UtcNow;
    private static readonly HashSet<string> CoreServiceProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "sqlservr", "nginx", "turnserver", "coturn"
    };
    private static readonly HashSet<string> VirtualFsFormats = new(StringComparer.OrdinalIgnoreCase)
    {
        "tmpfs", "devtmpfs", "squashfs", "overlay", "proc", "sysfs",
        "cgroup", "cgroup2", "ramfs", "efivarfs", "bpf", "devpts", "autofs", "fuse.lxcfs"
    };

    private sealed class DbFileSizeRow
    {
        public string TypeDesc { get; set; } = "";
        public long Bytes { get; set; }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MemoryStatusEx
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx lpBuffer);

    private readonly object cpuGate = new();
    private DateTime lastCpuSampleAt = DateTime.UtcNow;
    private TimeSpan lastCpuTime = Process.GetCurrentProcess().TotalProcessorTime;
    private double lastCpuPercent;
    private string cpuScope = OperatingSystem.IsLinux() ? "host" : "process";
    private (long Idle, long Total)? lastLinuxCpu;

    private readonly SemaphoreSlim probeLock = new(1, 1);
    private ServiceStatusDto[]? cachedServices;
    private long cachedServicesTicks;
    private long peakTurnProcessBytes;

    public OsTelemetryDto GetOsTelemetry()
    {
        var process = Process.GetCurrentProcess();
        var now = DateTime.UtcNow;
        var (cpuPercent, _) = SampleCpuPercent(process, now);
        var mem = ReadMemorySnapshot();
        var (diskFree, diskTotal, _) = ReadPrimaryDisk();

        return new OsTelemetryDto(
            StartedAt,
            Math.Max(0, (long)(now - StartedAt).TotalSeconds),
            cpuPercent,
            process.WorkingSet64,
            mem.UsedBytes,
            mem.TotalBytes,
            diskFree,
            diskTotal);
    }

    public async Task<ServerDetailsDto> GetServerDetailsAsync(CancellationToken ct = default)
    {
        var process = Process.GetCurrentProcess();
        var now = DateTime.UtcNow;
        var (cpuPercent, scope) = SampleCpuPercent(process, now);
        var mem = ReadMemorySnapshot();
        var (diskFree, diskTotal, appDriveName) = ReadPrimaryDisk();
        var volumes = ReadFixedDiskVolumes();
        var (sqlDataBytes, sqlLogBytes) = await ReadSqlDatabaseSizesAsync(ct);
        var appFilesBytes = ReadAppFilesSize();
        var (topProcesses, coreServicesBytes, turnProcessBytes) = ScanProcessMemory(process.Id, mem.TotalBytes);
        var transferMem = await transfers.GetTransferMemorySnapshotAsync(ct);
        UpdatePeak(ref peakTurnProcessBytes, turnProcessBytes);

        var pbl4Bytes = process.WorkingSet64;
        var hostTotal = mem.TotalBytes ?? pbl4Bytes;
        var hostUsed = mem.UsedBytes ?? (pbl4Bytes + coreServicesBytes);
        var hostFree = mem.FreeBytes ?? Math.Max(0, hostTotal - hostUsed);
        var otherMemBytes = Math.Max(0, hostUsed - pbl4Bytes - coreServicesBytes);

        var diskUsed = diskTotal.HasValue && diskFree.HasValue ? Math.Max(0, diskTotal.Value - diskFree.Value) : (long?)null;
        var diskOtherBytes = diskUsed.HasValue
            ? Math.Max(0, diskUsed.Value - sqlDataBytes - sqlLogBytes - appFilesBytes)
            : 0L;

        var hostInfo = new ServerHostDto(
            Environment.MachineName,
            ReadOsFriendlyName(),
            RuntimeInformation.OSArchitecture.ToString(),
            ReadCpuModel(),
            Environment.ProcessorCount,
            RuntimeInformation.FrameworkDescription,
            ReadOsUptimeSeconds(),
            Math.Max(0, (long)(now - StartedAt).TotalSeconds));

        var memoryDto = new ServerMemoryDto(
            mem.TotalBytes,
            mem.UsedBytes,
            mem.FreeBytes,
            mem.SwapTotalBytes,
            mem.SwapUsedBytes,
            pbl4Bytes,
            GC.GetTotalMemory(false),
            new MemoryBreakdownDto(pbl4Bytes, coreServicesBytes, otherMemBytes, hostFree, mem.CacheAndBuffersBytes),
            topProcesses);

        var storageDto = new ServerStorageDto(
            appDriveName,
            diskTotal,
            diskUsed,
            diskFree,
            sqlDataBytes,
            sqlLogBytes,
            appFilesBytes,
            diskOtherBytes,
            volumes);

        var runtimeDto = new ServerRuntimeDto(
            cpuPercent,
            ReadLinuxLoadAverage(),
            SafeThreadCount(process),
            ThreadPool.ThreadCount,
            ThreadPool.PendingWorkItemCount,
            GC.CollectionCount(0),
            GC.CollectionCount(1),
            GC.CollectionCount(2),
            scope);

        var transfersDto = new ServerTransferMemoryDto(
            transferMem.HttpsCurrentBytes,
            transferMem.HttpsPeakBytes,
            transferMem.HttpsMultipartBytes,
            transferMem.HttpsMultipartParts,
            transferMem.HttpsMultipartCapBytes,
            transferMem.HttpsStreamAllocatedBytes,
            transferMem.HttpsStreamInFlightBytes,
            transferMem.HttpsActiveSessions,
            transferMem.HttpsTransferringSessions,
            transferMem.MaxLiveRelays,
            0,
            transferMem.WebRtcDirectSessions,
            turnProcessBytes,
            Math.Max(turnProcessBytes, Interlocked.Read(ref peakTurnProcessBytes)),
            transferMem.WebRtcTurnSessions);

        return new ServerDetailsDto(now, hostInfo, memoryDto, storageDto, runtimeDto, transfersDto, ReadNetworkCounters());
    }

    // Publish aggregate counters only. A changed adapter set invalidates the next rate sample.
    private static NetworkCountersDto? ReadNetworkCounters()
    {
        try
        {
            long received = 0, sent = 0;
            var interfaces = NetworkInterface.GetAllNetworkInterfaces()
                .Where(n => n.OperationalStatus == OperationalStatus.Up && n.NetworkInterfaceType != NetworkInterfaceType.Loopback)
                .OrderBy(n => n.Id, StringComparer.Ordinal).ToArray();
            if (interfaces.Length == 0) return null;
            var adapters = new HashCode();
            foreach (var adapter in interfaces)
            {
                var stats = adapter.GetIPStatistics();
                adapters.Add(adapter.Id);
                received += stats.BytesReceived;
                sent += stats.BytesSent;
            }
            return new NetworkCountersDto(received, sent, adapters.ToHashCode());
        }
        catch (Exception ex) when (ex is NetworkInformationException or NotSupportedException or IOException or UnauthorizedAccessException)
        {
            return null;
        }
    }

    public async Task<ServiceStatusDto[]> GetServicesHealthAsync(CancellationToken ct = default)
    {
        var nowTicks = Environment.TickCount64;
        if (cachedServices is not null && nowTicks - cachedServicesTicks < 8_000)
            return UpdateSignalRService(cachedServices);

        await probeLock.WaitAsync(ct);
        try
        {
            if (cachedServices is not null && Environment.TickCount64 - cachedServicesTicks < 8_000)
                return UpdateSignalRService(cachedServices);

            var sqlTask = ProbeSqlAsync(ct);
            var turnTask = ProbeTurnAsync(ct);
            await Task.WhenAll(sqlTask, turnTask);

            var signalr = BuildSignalRStatus();
            var api = new ServiceStatusDto("api", "HTTP API", "healthy", null,
                $"{monitoring.ActiveHttpCount} đang xử lý");

            cachedServices = [api, sqlTask.Result, signalr, turnTask.Result];
            cachedServicesTicks = Environment.TickCount64;
            return cachedServices;
        }
        finally
        {
            probeLock.Release();
        }
    }

    private ServiceStatusDto[] UpdateSignalRService(ServiceStatusDto[] services)
    {
        var next = services.ToArray();
        next[2] = BuildSignalRStatus();
        return next;
    }

    private ServiceStatusDto BuildSignalRStatus()
    {
        var (totalConnections, connectedUsers) = monitoring.GetConnectionSummary();
        return new ServiceStatusDto("signalr", "SignalR Hub", "healthy", null,
            $"{totalConnections} kết nối ({connectedUsers} user)");
    }

    private async Task<ServiceStatusDto> ProbeSqlAsync(CancellationToken ct)
    {
        var start = Stopwatch.GetTimestamp();
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var ok = await db.Database.CanConnectAsync(ct);
            var ms = Math.Round(Stopwatch.GetElapsedTime(start).TotalMilliseconds, 1);
            return ok
                ? new ServiceStatusDto("sql", "SQL Server", "healthy", ms, $"{ms} ms")
                : new ServiceStatusDto("sql", "SQL Server", "error", ms, "Mất kết nối");
        }
        catch
        {
            return new ServiceStatusDto("sql", "SQL Server", "error", null, "Lỗi truy vấn");
        }
    }

    private async Task<ServiceStatusDto> ProbeTurnAsync(CancellationToken ct)
    {
        var urls = configuration.GetSection("WebRtc:IceServers")
            .GetChildren()
            .SelectMany(x => x.GetSection("Urls").Get<string[]>() ?? [])
            .ToArray();

        var target = urls.FirstOrDefault(u => u.StartsWith("turn:", StringComparison.OrdinalIgnoreCase) ||
                                              u.StartsWith("turns:", StringComparison.OrdinalIgnoreCase))
                  ?? urls.FirstOrDefault(u => u.StartsWith("stun:", StringComparison.OrdinalIgnoreCase));

        if (string.IsNullOrWhiteSpace(target))
            return new ServiceStatusDto("turn", "STUN/TURN", "unconfigured", null, "Chưa cấu hình");

        if (!TryParseIceEndpoint(target, out var host, out var port, out var isTurn))
            return new ServiceStatusDto("turn", "STUN/TURN", "unconfigured", null, target);

        var start = Stopwatch.GetTimestamp();
        try
        {
            using var tcp = new TcpClient();
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(800);
            await tcp.ConnectAsync(host, port, timeoutCts.Token);
            var ms = Math.Round(Stopwatch.GetElapsedTime(start).TotalMilliseconds, 1);
            return new ServiceStatusDto("turn", isTurn ? "STUN/TURN" : "STUN", "healthy", ms, $"{host}:{port}");
        }
        catch
        {
            return new ServiceStatusDto("turn", isTurn ? "STUN/TURN" : "STUN", "degraded", null, $"Không kết nối {host}:{port}");
        }
    }

    private static bool TryParseIceEndpoint(string raw, out string host, out int port, out bool isTurn)
    {
        host = "";
        port = 3478;
        isTurn = raw.StartsWith("turn", StringComparison.OrdinalIgnoreCase);
        var defaultPort = raw.StartsWith("turns:", StringComparison.OrdinalIgnoreCase) ? 5349 : 3478;

        var idx = raw.IndexOf(':');
        if (idx < 0) return false;
        var rest = raw[(idx + 1)..];
        var queryIdx = rest.IndexOf('?');
        if (queryIdx >= 0) rest = rest[..queryIdx];
        rest = rest.Trim('/');
        if (string.IsNullOrWhiteSpace(rest)) return false;

        var colonIdx = rest.LastIndexOf(':');
        if (colonIdx > 0 && int.TryParse(rest[(colonIdx + 1)..], out var parsedPort))
        {
            host = rest[..colonIdx].Trim('[', ']');
            port = parsedPort;
        }
        else
        {
            host = rest.Trim('[', ']');
            port = defaultPort;
        }
        return !string.IsNullOrWhiteSpace(host);
    }

    private (double Percent, string Scope) SampleCpuPercent(Process process, DateTime now)
    {
        lock (cpuGate)
        {
            var elapsedMs = (now - lastCpuSampleAt).TotalMilliseconds;
            if (elapsedMs >= 500)
            {
                double cpuPercent;
                if (TryReadLinuxCpuPercent(out var hostCpu))
                {
                    cpuScope = "host";
                    cpuPercent = hostCpu;
                }
                else
                {
                    cpuScope = "process";
                    var currentCpuTime = process.TotalProcessorTime;
                    var deltaCpuMs = (currentCpuTime - lastCpuTime).TotalMilliseconds;
                    lastCpuTime = currentCpuTime;
                    cpuPercent = Math.Clamp(deltaCpuMs / (elapsedMs * Environment.ProcessorCount) * 100.0, 0, 100);
                }
                lastCpuSampleAt = now;
                lastCpuPercent = Math.Round(cpuPercent, 1);
            }
            return (lastCpuPercent, cpuScope);
        }
    }

    private bool TryReadLinuxCpuPercent(out double percent)
    {
        percent = 0;
        if (!OperatingSystem.IsLinux() || !File.Exists("/proc/stat")) return false;
        try
        {
            var firstLine = File.ReadLines("/proc/stat").FirstOrDefault();
            if (firstLine is null || !firstLine.StartsWith("cpu ", StringComparison.Ordinal)) return false;
            var parts = firstLine.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 5) return false;

            long total = 0;
            for (var i = 1; i < parts.Length; i++)
                if (long.TryParse(parts[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out var val))
                    total += val;
            long.TryParse(parts[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out var idle);
            if (parts.Length > 5 && long.TryParse(parts[5], NumberStyles.Integer, CultureInfo.InvariantCulture, out var iowait))
                idle += iowait;

            if (lastLinuxCpu is { } prev)
            {
                var dTotal = total - prev.Total;
                var dIdle = idle - prev.Idle;
                if (dTotal > 0)
                    percent = Math.Clamp((double)(dTotal - dIdle) / dTotal * 100.0, 0, 100);
            }
            lastLinuxCpu = (idle, total);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private sealed record MemorySnapshot(
        long? UsedBytes,
        long? TotalBytes,
        long? FreeBytes,
        long? SwapTotalBytes,
        long? SwapUsedBytes,
        long? CacheAndBuffersBytes);

    private static MemorySnapshot ReadMemorySnapshot()
    {
        if (OperatingSystem.IsLinux() && File.Exists("/proc/meminfo"))
        {
            try
            {
                long totalKb = 0, availKb = 0, buffersKb = 0, cachedKb = 0, swapTotalKb = 0, swapFreeKb = 0;
                foreach (var line in File.ReadLines("/proc/meminfo"))
                {
                    if (line.StartsWith("MemTotal:", StringComparison.Ordinal)) totalKb = ParseMemInfoKb(line);
                    else if (line.StartsWith("MemAvailable:", StringComparison.Ordinal)) availKb = ParseMemInfoKb(line);
                    else if (line.StartsWith("Buffers:", StringComparison.Ordinal)) buffersKb = ParseMemInfoKb(line);
                    else if (line.StartsWith("Cached:", StringComparison.Ordinal)) cachedKb = ParseMemInfoKb(line);
                    else if (line.StartsWith("SwapTotal:", StringComparison.Ordinal)) swapTotalKb = ParseMemInfoKb(line);
                    else if (line.StartsWith("SwapFree:", StringComparison.Ordinal)) swapFreeKb = ParseMemInfoKb(line);
                }
                if (totalKb > 0)
                {
                    var total = totalKb * 1024;
                    var free = availKb * 1024;
                    var used = Math.Max(0, total - free);
                    var swapTotal = swapTotalKb * 1024;
                    var swapUsed = Math.Max(0, swapTotal - swapFreeKb * 1024);
                    var cacheBuf = (buffersKb + cachedKb) * 1024;
                    return new(used, total, free, swapTotal, swapUsed, cacheBuf);
                }
            }
            catch { }
        }

        if (OperatingSystem.IsWindows())
        {
            try
            {
                var status = new MemoryStatusEx { dwLength = (uint)Marshal.SizeOf<MemoryStatusEx>() };
                if (GlobalMemoryStatusEx(ref status) && status.ullTotalPhys > 0)
                {
                    var total = (long)Math.Min(long.MaxValue, status.ullTotalPhys);
                    var free = (long)Math.Min(long.MaxValue, status.ullAvailPhys);
                    var used = Math.Max(0, total - free);
                    var swapTotal = (long)Math.Min(long.MaxValue, status.ullTotalPageFile);
                    var swapAvail = (long)Math.Min(long.MaxValue, status.ullAvailPageFile);
                    var swapUsed = Math.Max(0, swapTotal - swapAvail);
                    return new(used, total, free, swapTotal, swapUsed, null);
                }
            }
            catch { }
        }

        var gcInfo = GC.GetGCMemoryInfo();
        var totalAvailable = gcInfo.TotalAvailableMemoryBytes;
        return totalAvailable > 0
            ? new(null, totalAvailable, null, null, null, null)
            : new(null, null, null, null, null, null);
    }

    private static long ParseMemInfoKb(string line)
    {
        var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length >= 2 && long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var kb) ? kb : 0;
    }

    private static (long? Free, long? Total, string DriveName) ReadPrimaryDisk()
    {
        try
        {
            var root = Path.GetPathRoot(AppContext.BaseDirectory);
            if (string.IsNullOrEmpty(root)) return (null, null, "/");
            var drive = new DriveInfo(root);
            return drive.IsReady ? (drive.AvailableFreeSpace, drive.TotalSize, drive.Name) : (null, null, drive.Name);
        }
        catch
        {
            return (null, null, "/");
        }
    }

    private static DiskVolumeDto[] ReadFixedDiskVolumes()
    {
        var results = new List<DiskVolumeDto>();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            foreach (var drive in DriveInfo.GetDrives())
            {
                try
                {
                    if (!drive.IsReady) continue;
                    if (drive.DriveType is not (DriveType.Fixed or DriveType.Network)) continue;
                    if (VirtualFsFormats.Contains(drive.DriveFormat)) continue;
                    if (drive.TotalSize < 100L * 1024 * 1024) continue;

                    var dedupKey = $"{drive.DriveFormat}:{drive.TotalSize}:{drive.AvailableFreeSpace}";
                    if (!seen.Add(dedupKey) && OperatingSystem.IsLinux()) continue;

                    var used = Math.Max(0, drive.TotalSize - drive.AvailableFreeSpace);
                    results.Add(new(drive.Name, drive.DriveFormat, drive.TotalSize, used, drive.AvailableFreeSpace));
                }
                catch { }
            }
        }
        catch { }

        return results.OrderBy(v => v.Name, StringComparer.OrdinalIgnoreCase).Take(6).ToArray();
    }

    private async Task<(long DataBytes, long LogBytes)> ReadSqlDatabaseSizesAsync(CancellationToken ct)
    {
        try
        {
            using var scope = scopes.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rows = await db.Database
                .SqlQueryRaw<DbFileSizeRow>("SELECT type_desc AS TypeDesc, CAST(size AS BIGINT) * 8192 AS Bytes FROM sys.database_files")
                .ToListAsync(ct);

            var data = rows.Where(x => !string.Equals(x.TypeDesc, "LOG", StringComparison.OrdinalIgnoreCase)).Sum(x => x.Bytes);
            var log = rows.Where(x => string.Equals(x.TypeDesc, "LOG", StringComparison.OrdinalIgnoreCase)).Sum(x => x.Bytes);
            return (data, log);
        }
        catch
        {
            return (0, 0);
        }
    }

    private long ReadAppFilesSize()
    {
        long total = SumDirectorySize(AppContext.BaseDirectory);
        var archiveDir = configuration["Monitoring:ArchiveDirectory"];
        if (!string.IsNullOrWhiteSpace(archiveDir) &&
            !archiveDir.StartsWith(AppContext.BaseDirectory, StringComparison.OrdinalIgnoreCase))
        {
            total += SumDirectorySize(archiveDir);
        }
        return total;
    }

    private static long SumDirectorySize(string path)
    {
        if (string.IsNullOrWhiteSpace(path) || !Directory.Exists(path)) return 0;
        long total = 0;
        var count = 0;
        try
        {
            foreach (var file in Directory.EnumerateFiles(path, "*", new EnumerationOptions
            {
                RecurseSubdirectories = true,
                IgnoreInaccessible = true
            }))
            {
                try { total += new FileInfo(file).Length; } catch { }
                if (++count >= 5000) break;
            }
        }
        catch { }
        return total;
    }

    private static (TopProcessDto[] Top, long CoreServicesBytes, long TurnProcessBytes) ScanProcessMemory(
        int currentPid, long? hostTotalBytes)
    {
        var grouped = new Dictionary<string, (int Count, long Bytes)>(StringComparer.OrdinalIgnoreCase);
        long coreServices = 0;
        long turnProcessBytes = 0;

        foreach (var proc in Process.GetProcesses())
        {
            using (proc)
            {
                try
                {
                    var pid = proc.Id;
                    var name = proc.ProcessName;
                    var mem = proc.WorkingSet64;
                    if (mem <= 0) continue;

                    if (grouped.TryGetValue(name, out var existing))
                        grouped[name] = (existing.Count + 1, existing.Bytes + mem);
                    else
                        grouped[name] = (1, mem);

                    if (pid != currentPid && CoreServiceProcesses.Contains(name))
                    {
                        coreServices += mem;
                        if (name.Equals("turnserver", StringComparison.OrdinalIgnoreCase) ||
                            name.Equals("coturn", StringComparison.OrdinalIgnoreCase))
                        {
                            turnProcessBytes += mem;
                        }
                    }
                }
                catch { }
            }
        }

        var top = grouped
            .OrderByDescending(kv => kv.Value.Bytes)
            .Take(6)
            .Select(kv => new TopProcessDto(
                kv.Key,
                kv.Value.Count,
                kv.Value.Bytes,
                hostTotalBytes is > 0 ? Math.Round((double)kv.Value.Bytes / hostTotalBytes.Value * 100.0, 1) : null))
            .ToArray();

        return (top, coreServices, turnProcessBytes);
    }

    private static void UpdatePeak(ref long peak, long candidate)
    {
        long current;
        while (candidate > (current = Interlocked.Read(ref peak)))
        {
            if (Interlocked.CompareExchange(ref peak, candidate, current) == current)
                break;
        }
    }

    private static string ReadOsFriendlyName()
    {
        if (OperatingSystem.IsLinux() && File.Exists("/etc/os-release"))
        {
            try
            {
                foreach (var line in File.ReadLines("/etc/os-release"))
                {
                    if (line.StartsWith("PRETTY_NAME=", StringComparison.Ordinal))
                        return line["PRETTY_NAME=".Length..].Trim(' ', '"', '\'');
                }
            }
            catch { }
        }
        return RuntimeInformation.OSDescription.Trim();
    }

    private static string ReadCpuModel()
    {
        if (OperatingSystem.IsLinux() && File.Exists("/proc/cpuinfo"))
        {
            try
            {
                foreach (var line in File.ReadLines("/proc/cpuinfo"))
                {
                    if (line.StartsWith("model name", StringComparison.OrdinalIgnoreCase))
                    {
                        var colon = line.IndexOf(':');
                        if (colon >= 0) return line[(colon + 1)..].Trim();
                    }
                }
            }
            catch { }
        }

        var envId = Environment.GetEnvironmentVariable("PROCESSOR_IDENTIFIER");
        return !string.IsNullOrWhiteSpace(envId)
            ? envId.Trim()
            : $"{RuntimeInformation.ProcessArchitecture} CPU";
    }

    private static long? ReadOsUptimeSeconds()
    {
        if (OperatingSystem.IsLinux() && File.Exists("/proc/uptime"))
        {
            try
            {
                var content = File.ReadAllText("/proc/uptime");
                var first = content.Split(' ', StringSplitOptions.RemoveEmptyEntries).FirstOrDefault();
                if (double.TryParse(first, NumberStyles.Float, CultureInfo.InvariantCulture, out var secs))
                    return Math.Max(0, (long)secs);
            }
            catch { }
        }

        return Math.Max(0, Environment.TickCount64 / 1000);
    }

    private static string? ReadLinuxLoadAverage()
    {
        if (!OperatingSystem.IsLinux() || !File.Exists("/proc/loadavg")) return null;
        try
        {
            var parts = File.ReadAllText("/proc/loadavg").Split(' ', StringSplitOptions.RemoveEmptyEntries);
            return parts.Length >= 3 ? $"{parts[0]} / {parts[1]} / {parts[2]}" : null;
        }
        catch
        {
            return null;
        }
    }

    private static int SafeThreadCount(Process process)
    {
        try { return process.Threads.Count; }
        catch { return 0; }
    }
}
