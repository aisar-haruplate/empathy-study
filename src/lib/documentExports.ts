import {
  BorderStyle,
  Document,
  HeadingLevel,
  ImageRun,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ADKOTMDimensionKey, CrossAnalysisFormula, InterviewRecord } from '../types';
import {
  isHumanVerifiedRecord,
  isRetailVenueName,
  stripRecordingExtension,
} from './adkotmCopilot';
import { ADKOTM_COLORS } from './adkotmColors';
import { computeTraceableDimensionDataset } from './decodeAnalytics';
import { CrossAnalysisEngine } from '../domain/adkotm/CrossAnalysisEngine';
import {
  buildDynamicEmpathyProfile,
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  groupVerifiedRecordsByDynamicRole,
  resolveDynamicEntityLabel,
  resolveRecordAwareness,
} from './cohortAnalytics';
import { renderStandardChartBlob, type StandardChartSpec } from './sheetsChartExport';

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function blobToUint8Array(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function safeRenderChartPng(
  spec: StandardChartSpec
): Promise<{ uint8: Uint8Array; dataUrl: string } | null> {
  try {
    const blob = await renderStandardChartBlob(spec);
    if (!blob) return null;
    const [uint8, dataUrl] = await Promise.all([blobToUint8Array(blob), blobToDataUrl(blob)]);
    return { uint8, dataUrl };
  } catch (err) {
    console.warn(`[documentExports] Chart render skipped for "${spec.title}":`, err);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared Docx Helpers
// ─────────────────────────────────────────────────────────────────────────────

function docxHeading(text: string, level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2 = HeadingLevel.HEADING_2): Paragraph {
  return new Paragraph({
    heading: level,
    spacing: { before: 260, after: 120 },
    children: [
      new TextRun({
        text,
        bold: true,
        color: level === HeadingLevel.HEADING_1 ? '1E293B' : '234B78',
        size: level === HeadingLevel.HEADING_1 ? 32 : 24,
        font: 'Calibri',
      }),
    ],
  });
}

function docxSubtitle(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 160 },
    children: [
      new TextRun({
        text,
        color: '64748B',
        size: 20,
        font: 'Calibri',
      }),
    ],
  });
}

function docxBullet(text: string): Paragraph {
  return new Paragraph({
    bullet: { level: 0 },
    spacing: { after: 60 },
    children: [new TextRun({ text, size: 20, color: '1E293B', font: 'Calibri' })],
  });
}

function docxChartParagraph(uint8: Uint8Array, width = 560, height = 315): Paragraph {
  return new Paragraph({
    spacing: { before: 120, after: 180 },
    children: [
      new ImageRun({
        type: 'png',
        data: uint8,
        transformation: { width: Math.round(width), height: Math.round(height) },
      }),
    ],
  });
}

function docxTable(headers: string[], rows: string[][]): Table {
  const cellBorders = {
    top: { style: BorderStyle.SINGLE, size: 1, color: 'E2E6E4' },
    bottom: { style: BorderStyle.SINGLE, size: 1, color: 'E2E6E4' },
    left: { style: BorderStyle.SINGLE, size: 1, color: 'E2E6E4' },
    right: { style: BorderStyle.SINGLE, size: 1, color: 'E2E6E4' },
  };

  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map(
      (h) =>
        new TableCell({
          shading: { type: ShadingType.SOLID, color: 'EAF1FA', fill: 'EAF1FA' },
          borders: cellBorders,
          children: [
            new Paragraph({
              spacing: { before: 60, after: 60 },
              children: [new TextRun({ text: h, bold: true, size: 18, color: '1E293B', font: 'Calibri' })],
            }),
          ],
        })
    ),
  });

  const dataRows = rows.map(
    (r) =>
      new TableRow({
        children: r.map(
          (val) =>
            new TableCell({
              borders: cellBorders,
              children: [
                new Paragraph({
                  spacing: { before: 50, after: 50 },
                  children: [new TextRun({ text: val || '—', size: 18, color: '334155', font: 'Calibri' })],
                }),
              ],
            })
        ),
      })
  );

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...dataRows],
  });
}

// ─────────────────────────────────────────────────────────────────────────────
// Shared jsPDF Helpers
// ─────────────────────────────────────────────────────────────────────────────

function createPdfDoc(bannerLabel: string, title: string, subtitle: string): { doc: jsPDF; y: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(82, 139, 202); // Cornflower Blue #528BCA
  doc.rect(0, 0, 210, 6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(82, 139, 202);
  doc.text(bannerLabel.toUpperCase(), 14, 15);

  doc.setFontSize(17);
  doc.setTextColor(30, 41, 59);
  doc.text(title, 14, 23);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(subtitle, 14, 29);

  doc.setDrawColor(226, 230, 228);
  doc.line(14, 33, 196, 33);

  return { doc, y: 40 };
}

function pdfSectionTitle(doc: jsPDF, text: string, y: number): number {
  const pageH = doc.internal.pageSize.getHeight();
  let curY = y;
  if (curY > pageH - 28) {
    doc.addPage();
    curY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(35, 75, 120);
  doc.text(text, 14, curY);
  return curY + 6;
}

function pdfAddChart(doc: jsPDF, dataUrl: string, y: number, w = 182, h = 102): number {
  const pageH = doc.internal.pageSize.getHeight();
  let curY = y;
  if (curY + h > pageH - 16) {
    doc.addPage();
    curY = 18;
  }
  doc.addImage(dataUrl, 'PNG', 14, curY, w, h);
  return curY + h + 8;
}

function pdfAddTable(doc: jsPDF, headers: string[], rows: string[][], startY: number): number {
  autoTable(doc, {
    startY,
    head: [headers],
    body: rows,
    margin: { left: 14, right: 14 },
    styles: {
      fontSize: 8.5,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [234, 241, 250],
      textColor: [30, 41, 59],
      fontStyle: 'bold',
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
  });
  const finalY = (doc as any).lastAutoTable?.finalY;
  return typeof finalY === 'number' ? finalY + 9 : startY + 20;
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 3 Data & Chart Specs Builder
// ─────────────────────────────────────────────────────────────────────────────

function collectStep3Bundle(records: InterviewRecord[]) {
  const verified = records.filter(isHumanVerifiedRecord);
  const dims: ADKOTMDimensionKey[] = ['O', 'A', 'K', 'D', 'T', 'M'];
  const dimDatasets = dims.map((d) => ({ dim: d, ds: computeTraceableDimensionDataset(verified, d) }));
  const totalSignals = Math.max(1, dimDatasets.reduce((s, d) => s + d.ds.totalSignals, 0));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  const overviewRows = dimDatasets.map(({ dim, ds }) => {
    const statedIds = new Set<string>();
    for (const g of ds.groups) {
      for (const it of g.items) {
        for (const c of it.contributors || []) statedIds.add(c.recordId);
      }
    }
    const pct = Math.round((ds.totalSignals / totalSignals) * 1000) / 10;
    return [dim, ADKOTM_COLORS[dim].name, String(ds.totalSignals), `${pct}%`, `${statedIds.size}/${verified.length}`];
  });

  const productRows = productBuckets.map((pb) => [
    pb.bucket,
    `${pb.count} (${pb.pct}%)`,
    pb.brands.map((b) => `${b.brand} (${b.count})`).join(', ') || '—',
  ]);

  const summaryRows = verified.map((r) => {
    const rawRl = r.adkotmDecode?.demographic?.residentialLocation || r.adkotmDecode?.postAnalysisCodes?.RL || '';
    return [
      stripRecordingExtension(r.fileName),
      resolveDynamicEntityLabel(r) || '—',
      rawRl && !isRetailVenueName(rawRl) ? rawRl : '—',
      r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '—',
      resolveRecordAwareness(r) || 'Unstated',
      r.adkotmDecode?.objects?.productsPurchased || r.adkotmDecode?.postAnalysisCodes?.PP || '—',
    ];
  });

  const venueCounts = new Map<string, number>();
  for (const r of verified) {
    const il = (r.adkotmDecode?.metadata?.interviewLocation || r.adkotmDecode?.postAnalysisCodes?.IL || '').trim();
    if (il) venueCounts.set(il, (venueCounts.get(il) || 0) + 1);
  }
  const venueEntries = Array.from(venueCounts.entries()).sort((a, b) => b[1] - a[1]);

  const chartSpecs: StandardChartSpec[] = [
    {
      title: 'Step 3 · All ADKOTM Categories Breakdown',
      subtitle: `${totalSignals} signals across ${verified.length} Human-Verified interviews`,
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
    },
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
    },
  ];

  if (venueEntries.length > 0) {
    chartSpecs.push({
      title: 'M · Metadata — Fieldwork Venue Distribution [IL]',
      subtitle: `${venueEntries.length} fieldwork locations`,
      type: 'horizontalBar',
      labels: venueEntries.map(([v]) => v),
      datasets: [{ label: 'Participants', data: venueEntries.map(([, c]) => c), backgroundColor: '#7B8C84' }],
      xAxisTitle: 'Participants',
    });
  }

  return { verified, overviewRows, productRows, summaryRows, venueEntries, chartSpecs };
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Step 3 Word (.docx) & PDF Exporters
// ─────────────────────────────────────────────────────────────────────────────

export async function exportStep3DocxReport(records: InterviewRecord[]): Promise<void> {
  const { verified, overviewRows, productRows, summaryRows, chartSpecs } = collectStep3Bundle(records);
  const renderedCharts = await Promise.all(chartSpecs.map((spec) => safeRenderChartPng(spec)));

  const children: (Paragraph | Table)[] = [
    docxHeading('HaruPlate Malaysia · Step 3 ADKOTM Decode & Theme Report', HeadingLevel.HEADING_1),
    docxSubtitle(`Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews · Complete Step 3 Synthesis`),

    docxHeading('1. ADKOTM Category Breakdown'),
    docxTable(['Category', 'Dimension', 'Signals', 'Share', 'Coverage'], overviewRows),
  ];

  if (renderedCharts[0]) children.push(docxChartParagraph(renderedCharts[0].uint8));

  children.push(docxHeading('2. Gut Health Awareness & Cohort Insights'));
  if (renderedCharts[1]) children.push(docxChartParagraph(renderedCharts[1].uint8));

  children.push(
    docxHeading('3. Product Taxonomy (O · Objects) & Linked Brands [PP1]'),
    docxTable(['Product Category', 'Interviews', 'Linked Brands [PP1]'], productRows)
  );
  if (renderedCharts[2]) children.push(docxChartParagraph(renderedCharts[2].uint8));

  if (renderedCharts[3]) {
    children.push(docxHeading('4. Fieldwork Venue Distribution [IL]'));
    children.push(docxChartParagraph(renderedCharts[3].uint8));
  }

  children.push(
    docxHeading(`5. Verified Cross-Interview Summary Matrix (${verified.length})`),
    docxTable(['Participant', 'Segment', 'Residential [RL]', 'Venue [IL]', 'Awareness', 'Products [PP]'], summaryRows)
  );

  const doc = new Document({
    creator: 'HaruPlate Malaysia · Empathy Study',
    title: 'Step 3 ADKOTM Decode & Theme Report',
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `HaruPlate-Step3-Decode-Report-${dateStamp()}.docx`);
}

export async function exportStep3PdfReport(records: InterviewRecord[]): Promise<void> {
  const { verified, overviewRows, productRows, summaryRows, chartSpecs } = collectStep3Bundle(records);
  const renderedCharts = await Promise.all(chartSpecs.map((spec) => safeRenderChartPng(spec)));

  const { doc, y: startY } = createPdfDoc(
    'HaruPlate Malaysia · Step 3 Complete Report',
    'ADKOTM Decode, Theme Insights & Fieldwork Synthesis',
    `Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews`
  );

  let y = startY;
  y = pdfSectionTitle(doc, '1. ADKOTM Category Breakdown', y);
  y = pdfAddTable(doc, ['Cat', 'Dimension', 'Signals', 'Share', 'Coverage'], overviewRows, y);
  if (renderedCharts[0]) y = pdfAddChart(doc, renderedCharts[0].dataUrl, y);

  if (renderedCharts[1]) {
    y = pdfSectionTitle(doc, '2. Gut Health Awareness by Cohort', y);
    y = pdfAddChart(doc, renderedCharts[1].dataUrl, y);
  }

  y = pdfSectionTitle(doc, '3. Product Taxonomy (O · Objects) & Linked Brands [PP1]', y);
  y = pdfAddTable(doc, ['Product Category', 'Interviews', 'Linked Brands [PP1]'], productRows, y);
  if (renderedCharts[2]) y = pdfAddChart(doc, renderedCharts[2].dataUrl, y);

  if (renderedCharts[3]) {
    y = pdfSectionTitle(doc, '4. Fieldwork Venue Distribution [IL]', y);
    y = pdfAddChart(doc, renderedCharts[3].dataUrl, y);
  }

  y = pdfSectionTitle(doc, `5. Verified Summary Matrix (${verified.length})`, y);
  pdfAddTable(
    doc,
    ['Participant', 'Segment', 'RL', 'Venue [IL]', 'Awareness', 'Products [PP]'],
    summaryRows,
    y
  );

  doc.save(`HaruPlate-Step3-Decode-Report-${dateStamp()}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Step 4 Data & Chart Specs Builder
// ─────────────────────────────────────────────────────────────────────────────

function collectStep4Bundle(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
) {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);

  const roleGroups = groupVerifiedRecordsByDynamicRole(verified);
  const empathyProfiles = roleGroups.map((g) => {
    const prof = buildDynamicEmpathyProfile(g.records, 'ALL', 'ALL');
    return { ...prof, segmentLabel: g.roleLabel };
  });

  const formulaRows = formulas.map((f) => [
    `${f.name}${f.id === activeFormula.id ? ' (Active)' : ''}`,
    f.code,
    f.outputTiers.join(' / '),
    f.description,
  ]);

  const matrixRows = rows.map((r) => [
    stripRecordingExtension(r.record.fileName),
    resolveDynamicEntityLabel(r.record) || '—',
    r.signals.IL || '—',
    String(r.evaluation.score ?? '—'),
    r.tier || 'Insufficient',
    r.breakdownText || '—',
  ]);

  const chartSpecs: StandardChartSpec[] = [
    {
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
    {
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
    {
      title: 'Step 4 · Product Category Drivers (O · Objects)',
      subtitle: 'Verified interviews by product bucket',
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
  ];

  return { verified, formulaRows, matrixRows, empathyProfiles, chartSpecs };
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Step 4 Word (.docx) & PDF Exporters
// ─────────────────────────────────────────────────────────────────────────────

export async function exportStep4DocxReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Promise<void> {
  const { verified, formulaRows, matrixRows, empathyProfiles, chartSpecs } = collectStep4Bundle(
    records,
    formulas,
    activeFormula
  );
  const renderedCharts = await Promise.all(chartSpecs.map((spec) => safeRenderChartPng(spec)));

  const children: (Paragraph | Table)[] = [
    docxHeading(`HaruPlate Malaysia · Step 4 Cross-Analysis Report (${activeFormula.name})`, HeadingLevel.HEADING_1),
    docxSubtitle(`Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews · ${formulas.length} Scoring Models`),

    docxHeading('1. Tier Distribution & Category Drivers'),
  ];

  if (renderedCharts[0]) children.push(docxChartParagraph(renderedCharts[0].uint8));
  if (renderedCharts[1]) children.push(docxChartParagraph(renderedCharts[1].uint8));
  if (renderedCharts[2]) children.push(docxChartParagraph(renderedCharts[2].uint8));

  children.push(
    docxHeading('2. Cross-Analysis Scoring Formula Models'),
    docxTable(['Model', 'Dimensions', 'Tiers', 'Rationale'], formulaRows),
    docxHeading(`3. Decision Matrix (${matrixRows.length} Verified Interviews)`),
    docxTable(['Participant', 'Segment', 'Venue [IL]', 'Score', 'Tier', 'Breakdown'], matrixRows),
    docxHeading('4. Dynamic Empathy Maps & Awareness Behavior Trees')
  );

  for (const prof of empathyProfiles) {
    children.push(docxHeading(`${prof.segmentLabel} (${prof.recordCount} Verified)`));
    children.push(
      docxTable(
        ['Quadrant', 'Synthesized Insights'],
        [
          ['SAYS', prof.empathyMap.says.join(' • ') || 'No stated signals'],
          ['THINKS', prof.empathyMap.thinks.join(' • ') || 'No stated signals'],
          ['FEELS', prof.empathyMap.feels.join(' • ') || 'No stated signals'],
          ['DOES', prof.empathyMap.does.join(' • ') || 'No stated signals'],
          ['PAINS', prof.empathyMap.pains.join(' • ') || 'No stated signals'],
          ['GAINS', prof.empathyMap.gains.join(' • ') || 'No stated signals'],
        ]
      )
    );
    children.push(
      docxBullet(
        `With Awareness (${prof.awarenessTree.withAwarenessCount}): ${
          prof.awarenessTree.withAwarenessBranches
            .map((b) => `${b.label} (${b.count})${b.children?.length ? ` → ${b.children.map((c) => c.label).join(', ')}` : ''}`)
            .join('; ') || 'None recorded'
        }`
      ),
      docxBullet(
        `Without Awareness (${prof.awarenessTree.withoutAwarenessCount}): ${
          prof.awarenessTree.withoutAwarenessBranches
            .map((b) => `${b.label} (${b.count})${b.children?.length ? ` → ${b.children.map((c) => c.label).join(', ')}` : ''}`)
            .join('; ') || 'None recorded'
        }`
      )
    );
  }

  const doc = new Document({
    creator: 'HaruPlate Malaysia · Empathy Study',
    title: `Step 4 Cross-Analysis Report — ${activeFormula.name}`,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `HaruPlate-Step4-Cross-Analysis-Report-${dateStamp()}.docx`);
}

export async function exportStep4PdfReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula
): Promise<void> {
  const { verified, formulaRows, matrixRows, empathyProfiles, chartSpecs } = collectStep4Bundle(
    records,
    formulas,
    activeFormula
  );
  const renderedCharts = await Promise.all(chartSpecs.map((spec) => safeRenderChartPng(spec)));

  const { doc, y: startY } = createPdfDoc(
    'HaruPlate Malaysia · Step 4 Complete Report',
    `Cross-Analysis & Empathy Maps — ${activeFormula.name}`,
    `Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews · ${formulas.length} Models`
  );

  let y = startY;
  y = pdfSectionTitle(doc, '1. Tier Distribution & Category Drivers', y);
  if (renderedCharts[0]) y = pdfAddChart(doc, renderedCharts[0].dataUrl, y);
  if (renderedCharts[1]) y = pdfAddChart(doc, renderedCharts[1].dataUrl, y);
  if (renderedCharts[2]) y = pdfAddChart(doc, renderedCharts[2].dataUrl, y);

  y = pdfSectionTitle(doc, '2. Scoring Formula Models', y);
  y = pdfAddTable(doc, ['Model', 'Dimensions', 'Tiers', 'Rationale'], formulaRows, y);

  y = pdfSectionTitle(doc, `3. Decision Matrix (${matrixRows.length} Verified)`, y);
  y = pdfAddTable(doc, ['Participant', 'Segment', 'Venue [IL]', 'Score', 'Tier', 'Breakdown'], matrixRows, y);

  y = pdfSectionTitle(doc, '4. Dynamic Empathy Maps & Awareness Pathways', y);
  for (const prof of empathyProfiles) {
    y = pdfSectionTitle(doc, `${prof.segmentLabel} (${prof.recordCount} Verified)`, y);
    y = pdfAddTable(
      doc,
      ['Section', 'Synthesized Insights & Pathways'],
      [
        ['SAYS', prof.empathyMap.says.join(' • ') || 'No stated signals'],
        ['THINKS', prof.empathyMap.thinks.join(' • ') || 'No stated signals'],
        ['FEELS', prof.empathyMap.feels.join(' • ') || 'No stated signals'],
        ['DOES', prof.empathyMap.does.join(' • ') || 'No stated signals'],
        ['PAINS', prof.empathyMap.pains.join(' • ') || 'No stated signals'],
        ['GAINS', prof.empathyMap.gains.join(' • ') || 'No stated signals'],
        [
          `With Awareness (${prof.awarenessTree.withAwarenessCount})`,
          prof.awarenessTree.withAwarenessBranches
            .map((b) => `${b.label} (${b.count})${b.children?.length ? ` -> ${b.children.map((c) => c.label).join(', ')}` : ''}`)
            .join('; ') || 'None recorded',
        ],
        [
          `Without Awareness (${prof.awarenessTree.withoutAwarenessCount})`,
          prof.awarenessTree.withoutAwarenessBranches
            .map((b) => `${b.label} (${b.count})${b.children?.length ? ` -> ${b.children.map((c) => c.label).join(', ')}` : ''}`)
            .join('; ') || 'None recorded',
        ],
      ],
      y
    );
  }

  doc.save(`HaruPlate-Step4-Cross-Analysis-Report-${dateStamp()}.pdf`);
}
