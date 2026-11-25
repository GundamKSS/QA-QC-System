/*
  QCheck — 032: เพิ่มข้อมูล Vendor และ Model (+ แบรนด์ ZEED)  (SQL Server)
  Spec: docs/03 §3.1 (Master data), ข้อมูลผู้จำหน่ายและรุ่นปั๊มลม
  - ปรับปรุงชื่อ Vendor 'พูม่า อ้อมน้อย' และเพิ่ม Vendors ต่างประเทศ
  - เพิ่มแบรนด์ ZEED หากยังไม่มี
  - อัปเดต/ผูก Vendor ให้กับ Models ที่มีอยู่เดิม (รวมกลุ่มพูม่า อ้อมน้อย)
  - เพิ่ม Models ใหม่ที่ยังไม่มีในระบบ (17 รุ่น) พร้อมผูก Brand, Pump Type, Origin, Vendor
  - รันซ้ำได้ปลอดภัย (Idempotent)
*/

IF OBJECT_ID(N'dbo.vendors', N'U') IS NULL OR OBJECT_ID(N'dbo.models', N'U') IS NULL OR OBJECT_ID(N'dbo.brands', N'U') IS NULL
    THROW 51320, '032 needs dbo.vendors, dbo.models, dbo.brands (run 004 and 021 first).', 1;
GO

/* 1. เพิ่มแบรนด์ ZEED หากยังไม่มี */
IF NOT EXISTS (SELECT 1 FROM dbo.brands WHERE name = N'ZEED')
BEGIN
    INSERT INTO dbo.brands (name, brand_group, is_active)
    VALUES (N'ZEED', 'OTHER', 1);
END
GO

/* 2. ปรับปรุง / เพิ่มรายชื่อ Vendors */
IF EXISTS (SELECT 1 FROM dbo.vendors WHERE name = N'พูม่าอ้อมน้อย') AND NOT EXISTS (SELECT 1 FROM dbo.vendors WHERE name = N'พูม่า อ้อมน้อย')
BEGIN
    UPDATE dbo.vendors SET name = N'พูม่า อ้อมน้อย' WHERE name = N'พูม่าอ้อมน้อย';
END
GO

MERGE dbo.vendors AS target
USING (VALUES
    (N'พูม่า อ้อมน้อย', N'ภายในประเทศ'),
    (N'ARTIX MACHINERY CO., LTD.', N'ต่างประเทศ'),
    (N'ZHEJIANG ARTIX MACHINERY CO., LTD.', N'ต่างประเทศ'),
    (N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.', N'ต่างประเทศ'),
    (N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.', N'ต่างประเทศ'),
    (N'NINGBO HUASHENG AIR COMPRESSORS', N'ต่างประเทศ'),
    (N'SHENYUAN ELECTRO-MACHINERY INCORPORATED', N'ต่างประเทศ'),
    (N'SHENYUAN ELECTRO-MACHINERY INCORPORATED CORPORATION', N'ต่างประเทศ'),
    (N'ZHEJIANG WEIPU MACHINERY & ELECTRIC TECHNOLOGY CO., LTD.', N'ต่างประเทศ'),
    (N'ZHEJIANG XINYA PUMP INDUSTRY CO., LTD.', N'ต่างประเทศ')
) AS source (name, country)
ON target.name = source.name
WHEN NOT MATCHED THEN
    INSERT (name, country, is_active, created_at, updated_at)
    VALUES (source.name, source.country, 1, SYSUTCDATETIME(), SYSUTCDATETIME());
GO

/* 3. ประมวลผล Master Models (อัปเดตของเดิม + เพิ่มของใหม่) */
DECLARE @models TABLE (
    code NVARCHAR(64) NOT NULL,
    description NVARCHAR(400) NOT NULL,
    brand_name NVARCHAR(64) NOT NULL,
    pump_type_name VARCHAR(32) NOT NULL,
    origin VARCHAR(10) NOT NULL,
    vendor_name NVARCHAR(200) NULL
);

INSERT INTO @models (code, description, brand_name, pump_type_name, origin, vendor_name)
VALUES
    (N'OL-10', N'ปั๊มลมรุ่น OL-10', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-20', N'ปั๊มลมรุ่น OL-20', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-30', N'ปั๊มลมรุ่น OL-30', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-50', N'ปั๊มลมรุ่น OL-50', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-75', N'ปั๊มลมรุ่น OL-75', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-100', N'ปั๊มลมรุ่น OL-100', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'OL-150', N'ปั๊มลมรุ่น OL-150', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-1', N'ปั๊มลมรุ่น PP-1', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-2', N'ปั๊มลมรุ่น PP-2', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-2P', N'ปั๊มลมรุ่น PP-2P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-21', N'ปั๊มลมรุ่น PP-21', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-22', N'ปั๊มลมรุ่น PP-22', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-23', N'ปั๊มลมรุ่น PP-23', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-23P', N'ปั๊มลมรุ่น PP-23P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-32', N'ปั๊มลมรุ่น PP-32', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-35', N'ปั๊มลมรุ่น PP-35', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-35P', N'ปั๊มลมรุ่น PP-35P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-35A', N'ปั๊มลมรุ่น PP-35A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-275', N'ปั๊มลมรุ่น PP-275', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-275A', N'ปั๊มลมรุ่น PP-275A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-310', N'ปั๊มลมรุ่น PP-310', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-310A', N'ปั๊มลมรุ่น PP-310A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-310P', N'ปั๊มลมรุ่น PP-310P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-315', N'ปั๊มลมรุ่น PP-315', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-315A', N'ปั๊มลมรุ่น PP-315A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-320', N'ปั๊มลมรุ่น PP-320', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-415', N'ปั๊มลมรุ่น PP-415', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'PP-415A', N'ปั๊มลมรุ่น PP-415A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-30', N'ปั๊มลมรุ่น TPP-30', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-50', N'ปั๊มลมรุ่น TPP-50', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-50A', N'ปั๊มลมรุ่น TPP-50A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-50P', N'ปั๊มลมรุ่น TPP-50P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-75', N'ปั๊มลมรุ่น TPP-75', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-75A', N'ปั๊มลมรุ่น TPP-75A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-75P', N'ปั๊มลมรุ่น TPP-75P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-100', N'ปั๊มลมรุ่น TPP-100', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-100A', N'ปั๊มลมรุ่น TPP-100A', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-100P', N'ปั๊มลมรุ่น TPP-100P', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TPP-150', N'ปั๊มลมรุ่น TPP-150', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TK-310', N'ปั๊มลมรุ่น TK-310', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'TK-310T', N'ปั๊มลมรุ่น TK-310T', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'XM-2550', N'ปั๊มลมรุ่น XM-2550', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'XM-2525', N'ปั๊มลมรุ่น XM-2525', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'XM-4090', N'ปั๊มลมรุ่น XM-4090', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'XM-4070', N'ปั๊มลมรุ่น XM-4070', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'XM-4050', N'ปั๊มลมรุ่น XM-4050', N'PUMA', 'PISTON', 'DOMESTIC', N'พูม่า อ้อมน้อย'),
    (N'AX-2550', N'ปั๊มลม PUMA 2.5 HP 50L AX-2550', N'PUMA', 'PISTON', 'IMPORTED', NULL),
    (N'JAGUAR-120', N'ปั๊มลม TIGER 1390Wx3 120L JAGUAR-120', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ARTIX MACHINERY CO., LTD.'),
    (N'TGA21-100M', N'ชุดปั๊มลม TIGER 1 HP 100L TGA21-100M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGN310-340M', N'ชุดปั๊มลม TIGER 10HP 340L 380V TGN310-340M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGN310-500M', N'ชุดปั๊มลม TIGER 10HP 500L 380V TGN310-500M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA22-100M', N'ชุดปั๊มลม TIGER 2 HP 100L TGA22-100M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA22-150M', N'ชุดปั๊มลม TIGER 2 HP 150L TGA22-150M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA33-150M', N'ชุดปั๊มลม TIGER 3 HP 150L TGA33-150M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA33-270M', N'ชุดปั๊มลม TIGER 3 HP 270L TGA33-270M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGN25-340M', N'ชุดปั๊มลม TIGER 5HP 340L 380V TGN25-340M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGN375-340M', N'ชุดปั๊มลม TIGER 7.5HP 340L 380V TGN375-340M', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA21-100', N'ปั๊มลม TIGER 1 HP 100L TGA21-100', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA22-150', N'ปั๊มลม TIGER 2 HP 150L TGA22-150', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'TGA33-270', N'ปั๊มลม TIGER 3 HP 270L TGA33-270', N'TIGER', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'PXB21-100M', N'ปั๊มลมสายพาน PUMA-X 1HP 100L PXB21-100M', N'PUMA', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'PXB22-150M', N'ปั๊มลมสายพาน PUMA-X 2HP 150L PXB22-150M', N'PUMA', 'PISTON', 'IMPORTED', N'LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.'),
    (N'PXB2-70M', N'ปั๊มลมสายพาน PUMA-X 1/2HP 70L PXB2-70M', N'PUMA', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'TGA2-58M', N'ชุดปั๊มลม TIGER 1/2 HP 58L TGA2-58M', N'TIGER', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'TGA2-70M', N'ชุดปั๊มลม TIGER 1/2 HP 70L TGA2-70M', N'TIGER', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'CX-2525H', N'ปั๊มลม PUMA 2.5 HP 25L CX-2525H', N'PUMA', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'CX-2550H', N'ปั๊มลม PUMA 2.5 HP 50L CX-2550H', N'PUMA', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'CM-2525', N'ปั๊มลมขับตรง PUMA 2.5 HP 25L CM-2525', N'PUMA', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'CM-2550', N'ปั๊มลมขับตรง PUMA 2.5 HP 50L CM-2550', N'PUMA', 'PISTON', 'IMPORTED', N'NINGBO HUASHENG AIR COMPRESSORS CO., LTD.'),
    (N'251007-JET-1A', N'ปั๊มลมรุ่น 251007-JET-1A', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'FALCON-21100M', N'ปั๊มลม JETT 1 HP 100L FALCON-21100M', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'FALCON-260M', N'ปั๊มลม JETT 1/2 HP 60L FALCON-260M', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'FALCON-130M', N'ปั๊มลม JETT 1/4 HP 30L FALCON-130M', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'FALCON-22150M', N'ปั๊มลม JETT 2 HP 150L FALCON-22150M', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'FALCON-33200M', N'ปั๊มลม JETT 3 HP 200L FALCON-33200M', N'JET', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'CHEETAH-25', N'ปั๊มลม TIGER 3HP 25L CHEETAH-25', N'TIGER', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'CHEETAH-50', N'ปั๊มลม TIGER 3HP 50L CHEETAH-50', N'TIGER', 'PISTON', 'IMPORTED', N'SHENYUAN ELECTRO-MACHINERY INCORPORATED'),
    (N'JOS-250', N'ปั๊มลม JETT 1100W 50L JOS-250', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'HAWK 30', N'ปั๊มลม JETT 1450W 30L HAWK 30', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'HAWK 50', N'ปั๊มลม JETT 1450W 50L HAWK 50', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JOS-370', N'ปั๊มลม JETT 1650W 70L JOS-370', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JOS-25', N'ปั๊มลม JETT 550W 25L JOS-25', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JOS-09', N'ปั๊มลม JETT 550W 9L JOS-09', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JOS-150', N'ปั๊มลม JETT 750W 50L JOS-150', N'JET', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-35', N'ปั๊มลม PUMA 1450W 35L FORCE 35', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'HUSH-50', N'ปั๊มลม PUMA 1500W 50L HUSH 50', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'HUSH-100', N'ปั๊มลม PUMA 2250W 100L HUSH 100', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-55', N'ปั๊มลม PUMA 2900W 55L FORCE 55', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-120', N'ปั๊มลม PUMA 4350W 120L FORCE 120', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-160', N'ปั๊มลม PUMA 5800W 160L FORCE 160', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'HUSH-25', N'ปั๊มลม PUMA 750W 25L HUSH 25', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-BL', N'ปั๊มลม PUMA BRUSHLESS AC-DC FORCE-BL (ตัวเปล่า)', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'LYNX 250', N'ปั๊มลม TIGER 1100W 50L LYNX 250', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'CLOUD', N'ปั๊มลม TIGER 1100W 5L CLOUD', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JAGUAR-50-1', N'ปั๊มลม TIGER 1390W 50L JAGUAR-50-1', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JAGUAR-100', N'ปั๊มลม TIGER 1390Wx2 100L JAGUAR-100', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JAGUAR-150', N'ปั๊มลม TIGER 1390Wx4 150L JAGUAR-150', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'LYNX 25', N'ปั๊มลม TIGER 550W 25L LYNX 25', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'ZP-OF25', N'ปั๊มลม ZAPP 1260W 25L ZP-OF25', N'ZAPP', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'ZP-OF50', N'ปั๊มลม ZAPP 1260Wx2 50L ZP-OF50', N'ZAPP', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'ZD-25', N'ปั๊มลม ZEED 1260W 25L ZD-25', N'ZEED', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'ZD-50', N'ปั๊มลม ZEED 1260Wx2 50L ZD-50', N'ZEED', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-35 MARK II', N'ปั๊มลมไร้น้ำมัน PUMA 1450W 35L FORCE-35 MARK II', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-35 MASK II', N'ปั๊มลมไร้น้ำมัน PUMA 1450W 35L FORCE-35 MASK II', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-55 MARK II', N'ปั๊มลมไร้น้ำมัน PUMA 1450Wx2 55L FORCE-55 MARK II', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-120 MARK II', N'ปั๊มลมไร้น้ำมัน PUMA 1450Wx3 120L FORCE-120 MARK II', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'FORCE-160 MARK II', N'ปั๊มลมไร้น้ำมัน PUMA 1450Wx4 160L FORCE-160 MARK II', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JAGUAR-25', N'ปั๊มลมไร้น้ำมัน TIGER 1350W 25L JAGUAR-25', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'JAGUAR-50', N'ปั๊มลมไร้น้ำมัน TIGER 2700W 50L JAGUAR-50', N'TIGER', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'PHO-25', N'ปั๊มลมออยฟรี PUMA-H 1100W 25L PHO-25', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'PXO-25', N'ปั๊มลมออยฟรี PUMA-X 1100W 25L PXO-25', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'PXO-50', N'ปั๊มลมออยฟรี PUMA-X 1100Wx2 50L PXO-50', N'PUMA', 'OIL_FREE', 'IMPORTED', N'ZHEJIANG ARTIX MACHINERY CO., LTD.'),
    (N'EAGLE-50', N'ปั๊มลม JETT 50L EAGLE-50', N'JET', 'PISTON', 'IMPORTED', N'ZHEJIANG WEIPU MACHINERY & ELECTRIC TECHNOLOGY CO., LTD.'),
    (N'EAGLE-25', N'ปั๊มลม JETT 25L EAGLE-25', N'JET', 'PISTON', 'IMPORTED', N'ZHEJIANG WEIPU MACHINERY & ELECTRIC TECHNOLOGY CO., LTD.'),
    (N'PXD-50', N'ปั๊มลมขับตรง PUMA-X 3HP 50L PXD-50', N'PUMA', 'PISTON', 'IMPORTED', N'ZHEJIANG XINYA PUMP INDUSTRY CO., LTD.'),
    (N'PXD-25', N'ปั๊มลมขับตรง PUMA-X 3HP 25L PXD-25', N'PUMA', 'PISTON', 'IMPORTED', N'ZHEJIANG XINYA PUMP INDUSTRY CO., LTD.');

/* 4. อัปเดต Models ที่มีอยู่แล้ว: ผูก vendor_id, origin, และ description */
UPDATE m
   SET m.vendor_id = v.id,
       m.origin = t.origin,
       m.description = CASE 
           WHEN m.description IS NULL OR m.description LIKE N'ปั๊มลมรุ่น %' 
           THEN t.description 
           ELSE m.description 
       END,
       m.updated_at = SYSUTCDATETIME()
  FROM dbo.models m
  JOIN @models t ON UPPER(m.code) = UPPER(t.code)
  LEFT JOIN dbo.vendors v ON v.name = t.vendor_name;

/* 5. เพิ่ม Models ใหม่ที่ยังไม่มีในระบบ */
INSERT INTO dbo.models (code, description, brand_id, pump_type_id, origin, vendor_id, is_active, created_at, updated_at)
SELECT t.code,
       t.description,
       b.id AS brand_id,
       pt.id AS pump_type_id,
       t.origin,
       v.id AS vendor_id,
       1 AS is_active,
       SYSUTCDATETIME() AS created_at,
       SYSUTCDATETIME() AS updated_at
  FROM @models t
  JOIN dbo.brands b ON b.name = t.brand_name
  JOIN dbo.pump_types pt ON pt.code = CASE WHEN t.pump_type_name = 'OIL_FREE' THEN '002' ELSE '001' END
                         OR pt.name = CASE WHEN t.pump_type_name = 'OIL_FREE' THEN 'Oil-free' ELSE 'Piston' END
  LEFT JOIN dbo.vendors v ON v.name = t.vendor_name
 WHERE NOT EXISTS (
     SELECT 1 FROM dbo.models m WHERE UPPER(m.code) = UPPER(t.code)
 );
GO
