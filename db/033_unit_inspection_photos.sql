/*
  QCheck — 033: รูปถ่ายรอบตัวเครื่องหลังตรวจผ่านใน dbo.media  (SQL Server)
  Spec: เพิ่มขั้นตอนถ่ายรูปรอบตัวเครื่อง (4 ด้านหลัก: หน้า/หลัง/ซ้าย/ขวา + เพิ่มเติม 0–3 รูป) หลังเช็คลิสต์ผ่าน (PASS / CONCESSION / Rework PASS)
  - ขยาย CK_media_owner_type ให้รองรับ 'UNIT_INSPECTION' (owner_id = unit_inspections.id)
  - เพิ่มคอลัมน์ photo_slot (FRONT | BACK | LEFT | RIGHT | EXTRA_1 | EXTRA_2 | EXTRA_3) และ caption (คำอธิบายมุม/จุดถ่าย)
  - ไม่แก้ไฟล์ก่อนหน้า (001–032) · รันซ้ำได้ปลอดภัย (idempotent)
*/

IF OBJECT_ID(N'dbo.media', N'U') IS NULL
    THROW 51033, '033 needs dbo.media (run 017 first).', 1;
GO

IF OBJECT_ID(N'dbo.CK_media_owner_type', N'C') IS NOT NULL
    ALTER TABLE dbo.media DROP CONSTRAINT CK_media_owner_type;
GO

IF OBJECT_ID(N'dbo.CK_media_owner_type', N'C') IS NULL
    ALTER TABLE dbo.media ADD CONSTRAINT CK_media_owner_type
        CHECK (owner_type IN ('INSPECTION_ITEM', 'REWORK_ORDER', 'PLAN', 'UNIT_INSPECTION'));
GO

IF COL_LENGTH(N'dbo.media', N'photo_slot') IS NULL
    ALTER TABLE dbo.media ADD photo_slot VARCHAR(32) NULL;
GO

IF COL_LENGTH(N'dbo.media', N'caption') IS NULL
    ALTER TABLE dbo.media ADD caption NVARCHAR(200) NULL;
GO

IF NOT EXISTS (
    SELECT 1
      FROM sys.indexes
     WHERE name = N'IX_media_owner_slot'
       AND object_id = OBJECT_ID(N'dbo.media')
)
BEGIN
    CREATE INDEX IX_media_owner_slot ON dbo.media (owner_type, owner_id, photo_slot);
END
GO
