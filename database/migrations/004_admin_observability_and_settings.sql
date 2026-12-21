-- Additive migration for Admin observability, security audit, and runtime system settings.
-- Safe to run repeatedly on an existing PBL4 database; preserves all user and transfer history.
SET NOCOUNT ON;
SET XACT_ABORT ON;
SET ANSI_NULLS ON;
SET QUOTED_IDENTIFIER ON;
SET ANSI_PADDING ON;
SET ANSI_WARNINGS ON;
SET CONCAT_NULL_YIELDS_NULL ON;
SET ARITHABORT ON;
SET NUMERIC_ROUNDABORT OFF;

IF DB_NAME() IN (N'master', N'model', N'msdb', N'tempdb')
    THROW 51000, 'Select the PBL4 application database.', 1;
IF OBJECT_ID(N'dbo.Users', N'U') IS NULL
   OR OBJECT_ID(N'dbo.FileTransfers', N'U') IS NULL
   OR OBJECT_ID(N'dbo.AdminAuditLogs', N'U') IS NULL
    THROW 51001, 'Application schema is missing.', 1;

BEGIN TRY
BEGIN TRANSACTION;

-- 1. FileTransfers: persist transport route, negotiated protocol, failure code, and relay byte volume.
IF COL_LENGTH(N'dbo.FileTransfers', N'Transport') IS NULL
    ALTER TABLE dbo.FileTransfers ADD Transport VARCHAR(16) NULL;

IF COL_LENGTH(N'dbo.FileTransfers', N'Protocol') IS NULL
    ALTER TABLE dbo.FileTransfers ADD Protocol VARCHAR(24) NULL;

IF COL_LENGTH(N'dbo.FileTransfers', N'FailureCode') IS NULL
    ALTER TABLE dbo.FileTransfers ADD FailureCode VARCHAR(64) NULL;

IF COL_LENGTH(N'dbo.FileTransfers', N'RelayBytes') IS NULL
    ALTER TABLE dbo.FileTransfers ADD RelayBytes BIGINT NULL;

IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE object_id = OBJECT_ID(N'dbo.FileTransfers')
      AND name = N'IX_FileTransfers_CreatedAt_Stats'
)
BEGIN
    EXEC sys.sp_executesql N'
        CREATE INDEX IX_FileTransfers_CreatedAt_Stats
            ON dbo.FileTransfers(CreatedAt DESC)
            INCLUDE (Status, Transport, FileSizeBytes, RelayBytes, FailureCode);';
END;

-- 2. AdminAuditLogs: allow auditing all admin operations including global system setting updates.
DECLARE @dropSql NVARCHAR(MAX) = N'';
SELECT @dropSql = @dropSql + N'ALTER TABLE dbo.AdminAuditLogs DROP CONSTRAINT ' + QUOTENAME(name) + N';'
FROM sys.check_constraints
WHERE parent_object_id = OBJECT_ID(N'dbo.AdminAuditLogs')
  AND name IN (
      N'CK_AdminAuditLogs_NoSelf',
      N'CK_AdminAuditLogs_Action',
      N'CK_AdminAuditLogs_StateChange',
      N'CK_AdminLog_NotSelf',
      N'CK_AdminLog_ActionLogic'
  );
IF LEN(@dropSql) > 0
    EXEC sys.sp_executesql @dropSql;

IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.AdminAuditLogs')
      AND name = N'TargetUserId'
      AND is_nullable = 0
)
BEGIN
    ALTER TABLE dbo.AdminAuditLogs ALTER COLUMN TargetUserId INT NULL;
END;

IF EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id = OBJECT_ID(N'dbo.AdminAuditLogs')
      AND name = N'Action'
      AND max_length < 32
)
BEGIN
    ALTER TABLE dbo.AdminAuditLogs ALTER COLUMN Action VARCHAR(32) COLLATE Latin1_General_100_BIN2 NOT NULL;
END;

IF COL_LENGTH(N'dbo.AdminAuditLogs', N'Detail') IS NULL
    ALTER TABLE dbo.AdminAuditLogs ADD Detail NVARCHAR(500) NULL;

EXEC sys.sp_executesql N'
    ALTER TABLE dbo.AdminAuditLogs WITH CHECK ADD
        CONSTRAINT CK_AdminAuditLogs_NoSelf CHECK (TargetUserId IS NULL OR AdminUserId <> TargetUserId),
        CONSTRAINT CK_AdminAuditLogs_Action CHECK
            (Action IN (''DisableUser'',''EnableUser'',''ResetPassword'',''RevokeSessions'',''ChangeRole'',''CancelTransfer'',''UpdateSettings'')
             AND DATALENGTH(Action) = DATALENGTH(RTRIM(Action))),
        CONSTRAINT CK_AdminAuditLogs_StateChange CHECK
            ((Action = ''DisableUser'' AND OldIsDisabled = 0 AND NewIsDisabled = 1)
             OR (Action = ''EnableUser'' AND OldIsDisabled = 1 AND NewIsDisabled = 0)
             OR (Action NOT IN (''DisableUser'',''EnableUser'')));';

-- 3. Users: track last successful login and consecutive failed password attempts.
IF COL_LENGTH(N'dbo.Users', N'LastLoginAt') IS NULL
    ALTER TABLE dbo.Users ADD LastLoginAt DATETIME2(3) NULL;

IF COL_LENGTH(N'dbo.Users', N'FailedLoginCount') IS NULL
    ALTER TABLE dbo.Users ADD FailedLoginCount INT NOT NULL CONSTRAINT DF_Users_FailedLoginCount DEFAULT 0;

IF COL_LENGTH(N'dbo.Users', N'LastFailedLoginAt') IS NULL
    ALTER TABLE dbo.Users ADD LastFailedLoginAt DATETIME2(3) NULL;

-- 4. SystemSettings: runtime operational toggles managed by administrators.
IF OBJECT_ID(N'dbo.SystemSettings', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.SystemSettings
    (
        SettingKey VARCHAR(64) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT PK_SystemSettings PRIMARY KEY,
        SettingValue NVARCHAR(200) NOT NULL,
        UpdatedAt DATETIME2(3) NOT NULL CONSTRAINT DF_SystemSettings_UpdatedAt DEFAULT SYSUTCDATETIME(),
        UpdatedByUserId INT NULL CONSTRAINT FK_SystemSettings_UpdatedBy FOREIGN KEY REFERENCES dbo.Users(Id)
    );
END;

EXEC sys.sp_executesql N'
    IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = ''AllowRegistration'')
        INSERT INTO dbo.SystemSettings (SettingKey, SettingValue) VALUES (''AllowRegistration'', N''true'');
    IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = ''AllowHttpsRelay'')
        INSERT INTO dbo.SystemSettings (SettingKey, SettingValue) VALUES (''AllowHttpsRelay'', N''true'');
    IF NOT EXISTS (SELECT 1 FROM dbo.SystemSettings WHERE SettingKey = ''MaxLiveRelays'')
        INSERT INTO dbo.SystemSettings (SettingKey, SettingValue) VALUES (''MaxLiveRelays'', N''16'');';

COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF XACT_STATE() <> 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
PRINT 'Migration 004 applied successfully.';
