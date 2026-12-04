import type { ADKOTMDimensionKey, CrossAnalysisFormula, InterviewRecord } from '../types';
import {
  ADKOTM_PARAMETER_CATALOG,
  ensureFieldStates,
  isHumanVerifiedRecord,
  isRetailVenueName,
  stripRecordingExtension,
} from './adkotmCopilot';
import { ADKOTM_COLORS } from './adkotmColors';
import { computeTraceableDimensionDataset } from './decodeAnalytics';
import {
  CrossAnalysisEngine,
  DEFAULT_CROSS_ANALYSIS_FORMULAS,
} from '../domain/adkotm/CrossAnalysisEngine';
import {
  buildDynamicEmpathyProfile,
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  discoverDynamicSegments,
  groupVerifiedRecordsByDynamicRole,
  resolveDynamicEntityLabel,
  resolveRecordAwareness,
} from './cohortAnalytics';
import { linkBrandsToProductCategories } from './taxonomyCategories';
import {
  renderStandardChartBlob,
  type StandardChartSpec,
} from './sheetsChartExport';

// ─────────────────────────────────────────────────────────────────────────────
// Pure-TypeScript STORE ZIP & OOXML .xlsx Helpers (Zero External Dependencies)
// ─────────────────────────────────────────────────────────────────────────────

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
    lv.setUint16(8, 0, true);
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

  const totalSize = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

function xmlEscape(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function htmlEscape(input: string): string {
  return String(input || '')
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

interface XlsxCell {
  v: string | number;
  style?: 'default' | 'header' | 'bold' | 'percent' | 'number';
}

interface XlsxSheetSpec {
  name: string;
  rows: (string | number | XlsxCell | null | undefined)[][];
  colWidths?: number[];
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
          .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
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

function buildXlsxBytes(sheets: XlsxSheetSpec[]): Uint8Array {
  const encoder = new TextEncoder();
  const entries: { name: string; data: Uint8Array }[] = [];

  const safeSheets = sheets.map((s, idx) => ({
    ...s,
    name: s.name.replace(/[\\/?*[\]:]/g, '').slice(0, 31) || `Sheet${idx + 1}`,
  }));

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF1E293B"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEAF1FA"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="5">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="10" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="1" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
  </cellXfs>
</styleSheet>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  ${safeSheets
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`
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
      .map((s, i) => `<sheet name="${xmlEscape(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('\n    ')}
  </sheets>
</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  ${safeSheets
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`
    )
    .join('\n  ')}
  <Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  entries.push({ name: '[Content_Types].xml', data: encoder.encode(contentTypesXml) });
  entries.push({ name: '_rels/.rels', data: encoder.encode(rootRelsXml) });
  entries.push({ name: 'xl/workbook.xml', data: encoder.encode(workbookXml) });
  entries.push({ name: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) });
  entries.push({ name: 'xl/styles.xml', data: encoder.encode(stylesXml) });

  safeSheets.forEach((sheet, i) => {
    entries.push({
      name: `xl/worksheets/sheet${i + 1}.xml`,
      data: encoder.encode(buildWorksheetXml(sheet)),
    });
  });

  return buildStoreZip(entries);
}

function triggerDownload(data: Uint8Array | string, mime: string, filename: string): void {
  const blobPart: BlobPart =
    typeof data === 'string'
      ? data
      : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const blob = new Blob([blobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function loadActiveFormulas(): { formulas: CrossAnalysisFormula[]; activeFormula: CrossAnalysisFormula } {
  try {
    const saved = localStorage.getItem('empathy_cross_analysis_formulas');
    const activeId = localStorage.getItem('empathy_active_formula_id') || 'spending_power';
    const formulas: CrossAnalysisFormula[] =
      saved && Array.isArray(JSON.parse(saved)) && JSON.parse(saved).length > 0
        ? JSON.parse(saved)
        : DEFAULT_CROSS_ANALYSIS_FORMULAS;
    const activeFormula = formulas.find((f) => f.id === activeId) || formulas[0];
    return { formulas, activeFormula };
  } catch {
    return {
      formulas: DEFAULT_CROSS_ANALYSIS_FORMULAS,
      activeFormula: DEFAULT_CROSS_ANALYSIS_FORMULAS[0],
    };
  }
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Unified Master Excel / Google Sheets Workbook (.xlsx — All 6 Tabs)
// ─────────────────────────────────────────────────────────────────────────────

export function exportCompleteStudyToSheets(records: InterviewRecord[]): void {
  const verified = records.filter(isHumanVerifiedRecord);
  const { activeFormula } = loadActiveFormulas();
  const engine = new CrossAnalysisEngine();
  const crossRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const dynamicSegs = discoverDynamicSegments(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  // Tab 1: Executive Summary
  const execRows: (string | number | XlsxCell)[][] = [
    ['HaruPlate Malaysia · Empathy Study — Executive Summary', 'Value', 'Notes'],
    ['Generated On', dateStamp(), 'Unified Complete Study Workbook'],
    ['Total Uploaded Recordings', { v: records.length, style: 'number' }, 'Step 1 Transcribe'],
    ['Cleaned Transcripts', { v: records.filter((r) => Boolean(r.cleanedTranscript)).length, style: 'number' }, 'Step 2 Clean Text'],
    ['Human-Verified Interviews', { v: verified.length, style: 'number' }, 'Step 3 & Step 4 Analysis Scope'],
    ['Active Cross-Analysis Model', activeFormula.name, activeFormula.code],
    [''],
    ['Dynamic Demographic Segment', 'Verified Interviews', 'With Awareness / Without Awareness'],
    ...dynamicSegs.map((seg) => {
      const segRecs =
        seg.id === 'ALL'
          ? verified
          : verified.filter((r) => (resolveDynamicEntityLabel(r) || '').toLowerCase() === seg.id.toLowerCase());
      const aware = segRecs.filter((r) => resolveRecordAwareness(r) === 'With Awareness').length;
      const unaware = segRecs.filter((r) => resolveRecordAwareness(r) === 'Without Awareness').length;
      return [seg.label, { v: seg.count, style: 'number' as const }, `${aware} With Awareness · ${unaware} Without Awareness`];
    }),
  ];

  // Tab 2: Step 1 & 2 - Transcripts
  const transcriptRows: (string | number | XlsxCell)[][] = [
    ['Interview ID', 'File Name', 'Date', 'Fieldwork Venue [IL]', 'Residential District [RL]', 'Raw Transcript', 'Cleaned English Text'],
    ...records.map((r) => {
      const rawRl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '';
      const safeRl = rawRl && !isRetailVenueName(rawRl) ? rawRl : '—';
      const il = r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '—';
      return [
        r.id,
        stripRecordingExtension(r.fileName),
        r.adkotmDecode?.metadata?.interviewTime || r.adkotmDecode?.decodedAt?.slice(0, 10) || '—',
        il,
        safeRl,
        (r.transcript || '').slice(0, 30000),
        (r.cleanedTranscript || '').slice(0, 30000),
      ];
    }),
  ];

  // Tab 3: Step 3 - ADKOTM Decodes
  const decodeRows: (string | number | XlsxCell)[][] = [
    ['Participant', 'Category', 'Sub-Parameter', 'Decoded Value', 'Linked Product Category & Brand [PP1]', 'Verbatim Quote'],
  ];
  for (const r of verified) {
    if (!r.adkotmDecode) continue;
    const fieldStates = ensureFieldStates(r.adkotmDecode);
    const links = linkBrandsToProductCategories(
      r.adkotmDecode?.objects?.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1,
      r.adkotmDecode?.objects?.productsPurchased
    );
    const linkStr = links.map((l) => `${l.brand} → ${l.productCategory}`).join('; ');

    for (const param of ADKOTM_PARAMETER_CATALOG) {
      const st = fieldStates[param.key];
      if (!st || st.status === 'REJECTED' || !st.code) continue;
      decodeRows.push([
        stripRecordingExtension(r.fileName),
        param.dimension,
        param.label,
        st.code,
        param.dimension === 'O' ? linkStr || '—' : '—',
        st.evidence_quote || '—',
      ]);
    }
  }

  // Tab 4: Step 3 - Category Summary
  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const totalSignals = Math.max(1, dimDatasets.reduce((s, d) => s + d.ds.totalSignals, 0));
  const categorySummaryRows: (string | number | XlsxCell)[][] = [
    ['ADKOTM Category', 'Dimension Name', 'Total Signals', 'Share %', 'Participant Coverage'],
    ...dimDatasets.map(({ dim, ds }) => {
      const statedIds = new Set<string>();
      for (const g of ds.groups) {
        for (const it of g.items) {
          if (it.key === '__null__') continue;
          for (const c of it.contributors || []) statedIds.add(c.recordId);
        }
      }
      return [
        dim,
        ADKOTM_COLORS[dim].name,
        { v: ds.totalSignals, style: 'number' as const },
        { v: ds.totalSignals / totalSignals, style: 'percent' as const },
        `${statedIds.size}/${verified.length}`,
      ];
    }),
    [''],
    ['Product Taxonomy Bucket (O)', 'Interviews', 'Share %', 'Linked Brands [PP1]', ''],
    ...productBuckets.map((pb) => [
      pb.bucket,
      { v: pb.count, style: 'number' as const },
      { v: pb.pct / 100, style: 'percent' as const },
      pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—',
      '',
    ]),
  ];

  // Tab 5: Step 4 - Decision Matrix
  const matrixRows: (string | number | XlsxCell)[][] = [
    ['Participant', 'Demographic Segment', 'Venue [IL]', 'Residential [RL]', 'Score', 'Evaluation Tier', 'Driver Breakdown'],
    ...crossRows.map((row) => [
      stripRecordingExtension(row.record.fileName),
      resolveDynamicEntityLabel(row.record) || 'Unstated',
      row.signals.IL || '—',
      row.signals.RL && !isRetailVenueName(row.signals.RL) ? row.signals.RL : '—',
      { v: row.evaluation.score ?? 0, style: 'number' as const },
      row.tier || 'Insufficient Signals',
      row.breakdownText || '',
    ]),
  ];

  // Tab 6: Empathy Map & Pathways
  const empathyRows: (string | number | XlsxCell)[][] = [
    ['Segment / Entity', 'Section', 'Item / Pathway', 'Count / Sub-Leaves'],
  ];
  const targetSegs = dynamicSegs.filter((s) => s.id !== 'ALL');
  const exportSegs = targetSegs.length > 0 ? targetSegs : dynamicSegs;
  for (const seg of exportSegs) {
    const prof = buildDynamicEmpathyProfile(verified, seg.id, 'ALL');
    const sections: Array<[string, string[]]> = [
      ['SAYS', prof.empathyMap.says],
      ['THINKS', prof.empathyMap.thinks],
      ['FEELS', prof.empathyMap.feels],
      ['DOES', prof.empathyMap.does],
      ['PAINS', prof.empathyMap.pains],
      ['GAINS', prof.empathyMap.gains],
    ];
    for (const [sec, items] of sections) {
      for (const item of items) {
        empathyRows.push([seg.label, sec, item, '']);
      }
    }
    for (const b of prof.awarenessTree.withAwarenessBranches) {
      empathyRows.push([
        seg.label,
        'With Awareness Pathway',
        b.label,
        `${b.count} · ${(b.children || []).map((c) => c.label).join(', ')}`,
      ]);
    }
    for (const b of prof.awarenessTree.withoutAwarenessBranches) {
      empathyRows.push([
        seg.label,
        'Without Awareness Pathway',
        b.label,
        `${b.count} · ${(b.children || []).map((c) => c.label).join(', ')}`,
      ]);
    }
  }

  const bytes = buildXlsxBytes([
    { name: 'Executive Summary', rows: execRows, colWidths: [34, 18, 44] },
    { name: 'Step 1 & 2 - Transcripts', rows: transcriptRows, colWidths: [18, 28, 14, 24, 20, 48, 48] },
    { name: 'Step 3 - ADKOTM Decodes', rows: decodeRows, colWidths: [26, 10, 26, 28, 30, 50] },
    { name: 'Step 3 - Category Summary', rows: categorySummaryRows, colWidths: [26, 20, 14, 12, 28] },
    { name: 'Step 4 - Decision Matrix', rows: matrixRows, colWidths: [28, 20, 24, 18, 10, 18, 46] },
    { name: 'Empathy Map & Pathways', rows: empathyRows, colWidths: [22, 24, 46, 36] },
  ]);

  triggerDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `HaruPlate-Empathy-Study-Complete-${dateStamp()}.xlsx`
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Build All Study Chart Specs (Google Sheets-style Chart.js 2x PNGs)
// ─────────────────────────────────────────────────────────────────────────────

function buildAllStudyChartSpecs(records: InterviewRecord[]): Array<{ filename: string; spec: StandardChartSpec }> {
  const verified = records.filter(isHumanVerifiedRecord);
  const { activeFormula } = loadActiveFormulas();
  const engine = new CrossAnalysisEngine();
  const crossRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  const specs: Array<{ filename: string; spec: StandardChartSpec }> = [
    {
      filename: '01-step3-adkotm-signal-breakdown.png',
      spec: {
        title: 'Step 3 · ADKOTM Signal Distribution',
        subtitle: `${verified.length} Human-Verified Interviews`,
        type: 'horizontalBar',
        labels: dimDatasets.map((d) => `${ADKOTM_COLORS[d.dim].name} (${d.dim})`),
        datasets: [
          {
            label: 'Verified Signals',
            data: dimDatasets.map((d) => d.ds.totalSignals),
            backgroundColor: dimDatasets.map((d) => ADKOTM_COLORS[d.dim].hexLight),
          },
        ],
        xAxisTitle: 'Verified Signals',
      },
    },
    {
      filename: '02-cohort-gut-health-awareness.png',
      spec: {
        title: 'Gut Health Awareness by Audience Cohort',
        subtitle: 'With Awareness vs. Without Awareness',
        type: 'groupedBar',
        labels: cohortSummaries.map((c) => c.cohort),
        datasets: [
          {
            label: 'With Awareness',
            data: cohortSummaries.map((c) => c.withAwareness),
            backgroundColor: '#4FA896',
          },
          {
            label: 'Without Awareness',
            data: cohortSummaries.map((c) => c.withoutAwareness),
            backgroundColor: '#E5B822',
          },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
    {
      filename: '03-product-taxonomy-breakdown.png',
      spec: {
        title: 'O · Objects — Structured Product Taxonomy',
        subtitle: 'Supplements, Probiotics, Yogurt & Fruits & Vegetables',
        type: 'bar',
        labels: productBuckets.map((pb) => pb.bucket),
        datasets: [
          {
            label: 'Interviews',
            data: productBuckets.map((pb) => pb.count),
            backgroundColor: ['#7E8CE0', '#528BCA', '#E5B822', '#4FA896', '#7B8C84'],
          },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
    {
      filename: '04-step4-tier-distribution.png',
      spec: {
        title: `Step 4 · ${activeFormula.name} Tier Distribution`,
        subtitle: `${activeFormula.code} (${verified.length} Verified Interviews)`,
        type: 'horizontalBar',
        labels: activeFormula.outputTiers,
        datasets: [
          {
            label: 'Interviews',
            data: activeFormula.outputTiers.map((t) => crossRows.filter((r) => r.tier === t).length),
            backgroundColor: ['#4FA896', '#528BCA', '#E5B822', '#7E8CE0'],
          },
        ],
        xAxisTitle: 'Interviews',
      },
    },
  ];

  // Add per-dimension charts for all 6 ADKOTM categories if populated
  dimDatasets.forEach(({ dim, ds }, idx) => {
    const items = (ds.groups[0]?.items || []).filter((i) => i.key !== '__null__' && i.count > 0).slice(0, 10);
    if (items.length === 0) return;
    specs.push({
      filename: `${String(idx + 5).padStart(2, '0')}-adkotm-${dim.toLowerCase()}-${ADKOTM_COLORS[dim].name.toLowerCase()}.png`,
      spec: {
        title: `${dim} · ${ADKOTM_COLORS[dim].name} Breakdown`,
        subtitle: `${ds.totalSignals} verified signals`,
        type: dim === 'O' || dim === 'D' || dim === 'K' ? 'doughnut' : 'horizontalBar',
        labels: items.map((i) => i.label),
        datasets: [
          {
            label: 'Signals',
            data: items.map((i) => i.count),
            ...(dim === 'A' || dim === 'T' || dim === 'M'
              ? { backgroundColor: ADKOTM_COLORS[dim].hexLight }
              : {}),
          },
        ],
        xAxisTitle: 'Signals',
      },
    });
  });

  return specs;
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Bundled Charts Archive (.zip of All Google Sheets-Style 2x PNGs)
// ─────────────────────────────────────────────────────────────────────────────

export async function exportAllStudyChartsZip(records: InterviewRecord[]): Promise<number> {
  const specs = buildAllStudyChartSpecs(records);
  const zipEntries: { name: string; data: Uint8Array }[] = [];

  for (const item of specs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (!blob) continue;
    const buf = new Uint8Array(await blob.arrayBuffer());
    zipEntries.push({ name: item.filename, data: buf });
  }

  if (zipEntries.length === 0) return 0;

  const zipBytes = buildStoreZip(zipEntries);
  triggerDownload(
    zipBytes,
    'application/zip',
    `HaruPlate-Empathy-Study-Charts-${dateStamp()}.zip`
  );
  return zipEntries.length;
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Unified Complete Executive Report (Word .docx & Printable PDF)
// ─────────────────────────────────────────────────────────────────────────────

async function buildCompleteStudyReportHtml(records: InterviewRecord[]): Promise<string> {
  const verified = records.filter(isHumanVerifiedRecord);
  const { activeFormula } = loadActiveFormulas();
  const engine = new CrossAnalysisEngine();
  const crossRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const dynamicSegs = discoverDynamicSegments(verified).filter((s) => s.id !== 'ALL');
  const exportSegIds = dynamicSegs.length > 0 ? dynamicSegs.map((s) => s.id) : ['ALL'];
  const empathyProfiles = exportSegIds.map((segId) => buildDynamicEmpathyProfile(verified, segId));
  const productBuckets = computeProductBrandTaxonomy(verified);

  // Render the 4 core Google Sheets-style charts as embedded 2x PNG data URLs
  const coreSpecs = buildAllStudyChartSpecs(records).slice(0, 4);
  const chartImages: Record<string, string> = {};
  for (const item of coreSpecs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (blob) {
      chartImages[item.filename] = await blobToDataUrl(blob);
    }
  }

  const imgTag = (key: string) =>
    chartImages[key]
      ? `<div style="margin:12px 0 18px;text-align:center;"><img src="${chartImages[key]}" style="max-width:100%;height:auto;border-radius:12px;border:1px solid #E5E7EB;" /></div>`
      : '';

  const matrixRowsHtml = crossRows
    .map(
      (r) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:600;">${htmlEscape(stripRecordingExtension(r.record.fileName))}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(resolveDynamicEntityLabel(r.record) || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(r.signals.IL || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;font-weight:700;">${r.evaluation.score ?? '—'}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;color:#234B78;">${htmlEscape(r.tier || 'Insufficient')}</td>
      </tr>`
    )
    .join('');

  const productRowsHtml = productBuckets
    .map(
      (pb) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;">${htmlEscape(pb.bucket)}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;">${pb.count} (${pb.pct}%)</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;">${htmlEscape(pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—')}</td>
      </tr>`
    )
    .join('');

  const empathyHtml = empathyProfiles
    .map((prof) => {
      const renderList = (items: string[]) =>
        items.length > 0
          ? `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;color:#1E293B;">${items
              .map((it) => `<li style="margin-bottom:3px;">${htmlEscape(it)}</li>`)
              .join('')}</ul>`
          : `<p style="margin:4px 0 0;font-size:11px;color:#94A3B8;font-style:italic;">No stated signals recorded.</p>`;

      const renderBranches = (branches: typeof prof.awarenessTree.withAwarenessBranches) =>
        branches.length > 0
          ? `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;color:#1E293B;">${branches
              .map(
                (b) =>
                  `<li style="margin-bottom:4px;"><strong>${htmlEscape(b.label)}</strong> (${b.count})${
                    b.children && b.children.length > 0
                      ? ` → ${b.children.map((ch) => htmlEscape(ch.label)).join(', ')}`
                      : ''
                  }</li>`
              )
              .join('')}</ul>`
          : `<p style="margin:4px 0 0;font-size:11px;color:#94A3B8;font-style:italic;">None recorded.</p>`;

      return `<div class="card">
        <h3 style="margin:0 0 10px;font-size:15px;color:#1E293B;">Empathy Map &amp; Awareness Pathway — ${htmlEscape(prof.segmentLabel)} (${prof.recordCount} Verified)</h3>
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

  const appendixHtml = verified
    .map(
      (r) => `<div style="margin-bottom:12px;padding:10px 12px;background:#F8FAFC;border-radius:10px;border:1px solid #E2E6E4;">
        <div style="font-weight:700;font-size:12px;color:#1E293B;margin-bottom:4px;">${htmlEscape(stripRecordingExtension(r.fileName))} · Venue [IL]: ${htmlEscape(r.adkotmDecode?.metadata?.interviewLocation || '—')}</div>
        <div style="font-size:11px;color:#475569;line-height:1.55;">${htmlEscape(r.cleanedTranscript || r.transcript || '')}</div>
      </div>`
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<title>HaruPlate Malaysia · Complete Empathy Study Report</title>
<style>
  body { font-family: 'Inter', 'Roboto', Arial, sans-serif; color: #1E293B; background: #FFFFFF; margin: 0; padding: 32px; line-height: 1.5; }
  .card { border: 1px solid #E2E6E4; border-radius: 16px; padding: 18px 20px; margin-bottom: 18px; page-break-inside: avoid; }
  h1 { font-size: 24px; margin: 0 0 4px; color: #1E293B; }
  h2 { font-size: 17px; margin: 0 0 10px; color: #1E293B; }
  @media print { body { padding: 14px; } }
</style>
</head>
<body>
  <div style="border-bottom:2px solid #528BCA;padding-bottom:14px;margin-bottom:20px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#528BCA;text-transform:uppercase;">HaruPlate Malaysia (Pealet Sdn. Bhd.) · Complete Empathy Study Dossier</div>
    <h1>End-to-End Qualitative Research Report</h1>
    <div style="font-size:12px;color:#64748B;">Generated ${dateStamp()} · ${records.length} Interviews Uploaded · ${verified.length} Human-Verified · Active Model: ${htmlEscape(activeFormula.name)}</div>
  </div>

  <div class="card">
    <h2>1. Executive Summary &amp; ADKOTM Category Breakdown</h2>
    ${imgTag('01-step3-adkotm-signal-breakdown.png')}
    ${imgTag('02-cohort-gut-health-awareness.png')}
  </div>

  <div class="card">
    <h2>2. Product Taxonomy (O · Objects) &amp; Linked Brands [PP1]</h2>
    ${imgTag('03-product-taxonomy-breakdown.png')}
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Product Bucket</th><th style="padding:7px 10px;text-align:right;">Interviews</th><th style="padding:7px 10px;">Paired Brands [PP1]</th></tr></thead>
      <tbody>${productRowsHtml}</tbody>
    </table>
  </div>

  <div class="card">
    <h2>3. Step 4 · Cross-Analysis &amp; Decision Matrix (${htmlEscape(activeFormula.name)})</h2>
    ${imgTag('04-step4-tier-distribution.png')}
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Participant</th><th style="padding:7px 10px;">Segment</th><th style="padding:7px 10px;">Venue [IL]</th><th style="padding:7px 10px;text-align:right;">Score</th><th style="padding:7px 10px;">Tier</th></tr></thead>
      <tbody>${matrixRowsHtml}</tbody>
    </table>
  </div>

  <h2 style="margin:20px 0 10px;">4. Dynamic Empathy Maps &amp; Awareness Behavior Trees</h2>
  ${empathyHtml}

  <div class="card">
    <h2>5. Appendix — Cleaned Verified Transcripts (${verified.length})</h2>
    ${appendixHtml}
  </div>
</body>
</html>`;
}

export async function exportCompleteStudyToWordDocx(records: InterviewRecord[]): Promise<void> {
  const html = await buildCompleteStudyReportHtml(records);
  triggerDownload(
    '\ufeff' + html,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    `HaruPlate-Empathy-Study-Report-${dateStamp()}.docx`
  );
}

export async function openCompleteStudyPdfReport(records: InterviewRecord[]): Promise<void> {
  const html = await buildCompleteStudyReportHtml(records);
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => {
    win.focus();
    win.print();
  }, 400);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Dedicated Step 3 Complete Single-File Exporters
// ─────────────────────────────────────────────────────────────────────────────

function buildStep3ChartSpecs(records: InterviewRecord[]): Array<{ filename: string; spec: StandardChartSpec }> {
  const verified = records.filter(isHumanVerifiedRecord);
  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  const specs: Array<{ filename: string; spec: StandardChartSpec }> = [
    {
      filename: '01-adkotm-breakdown.png',
      spec: {
        title: 'Step 3 · All ADKOTM Categories Breakdown',
        subtitle: `${verified.length} Human-Verified Interviews`,
        type: 'horizontalBar',
        labels: dimDatasets.map((d) => `${ADKOTM_COLORS[d.dim].name} (${d.dim})`),
        datasets: [
          {
            label: 'Verified Signals',
            data: dimDatasets.map((d) => d.ds.totalSignals),
            backgroundColor: dimDatasets.map((d) => ADKOTM_COLORS[d.dim].hexLight),
          },
        ],
        xAxisTitle: 'Verified Signals',
      },
    },
    {
      filename: '02-cohort-gut-health-awareness.png',
      spec: {
        title: 'Step 3 · Gut Health Awareness by Cohort',
        subtitle: 'With Awareness vs. Without Awareness',
        type: 'groupedBar',
        labels: cohortSummaries.map((c) => c.cohort),
        datasets: [
          { label: 'With Awareness', data: cohortSummaries.map((c) => c.withAwareness), backgroundColor: '#4FA896' },
          { label: 'Without Awareness', data: cohortSummaries.map((c) => c.withoutAwareness), backgroundColor: '#E5B822' },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
    {
      filename: '03-product-taxonomy-brands.png',
      spec: {
        title: 'Step 3 · O Objects Product Taxonomy',
        subtitle: 'Supplements, Probiotics, Yogurt & Fruits & Vegetables',
        type: 'bar',
        labels: productBuckets.map((pb) => pb.bucket),
        datasets: [
          {
            label: 'Interviews',
            data: productBuckets.map((pb) => pb.count),
            backgroundColor: ['#7E8CE0', '#528BCA', '#E5B822', '#4FA896', '#7B8C84'],
          },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
  ];

  dimDatasets.forEach(({ dim, ds }, idx) => {
    const items = (ds.groups[0]?.items || []).filter((i) => i.key !== '__null__' && i.count > 0).slice(0, 10);
    if (items.length === 0) return;
    specs.push({
      filename: `${String(idx + 4).padStart(2, '0')}-theme-${dim.toLowerCase()}-${ADKOTM_COLORS[dim].name.toLowerCase()}.png`,
      spec: {
        title: `Step 3 · ${dim} ${ADKOTM_COLORS[dim].name} Theme Insights`,
        subtitle: `${ds.totalSignals} verified signals`,
        type: dim === 'O' || dim === 'D' || dim === 'K' ? 'doughnut' : 'horizontalBar',
        labels: items.map((i) => i.label),
        datasets: [
          {
            label: 'Signals',
            data: items.map((i) => i.count),
            ...(dim === 'A' || dim === 'T' || dim === 'M'
              ? { backgroundColor: ADKOTM_COLORS[dim].hexLight }
              : {}),
          },
        ],
        xAxisTitle: 'Signals',
      },
    });
  });

  return specs;
}

export function exportStep3CompleteSheets(records: InterviewRecord[]): void {
  const verified = records.filter(isHumanVerifiedRecord);
  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const totalSignals = Math.max(1, dimDatasets.reduce((s, d) => s + d.ds.totalSignals, 0));
  const productBuckets = computeProductBrandTaxonomy(verified);

  // Tab 1: ADKOTM Overview
  const overviewRows: (string | number | XlsxCell)[][] = [
    ['ADKOTM Category', 'Dimension Name', 'Total Signals', 'Share %', 'Participant Coverage'],
    ...dimDatasets.map(({ dim, ds }) => {
      const statedIds = new Set<string>();
      for (const g of ds.groups) {
        for (const it of g.items) {
          if (it.key === '__null__') continue;
          for (const c of it.contributors || []) statedIds.add(c.recordId);
        }
      }
      return [
        dim,
        ADKOTM_COLORS[dim].name,
        { v: ds.totalSignals, style: 'number' as const },
        { v: ds.totalSignals / totalSignals, style: 'percent' as const },
        `${statedIds.size}/${verified.length}`,
      ];
    }),
  ];

  // Tab 2: Verified Decodes (All)
  const decodesRows: (string | number | XlsxCell)[][] = [
    ['Participant', 'Category', 'Sub-Parameter', 'Cohort / Entity', 'Residential [RL]', 'Interview Venue [IL]', 'Decoded Value', 'Product Category & Brand [PP1]', 'Gut Health Awareness', 'Verbatim Quote'],
  ];
  for (const r of verified) {
    if (!r.adkotmDecode) continue;
    const fs = ensureFieldStates(r.adkotmDecode);
    const entity = resolveDynamicEntityLabel(r) || 'Unstated';
    const rawRl = r.adkotmDecode.demographic.residentialLocation || r.adkotmDecode.postAnalysisCodes?.RL || '';
    const rl = rawRl && !isRetailVenueName(rawRl) ? rawRl : '—';
    const il = r.adkotmDecode.metadata.interviewLocation || r.adkotmDecode.postAnalysisCodes?.IL || '—';
    const aw = resolveRecordAwareness(r) || 'Unstated';
    const links = linkBrandsToProductCategories(
      r.adkotmDecode.objects.brandPreferences || r.adkotmDecode.postAnalysisCodes?.PP1,
      r.adkotmDecode.objects.productsPurchased
    )
      .map((l) => `${l.brand} → ${l.productCategory}`)
      .join('; ');

    for (const param of ADKOTM_PARAMETER_CATALOG) {
      const st = fs[param.key];
      if (!st || (st.status !== 'ACCEPTED' && st.status !== 'MANUAL') || !st.code) continue;
      decodesRows.push([
        stripRecordingExtension(r.fileName),
        param.dimension,
        param.label,
        entity,
        rl,
        il,
        st.code,
        param.dimension === 'O' ? links || '—' : '—',
        aw,
        st.evidence_quote || '—',
      ]);
    }
  }

  // Tab 3: Theme Insights Breakdown
  const themeRows: (string | number | XlsxCell)[][] = [
    ['Dimension', 'Theme / Value', 'Mentions', 'Valid Share %'],
  ];
  for (const { dim, ds } of dimDatasets) {
    for (const g of ds.groups) {
      for (const it of g.items) {
        if (it.key === '__null__' || it.count === 0) continue;
        themeRows.push([
          `${dim} · ${ADKOTM_COLORS[dim].name}`,
          it.label,
          { v: it.count, style: 'number' as const },
          { v: (it.validPct || 0) / 100, style: 'percent' as const },
        ]);
      }
    }
  }
  themeRows.push([''], ['Product Bucket (O)', 'Linked Brands [PP1]', 'Interviews', 'Share %']);
  for (const pb of productBuckets) {
    themeRows.push([
      pb.bucket,
      pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—',
      { v: pb.count, style: 'number' as const },
      { v: pb.pct / 100, style: 'percent' as const },
    ]);
  }

  // Tab 4: Summary Table
  const summaryRows: (string | number | XlsxCell)[][] = [
    ['Participant', 'Cohort / Entity', 'Residential [RL]', 'Interview Venue [IL]', 'Gut Health Awareness', 'Products Purchased [PP]', 'Brands [PP1]'],
    ...verified.map((r) => {
      const rawRl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '';
      return [
        stripRecordingExtension(r.fileName),
        resolveDynamicEntityLabel(r) || '—',
        rawRl && !isRetailVenueName(rawRl) ? rawRl : '—',
        r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '—',
        resolveRecordAwareness(r) || 'Unstated',
        r.adkotmDecode?.objects?.productsPurchased || r.adkotmDecode?.postAnalysisCodes?.PP || '—',
        r.adkotmDecode?.objects?.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1 || '—',
      ];
    }),
  ];

  // Tab 5: Fieldwork Locations
  const venueCounts = new Map<string, number>();
  const rlCounts = new Map<string, number>();
  for (const r of verified) {
    const il = (r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '').trim();
    if (il) venueCounts.set(il, (venueCounts.get(il) || 0) + 1);
    const rawRl = (r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '').trim();
    if (rawRl && !isRetailVenueName(rawRl)) rlCounts.set(rawRl, (rlCounts.get(rawRl) || 0) + 1);
  }
  const locationRows: (string | number | XlsxCell)[][] = [
    ['Location Type', 'Location Name', 'Participants'],
    ...Array.from(venueCounts.entries()).map(([loc, cnt]) => ['Interview Venue [IL]', loc, { v: cnt, style: 'number' as const }]),
    ...Array.from(rlCounts.entries()).map(([loc, cnt]) => ['Residential District [RL]', loc, { v: cnt, style: 'number' as const }]),
  ];

  const bytes = buildXlsxBytes([
    { name: 'ADKOTM Overview', rows: overviewRows, colWidths: [18, 20, 14, 12, 22] },
    { name: 'Verified Decodes (All)', rows: decodesRows, colWidths: [24, 10, 24, 18, 18, 22, 26, 26, 18, 46] },
    { name: 'Theme Insights Breakdown', rows: themeRows, colWidths: [22, 34, 14, 14] },
    { name: 'Summary Table', rows: summaryRows, colWidths: [26, 18, 18, 24, 18, 28, 24] },
    { name: 'Fieldwork Locations', rows: locationRows, colWidths: [24, 34, 14] },
  ]);

  triggerDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `HaruPlate-Step3-Decode-Analytics-${dateStamp()}.xlsx`
  );
}

export async function exportStep3ChartsZip(records: InterviewRecord[]): Promise<number> {
  const specs = buildStep3ChartSpecs(records);
  const zipEntries: { name: string; data: Uint8Array }[] = [];
  for (const item of specs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (!blob) continue;
    zipEntries.push({ name: item.filename, data: new Uint8Array(await blob.arrayBuffer()) });
  }
  if (zipEntries.length === 0) return 0;
  triggerDownload(buildStoreZip(zipEntries), 'application/zip', `HaruPlate-Step3-Charts-${dateStamp()}.zip`);
  return zipEntries.length;
}

async function buildStep3ReportHtml(records: InterviewRecord[]): Promise<string> {
  const verified = records.filter(isHumanVerifiedRecord);
  const specs = buildStep3ChartSpecs(records);
  const imgs: Array<{ title: string; src: string }> = [];
  for (const item of specs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (blob) imgs.push({ title: item.spec.title, src: await blobToDataUrl(blob) });
  }

  const summaryTableRows = verified
    .map((r) => {
      const rawRl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '';
      return `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:600;">${htmlEscape(stripRecordingExtension(r.fileName))}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(resolveDynamicEntityLabel(r) || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(rawRl && !isRetailVenueName(rawRl) ? rawRl : '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(resolveRecordAwareness(r) || 'Unstated')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;">${htmlEscape(r.adkotmDecode?.objects?.productsPurchased || '—')}</td>
      </tr>`;
    })
    .join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>HaruPlate Step 3 · ADKOTM Decode &amp; Theme Report</title>
  <style>body{font-family:Inter,Roboto,Arial,sans-serif;color:#1E293B;background:#fff;margin:0;padding:32px;line-height:1.5}.card{border:1px solid #E2E6E4;border-radius:16px;padding:18px 20px;margin-bottom:18px;page-break-inside:avoid}</style>
  </head><body>
  <div style="border-bottom:2px solid #528BCA;padding-bottom:14px;margin-bottom:20px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#528BCA;text-transform:uppercase;">HaruPlate Malaysia · Step 3 Complete Report</div>
    <h1 style="margin:4px 0;font-size:22px;">ADKOTM Decode, Theme Insights &amp; Fieldwork Synthesis</h1>
    <div style="font-size:12px;color:#64748B;">Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews</div>
  </div>
  ${imgs.map((im) => `<div class="card"><img src="${im.src}" style="max-width:100%;height:auto;border-radius:10px;" /></div>`).join('')}
  <div class="card">
    <h2 style="margin:0 0 10px;font-size:16px;">Step 3 Verified Summary Matrix (${verified.length})</h2>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Participant</th><th style="padding:7px 10px;">Segment</th><th style="padding:7px 10px;">Residential [RL]</th><th style="padding:7px 10px;">Venue [IL]</th><th style="padding:7px 10px;">Awareness</th><th style="padding:7px 10px;">Products [PP]</th></tr></thead>
      <tbody>${summaryTableRows}</tbody>
    </table>
  </div>
  </body></html>`;
}

export async function exportStep3CompleteWordDocx(records: InterviewRecord[]): Promise<void> {
  const html = await buildStep3ReportHtml(records);
  triggerDownload('\ufeff' + html, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', `HaruPlate-Step3-Decode-Report-${dateStamp()}.docx`);
}

export async function openStep3CompletePdfReport(records: InterviewRecord[]): Promise<void> {
  const html = await buildStep3ReportHtml(records);
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 400);
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Dedicated Step 4 Complete Single-File Exporters
// ─────────────────────────────────────────────────────────────────────────────

function buildStep4ChartSpecs(
  records: InterviewRecord[],
  activeFormula: CrossAnalysisFormula
): Array<{ filename: string; spec: StandardChartSpec }> {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  return [
    {
      filename: '01-step4-tier-distribution.png',
      spec: {
        title: `Step 4 · ${activeFormula.name} Tier Distribution`,
        subtitle: `${activeFormula.code} (${verified.length} Verified Interviews)`,
        type: 'horizontalBar',
        labels: activeFormula.outputTiers,
        datasets: [
          {
            label: 'Interviews',
            data: activeFormula.outputTiers.map((t) => rows.filter((r) => r.tier === t).length),
            backgroundColor: ['#4FA896', '#528BCA', '#E5B822', '#7E8CE0'],
          },
        ],
        xAxisTitle: 'Interviews',
      },
    },
    {
      filename: '02-step4-cohort-awareness.png',
      spec: {
        title: 'Step 4 · Cohort Gut Health Awareness Comparison',
        subtitle: 'With Awareness vs. Without Awareness',
        type: 'groupedBar',
        labels: cohortSummaries.map((c) => c.cohort),
        datasets: [
          { label: 'With Awareness', data: cohortSummaries.map((c) => c.withAwareness), backgroundColor: '#4FA896' },
          { label: 'Without Awareness', data: cohortSummaries.map((c) => c.withoutAwareness), backgroundColor: '#E5B822' },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
    {
      filename: '03-step4-product-drivers.png',
      spec: {
        title: 'Step 4 · Product Category Drivers (O · Objects)',
        subtitle: 'Verified interviews by product taxonomy bucket',
        type: 'bar',
        labels: productBuckets.map((pb) => pb.bucket),
        datasets: [
          {
            label: 'Interviews',
            data: productBuckets.map((pb) => pb.count),
            backgroundColor: ['#7E8CE0', '#528BCA', '#E5B822', '#4FA896', '#7B8C84'],
          },
        ],
        yAxisTitle: 'Verified Interviews',
      },
    },
  ];
}

export function exportStep4CompleteSheets(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): void {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const activeRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const dynamicSegs = discoverDynamicSegments(verified);

  // Tab 1: Decision Matrix (Active Model)
  const matrixRows: (string | number | XlsxCell)[][] = [
    ['Participant', 'Demographic Segment', 'Venue [IL]', 'Residential [RL]', 'Score', 'Evaluation Tier', 'Driver Breakdown'],
    ...activeRows.map((row) => [
      stripRecordingExtension(row.record.fileName),
      resolveDynamicEntityLabel(row.record) || 'Unstated',
      row.signals.IL || '—',
      row.signals.RL && !isRetailVenueName(row.signals.RL) ? row.signals.RL : '—',
      { v: row.evaluation.score ?? 0, style: 'number' as const },
      row.tier || 'Insufficient Signals',
      row.breakdownText || '',
    ]),
  ];

  // Tab 2: All Formula Models Comparison
  const compRows: (string | number | XlsxCell)[][] = [
    ['Participant', ...formulas.map((f) => `${f.name} (${f.code})`)],
    ...verified.map((rec) => [
      stripRecordingExtension(rec.fileName),
      ...formulas.map((f) => {
        const res = engine.evaluateRecord(rec, f);
        return `${res.tier || 'Unscored'} (${res.evaluation.score ?? 0} pts)`;
      }),
    ]),
  ];

  // Tab 3: ADKOTM Category Drivers
  const driverRows: (string | number | XlsxCell)[][] = [
    ['Dimension', 'Formula Weight %', 'Stated Interviews', 'Avg Earned Points'],
    ...activeFormula.dimensions.map((dim) => {
      const weight = activeFormula.weights?.[dim] ?? Math.round(100 / Math.max(1, activeFormula.dimensions.length));
      const stated = activeRows.filter((r) => r.evaluation.dimensionScores?.[dim]?.stated).length;
      const earnedList = activeRows
        .map((r) => r.evaluation.dimensionScores?.[dim]?.earned)
        .filter((v): v is number => typeof v === 'number');
      const avgEarned = earnedList.length > 0 ? Math.round(earnedList.reduce((s, v) => s + v, 0) / earnedList.length) : 0;
      return [
        `${dim} · ${ADKOTM_COLORS[dim].name}`,
        { v: weight, style: 'number' as const },
        { v: stated, style: 'number' as const },
        { v: avgEarned, style: 'number' as const },
      ];
    }),
  ];

  // Tab 4: Empathy Map & Awareness Trees (one synthesized section per unique decoded Role / Entity)
  const empathyRows: (string | number | XlsxCell)[][] = [
    ['Decoded Role / Entity', 'Section', 'Item / Pathway', 'Count & Linked Brands'],
  ];
  const roleGroups = groupVerifiedRecordsByDynamicRole(verified);
  for (const g of roleGroups) {
    const prof = buildDynamicEmpathyProfile(g.records, 'ALL', 'ALL');
    const rLabel = `${g.roleLabel} (${g.records.length})`;
    const quads: Array<[string, string[]]> = [
      ['SAYS', prof.empathyMap.says],
      ['THINKS', prof.empathyMap.thinks],
      ['FEELS', prof.empathyMap.feels],
      ['DOES', prof.empathyMap.does],
      ['PAINS', prof.empathyMap.pains],
      ['GAINS', prof.empathyMap.gains],
    ];
    for (const [q, items] of quads) {
      for (const it of items) empathyRows.push([rLabel, q, it, '']);
    }
    for (const b of prof.awarenessTree.withAwarenessBranches) {
      empathyRows.push([rLabel, 'With Awareness', b.label, `${b.count} · ${(b.children || []).map((c) => c.label).join(', ')}`]);
    }
    for (const b of prof.awarenessTree.withoutAwarenessBranches) {
      empathyRows.push([rLabel, 'Without Awareness', b.label, `${b.count} · ${(b.children || []).map((c) => c.label).join(', ')}`]);
    }
  }

  const bytes = buildXlsxBytes([
    { name: 'Decision Matrix (Active Model)', rows: matrixRows, colWidths: [28, 20, 22, 18, 10, 18, 46] },
    { name: 'All Formula Models Comparison', rows: compRows, colWidths: [28, ...formulas.map(() => 24)] },
    { name: 'ADKOTM Category Drivers', rows: driverRows, colWidths: [24, 18, 18, 18] },
    { name: 'Empathy Map & Awareness Trees', rows: empathyRows, colWidths: [22, 22, 46, 36] },
  ]);

  triggerDownload(
    bytes,
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    `HaruPlate-Step4-Cross-Analysis-${dateStamp()}.xlsx`
  );
}

export async function exportStep4ChartsZip(
  records: InterviewRecord[],
  activeFormula: CrossAnalysisFormula
): Promise<number> {
  const specs = buildStep4ChartSpecs(records, activeFormula);
  const zipEntries: { name: string; data: Uint8Array }[] = [];

  for (const item of specs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (!blob) continue;
    zipEntries.push({ name: item.filename, data: new Uint8Array(await blob.arrayBuffer()) });
  }

  if (zipEntries.length === 0) return 0;
  triggerDownload(buildStoreZip(zipEntries), 'application/zip', `HaruPlate-Step4-Charts-${dateStamp()}.zip`);
  return zipEntries.length;
}

async function buildStep4ReportHtml(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Promise<string> {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const specs = buildStep4ChartSpecs(records, activeFormula);
  const imgs: string[] = [];
  for (const item of specs) {
    const blob = await renderStandardChartBlob(item.spec);
    if (blob) imgs.push(await blobToDataUrl(blob));
  }

  const dynamicSegs = discoverDynamicSegments(verified).filter((s) => s.id !== 'ALL');
  const exportSegIds = dynamicSegs.length > 0 ? dynamicSegs.map((s) => s.id) : ['ALL'];
  const empathyProfiles = exportSegIds.map((segId) => buildDynamicEmpathyProfile(verified, segId));

  const matrixHtml = rows
    .map(
      (r) => `<tr>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:600;">${htmlEscape(stripRecordingExtension(r.record.fileName))}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;">${htmlEscape(resolveDynamicEntityLabel(r.record) || '—')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;text-align:right;font-weight:700;">${r.evaluation.score ?? '—'}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-weight:700;color:#234B78;">${htmlEscape(r.tier || 'Insufficient')}</td>
        <td style="padding:7px 10px;border-bottom:1px solid #E2E6E4;font-size:11px;">${htmlEscape(r.breakdownText || '')}</td>
      </tr>`
    )
    .join('');

  const empathyHtml = empathyProfiles
    .map((prof) => {
      const renderList = (items: string[]) =>
        items.length > 0
          ? `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;">${items.map((it) => `<li>${htmlEscape(it)}</li>`).join('')}</ul>`
          : `<p style="margin:4px 0 0;font-size:11px;color:#94A3B8;font-style:italic;">None recorded.</p>`;
      const renderBranches = (branches: typeof prof.awarenessTree.withAwarenessBranches) =>
        branches.length > 0
          ? `<ul style="margin:4px 0 0 16px;padding:0;font-size:11px;">${branches
              .map((b) => `<li><strong>${htmlEscape(b.label)}</strong> (${b.count})${b.children?.length ? ` → ${b.children.map((c) => htmlEscape(c.label)).join(', ')}` : ''}</li>`)
              .join('')}</ul>`
          : `<p style="margin:4px 0 0;font-size:11px;color:#94A3B8;font-style:italic;">None recorded.</p>`;

      return `<div class="card">
        <h3 style="margin:0 0 8px;font-size:15px;">Empathy Map &amp; Awareness Tree — ${htmlEscape(prof.segmentLabel)} (${prof.recordCount} Verified)</h3>
        <table style="width:100%;border-collapse:collapse;margin-bottom:8px;">
          <tr><td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #fff;"><strong>SAYS</strong>${renderList(prof.empathyMap.says)}</td><td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #fff;"><strong>THINKS</strong>${renderList(prof.empathyMap.thinks)}</td></tr>
          <tr><td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #fff;"><strong>FEELS</strong>${renderList(prof.empathyMap.feels)}</td><td style="width:50%;vertical-align:top;padding:8px;background:#F2F5F3;border:4px solid #fff;"><strong>DOES</strong>${renderList(prof.empathyMap.does)}</td></tr>
          <tr><td style="width:50%;vertical-align:top;padding:8px;background:#FDF4F3;border:4px solid #fff;"><strong>PAINS</strong>${renderList(prof.empathyMap.pains)}</td><td style="width:50%;vertical-align:top;padding:8px;background:#F2FBF8;border:4px solid #fff;"><strong>GAINS</strong>${renderList(prof.empathyMap.gains)}</td></tr>
        </table>
        <table style="width:100%;border-collapse:collapse;">
          <tr><td style="width:50%;vertical-align:top;padding:8px;background:#E8F6F2;border:4px solid #fff;"><strong>With Awareness (${prof.awarenessTree.withAwarenessCount})</strong>${renderBranches(prof.awarenessTree.withAwarenessBranches)}</td><td style="width:50%;vertical-align:top;padding:8px;background:#FDF7E2;border:4px solid #fff;"><strong>Without Awareness (${prof.awarenessTree.withoutAwarenessCount})</strong>${renderBranches(prof.awarenessTree.withoutAwarenessBranches)}</td></tr>
        </table>
      </div>`;
    })
    .join('');

  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><title>HaruPlate Step 4 · Cross-Analysis &amp; Empathy Map Report</title>
  <style>body{font-family:Inter,Roboto,Arial,sans-serif;color:#1E293B;background:#fff;margin:0;padding:32px;line-height:1.5}.card{border:1px solid #E2E6E4;border-radius:16px;padding:18px 20px;margin-bottom:18px;page-break-inside:avoid}</style>
  </head><body>
  <div style="border-bottom:2px solid #528BCA;padding-bottom:14px;margin-bottom:20px;">
    <div style="font-size:11px;font-weight:700;letter-spacing:0.08em;color:#528BCA;text-transform:uppercase;">HaruPlate Malaysia · Step 4 Complete Report</div>
    <h1 style="margin:4px 0;font-size:22px;">Cross-Analysis Decision Matrix &amp; Empathy Maps (${htmlEscape(activeFormula.name)})</h1>
    <div style="font-size:12px;color:#64748B;">Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews · ${formulas.length} Scoring Models</div>
  </div>
  ${imgs.map((src) => `<div class="card"><img src="${src}" style="max-width:100%;height:auto;border-radius:10px;" /></div>`).join('')}
  <div class="card">
    <h2 style="margin:0 0 10px;font-size:16px;">Step 4 Decision Matrix (${rows.length})</h2>
    <table style="width:100%;border-collapse:collapse;font-size:12px;">
      <thead><tr style="background:#F2F5F3;color:#64748B;text-align:left;"><th style="padding:7px 10px;">Participant</th><th style="padding:7px 10px;">Segment</th><th style="padding:7px 10px;text-align:right;">Score</th><th style="padding:7px 10px;">Tier</th><th style="padding:7px 10px;">Breakdown</th></tr></thead>
      <tbody>${matrixHtml}</tbody>
    </table>
  </div>
  <h2 style="margin:20px 0 10px;">Dynamic Empathy Maps &amp; Awareness Behavior Trees</h2>
  ${empathyHtml}
  </body></html>`;
}

export async function exportStep4CompleteWordDocx(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Promise<void> {
  const html = await buildStep4ReportHtml(records, formulas, activeFormula);
  triggerDownload('\ufeff' + html, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', `HaruPlate-Step4-Cross-Analysis-Report-${dateStamp()}.docx`);
}

export async function openStep4CompletePdfReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Promise<void> {
  const html = await buildStep4ReportHtml(records, formulas, activeFormula);
  const win = window.open('', '_blank', 'width=1024,height=780');
  if (!win) return;
  win.document.open();
  win.document.write(html);
  win.document.close();
  setTimeout(() => { win.focus(); win.print(); }, 400);
}
