import ExcelJS from 'exceljs';
import type { ADKOTMDimensionKey, InterviewRecord } from '../types';
import {
  ADKOTM_PARAM_MAP,
  ensureFieldStates,
  getBaseParamKey,
  isHumanVerifiedRecord,
  isRetailVenueName,
  stripRecordingExtension,
} from './adkotmCopilot';
import { isAnalysisEligibleRecord } from './recordEligibility';
import { ADKOTM_COLORS } from './adkotmColors';
import { computeTraceableDimensionDataset } from './decodeAnalytics';
import {
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  computeTopGutRemedies,
  resolveRecordAwareness,
} from './cohortAnalytics';
import {
  extractVerifiedStatements,
  resolveRecordParticipantContext,
} from './step4Sentiment';
import { splitCleanRetailVenues } from '../utils/rdReportBuilder';
import { linkBrandsToProductCategories } from './taxonomyCategories';
import { renderStandardChartBlob, type StandardChartSpec } from './sheetsChartExport';

async function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const dataUrl = String(reader.result || '');
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, size: 11, color: { argb: 'FF1E293B' }, name: 'Calibri' };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFEAF1FA' },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 24;
  row.eachCell((cell) => {
    cell.border = {
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });
}

function styleSectionTitleRow(row: ExcelJS.Row, accentArgb = 'FF528BCA'): void {
  row.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
  row.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: accentArgb },
  };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 24;
}

function computeStep3DynamicRowHeight(row: ExcelJS.Row): number {
  const cols = row.worksheet?.columns || [];
  let maxLines = 1;
  row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const val = cell.value;
    if (val === null || val === undefined) return;
    const text = String(val);
    const colWidth = Number(cols[colNumber - 1]?.width) || 22;
    const charsPerLine = Math.max(10, Math.floor(colWidth * 0.88));
    let lines = 0;
    for (const seg of text.split(/\r?\n/)) {
      lines += Math.max(1, Math.ceil(seg.trim().length / charsPerLine));
    }
    if (lines > maxLines) maxLines = lines;
  });
  return Math.min(260, Math.max(22, maxLines * 15.5 + 8));
}

function applyDataRowStyle(row: ExcelJS.Row, wrap = true): void {
  row.font = { size: 10.5, color: { argb: 'FF1E293B' }, name: 'Calibri' };
  row.alignment = { vertical: 'top', horizontal: 'left', wrapText: wrap };
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: wrap };
  });
  if (wrap) {
    row.height = computeStep3DynamicRowHeight(row);
  }
}

function isStep3NonInterviewMetaData(r: InterviewRecord): boolean {
  if (r.isMetaDataDoc) return true;
  if (!isAnalysisEligibleRecord(r)) return true;
  const cleanName = stripRecordingExtension(r.fileName || '').trim();
  return /^(?:session\s+)?meta\s*data(?:\b|$)/i.test(cleanName);
}

function roundStep3SharesToHundred(counts: number[]): number[] {
  const total = counts.reduce((sum, n) => sum + n, 0);
  if (total <= 0) return counts.map(() => 0);
  const rawTenths = counts.map((c) => (c / total) * 1000);
  const floored = rawTenths.map((v) => Math.floor(v));
  let remainder = 1000 - floored.reduce((sum, v) => sum + v, 0);
  const ranked = rawTenths
    .map((v, idx) => ({ idx, frac: v - Math.floor(v) }))
    .sort((a, b) => b.frac - a.frac);
  for (let i = 0; i < ranked.length && remainder > 0; i++) {
    floored[ranked[i].idx] += 1;
    remainder -= 1;
  }
  return floored.map((t) => t / 1000); // decimal ratio for Excel 0.0% numFmt summing cleanly to 100.0%
}

async function embedChartImage(
  workbook: ExcelJS.Workbook,
  worksheet: ExcelJS.Worksheet,
  spec: StandardChartSpec,
  anchorCol: number,
  anchorRow: number,
  width = 560,
  height = 320
): Promise<boolean> {
  const blob = await renderStandardChartBlob(spec);
  if (!blob) return false;
  const base64 = await blobToBase64(blob);
  const imageId = workbook.addImage({
    base64,
    extension: 'png',
  });
  worksheet.addImage(imageId, {
    tl: { col: anchorCol, row: anchorRow },
    ext: { width, height },
  });
  return true;
}

/**
 * Generates a single complete Step 3 Excel workbook (.xlsx) via ExcelJS with styled tables
 * AND embedded 2x Google Sheets-style chart PNGs cleanly anchored with zero cell overlap.
 */
export async function exportStep3ExcelWithCharts(records: InterviewRecord[]): Promise<void> {
  const verified = records.filter(
    (r) => isHumanVerifiedRecord(r) && !isStep3NonInterviewMetaData(r)
  );
  const dateStr = new Date().toISOString().slice(0, 10);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HaruPlate Malaysia · Empathy Study';
  workbook.created = new Date();

  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const totalDistinctSignals = dimDatasets.reduce((s, d) => s + d.ds.totalSignals, 0);
  const verifiedStatements = extractVerifiedStatements(verified);
  const totalDecodedStatements = verifiedStatements.length;
  const statementsByDim = new Map<ADKOTMDimensionKey, number>();
  for (const st of verifiedStatements) {
    statementsByDim.set(st.dimension, (statementsByDim.get(st.dimension) || 0) + 1);
  }
  const roundedShareRatios = roundStep3SharesToHundred(dimDatasets.map((d) => d.ds.totalSignals));

  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);
  const topRemedies = computeTopGutRemedies(verified);

  // ───────────────────────────────────────────────────────────────────────────
  // Tab 1: 1. ADKOTM Overview
  // ───────────────────────────────────────────────────────────────────────────
  const ws1 = workbook.addWorksheet('1. ADKOTM Overview');
  ws1.columns = [
    { key: 'cat', width: 12 },
    { key: 'name', width: 22 },
    { key: 'signals', width: 18 },
    { key: 'share', width: 14 },
    { key: 'statements', width: 20 },
    { key: 'coverage', width: 24 },
  ];
  ws1.views = [{ state: 'frozen', ySplit: 3 }];

  const t1Banner = ws1.addRow([
    `HaruPlate Malaysia · Step 3 ADKOTM Overview (${totalDecodedStatements} Decoded Statements · ${totalDistinctSignals} Signal Mentions)`,
    '',
    '',
    '',
    '',
    `${verified.length} Verified Interviews`,
  ]);
  styleSectionTitleRow(t1Banner);
  ws1.mergeCells('A1:E1');
  ws1.addRow([]);

  const t1Header = ws1.addRow([
    'Code',
    'Dimension Name',
    'Signal Mentions',
    'Share (%)',
    'Decoded Statements',
    'Interview Reach',
  ]);
  styleHeaderRow(t1Header);

  dimDatasets.forEach(({ dim, ds }, idx) => {
    const statedIds = new Set<string>();
    for (const g of ds.groups) {
      for (const it of g.items) {
        if (it.key === '__null__') continue;
        for (const c of it.contributors || []) statedIds.add(c.recordId);
      }
    }
    const r = ws1.addRow([
      dim,
      `${ADKOTM_COLORS[dim].name} (${dim})`,
      ds.totalSignals,
      roundedShareRatios[idx],
      statementsByDim.get(dim) || 0,
      `${statedIds.size} of ${verified.length} (${verified.length > 0 ? Math.round((statedIds.size / verified.length) * 100) : 0}%)`,
    ]);
    applyDataRowStyle(r, false);
    r.getCell(4).numFmt = '0.0%';
  });

  const totalsRow = ws1.addRow([
    'TOTAL',
    'All 6 ADKOTM Categories',
    totalDistinctSignals,
    totalDistinctSignals > 0 ? 1 : 0,
    totalDecodedStatements,
    `${verified.length} Verified Interviews (shares rounded to 100.0%)`,
  ]);
  styleHeaderRow(totalsRow);
  totalsRow.getCell(4).numFmt = '0.0%';

  // Embed ADKOTM Breakdown Chart cleanly below the overview table
  await embedChartImage(
    workbook,
    ws1,
    {
      title: 'Step 3 · All ADKOTM Categories Breakdown',
      subtitle: `${totalDistinctSignals} signal mentions (${totalDecodedStatements} decoded statements) across ${verified.length} verified interviews`,
      type: 'horizontalBar',
      labels: dimDatasets.map((d) => `${ADKOTM_COLORS[d.dim].name} (${d.dim})`),
      datasets: [
        {
          label: 'Signal Mentions',
          data: dimDatasets.map((d) => d.ds.totalSignals),
          backgroundColor: dimDatasets.map((d) => ADKOTM_COLORS[d.dim].hexLight),
        },
      ],
      xAxisTitle: 'Verified Signal Mentions',
    },
    0,
    ws1.rowCount + 2,
    640,
    360
  );

  // ───────────────────────────────────────────────────────────────────────────
  // Tab 2: 2. Theme Insights & Charts (Tables in Cols A-D, Charts side-by-side at Col F)
  // ───────────────────────────────────────────────────────────────────────────
  const ws2 = workbook.addWorksheet('2. Theme Insights & Charts');
  ws2.columns = [
    { width: 28 }, // A
    { width: 32 }, // B
    { width: 14 }, // C
    { width: 14 }, // D
    { width: 4 },  // E (gutter spacer so charts never touch table borders)
    { width: 16 }, // F+ chart zone
  ];

  let cursorRow = 1;
  const CHART_BLOCK_ROWS = 19; // ~340px tall chart cleanly occupies ~18 rows

  const writeInsightBlock = async (
    title: string,
    accentHex: string,
    headers: string[],
    rows: (string | number)[][],
    chartSpec: StandardChartSpec
  ) => {
    const startRowIdx = cursorRow - 1; // 0-based for ExcelJS image anchor
    const banner = ws2.getRow(cursorRow);
    banner.values = [title];
    styleSectionTitleRow(banner, accentHex);
    ws2.mergeCells(cursorRow, 1, cursorRow, 4);
    cursorRow++;

    const hdr = ws2.getRow(cursorRow);
    hdr.values = headers;
    styleHeaderRow(hdr);
    cursorRow++;

    for (const rVals of rows) {
      const dr = ws2.getRow(cursorRow);
      dr.values = rVals;
      applyDataRowStyle(dr);
      cursorRow++;
    }

    await embedChartImage(workbook, ws2, chartSpec, 5, startRowIdx, 540, 310);

    // Advance cursor past both table AND embedded chart so next block never overlaps
    cursorRow = Math.max(cursorRow + 2, startRowIdx + CHART_BLOCK_ROWS + 2);
  };

  // Block 1: O · Objects (Product Categories + Linked Brands [PP1])
  await writeInsightBlock(
    'O · Objects — Product Categories & Linked Brands [PP1]',
    'FFE5B822',
    ['Product Category', 'Linked Brands [PP1]', 'Interviews', 'Share (%)'],
    productBuckets.map((pb) => [
      pb.bucket,
      pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || pb.items.map((i) => i.label).slice(0, 3).join(', ') || '—',
      pb.count,
      `${pb.pct}%`,
    ]),
    {
      title: 'O · Objects — Structured Product Taxonomy',
      subtitle: 'Supplements, Probiotics, Yogurt & Fruits & Vegetables',
      type: 'doughnut',
      labels: productBuckets.map((pb) => pb.bucket),
      datasets: [
        {
          label: 'Interviews',
          data: productBuckets.map((pb) => pb.count),
          backgroundColor: ['#7E8CE0', '#528BCA', '#E5B822', '#4FA896', '#7B8C84'],
        },
      ],
    }
  );

  // Block 2: A · Activities (Routines & Gut Health Remedies)
  const actItems = (dimDatasets.find((d) => d.dim === 'A')?.ds.groups[0]?.items || [])
    .filter((i) => i.key !== '__null__' && i.count > 0)
    .slice(0, 8);
  const actRows =
    topRemedies.length > 0
      ? topRemedies.map((rem) => [rem.label, 'Gut Health Remedy', rem.count, ''])
      : actItems.map((it) => [it.label, 'Activity Signal', it.count, `${it.validPct}%`]);
  await writeInsightBlock(
    'A · Activities — Routines & Gut Health Remedies',
    'FF4FA896',
    ['Activity / Remedy', 'Type', 'Mentions', 'Share'],
    actRows.length > 0 ? actRows : [['No stated activity signals', '—', 0, '0%']],
    {
      title: 'A · Activities — Top Habits & Remedies',
      subtitle: `${verified.length} verified interviews`,
      type: 'horizontalBar',
      labels: (actRows.length > 0 ? actRows : [['None', '', 0, '']]).map((r) => String(r[0])),
      datasets: [
        {
          label: 'Mentions',
          data: (actRows.length > 0 ? actRows : [['None', '', 0, '']]).map((r) => Number(r[2]) || 0),
          backgroundColor: '#4FA896',
        },
      ],
      xAxisTitle: 'Mentions',
    }
  );

  // Block 3: K · Knowledge (Gut Health Awareness by Cohort)
  await writeInsightBlock(
    'K · Knowledge — Gut Health Awareness by Cohort',
    'FF528BCA',
    ['Audience Cohort', 'With Awareness', 'Without Awareness', 'Total'],
    cohortSummaries.map((c) => [
      c.cohort,
      `${c.withAwareness} (${c.withAwarenessPct}%)`,
      `${c.withoutAwareness} (${c.withoutAwarenessPct}%)`,
      c.total,
    ]),
    {
      title: 'K · Knowledge — Gut Health Awareness by Cohort',
      subtitle: 'With Awareness vs. Without Awareness',
      type: 'groupedBar',
      labels: cohortSummaries.map((c) => c.cohort),
      datasets: [
        { label: 'With Awareness', data: cohortSummaries.map((c) => c.withAwareness), backgroundColor: '#4FA896' },
        { label: 'Without Awareness', data: cohortSummaries.map((c) => c.withoutAwareness), backgroundColor: '#E5B822' },
      ],
      yAxisTitle: 'Verified Interviews',
    }
  );

  // Block 4: D · Demographics (Cohort, Residential [RL], Age & Spending)
  const demoItems = (dimDatasets.find((d) => d.dim === 'D')?.ds.groups[0]?.items || [])
    .filter((i) => i.key !== '__null__' && i.count > 0)
    .slice(0, 8);
  await writeInsightBlock(
    'D · Demographics — Family Roles, Cohorts & Residential [RL]',
    'FF7E8CE0',
    ['Demographic Value', 'Category', 'Interviews', 'Valid %'],
    demoItems.length > 0
      ? demoItems.map((it) => [it.label, 'Demographic [D]', it.count, `${it.validPct}%`])
      : [['No stated demographic signals', '—', 0, '0%']],
    {
      title: 'D · Demographics Breakdown',
      subtitle: `${verified.length} verified interviews`,
      type: 'doughnut',
      labels: (demoItems.length > 0 ? demoItems : [{ label: 'Unstated', count: 1 }]).map((i) => i.label),
      datasets: [
        {
          label: 'Interviews',
          data: (demoItems.length > 0 ? demoItems : [{ label: 'Unstated', count: 1 }]).map((i) => i.count),
        },
      ],
    }
  );

  // Block 5: T · Timing (Consumption & Purchase Cadence)
  const timeItems = (dimDatasets.find((d) => d.dim === 'T')?.ds.groups[0]?.items || [])
    .filter((i) => i.key !== '__null__' && i.count > 0)
    .slice(0, 8);
  await writeInsightBlock(
    'T · Timing — Consumption & Purchase Cadence',
    'FFD97A75',
    ['Timing / Frequency', 'Dimension', 'Mentions', 'Valid %'],
    timeItems.length > 0
      ? timeItems.map((it) => [it.label, 'Timing [T]', it.count, `${it.validPct}%`])
      : [['No stated timing signals', '—', 0, '0%']],
    {
      title: 'T · Timing — Cadence & Occasions',
      subtitle: `${verified.length} verified interviews`,
      type: 'horizontalBar',
      labels: (timeItems.length > 0 ? timeItems : [{ label: 'Unstated', count: 0 }]).map((i) => i.label),
      datasets: [
        {
          label: 'Mentions',
          data: (timeItems.length > 0 ? timeItems : [{ label: 'Unstated', count: 0 }]).map((i) => i.count),
          backgroundColor: '#D97A75',
        },
      ],
      xAxisTitle: 'Mentions',
    }
  );

  // ───────────────────────────────────────────────────────────────────────────
  // Tab 3: 3. Verified Decodes (All ACCEPTED + MANUAL Statements)
  // ───────────────────────────────────────────────────────────────────────────
  const ws3 = workbook.addWorksheet('3. Verified Decodes (All)');
  ws3.columns = [
    { width: 28 }, // Interview Title
    { width: 20 }, // Participant Role
    { width: 24 }, // Household Context
    { width: 20 }, // Residential [RL]
    { width: 24 }, // Interview Venue [IL]
    { width: 14 }, // ADKOTM Category
    { width: 24 }, // Sub-Parameter
    { width: 20 }, // Product Category
    { width: 22 }, // Linked Brand [PP1]
    { width: 28 }, // Decoded Value
    { width: 52 }, // Verbatim Quote
  ];
  ws3.views = [{ state: 'frozen', ySplit: 2 }];

  const t3Banner = ws3.addRow([
    `Step 3 Verified Decoded Statements (ACCEPTED + MANUAL Only)`,
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    `${totalDecodedStatements} Rows`,
  ]);
  styleSectionTitleRow(t3Banner);
  ws3.mergeCells('A1:J1');

  const t3Header = ws3.addRow([
    'Interview Title',
    'Participant Role',
    'Household Context',
    'Residential Location [RL]',
    'Interview Location [IL]',
    'ADKOTM Category',
    'Sub-Parameter',
    'Product Category',
    'Linked Brand [PP1]',
    'Decoded Value',
    'Verbatim Quote',
  ]);
  styleHeaderRow(t3Header);

  for (const r of verified) {
    if (!r.adkotmDecode) continue;
    const fs = ensureFieldStates(r.adkotmDecode);
    const roleCtx = resolveRecordParticipantContext(r);
    const rawRl = r.adkotmDecode.demographic.residentialLocation || r.adkotmDecode.postAnalysisCodes?.RL || '';
    const rl = rawRl && !isRetailVenueName(rawRl) ? rawRl : '-';
    const cleanVenues = splitCleanRetailVenues(
      r.adkotmDecode.metadata.interviewLocation || r.adkotmDecode.postAnalysisCodes?.IL || r.sessionLocation || ''
    );
    const il = cleanVenues.length > 0 ? cleanVenues.join(', ') : '-';
    const links = linkBrandsToProductCategories(
      r.adkotmDecode.objects.brandPreferences || r.adkotmDecode.postAnalysisCodes?.PP1,
      r.adkotmDecode.objects.productsPurchased
    );
    const prodCats = Array.from(new Set(links.map((l) => l.productCategory))).join(', ') || '-';
    const brandNames = links.map((l) => l.brand).join(', ') || '-';

    for (const [fieldKey, st] of Object.entries(fs)) {
      if (!st || (st.status !== 'ACCEPTED' && st.status !== 'MANUAL') || !st.code?.trim()) continue;
      const baseKey = getBaseParamKey(fieldKey);
      const param = ADKOTM_PARAM_MAP.get(baseKey);
      const dimension: ADKOTMDimensionKey = param?.dimension || 'O';
      const label = param?.label || baseKey;

      const dr = ws3.addRow([
        stripRecordingExtension(r.fileName),
        roleCtx.participantRole || 'Unspecified Role',
        roleCtx.householdContext || 'Unspecified',
        rl,
        il,
        `${dimension} · ${ADKOTM_COLORS[dimension].name}`,
        label,
        dimension === 'O' ? prodCats : '-',
        dimension === 'O' ? brandNames : '-',
        st.code,
        st.evidence_quote || '-',
      ]);
      applyDataRowStyle(dr);
    }
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Tab 4: 4. Summary Matrix & Fieldwork
  // ───────────────────────────────────────────────────────────────────────────
  const ws4 = workbook.addWorksheet('4. Summary Matrix & Fieldwork');
  ws4.columns = [
    { width: 28 },
    { width: 20 },
    { width: 24 },
    { width: 20 },
    { width: 26 },
    { width: 18 },
    { width: 26 },
    { width: 24 },
  ];
  ws4.views = [{ state: 'frozen', ySplit: 2 }];

  const t4Banner = ws4.addRow([
    `Step 3 Cross-Interview Summary Matrix (${verified.length} Verified Interviews · Meta Data Excluded)`,
  ]);
  styleSectionTitleRow(t4Banner);
  ws4.mergeCells('A1:H1');

  const t4Header = ws4.addRow([
    'Interview Title',
    'Participant Role',
    'Household Context',
    'Residential [RL]',
    'Fieldwork Venue [IL]',
    'Gut Health Awareness',
    'Products Purchased [PP]',
    'Brands [PP1]',
  ]);
  styleHeaderRow(t4Header);

  const venueCounts = new Map<string, number>();
  for (const r of verified) {
    const rawRl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '';
    const cleanVenues = splitCleanRetailVenues(
      r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || r.sessionLocation || ''
    );
    for (const v of cleanVenues) {
      venueCounts.set(v, (venueCounts.get(v) || 0) + 1);
    }
    const roleCtx = resolveRecordParticipantContext(r);

    const dr = ws4.addRow([
      stripRecordingExtension(r.fileName),
      roleCtx.participantRole || 'Unspecified Role',
      roleCtx.householdContext || 'Unspecified',
      rawRl && !isRetailVenueName(rawRl) ? rawRl : '-',
      cleanVenues.length > 0 ? cleanVenues.join(', ') : '-',
      resolveRecordAwareness(r) || 'Unstated',
      r.adkotmDecode?.objects?.productsPurchased || r.adkotmDecode?.postAnalysisCodes?.PP || '-',
      r.adkotmDecode?.objects?.brandPreferences || r.adkotmDecode?.postAnalysisCodes?.PP1 || '-',
    ]);
    applyDataRowStyle(dr);
  }

  ws4.addRow([]);
  const fwStartRow = ws4.rowCount + 1;
  const fwBanner = ws4.addRow(['Fieldwork Locations [IL] Distribution (Meta Data Excluded)']);
  styleSectionTitleRow(fwBanner, 'FF7B8C84');
  ws4.mergeCells(fwStartRow, 1, fwStartRow, 3);

  const fwHeader = ws4.addRow(['Fieldwork Venue [IL]', 'Participants', 'Share (%)']);
  styleHeaderRow(fwHeader);

  const venueEntries = Array.from(venueCounts.entries()).sort((a, b) => b[1] - a[1]);
  const venueShareRatios = roundStep3SharesToHundred(venueEntries.map(([, cnt]) => cnt));
  venueEntries.forEach(([venue, cnt], idx) => {
    const dr = ws4.addRow([venue, cnt, venueShareRatios[idx]]);
    applyDataRowStyle(dr, false);
    dr.getCell(3).numFmt = '0.0%';
  });

  if (venueEntries.length > 0) {
    await embedChartImage(
      workbook,
      ws4,
      {
        title: 'M · Metadata — Fieldwork Venue Distribution [IL]',
        subtitle: `${venueEntries.length} venues across ${verified.length} verified interviews`,
        type: 'horizontalBar',
        labels: venueEntries.map(([v]) => v),
        datasets: [
          {
            label: 'Participants',
            data: venueEntries.map(([, cnt]) => cnt),
            backgroundColor: '#7B8C84',
          },
        ],
        xAxisTitle: 'Participants',
      },
      0,
      ws4.rowCount + 2,
      620,
      340
    );
  }

  // Trigger browser .xlsx download
  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `HaruPlate-Step3-Decode-Analytics-${dateStr}.xlsx`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}
