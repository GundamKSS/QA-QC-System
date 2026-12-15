/*
  QCheck — 037: ภาพอ้างอิงและแอนิเมชันรายขั้นตอนของ Checklist Template (SQL Server)
  - ผูกรูปกับขั้นตอนในเวอร์ชันของเทมเพลต และขยายตัวเลือก animation_type
  - รันซ้ำได้
*/

IF COL_LENGTH(N'dbo.checklist_items', N'animation_type') IS NULL
    THROW 51370, '037 needs dbo.checklist_items.animation_type (run 019 first).', 1;
GO

IF COL_LENGTH(N'dbo.checklist_items', N'reference_image') IS NULL
    ALTER TABLE dbo.checklist_items ADD reference_image VARCHAR(MAX) NULL;
GO

IF COL_LENGTH(N'dbo.checklist_items', N'reference_caption') IS NULL
    ALTER TABLE dbo.checklist_items ADD reference_caption NVARCHAR(240) NULL;
GO

IF OBJECT_ID(N'dbo.CK_checklist_items_animation_v2', N'C') IS NULL
BEGIN
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    IF OBJECT_ID(N'dbo.CK_checklist_items_animation', N'C') IS NOT NULL
        ALTER TABLE dbo.checklist_items DROP CONSTRAINT CK_checklist_items_animation;

    ALTER TABLE dbo.checklist_items
        ADD CONSTRAINT CK_checklist_items_animation_v2
        CHECK (animation_type IS NULL OR animation_type IN (
            'SCAN_PUMP', 'PISTON_HEAD', 'MOTOR_BELT', 'PRESSURE_GAUGE', 'AIR_TANK',
            'VALVE_LEAK', 'GENERAL_CHECK', 'SERIAL_PLATE', 'OIL_LEVEL',
            'PRESSURE_CYCLE', 'FITTING_BUBBLES', 'TANK_WELD'
        ));
    COMMIT TRANSACTION;
END;
GO
