import sql from "mssql";
import fs from "node:fs";

const raw = `พูม่า อ้อมน้อย,
,OL-10
,OL-20
,OL-30
,OL-50
,OL-75
,OL-100
,OL-150
,PP-1
,PP-2
,PP-2P
,PP-21
,PP-22
,PP-23
,PP-23P
,PP-32
,PP-35
,PP-35P
,PP-35A
,PP-275
,PP-275A
,PP-310
,PP-310A
,PP-310P
,PP-315
,PP-315A
,PP-320
,PP-415
,PP-415A
,TPP-30
,TPP-50
,TPP-50A
,TPP-50P
,TPP-75
,TPP-75A
,TPP-75P
,TPP-100
,TPP-100A
,TPP-100P
,TPP-150
,TK-310
,TK-310T
,XM-2550
,XM-2525
,XM-4090
,XM-4070
,XM-4050
,
,
VENDOR,Description
-,
,ปั๊มลม PUMA 2.5 HP 50L AX-2550
"ARTIX MACHINERY CO., LTD.",
,ปั๊มลม TIGER 1390Wx3 120L JAGUAR-120
"LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.",
,ชุดปั๊มลม TIGER 1 HP 100L TGA21-100M
,ชุดปั๊มลม TIGER 10HP 340L 380V TGN310-340M
,ชุดปั๊มลม TIGER 10HP 500L 380V TGN310-500M
,ชุดปั๊มลม TIGER 2 HP 100L TGA22-100M
,ชุดปั๊มลม TIGER 2 HP 150L TGA22-150M
,ชุดปั๊มลม TIGER 3 HP 150L TGA33-150M
,ชุดปั๊มลม TIGER 3 HP 270L TGA33-270M
,ชุดปั๊มลม TIGER 5HP 340L 380V TGN25-340M
,ชุดปั๊มลม TIGER 7.5HP 340L 380V TGN375-340M
,ปั๊มลม TIGER 1 HP 100L TGA21-100
,ปั๊มลม TIGER 2 HP 150L TGA22-150
,ปั๊มลม TIGER 3 HP 270L TGA33-270
,ปั๊มลมสายพาน PUMA-X 1HP 100L PXB21-100M
,ปั๊มลมสายพาน PUMA-X 2HP 150L PXB22-150M
NINGBO HUASHENG AIR COMPRESSORS,
,ปั๊มลมสายพาน PUMA-X 1/2HP 70L PXB2-70M
"NINGBO HUASHENG AIR COMPRESSORS CO., LTD.",
,ชุดปั๊มลม TIGER 1/2 HP 58L TGA2-58M
,ชุดปั๊มลม TIGER 1/2 HP 70L TGA2-70M
,ปั๊มลม PUMA 2.5 HP 25L CX-2525H
,ปั๊มลม PUMA 2.5 HP 50L CX-2550H
,ปั๊มลมขับตรง PUMA 2.5 HP 25L CM-2525
,ปั๊มลมขับตรง PUMA 2.5 HP 50L CM-2550
,ปั๊มลมสายพาน PUMA-X 1/2HP 70L PXB2-70M
SHENYUAN ELECTRO-MACHINERY INCORPORATED,
,251007-JET-1A
,ปั๊มลม JETT 1 HP 100L FALCON-21100M
,ปั๊มลม JETT 1/2 HP 60L FALCON-260M
,ปั๊มลม JETT 1/4 HP 30L FALCON-130M
,ปั๊มลม JETT 2 HP 150L FALCON-22150M
,ปั๊มลม JETT 3 HP 200L FALCON-33200M
,ปั๊มลม TIGER 3HP 25L CHEETAH-25
,ปั๊มลม TIGER 3HP 50L CHEETAH-50
SHENYUAN ELECTRO-MACHINERY INCORPORATED CORPORATION,
,ปั๊มลม JETT 2 HP 150L FALCON-22150M
,ปั๊มลม JETT 3 HP 200L FALCON-33200M
"ZHEJIANG ARTIX MACHINERY CO., LTD.",
,ปั๊มลม JETT 1100W 50L JOS-250
,ปั๊มลม JETT 1100W 50L JOS-250  
,ปั๊มลม JETT 1450W 30L HAWK 30
,ปั๊มลม JETT 1450W 50L HAWK 50
,ปั๊มลม JETT 1650W 70L JOS-370
,ปั๊มลม JETT 550W 25L JOS-25
,ปั๊มลม JETT 550W 9L JOS-09
,ปั๊มลม JETT 750W 50L JOS-150
,ปั๊มลม JETT 750W 50L JOS-150  
,ปั๊มลม PUMA 1450W 35L FORCE 35
,ปั๊มลม PUMA 1500W 50L HUSH 50
,ปั๊มลม PUMA 2250W 100L HUSH 100
,ปั๊มลม PUMA 2900W 55L FORCE 55
,ปั๊มลม PUMA 4350W 120L FORCE 120
,ปั๊มลม PUMA 5800W 160L FORCE 160
,ปั๊มลม PUMA 750W 25L HUSH 25
,ปั๊มลม PUMA BRUSHLESS AC-DC FORCE-BL (ตัวเปล่า)
,ปั๊มลม TIGER 1100W 50L LYNX 250
,ปั๊มลม TIGER 1100W 5L CLOUD
,ปั๊มลม TIGER 1390W 50L JAGUAR-50-1
,ปั๊มลม TIGER 1390Wx2 100L JAGUAR-100
,ปั๊มลม TIGER 1390Wx3 120L JAGUAR-120
,ปั๊มลม TIGER 1390Wx4 150L JAGUAR-150
,ปั๊มลม TIGER 550W 25L LYNX 25
,ปั๊มลม ZAPP 1260W 25L ZP-OF25
,ปั๊มลม ZAPP 1260Wx2 50L ZP-OF50
,ปั๊มลม ZEED 1260W 25L ZD-25
,ปั๊มลม ZEED 1260Wx2 50L ZD-50 
,ปั๊มลมไร้น้ำมัน PUMA 1450W 35L FORCE-35 MARK II
,ปั๊มลมไร้น้ำมัน PUMA 1450W 35L FORCE-35 MASK II
,ปั๊มลมไร้น้ำมัน PUMA 1450Wx2 55L FORCE-55 MARK II
,ปั๊มลมไร้น้ำมัน PUMA 1450Wx3 120L FORCE-120 MARK II
,ปั๊มลมไร้น้ำมัน PUMA 1450Wx4 160L FORCE-160 MARK II
,ปั๊มลมไร้น้ำมัน TIGER 1350W 25L JAGUAR-25
,ปั๊มลมไร้น้ำมัน TIGER 1390W 25L JAGUAR-25
,ปั๊มลมไร้น้ำมัน TIGER 2700W 50L JAGUAR-50
,ปั๊มลมไร้น้ำมัน TIGER 2780W 50L JAGUAR-50
,ปั๊มลมออยฟรี PUMA-H 1100W 25L PHO-25
,ปั๊มลมออยฟรี PUMA-X 1100W 25L PXO-25
,ปั๊มลมออยฟรี PUMA-X 1100Wx2 50L PXO-50
"ZHEJIANG WEIPU MACHINERY & ELECTRIC TECHNOLOGY CO.,",
,ปั๊มลม JETT 50L EAGLE-50
"Zhejiang Weipu Machinery & Electric Technology Co., LTD",
,ปั๊มลม JETT 25L EAGLE-25
,ปั๊มลม JETT 50L EAGLE-50
"ZHEJIANG XINYA PUMP INDUSTRY CO., LTD.",
,ปั๊มลมขับตรง PUMA-X 3HP 50L PXD-50
"ZHEJIANG XINYA PUMP INDUSTRY Co.,Ltd.",
,ปั๊มลม JETT 1 HP 100L FALCON-21100M
,ปั๊มลม JETT 1/2 HP 60L FALCON-260M
,ปั๊มลม JETT 1/4 HP 30L FALCON-130M
,ปั๊มลม JETT 2 HP 150L FALCON-22150M
,ปั๊มลม JETT 3 HP 200L FALCON-33200M
,ปั๊มลม TIGER 3HP 25L CHEETAH-25
,ปั๊มลมขับตรง PUMA-X 3HP 25L PXD-25
,ปั๊มลมขับตรง PUMA-X 3HP 50L PXD-50
,"ปั๊มลมขับตรง PUMA-X 3HP 50L PXD-50
"
(blank),
,ปั๊มลม JETT 550W 25L JOS-25
,(blank)
Grand Total,`;

const lines = raw.split("\n").map(l => l.trim()).filter(Boolean);
let currentVendor = null;
const items = [];

for (const line of lines) {
  if (line.startsWith("VENDOR,Description") || line === "(blank)" || line === "Grand Total,") continue;
  if (!line.startsWith(",")) {
    let v = line.replace(/,$/, "").replace(/^"|"$/g, "").trim();
    if (v === "-") v = null;
    currentVendor = v;
  } else {
    let desc = line.replace(/^,/, "").replace(/,$/, "").replace(/^"|"$/g, "").trim();
    if (!desc || desc === "(blank)") continue;
    items.push({ vendor: currentVendor, text: desc });
  }
}

const env = process.env;
const pool = await sql.connect({
  server: env.DB_SERVER,
  port: Number(env.DB_PORT || 1433),
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME || "QCheck",
  options: { encrypt: true, trustServerCertificate: true, useUTC: true }
});

const existingModels = (await pool.request().query("SELECT id, code, description, brand_id, vendor_id, pump_type_id, origin FROM dbo.models")).recordset;

function normalizeVendor(v) {
  if (!v) return null;
  const s = v.trim();
  if (s === "พูม่า อ้อมน้อย" || s === "พูม่าอ้อมน้อย") return "พูม่า อ้อมน้อย";
  if (s.toUpperCase().includes("XINYA")) return "ZHEJIANG XINYA PUMP INDUSTRY CO., LTD.";
  if (s.toUpperCase().includes("WEIPU")) return "ZHEJIANG WEIPU MACHINERY & ELECTRIC TECHNOLOGY CO., LTD.";
  if (s.toUpperCase().includes("SHENYUAN")) return "SHENYUAN ELECTRO-MACHINERY INCORPORATED";
  if (s.toUpperCase().includes("HUASHENG")) return "NINGBO HUASHENG AIR COMPRESSORS CO., LTD.";
  if (s.toUpperCase() === "ARTIX MACHINERY CO., LTD.") return "ARTIX MACHINERY CO., LTD.";
  if (s.toUpperCase() === "ZHEJIANG ARTIX MACHINERY CO., LTD.") return "ZHEJIANG ARTIX MACHINERY CO., LTD.";
  if (s.toUpperCase().includes("LIDA")) return "LIDA(CHINA)MACHINE EQUIPMENT CO., LTD.";
  return s;
}

function extractModel(text) {
  if (!text.includes(" ")) return { code: text, desc: `ปั๊มลมรุ่น ${text}` };
  
  const mMark = text.match(/(FORCE-[0-9]+ (?:MARK|MASK) II)$/i);
  if (mMark) return { code: mMark[1], desc: text };
  if (text.includes("FORCE-BL")) return { code: "FORCE-BL", desc: text };

  const mNamed = text.match(/((?:HAWK|FORCE|HUSH|LYNX) \d+)/i);
  if (mNamed) {
    const codeHyphen = mNamed[1].replace(" ", "-");
    const codeSpace = mNamed[1];
    const exists = existingModels.find(m => m.code.toUpperCase() === codeSpace.toUpperCase() || m.code.toUpperCase() === codeHyphen.toUpperCase());
    return { code: exists ? exists.code : codeHyphen, desc: text };
  }

  const parts = text.split(" ");
  const lastPart = parts[parts.length - 1];
  const exists = existingModels.find(m => m.code.toUpperCase() === lastPart.toUpperCase());
  return { code: exists ? exists.code : lastPart, desc: text };
}

const modelMap = new Map();

for (const it of items) {
  const { code, desc } = extractModel(it.text);
  const vendor = normalizeVendor(it.vendor);
  
  let upperText = (desc + " " + code).toUpperCase();
  let brand = "PUMA";
  if (upperText.includes("TIGER") || code.startsWith("TGA") || code.startsWith("TGN") || code.startsWith("CHEETAH") || code.startsWith("LYNX") || code.startsWith("JAGUAR") || code.startsWith("CLOUD")) {
    brand = "TIGER";
  } else if (upperText.includes("JETT") || upperText.includes("JET") || code.startsWith("FALCON") || code.startsWith("HAWK") || code.startsWith("JOS") || code.startsWith("EAGLE") || code.includes("JET")) {
    brand = "JET";
  } else if (upperText.includes("ZAPP") || code.startsWith("ZP-")) {
    brand = "ZAPP";
  } else if (upperText.includes("ZEED") || code.startsWith("ZD-")) {
    brand = "ZEED";
  }

  let pumpType = "PISTON";
  if (
    code.startsWith("FORCE") || code.startsWith("HUSH") || code.startsWith("JOS") ||
    code.startsWith("JAGUAR") || code.startsWith("HAWK") || code.startsWith("LYNX") ||
    code.startsWith("PXO") || code.startsWith("PHO") || code.startsWith("ZP-OF") ||
    code.startsWith("ZD") || code.startsWith("CLOUD") || desc.includes("ไร้น้ำมัน") || desc.includes("ออยฟรี")
  ) {
    pumpType = "OIL_FREE";
  }

  const origin = vendor === "พูม่า อ้อมน้อย" ? "DOMESTIC" : "IMPORTED";

  const key = code.toUpperCase();
  if (!modelMap.has(key)) {
    modelMap.set(key, { code, desc, brand, pumpType, origin, vendor });
  } else {
    const existing = modelMap.get(key);
    if (!existing.vendor && vendor) existing.vendor = vendor;
  }
}

let sqlScript = `/*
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
`;

const rows = [];
for (const m of modelMap.values()) {
  const codeEsc = m.code.replace(/'/g, "''");
  const descEsc = m.desc.replace(/'/g, "''");
  const brandEsc = m.brand.replace(/'/g, "''");
  const ptEsc = m.pumpType;
  const originEsc = m.origin;
  const vendorEsc = m.vendor ? `N'${m.vendor.replace(/'/g, "''")}'` : "NULL";
  rows.push(`    (N'${codeEsc}', N'${descEsc}', N'${brandEsc}', '${ptEsc}', '${originEsc}', ${vendorEsc})`);
}

sqlScript += rows.join(",\n");
sqlScript += `;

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
`;

fs.writeFileSync("db/032_seed_vendors_and_models.sql", sqlScript, "utf8");
console.log("Successfully re-generated db/032_seed_vendors_and_models.sql!");
await pool.close();
