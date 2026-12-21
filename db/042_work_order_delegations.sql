/* QCheck 042 — temporary QC/QA dispatch, docs/19. All timestamps UTC. */
IF OBJECT_ID(N'dbo.work_orders', N'U') IS NULL OR OBJECT_ID(N'dbo.user_roles', N'U') IS NULL
    THROW 51042, '042 needs work_orders and user_roles.', 1;
GO
IF OBJECT_ID(N'dbo.work_order_delegations', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.work_order_delegations (
        id INT IDENTITY PRIMARY KEY,
        side CHAR(2) NOT NULL CHECK (side IN ('QC','QA')),
        granted_by BIGINT NOT NULL REFERENCES dbo.users(id),
        grant_role VARCHAR(16) NOT NULL,
        delegate_id BIGINT NOT NULL REFERENCES dbo.users(id),
        starts_at DATETIME2(0) NOT NULL,
        ends_at DATETIME2(0) NOT NULL,
        reason NVARCHAR(400) NOT NULL,
        created_at DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
        created_by AS granted_by,
        updated_at DATETIME2(0) NOT NULL DEFAULT SYSUTCDATETIME(),
        updated_by BIGINT NOT NULL REFERENCES dbo.users(id),
        revoked_at DATETIME2(0) NULL,
        revoked_by BIGINT NULL REFERENCES dbo.users(id),
        status AS (CASE WHEN revoked_at IS NULL THEN 'active' ELSE 'revoked' END),
        CHECK (granted_by <> delegate_id),
        CHECK (grant_role IN ('ADMIN', side + '_HEAD')),
        CHECK (starts_at < ends_at AND ends_at <= DATEADD(DAY,30,starts_at))
    );
    CREATE INDEX IX_delegations_schedule ON dbo.work_order_delegations(side, ends_at, starts_at) WHERE revoked_at IS NULL;
END;
GO
IF COL_LENGTH(N'dbo.work_orders', N'delegation_id') IS NULL
    ALTER TABLE dbo.work_orders ADD delegation_id INT NULL REFERENCES dbo.work_order_delegations(id);
GO
IF COL_LENGTH(N'dbo.work_orders', N'dispatch_request') IS NULL
    ALTER TABLE dbo.work_orders ADD dispatch_request UNIQUEIDENTIFIER NULL;
GO
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id=OBJECT_ID('dbo.work_orders') AND name='UX_delegated_dispatch')
    CREATE UNIQUE INDEX UX_delegated_dispatch ON dbo.work_orders(dispatch_request) WHERE dispatch_request IS NOT NULL;
GO
