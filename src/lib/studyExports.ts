import type { ADKOTMDimensionKey, CrossAnalysisFormula, InterviewRecord } from '../types';
import {
  ADKOTM_PARAMETER_CATALOG,
  ensureFieldStates,
  isHumanVerifiedRecord,
  stripRecordingExtension,
} from './adkotmCopilot';
import { computeTraceableDimensionDataset, type TraceableDimensionDataset } from './decodeAnalytics';
import {
  CrossAnalysisEngine,
  resolveTierThresholds,
  type CrossAnalysisComputedRow,
} from '../domain/adkotm/CrossAnalysisEngine';
import {
  buildDynamicEmpathyProfile,
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  discoverDynamicSegments,
} from './cohortAnalytics';

// ─────────────────────────────────────────────────────────────────────────────
// 1. Minimal Pure-TypeScript OOXML .xlsx Generator (STORE ZIP + Live Formulas)
// ─────────────────────────────────────────────────────────────────────────────

interface XlsxCell {
  v: string | number;
  f?: string; // Excel formula without leading '='
  style?: 'default' | 'header' | 'bold' | 'percent' | 'number';
}

interface XlsxSheetSpec {
  name: string;
  rows: (string | number | XlsxCell | null | undefined)[][];
  colWidths?: number[];
}

function xmlEscape(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function htmlEscape(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colIndexToLetter(idx: number): string {
  let n = idx + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function styleIndex(style?: XlsxCell['style']): number {
  switch (style) {
    case 'header':
      return 1;
    case 'bold':
      return 2;
    case 'percent':
      return 3;
    case 'number':
      return 4;
    default:
      return 0;
  }
}

function buildWorksheetXml(sheet: XlsxSheetSpec): string {
  const colsXml =
    sheet.colWidths && sheet.colWidths.length > 0
      ? `<cols>${sheet.colWidths
          .map(
            (w, i) =>
              `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`
          )
          .join('')}</cols>`
      : '';

  const rowsXml = sheet.rows
    .map((row, rIdx) => {
      const rowNum = rIdx + 1;
      const cellsXml = row
        .map((raw, cIdx) => {
          if (raw === null || raw === undefined) return '';
          const ref = `${colIndexToLetter(cIdx)}${rowNum}`;
          const cell: XlsxCell =
            typeof raw === 'object' && 'v' in raw
              ? raw
              : { v: raw, style: rIdx === 0 ? 'header' : 'default' };
          const sAttr = ` s="${styleIndex(cell.style ?? (rIdx === 0 ? 'header' : 'default'))}"`;

          if (cell.f) {
            const valXml =
              typeof cell.v === 'number'
                ? `<v>${Number.isFinite(cell.v) ? cell.v : 0}</v>`
                : `<v>${xmlEscape(String(cell.v))}</v>`;
            const tAttr = typeof cell.v === 'string' ? ' t="str"' : '';
            return `<c r="${ref}"${sAttr}${tAttr}><f>${xmlEscape(cell.f)}</f>${valXml}</c>`;
          }

          if (typeof cell.v === 'number') {
            return `<c r="${ref}"${sAttr}><v>${Number.isFinite(cell.v) ? cell.v : 0}</v></c>`;
          }

          return `<c r="${ref}"${sAttr} t="inlineStr"><is><t>${xmlEscape(String(cell.v))}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowNum}">${cellsXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  ${colsXml}
  <sheetData>${rowsXml}</sheetData>
</worksheet>`;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildStoreZip(entries: { name: string; data: Uint8Array }[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const checksum = crc32(data);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.length;
  }
  out.set(eocd, pos);
  return out;
}

export function buildXlsxBytes(sheets: XlsxSheetSpec[]): Uint8Array {
  const encoder = new TextEncoder();
  const safeSheets = sheets.map((s) => ({
    ...s,
    name: s.name.replace(/[\\/*?:[\]]/g, '').slice(0, 31) || 'Sheet',
  }));

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${safeSheets
    .map(
      (_, idx) =>
        `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${safeSheets
      .map(
        (s, idx) =>
          `<sheet name="${xmlEscape(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`
      )
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${safeSheets
    .map(
      (_, idx) =>
        `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`
    )
    .join('\n  ')}
  <Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Roboto"/></font>
    <font><b/><sz val="11"/><name val="Roboto"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF2F5F3"/></patternFill></fill>
  </fills>
  <borders count="1">
    <border><left/><right/><top/><bottom/><diagonal/></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  const entries: { name: string; data: Uint8Array }[] = [
    { name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: encoder.encode(stylesXml) },
  ];

  safeSheets.forEach((s, idx) => {
    entries.push({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(s)),
    });
  });

  return buildStoreZip(entries);
}

function triggerBinaryDownload(bytes: Uint8Array | string, mimeType: string, filename: string): void {
  const blobPart = typeof bytes === 'string' ? bytes : new Uint8Array(bytes);
  const blob = new Blob([blobPart], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Shared Verified Quote & ADKOTM Dataset Helpers
// ─────────────────────────────────────────────────────────────────────────────

interface VerifiedQuoteRow {
  fileName: string;
  dimension: ADKOTMDimensionKey;
  groupTitle: string;
  code: string;
  quote: string;
  sessionDate: string;
  venue: string;
}

const DIM_ORDER: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
const DIM_NAMES: Record<ADKOTMDimensionKey, string> = {
  O: 'Objects',
  A: 'Activities',
  K: 'Knowledge',
  D: 'Demographics',
  T: 'Timing',
  M: 'Metadata',
};

function collectVerifiedQuoteRows(verifiedRecords: InterviewRecord[]): VerifiedQuoteRow[] {
  const rows: VerifiedQuoteRow[] = [];
  for (const r of verifiedRecords) {
    const cleanName = stripRecordingExtension(r.fileName);
    const states = ensureFieldStates(r.adkotmDecode, 'ACCEPTED');
    const venue =
      states.interviewLocation?.code ||
      r.adkotmDecode?.metadata?.interviewLocation ||
      r.adkotmDecode?.postAnalysisCodes?.IL ||
      '';
    for (const param of ADKOTM_PARAMETER_CATALOG) {
      const item = states[param.key];
      if (!item || item.status === 'REJECTED' || !item.code?.trim()) continue;
      rows.push({
        fileName: cleanName,
        dimension: param.dimension,
        groupTitle: param.label,
        code: item.code.trim(),
        quote: item.evidence_quote?.trim() || '',
        sessionDate: r.sessionDate || '',
        venue,
      });
    }
  }
  return rows;
}

function buildStep3BreakdownSheet(
  verifiedRecords: InterviewRecord[],
  quotesTabName: string,
  quotesCount: number
): XlsxSheetSpec {
  const lastQuoteRow = Math.max(2, quotesCount + 1);
  const rows: (string | number | XlsxCell)[][] = [
    ['Dimension', 'Parameter Group', 'Category / Code', 'Count', 'Stated Denominator', 'Valid %', 'Source Recordings'],
  ];

  for (const dim of DIM_ORDER) {
    const ds = computeTraceableDimensionDataset(verifiedRecords, dim);
    for (const group of ds.groups) {
      for (const item of group.items) {
        if (item.key === '__null__') continue;
        const rowNum = rows.length + 1;
        const recordings = Array.from(
          new Set(item.contributors.map((c) => stripRecordingExtension(c.fileName)))
        ).join(', ');
        rows.push([
          dim,
          group.title,
          item.label,
          {
            v: item.count,
            f: `COUNTIFS('${quotesTabName}'!$B$2:$B$${lastQuoteRow},A${rowNum},'${quotesTabName}'!$D$2:$D$${lastQuoteRow},"*"&C${rowNum}&"*")`,
            style: 'number',
          },
          { v: group.statedCount, style: 'number' },
          {
            v: group.statedCount > 0 ? item.count / group.statedCount : 0,
            f: `IF(E${rowNum}>0,D${rowNum}/E${rowNum},0)`,
            style: 'percent',
          },
          recordings,
        ]);
      }
    }
  }

  return {
    name: 'ADKOTM Breakdown',
    rows,
    colWidths: [12, 28, 28, 10, 18, 12, 42],
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Step 3 Scoped Export: Sheets (.xlsx), Word (.docx), PDF
// ─────────────────────────────────────────────────────────────────────────────

export function buildStep3XlsxWorkbook(records: InterviewRecord[]): Uint8Array {
  const verified = records.filter(isHumanVerifiedRecord);
  const quoteRows = collectVerifiedQuoteRows(verified);
  const lastQuoteRow = Math.max(2, quoteRows.length + 1);

  // Tab 1: Step 3 Overview (live COUNTIF & percentage formulas)
  const overviewRows: (string | number | XlsxCell)[][] = [
    ['ADKOTM Dimension', 'Code', 'Verified Signals', 'Signal Share %', 'Stated Interviews', 'Coverage %'],
  ];
  const totalSignals = quoteRows.length;
  DIM_ORDER.forEach((dim, idx) => {
    const rowNum = idx + 2;
    const ds = computeTraceableDimensionDataset(verified, dim);
    const dimSig = quoteRows.filter((q) => q.dimension === dim).length;
    const statedIds = new Set<string>();
    ds.groups.forEach((g) => g.items.forEach((it) => it.contributors.forEach((c) => statedIds.add(c.recordId))));
    overviewRows.push([
      DIM_NAMES[dim],
      dim,
      {
        v: dimSig,
        f: `COUNTIF('Verified Quotes'!$B$2:$B$${lastQuoteRow},B${rowNum})`,
        style: 'number',
      },
      {
        v: totalSignals > 0 ? dimSig / totalSignals : 0,
        f: `IF($C$8>0,C${rowNum}/$C$8,0)`,
        style: 'percent',
      },
      { v: statedIds.size, style: 'number' },
      {
        v: verified.length > 0 ? statedIds.size / verified.length : 0,
        f: verified.length > 0 ? `E${rowNum}/${verified.length}` : '0',
        style: 'percent',
      },
    ]);
  });
  overviewRows.push([
    { v: 'Total Verified Signals', style: 'bold' },
    '',
    { v: totalSignals, f: 'SUM(C2:C7)', style: 'bold' },
    { v: totalSignals > 0 ? 1 : 0, f: 'SUM(D2:D7)', style: 'percent' },
    { v: verified.length, style: 'bold' },
    { v: 1, style: 'percent' },
  ]);

  // Tab 2: ADKOTM Breakdown
  const breakdownSheet = buildStep3BreakdownSheet(verified, 'Verified Quotes', quoteRows.length);

  // Tab 3: Verified Quotes
  const quotesSheet: XlsxSheetSpec = {
    name: 'Verified Quotes',
    rows: [
      ['Interview File', 'Dimension', 'Parameter Group', 'Normalized Code', 'Verbatim Quote', 'Session Date', 'Venue [IL]'],
      ...quoteRows.map((q) => [
        q.fileName,
        q.dimension,
        q.groupTitle,
        q.code,
        q.quote,
        q.sessionDate,
        q.venue,
      ]),
    ],
    colWidths: [30, 12, 26, 26, 52, 16, 26],
  };

  return buildXlsxBytes([
    { name: 'Step 3 Overview', rows: overviewRows, colWidths: [22, 10, 18, 16, 18, 14] },
    breakdownSheet,
    quotesSheet,
  ]);
}

export function exportStep3ToSheets(records: InterviewRecord[]): void {
  const bytes = buildStep3XlsxWorkbook(records);
  triggerBinaryDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `HaruPlate-Step3-ADKOTM-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Step 4 Full Dossier Export: 5-Tab Live Cross-Tab Formula Workbook (.xlsx)
// ─────────────────────────────────────────────────────────────────────────────

export function buildStep4DossierXlsxWorkbook(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Uint8Array {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const computedRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const quoteRows = collectVerifiedQuoteRows(verified);

  // Order formulas with Active Formula on Row 2 so Tab 3 formulas always reference Row 2 cleanly
  const orderedFormulas = [
    activeFormula,
    ...formulas.filter((f) => f.id !== activeFormula.id),
  ];

  const getDimWeight = (f: CrossAnalysisFormula, dim: ADKOTMDimensionKey): number => {
    if (f.weights && typeof f.weights[dim] === 'number') return f.weights[dim]!;
    if (!f.dimensions.includes(dim)) return 0;
    return Math.round((100 / Math.max(1, f.dimensions.length)) * 10) / 10;
  };

  // Tab 4: Formulas & Weights
  const formulasRows: (string | number | XlsxCell)[][] = [
    [
      'Formula Name',
      'Code',
      'Weight A',
      'Weight D',
      'Weight K',
      'Weight O',
      'Weight T',
      'Weight M',
      'Tier 1 Cutoff',
      'Tier 2 Cutoff',
      'Tier 3 Cutoff',
      'Tier 1 Label',
      'Tier 2 Label',
      'Tier 3 Label',
      'Unstated Handling',
      'Polarities',
      'Description',
    ],
  ];
  for (const f of orderedFormulas) {
    const cutoffs = resolveTierThresholds(f);
    const polaritySummary = f.dimensions
      .map((d) => `${d}:${f.dimensionPolarities?.[d] === 'barrier' ? '-' : '+'}`)
      .join(', ');
    formulasRows.push([
      f.name,
      f.code,
      getDimWeight(f, 'A'),
      getDimWeight(f, 'D'),
      getDimWeight(f, 'K'),
      getDimWeight(f, 'O'),
      getDimWeight(f, 'T'),
      getDimWeight(f, 'M'),
      cutoffs[0] ?? 75,
      cutoffs[1] ?? 45,
      cutoffs[2] ?? 0,
      f.outputTiers[0] || 'High',
      f.outputTiers[1] || 'Medium',
      f.outputTiers[2] || 'Low',
      f.unstatedHandling === 'proportional'
        ? 'Proportional (Re-normalize Stated)'
        : 'Strict (Null = 0 pts)',
      polaritySummary,
      f.description,
    ]);
  }

  // Tab 3: Step 4 - Cross-Analysis (live SUMPRODUCT & IF formulas referencing Tab 4!)
  const crossRows: (string | number | XlsxCell)[][] = [
    [
      'Participant',
      'Venue [IL]',
      'A Score',
      'D Score',
      'K Score',
      'O Score',
      'T Score',
      'M Score',
      'Total Score',
      'Assigned Tier',
      'Evidence Breakdown',
    ],
  ];

  const activeCutoffs = resolveTierThresholds(activeFormula);
  const t1 = activeFormula.outputTiers[0] || 'High';
  const t2 = activeFormula.outputTiers[1] || 'Medium';
  const t3 = activeFormula.outputTiers[2] || 'Low';

  computedRows.forEach((row, idx) => {
    const rowNum = idx + 2;
    const dimScore = (d: ADKOTMDimensionKey): number => {
      const ds = row.evaluation.dimensionScores?.[d];
      if (!ds || !ds.stated || ds.weight <= 0) return 0;
      return Math.round((ds.earned / ds.weight) * 100);
    };
    const scoreVal = typeof row.evaluation.score === 'number' ? row.evaluation.score : 0;
    const tierVal = row.tier || (scoreVal >= (activeCutoffs[0] ?? 75) ? t1 : scoreVal >= (activeCutoffs[1] ?? 45) ? t2 : t3);

    crossRows.push([
      stripRecordingExtension(row.record.fileName),
      row.signals.IL || '',
      dimScore('A'),
      dimScore('D'),
      dimScore('K'),
      dimScore('O'),
      dimScore('T'),
      dimScore('M'),
      {
        v: scoreVal,
        f: `ROUND(SUMPRODUCT(C${rowNum}:H${rowNum},'Formulas & Weights'!$C$2:$H$2)/100,1)`,
        style: 'number',
      },
      {
        v: tierVal,
        f: `IF(I${rowNum}>='Formulas & Weights'!$I$2,'Formulas & Weights'!$L$2,IF(I${rowNum}>='Formulas & Weights'!$J$2,'Formulas & Weights'!$M$2,'Formulas & Weights'!$N$2))`,
        style: 'bold',
      },
      row.breakdownText || '',
    ]);
  });

  const lastCrossRow = Math.max(2, computedRows.length + 1);

  // Tab 1: Executive Overview (live formulas linked to Step 3 & Step 4 tabs)
  const avgScore =
    computedRows.length > 0
      ? Math.round(
          (computedRows.reduce((s, r) => s + (r.evaluation.score ?? 0), 0) / computedRows.length) *
            10
        ) / 10
      : 0;

  const execRows: (string | number | XlsxCell)[][] = [
    ['HaruPlate Malaysia — Empathy Study Executive Overview', 'Value', 'Notes'],
    ['Active Scoring Model', { v: activeFormula.name, f: `'Formulas & Weights'!A2`, style: 'bold' }, activeFormula.code],
    [
      'Total Human Verified Interviews',
      { v: verified.length, f: `COUNTA('Step 4 - Cross-Analysis'!A2:A${lastCrossRow})`, style: 'number' },
      'Verified in Step 3',
    ],
    [
      'Total Verified ADKOTM Signals',
      { v: quoteRows.length, f: `COUNTA('Verified Evidence Log'!A2:A${Math.max(2, quoteRows.length + 1)})`, style: 'number' },
      'Across A, D, K, O, T, M',
    ],
    [
      'Average Step 4 Score (0-100)',
      { v: avgScore, f: `IFERROR(AVERAGE('Step 4 - Cross-Analysis'!I2:I${lastCrossRow}),0)`, style: 'number' },
      'Recalculates dynamically when Tab 4 weights change',
    ],
    ['', '', ''],
    ['Tier Distribution (Active Model)', 'Interviews', 'Share %'],
    ...activeFormula.outputTiers.slice(0, 3).map((tier, idx) => {
      const rNum = 8 + idx;
      const tierCount = computedRows.filter((r) => r.tier === tier).length;
      return [
        tier,
        {
          v: tierCount,
          f: `COUNTIF('Step 4 - Cross-Analysis'!$J$2:$J$${lastCrossRow},A${rNum})`,
          style: 'number',
        },
        {
          v: verified.length > 0 ? tierCount / verified.length : 0,
          f: `IF($B$3>0,B${rNum}/$B$3,0)`,
          style: 'percent',
        },
      ] as (string | number | XlsxCell)[];
    }),
  ];

  // Tab 2: Step 3 - ADKOTM Analysis
  const step3Sheet = buildStep3BreakdownSheet(verified, 'Verified Evidence Log', quoteRows.length);
  step3Sheet.name = 'Step 3 - ADKOTM Analysis';

  // Tab 5: Verified Evidence Log
  const evidenceSheet: XlsxSheetSpec = {
    name: 'Verified Evidence Log',
    rows: [
      ['Interview File', 'Dimension', 'Parameter Group', 'Normalized Code', 'Verbatim Quote', 'Session Date', 'Venue [IL]'],
      ...quoteRows.map((q) => [
        q.fileName,
        q.dimension,
        q.groupTitle,
        q.code,
        q.quote,
        q.sessionDate,
        q.venue,
      ]),
    ],
    colWidths: [30, 12, 26, 26, 52, 16, 26],
  };

  // Tab 6: Cohort & Product-Brand Empathy Synthesis
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);
  const cohortRows: (string | number | XlsxCell)[][] = [
    ['Audience Cohort', 'Verified Count', 'With Awareness', 'Without Awareness', 'With Awareness %', 'Top Residential Areas [RL]', 'Top Spending Tiers'],
    ...cohortSummaries.map((c) => [
      c.cohort,
      { v: c.total, style: 'number' as const },
      { v: c.withAwareness, style: 'number' as const },
      { v: c.withoutAwareness, style: 'number' as const },
      { v: c.withAwarenessPct / 100, style: 'percent' as const },
      c.topResidentialAreas.map((r) => `${r.label} (${r.count})`).join(', ') || '—',
      c.topSpendingTiers.map((s) => `${s.label} (${s.count})`).join(', ') || '—',
    ]),
    [''],
    ['Product Category (O)', 'Interviews', 'Share %', 'Paired Brands [PP1]', 'Key Items', '', ''],
    ...productBuckets.map((pb) => [
      pb.bucket,
      { v: pb.count, style: 'number' as const },
      { v: pb.pct / 100, style: 'percent' as const },
      pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—',
      pb.items.map((it) => `${it.label} (${it.count})`).join(', ') || '—',
      '',
      '',
    ]),
  ];

  return buildXlsxBytes([
    { name: 'Executive Overview', rows: execRows, colWidths: [36, 20, 42] },
    step3Sheet,
    {
      name: 'Step 4 - Cross-Analysis',
      rows: crossRows,
      colWidths: [28, 22, 10, 10, 10, 10, 10, 10, 13, 16, 44],
    },
    {
      name: 'Formulas & Weights',
      rows: formulasRows,
      colWidths: [26, 14, 10, 10, 10, 10, 10, 10, 13, 13, 13, 15, 15, 15, 40],
    },
    {
      name: 'Cohort & Brand Synthesis',
      rows: cohortRows,
      colWidths: [24, 15, 15, 18, 16, 32, 26],
    },
    evidenceSheet,
  ]);
}

export function exportStep4DossierToSheets(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): void {
  const bytes = buildStep4DossierXlsxWorkbook(records, formulas, activeFormula);
  triggerBinaryDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `HaruPlate-Full-Study-Dossier-${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. High-Res Inline SVG Chart Renderers for Word (.docx) & PDF Reports
// ─────────────────────────────────────────────────────────────────────────────

const PEBBLE_COLORS = ['#528BCA', '#4FA896', '#E5B822', '#7C8CE0', '#D97A75', '#96D6C7'];

function buildSvgDonut(
  items: { label: string; count: number; pct: number }[],
  statedCount: number
): string {
  const total = Math.max(1, items.reduce((s, i) => s + i.count, 0));
  const cx = 80;
  const cy = 80;
  const r = 56;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const segments = items
    .slice(0, 6)
    .map((it, idx) => {
      const dash = (it.count / total) * circ;
      const color = PEBBLE_COLORS[idx % PEBBLE_COLORS.length];
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="22" stroke-dasharray="${dash.toFixed(1)} ${(circ - dash).toFixed(1)}" stroke-dashoffset="${(-offset).toFixed(1)}" transform="rotate(-90 ${cx} ${cy})" />`;
      offset += dash;
      return seg;
    })
    .join('');

  const legend = items
    .slice(0, 6)
    .map(
      (it, idx) =>
        `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:6px 10px;border-radius:10px;background:#F2F5F3;margin-bottom:6px;font-size:12px;">
          <span><span style="display:inline-block;width:9px;height:9px;border-radius:99px;background:${PEBBLE_COLORS[idx % PEBBLE_COLORS.length]};margin-right:6px;"></span><strong>${htmlEscape(it.label)}</strong></span>
          <span style="color:#444846;">${it.count} (${it.pct}%)</span>
        </div>`
    )
    .join('');

  return `<div style="display:flex;align-items:center;gap:20px;margin:10px 0 14px;">
    <svg width="160" height="160" viewBox="0 0 160 160" xmlns="http://www.w3.org/2000/svg" style="flex-shrink:0;">
      ${segments}
      <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="20" font-weight="700" fill="#1E293B">${statedCount}</text>
      <text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="11" fill="#64748B">Stated</text>
    </svg>
    <div style="flex:1;">${legend}</div>
  </div>`;
}

function buildSvgHorizontalBars(
  items: { label: string; count: number; pct: number; color?: string }[],
  defaultColor = '#4FA896'
): string {
  const max = Math.max(1, ...items.map((i) => i.count));
  return `<div style="margin:10px 0 14px;">
    ${items
      .slice(0, 8)
      .map((it, idx) => {
        const w = Math.max(6, Math.round((it.count / max) * 100));
        const col = it.color || (idx === 0 ? defaultColor : PEBBLE_COLORS[idx % PEBBLE_COLORS.length]);
        return `<div style="margin-bottom:8px;">
          <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:3px;">
            <strong style="color:#1E293B;">${htmlEscape(it.label)}</strong>
            <span style="color:#444846;">${it.count} (${it.pct}%)</span>
          </div>
          <div style="height:10px;background:#E2E6E4;border-radius:999px;overflow:hidden;">
            <div style="height:100%;width:${w}%;background:${col};border-radius:999px;"></div>
          </div>
        </div>`;
      })
      .join('')}
  </div>`;
}

function buildSvgStackedBar(items: { label: string; count: number; pct: number }[]): string {
  const total = Math.max(1, items.reduce((s, i) => s + i.count, 0));
  const segs = items
    .slice(0, 6)
    .map((it, idx) => {
      const w = Math.max(8, Math.round((it.count / total) * 100));
      return `<div style="width:${w}%;background:${PEBBLE_COLORS[idx % PEBBLE_COLORS.length]};color:#FFFFFF;font-size:11px;font-weight:700;display:flex;align-items:center;justify-content:center;padding:0 6px;overflow:hidden;white-space:nowrap;">${htmlEscape(it.label)} (${it.pct}%)</div>`;
    })
    .join('');

  return `<div style="margin:10px 0 14px;">
    <div style="display:flex;height:32px;border-radius:12px;overflow:hidden;border:1px solid #E2E6E4;">${segs}</div>
  </div>`;
}

function buildLocationTotalsHtml(items: { label: string; count: number; pct: number }[]): string {
  return `<div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin:10px 0 14px;">
    ${items
      .map(
        (it) => `<div style="padding:10px 12px;border-radius:14px;background:#F2F5F3;border:1px solid #E2E6E4;">
          <div style="font-size:12px;font-weight:700;color:#1E293B;">${htmlEscape(it.label)}</div>
          <div style="font-size:16px;font-weight:800;color:#528BCA;margin-top:3px;">${it.count} <span style="font-size:11px;font-weight:500;color:#64748B;">interviews (${it.pct}%)</span></div>
        </div>`
      )
      .join('')}
  </div>`;
}

function renderStep3SectionsHtml(verifiedRecords: InterviewRecord[]): string {
  return DIM_ORDER.map((dim) => {
    const ds: TraceableDimensionDataset = computeTraceableDimensionDataset(verifiedRecords, dim);
    const groupsHtml = ds.groups
      .map((g) => {
        const statedItems = g.items
          .filter((i) => i.key !== '__null__')
          .map((i) => ({ label: i.label, count: i.count, pct: i.validPct, contributors: i.contributors }));
        if (statedItems.length === 0) return '';

        const vizHtml =
          dim === 'O' || dim === 'D'
            ? buildSvgDonut(statedItems, g.statedCount)
            : dim === 'K'
            ? buildSvgStackedBar(statedItems)
            : dim === 'M'
            ? buildLocationTotalsHtml(statedItems)
            : buildSvgHorizontalBars(statedItems, dim === 'A' ? '#4FA896' : '#D97A75');

        const tableRows = statedItems
          .map((it) => {
            const recs = Array.from(new Set(it.contributors.map((c) => stripRecordingExtension(c.fileName)))).join(', ');
            return `<tr>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:600;color:#1E293B;">${htmlEscape(it.label)}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;font-weight:700;">${it.count}</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;color:#64748B;">${it.pct}%</td>
              <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;color:#444846;font-size:11px;">${htmlEscape(recs)}</td>
            </tr>`;
          })
          .join('');

        return `<div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <h3 style="margin:0;font-size:15px;color:#1E293B;">${htmlEscape(g.title)}</h3>
            <span class="pill">${dim} · ${DIM_NAMES[dim].toUpperCase()}</span>
          </div>
          <p style="margin:0 0 10px;font-size:12px;color:#64748B;">Stated: ${g.statedCount} · Unstated: ${g.unstatedCount} · Total Active: ${g.totalRecords}</p>
          ${vizHtml}
          <table style="width:100%;border-collapse:collapse;font-size:12px;">
            <thead>
              <tr style="background:#F2F5F3;color:#64748B;text-align:left;">
                <th style="padding:7px 10px;">Category Name</th>
                <th style="padding:7px 10px;text-align:right;">Count</th>
                <th style="padding:7px 10px;text-align:right;">% Stated</th>
                <th style="padding:7px 10px;">Source Recordings</th>
              </tr>
            </thead>
            <tbody>${tableRows}</tbody>
          </table>
        </div>`;
      })
      .join('');

    return groupsHtml;
  }).join('');
}

function wrapPrintableDocumentHtml(title: string, subtitle: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${htmlEscape(title)}</title>
  <style>
    body { font-family: 'Roboto', 'Inter', -apple-system, sans-serif; background: #FDFCF8; color: #1E293B; margin: 0; padding: 28px; line-height: 1.5; }
    .header { background: #F2F5F3; border: 1px solid #E2E6E4; border-radius: 20px; padding: 20px 24px; margin-bottom: 20px; }
    .card { background: #FFFFFF; border: 1px solid #E2E6E4; border-radius: 18px; padding: 18px 20px; margin-bottom: 18px; page-break-inside: avoid; break-inside: avoid; }
    .pill { display: inline-block; padding: 3px 9px; border-radius: 999px; background: #EEF4FB; color: #234B78; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; }
    @media print { body { background: #FFFFFF; padding: 12px; } .card { box-shadow: none; } }
  </style>
</head>
<body>
  <div class="header">
    <div style="font-size:11px;font-weight:700;color:#528BCA;letter-spacing:0.06em;text-transform:uppercase;">HaruPlate Malaysia · Pealet Sdn. Bhd.</div>
    <h1 style="margin:4px 0 4px;font-size:22px;color:#1E293B;">${htmlEscape(title)}</h1>
    <p style="margin:0;font-size:13px;color:#64748B;">${htmlEscape(subtitle)} · Generated ${new Date().toLocaleDateString()}</p>
  </div>
  ${bodyHtml}
</body>
</html>`;
}

export function exportStep3ToWordDocx(records: InterviewRecord[]): void {
  const verified = records.filter(isHumanVerifiedRecord);
  const html = wrapPrintableDocumentHtml(
    'Step 3: ADKOTM Theme Insights & Breakdown',
    `${verified.length} Human Verified interviews · ADKOTM Dimensions & Verbatim Traceability`,
    renderStep3SectionsHtml(verified)
  );
  triggerBinaryDownload(
    '\ufeff' + html,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    `HaruPlate-Step3-ADKOTM-${new Date().toISOString().slice(0, 10)}.docx`
  );
}

export function openStep3PdfReport(records: InterviewRecord[]): void {
  const verified = records.filter(isHumanVerifiedRecord);
  const html = wrapPrintableDocumentHtml(
    'Step 3: ADKOTM Theme Insights & Breakdown',
    `${verified.length} Human Verified interviews · ADKOTM Dimensions & Verbatim Traceability`,
    renderStep3SectionsHtml(verified)
  );
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 350);
}

function renderStep4DossierHtml(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): string {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const rows: CrossAnalysisComputedRow[] = verified.map((r) => engine.evaluateRecord(r, activeFormula));

  const tierItems = activeFormula.outputTiers.map((tier, idx) => {
    const cnt = rows.filter((r) => r.tier === tier).length;
    return {
      label: tier,
      count: cnt,
      pct: verified.length > 0 ? Math.round((cnt / verified.length) * 100) : 0,
      color: PEBBLE_COLORS[idx % PEBBLE_COLORS.length],
    };
  });

  const formulaTableRows = formulas
    .map(
      (f) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;">${htmlEscape(f.name)}${f.id === activeFormula.id ? ' (Active)' : ''}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(f.code)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(f.outputTiers.join(' / '))}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;color:#444846;">${htmlEscape(f.description)}</td>
      </tr>`
    )
    .join('');

  const matrixRows = rows
    .map(
      (r) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:600;">${htmlEscape(stripRecordingExtension(r.record.fileName))}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(r.signals.IL || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;font-weight:700;">${r.evaluation.score ?? '—'}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;color:#234B78;">${htmlEscape(r.tier || 'Insufficient')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;color:#444846;">${htmlEscape(r.breakdownText || '')}</td>
      </tr>`
    )
    .join('');

  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);
  const dynamicSegs = discoverDynamicSegments(verified).filter((s) => s.id !== 'ALL');
  const exportSegIds = dynamicSegs.length > 0 ? dynamicSegs.map((s) => s.id) : ['ALL'];
  const empathyProfiles = exportSegIds.map((segId) =>
    buildDynamicEmpathyProfile(verified, segId)
  );

  const empathyHtml = empathyProfiles
    .map((prof) => {
      const renderList = (items: string[]) =>
        `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;color:#1E293B;">${items
          .map((it) => `<li style="margin-bottom:3px;">${htmlEscape(it)}</li>`)
          .join('')}</ul>`;
      const renderBranches = (branches: typeof prof.awarenessTree.withAwarenessBranches) =>
        `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;color:#1E293B;">${branches
          .map(
            (b) =>
              `<li style="margin-bottom:4px;"><strong>${htmlEscape(b.label)}</strong>${
                b.count > 0 ? ` (${b.count})` : ''
              }${
                b.children && b.children.length > 0
                  ? ` → ${b.children.map((ch) => htmlEscape(ch.label)).join(', ')}`
                  : ''
              }</li>`
          )
          .join('')}</ul>`;

      return `<div class="card">
        <h3 style="margin:0 0 8px;font-size:15px;color:#1E293B;">Empathy Map &amp; Awareness Tree — ${htmlEscape(prof.segmentLabel)} (${prof.recordCount} Verified)</h3>
        <table style="width:100%;border-collapse:collapse;margin-bottom:10px;">
          <tr>
            <td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #FFFFFF;"><strong>SAYS</strong>${renderList(prof.empathyMap.says)}</td>
            <td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #FFFFFF;"><strong>THINKS</strong>${renderList(prof.empathyMap.thinks)}</td>
          </tr>
          <tr>
            <td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #FFFFFF;"><strong>FEELS</strong>${renderList(prof.empathyMap.feels)}</td>
            <td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #FFFFFF;"><strong>DOES</strong>${renderList(prof.empathyMap.does)}</td>
          </tr>
          <tr>
            <td style="width:50%;vertical-align:top;padding:8px;background:#FDF4F3;border:4px solid #FFFFFF;"><strong>PAINS</strong>${renderList(prof.empathyMap.pains)}</td>
            <td style="width:50%;vertical-align:top;padding:8px;background:#F2FBF8;border:4px solid #FFFFFF;"><strong>GAINS</strong>${renderList(prof.empathyMap.gains)}</td>
          </tr>
        </table>
        <table style="width:100%;border-collapse:collapse;">
          <tr>
            <td style="width:50%;vertical-align:top;padding:8px;background:#E8F6F2;border:4px solid #FFFFFF;"><strong>With Awareness (${prof.awarenessTree.withAwarenessCount})</strong>${renderBranches(prof.awarenessTree.withAwarenessBranches)}</td>
            <td style="width:50%;vertical-align:top;padding:8px;background:#FDF7E2;border:4px solid #FFFFFF;"><strong>Without Awareness (${prof.awarenessTree.withoutAwarenessCount})</strong>${renderBranches(prof.awarenessTree.withoutAwarenessBranches)}</td>
          </tr>
        </table>
      </div>`;
    })
    .join('');

  const cohortTableRows = cohortSummaries
    .map(
      (c) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;">${htmlEscape(c.cohort)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;">${c.total}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;color:#2F7A6B;font-weight:600;">${c.withAwareness} (${c.withAwarenessPct}%)</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;color:#8F6D0A;font-weight:600;">${c.withoutAwareness} (${c.withoutAwarenessPct}%)</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;">${htmlEscape(c.topResidentialAreas.map((r) => `${r.label} (${r.count})`).join(', ') || '—')}</td>
      </tr>`
    )
    .join('');

  const productTableRows = productBuckets
    .map(
      (pb) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;">${htmlEscape(pb.bucket)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;">${pb.count} (${pb.pct}%)</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;">${htmlEscape(pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—')}</td>
      </tr>`
    )
    .join('');

  const step4Html = `
    <div class="card">
      <h2 style="margin:0 0 6px;font-size:17px;color:#1E293B;">Step 4 · ${htmlEscape(activeFormula.name)} Tier Distribution</h2>
      <p style="margin:0 0 12px;font-size:12px;color:#64748B;">${htmlEscape(activeFormula.description)}</p>
      ${buildSvgHorizontalBars(tierItems, '#528BCA')}
    </div>
    <div class="card">
      <h2 style="margin:0 0 10px;font-size:16px;color:#1E293B;">Cohort Gut Health Awareness &amp; Product-Brand Pairing</h2>
      <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:12px;">
        <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Cohort</th><th style="padding:7px 10px;text-align:right;">Total</th><th style="padding:7px 10px;">With Awareness</th><th style="padding:7px 10px;">Without Awareness</th><th style="padding:7px 10px;">Residential Districts [RL]</th></tr></thead>
        <tbody>${cohortTableRows}</tbody>
      </table>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Product Bucket (O)</th><th style="padding:7px 10px;text-align:right;">Interviews</th><th style="padding:7px 10px;">Paired Brands [PP1]</th></tr></thead>
        <tbody>${productTableRows}</tbody>
      </table>
    </div>
    ${empathyHtml}
    <div class="card">
      <h2 style="margin:0 0 10px;font-size:16px;color:#1E293B;">Scoring Formulas &amp; Weight Models (${formulas.length})</h2>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Model</th><th style="padding:7px 10px;">Dimensions</th><th style="padding:7px 10px;">Tiers</th><th style="padding:7px 10px;">Rationale</th></tr></thead>
        <tbody>${formulaTableRows}</tbody>
      </table>
    </div>
    <div class="card">
      <h2 style="margin:0 0 10px;font-size:16px;color:#1E293B;">Step 4 Decision Matrix (${rows.length} Verified Interviews)</h2>
      <table style="width:100%;border-collapse:collapse;font-size:12px;">
        <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Participant</th><th style="padding:7px 10px;">Venue [IL]</th><th style="padding:7px 10px;text-align:right;">Score</th><th style="padding:7px 10px;">Assigned Tier</th><th style="padding:7px 10px;">Breakdown</th></tr></thead>
        <tbody>${matrixRows}</tbody>
      </table>
    </div>
    <h2 style="margin:24px 0 10px;font-size:18px;color:#1E293B;">Step 3 · ADKOTM Dimension Analysis &amp; Traceability</h2>
    ${renderStep3SectionsHtml(verified)}
  `;

  return wrapPrintableDocumentHtml(
    `Complete Empathy Study Dossier — ${activeFormula.name}`,
    `Step 3 ADKOTM Analysis + Step 4 Cross-Analysis Decision Matrix (${verified.length} Human Verified Interviews)`,
    step4Html
  );
}

export function exportStep4DossierToWordDocx(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): void {
  const html = renderStep4DossierHtml(records, formulas, activeFormula);
  triggerBinaryDownload(
    '\ufeff' + html,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    `HaruPlate-Full-Study-Dossier-${new Date().toISOString().slice(0, 10)}.docx`
  );
}

export function openStep4DossierPdfReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): void {
  const html = renderStep4DossierHtml(records, formulas, activeFormula);
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 350);
}
