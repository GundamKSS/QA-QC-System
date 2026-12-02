/*
  QCheck — 034: FG product codes, plan factory-arrival deadline, and QIR defect rework summaries (SQL Server)
  Spec: UAT Test Feedback 27 Nov 2026 & รหัส_FG.xlsx (User confirmed 1 Dec 2026)
  - Adds dbo.models.fg_code and backfills clean FG1004-xxxxxx mappings
  - Adds dbo.plans.qc_deadline computed from receipt_date (วันที่สินค้าเข้าโรงงาน)
  - Adds dbo.plan_defect_summaries for per-plan per-defect QIR Section 3 rework method, advice, and costs
  - Idempotent; never modifies previously applied migrations
*/

IF OBJECT_ID(N'dbo.models', N'U') IS NULL
    THROW 51034, '034 needs dbo.models (run 004 first).', 1;
IF OBJECT_ID(N'dbo.plans', N'U') IS NULL
    THROW 51034, '034 needs dbo.plans (run 009 first).', 1;
IF OBJECT_ID(N'dbo.defects', N'U') IS NULL
    THROW 51034, '034 needs dbo.defects (run 006 first).', 1;
IF OBJECT_ID(N'dbo.users', N'U') IS NULL
    THROW 51034, '034 needs dbo.users (run 001 first).', 1;
GO

/* 1. รหัสสินค้า FG บนตาราง dbo.models */
IF COL_LENGTH(N'dbo.models', N'fg_code') IS NULL
    ALTER TABLE dbo.models ADD fg_code NVARCHAR(64) NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_models_fg_code' AND object_id = OBJECT_ID(N'dbo.models'))
    CREATE INDEX IX_models_fg_code ON dbo.models (fg_code) WHERE fg_code IS NOT NULL;
GO

/* Backfill รหัสสินค้า FG จากไฟล์ รหัส_FG.xlsx เฉพาะแถวที่ยังว่าง */
DECLARE @fg_seed TABLE (
    code    NVARCHAR(64) NOT NULL,
    fg_code NVARCHAR(64) NOT NULL
);

INSERT INTO @fg_seed (code, fg_code) VALUES
    (N'AX-2550', N'FG1004-000205'),
    (N'TGA21-100M', N'FG1004-000471'),
    (N'TGA22-100M', N'FG1004-000472'),
    (N'TGA22-150M', N'FG1004-000473'),
    (N'TGA33-150M', N'FG1004-000474'),
    (N'TGA33-270M', N'FG1004-000475'),
    (N'JAGUAR-25', N'FG1004-000514'),
    (N'JAGUAR-50', N'FG1004-000515'),
    (N'TGA21-100', N'FG1004-000518'),
    (N'TGA33-270', N'FG1004-000520'),
    (N'TGA2-58M', N'FG1004-000523'),
    (N'TGA2-70M', N'FG1004-000524'),
    (N'JOS-09', N'FG1004-000553'),
    (N'JOS-25', N'FG1004-000554'),
    (N'JOS-150', N'FG1004-000555'),
    (N'JOS-250', N'FG1004-000556'),
    (N'JOS-370', N'FG1004-000557'),
    (N'FALCON-130M', N'FG1004-000560'),
    (N'FALCON-260M', N'FG1004-000561'),
    (N'FALCON-21100M', N'FG1004-000562'),
    (N'FALCON-22150M', N'FG1004-000563'),
    (N'FALCON-33200M', N'FG1004-000564'),
    (N'TGA22-150', N'FG1004-000568'),
    (N'JAGUAR-120', N'FG1004-000588'),
    (N'JAGUAR-150', N'FG1004-000589'),
    (N'CM-2525', N'FG1004-000592'),
    (N'CM-2550', N'FG1004-000593'),
    (N'FORCE-35', N'FG1004-000677'),
    (N'FORCE 35', N'FG1004-000677'),
    (N'FORCE-55', N'FG1004-000678'),
    (N'FORCE 55', N'FG1004-000678'),
    (N'FORCE-120', N'FG1004-000679'),
    (N'FORCE 120', N'FG1004-000679'),
    (N'FORCE-160', N'FG1004-000680'),
    (N'FORCE 160', N'FG1004-000680'),
    (N'CX-2525H', N'FG1004-000720'),
    (N'CX-2550H', N'FG1004-000721'),
    (N'HUSH-25', N'FG1004-000724'),
    (N'HUSH 25', N'FG1004-000724'),
    (N'HUSH-50', N'FG1004-000725'),
    (N'HUSH 50', N'FG1004-000725'),
    (N'HUSH-100', N'FG1004-000726'),
    (N'HUSH 100', N'FG1004-000726'),
    (N'CHEETAH-25', N'FG1004-000821'),
    (N'CHEETAH-50', N'FG1004-000822'),
    (N'LYNX 25', N'FG1004-000831'),
    (N'LYNX 250', N'FG1004-000832'),
    (N'EAGLE-25', N'FG1004-000833'),
    (N'EAGLE-50', N'FG1004-000834'),
    (N'HAWK 30', N'FG1004-000837'),
    (N'HAWK 50', N'FG1004-000838'),
    (N'HAWK 250', N'FG1004-000839'),
    (N'PXB2-70M', N'FG1004-000903'),
    (N'FORCE-BL', N'FG1004-000952'),
    (N'ZP-OF25', N'FG1004-000980'),
    (N'ZP-OF50', N'FG1004-000981'),
    (N'ZD-25', N'FG1004-000982'),
    (N'ZD-50', N'FG1004-000983'),
    (N'CLOUD', N'FG1004-000986'),
    (N'FORCE-35 MARK II', N'FG1004-000992'),
    (N'FORCE-35 MASK II', N'FG1004-000992'),
    (N'FORCE-55 MARK II', N'FG1004-000993'),
    (N'FORCE-120 MARK II', N'FG1004-000994'),
    (N'FORCE-160 MARK II', N'FG1004-000995'),
    (N'TGN25-340M', N'FG1004-001001'),
    (N'TGN375-340M', N'FG1004-001015'),
    (N'TGN310-340M', N'FG1004-001016'),
    (N'TGN310-500M', N'FG1004-001017'),
    (N'JAGUAR-50-1', N'FG1004-001030'),
    (N'JAGUAR-100', N'FG1004-001031'),
    (N'PXO-25', N'FG1004-001096'),
    (N'PXO-50', N'FG1004-001097'),
    (N'PXD-25', N'FG1004-001098'),
    (N'PXD-50', N'FG1004-001099'),
    (N'PXB21-100M', N'FG1004-001100'),
    (N'PXB22-150M', N'FG1004-001101'),
    (N'PHO-25', N'FG1004-001154');

UPDATE m
   SET m.fg_code = s.fg_code,
       m.updated_at = SYSUTCDATETIME()
  FROM dbo.models m
  JOIN @fg_seed s ON UPPER(m.code) = UPPER(s.code)
 WHERE m.fg_code IS NULL;
GO

/* 2. กำหนดตรวจระดับรายแผน (ผูกกับวันที่สินค้าเข้าโรงงาน receipt_date) */
IF COL_LENGTH(N'dbo.plans', N'qc_deadline') IS NULL
    ALTER TABLE dbo.plans ADD qc_deadline DATE NULL;
GO

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = N'IX_plans_qc_deadline' AND object_id = OBJECT_ID(N'dbo.plans'))
    CREATE INDEX IX_plans_qc_deadline ON dbo.plans (qc_deadline) WHERE qc_deadline IS NOT NULL;
GO

DECLARE @deadline_days INT = TRY_CAST(
    (SELECT TOP (1) setting_value FROM dbo.settings WHERE setting_key = 'invoice_qc_deadline_days' AND is_active = 1)
    AS INT
);
IF @deadline_days IS NULL OR @deadline_days < 0
    SET @deadline_days = 90;

UPDATE p
   SET p.qc_deadline = DATEADD(DAY, @deadline_days, p.receipt_date)
  FROM dbo.plans p
  JOIN dbo.receipt_docs d ON d.id = p.receipt_doc_id
 WHERE p.qc_deadline IS NULL
   AND p.receipt_date IS NOT NULL
   AND d.doc_type = 'INVOICE';
GO

/* 3. ตารางบันทึกวิธีแก้ไข คำแนะนำ และค่าแรง/ค่าอะไหล่/ค่าวัสดุในรายงาน QIR ส่วนที่ 3 (ต่อแผน + อาการ) */
IF OBJECT_ID(N'dbo.plan_defect_summaries', N'U') IS NULL
BEGIN
    CREATE TABLE dbo.plan_defect_summaries (
        id              BIGINT         IDENTITY(1,1) NOT NULL,
        plan_id         BIGINT         NOT NULL,
        defect_id       INT            NOT NULL,
        fix_method      NVARCHAR(400)  NULL,
        recommendation  NVARCHAR(1000) NULL,
        material_cost   DECIMAL(12, 2) NULL,
        parts_cost      DECIMAL(12, 2) NULL,
        labor_cost      DECIMAL(12, 2) NULL,
        is_active       BIT            NOT NULL CONSTRAINT DF_plan_defect_summaries_is_active DEFAULT (1),
        created_at      DATETIME2(0)   NOT NULL CONSTRAINT DF_plan_defect_summaries_created_at DEFAULT (SYSUTCDATETIME()),
        created_by      BIGINT         NULL,
        updated_at      DATETIME2(0)   NOT NULL CONSTRAINT DF_plan_defect_summaries_updated_at DEFAULT (SYSUTCDATETIME()),
        updated_by      BIGINT         NULL,
        CONSTRAINT PK_plan_defect_summaries PRIMARY KEY CLUSTERED (id),
        CONSTRAINT UQ_plan_defect_summaries_plan_defect UNIQUE (plan_id, defect_id),
        CONSTRAINT FK_plan_defect_summaries_plan FOREIGN KEY (plan_id) REFERENCES dbo.plans (id),
        CONSTRAINT FK_plan_defect_summaries_defect FOREIGN KEY (defect_id) REFERENCES dbo.defects (id),
        CONSTRAINT FK_plan_defect_summaries_created_by FOREIGN KEY (created_by) REFERENCES dbo.users (id),
        CONSTRAINT FK_plan_defect_summaries_updated_by FOREIGN KEY (updated_by) REFERENCES dbo.users (id),
        CONSTRAINT CK_plan_defect_summaries_costs CHECK (
            (material_cost IS NULL OR material_cost >= 0) AND
            (parts_cost IS NULL OR parts_cost >= 0) AND
            (labor_cost IS NULL OR labor_cost >= 0)
        )
    );
END
GO
