
using Microsoft.EntityFrameworkCore;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.Diagnostics.HealthChecks;
using Microsoft.AspNetCore.HttpOverrides;
using System.Net;
using PBL4.Data;
using PBL4.Health;
using PBL4.Auth;
using PBL4.Realtime;
using PBL4.Services;

namespace PBL4
{
    public class Program
    {
        // Doc cau hinh, dang ky service va tao pipeline HTTP/SignalR de chay backend.
        public static void Main(string[] args)
        {
            var builder = WebApplication.CreateBuilder(args);

            var connectionString = builder.Configuration.GetConnectionString("DefaultConnection")
                ?? throw new InvalidOperationException("Connection string 'DefaultConnection' was not found.");

            // Production dung cung origin qua Nginx; chi cho phep origin khac khi duoc cau hinh ro.
            var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>()
                ?? (builder.Environment.IsDevelopment()
                    ? ["http://localhost:5173", "http://127.0.0.1:5173"] : []);

            // Chi tin mot proxy Nginx tren loopback; khong tin header do may ngoai tu gui vao.
            builder.Services.Configure<ForwardedHeadersOptions>(options =>
            {
                options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
                options.ForwardLimit = 1;
                options.KnownIPNetworks.Clear();
                options.KnownProxies.Clear();
                options.KnownProxies.Add(IPAddress.Loopback);
                options.KnownProxies.Add(IPAddress.IPv6Loopback);
            });

            // Dang ky dependency: DbContext theo request, registry phien dung chung mot instance.
            builder.Services.AddCors(options =>
            {
                options.AddPolicy("AllowReactApp",
                    policy => policy.WithOrigins(allowedOrigins)
                                    .AllowAnyMethod()
                                    .AllowAnyHeader()
                                    .WithExposedHeaders("X-File-SHA256", "X-Part-SHA256", "X-File-Relay-Sender-Key")
                                    .AllowCredentials());
            });
            builder.Services.AddDbContext<AppDbContext>(options =>
                options.UseSqlServer(connectionString));
            // Probe ready kiem tra SQL; probe live chi kiem tra tien trinh HTTP con phan hoi.
            builder.Services.AddHealthChecks().AddCheck<DatabaseHealthCheck>("sql",
                tags: ["ready"], timeout: TimeSpan.FromSeconds(5));
            builder.Services.AddControllers();
            builder.Services.AddPbl4Auth(builder.Configuration, builder.Environment);
            builder.Services.AddSingleton<MonitoringService>();
            builder.Services.AddSingleton<SystemSettingsService>();
            builder.Services.AddSingleton<SystemHealthService>();
            builder.Services.AddHostedService<MonitoringArchiveWorker>();
            builder.Services.AddSignalR(options => {
                options.AddFilter<MonitoringService>();
                options.AddFilter<RealtimeSessionFilter>();
            });
            builder.Services.AddScoped<MessageService>();
            builder.Services.AddScoped<AdminService>();
            builder.Services.AddScoped<SessionCleanup>();
            builder.Services.AddSingleton<AvatarStore>();
            builder.Services.AddSingleton<UserAccessLock>();
            builder.Services.AddScoped<MessageReceiptService>();
            builder.Services.AddSingleton<FileTransferService>();
            builder.Services.AddSingleton<TextPeerSessionService>();
            // Worker don phien text dinh ky; khong phu thuoc viec client co gui lenh dong hay khong.
            builder.Services.AddHostedService<TextPeerMonitor>();
            builder.Services.AddHostedService<FileTransferMonitor>();
            builder.Services.AddSingleton<PresenceService>();
            builder.Services.AddScoped<RealtimeSessionFilter>();
            builder.Services.AddSingleton<PresenceTracker>();
            builder.Services.AddSingleton(TimeProvider.System);
            builder.Services.AddOptions<HeartbeatOptions>()
                .BindConfiguration("Heartbeat")
                .Validate(options => options.IntervalSeconds > 0 &&
                    options.TimeoutSeconds > options.IntervalSeconds &&
                    options.CheckIntervalSeconds > 0 &&
                    options.CheckIntervalSeconds <= options.TimeoutSeconds,
                    "Heartbeat intervals must be positive and timeout must exceed the send interval.")
                .ValidateOnStart();
            builder.Services.AddHostedService<HeartbeatMonitor>();
            builder.Services.AddSingleton<TypingRateLimiter>();
            builder.Services.AddSingleton<IUserIdProvider, SubClaimUserIdProvider>();
            // Dang ky mo ta API; chi mo endpoint tai lieu trong moi truong Development.
            builder.Services.AddOpenApi();

            var app = builder.Build();

            // Phai doc scheme/IP tu proxy truoc HTTPS redirect va rate limiter theo IP.
            app.UseForwardedHeaders();

            app.UseExceptionHandler(handler => handler.Run(async context =>
            {
                await Results.Problem(statusCode: 503,
                    title: "Dịch vụ tạm thời không khả dụng. Vui lòng thử lại.",
                    extensions: new Dictionary<string, object?> { ["code"] = "SERVICE_UNAVAILABLE" })
                    .ExecuteAsync(context);
            }));
            // Khong cache token hoac ho so xac thuc o trinh duyet/proxy.
            app.Use(async (context, next) =>
            {
                if (context.Request.Path.StartsWithSegments("/api/v1"))
                    context.Response.Headers.CacheControl = "no-store";
                await next();
            });

            // Thu tu middleware quyet dinh CORS, gioi han tan suat va xac thuc truoc khi vao Hub.
            if (app.Environment.IsDevelopment())
            {
                app.MapOpenApi();
            }

            // Probe noi bo van chay HTTP de systemd kiem tra truoc khi Nginx/HTTPS san sang.
            app.UseWhen(context => !context.Request.Path.StartsWithSegments("/health"),
                branch => branch.UseHttpsRedirection());

            app.UseRouting();

            // Đo thời gian xử lý API bằng đồng hồ đơn điệu; loại dashboard để việc
            // quan sát không làm sai biểu đồ tải. Route template tránh mỗi ID tạo một nhóm.
            app.Use(async (context, next) =>
            {
                var path = context.Request.Path;
                var isBinaryRelayContent = path.StartsWithSegments("/api/v1/files") &&
                    (path.Equals("/api/v1/files/relay/diagnostics", StringComparison.OrdinalIgnoreCase) ||
                     (path.Value?.EndsWith("/relay/content", StringComparison.OrdinalIgnoreCase) ?? false) ||
                     ((path.Value?.Contains("/relay/parts/", StringComparison.OrdinalIgnoreCase) ?? false) &&
                      !(path.Value?.EndsWith("/ack", StringComparison.OrdinalIgnoreCase) ?? false)));
                if (!path.StartsWithSegments("/api") ||
                    path.StartsWithSegments("/api/v1/admin/monitoring") ||
                    isBinaryRelayContent)
                { await next(); return; }
                var start = System.Diagnostics.Stopwatch.GetTimestamp();
                var monitoring = context.RequestServices.GetRequiredService<MonitoringService>();
                monitoring.EnterHttp();
                var outcome = "ok";
                var originalRequest = context.Request.Body;
                var originalResponse = context.Response.Body;
                var input = new MeasuredStream(originalRequest);
                var output = new MeasuredStream(originalResponse);
                context.Request.Body = input;
                context.Response.Body = output;
                try { await next(); }
                catch (OperationCanceledException) { outcome = "cancelled"; throw; }
                catch { outcome = "error"; throw; }
                finally
                {
                    context.Request.Body = originalRequest;
                    context.Response.Body = originalResponse;
                    monitoring.LeaveHttp();
                    var route = (context.GetEndpoint() as RouteEndpoint)?.RoutePattern.RawText ?? "unmatched";
                    var reqUid = int.TryParse(context.User.FindFirst("sub")?.Value, out var parsedUid)
                        ? (int?)parsedUid : null;
                    var reqSource = context.Connection.RemoteIpAddress?.ToString() ?? "unknown";
                    if (context.Response.StatusCode >= 500)
                    {
                        outcome = "error";
                        monitoring.RecordHttp5xx(reqUid, reqSource, context.Request.Method + " " + route);
                    }
                    else if (context.Response.StatusCode == 429 && outcome == "ok")
                    {
                        outcome = "rate_limited";
                    }
                    else if (context.Response.StatusCode >= 400 && outcome == "ok")
                    {
                        outcome = "rejected";
                    }
                    monitoring.Record("HTTP",
                        context.Request.Method + " " + route,
                        System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds, outcome, input.Bytes, output.Bytes);
                }
            });

            app.UseCors("AllowReactApp");

            app.UseAuthentication();
            app.UseRateLimiter();
            app.UseAuthorization();

            // Cho phep probe khong can JWT; chi tra trang thai, khong tra loi SQL hay cau hinh.
            app.MapHealthChecks("/health/live", new HealthCheckOptions
            {
                Predicate = _ => false
            }).AllowAnonymous();
            app.MapHealthChecks("/health/ready", new HealthCheckOptions
            {
                Predicate = registration => registration.Tags.Contains("ready")
            }).AllowAnonymous();

            app.MapControllers();
            app.MapHub<ChatHub>("/hubs/chat", options =>
                // RealtimeSessionFilter + Heartbeat kiểm tra phiên sống; tắt CloseOnAuthenticationExpiration để làm mới JWT ngầm không ngắt SignalR/WebRTC sau 30 phút.
                options.CloseOnAuthenticationExpiration = false);

            app.Run();
        }
    }
}
