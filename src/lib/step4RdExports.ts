import ExcelJS from 'exceljs';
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
import type {
  CrossAnalysisFormula,
  InterviewRecord,
  StatementPolarityMap,
} from '../types';
import { ADKOTM_COLORS } from './adkotmColors';
import {
  buildHaruplateRdReport,
  EMPTY_RD_SECTION_NOTICE,
  type EmpathyPersonaBreakdown,
  type FormulaAnalysisResult,
  type HaruplateRdReport,
  type PolarityBreakdownSlice,
  type RdActiveSlicersMeta,
  type RdAttributedQuote,
} from '../utils/rdReportBuilder';

export interface RenderedChartAssetForRd {
  uint8: Uint8Array;
  dataUrl: string;
  base64: string;
  width: number;
  height: number;
}

export interface RdStudioExportResult {
  report: HaruplateRdReport;
  downloadedFile: string;
  postedToStudio: boolean;
  studioEndpoint?: string;
  studioError?: string;
}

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

function formatTierSplit(analysis: FormulaAnalysisResult): string {
  const nonZero = analysis.tierDistribution.filter((t) => t.count > 0);
  if (nonZero.length === 0) return EMPTY_RD_SECTION_NOTICE;
  return nonZero.map((t) => `${t.tier}: ${t.count} (${t.pct}%)`).join(' · ');
}

function formatLiftDrivers(analysis: FormulaAnalysisResult): string {
  if (!analysis.topLiftDrivers || analysis.topLiftDrivers.length === 0) {
    return EMPTY_RD_SECTION_NOTICE;
  }
  return analysis.topLiftDrivers
    .map(
      (d) =>
        `${d.dimension} (${d.avgEarned}/${d.weight} pts · ${d.avgPctOfWeight}%${
          d.topSignalSummary ? `: ${d.topSignalSummary}` : ''
        })`
    )
    .join(' | ');
}

function resolveActiveFormulaAnalysis(report: HaruplateRdReport): FormulaAnalysisResult | null {
  return (
    report.allFormulaAnalyses.find((f) => f.formulaId === report.activeFormulaId) ||
    report.allFormulaAnalyses.find((f) => f.isActive) ||
    report.allFormulaAnalyses[0] ||
    null
  );
}

function resolveBenchmarkOtherFormulas(report: HaruplateRdReport): FormulaAnalysisResult[] {
  return report.allFormulaAnalyses.filter((f) => f.formulaId !== report.activeFormulaId);
}

function formatSlicerSummary(slicers: RdActiveSlicersMeta): string {
  const active: string[] = [];
  if (slicers.tier && slicers.tier !== 'ALL') active.push(`Tier=${slicers.tier}`);
  if (slicers.FR && slicers.FR !== 'ALL') active.push(`FR=${slicers.FR}`);
  if (slicers.IL && slicers.IL !== 'ALL') active.push(`IL=${slicers.IL}`);
  if (slicers.AW && slicers.AW !== 'ALL') active.push(`AW=${slicers.AW}`);
  if (slicers.PP && slicers.PP !== 'ALL') active.push(`PP=${slicers.PP}`);
  if (slicers.hideNulls) active.push('Hide Nulls');
  if (slicers.search && slicers.search.trim()) active.push(`Search="${slicers.search.trim()}"`);
  return active.length > 0 ? active.join(' · ') : 'All Verified Interviews (No Active Slicers)';
}

function formatScoreRange(fa: FormulaAnalysisResult): string {
  if (fa.avgScore === null) return '—';
  const minPart = fa.minScore !== null ? fa.minScore : '—';
  const maxPart = fa.maxScore !== null ? fa.maxScore : '—';
  return `${fa.avgScore} / 100 (Min ${minPart} · Max ${maxPart})`;
}

function formatPersonaBranches(branches: EmpathyPersonaBreakdown['withAwarenessBranches']): string {
  if (!branches || branches.length === 0) return 'None stated';
  return branches
    .map((b) => (b.brands.length > 0 ? `${b.label} (${b.count}): ${b.brands.slice(0, 3).join(', ')}` : `${b.label} (${b.count})`))
    .join('; ');
}

function formatDimensionLabel(dimension: string | undefined, label: string): string {
  const cleanLabel = String(label || '').trim();
  if (!dimension) return cleanLabel;
  const dim = dimension.trim().toUpperCase();
  // Prevent duplicate prefixes like "[O] O · Objects" or "[O] O. Object"
  if (new RegExp(`^(?:\\[${dim}\\]\\s*)?${dim}(?:\\s*[·.\\-:]|\\s+)`, 'i').test(cleanLabel)) {
    return cleanLabel.replace(/^\[[A-Z]\]\s*/i, '');
  }
  return `[${dim}] ${cleanLabel}`;
}

/**
 * Strips raw LaTeX delimiters/commands ($...$, \cdot, \times, etc.) and normalizes
 * non-WinAnsi Unicode glyphs so jsPDF helvetica renders crisp, clean plain text.
 */
export function sanitizePdfText(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let text = String(raw);
  // Strip LaTeX inline/display delimiters while keeping inner content
  text = text
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\n]+?)\$/g, '$1')
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1');
  // Replace common LaTeX operators, fractions & escapes with clean plain-text equivalents
  text = text
    .replace(/\\[dt]?frac\{([^{}]+)\}\{([^{}]+)\}/g, '$1/$2')
    .replace(/\s*\\cdot\b\s*/g, ' · ')
    .replace(/\s*\\times\b\s*/g, ' x ')
    .replace(/\s*\\pm\b\s*/g, ' +/- ')
    .replace(/\\ge\b|\\geq\b/g, '>=')
    .replace(/\\le\b|\\leq\b/g, '<=')
    .replace(/\s*(?:\\rightarrow|\\to)\b\s*/g, ' -> ')
    .replace(/\\%/g, '%')
    .replace(/\\&/g, '&')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\\textbf\{([^}]*)\}/g, '$1')
    .replace(/\\mathrm\{([^}]*)\}/g, '$1')
    .replace(/\bObject\s*\(0\)/g, 'Object (O)')
    .replace(/\[0\]\s*(O\.\s*Object)/g, '[O] $1');
  // Normalize non-WinAnsi Unicode characters to clean ASCII / WinAnsi-safe equivalents
  text = text
    .replace(/[—–]/g, '-')
    .replace(/[→⇒]/g, '->')
    .replace(/[•●▪]/g, '-')
    .replace(/…/g, '...')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/★/g, '*')
    .replace(/✓/g, 'Yes')
    .replace(/✕/g, 'No');
  // Clean up whitespace while preserving intentional newlines
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .trim();
}

function formatQuotesCell(quotes: RdAttributedQuote[], max = 2): string {
  if (!quotes || quotes.length === 0) return EMPTY_RD_SECTION_NOTICE;
  return quotes
    .slice(0, max)
    .map((q) => {
      const hh = q.householdContext ? ` · ${q.householdContext}` : '';
      return `"${q.quote}" — ${q.respondentId} (${q.participantRole}${hh})`;
    })
    .join('\n');
}

function resolveRdStudioImportUrl(): string {
  try {
    const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env;
    return String(
      env?.NEXT_PUBLIC_RD_STUDIO_IMPORT_URL || env?.VITE_RD_STUDIO_IMPORT_URL || ''
    ).trim();
  } catch {
    return '';
  }
}

/**
 * Primary R&D Export (`Send to R&D Studio` / `R&D Bridge (.json)`):
 * - Compiles canonical `HaruplateRdReport` (`schemaVersion: "haruplate-rd-v1"`).
 * - Downloads `haruplate-rd-study.json`.
 * - If `NEXT_PUBLIC_RD_STUDIO_IMPORT_URL` is configured, also POSTs the payload directly to R&D Studio.
 */
export async function exportStep4RdStudioJson(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap,
  activeSlicers?: Partial<RdActiveSlicersMeta> | null
): Promise<RdStudioExportResult> {
  const report = buildHaruplateRdReport({
    records,
    formulas,
    activeFormula,
    polarityMap,
    activeSlicers,
  });

  const downloadedFile = 'haruplate-rd-study.json';
  const jsonBlob = new Blob([JSON.stringify(report, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  triggerBlobDownload(jsonBlob, downloadedFile);

  const studioUrl = resolveRdStudioImportUrl();
  if (!studioUrl) {
    return { report, downloadedFile, postedToStudio: false };
  }

  try {
    const resp = await fetch(studioUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} from R&D Studio import endpoint`);
    }
    return {
      report,
      downloadedFile,
      postedToStudio: true,
      studioEndpoint: studioUrl,
    };
  } catch (err: any) {
    console.warn('[Send to R&D Studio] Remote POST failed (local JSON still downloaded):', err);
    return {
      report,
      downloadedFile,
      postedToStudio: false,
      studioEndpoint: studioUrl,
      studioError: err?.message || 'Remote R&D Studio endpoint unreachable',
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. Canonical 3-Sheet Excel Workbook (.xlsx)
//    Sheet 1: R&D Product Brief (6 Canonical Sections)
//    Sheet 2: Polarity & ADKOTM Matrix
//    Sheet 3: Coded Statements
// ─────────────────────────────────────────────────────────────────────────────

function styleHeaderRow(row: ExcelJS.Row): void {
  row.font = { bold: true, size: 11, color: { argb: 'FF1E293B' }, name: 'Calibri' };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF1FA' } };
  row.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
  row.height = 24;
  row.eachCell((cell) => {
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } } };
  });
}

function styleBannerRow(row: ExcelJS.Row, accentArgb = 'FF528BCA'): void {
  row.font = { bold: true, size: 12, color: { argb: 'FFFFFFFF' }, name: 'Calibri' };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: accentArgb } };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 25;
}

function styleSectionDividerRow(row: ExcelJS.Row, fillArgb = 'FFF2F5F3'): void {
  row.font = { bold: true, size: 11, color: { argb: 'FF234B78' }, name: 'Calibri' };
  row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
  row.alignment = { vertical: 'middle', horizontal: 'left' };
  row.height = 22;
}

function computeDynamicExcelRowHeight(row: ExcelJS.Row): number {
  const cols = row.worksheet?.columns || [];
  let maxVisualLines = 1;

  row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    const rawVal = cell.value;
    if (rawVal === null || rawVal === undefined) return;
    const text =
      typeof rawVal === 'string' || typeof rawVal === 'number'
        ? String(rawVal)
        : typeof rawVal === 'object' && 'richText' in rawVal && Array.isArray((rawVal as any).richText)
        ? (rawVal as any).richText.map((r: any) => r.text || '').join('')
        : String(rawVal);

    const colWidth = Number(cols[colNumber - 1]?.width) || 22;
    const charsPerLine = Math.max(10, Math.floor(colWidth * 0.88));
    const segments = text.split(/\r?\n/);
    let lines = 0;
    for (const seg of segments) {
      const len = seg.trim().length;
      lines += Math.max(1, Math.ceil(len / charsPerLine));
    }
    if (lines > maxVisualLines) maxVisualLines = lines;
  });

  return Math.min(300, Math.max(22, maxVisualLines * 15.5 + 8));
}

function styleDataRow(row: ExcelJS.Row): void {
  row.font = { size: 10.5, color: { argb: 'FF1E293B' }, name: 'Calibri' };
  row.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
  row.eachCell({ includeEmpty: true }, (cell) => {
    cell.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
  });
  row.height = computeDynamicExcelRowHeight(row);
}

export async function exportStep4RdSheetsWorkbook(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap,
  standardCharts: Array<RenderedChartAssetForRd | null> = [],
  activeSlicers?: Partial<RdActiveSlicersMeta> | null
): Promise<void> {
  const report = buildHaruplateRdReport({ records, formulas, activeFormula, polarityMap, activeSlicers });
  const workbook = new ExcelJS.Workbook();
  workbook.creator = report.organization;
  workbook.created = new Date();

  // ── Sheet 1: R&D Product Brief (6 Canonical Sections) ───────────────────────
  const wsBrief = workbook.addWorksheet('R&D Product Brief');
  wsBrief.columns = [
    { width: 26 },
    { width: 34 },
    { width: 24 },
    { width: 20 },
    { width: 26 },
    { width: 60 },
  ];
  wsBrief.views = [{ state: 'frozen', ySplit: 2 }];

  const banner = wsBrief.addRow([
    `${report.organization} · R&D Product Development Brief (${report.schemaVersion})`,
    '',
    '',
    '',
    '',
    `${report.studySummary.verifiedInterviews} Verified Interviews · ${report.studySummary.totalVerifiedStatements} Statements`,
  ]);
  styleBannerRow(banner, 'FF528BCA');
  wsBrief.mergeCells('A1:E1');

  styleHeaderRow(
    wsBrief.addRow([
      'R&D Section',
      'Signal / Specification',
      'Polarity / Target',
      'Mentions / Reach',
      'Participant Role(s)',
      'Verified Verbatim Evidence',
    ])
  );

  // Section 1: Parent Pain Points
  const s1Row = wsBrief.addRow([report.parentPainPoints.title, '', '', '', '', '']);
  styleSectionDividerRow(s1Row, 'FFFBECEB');
  wsBrief.mergeCells(s1Row.number, 1, s1Row.number, 6);
  if (report.parentPainPoints.items.length === 0) {
    styleDataRow(wsBrief.addRow(['1. Parent Pain Points', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    for (const item of report.parentPainPoints.items) {
      styleDataRow(
        wsBrief.addRow([
          '1. Parent Pain Points',
          item.painTheme,
          'Negative / Pain',
          `${item.frequency} mentions (${item.interviewReach} interviews)`,
          item.participantRoles.join(', ') || 'Unspecified Role',
          formatQuotesCell(item.quotes),
        ])
      );
    }
  }

  // Section 2: Ingredient Guardrails
  const s2Row = wsBrief.addRow([report.ingredientGuardrails.title, '', '', '', '', '']);
  styleSectionDividerRow(s2Row, 'FFE8F6F2');
  wsBrief.mergeCells(s2Row.number, 1, s2Row.number, 6);
  if (report.ingredientGuardrails.emptyNotice) {
    styleDataRow(wsBrief.addRow(['2. Ingredient Guardrails', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    for (const item of report.ingredientGuardrails.mustHave) {
      styleDataRow(
        wsBrief.addRow([
          '2. Ingredient Guardrails',
          `${item.constraint} [${item.category}]`,
          'Must-Have (+)',
          `${item.mentions} mentions`,
          item.participantRoles.join(', ') || 'Unspecified',
          formatQuotesCell(item.quotes),
        ])
      );
    }
    for (const item of report.ingredientGuardrails.mustAvoid) {
      styleDataRow(
        wsBrief.addRow([
          '2. Ingredient Guardrails',
          `${item.constraint} [${item.category}]`,
          'Must-Avoid (-)',
          `${item.mentions} mentions`,
          item.participantRoles.join(', ') || 'Unspecified',
          formatQuotesCell(item.quotes),
        ])
      );
    }
  }

  // Section 3: Sensory & Flavour Cues
  const s3Row = wsBrief.addRow([report.sensoryAndFlavourCues.title, '', '', '', '', '']);
  styleSectionDividerRow(s3Row, 'FFFDF7E2');
  wsBrief.mergeCells(s3Row.number, 1, s3Row.number, 6);
  if (report.sensoryAndFlavourCues.emptyNotice) {
    styleDataRow(wsBrief.addRow(['3. Sensory & Flavour Cues', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    for (const axis of report.sensoryAndFlavourCues.radarDimensions) {
      const total = axis.likedCount + axis.dislikedCount + axis.neutralCount;
      styleDataRow(
        wsBrief.addRow([
          '3. Sensory Radar',
          axis.dimension,
          `${axis.netPreference} (+${axis.likedCount} / -${axis.dislikedCount} / =${axis.neutralCount})`,
          `${total} mentions`,
          Array.from(new Set(axis.quotes.map((q) => q.participantRole))).join(', ') || '—',
          total > 0 ? formatQuotesCell(axis.quotes) : EMPTY_RD_SECTION_NOTICE,
        ])
      );
    }
    for (const cue of report.sensoryAndFlavourCues.textureAndAromaCues) {
      styleDataRow(
        wsBrief.addRow([
          '3. Texture & Aroma',
          cue.cue,
          cue.preference,
          `${cue.mentions} mentions`,
          Array.from(new Set(cue.quotes.map((q) => q.participantRole))).join(', ') || '—',
          formatQuotesCell(cue.quotes),
        ])
      );
    }
  }

  // Section 4: Format & Occasion Signals
  const s4Row = wsBrief.addRow([report.formatAndOccasionSignals.title, '', '', '', '', '']);
  styleSectionDividerRow(s4Row, 'FFEAF1FA');
  wsBrief.mergeCells(s4Row.number, 1, s4Row.number, 6);
  if (report.formatAndOccasionSignals.emptyNotice) {
    styleDataRow(wsBrief.addRow(['4. Format & Occasion', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    for (const recFmt of report.formatAndOccasionSignals.recommendedFormats) {
      styleDataRow(
        wsBrief.addRow([
          '4. Format Recommendation',
          recFmt.format,
          `Fit: ${recFmt.fitScore}`,
          `${recFmt.supportingMentions} signals`,
          'All Verified Cohorts',
          recFmt.rationale,
        ])
      );
    }
    for (const cad of report.formatAndOccasionSignals.consumptionCadence) {
      styleDataRow(
        wsBrief.addRow([
          '4. Consumption Cadence (T)',
          cad.cadence,
          'Timing Context',
          `${cad.mentions} mentions`,
          Array.from(new Set(cad.quotes.map((q) => q.participantRole))).join(', ') || '—',
          formatQuotesCell(cad.quotes),
        ])
      );
    }
  }

  // Section 5: Storage & Shelf-Life Context
  const s5Row = wsBrief.addRow([report.storageAndShelfLifeContext.title, '', '', '', '', '']);
  styleSectionDividerRow(s5Row, 'FFE8F6F2');
  wsBrief.mergeCells(s5Row.number, 1, s5Row.number, 6);
  if (report.storageAndShelfLifeContext.emptyNotice) {
    styleDataRow(wsBrief.addRow(['5. Storage & Shelf-Life', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    styleDataRow(
      wsBrief.addRow([
        '5. Shelf-Life Target',
        `${report.storageAndShelfLifeContext.dominantChannelMode} (${report.storageAndShelfLifeContext.recommendedShelfLifeMonths ?? '—'} months)`,
        `Ambient: ${report.storageAndShelfLifeContext.ambientSignals} | Chilled: ${report.storageAndShelfLifeContext.chilledSignals}`,
        `${report.storageAndShelfLifeContext.venueBreakdown.length} venues`,
        report.storageAndShelfLifeContext.venueBreakdown.map((v) => `${v.venue} (${v.interviews})`).slice(0, 4).join(', ') || '—',
        report.storageAndShelfLifeContext.recommendedFillingMethod,
      ])
    );
    for (const sb of report.storageAndShelfLifeContext.storageBehaviors) {
      styleDataRow(
        wsBrief.addRow([
          '5. Storage Behavior',
          sb.behavior,
          sb.mode,
          `${sb.mentions} mentions`,
          Array.from(new Set(sb.quotes.map((q) => q.participantRole))).join(', ') || '—',
          formatQuotesCell(sb.quotes),
        ])
      );
    }
  }

  // Section 6: Target Price Tier
  const s6Row = wsBrief.addRow([report.targetPriceTier.title, '', '', '', '', '']);
  styleSectionDividerRow(s6Row, 'FFEEF0FC');
  wsBrief.mergeCells(s6Row.number, 1, s6Row.number, 6);
  if (report.targetPriceTier.emptyNotice) {
    styleDataRow(wsBrief.addRow(['6. Target Price Tier', EMPTY_RD_SECTION_NOTICE, '—', '0', '—', '—']));
  } else {
    const tierSummary = report.targetPriceTier.spendingPowerTiers
      .map((t) => `${t.tier}: ${t.count} (${t.pct}%)`)
      .join(' · ');
    styleDataRow(
      wsBrief.addRow([
        '6. Spending Power Tier',
        report.targetPriceTier.recommendedTargetTier,
        `Avg Score: ${report.targetPriceTier.spendingPowerAvgScore ?? '—'} / 100`,
        tierSummary,
        report.targetPriceTier.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio,
        report.targetPriceTier.cogsGuidance,
      ])
    );
  }

  // ── Sheet 2: Polarity Breakdowns (Role, Household, ADKOTM, Sub-Codes, Venue, Product) ─
  const wsPolarity = workbook.addWorksheet('Polarity Breakdowns');
  wsPolarity.columns = [
    { width: 34 },
    { width: 14 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 16 },
    { width: 14 },
    { width: 34 },
  ];
  wsPolarity.views = [{ state: 'frozen', ySplit: 2 }];

  const mBanner = wsPolarity.addRow([
    `${report.organization} · Step 4 Sentiment & Polarity Breakdowns (${formatSlicerSummary(report.activeSlicers)})`,
    '',
    '',
    '',
    '',
    '',
    '',
    `${report.studySummary.totalVerifiedStatements} Statements`,
  ]);
  styleBannerRow(mBanner, 'FF4FA896');
  wsPolarity.mergeCells('A1:G1');

  const pol = report.step4Breakdowns.sentimentAndPolarity;
  const ov = pol.overall;

  styleHeaderRow(
    wsPolarity.addRow([
      'Overall Sentiment Split',
      'Statements',
      'Verified Interviews',
      'Positive (+)',
      'Neutral (=)',
      'Negative (-)',
      'Net Score',
      'Notes',
    ])
  );
  styleDataRow(
    wsPolarity.addRow([
      'All Verified ADKOTM Statements',
      ov.totalStatements,
      report.studySummary.verifiedInterviews,
      `${ov.positiveCount} (${ov.positivePct}%)`,
      `${ov.neutralCount} (${ov.neutralPct}%)`,
      `${ov.negativeCount} (${ov.negativePct}%)`,
      `${ov.netScore >= 0 ? '+' : ''}${ov.netScore}%`,
      formatSlicerSummary(report.activeSlicers),
    ])
  );

  const appendPolaritySection = (
    title: string,
    rows: PolarityBreakdownSlice[],
    noteHeader = 'Context / Driver'
  ) => {
    wsPolarity.addRow([]);
    const divRow = wsPolarity.addRow([title, '', '', '', '', '', '', '']);
    styleSectionDividerRow(divRow, 'FFF2F5F3');
    wsPolarity.mergeCells(divRow.number, 1, divRow.number, 8);
    styleHeaderRow(
      wsPolarity.addRow([
        title,
        'Statements',
        'Interviews',
        'Positive (+)',
        'Neutral (=)',
        'Negative (-)',
        'Net Score',
        noteHeader,
      ])
    );
    if (rows.length === 0) {
      styleDataRow(wsPolarity.addRow([EMPTY_RD_SECTION_NOTICE, 0, 0, '0 (0%)', '0 (0%)', '0 (0%)', '0%', '—']));
      return;
    }
    for (const r of rows) {
      styleDataRow(
        wsPolarity.addRow([
          formatDimensionLabel(r.dimension, r.label),
          r.statements,
          `${r.interviewCount}/${r.totalInterviews}`,
          `${r.positiveCount} (${r.positivePct}%)`,
          `${r.neutralCount} (${r.neutralPct}%)`,
          `${r.negativeCount} (${r.negativePct}%)`,
          `${r.netScore >= 0 ? '+' : ''}${r.netScore}%`,
          r.subLabel || r.topDriverNote || '—',
        ])
      );
    }
  };

  appendPolaritySection('By Participant Role [FR]', pol.byParticipantRole, 'Household Summary');
  appendPolaritySection('By Household Context', pol.byHouseholdContext, 'Scope');
  appendPolaritySection('By ADKOTM Category (O · A · K · D · T · M)', pol.byAdkotmCategory, 'Top Driver');
  appendPolaritySection('By ADKOTM Sub-Codes', pol.bySubCode.slice(0, 40), 'Dimension');
  appendPolaritySection('By Retail Venue [IL]', pol.byVenue, 'Field Venue');
  appendPolaritySection('By Product / Brand Tag [PP / PP1]', pol.byProductBrand.slice(0, 30), 'Top Driver');

  let chartCursor = wsPolarity.rowCount + 2;
  for (const chart of standardCharts) {
    if (!chart) continue;
    const imgId = workbook.addImage({ base64: chart.base64, extension: 'png' });
    wsPolarity.addImage(imgId, {
      tl: { col: 0, row: chartCursor },
      ext: { width: 560, height: 315 },
    });
    chartCursor += 18;
  }

  // ── Sheet 3: Cross-Analysis & Tiers (All Formulas Summary + Comparison Matrix) ─
  const wsCross = workbook.addWorksheet('Cross-Analysis & Tiers');
  const allAnalyses = report.allFormulaAnalyses;
  const totalColCount = Math.max(8, 4 + allAnalyses.length * 2);
  wsCross.columns = [
    { width: 30 },
    { width: 22 },
    { width: 26 },
    { width: 24 },
    ...Array.from({ length: totalColCount - 4 }, (_, idx) => ({
      width: idx === 2 ? 44 : idx % 2 === 0 ? 22 : 24,
    })),
  ];
  wsCross.views = [{ state: 'frozen', ySplit: 3 }];

  const fcBannerValues = new Array<string>(totalColCount).fill('');
  fcBannerValues[0] = `${report.organization} · Cross-Analysis & Tiers (${allAnalyses.length} Formulas · Active: ${report.studySummary.activeFormulaName})`;
  fcBannerValues[totalColCount - 1] = `${report.studySummary.verifiedInterviews} Verified`;
  const fcBanner = wsCross.addRow(fcBannerValues);
  styleBannerRow(fcBanner, 'FF528BCA');
  wsCross.mergeCells(1, 1, 1, totalColCount - 1);

  const slicerDiv = wsCross.addRow([`Active Slicers: ${formatSlicerSummary(report.activeSlicers)}`, ...new Array<string>(totalColCount - 1).fill('')]);
  styleSectionDividerRow(slicerDiv, 'FFF2F5F3');
  wsCross.mergeCells(slicerDiv.number, 1, slicerDiv.number, totalColCount);

  // Table A: All Formulas Benchmark Summary (Avg / Min / Max, Tiers incl. Null, ADKOTM Lift Drivers)
  styleHeaderRow(
    wsCross.addRow([
      'Formula Model',
      'Code & Type',
      'Avg / Min / Max',
      'Dominant Tier',
      'Scored / Null',
      'Tier Distribution (incl. Null)',
      'ADKOTM Lift Contributions',
      'Description',
    ])
  );
  for (const fa of allAnalyses) {
    styleDataRow(
      wsCross.addRow([
        `${fa.formulaName}${fa.isActive ? ' ★ (Active)' : ''}`,
        `${fa.formulaCode} · ${fa.isCustom ? 'Custom' : 'Built-In'}`,
        formatScoreRange(fa),
        fa.dominantTier,
        `${fa.scoredCount} scored / ${fa.nullCount} null`,
        formatTierSplit(fa),
        formatLiftDrivers(fa),
        fa.description,
      ])
    );
  }

  // Table B: Per-Interview Formula Comparison Matrix
  wsCross.addRow([]);
  const matrixDiv = wsCross.addRow(['Per-Interview Formula Comparison Matrix (All Built-In + Custom Formulas)', ...new Array<string>(totalColCount - 1).fill('')]);
  styleSectionDividerRow(matrixDiv, 'FFEAF1FA');
  wsCross.mergeCells(matrixDiv.number, 1, matrixDiv.number, totalColCount);

  const fcHeader = [
    'Respondent',
    'Participant Role',
    'Household Context',
    'Venue [IL]',
    ...allAnalyses.flatMap((fa) => {
      const activeTag = fa.isActive ? ' ★' : '';
      return [`${fa.formulaName}${activeTag} Score`, `${fa.formulaName}${activeTag} Tier`];
    }),
  ];
  styleHeaderRow(wsCross.addRow(fcHeader));

  const baseInterviews = allAnalyses[0]?.interviewScores || [];
  if (baseInterviews.length === 0) {
    const emptyRow = new Array<string>(fcHeader.length).fill('—');
    emptyRow[0] = EMPTY_RD_SECTION_NOTICE;
    styleDataRow(wsCross.addRow(emptyRow));
  } else {
    const scoreLookups = allAnalyses.map((fa) => {
      const m = new Map<string, (typeof fa.interviewScores)[number]>();
      for (const row of fa.interviewScores) m.set(row.recordId, row);
      return m;
    });

    for (const baseRow of baseInterviews) {
      const rowValues: (string | number)[] = [
        baseRow.respondentId,
        baseRow.participantRole,
        baseRow.householdContext || 'Unspecified',
        baseRow.venue || 'Unstated',
      ];
      scoreLookups.forEach((lookup) => {
        const match = lookup.get(baseRow.recordId);
        rowValues.push(
          match && match.score !== null ? `${match.score} / 100` : '—',
          match?.tier || 'Null'
        );
      });
      styleDataRow(wsCross.addRow(rowValues));
    }

    wsCross.addRow([]);
    const summaryRowValues: string[] = [
      'Cohort Benchmark Summary',
      `${baseInterviews.length} Verified Interviews`,
      'All Roles',
      `Active: ${report.studySummary.activeFormulaName}`,
      ...allAnalyses.flatMap((fa) => [
        fa.avgScore !== null ? `Avg ${fa.avgScore} (${fa.minScore ?? '—'}–${fa.maxScore ?? '—'})` : '—',
        `Top: ${fa.dominantTier}`,
      ]),
    ];
    const summaryRow = wsCross.addRow(summaryRowValues);
    styleSectionDividerRow(summaryRow, 'FFEAF1FA');
  }

  // ── Sheet 4: Empathy & Role Summary (Persona + Awareness Tree) ──────────────
  const wsEmpathy = workbook.addWorksheet('Empathy & Role Summary');
  wsEmpathy.columns = [
    { width: 22 },
    { width: 28 },
    { width: 16 },
    { width: 24 },
    { width: 36 },
    { width: 36 },
    { width: 44 },
    { width: 48 },
  ];
  wsEmpathy.views = [{ state: 'frozen', ySplit: 2 }];

  const emBanner = wsEmpathy.addRow([
    `${report.organization} · Empathy Map & Awareness Tree by Persona (Verified Statements Only)`,
    '',
    '',
    '',
    '',
    '',
    '',
    `${report.step4Breakdowns.empathyMapAndAwareness.totalPersonas} Personas`,
  ]);
  styleBannerRow(emBanner, 'FF7C8CE0');
  wsEmpathy.mergeCells('A1:G1');

  styleHeaderRow(
    wsEmpathy.addRow([
      'Participant Role',
      'Household Contexts',
      'Verified Interviews',
      'Gut Awareness Split',
      'With Awareness (Habit / Product Branches)',
      'Without Awareness (Habit / Product Branches)',
      'Empathy Map · PAINS & GAINS',
      'Empathy Map · SAYS / THINKS / FEELS / DOES',
    ])
  );

  const empathyPersonas = report.step4Breakdowns.empathyMapAndAwareness.personas;
  if (empathyPersonas.length === 0) {
    styleDataRow(wsEmpathy.addRow([EMPTY_RD_SECTION_NOTICE, '—', 0, '—', '—', '—', '—', '—']));
  } else {
    for (const p of empathyPersonas) {
      const painsGains = [
        `PAINS: ${p.empathyMap.pains.join(' • ') || 'None stated'}`,
        `GAINS: ${p.empathyMap.gains.join(' • ') || 'None stated'}`,
      ].join('\n');
      const quadrants = [
        `SAYS: ${p.empathyMap.says.slice(0, 3).join(' • ') || 'None stated'}`,
        `THINKS: ${p.empathyMap.thinks.slice(0, 3).join(' • ') || 'None stated'}`,
        `FEELS: ${p.empathyMap.feels.slice(0, 3).join(' • ') || 'None stated'}`,
        `DOES: ${p.empathyMap.does.slice(0, 3).join(' • ') || 'None stated'}`,
      ].join('\n');
      styleDataRow(
        wsEmpathy.addRow([
          p.participantRole,
          p.householdContexts.join('; ') || 'Unspecified',
          p.interviewCount,
          `${p.awarenessRatePct}% Aware (${p.withAwarenessCount} with / ${p.withoutAwarenessCount} without)`,
          formatPersonaBranches(p.withAwarenessBranches),
          formatPersonaBranches(p.withoutAwarenessBranches),
          painsGains,
          quadrants,
        ])
      );
    }
  }

  // ── Sheet 5: Coded Statements ───────────────────────────────────────────────
  const wsStatements = workbook.addWorksheet('Coded Statements');
  wsStatements.columns = [
    { width: 28 },
    { width: 20 },
    { width: 24 },
    { width: 56 },
    { width: 22 },
    { width: 28 },
    { width: 15 },
  ];
  wsStatements.views = [{ state: 'frozen', ySplit: 2 }];

  const stBanner = wsStatements.addRow([
    `${report.organization} · Traceable Verified Coded Statements`,
    '',
    '',
    '',
    '',
    '',
    `${report.traceableStatements.length} Statements`,
  ]);
  styleBannerRow(stBanner, 'FF528BCA');
  wsStatements.mergeCells('A1:F1');

  styleHeaderRow(
    wsStatements.addRow([
      'Respondent',
      'Participant Role',
      'Household Context',
      'Extracted Statement',
      'Code 01 ADKOTM',
      'Sub-Code',
      'Polarity',
    ])
  );

  if (report.traceableStatements.length === 0) {
    styleDataRow(wsStatements.addRow(['—', '—', '—', EMPTY_RD_SECTION_NOTICE, '—', '—', '—']));
  } else {
    for (const stmt of report.traceableStatements) {
      styleDataRow(
        wsStatements.addRow([
          stmt.respondentId,
          stmt.participantRole,
          stmt.householdContext || 'Unspecified',
          stmt.quote,
          `${stmt.adkotmCode} · ${ADKOTM_COLORS[stmt.adkotmCode].name}`,
          stmt.subCode,
          stmt.polarity,
        ])
      );
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, `HaruPlate-RD-Product-Brief-${dateStamp()}.xlsx`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Canonical 6-Section Word Report (.docx)
// ─────────────────────────────────────────────────────────────────────────────

function docxHeading(
  text: string,
  level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2 | typeof HeadingLevel.HEADING_3 = HeadingLevel.HEADING_2
): Paragraph {
  const size = level === HeadingLevel.HEADING_1 ? 32 : level === HeadingLevel.HEADING_2 ? 24 : 20;
  const color = level === HeadingLevel.HEADING_1 ? '1E293B' : level === HeadingLevel.HEADING_2 ? '234B78' : '356399';
  return new Paragraph({
    heading: level,
    spacing: { before: 240, after: 100 },
    children: [new TextRun({ text, bold: true, color, size, font: 'Calibri' })],
  });
}

function docxMuted(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 120 },
    children: [new TextRun({ text, color: '64748B', size: 19, font: 'Calibri' })],
  });
}

function docxImageParagraph(asset: RenderedChartAssetForRd, maxWidth = 560): Paragraph {
  const height = Math.round((asset.height / asset.width) * maxWidth);
  return new Paragraph({
    spacing: { before: 100, after: 160 },
    children: [
      new ImageRun({
        type: 'png',
        data: asset.uint8,
        transformation: { width: Math.round(maxWidth), height: Math.max(180, height) },
      }),
    ],
  });
}

function docxTable(headers: string[], rows: string[][]): Table {
  const borders = {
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
          borders,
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
              borders,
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

export async function exportStep4RdDocxReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap,
  standardCharts: Array<RenderedChartAssetForRd | null> = [],
  activeSlicers?: Partial<RdActiveSlicersMeta> | null
): Promise<void> {
  const report = buildHaruplateRdReport({ records, formulas, activeFormula, polarityMap, activeSlicers });
  const ov = report.studySummary.overallPolarity;

  const children: (Paragraph | Table)[] = [
    docxHeading('HaruPlate Malaysia (Pealet Sdn. Bhd.) · R&D Product Development Report', HeadingLevel.HEADING_1),
    docxMuted(
      `Schema: ${report.schemaVersion} · Generated ${dateStamp()} · ${report.studySummary.verifiedInterviews} Human-Verified Interviews · ${report.studySummary.totalVerifiedStatements} Verified Statements · Polarity: ${ov.positivePct}% Positive / ${ov.neutralPct}% Neutral / ${ov.negativePct}% Negative · Scope: ${formatSlicerSummary(report.activeSlicers)}`
    ),
  ];

  // Section 1: Parent Pain Points
  children.push(docxHeading(report.parentPainPoints.title));
  if (report.parentPainPoints.emptyNotice) {
    children.push(docxMuted(report.parentPainPoints.emptyNotice));
  } else {
    children.push(
      docxTable(
        ['Pain Theme', 'Frequency', 'Participant Role & Household', 'Verified Quotes'],
        report.parentPainPoints.items.map((item) => [
          item.painTheme,
          `${item.frequency} (${item.interviewReach} interviews)`,
          [item.participantRoles.join(', '), item.householdContexts.slice(0, 2).join('; ')].filter(Boolean).join(' · '),
          formatQuotesCell(item.quotes),
        ])
      )
    );
  }

  // Section 2: Ingredient Guardrails
  children.push(docxHeading(report.ingredientGuardrails.title));
  if (report.ingredientGuardrails.emptyNotice) {
    children.push(docxMuted(report.ingredientGuardrails.emptyNotice));
  } else {
    const guardrailRows = [
      ...report.ingredientGuardrails.mustHave.map((g) => [
        'Must-Have (+)',
        g.constraint,
        g.category,
        `${g.mentions} (${g.participantRoles.join(', ')})`,
        formatQuotesCell(g.quotes),
      ]),
      ...report.ingredientGuardrails.mustAvoid.map((g) => [
        'Must-Avoid (-)',
        g.constraint,
        g.category,
        `${g.mentions} (${g.participantRoles.join(', ')})`,
        formatQuotesCell(g.quotes),
      ]),
    ];
    children.push(
      docxTable(['Guardrail', 'Ingredient / Nutrition Constraint', 'Category', 'Mentions & Roles', 'Verified Quotes'], guardrailRows)
    );
  }

  // Section 3: Sensory & Flavour Cues
  children.push(docxHeading(report.sensoryAndFlavourCues.title));
  if (report.sensoryAndFlavourCues.emptyNotice) {
    children.push(docxMuted(report.sensoryAndFlavourCues.emptyNotice));
  } else {
    children.push(
      docxTable(
        ['Sensory Radar Axis', 'Liked (+)', 'Disliked (-)', 'Net Preference', 'Supporting Verified Quotes'],
        report.sensoryAndFlavourCues.radarDimensions.map((r) => [
          r.dimension,
          String(r.likedCount),
          String(r.dislikedCount),
          r.netPreference,
          r.quotes.length > 0 ? formatQuotesCell(r.quotes) : EMPTY_RD_SECTION_NOTICE,
        ])
      )
    );
    if (report.sensoryAndFlavourCues.textureAndAromaCues.length > 0) {
      children.push(
        docxHeading('Texture & Aroma Signals', HeadingLevel.HEADING_3),
        docxTable(
          ['Texture / Aroma Cue', 'Preference', 'Mentions', 'Verified Quotes'],
          report.sensoryAndFlavourCues.textureAndAromaCues.map((t) => [
            t.cue,
            t.preference,
            String(t.mentions),
            formatQuotesCell(t.quotes),
          ])
        )
      );
    }
  }

  // Section 4: Format & Occasion Signals
  children.push(docxHeading(report.formatAndOccasionSignals.title));
  if (report.formatAndOccasionSignals.emptyNotice) {
    children.push(docxMuted(report.formatAndOccasionSignals.emptyNotice));
  } else {
    children.push(
      docxTable(
        ['Target Format', 'Fit Score', 'Mention Count', 'R&D Rationale'],
        report.formatAndOccasionSignals.recommendedFormats.map((f) => [
          f.format,
          f.fitScore,
          String(f.supportingMentions),
          f.rationale,
        ])
      )
    );
    if (report.formatAndOccasionSignals.consumptionCadence.length > 0) {
      children.push(
        docxHeading('Consumption Frequency & Occasions (T)', HeadingLevel.HEADING_3),
        docxTable(
          ['Cadence', 'Mentions', 'Verified Quotes'],
          report.formatAndOccasionSignals.consumptionCadence.map((c) => [
            c.cadence,
            String(c.mentions),
            formatQuotesCell(c.quotes),
          ])
        )
      );
    }
  }

  // Section 5: Storage & Shelf-Life Context
  children.push(docxHeading(report.storageAndShelfLifeContext.title));
  if (report.storageAndShelfLifeContext.emptyNotice) {
    children.push(docxMuted(report.storageAndShelfLifeContext.emptyNotice));
  } else {
    const st = report.storageAndShelfLifeContext;
    children.push(
      docxMuted(
        `Dominant Mode: ${st.dominantChannelMode} · Ambient Signals: ${st.ambientSignals} · Chilled Signals: ${st.chilledSignals} · Recommended Shelf-Life Target: ${st.recommendedShelfLifeMonths ?? '—'} months`
      ),
      docxTable(
        ['Specification', 'Recommended R&D Guidance'],
        [
          ['Filling & Packaging Method', st.recommendedFillingMethod],
          [
            'Retail Venues [IL]',
            st.venueBreakdown.map((v) => `${v.venue} (${v.interviews} interviews · ${v.channelType})`).join('; ') || EMPTY_RD_SECTION_NOTICE,
          ],
          ...st.storageBehaviors.map((sb) => [
            `${sb.behavior} (${sb.mode}, ${sb.mentions} mentions)`,
            formatQuotesCell(sb.quotes),
          ]),
        ]
      )
    );
  }

  // Section 6: Target Price Tier + Active Formula Full Breakdown
  children.push(docxHeading(report.targetPriceTier.title));
  const activeDocxFormula = resolveActiveFormulaAnalysis(report);
  if (report.targetPriceTier.emptyNotice && !activeDocxFormula) {
    children.push(docxMuted(report.targetPriceTier.emptyNotice));
  } else {
    const pt = report.targetPriceTier;
    const section6Rows: string[][] = [];
    if (activeDocxFormula) {
      section6Rows.push(
        [
          `Active Formula (${activeDocxFormula.formulaCode})`,
          `${activeDocxFormula.formulaName}${activeDocxFormula.isCustom ? ' [Custom]' : ' [Built-In]'} — ${activeDocxFormula.description}`,
        ],
        [
          `${activeDocxFormula.formulaName} Score Summary`,
          activeDocxFormula.avgScore !== null
            ? `${formatScoreRange(activeDocxFormula)} (${activeDocxFormula.scoredCount} scored, ${activeDocxFormula.nullCount} null)`
            : EMPTY_RD_SECTION_NOTICE,
        ],
        [
          `${activeDocxFormula.formulaName} Tier Breakdown`,
          formatTierSplit(activeDocxFormula),
        ],
        [
          `${activeDocxFormula.formulaName} Top ADKOTM Lift Drivers`,
          formatLiftDrivers(activeDocxFormula),
        ]
      );
    }
    section6Rows.push(
      ['Spending Power Average Score', pt.spendingPowerAvgScore !== null ? `${pt.spendingPowerAvgScore} / 100` : EMPTY_RD_SECTION_NOTICE],
      ['Spending Power Distribution', pt.spendingPowerTiers.map((t) => `${t.tier}: ${t.count} (${t.pct}%)`).join(' · ')],
      ['Brand Loyalty vs. Price Sensitivity', pt.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio],
      ['Recommended Target Tier', pt.recommendedTargetTier],
      ['COGS & Margin Guidance', pt.cogsGuidance]
    );
    children.push(docxTable(['Active Formula & COGS Parameter', 'Verified Cohort Finding'], section6Rows));
  }

  // Section 7: Sentiment & Polarity Breakdowns (Role, Household, ADKOTM, Sub-Codes, Venue, Product)
  const docxPol = report.step4Breakdowns.sentimentAndPolarity;
  children.push(docxHeading('7. Sentiment & Polarity Breakdowns'));
  const pushDocxPolTable = (subtitle: string, rows: PolarityBreakdownSlice[], maxRows = 16) => {
    if (rows.length === 0) return;
    children.push(
      docxHeading(subtitle, HeadingLevel.HEADING_3),
      docxTable(
        ['Segment / Code', 'Stmts', 'Interviews', 'Positive (+)', 'Neutral (=)', 'Negative (-)', 'Net'],
        rows.slice(0, maxRows).map((r) => [
          formatDimensionLabel(r.dimension, r.label),
          String(r.statements),
          `${r.interviewCount}/${r.totalInterviews}`,
          `${r.positiveCount} (${r.positivePct}%)`,
          `${r.neutralCount} (${r.neutralPct}%)`,
          `${r.negativeCount} (${r.negativePct}%)`,
          `${r.netScore >= 0 ? '+' : ''}${r.netScore}%`,
        ])
      )
    );
  };
  if (docxPol.overall.totalStatements === 0) {
    children.push(docxMuted(EMPTY_RD_SECTION_NOTICE));
  } else {
    pushDocxPolTable('Polarity by Participant Role [FR]', docxPol.byParticipantRole);
    pushDocxPolTable('Polarity by Household Context', docxPol.byHouseholdContext);
    pushDocxPolTable('Polarity by ADKOTM Category (O · A · K · D · T · M)', docxPol.byAdkotmCategory);
    pushDocxPolTable('Polarity by Top Sub-Codes', docxPol.bySubCode, 18);
    pushDocxPolTable('Polarity by Retail Venue [IL]', docxPol.byVenue, 12);
    pushDocxPolTable('Polarity by Product & Brand Tags [PP / PP1]', docxPol.byProductBrand, 12);
  }

  // Section 8: Empathy Map & Awareness Tree by Persona
  const docxPersonas = report.step4Breakdowns.empathyMapAndAwareness.personas;
  children.push(docxHeading(`8. Empathy Map & Awareness Tree by Persona (${docxPersonas.length} Roles)`));
  if (docxPersonas.length === 0) {
    children.push(docxMuted(EMPTY_RD_SECTION_NOTICE));
  } else {
    children.push(
      docxTable(
        ['Persona & Household', 'Awareness Split', 'With / Without Awareness Habit Branches', 'Key Pains, Gains & Actions'],
        docxPersonas.map((p) => [
          `${p.participantRole} (${p.interviewCount} int)${p.householdContexts.length > 0 ? `\n${p.householdContexts.slice(0, 3).join('; ')}` : ''}`,
          `${p.awarenessRatePct}% Aware\n(${p.withAwarenessCount} with / ${p.withoutAwarenessCount} without)`,
          `With: ${formatPersonaBranches(p.withAwarenessBranches)}\nWithout: ${formatPersonaBranches(p.withoutAwarenessBranches)}`,
          `PAINS: ${p.empathyMap.pains.slice(0, 2).join(' • ') || 'None'}\nGAINS: ${p.empathyMap.gains.slice(0, 2).join(' • ') || 'None'}\nDOES: ${p.empathyMap.does.slice(0, 2).join(' • ') || 'None'}`,
        ])
      )
    );
  }

  // Visual Analytics Charts
  const validCharts = standardCharts.filter((c): c is RenderedChartAssetForRd => Boolean(c));
  if (validCharts.length > 0) {
    children.push(docxHeading('Visual Analytics & Polarity Charts'));
    for (const chart of validCharts) {
      children.push(docxImageParagraph(chart, 540));
    }
  }

  // Appendix A: All Formulas Benchmark Summary
  const otherDocxFormulas = resolveBenchmarkOtherFormulas(report);
  const benchmarkList = otherDocxFormulas.length > 0 ? otherDocxFormulas : report.allFormulaAnalyses;
  children.push(
    docxHeading(
      `Appendix A: All Formulas Benchmark Summary (${benchmarkList.length} ${
        benchmarkList.length === 1 ? 'Model' : 'Models'
      })`
    )
  );
  if (benchmarkList.length === 0) {
    children.push(docxMuted(EMPTY_RD_SECTION_NOTICE));
  } else {
    children.push(
      docxMuted(
        `Main report above highlights the active formula (${report.studySummary.activeFormulaName}). Benchmark summary below compares ${
          otherDocxFormulas.length > 0
            ? `${benchmarkList.length} other built-in and custom ${benchmarkList.length === 1 ? 'formula' : 'formulas'}`
            : 'all evaluated formulas'
        } across the same ${report.studySummary.verifiedInterviews} verified interviews.`
      ),
      docxTable(
        ['Formula Model', 'Dimensions', 'Type', 'Avg (Min-Max)', 'Dominant Tier', 'Tier Split & Top Lift Driver'],
        benchmarkList.map((fa) => [
          `${fa.formulaName}${fa.isActive ? ' (Active)' : ''}`,
          fa.formulaCode,
          fa.isCustom ? 'Custom' : 'Built-In',
          formatScoreRange(fa),
          fa.dominantTier,
          `${formatTierSplit(fa)} | Top Lift: ${fa.topLiftDrivers[0] ? `${fa.topLiftDrivers[0].dimension} (${fa.topLiftDrivers[0].avgEarned}/${fa.topLiftDrivers[0].weight})` : '-'}`,
        ])
      )
    );
  }

  // Appendix B: Traceable Verified Statements
  children.push(docxHeading(`Appendix B: Traceable Verified Statements (${report.traceableStatements.length})`));
  if (report.traceableStatements.length === 0) {
    children.push(docxMuted(EMPTY_RD_SECTION_NOTICE));
  } else {
    children.push(
      docxTable(
        ['Respondent', 'Participant Role', 'ADKOTM', 'Sub-Code', 'Polarity', 'Verified Quote'],
        report.traceableStatements.slice(0, 120).map((s) => [
          s.respondentId,
          s.householdContext ? `${s.participantRole} (${s.householdContext})` : s.participantRole,
          `${s.adkotmCode} · ${ADKOTM_COLORS[s.adkotmCode].name}`,
          s.subCode,
          s.polarity,
          s.quote,
        ])
      )
    );
  }

  const doc = new Document({
    creator: report.organization,
    title: `HaruPlate Malaysia · R&D Product Development Report (${report.schemaVersion})`,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `HaruPlate-RD-Product-Brief-${dateStamp()}.docx`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Canonical 6-Section PDF Report (.pdf)
// ─────────────────────────────────────────────────────────────────────────────

type PdfColumnStyles = Record<
  number,
  { cellWidth?: number | 'auto' | 'wrap'; halign?: 'left' | 'center' | 'right' }
>;

function createRdPdfDoc(report: HaruplateRdReport): { doc: jsPDF; y: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const ov = report.studySummary.overallPolarity;

  // Executive HaruPlate accent strip
  doc.setFillColor(82, 139, 202);
  doc.rect(0, 0, 210, 6, 'F');
  doc.setFillColor(79, 168, 150);
  doc.rect(145, 0, 65, 6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(82, 139, 202);
  doc.text(
    sanitizePdfText(`PEALET SDN. BHD. · HARUPLATE MALAYSIA · ${report.schemaVersion.toUpperCase()}`),
    14,
    14
  );

  doc.setFontSize(16.5);
  doc.setTextColor(30, 41, 59);
  doc.text(sanitizePdfText('R&D Product Development Brief & Evidence Dossier'), 14, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(100, 116, 139);
  const metaLine = sanitizePdfText(
    `Generated ${dateStamp()} · ${report.studySummary.verifiedInterviews} Verified Interviews · ${report.studySummary.totalVerifiedStatements} Verified Statements · Polarity: ${ov.positivePct}% (+) / ${ov.neutralPct}% (=) / ${ov.negativePct}% (-)`
  );
  doc.text(metaLine, 14, 28);

  doc.setDrawColor(226, 230, 228);
  doc.line(14, 32, 196, 32);
  return { doc, y: 39 };
}

function pdfHeading(doc: jsPDF, title: string, y: number, subtitle?: string): number {
  const pageH = doc.internal.pageSize.getHeight();
  let curY = y;
  if (curY > pageH - 28) {
    doc.addPage();
    curY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(35, 75, 120);
  const cleanTitle = sanitizePdfText(title);
  const wrappedTitle = doc.splitTextToSize(cleanTitle, 182);
  doc.text(wrappedTitle, 14, curY);
  curY += wrappedTitle.length * 4.8 + 0.8;
  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(100, 116, 139);
    const wrapped = doc.splitTextToSize(sanitizePdfText(subtitle), 182);
    doc.text(wrapped, 14, curY);
    curY += wrapped.length * 4.1 + 1.5;
  }
  return curY;
}

function pdfTable(
  doc: jsPDF,
  headers: string[],
  rows: string[][],
  y: number,
  columnStyles?: PdfColumnStyles
): number {
  const pageH = doc.internal.pageSize.getHeight();
  let startY = y;
  if (startY > pageH - 30) {
    doc.addPage();
    startY = 18;
  }
  const cleanHeaders = headers.map((h) => sanitizePdfText(h));
  const cleanRows = rows.map((row) => row.map((cell) => sanitizePdfText(cell)));

  autoTable(doc, {
    startY,
    head: [cleanHeaders],
    body: cleanRows,
    margin: { left: 14, right: 14 },
    tableWidth: 182,
    rowPageBreak: 'avoid',
    styles: {
      fontSize: 7.6,
      cellPadding: 2.2,
      textColor: [30, 41, 59],
      lineColor: [226, 230, 228],
      lineWidth: 0.2,
      overflow: 'linebreak',
      valign: 'top',
    },
    headStyles: {
      fillColor: [234, 241, 250],
      textColor: [30, 41, 59],
      fontStyle: 'bold',
      fontSize: 7.6,
      cellPadding: 2.3,
    },
    alternateRowStyles: { fillColor: [253, 252, 248] },
    ...(columnStyles ? { columnStyles } : {}),
  });
  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
  return (finalY ?? startY + 20) + 6.5;
}

function pdfChart(doc: jsPDF, asset: RenderedChartAssetForRd, y: number, maxW = 182): number {
  const pageH = doc.internal.pageSize.getHeight();
  const h = Math.min(112, (asset.height / asset.width) * maxW);
  let curY = y;
  if (curY + h > pageH - 16) {
    doc.addPage();
    curY = 18;
  }
  doc.addImage(asset.dataUrl, 'PNG', 14, curY, maxW, h, undefined, 'FAST');
  return curY + h + 6;
}

export async function exportStep4RdPdfReport(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap,
  standardCharts: Array<RenderedChartAssetForRd | null> = [],
  activeSlicers?: Partial<RdActiveSlicersMeta> | null
): Promise<void> {
  const report = buildHaruplateRdReport({ records, formulas, activeFormula, polarityMap, activeSlicers });
  const { doc, y: startY } = createRdPdfDoc(report);
  let y = startY;
  if (report.activeSlicers.activeFilterCount > 0) {
    y = pdfHeading(doc, 'Active Step 4 Slicer Scope', y, formatSlicerSummary(report.activeSlicers));
  }

  // Section 1: Parent Pain Points (42 + 22 + 38 + 80 = 182mm)
  y = pdfHeading(doc, report.parentPainPoints.title, y);
  if (report.parentPainPoints.emptyNotice) {
    y = pdfTable(doc, ['Status'], [[report.parentPainPoints.emptyNotice]], y);
  } else {
    y = pdfTable(
      doc,
      ['Pain Theme', 'Freq', 'Participant Role & Household', 'Verified Quotes'],
      report.parentPainPoints.items.map((item) => [
        item.painTheme,
        `${item.frequency} (${item.interviewReach} int)`,
        [item.participantRoles.join(', '), item.householdContexts.slice(0, 2).join('; ')].filter(Boolean).join(' · '),
        formatQuotesCell(item.quotes),
      ]),
      y,
      {
        0: { cellWidth: 42 },
        1: { cellWidth: 22, halign: 'center' },
        2: { cellWidth: 38 },
        3: { cellWidth: 80 },
      }
    );
  }

  // Section 2: Ingredient Guardrails (26 + 38 + 28 + 28 + 62 = 182mm -> "Must-Have (+)" never wraps)
  y = pdfHeading(doc, report.ingredientGuardrails.title, y);
  if (report.ingredientGuardrails.emptyNotice) {
    y = pdfTable(doc, ['Status'], [[report.ingredientGuardrails.emptyNotice]], y);
  } else {
    const rows = [
      ...report.ingredientGuardrails.mustHave.map((g) => [
        'Must-Have (+)',
        g.constraint,
        g.category,
        `${g.mentions} (${g.participantRoles.join(', ')})`,
        formatQuotesCell(g.quotes),
      ]),
      ...report.ingredientGuardrails.mustAvoid.map((g) => [
        'Must-Avoid (-)',
        g.constraint,
        g.category,
        `${g.mentions} (${g.participantRoles.join(', ')})`,
        formatQuotesCell(g.quotes),
      ]),
    ];
    y = pdfTable(
      doc,
      ['Type', 'Ingredient Constraint', 'Category', 'Mentions & Roles', 'Verified Quotes'],
      rows,
      y,
      {
        0: { cellWidth: 26 },
        1: { cellWidth: 38 },
        2: { cellWidth: 28 },
        3: { cellWidth: 28 },
        4: { cellWidth: 62 },
      }
    );
  }

  // Section 3: Sensory & Flavour Cues (22 + 18 + 20 + 20 + 102 = 182mm)
  y = pdfHeading(doc, report.sensoryAndFlavourCues.title, y);
  if (report.sensoryAndFlavourCues.emptyNotice) {
    y = pdfTable(doc, ['Status'], [[report.sensoryAndFlavourCues.emptyNotice]], y);
  } else {
    y = pdfTable(
      doc,
      ['Radar Axis', 'Liked (+)', 'Disliked (-)', 'Net', 'Supporting Quotes'],
      report.sensoryAndFlavourCues.radarDimensions.map((r) => [
        r.dimension,
        String(r.likedCount),
        String(r.dislikedCount),
        r.netPreference,
        r.quotes.length > 0 ? formatQuotesCell(r.quotes) : EMPTY_RD_SECTION_NOTICE,
      ]),
      y,
      {
        0: { cellWidth: 22 },
        1: { cellWidth: 18, halign: 'center' },
        2: { cellWidth: 20, halign: 'center' },
        3: { cellWidth: 20, halign: 'center' },
        4: { cellWidth: 102 },
      }
    );
    if (report.sensoryAndFlavourCues.textureAndAromaCues.length > 0) {
      y = pdfTable(
        doc,
        ['Texture / Aroma Cue', 'Preference', 'Mentions', 'Verified Quotes'],
        report.sensoryAndFlavourCues.textureAndAromaCues.map((t) => [
          t.cue,
          t.preference,
          String(t.mentions),
          formatQuotesCell(t.quotes),
        ]),
        y,
        {
          0: { cellWidth: 44 },
          1: { cellWidth: 22, halign: 'center' },
          2: { cellWidth: 18, halign: 'center' },
          3: { cellWidth: 98 },
        }
      );
    }
  }

  // Section 4: Format & Occasion Signals (34 + 20 + 24 + 104 = 182mm)
  y = pdfHeading(doc, report.formatAndOccasionSignals.title, y);
  if (report.formatAndOccasionSignals.emptyNotice) {
    y = pdfTable(doc, ['Status'], [[report.formatAndOccasionSignals.emptyNotice]], y);
  } else {
    y = pdfTable(
      doc,
      ['Recommended Format', 'Fit Score', 'Mention Count', 'R&D Rationale'],
      report.formatAndOccasionSignals.recommendedFormats.map((f) => [
        f.format,
        f.fitScore,
        String(f.supportingMentions),
        f.rationale,
      ]),
      y,
      {
        0: { cellWidth: 34 },
        1: { cellWidth: 20, halign: 'center' },
        2: { cellWidth: 24, halign: 'center' },
        3: { cellWidth: 104 },
      }
    );
    if (report.formatAndOccasionSignals.consumptionCadence.length > 0) {
      y = pdfTable(
        doc,
        ['Consumption Cadence (T)', 'Mentions', 'Verified Quotes'],
        report.formatAndOccasionSignals.consumptionCadence.map((c) => [
          c.cadence,
          String(c.mentions),
          formatQuotesCell(c.quotes),
        ]),
        y,
        {
          0: { cellWidth: 44 },
          1: { cellWidth: 20, halign: 'center' },
          2: { cellWidth: 118 },
        }
      );
    }
  }

  // Section 5: Storage & Shelf-Life Context (50 + 132 = 182mm)
  const st = report.storageAndShelfLifeContext;
  y = pdfHeading(
    doc,
    st.title,
    y,
    st.emptyNotice
      ? undefined
      : `Mode: ${st.dominantChannelMode} · Ambient: ${st.ambientSignals} | Chilled: ${st.chilledSignals} · Target Shelf-Life: ${st.recommendedShelfLifeMonths ?? '-'} months`
  );
  if (st.emptyNotice) {
    y = pdfTable(doc, ['Status'], [[st.emptyNotice]], y);
  } else {
    y = pdfTable(
      doc,
      ['Storage & Shelf-Life Parameter', 'Verified Evidence & Recommendation'],
      [
        ['Filling Method Target', st.recommendedFillingMethod],
        [
          'Observed Retail Venues [IL]',
          st.venueBreakdown.map((v) => `${v.venue} (${v.interviews} int · ${v.channelType})`).join('; ') || EMPTY_RD_SECTION_NOTICE,
        ],
        ...st.storageBehaviors.map((sb) => [
          `${sb.behavior} (${sb.mode}, ${sb.mentions} mentions)`,
          formatQuotesCell(sb.quotes),
        ]),
      ],
      y,
      {
        0: { cellWidth: 50 },
        1: { cellWidth: 132 },
      }
    );
  }

  // Section 6: Target Price Tier + Active Formula Full Detail (54 + 128 = 182mm)
  const pt = report.targetPriceTier;
  const activePdfFormula = resolveActiveFormulaAnalysis(report);
  y = pdfHeading(
    doc,
    pt.title,
    y,
    activePdfFormula
      ? `Active Formula: ${activePdfFormula.formulaName} (${activePdfFormula.formulaCode}) · ${formatScoreRange(activePdfFormula)} · Dominant Tier: ${activePdfFormula.dominantTier}`
      : undefined
  );
  if (pt.emptyNotice && !activePdfFormula) {
    y = pdfTable(doc, ['Status'], [[pt.emptyNotice]], y);
  } else {
    const pdfSec6Rows: string[][] = [];
    if (activePdfFormula) {
      pdfSec6Rows.push(
        [
          `Active Model (${activePdfFormula.formulaCode})`,
          `${activePdfFormula.formulaName}${activePdfFormula.isCustom ? ' [Custom]' : ' [Built-In]'} - ${activePdfFormula.description}`,
        ],
        [
          `${activePdfFormula.formulaName} Tier Breakdown`,
          formatTierSplit(activePdfFormula),
        ],
        [
          `${activePdfFormula.formulaName} Top ADKOTM Lift Drivers`,
          formatLiftDrivers(activePdfFormula),
        ]
      );
    }
    pdfSec6Rows.push(
      ['Spending Power Avg Score', pt.spendingPowerAvgScore !== null ? `${pt.spendingPowerAvgScore} / 100` : EMPTY_RD_SECTION_NOTICE],
      ['Spending Power Distribution', pt.spendingPowerTiers.map((t) => `${t.tier}: ${t.count} (${t.pct}%)`).join(' · ')],
      ['Brand Loyalty vs. Price Sensitivity', pt.brandLoyaltyVsPriceSensitivity.loyaltyToPriceRatio],
      ['Recommended Target Tier', pt.recommendedTargetTier],
      ['COGS & Margin Guidance', pt.cogsGuidance]
    );
    y = pdfTable(doc, ['Active Formula & COGS Parameter', 'Verified Cohort Finding'], pdfSec6Rows, y, {
      0: { cellWidth: 54 },
      1: { cellWidth: 128 },
    });
  }

  // Section 7: Sentiment & Polarity Breakdowns (54 + 14 + 18 + 25 + 25 + 25 + 21 = 182mm)
  const pdfPol = report.step4Breakdowns.sentimentAndPolarity;
  y = pdfHeading(
    doc,
    '7. Sentiment & Polarity Breakdowns',
    y,
    `Overall: ${pdfPol.overall.positiveCount} Positive (${pdfPol.overall.positivePct}%) · ${pdfPol.overall.neutralCount} Neutral (${pdfPol.overall.neutralPct}%) · ${pdfPol.overall.negativeCount} Negative (${pdfPol.overall.negativePct}%)`
  );
  const polColumnStyles: PdfColumnStyles = {
    0: { cellWidth: 54 },
    1: { cellWidth: 14, halign: 'center' },
    2: { cellWidth: 18, halign: 'center' },
    3: { cellWidth: 25, halign: 'center' },
    4: { cellWidth: 25, halign: 'center' },
    5: { cellWidth: 25, halign: 'center' },
    6: { cellWidth: 21, halign: 'center' },
  };
  const pushPdfPolTable = (title: string, rows: PolarityBreakdownSlice[], maxRows = 14) => {
    if (rows.length === 0) return;
    y = pdfHeading(doc, title, y);
    y = pdfTable(
      doc,
      ['Segment / Code', 'Stmts', 'Reach', 'Pos (+)', 'Neu (=)', 'Neg (-)', 'Net'],
      rows.slice(0, maxRows).map((r) => [
        formatDimensionLabel(r.dimension, r.label),
        String(r.statements),
        `${r.interviewCount}/${r.totalInterviews}`,
        `${r.positiveCount} (${r.positivePct}%)`,
        `${r.neutralCount} (${r.neutralPct}%)`,
        `${r.negativeCount} (${r.negativePct}%)`,
        `${r.netScore >= 0 ? '+' : ''}${r.netScore}%`,
      ]),
      y,
      polColumnStyles
    );
  };
  if (pdfPol.overall.totalStatements === 0) {
    y = pdfTable(doc, ['Status'], [[EMPTY_RD_SECTION_NOTICE]], y);
  } else {
    pushPdfPolTable('7.1 Polarity by Participant Role [FR]', pdfPol.byParticipantRole);
    pushPdfPolTable('7.2 Polarity by Household Context', pdfPol.byHouseholdContext);
    pushPdfPolTable('7.3 Polarity by ADKOTM Category (O · A · K · D · T · M)', pdfPol.byAdkotmCategory);
    pushPdfPolTable('7.4 Polarity by Top Sub-Codes', pdfPol.bySubCode, 16);
    pushPdfPolTable('7.5 Polarity by Retail Venue [IL]', pdfPol.byVenue, 10);
    pushPdfPolTable('7.6 Polarity by Product & Brand Tags [PP / PP1]', pdfPol.byProductBrand, 10);
  }

  // Section 8: Empathy Map & Awareness Tree by Persona (42 + 24 + 56 + 60 = 182mm)
  const pdfPersonas = report.step4Breakdowns.empathyMapAndAwareness.personas;
  y = pdfHeading(doc, `8. Empathy Map & Awareness Tree by Persona (${pdfPersonas.length} Roles)`, y);
  if (pdfPersonas.length === 0) {
    y = pdfTable(doc, ['Status'], [[EMPTY_RD_SECTION_NOTICE]], y);
  } else {
    y = pdfTable(
      doc,
      ['Persona & Household', 'Awareness', 'Habit / Product Branches', 'Pains, Gains & Actions'],
      pdfPersonas.map((p) => [
        `${p.participantRole} (${p.interviewCount} int)${p.householdContexts.length > 0 ? `\n${p.householdContexts.slice(0, 2).join('; ')}` : ''}`,
        `${p.awarenessRatePct}% (${p.withAwarenessCount}/${p.interviewCount})`,
        `With: ${formatPersonaBranches(p.withAwarenessBranches)}\nWithout: ${formatPersonaBranches(p.withoutAwarenessBranches)}`,
        `PAINS: ${p.empathyMap.pains.slice(0, 2).join('; ') || 'None'}\nGAINS: ${p.empathyMap.gains.slice(0, 2).join('; ') || 'None'}`,
      ]),
      y,
      {
        0: { cellWidth: 42 },
        1: { cellWidth: 24, halign: 'center' },
        2: { cellWidth: 56 },
        3: { cellWidth: 60 },
      }
    );
  }

  // Visual Analytics Charts (deduplicated so each chart renders once cleanly)
  const seenChartUrls = new Set<string>();
  const validCharts = standardCharts.filter((c): c is RenderedChartAssetForRd => {
    if (!c || !c.dataUrl || seenChartUrls.has(c.dataUrl)) return false;
    seenChartUrls.add(c.dataUrl);
    return true;
  });
  if (validCharts.length > 0) {
    y = pdfHeading(doc, 'Visual Analytics & Polarity Charts', y);
    for (const chart of validCharts) {
      y = pdfChart(doc, chart, y, 182);
    }
  }

  // Appendix A: All Formulas Benchmark Summary (36 + 22 + 16 + 30 + 26 + 52 = 182mm)
  const otherPdfFormulas = resolveBenchmarkOtherFormulas(report);
  const pdfBenchmarkList = otherPdfFormulas.length > 0 ? otherPdfFormulas : report.allFormulaAnalyses;
  y = pdfHeading(
    doc,
    `Appendix A: All Formulas Benchmark Summary (${pdfBenchmarkList.length} ${
      pdfBenchmarkList.length === 1 ? 'Model' : 'Models'
    })`,
    y,
    `Benchmark comparison of ${
      otherPdfFormulas.length > 0
        ? `${pdfBenchmarkList.length} other built-in and custom ${pdfBenchmarkList.length === 1 ? 'formula' : 'formulas'}`
        : 'all evaluated formulas'
    } across ${report.studySummary.verifiedInterviews} verified interviews (Active model detailed in Section 6: ${report.studySummary.activeFormulaName}).`
  );
  if (pdfBenchmarkList.length === 0) {
    y = pdfTable(doc, ['Status'], [[EMPTY_RD_SECTION_NOTICE]], y);
  } else {
    y = pdfTable(
      doc,
      ['Formula Model', 'Code', 'Type', 'Avg (Min-Max)', 'Dominant Tier', 'Tier Split & Top Lift Driver'],
      pdfBenchmarkList.map((fa) => [
        `${fa.formulaName}${fa.isActive ? ' (Active)' : ''}`,
        fa.formulaCode,
        fa.isCustom ? 'Custom' : 'Built-In',
        formatScoreRange(fa),
        fa.dominantTier,
        `${formatTierSplit(fa)} | Top Lift: ${fa.topLiftDrivers[0] ? `${fa.topLiftDrivers[0].dimension} (${fa.topLiftDrivers[0].avgEarned}/${fa.topLiftDrivers[0].weight})` : '-'}`,
      ]),
      y,
      {
        0: { cellWidth: 36 },
        1: { cellWidth: 22 },
        2: { cellWidth: 16, halign: 'center' },
        3: { cellWidth: 30 },
        4: { cellWidth: 26 },
        5: { cellWidth: 52 },
      }
    );
  }

  // Appendix B: Traceable Verified Statements (36 + 28 + 20 + 26 + 16 + 56 = 182mm)
  y = pdfHeading(doc, `Appendix B: Traceable Verified Statements (${report.traceableStatements.length})`, y);
  if (report.traceableStatements.length === 0) {
    y = pdfTable(doc, ['Status'], [[EMPTY_RD_SECTION_NOTICE]], y);
  } else {
    pdfTable(
      doc,
      ['Respondent', 'Participant Role', 'ADKOTM', 'Sub-Code', 'Polarity', 'Verified Quote'],
      report.traceableStatements.slice(0, 90).map((s) => [
        s.respondentId,
        s.householdContext ? `${s.participantRole} (${s.householdContext})` : s.participantRole,
        `${s.adkotmCode} · ${ADKOTM_COLORS[s.adkotmCode].name}`,
        s.subCode,
        s.polarity,
        s.quote,
      ]),
      y,
      {
        0: { cellWidth: 36 },
        1: { cellWidth: 28 },
        2: { cellWidth: 20 },
        3: { cellWidth: 26 },
        4: { cellWidth: 16, halign: 'center' },
        5: { cellWidth: 56 },
      }
    );
  }

  doc.save(`HaruPlate-RD-Product-Brief-${dateStamp()}.pdf`);
}
