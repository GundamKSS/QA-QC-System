import type { ReportQcCorrection } from "@/lib/reports/types";
import { deflateRawSync } from "node:zlib";
import { planStatusLabel, type PlanStatus } from "@/lib/plans/rules";
import { formatSeverityLabel, getReportSlaState, REPORT_SLA_DAYS } from "@/lib/reports/metrics";
import type {
  InspectionReportData,
  ReportPhoto,
  ReportsListItem,
  ReportUnitItem,
  ReportUnitPhoto,
} from "@/lib/reports/types";

type CellStyle =
  | 0 // Default text
  | 1 // Document title (bold 14pt)
  | 2 // Section header (bold 11pt, warm fill)
  | 3 // Table header (bold white on dark forest)
  | 4 // Data text (bordered, wrap)
  | 5 // Data centered (bordered, center)
  | 6 // Data integer (#,##0, bordered, right)
  | 7 // Data currency (#,##0.00, bordered, right)
  | 8 // Total label (bold, amber tint, bordered)
  | 9 // Total currency (bold, amber tint, #,##0.00, bordered)
  | 10 // Pass/OK badge (bold green on light green)
  | 11 // Fail/Overdue badge (bold red on light red)
  | 12; // Key label (bold, subtle grey fill, bordered)

type CellInput = {
  value: string | number | null | undefined;
  style?: CellStyle;
};

type MergeRange = { sRow: number; sCol: number; eRow: number; eCol: number };

export type SheetImageSpec = {
  /** 0-based row index where the top-left of the image is anchored. */
  row: number;
  /** 0-based column index where the top-left of the image is anchored. */
  col: number;
  /** Self-contained `data:image/jpeg;base64,...` or `data:image/png;base64,...` URI. */
  dataUri: string;
  /** Display width in CSS pixels (96 DPI -> 9525 EMUs/px). Default: 172. */
  widthPx?: number;
  /** Display height in CSS pixels (96 DPI -> 9525 EMUs/px). Default: 128. */
  heightPx?: number;
  /** Optional description / alt text. */
  alt?: string;
};

type SheetSpec = {
  name: string;
  colWidths: number[];
  rows: (CellInput | string | number | null | undefined)[][];
  merges?: MergeRange[];
  /** Optional custom row heights in points keyed by 0-based row index. */
  rowHeights?: Record<number, number>;
  /** Optional embedded images anchored to specific cells on this worksheet. */
  images?: SheetImageSpec[];
};

export type ReportScope = "ALL" | "QC" | "QA";

export type ExcelBuildOptions = {
  scope?: ReportScope;
  /** Whether to include Section 5 photographic evidence sheet & embedded photos (default: true). */
  includePhotos?: boolean;
};

// ─── Minimal PKZIP 2.0 writer (DEFLATE via node:zlib) ─────────────────────────

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries: { name: string; content: string | Buffer }[]): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  // Fixed DOS timestamp (2026-01-01 00:00:00) for deterministic output.
  const dosTime = 0x0000;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, "utf8");
    const rawBuf = typeof entry.content === "string" ? Buffer.from(entry.content, "utf8") : entry.content;
    const compBuf = deflateRawSync(rawBuf, { level: 6 });
    const checksum = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8); // DEFLATE
    localHeader.writeUInt16LE(dosTime, 10);
    localHeader.writeUInt16LE(dosDate, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8
    centralHeader.writeUInt16LE(8, 10); // DEFLATE
    centralHeader.writeUInt16LE(dosTime, 12);
    centralHeader.writeUInt16LE(dosDate, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk start
    centralHeader.writeUInt16LE(0, 36); // internal attr
    centralHeader.writeUInt32LE(0, 38); // external attr
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compBuf.length;
  }

  const centralSize = centralParts.reduce((sum, b) => sum + b.length, 0);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, ...centralParts, eocd]);
}

// ─── OOXML SpreadsheetML & DrawingML helpers ──────────────────────────────────

function escapeXml(value: string): string {
  return value
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function colLetter(colIndex: number): string {
  let n = colIndex + 1;
  let out = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function sanitizeSheetName(name: string): string {
  return name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet";
}

type DecodedMediaImage = {
  ext: "jpeg" | "png" | "gif";
  contentType: string;
  buffer: Buffer;
};

function decodeDataUriImage(dataUri: string): DecodedMediaImage | null {
  const match = /^data:image\/(jpeg|jpg|png|gif);base64,([\s\S]+)$/i.exec(dataUri.trim());
  if (!match) return null;
  const rawType = match[1].toLowerCase();
  const ext: "jpeg" | "png" | "gif" = rawType === "png" ? "png" : rawType === "gif" ? "gif" : "jpeg";
  const contentType = ext === "png" ? "image/png" : ext === "gif" ? "image/gif" : "image/jpeg";
  try {
    const buffer = Buffer.from(match[2].replace(/\s+/g, ""), "base64");
    if (buffer.length === 0) return null;
    return { ext, contentType, buffer };
  } catch {
    return null;
  }
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0"/>
    <numFmt numFmtId="165" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="12"/><name val="Sarabun"/></font>
    <font><b/><sz val="16"/><color rgb="FF1F3A2E"/><name val="Sarabun"/></font>
    <font><b/><sz val="12"/><color rgb="FF1F3A2E"/><name val="Sarabun"/></font>
    <font><b/><sz val="12"/><color rgb="FFFFFFFF"/><name val="Sarabun"/></font>
    <font><b/><sz val="12"/><color rgb="FF166534"/><name val="Sarabun"/></font>
    <font><b/><sz val="12"/><color rgb="FF991B1B"/><name val="Sarabun"/></font>
  </fonts>
  <fills count="8">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF3EFE6"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1F3A2E"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFDCFCE7"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEE2E2"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF5F5F4"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFD6D3D1"/></left>
      <right style="thin"><color rgb="FFD6D3D1"/></right>
      <top style="thin"><color rgb="FFD6D3D1"/></top>
      <bottom style="thin"><color rgb="FFD6D3D1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="13">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top" wrapText="1"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="0" fontId="2" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="165" fontId="2" fillId="4" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
    <xf numFmtId="0" fontId="4" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="top"/></xf>
    <xf numFmtId="0" fontId="2" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

function buildWorksheetXml(sheet: SheetSpec, hasDrawing: boolean): string {
  const colsXml = sheet.colWidths
    .map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`)
    .join("");

  const rowsXml = sheet.rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const customHt = sheet.rowHeights?.[rIdx];
      const htAttr = customHt !== undefined ? ` ht="${customHt}" customHeight="1"` : "";
      const cellsXml = row
        .map((cell, cIdx) => {
          const ref = `${colLetter(cIdx)}${rowNum}`;
          const obj: CellInput =
            cell !== null && typeof cell === "object" && "value" in cell
              ? cell
              : { value: cell as string | number | null | undefined };
          const styleAttr = obj.style !== undefined ? ` s="${obj.style}"` : "";
          const val = obj.value;

          if (val === null || val === undefined || val === "") {
            return obj.style !== undefined ? `<c r="${ref}"${styleAttr}/>` : "";
          }
          if (typeof val === "number" && Number.isFinite(val)) {
            return `<c r="${ref}"${styleAttr}><v>${val}</v></c>`;
          }
          const text = String(val);
          const preserve = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : "";
          return `<c r="${ref}"${styleAttr} t="inlineStr"><is><t${preserve}>${escapeXml(text)}</t></is></c>`;
        })
        .filter(Boolean)
        .join("");
      return `<row r="${rowNum}"${htAttr}>${cellsXml}</row>`;
    })
    .join("");

  const mergesXml =
    sheet.merges && sheet.merges.length > 0
      ? `<mergeCells count="${sheet.merges.length}">${sheet.merges
          .map((m) => `<mergeCell ref="${colLetter(m.sCol)}${m.sRow + 1}:${colLetter(m.eCol)}${m.eRow + 1}"/>`)
          .join("")}</mergeCells>`
      : "";

  const rNs = hasDrawing ? ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"' : "";
  const drawingXml = hasDrawing ? `\n  <drawing r:id="rId1"/>` : "";

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"${rNs}>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowsXml}</sheetData>
  ${mergesXml}
  <pageMargins left="0.5" right="0.5" top="0.7" bottom="0.7" header="0.3" footer="0.3"/>${drawingXml}
</worksheet>`;
}

function buildDrawingXml(
  anchors: Array<{ relId: string; img: SheetImageSpec; picId: number }>,
): string {
  const EMU_PER_PX = 9525;
  const PAD_EMU = 57150; // ~6 px cell inset padding

  const anchorsXml = anchors
    .map(({ relId, img, picId }) => {
      const cx = Math.round((img.widthPx ?? 172) * EMU_PER_PX);
      const cy = Math.round((img.heightPx ?? 128) * EMU_PER_PX);
      const safeAlt = escapeXml(img.alt ?? `Picture ${picId}`);
      return `
  <xdr:oneCellAnchor>
    <xdr:from>
      <xdr:col>${img.col}</xdr:col>
      <xdr:colOff>${PAD_EMU}</xdr:colOff>
      <xdr:row>${img.row}</xdr:row>
      <xdr:rowOff>${PAD_EMU}</xdr:rowOff>
    </xdr:from>
    <xdr:ext cx="${cx}" cy="${cy}"/>
    <xdr:pic>
      <xdr:nvPicPr>
        <xdr:cNvPr id="${picId}" name="Picture ${picId}" descr="${safeAlt}"/>
        <xdr:cNvPicPr>
          <a:picLocks noChangeAspect="1"/>
        </xdr:cNvPicPr>
      </xdr:nvPicPr>
      <xdr:blipFill>
        <a:blip r:embed="${relId}"/>
        <a:stretch><a:fillRect/></a:stretch>
      </xdr:blipFill>
      <xdr:spPr>
        <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
      </xdr:spPr>
    </xdr:pic>
    <xdr:clientData/>
  </xdr:oneCellAnchor>`.trim();
    })
    .join("\n  ");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  ${anchorsXml}
</xdr:wsDr>`;
}

export function buildWorkbookXlsx(sheets: SheetSpec[]): Buffer {
  const safeSheets = sheets.map((s) => ({ ...s, name: sanitizeSheetName(s.name) }));

  // Decode embedded worksheet images and deduplicate identical image buffers across the workbook
  const mediaFiles: Array<{ fileName: string; ext: "jpeg" | "png" | "gif"; contentType: string; buffer: Buffer }> = [];
  const mediaByUri = new Map<string, string>(); // dataUri -> fileName ("image1.jpeg")
  const usedExts = new Map<"jpeg" | "png" | "gif", string>();
  const sheetDrawings = new Map<
    number,
    {
      drawingIndex: number;
      drawingXml: string;
      drawingRelsXml: string;
    }
  >();

  let nextDrawingIdx = 1;
  let nextPicId = 1;

  safeSheets.forEach((sheet, sheetIdx) => {
    if (!sheet.images || sheet.images.length === 0) return;

    const validAnchors: Array<{ relId: string; img: SheetImageSpec; picId: number; mediaFileName: string }> = [];
    const relIdByMedia = new Map<string, string>();

    for (const imgSpec of sheet.images) {
      let mediaFileName = mediaByUri.get(imgSpec.dataUri);
      if (!mediaFileName) {
        const decoded = decodeDataUriImage(imgSpec.dataUri);
        if (!decoded) continue;
        mediaFileName = `image${mediaFiles.length + 1}.${decoded.ext}`;
        mediaFiles.push({
          fileName: mediaFileName,
          ext: decoded.ext,
          contentType: decoded.contentType,
          buffer: decoded.buffer,
        });
        mediaByUri.set(imgSpec.dataUri, mediaFileName);
        usedExts.set(decoded.ext, decoded.contentType);
      }

      let relId = relIdByMedia.get(mediaFileName);
      if (!relId) {
        relId = `rId${relIdByMedia.size + 1}`;
        relIdByMedia.set(mediaFileName, relId);
      }

      validAnchors.push({
        relId,
        img: imgSpec,
        picId: nextPicId++,
        mediaFileName,
      });
    }

    if (validAnchors.length === 0) return;

    const drawingIndex = nextDrawingIdx++;
    const drawingXml = buildDrawingXml(validAnchors);
    const drawingRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${Array.from(relIdByMedia.entries())
    .map(
      ([fileName, relId]) =>
        `<Relationship Id="${relId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/${fileName}"/>`,
    )
    .join("\n  ")}
</Relationships>`;

    sheetDrawings.set(sheetIdx, { drawingIndex, drawingXml, drawingRelsXml });
  });

  const mediaDefaultsXml = Array.from(usedExts.entries())
    .map(([ext, ct]) => `\n  <Default Extension="${ext}" ContentType="${ct}"/>`)
    .join("");
  const drawingOverridesXml = Array.from(sheetDrawings.values())
    .map(
      (d) =>
        `\n  <Override PartName="/xl/drawings/drawing${d.drawingIndex}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`,
    )
    .join("");

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>${mediaDefaultsXml}
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${safeSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join("\n  ")}${drawingOverridesXml}
</Types>`;

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${safeSheets
      .map((s, i) => `<sheet name="${escapeXml(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join("\n    ")}
  </sheets>
</workbook>`;

  const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${safeSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join("\n  ")}
  <Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const entries: { name: string; content: string | Buffer }[] = [
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRels },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
    { name: "xl/styles.xml", content: buildStylesXml() },
    ...safeSheets.map((s, i) => ({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      content: buildWorksheetXml(s, sheetDrawings.has(i)),
    })),
  ];

  for (const [sheetIdx, d] of sheetDrawings.entries()) {
    entries.push({
      name: `xl/worksheets/_rels/sheet${sheetIdx + 1}.xml.rels`,
      content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${d.drawingIndex}.xml"/>
</Relationships>`,
    });
    entries.push({
      name: `xl/drawings/drawing${d.drawingIndex}.xml`,
      content: d.drawingXml,
    });
    entries.push({
      name: `xl/drawings/_rels/drawing${d.drawingIndex}.xml.rels`,
      content: d.drawingRelsXml,
    });
  }

  for (const m of mediaFiles) {
    entries.push({
      name: `xl/media/${m.fileName}`,
      content: m.buffer,
    });
  }

  return buildZip(entries);
}

// ─── Domain Builders (FM-QA-S15 Complete Parity with PDF + Embedded Photos) ───

function formatThaiDateTime(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("th-TH", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

function formatThaiDate(iso: string | null | undefined): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("th-TH", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    timeZone: "Asia/Bangkok",
  });
}

function unitResultStyle(result: string): CellStyle {
  if (result === "PASS") return 10;
  if (result === "REJECT" || result === "NG" || result === "REWORK" || result === "NOT_PASSED") return 11;
  return 5;
}

function formatStageLabel(role?: "QC" | "QA", roundNo?: number): string {
  const r = roundNo ?? 1;
  if (role === "QA") {
    return r > 1 ? `QA สุ่มตรวจซ้ำ (รอบ #${r})` : "QA สุ่มตรวจ AQL (#1)";
  }
  return r > 1 ? `QC ตรวจซ้ำ Rework (รอบ #${r})` : "QC ตรวจรับรอบแรก (#1)";
}

function formatTopicHeader(itemSeq?: number | null, topicCode?: string | null, itemTitle?: string | null): string {
  const prefix = itemSeq != null ? `ข้อที่ ${itemSeq}` : topicCode ? `หัวข้อ ${topicCode}` : "หัวข้อการตรวจ";
  return itemTitle ? `${prefix}: ${itemTitle}` : prefix;
}

function unitPhotoToReportPhoto(photo: ReportUnitPhoto): ReportPhoto {
  return {
    id: photo.id,
    unitId: photo.unitId,
    kind: "PHOTO",
    role: photo.role,
    roundNo: photo.roundNo,
    cycleNo: photo.cycleNo,
    modelCode: photo.modelCode,
    serialPump: photo.serialPump,
    serialMotor: photo.serialMotor ?? undefined,
    defectName: photo.caption,
    part: photo.slot,
    isUnitPhoto: true,
    photoSlot: photo.slot,
    uri: photo.uri,
    mime: photo.mime,
    capturedAt: photo.capturedAt,
    inspectorName: photo.inspectorName,
  };
}

function getMediaForUnit(
  unit: ReportUnitItem,
  defectPhotos: ReportPhoto[],
  unitPhotosAsReport: ReportPhoto[],
): ReportPhoto[] {
  const matchFn = (m: ReportPhoto) =>
    (m.unitId && m.unitId === unit.id) ||
    (m.serialPump === unit.serialPump && (m.role ?? "QC") === unit.role && (m.roundNo ?? 1) === unit.roundNo);
  return [...defectPhotos.filter(matchFn), ...unitPhotosAsReport.filter(matchFn)];
}

function formatMediaCountText(items: ReportPhoto[]): string {
  if (items.length === 0) return "-";
  const pCount = items.filter((i) => (i.kind ?? "PHOTO") === "PHOTO").length;
  const vCount = items.filter((i) => i.kind === "VIDEO").length;
  const parts: string[] = [];
  if (pCount > 0) parts.push(`ภาพถ่าย ${pCount} ไฟล์`);
  if (vCount > 0) parts.push(`วิดีโอ ${vCount} ไฟล์`);
  return parts.join(", ");
}

function buildPlanReportSheets(
  report: InspectionReportData,
  opts: {
    scope?: ReportScope;
    includePhotos?: boolean;
    summarySheetName?: string;
    unitSheetName?: string;
    evidenceSheetName?: string;
  } = {},
): SheetSpec[] {
  const scope = opts.scope ?? "ALL";
  const includePhotos = opts.includePhotos !== false;
  const summarySheetName = opts.summarySheetName ?? "สรุปและข้อบกพร่อง";
  const unitSheetName = opts.unitSheetName ?? "รายเครื่อง (Serial)";
  const evidenceSheetName = opts.evidenceSheetName ?? "รูปหลักฐาน (Evidence)";

  const { plan, qcSummary, qaSummary, approvals } = report;
  const defectBreakdown =
    scope === "ALL"
      ? report.defectBreakdown
      : report.defectBreakdown.filter((item) => item.discoveredByRole === scope);
  const inspectedUnits =
    scope === "ALL"
      ? report.inspectedUnits
      : report.inspectedUnits.filter((unit) => unit.role === scope);
  const scopedDefectMedia =
    scope === "ALL"
      ? report.defectPhotos
      : report.defectPhotos.filter((m) => (m.role ?? "QC") === scope);
  const scopedUnitPhotos =
    scope === "ALL"
      ? report.unitPhotos ?? []
      : (report.unitPhotos ?? []).filter((m) => m.role === scope);

  const scopeLabel = scope === "QC" ? " (Report QC)" : scope === "QA" ? " (Report QA)" : "";
  const docNoLabel = plan.docType === "PO" ? "PO No." : "INVOICE No.";
  const lotQtyLabel = plan.docType === "PO" ? "จำนวนตาม PO (เครื่อง)" : "จำนวนตาม INVOICE (เครื่อง)";
  const vendorLabel =
    plan.vendorName ?? (plan.department ? `ผลิตเอง แผนก ${plan.department}` : "ภายในประเทศ (Domestic)");

  const summaryRows: (CellInput | string | number | null | undefined)[][] = [];
  const merges: MergeRange[] = [];
  const MAX_COL = 15; // 16 columns (A..P)

  // Header & ISO Document Control Block (FM-QA-S15 Rev.02)
  summaryRows.push([
    {
      value: `ใบรับรองและรายงานผลการตรวจสอบคุณภาพสินค้า (Official Quality Inspection Report)${scopeLabel} — QIR-${plan.planNo}`,
      style: 1,
    },
  ]);
  merges.push({ sRow: 0, sCol: 0, eRow: 0, eCol: MAX_COL });
  summaryRows.push([
    {
      value: `บริษัท ธีรวัฒน์ เครื่องอัดลม จำกัด (TIRAWAT AIR COMPRESSORS LIMITED) · รหัสเอกสาร FM-QA-S15 (Rev.02) · วันที่ออกเอกสาร ${formatThaiDate(plan.updatedAt || plan.createdAt)}`,
      style: 0,
    },
  ]);
  merges.push({ sRow: 1, sCol: 0, eRow: 1, eCol: MAX_COL });
  summaryRows.push([]);

  // Section 1: Lot Identification (ส่วนที่ 1: ข้อมูลประจำล็อต)
  const sec1Row = summaryRows.length;
  summaryRows.push([{ value: "ส่วนที่ 1: ข้อมูลประจำล็อต (Lot Identification)", style: 2 }]);
  merges.push({ sRow: sec1Row, sCol: 0, eRow: sec1Row, eCol: MAX_COL });

  const adminEditCount = report.inspectedUnits.filter((u) => u.adminStatus?.phase === "EDITING").length;
  const adminReworkCount = report.inspectedUnits.filter(
    (u) => u.adminStatus?.phase === "REWORK_PENDING",
  ).length;
  const lotStatusText =
    adminEditCount > 0
      ? `${planStatusLabel(plan.status as PlanStatus)} · กำลังแก้ไขโดย Admin (${adminEditCount} เครื่อง)`
      : adminReworkCount > 0
        ? `${planStatusLabel(plan.status as PlanStatus)} · รอตรวจซ้ำ Rework (คำสั่ง Admin ${adminReworkCount} เครื่อง)`
        : planStatusLabel(plan.status as PlanStatus);

  summaryRows.push([
    { value: "เลขที่รายงาน", style: 12 },
    { value: `QIR-${plan.planNo}`, style: 4 },
    { value: "เลขที่แผนตรวจ", style: 12 },
    { value: plan.planNo, style: 4 },
    { value: docNoLabel, style: 12 },
    { value: plan.docNo, style: 4 },
    { value: "สถานะแผน", style: 12 },
    { value: lotStatusText, style: adminEditCount > 0 || adminReworkCount > 0 ? 11 : 4 },
  ]);
  summaryRows.push([
    { value: "รุ่นสินค้า (Model)", style: 12 },
    {
      value: plan.modelDescription ? `${plan.modelCode} (${plan.modelDescription})` : plan.modelCode,
      style: 4,
    },
    { value: "รหัสสินค้า FG", style: 12 },
    { value: plan.fgCode ?? "-", style: 4 },
    { value: "ยี่ห้อ / ประเภทปั๊ม", style: 12 },
    { value: `${plan.brandName} · ${plan.pumpType ?? "-"}`, style: 4 },
    { value: "ผู้จำหน่าย / โรงงาน", style: 12 },
    { value: vendorLabel, style: 4 },
  ]);
  summaryRows.push([
    { value: lotQtyLabel, style: 12 },
    { value: plan.lotQty, style: 6 },
    { value: "เกณฑ์ AQL", style: 12 },
    { value: `AQL ${plan.aqlLevel} (Ac ${plan.aqlAcceptNum} / Re ${plan.aqlRejectNum})`, style: 5 },
    { value: "วันที่เปิดแผน", style: 12 },
    { value: formatThaiDate(plan.createdAt), style: 5 },
    { value: "รหัสแบบฟอร์ม", style: 12 },
    { value: "FM-QA-S15 (Rev.02)", style: 5 },
  ]);
  summaryRows.push([]);

  // Section 2: Executive Inspection Summary (ส่วนที่ 2: สรุปผลการตรวจสอบคุณภาพ)
  const sec2HeaderRow = summaryRows.length;
  summaryRows.push([{ value: "ส่วนที่ 2: สรุปผลการตรวจสอบคุณภาพ (Executive Inspection Summary)", style: 2 }]);
  merges.push({ sRow: sec2HeaderRow, sCol: 0, eRow: sec2HeaderRow, eCol: 7 });

  summaryRows.push([
    { value: "ตรวจ QC จริง", style: 3 },
    { value: "ผ่านรอบแรก (Pass)", style: 3 },
    { value: "จำนวน QC ตามแผน", style: 3 },
    { value: "แก้ไขงาน (Rework)", style: 3 },
    { value: "อนุโลม (Concession)", style: 3 },
    { value: "คัดออก (Reject)", style: 3 },
    { value: "สุ่มตรวจ QA AQL", style: 3 },
  ]);
  merges.push({ sRow: sec2HeaderRow + 1, sCol: 6, eRow: sec2HeaderRow + 1, eCol: 7 });
  summaryRows.push([
    { value: `${qcSummary.totalInspected} เครื่อง`, style: 5 },
    { value: `${qcSummary.passCount} เครื่อง (${qcSummary.firstTimePassRate}%)`, style: 10 },
    { value: `${plan.qcRequired} เครื่อง`, style: 5 },
    { value: `${qcSummary.reworkCount} เครื่อง`, style: 5 },
    { value: `${qcSummary.concessionCount} เครื่อง`, style: 5 },
    { value: `${qcSummary.rejectCount} เครื่อง`, style: qcSummary.rejectCount > 0 ? 11 : 5 },
    {
      value: `${qaSummary.totalSampled} / ${plan.qaRequired} เครื่อง (${qaSummary.decision})`,
      style: qaSummary.decision === "ACCEPT" ? 10 : qaSummary.decision === "REJECT" ? 11 : 5,
    },
  ]);
  merges.push({ sRow: sec2HeaderRow + 2, sCol: 6, eRow: sec2HeaderRow + 2, eCol: 7 });
  summaryRows.push([]);

  // Section 3: Defect Analysis & Rework Cost Table (ส่วนที่ 3: ตารางวิเคราะห์ข้อบกพร่องที่ตรวจพบ)
  const sec3Row = summaryRows.length;
  summaryRows.push([
    { value: "ส่วนที่ 3: ตารางวิเคราะห์ข้อบกพร่องที่ตรวจพบ วิธีแก้ไข (Rework) และค่าใช้จ่าย", style: 2 },
  ]);
  merges.push({ sRow: sec3Row, sCol: 0, eRow: sec3Row, eCol: MAX_COL });

  summaryRows.push([
    { value: "ลำดับ", style: 3 },
    { value: "รหัสอาการ", style: 3 },
    { value: "อาการข้อบกพร่อง (ภาษาไทย)", style: 3 },
    { value: "อาการ (English)", style: 3 },
    { value: "หมวดหมู่", style: 3 },
    { value: "ความรุนแรง", style: 3 },
    { value: "พบโดย", style: 3 },
    { value: "จำนวนที่พบ (เครื่อง)", style: 3 },
    { value: "อัตราการพบ (%)", style: 3 },
    { value: "คาดการณ์ทั้งล็อต (เครื่อง)", style: 3 },
    { value: "วิธีแก้ไข (Rework)", style: 3 },
    { value: "คำแนะนำ", style: 3 },
    { value: "ค่าวัสดุ (บาท)", style: 3 },
    { value: "ค่าอะไหล่ (บาท)", style: 3 },
    { value: "ค่าแรง Rework (บาท)", style: 3 },
    { value: "รวมค่าใช้จ่าย (บาท)", style: 3 },
  ]);

  let totalMaterial = 0;
  let totalParts = 0;
  let totalLabor = 0;

  if (defectBreakdown.length === 0) {
    const emptyRowIdx = summaryRows.length;
    summaryRows.push([{ value: "✓ ไม่พบข้อบกพร่องหรือรายการไม่ผ่านเกณฑ์ในล็อตการตรวจสอบนี้ (0 อาการ)", style: 10 }]);
    merges.push({ sRow: emptyRowIdx, sCol: 0, eRow: emptyRowIdx, eCol: MAX_COL });
  } else {
    defectBreakdown.forEach((item, idx) => {
      const mat = item.materialCost ?? 0;
      const parts = item.partsCost ?? 0;
      const labor = item.laborCost ?? 0;
      const rowTotal = mat + parts + labor;
      totalMaterial += mat;
      totalParts += parts;
      totalLabor += labor;

      summaryRows.push([
        { value: idx + 1, style: 5 },
        { value: item.defectCode, style: 5 },
        { value: item.defectName, style: 4 },
        { value: item.defectNameEn ?? "-", style: 4 },
        { value: item.category ?? "-", style: 4 },
        { value: formatSeverityLabel(item.severity), style: item.severity === "CRITICAL" ? 11 : 5 },
        { value: item.discoveredByRole, style: 5 },
        { value: item.affectedUnitsCount, style: 6 },
        { value: `${item.occurrenceRatePercent}%`, style: 5 },
        { value: item.expectedLotCount, style: 6 },
        { value: item.fixMethod ?? "-", style: 4 },
        { value: item.recommendation ?? "-", style: 4 },
        { value: item.materialCost !== null ? item.materialCost : "-", style: item.materialCost !== null ? 7 : 5 },
        { value: item.partsCost !== null ? item.partsCost : "-", style: item.partsCost !== null ? 7 : 5 },
        { value: item.laborCost !== null ? item.laborCost : "-", style: item.laborCost !== null ? 7 : 5 },
        { value: rowTotal > 0 ? rowTotal : "-", style: rowTotal > 0 ? 7 : 5 },
      ]);
    });

    const totalRowIdx = summaryRows.length;
    summaryRows.push([
      { value: "รวมค่าใช้จ่าย Rework ทั้งสิ้น (บาท)", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: "", style: 8 },
      { value: totalMaterial, style: 9 },
      { value: totalParts, style: 9 },
      { value: totalLabor, style: 9 },
      { value: totalMaterial + totalParts + totalLabor, style: 9 },
    ]);
    merges.push({ sRow: totalRowIdx, sCol: 0, eRow: totalRowIdx, eCol: 11 });
  }

  summaryRows.push([]);

  // Section 6: Official Certification & Electronic Approvals (ส่วนที่ 6: การลงนามรับรองผลการตรวจสอบคุณภาพ)
  const sec6Row = summaryRows.length;
  summaryRows.push([
    { value: "ส่วนที่ 6: การลงนามรับรองผลการตรวจสอบคุณภาพ (Official Certification & Electronic Approvals)", style: 2 },
  ]);
  merges.push({ sRow: sec6Row, sCol: 0, eRow: sec6Row, eCol: 6 });

  summaryRows.push([
    { value: "ตำแหน่ง / ขั้นตอน", style: 3 },
    { value: "ชื่อผู้ลงนาม", style: 3 },
    { value: "รหัสพนักงาน", style: 3 },
    { value: "สถานะการรับรอง", style: 3 },
    { value: "ตราประทับอิเล็กทรอนิกส์", style: 3 },
    { value: "วันที่ลงนาม", style: 3 },
    { value: "บทบาท", style: 3 },
  ]);

  for (const app of approvals) {
    summaryRows.push([
      { value: app.title, style: 4 },
      { value: app.name || "-", style: 4 },
      { value: app.employeeCode || "-", style: 5 },
      { value: app.status, style: app.status === "APPROVED" ? 10 : app.status === "REJECTED" ? 11 : 5 },
      {
        value: app.status === "APPROVED" ? "ELECTRONICALLY SIGNED" : "(รอการตรวจสอบและลงนาม)",
        style: app.status === "APPROVED" ? 10 : 5,
      },
      { value: formatThaiDateTime(app.signedAt), style: 5 },
      { value: app.role, style: 5 },
    ]);
  }

  // Sheet 2: Section 4 Per-unit inspected serials (ส่วนที่ 4: บันทึกผลการตรวจสอบรายเครื่อง)
  const unitPhotosAsReport = scopedUnitPhotos.map(unitPhotoToReportPhoto);
  const unitRows: (CellInput | string | number | null | undefined)[][] = [
    [
      {
        value: `ส่วนที่ 4: บันทึกผลการตรวจสอบรายเครื่อง (Serial Unit Inspection Log) — แผน ${plan.planNo} (${plan.modelCode}) รวม ${inspectedUnits.length} รายการ`,
        style: 1,
      },
    ],
    [],
    [
      { value: "ลำดับ", style: 3 },
      { value: "Serial ปั๊ม", style: 3 },
      { value: "Serial มอเตอร์", style: 3 },
      { value: "Serial ผู้ผลิต", style: 3 },
      { value: "ฝ่ายตรวจ", style: 3 },
      { value: "รอบการตรวจ", style: 3 },
      { value: "ผลตรวจ", style: 3 },
      { value: "การจัดการ", style: 3 },
      { value: "อาการบกพร่องที่พบ", style: 3 },
      { value: "วิธีแก้ไข (Rework)", style: 3 },
      { value: "หลักฐานแนบ", style: 3 },
      { value: "ผู้ตรวจสอบ", style: 3 },
      { value: "วัน-เวลาที่บันทึก", style: 3 },
    ],
  ];

  inspectedUnits.forEach((unit, idx) => {
    const unitMedia = getMediaForUnit(unit, scopedDefectMedia, unitPhotosAsReport);
    const adminLabel = unit.adminStatus?.label;
    const decisionCell = adminLabel
      ? unit.failureDecision
        ? `${unit.failureDecision} (${adminLabel})`
        : adminLabel
      : (unit.failureDecision ?? "-");
    const reworkNoteCell =
      unit.adminStatus?.phase === "REWORK_PENDING" && unit.adminStatus.reason
        ? unit.fixNotes
          ? `${unit.fixNotes} | คำสั่ง Admin (${unit.adminStatus.actorName}): ${unit.adminStatus.reason}`
          : `คำสั่ง Admin (${unit.adminStatus.actorName}): ${unit.adminStatus.reason}`
        : (unit.fixNotes ?? "-");

    unitRows.push([
      { value: idx + 1, style: 5 },
      { value: unit.serialPump, style: 4 },
      { value: unit.serialMotor || "-", style: 4 },
      { value: unit.serialSupplier || "-", style: 4 },
      { value: unit.role, style: 5 },
      { value: unit.roundNo > 1 ? `Rework (#${unit.roundNo})` : "รอบปกติ (#1)", style: 5 },
      {
        value: unit.adminStatus?.phase === "EDITING" ? `${unit.result} (กำลังแก้ไขโดย Admin)` : unit.result,
        style: unit.adminStatus?.phase === "EDITING" ? 11 : unitResultStyle(unit.result),
      },
      {
        value: decisionCell,
        style:
          unit.adminStatus?.phase === "EDITING" || unit.adminStatus?.phase === "REWORK_PENDING"
            ? 11
            : unit.adminStatus?.phase === "REWORK_COMPLETED"
              ? 10
              : 5,
      },
      { value: unit.defectsList ?? "-", style: 4 },
      { value: reworkNoteCell, style: 4 },
      { value: formatMediaCountText(unitMedia), style: 5 },
      { value: unit.inspectorName, style: 4 },
      { value: formatThaiDateTime(unit.completedAt), style: 5 },
    ]);
  });

  const sheets: SheetSpec[] = [
    {
      name: summarySheetName,
      colWidths: [15, 16, 28, 20, 18, 12, 10, 14, 14, 16, 28, 26, 15, 15, 16, 16],
      rows: summaryRows,
      merges,
    },
    {
      name: unitSheetName,
      colWidths: [8, 20, 18, 18, 10, 16, 14, 14, 30, 32, 22, 22, 18],
      rows: unitRows,
      merges: [{ sRow: 0, sCol: 0, eRow: 0, eCol: 12 }],
    },
  ];

  // Sheet 3: Section 5 Photographic Evidence, Digital Video Log & Unit Delivery Photos
  const defectPhotosOnly = scopedDefectMedia.filter((m) => (m.kind ?? "PHOTO") === "PHOTO");
  const videosOnly = scopedDefectMedia.filter((m) => m.kind === "VIDEO");
  const hasAnyEvidence =
    (includePhotos && (defectPhotosOnly.length > 0 || scopedUnitPhotos.length > 0)) || videosOnly.length > 0;

  if (hasAnyEvidence) {
    const evRows: (CellInput | string | number | null | undefined)[][] = [];
    const evMerges: MergeRange[] = [];
    const evRowHeights: Record<number, number> = {};
    const evImages: SheetImageSpec[] = [];

    evRows.push([
      {
        value: `ส่วนที่ 5: ทะเบียนภาพถ่ายหลักฐานและรายการสื่อประกอบการตรวจสอบ (Inspection Evidence Record) — แผน ${plan.planNo}`,
        style: 1,
      },
    ]);
    evMerges.push({ sRow: 0, sCol: 0, eRow: 0, eCol: 8 });
    evRows.push([]);

    // 5.1 Defect Photographic Evidence
    if (includePhotos && defectPhotosOnly.length > 0) {
      const hRow = evRows.length;
      evRows.push([
        {
          value: `5.1 ภาพถ่ายหลักฐานข้อบกพร่อง (Defect Photographic Evidence — รวม ${defectPhotosOnly.length} ภาพ)`,
          style: 2,
        },
      ]);
      evMerges.push({ sRow: hRow, sCol: 0, eRow: hRow, eCol: 8 });

      evRows.push([
        { value: "ลำดับ", style: 3 },
        { value: "รูปภาพหลักฐาน", style: 3 },
        { value: "ขั้นตอนการตรวจ", style: 3 },
        { value: "ความรุนแรง", style: 3 },
        { value: "รุ่น / Serial ปั๊ม", style: 3 },
        { value: "หัวข้อการตรวจ", style: 3 },
        { value: "อาการและจุดที่พบ", style: 3 },
        { value: "ผู้ถ่ายภาพ", style: 3 },
        { value: "วัน-เวลาที่ถ่าย", style: 3 },
      ]);

      defectPhotosOnly.forEach((photo, idx) => {
        const rIdx = evRows.length;
        const hasEmbed = photo.uri.trim().startsWith("data:image/");
        if (hasEmbed) {
          evRowHeights[rIdx] = 110; // ~146 px row height to comfortably frame 172x128 px photo
          evImages.push({
            row: rIdx,
            col: 1,
            dataUri: photo.uri,
            widthPx: 172,
            heightPx: 128,
            alt: `${photo.defectCode ? `${photo.defectCode} ` : ""}${photo.defectName} (${photo.serialPump})`,
          });
        }
        evRows.push([
          { value: idx + 1, style: 5 },
          { value: hasEmbed ? "" : photo.uri, style: 5 },
          { value: formatStageLabel(photo.role, photo.roundNo), style: 5 },
          {
            value: formatSeverityLabel(photo.severity ?? "MAJOR"),
            style: photo.severity === "CRITICAL" ? 11 : 5,
          },
          { value: `${photo.modelCode ?? plan.modelCode} · S/N: ${photo.serialPump}`, style: 4 },
          { value: formatTopicHeader(photo.itemSeq, photo.topicCode, photo.itemTitle), style: 4 },
          {
            value: `${photo.defectCode ? `${photo.defectCode} · ` : ""}${photo.defectName} (จุด/ชิ้นส่วน: ${photo.part ?? "ไม่ระบุ"})`,
            style: 4,
          },
          { value: photo.inspectorName, style: 4 },
          { value: formatThaiDateTime(photo.capturedAt), style: 5 },
        ]);
      });

      evRows.push([]);
    }

    // 5.2 Digital Video Evidence Reference Log
    if (videosOnly.length > 0) {
      const vRow = evRows.length;
      evRows.push([
        {
          value: `5.2 บันทึกอ้างอิงไฟล์วิดีโอหลักฐานในระบบดิจิทัล (Digital Video Evidence Record — รวม ${videosOnly.length} ไฟล์)`,
          style: 2,
        },
      ]);
      evMerges.push({ sRow: vRow, sCol: 0, eRow: vRow, eCol: 8 });

      evRows.push([
        { value: "รหัสไฟล์", style: 3 },
        { value: "ประเภทสื่อ", style: 3 },
        { value: "ขั้นตอนการตรวจ", style: 3 },
        { value: "ความรุนแรง", style: 3 },
        { value: "รุ่น / Serial ปั๊ม", style: 3 },
        { value: "หัวข้อการตรวจ", style: 3 },
        { value: "อาการและจุดที่พบ", style: 3 },
        { value: "ผู้บันทึก", style: 3 },
        { value: "วัน-เวลาที่บันทึก", style: 3 },
      ]);

      videosOnly.forEach((vid, idx) => {
        evRows.push([
          { value: `VID-${String(idx + 1).padStart(2, "0")}`, style: 5 },
          { value: "วิดีโอหลักฐาน (เปิดดูในระบบ QA & QC System)", style: 5 },
          { value: formatStageLabel(vid.role, vid.roundNo), style: 5 },
          { value: formatSeverityLabel(vid.severity ?? "MAJOR"), style: vid.severity === "CRITICAL" ? 11 : 5 },
          { value: `${vid.modelCode ?? plan.modelCode} · S/N: ${vid.serialPump}`, style: 4 },
          { value: formatTopicHeader(vid.itemSeq, vid.topicCode, vid.itemTitle), style: 4 },
          {
            value: `${vid.defectCode ? `${vid.defectCode} · ` : ""}${vid.defectName} (${vid.part ?? "ไม่ระบุชิ้นส่วน"})`,
            style: 4,
          },
          { value: vid.inspectorName, style: 4 },
          { value: formatThaiDateTime(vid.capturedAt), style: 5 },
        ]);
      });

      evRows.push([]);
    }

    // 5.3 Unit Walkaround Delivery Photos
    if (includePhotos && scopedUnitPhotos.length > 0) {
      const uRow = evRows.length;
      evRows.push([
        {
          value: `5.3 ภาพถ่ายรอบตัวเครื่องหลังตรวจผ่าน (Unit Delivery Photo Record — รวม ${scopedUnitPhotos.length} ภาพ)`,
          style: 2,
        },
      ]);
      evMerges.push({ sRow: uRow, sCol: 0, eRow: uRow, eCol: 8 });

      evRows.push([
        { value: "ลำดับ", style: 3 },
        { value: "รูปถ่ายตัวเครื่อง", style: 3 },
        { value: "ขั้นตอนการตรวจ", style: 3 },
        { value: "ผลการตรวจ", style: 3 },
        { value: "รุ่น / Serial ปั๊ม", style: 3 },
        { value: "มุมกล้อง / จุดถ่าย", style: 3 },
        { value: "รหัสช่องภาพ (Slot)", style: 3 },
        { value: "ผู้ตรวจ", style: 3 },
        { value: "วัน-เวลาที่ถ่าย", style: 3 },
      ]);

      scopedUnitPhotos.forEach((photo, idx) => {
        const rIdx = evRows.length;
        const hasEmbed = photo.uri.trim().startsWith("data:image/");
        if (hasEmbed) {
          evRowHeights[rIdx] = 110;
          evImages.push({
            row: rIdx,
            col: 1,
            dataUri: photo.uri,
            widthPx: 172,
            heightPx: 128,
            alt: `${photo.caption} (${photo.serialPump})`,
          });
        }
        evRows.push([
          { value: idx + 1, style: 5 },
          { value: hasEmbed ? "" : photo.uri, style: 5 },
          { value: formatStageLabel(photo.role, photo.roundNo), style: 5 },
          { value: photo.result, style: unitResultStyle(photo.result) },
          { value: `${photo.modelCode} · S/N: ${photo.serialPump}`, style: 4 },
          { value: photo.caption, style: 4 },
          { value: photo.slot, style: 5 },
          { value: photo.inspectorName, style: 4 },
          { value: formatThaiDateTime(photo.capturedAt), style: 5 },
        ]);
      });
    }

    sheets.push({
      name: evidenceSheetName,
      colWidths: [10, 28, 22, 14, 24, 28, 32, 20, 18],
      rows: evRows,
      merges: evMerges,
      rowHeights: evRowHeights,
      images: evImages,
    });
  }

  return sheets;
}

function correctionSheet(entries: readonly ReportQcCorrection[]): SheetSpec {
  return {
    name: "เหตุผลการแก้ไข QC",
    colWidths: [19, 18, 12, 24, 28, 38, 24, 65],
    rows: [
      [
        "เลขที่แผน",
        "Serial",
        "รอบ",
        "ผู้แก้ไข (Admin)",
        "การตัดสินใจของ Admin",
        "หัวข้อตรวจ",
        "วันที่แก้ไข",
        "เหตุผลการแก้ไข",
      ].map((value) => ({ value, style: 2 })),
      ...entries.map((entry) =>
        [
          entry.planNo,
          entry.serialPump,
          entry.roundNo,
          entry.actor,
          entry.decisionLabel ?? "-",
          entry.itemTitle,
          formatThaiDateTime(entry.at),
          entry.reason,
        ].map((value): CellInput => ({ value, style: 4 })),
      ),
    ],
  };
}

/**
 * Generates an official Excel (.xlsx) workbook for a single plan's Quality Inspection Report (`FM-QA-S15 Rev.02`),
 * including all 6 sections and native embedded photographic evidence when photos are present.
 */
export function buildInspectionReportExcel(
  report: InspectionReportData,
  scopeOrOptions: ReportScope | ExcelBuildOptions = "ALL",
): Buffer {
  const opts: ExcelBuildOptions =
    typeof scopeOrOptions === "string" ? { scope: scopeOrOptions } : scopeOrOptions;
  const sheets = buildPlanReportSheets(report, {
    scope: opts.scope ?? "ALL",
    includePhotos: opts.includePhotos !== false,
  });
  if (report.qcCorrections?.length) sheets.push(correctionSheet(report.qcCorrections));
  return buildWorkbookXlsx(sheets);
}

function buildReportsIndexSheet(reports: ReportsListItem[], sheetName = "รายการรายงานทั้งหมด"): SheetSpec {
  const rows: (CellInput | string | number | null | undefined)[][] = [
    [{ value: `รายงานสรุปผลการตรวจสอบคุณภาพ (Quality Inspection Reports Index) — ${reports.length} รายการ`, style: 1 }],
    [],
    [
      { value: "ลำดับ", style: 3 },
      { value: "เลขที่แผน", style: 3 },
      { value: "วันที่เปิดแผน", style: 3 },
      { value: "ประเภทเอกสาร", style: 3 },
      { value: "เลขที่เอกสาร", style: 3 },
      { value: "ผู้จำหน่าย", style: 3 },
      { value: "รหัสรุ่น", style: 3 },
      { value: "ยี่ห้อ", style: 3 },
      { value: "ประเภทปั๊ม", style: 3 },
      { value: "จำนวนล็อต", style: 3 },
      { value: "QC ตรวจแล้ว", style: 3 },
      { value: "QC ต้องตรวจ", style: 3 },
      { value: "QA สุ่มแล้ว", style: 3 },
      { value: "QA ต้องสุ่ม", style: 3 },
      { value: "จำนวน Defect", style: 3 },
      { value: `อายุค้าง (SLA ${REPORT_SLA_DAYS} วัน)`, style: 3 },
      { value: "สถานะ", style: 3 },
    ],
  ];

  reports.forEach((rep, idx) => {
    const sla = getReportSlaState(rep.status, rep.ageDays);
    const slaText =
      sla === "done"
        ? rep.status === "CANCELLED"
          ? "ยกเลิก"
          : "ปิดงานแล้ว"
        : sla === "overdue"
          ? `เกิน SLA (${rep.ageDays} วัน)`
          : `${rep.ageDays} วัน`;

    const indexStatusText =
      (rep.adminEditingCount ?? 0) > 0
        ? `${planStatusLabel(rep.status as PlanStatus)} · กำลังแก้ไขโดย Admin (${rep.adminEditingCount})`
        : (rep.adminReworkCount ?? 0) > 0
          ? `${planStatusLabel(rep.status as PlanStatus)} · รอตรวจซ้ำ Rework (คำสั่ง Admin)`
          : planStatusLabel(rep.status as PlanStatus);

    rows.push([
      { value: idx + 1, style: 5 },
      { value: rep.planNo, style: 4 },
      { value: formatThaiDate(rep.createdAt), style: 5 },
      { value: rep.docType, style: 5 },
      { value: rep.docNo, style: 4 },
      { value: rep.vendorName ?? "ในประเทศ", style: 4 },
      { value: rep.modelCode, style: 4 },
      { value: rep.brandName, style: 4 },
      { value: rep.pumpType ?? "-", style: 4 },
      { value: rep.lotQty, style: 6 },
      { value: rep.qcDoneTotal, style: 6 },
      { value: rep.qcRequired, style: 6 },
      { value: rep.qaDoneTotal, style: 6 },
      { value: rep.qaRequired, style: 6 },
      { value: rep.defectsCount, style: 6 },
      { value: slaText, style: sla === "overdue" ? 11 : sla === "done" ? 10 : 5 },
      {
        value: indexStatusText,
        style: (rep.adminEditingCount ?? 0) > 0 || (rep.adminReworkCount ?? 0) > 0 ? 11 : 5,
      },
    ]);
  });

  return {
    name: sheetName,
    colWidths: [8, 16, 14, 12, 18, 24, 18, 14, 16, 12, 12, 12, 12, 12, 13, 18, 18],
    rows,
    merges: [{ sRow: 0, sCol: 0, eRow: 0, eCol: 16 }],
  };
}

/**
 * Generates an Excel (.xlsx) summary workbook for the filtered `/reports` index list (FR-RPT-07 / FR-RPT-08).
 */
export function buildReportsIndexExcel(reports: ReportsListItem[], corrections: readonly ReportQcCorrection[] = []): Buffer {
  const sheets = [buildReportsIndexSheet(reports)];
  if (corrections.length) sheets.push(correctionSheet(corrections));
  return buildWorkbookXlsx(sheets);
}

/**
 * Generates a single combined Excel (.xlsx) workbook for multi-report batch emails:
 * - Sheet 1: `00_สรุปรวมทุกแผน` (Executive summary table of all selected plans)
 * - Subsequent sheets: `<planNo> สรุป`, `<planNo> Serial`, and `<planNo> รูปภาพ` (when photos exist) for every selected plan
 */
export function buildCombinedReportsExcel(
  reports: readonly InspectionReportData[],
  listItems: ReportsListItem[],
  options: { includePhotos?: boolean } = {},
): Buffer {
  const sheets: SheetSpec[] = [buildReportsIndexSheet(listItems, "00_สรุปรวมทุกแผน")];
  const usedNames = new Set<string>(["00_สรุปรวมทุกแผน"]);

  const uniqueSheetName = (raw: string): string => {
    const clean = raw.replace(/[\\/?*[\]:]/g, "-").trim().slice(0, 31) || "Sheet";
    if (!usedNames.has(clean)) {
      usedNames.add(clean);
      return clean;
    }
    let suffix = 2;
    while (true) {
      const tag = `_${suffix}`;
      const candidate = `${clean.slice(0, 31 - tag.length)}${tag}`;
      if (!usedNames.has(candidate)) {
        usedNames.add(candidate);
        return candidate;
      }
      suffix += 1;
    }
  };

  for (const rep of reports) {
    const sumName = uniqueSheetName(`${rep.plan.planNo} สรุป`);
    const serName = uniqueSheetName(`${rep.plan.planNo} Serial`);
    const evName = uniqueSheetName(`${rep.plan.planNo} รูปภาพ`);
    const planSheets = buildPlanReportSheets(rep, {
      scope: "ALL",
      includePhotos: options.includePhotos !== false,
      summarySheetName: sumName,
      unitSheetName: serName,
      evidenceSheetName: evName,
    });
    sheets.push(...planSheets);
  }
  const corrections = reports.flatMap((report) => report.qcCorrections ?? []);
  if (corrections.length) sheets.push(correctionSheet(corrections));
  return buildWorkbookXlsx(sheets);
}

/** Builds a safe Content-Disposition header for `.xlsx` downloads. */
export function excelDownloadHeaders(fileBaseName: string): HeadersInit {
  const safeAscii = fileBaseName.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "") || "QA_QC_System_Report";
  const fileName = safeAscii.endsWith(".xlsx") ? safeAscii : `${safeAscii}.xlsx`;
  return {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename="${fileName}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "Cache-Control": "no-store",
  };
}
