/*
  QCheck — 038: แอนิเมชันแสดงจุดตรวจปั๊มลมเพิ่มเติม (SQL Server)
  - ขยายรายการ animation_type โดยเก็บรหัสเดิมทุกตัวและไม่แก้ข้อมูลเทมเพลตเดิม
  - รันซ้ำได้
*/

IF OBJECT_ID(N'dbo.CK_checklist_items_animation_v2', N'C') IS NULL
   AND OBJECT_ID(N'dbo.CK_checklist_items_animation_v3', N'C') IS NULL
    THROW 51380, '038 needs the checklist animation constraint from migration 037.', 1;
GO

IF OBJECT_ID(N'dbo.CK_checklist_items_animation_v3', N'C') IS NULL
BEGIN
    SET XACT_ABORT ON;
    BEGIN TRANSACTION;
    ALTER TABLE dbo.checklist_items DROP CONSTRAINT CK_checklist_items_animation_v2;
    ALTER TABLE dbo.checklist_items
        ADD CONSTRAINT CK_checklist_items_animation_v3
        CHECK (animation_type IS NULL OR animation_type IN (
            'SCAN_PUMP', 'PISTON_HEAD', 'MOTOR_BELT', 'PRESSURE_GAUGE', 'AIR_TANK',
            'VALVE_LEAK', 'GENERAL_CHECK', 'SERIAL_PLATE', 'OIL_LEVEL',
            'PRESSURE_CYCLE', 'FITTING_BUBBLES', 'TANK_WELD', 'DUAL_PRESSURE_GAUGES',
            'TANK_DRAIN', 'SAFETY_VALVE', 'INTAKE_FILTER', 'WHEELS_AND_HANDLE', 'SOUND_VIBRATION'
        ));
    COMMIT TRANSACTION;
END;
GO
