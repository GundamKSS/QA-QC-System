/*
  QCheck — 036: เก็บฉบับร่างการตรวจรายเครื่องบนฐานข้อมูลเพื่อตรวจต่อข้ามอุปกรณ์ได้ (SQL Server)
  - เพิ่มคอลัมน์ draft_json และ draft_updated_at ใน dbo.unit_inspections
  - ให้ผู้ตรวจสามารถบันทึกร่างบนโทรศัพท์แล้วมาเปิดตรวจต่อบนคอมพิวเตอร์ (หรือสลับอุปกรณ์) โดยไม่สูญเสียหัวข้อที่ตรวจแล้ว
  - ไม่แก้ไฟล์ก่อนหน้า · รันซ้ำได้
*/

IF OBJECT_ID(N'dbo.unit_inspections', N'U') IS NULL
    THROW 51036, '036 needs dbo.unit_inspections (run 017 first).', 1;
GO

IF COL_LENGTH(N'dbo.unit_inspections', N'draft_json') IS NULL
    ALTER TABLE dbo.unit_inspections ADD draft_json NVARCHAR(MAX) NULL;
GO

IF COL_LENGTH(N'dbo.unit_inspections', N'draft_updated_at') IS NULL
    ALTER TABLE dbo.unit_inspections ADD draft_updated_at DATETIME2(0) NULL;
GO
