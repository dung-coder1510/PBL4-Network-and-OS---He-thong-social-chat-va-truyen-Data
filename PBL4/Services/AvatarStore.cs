using System.Buffers.Binary;
using System.IO.Compression;
using System.IO.Hashing;

namespace PBL4.Services;

// Chỉ nhận ma trận RGB kích thước cố định từ canvas. Không lưu tên, định dạng hay metadata tệp gốc.
public sealed class AvatarStore(IWebHostEnvironment environment, IConfiguration configuration, ILogger<AvatarStore> logger)
{
    public const int Size = 192;
    public const int Bytes = Size * Size * 3;
    private readonly string root = configuration["Storage:Avatars"] ??
        Path.Combine(environment.ContentRootPath, "App_Data", "avatars");

    public static string RelativePath(Guid id) => $"avatars/{id:N}.png";
    public string FullPath(Guid id) => Path.Combine(root, $"{id:N}.png");

    public async Task<string> SaveAsync(byte[] pixels, CancellationToken ct)
    {
        if (pixels.Length != Bytes) throw new ArgumentException("Invalid avatar size.");
        Directory.CreateDirectory(root);
        var id = Guid.NewGuid();
        var data = Encode(pixels);
        try
        {
            await File.WriteAllBytesAsync(FullPath(id), data, ct);
            return RelativePath(id);
        }
        catch { Remove(RelativePath(id)); throw; }
    }

    public void Remove(string? path)
    {
        if (!Guid.TryParseExact(Path.GetFileNameWithoutExtension(path), "N", out var id) ||
            path != RelativePath(id)) return;
        try { File.Delete(FullPath(id)); }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException)
        {
            logger.LogWarning(e, "Cannot remove previous avatar {Id}", id);
        }
    }

    // PNG RGB 8 bit, mỗi dòng bắt đầu bằng byte 0 (không lọc).
    private static byte[] Encode(byte[] pixels)
    {
        using var output = new MemoryStream();
        output.Write([137, 80, 78, 71, 13, 10, 26, 10]);
        void Chunk(ReadOnlySpan<byte> type, ReadOnlySpan<byte> data)
        {
            Span<byte> number = stackalloc byte[4];
            BinaryPrimitives.WriteInt32BigEndian(number, data.Length);
            output.Write(number);
            output.Write(type);
            output.Write(data);
            var crc = new Crc32();
            crc.Append(type);
            crc.Append(data);
            BinaryPrimitives.WriteUInt32BigEndian(number, crc.GetCurrentHashAsUInt32());
            output.Write(number);
        }
        Chunk("IHDR"u8, [0, 0, 0, Size, 0, 0, 0, Size, 8, 2, 0, 0, 0]);
        using var compressed = new MemoryStream();
        using (var z = new ZLibStream(compressed, CompressionLevel.Fastest, leaveOpen: true))
            for (int offset = 0; offset < Bytes; offset += Size * 3)
            {
                z.WriteByte(0);
                z.Write(pixels, offset, Size * 3);
            }
        Chunk("IDAT"u8, compressed.ToArray());
        Chunk("IEND"u8, []);
        return output.ToArray();
    }
}
