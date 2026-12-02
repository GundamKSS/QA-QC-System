-- Central password reset temporary codes and audit trail across TRW programs (mirrors log-book).
-- Additive and idempotent: only creates [DATA_CENTER].[dbo].[PasswordReset] when DATA_CENTER exists.

IF DB_ID(N'DATA_CENTER') IS NOT NULL
BEGIN
  IF OBJECT_ID(N'[DATA_CENTER].[dbo].[PasswordReset]', N'U') IS NULL
  BEGIN
    CREATE TABLE [DATA_CENTER].[dbo].[PasswordReset] (
      ResetId          BIGINT IDENTITY(1,1) NOT NULL PRIMARY KEY,
      EmployeeNo       NVARCHAR(50) COLLATE DATABASE_DEFAULT NOT NULL,
      EmailSentTo      NVARCHAR(255) NOT NULL,
      TempPasswordHash NVARCHAR(255) NOT NULL,
      ExpiresAt        DATETIME2 NOT NULL,
      UsedAt           DATETIME2 NULL,
      FailedAttempts   INT NOT NULL CONSTRAINT DF_PasswordReset_FailedAttempts DEFAULT (0),
      ProgramCode      NVARCHAR(50) NULL,
      RequestedIp      NVARCHAR(64) NULL,
      CreatedAt        DATETIME2 NOT NULL CONSTRAINT DF_PasswordReset_CreatedAt DEFAULT (SYSDATETIME())
    );
  END;

  IF NOT EXISTS (
    SELECT 1
    FROM [DATA_CENTER].sys.indexes
    WHERE object_id = OBJECT_ID(N'[DATA_CENTER].[dbo].[PasswordReset]')
      AND name = N'IX_PasswordReset_EmployeeNo_CreatedAt'
  )
  BEGIN
    CREATE INDEX IX_PasswordReset_EmployeeNo_CreatedAt
      ON [DATA_CENTER].[dbo].[PasswordReset] (EmployeeNo, CreatedAt DESC);
  END;
END;
