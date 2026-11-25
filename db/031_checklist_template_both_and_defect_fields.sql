/*
  QCheck — 031: Checklist template shared QC+QA role ('BOTH') & Master Defect Excel fields  (SQL Server)
  Spec: User meeting 2026-11-20 (Checklist Templates BOTH role, Master Defect PUMA/Other severity,
        concession flag, required measured value & hint, and defect measured_value on inspection results).
  - ไม่แก้ไฟล์ก่อนหน้า (001–030) · รันซ้ำได้ปลอดภัย (idempotent)
  - ไม่แตะ/ไม่ลบข้อมูล dbo.defects เดิม
*/

IF OBJECT_ID(N'dbo.checklist_templates', N'U') IS NULL
    THROW 51031, '031 needs dbo.checklist_templates (run 005 first).', 1;
GO

IF OBJECT_ID(N'dbo.defects', N'U') IS NULL
    THROW 51032, '031 needs dbo.defects (run 006 first).', 1;
GO

IF OBJECT_ID(N'dbo.item_defect_results', N'U') IS NULL
    THROW 51033, '031 needs dbo.item_defect_results (run 017 first).', 1;
GO

/* 1. Allow checklist_templates.role to hold 'QC', 'QA', or 'BOTH' (shared QC & QA template) */
IF OBJECT_ID(N'dbo.CK_checklist_templates_role', N'C') IS NOT NULL
    ALTER TABLE dbo.checklist_templates DROP CONSTRAINT CK_checklist_templates_role;
GO

ALTER TABLE dbo.checklist_templates ALTER COLUMN role VARCHAR(8) NOT NULL;
GO

IF OBJECT_ID(N'dbo.CK_checklist_templates_role', N'C') IS NULL
    ALTER TABLE dbo.checklist_templates ADD CONSTRAINT CK_checklist_templates_role
        CHECK (role IN ('QC', 'QA', 'BOTH'));
GO

/* 2. Master Defect fields matching checklist Excel structure (Single Source of Truth) */
IF OBJECT_ID(N'dbo.DF_defects_severity', N'D') IS NULL
    ALTER TABLE dbo.defects ADD CONSTRAINT DF_defects_severity DEFAULT ('MINOR') FOR severity;
GO

IF COL_LENGTH(N'dbo.defects', N'severity_puma') IS NULL
BEGIN
    ALTER TABLE dbo.defects ADD severity_puma VARCHAR(8) NOT NULL
        CONSTRAINT DF_defects_severity_puma DEFAULT ('MINOR');
    EXEC sp_executesql N'UPDATE dbo.defects SET severity_puma = severity;';
END
GO

IF OBJECT_ID(N'dbo.CK_defects_severity_puma', N'C') IS NULL
    ALTER TABLE dbo.defects ADD CONSTRAINT CK_defects_severity_puma
        CHECK (severity_puma IN ('MINOR', 'MAJOR', 'CRITICAL', 'NA'));
GO

IF COL_LENGTH(N'dbo.defects', N'severity_other') IS NULL
BEGIN
    ALTER TABLE dbo.defects ADD severity_other VARCHAR(8) NOT NULL
        CONSTRAINT DF_defects_severity_other DEFAULT ('MINOR');
    EXEC sp_executesql N'UPDATE dbo.defects SET severity_other = severity;';
END
GO

IF OBJECT_ID(N'dbo.CK_defects_severity_other', N'C') IS NULL
    ALTER TABLE dbo.defects ADD CONSTRAINT CK_defects_severity_other
        CHECK (severity_other IN ('MINOR', 'MAJOR', 'CRITICAL', 'NA'));
GO

IF COL_LENGTH(N'dbo.defects', N'is_concession') IS NULL
BEGIN
    ALTER TABLE dbo.defects ADD is_concession BIT NOT NULL
        CONSTRAINT DF_defects_is_concession DEFAULT (0);
    EXEC sp_executesql N'
        UPDATE d
           SET d.is_concession = 1
          FROM dbo.defects d
         WHERE EXISTS (
             SELECT 1
               FROM dbo.defect_dispositions dd
              WHERE dd.defect_id = d.id
                AND dd.disposition = ''CONCESSION''
                AND dd.is_active = 1
         );
    ';
END
GO

IF COL_LENGTH(N'dbo.defects', N'requires_value') IS NULL
    ALTER TABLE dbo.defects ADD requires_value BIT NOT NULL
        CONSTRAINT DF_defects_requires_value DEFAULT (0);
GO

IF COL_LENGTH(N'dbo.defects', N'value_hint') IS NULL
    ALTER TABLE dbo.defects ADD value_hint NVARCHAR(200) NULL;
GO

/* 3. Measured value captured per defect during inspection when defect.requires_value = 1 */
IF COL_LENGTH(N'dbo.item_defect_results', N'measured_value') IS NULL
    ALTER TABLE dbo.item_defect_results ADD measured_value NVARCHAR(100) NULL;
GO
