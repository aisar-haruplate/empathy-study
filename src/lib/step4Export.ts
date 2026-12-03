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
import type { CrossAnalysisFormula, InterviewRecord, StatementPolarityMap } from '../types';
import {
  isHumanVerifiedRecord,
  isRetailVenueName,
  stripRecordingExtension,
} from './adkotmCopilot';
import { ADKOTM_COLORS } from './adkotmColors';
import { CrossAnalysisEngine } from '../domain/adkotm/CrossAnalysisEngine';
import {
  buildHeuristicPolarityMap,
  computeStep4PolarityAnalytics,
} from './step4Sentiment';
import {
  buildDynamicEmpathyProfile,
  computeCohortAwarenessSummaries,
  computeProductBrandTaxonomy,
  groupVerifiedRecordsByDynamicRole,
  resolveDynamicEntityLabel,
  type AwarenessBranchItem,
  type CohortEmpathyMapBullets,
  type DynamicEmpathyProfile,
} from './cohortAnalytics';
import { renderStandardChartBlob, type StandardChartSpec } from './sheetsChartExport';

const EMPATHY_STORAGE_KEY = 'empathy_study_role_empathy_maps_v1';

export interface RoleEmpathyExportItem {
  roleKey: string;
  roleLabel: string;
  roleSlug: string;
  interviewCount: number;
  withAwarenessCount: number;
  withoutAwarenessCount: number;
  bullets: CohortEmpathyMapBullets;
  withAwarenessBranches: AwarenessBranchItem[];
  withoutAwarenessBranches: AwarenessBranchItem[];
  profile: DynamicEmpathyProfile;
}

interface RenderedPngAsset {
  blob: Blob;
  uint8: Uint8Array;
  dataUrl: string;
  base64: string;
  width: number;
  height: number;
}

function dateStamp(): string {
  return new Date().toISOString().slice(0, 10);
}

function slugifyRole(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'role'
  );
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

async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result || ''));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function blobToAsset(blob: Blob, width: number, height: number): Promise<RenderedPngAsset> {
  const [ab, dataUrl] = await Promise.all([blob.arrayBuffer(), blobToDataUrl(blob)]);
  const uint8 = new Uint8Array(ab);
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  return { blob, uint8, dataUrl, base64, width, height };
}

function loadSavedRoleOverrides(): Record<string, Partial<CohortEmpathyMapBullets>> {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return {};
    const raw = window.localStorage.getItem(EMPATHY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/**
 * Collects the exact dynamically grouped Role / Entity Empathy Map & Awareness Pathway dataset
 * rendered in Step 4's EmpathyMapTreeView, merging any manual "+ Add" notes from localStorage.
 */
export function collectRoleEmpathyExportItems(records: InterviewRecord[]): RoleEmpathyExportItem[] {
  const verified = records.filter(isHumanVerifiedRecord);
  const roleGroups = groupVerifiedRecordsByDynamicRole(verified);
  const overrides = loadSavedRoleOverrides();

  return roleGroups.map((group) => {
    const profile = buildDynamicEmpathyProfile(group.records, 'ALL', 'ALL');
    const custom = overrides[`${group.roleKey}::ALL`];
    const bullets: CohortEmpathyMapBullets = {
      says: custom?.says ?? profile.empathyMap.says,
      thinks: custom?.thinks ?? profile.empathyMap.thinks,
      feels: custom?.feels ?? profile.empathyMap.feels,
      does: custom?.does ?? profile.empathyMap.does,
      pains: custom?.pains ?? profile.empathyMap.pains,
      gains: custom?.gains ?? profile.empathyMap.gains,
    };

    return {
      roleKey: group.roleKey,
      roleLabel: group.roleLabel,
      roleSlug: slugifyRole(group.roleLabel),
      interviewCount: group.records.length,
      withAwarenessCount: profile.awarenessTree.withAwarenessCount,
      withoutAwarenessCount: profile.awarenessTree.withoutAwarenessCount,
      bullets,
      withAwarenessBranches: profile.awarenessTree.withAwarenessBranches,
      withoutAwarenessBranches: profile.awarenessTree.withoutAwarenessBranches,
      profile,
    };
  });
}

function formatBranchesSummary(branches: AwarenessBranchItem[]): string {
  if (branches.length === 0) return 'None recorded';
  return branches
    .map((b) => {
      const brands =
        b.children && b.children.length > 0
          ? ` → ${b.children.map((c) => (c.count ? `${c.label} (${c.count})` : c.label)).join(', ')}`
          : '';
      return `${b.label} (${b.count})${brands}`;
    })
    .join('; ');
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. High-Resolution Canvas Renderer for Role Empathy Map & Awareness Tree PNG
// ─────────────────────────────────────────────────────────────────────────────

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3
): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth) {
      current = test;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.length > 0) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth - 10) {
      lines[maxLines - 1] = last.slice(0, Math.max(4, last.length - 3)) + '…';
    }
  }
  return lines;
}

function drawPill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  bg: string,
  fg: string,
  font = '600 12px Inter, Roboto, Arial, sans-serif',
  padX = 12,
  height = 24
): number {
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  drawRoundedRect(ctx, x, y, w, height, height / 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + height / 2 + 0.5);
  return w;
}

/**
 * Renders a publication-grade 2x Retina PNG of a dynamic Role's 6-quadrant Empathy Map
 * (SAYS, THINKS, FEELS, DOES, PAINS, GAINS) + connector arrow + curved Gut Health Awareness
 * branching tree (With awareness / Without awareness + linked PP1 brands).
 * Works cleanly even when EmpathyMapTreeView is not mounted in the DOM.
 */
export async function renderRoleEmpathyMapPng(
  item: RoleEmpathyExportItem
): Promise<RenderedPngAsset | null> {
  if (typeof document === 'undefined') return null;

  const W = 1480;
  const pad = 28;
  const headerH = 68;
  const leftW = 810;
  const arrowGap = 44;
  const rightX = pad + leftW + arrowGap;
  const rightW = W - rightX - pad;

  const maxBranchesWith = Math.max(1, Math.min(6, item.withAwarenessBranches.length));
  const maxBranchesWithout = Math.max(1, Math.min(6, item.withoutAwarenessBranches.length));
  const treePanelH =
    60 + Math.max(120, maxBranchesWith * 50 + 36) + 18 + Math.max(120, maxBranchesWithout * 50 + 36);
  const quadAreaH = 740;
  const contentH = Math.max(quadAreaH, treePanelH);
  const H = pad + headerH + 16 + contentH + pad;

  const scale = 2;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);

  // Outer clean white card background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, H);

  // Subtle card frame
  drawRoundedRect(ctx, 10, 10, W - 20, H - 20, 22);
  ctx.fillStyle = '#FDFCF8';
  ctx.fill();
  ctx.strokeStyle = '#E2E6E4';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Header bar
  const roleBadgeText = `${item.roleLabel} · ${item.interviewCount} interview${item.interviewCount === 1 ? '' : 's'}`;
  const badgeW = drawPill(
    ctx,
    pad,
    pad + 6,
    roleBadgeText,
    '#528BCA',
    '#FFFFFF',
    '700 15px Roboto, Inter, Arial, sans-serif',
    16,
    34
  );

  ctx.font = '500 13px Inter, Roboto, Arial, sans-serif';
  ctx.fillStyle = '#64748B';
  ctx.textBaseline = 'middle';
  ctx.fillText(
    'HaruPlate Malaysia · Role Empathy Map & Gut Health Awareness Pathway',
    pad + badgeW + 14,
    pad + 23
  );

  // Right-aligned Awareness counters
  const withoutLabel = `Without Awareness: ${item.withoutAwarenessCount}`;
  const withLabel = `With Awareness: ${item.withAwarenessCount}`;
  ctx.font = '600 13px Inter, Roboto, Arial, sans-serif';
  const withoutW = ctx.measureText(withoutLabel).width + 24;
  const withW = ctx.measureText(withLabel).width + 24;
  drawPill(ctx, W - pad - withoutW, pad + 9, withoutLabel, '#FDF7E2', '#8F6D0A', '600 13px Inter, Roboto, Arial, sans-serif', 12, 28);
  drawPill(ctx, W - pad - withoutW - 10 - withW, pad + 9, withLabel, '#E8F6F2', '#2F7A6B', '600 13px Inter, Roboto, Arial, sans-serif', 12, 28);

  // Header divider
  ctx.strokeStyle = '#E6ECE9';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, pad + headerH - 8);
  ctx.lineTo(W - pad, pad + headerH - 8);
  ctx.stroke();

  const bodyY = pad + headerH + 8;

  // ── Left Side: 6-Quadrant Empathy Map ──
  const colGap = 14;
  const rowGap = 14;
  const quadW = (leftW - colGap) / 2;
  const topQuadH = Math.floor((contentH - rowGap * 2) * 0.34);
  const bottomQuadH = contentH - topQuadH * 2 - rowGap * 2;

  const quadrants: Array<{
    key: keyof CohortEmpathyMapBullets;
    label: string;
    x: number;
    y: number;
    w: number;
    h: number;
    pillBg: string;
    pillFg: string;
    cardBg: string;
  }> = [
    {
      key: 'says',
      label: 'SAYS',
      x: pad,
      y: bodyY,
      w: quadW,
      h: topQuadH,
      pillBg: '#EAF1FA',
      pillFg: '#356399',
      cardBg: '#F4F7F5',
    },
    {
      key: 'thinks',
      label: 'THINKS',
      x: pad + quadW + colGap,
      y: bodyY,
      w: quadW,
      h: topQuadH,
      pillBg: '#EEF0FC',
      pillFg: '#4956A8',
      cardBg: '#F4F7F5',
    },
    {
      key: 'feels',
      label: 'FEELS',
      x: pad,
      y: bodyY + topQuadH + rowGap,
      w: quadW,
      h: topQuadH,
      pillBg: '#FDF7E2',
      pillFg: '#8F6D0A',
      cardBg: '#F4F7F5',
    },
    {
      key: 'does',
      label: 'DOES',
      x: pad + quadW + colGap,
      y: bodyY + topQuadH + rowGap,
      w: quadW,
      h: topQuadH,
      pillBg: '#E8F6F2',
      pillFg: '#2F7A6B',
      cardBg: '#F4F7F5',
    },
    {
      key: 'pains',
      label: 'PAINS',
      x: pad,
      y: bodyY + (topQuadH + rowGap) * 2,
      w: quadW,
      h: bottomQuadH,
      pillBg: '#FBECEB',
      pillFg: '#A64B46',
      cardBg: '#FDF5F5',
    },
    {
      key: 'gains',
      label: 'GAINS',
      x: pad + quadW + colGap,
      y: bodyY + (topQuadH + rowGap) * 2,
      w: quadW,
      h: bottomQuadH,
      pillBg: '#E8F6F2',
      pillFg: '#2F7A6B',
      cardBg: '#F3FAF8',
    },
  ];

  for (const q of quadrants) {
    drawRoundedRect(ctx, q.x, q.y, q.w, q.h, 16);
    ctx.fillStyle = q.cardBg;
    ctx.fill();

    drawPill(
      ctx,
      q.x + 14,
      q.y + 12,
      q.label,
      q.pillBg,
      q.pillFg,
      '700 11px Inter, Roboto, Arial, sans-serif',
      10,
      22
    );

    const list = item.bullets[q.key] || [];
    let textY = q.y + 48;
    const maxY = q.y + q.h - 14;
    ctx.font = '400 12.5px Inter, Roboto, Arial, sans-serif';
    ctx.textBaseline = 'top';

    if (list.length === 0) {
      ctx.fillStyle = '#94A3B8';
      ctx.fillText('No stated signals in this quadrant yet.', q.x + 16, textY);
    } else {
      for (const bullet of list) {
        if (textY + 16 > maxY) break;
        const wrapped = wrapTextLines(ctx, bullet, q.w - 42, 2);
        ctx.fillStyle = '#528BCA';
        ctx.beginPath();
        ctx.arc(q.x + 20, textY + 7, 2.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = '#1E293B';
        for (const line of wrapped) {
          if (textY + 15 > maxY) break;
          ctx.fillText(line, q.x + 30, textY);
          textY += 17;
        }
        textY += 6;
      }
    }
  }

  // ── Center Connector Arrow ──
  const arrowCenterX = pad + leftW + arrowGap / 2;
  const arrowCenterY = bodyY + contentH / 2;
  ctx.fillStyle = '#EAF1FA';
  ctx.beginPath();
  ctx.arc(arrowCenterX, arrowCenterY, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#528BCA';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(arrowCenterX - 6, arrowCenterY);
  ctx.lineTo(arrowCenterX + 6, arrowCenterY);
  ctx.moveTo(arrowCenterX + 2, arrowCenterY - 5);
  ctx.lineTo(arrowCenterX + 7, arrowCenterY);
  ctx.lineTo(arrowCenterX + 2, arrowCenterY + 5);
  ctx.stroke();

  // ── Right Side: Gut Health Awareness Branching Tree ──
  drawRoundedRect(ctx, rightX, bodyY, rightW, contentH, 18);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E6ECE9';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.font = '700 15px Roboto, Inter, Arial, sans-serif';
  ctx.fillStyle = '#1E293B';
  ctx.textBaseline = 'top';
  ctx.fillText('Gut Health Awareness Pathway', rightX + 18, bodyY + 16);
  ctx.font = '400 12px Inter, Roboto, Arial, sans-serif';
  ctx.fillStyle = '#64748B';
  ctx.fillText('Observed product & brand choices split by awareness', rightX + 18, bodyY + 36);

  const drawAwarenessTreeBlock = (
    title: string,
    count: number,
    branches: AwarenessBranchItem[],
    blockY: number,
    blockH: number,
    tone: 'mint' | 'amber'
  ) => {
    const bx = rightX + 16;
    const bw = rightW - 32;
    drawRoundedRect(ctx, bx, blockY, bw, blockH, 14);
    ctx.fillStyle = '#F2F5F3';
    ctx.fill();

    const strokeColor = tone === 'mint' ? '#4FA896' : '#E5B822';
    const rootBg = tone === 'mint' ? '#E8F6F2' : '#FDF7E2';
    const rootFg = tone === 'mint' ? '#2F7A6B' : '#8F6D0A';

    const rootW = 132;
    const rootH = 48;
    const rootX = bx + 14;
    const rootY = blockY + (blockH - rootH) / 2;

    drawRoundedRect(ctx, rootX, rootY, rootW, rootH, 12);
    ctx.fillStyle = rootBg;
    ctx.fill();
    ctx.font = '700 12px Roboto, Inter, Arial, sans-serif';
    ctx.fillStyle = rootFg;
    ctx.textBaseline = 'top';
    ctx.fillText(title, rootX + 12, rootY + 9);
    ctx.font = '500 11px Inter, Roboto, Arial, sans-serif';
    ctx.fillText(`${count} interview${count === 1 ? '' : 's'}`, rootX + 12, rootY + 26);

    const visibleBranches = branches.slice(0, 6);
    if (visibleBranches.length === 0) {
      ctx.font = '400 12px Inter, Roboto, Arial, sans-serif';
      ctx.fillStyle = '#64748B';
      ctx.textBaseline = 'middle';
      ctx.fillText('No verified interviews in this branch.', rootX + rootW + 24, blockY + blockH / 2);
      return;
    }

    const startX = rootX + rootW;
    const startY = rootY + rootH / 2;
    const curveW = 36;
    const nodeX = startX + curveW;
    const nodeW = bx + bw - nodeX - 14;
    const rowStep = (blockH - 20) / visibleBranches.length;

    visibleBranches.forEach((b, idx) => {
      const nodeH = Math.min(40, Math.max(30, rowStep - 8));
      const targetY = blockY + 10 + idx * rowStep + rowStep / 2;
      const nodeY = targetY - nodeH / 2;

      // Cubic-Bezier connector
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.bezierCurveTo(
        startX + curveW * 0.5,
        startY,
        startX + curveW * 0.5,
        targetY,
        nodeX,
        targetY
      );
      ctx.stroke();

      ctx.fillStyle = strokeColor;
      ctx.beginPath();
      ctx.arc(nodeX, targetY, 3, 0, Math.PI * 2);
      ctx.fill();

      // Branch leaf card
      drawRoundedRect(ctx, nodeX + 4, nodeY, nodeW - 4, nodeH, 10);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();

      const brandsStr =
        b.children && b.children.length > 0
          ? ` → ${b.children.slice(0, 3).map((c) => c.label).join(', ')}`
          : '';
      const fullText = `${b.label} (${b.count})${brandsStr}`;
      ctx.font = '600 11.5px Inter, Roboto, Arial, sans-serif';
      ctx.fillStyle = '#1E293B';
      ctx.textBaseline = 'middle';
      const clipped = wrapTextLines(ctx, fullText, nodeW - 22, 1)[0] || b.label;
      ctx.fillText(clipped, nodeX + 14, targetY + 0.5);
    });
  };

  const availTreeH = contentH - 76;
  const topTreeH = Math.floor((availTreeH - 16) / 2);
  const bottomTreeH = availTreeH - 16 - topTreeH;

  drawAwarenessTreeBlock(
    'With awareness',
    item.withAwarenessCount,
    item.withAwarenessBranches,
    bodyY + 62,
    topTreeH,
    'mint'
  );
  drawAwarenessTreeBlock(
    'Without awareness',
    item.withoutAwarenessCount,
    item.withoutAwarenessBranches,
    bodyY + 62 + topTreeH + 16,
    bottomTreeH,
    'amber'
  );

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob((b) => resolve(b), 'image/png', 1)
  );
  if (!blob) return null;
  return blobToAsset(blob, W, H);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. Shared Step 4 Data & Chart Specs Bundle
// ─────────────────────────────────────────────────────────────────────────────

function buildStep4ChartSpecs(
  verified: InterviewRecord[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap
): Array<{ filename: string; spec: StandardChartSpec }> {
  const engine = new CrossAnalysisEngine();
  const resolvedPolarity =
    polarityMap && Object.keys(polarityMap).length > 0
      ? polarityMap
      : buildHeuristicPolarityMap(verified);
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const cohortSummaries = computeCohortAwarenessSummaries(verified);
  const productBuckets = computeProductBrandTaxonomy(verified);
  const polarityAgg = computeStep4PolarityAnalytics(verified, resolvedPolarity);
  const polarityChartItems =
    polarityAgg.byProductBrand.length > 0
      ? polarityAgg.byProductBrand.slice(0, 8)
      : polarityAgg.byCategory.filter((c) => c.count > 0);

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
    ...(polarityChartItems.length > 0
      ? [
          {
            filename: '04-step4-sentiment-polarity.png',
            spec: {
              title: 'Step 4 · Sentiment & Polarity Breakdown',
              subtitle: `Overall: ${polarityAgg.positivePct}% Positive · ${polarityAgg.neutralPct}% Neutral · ${polarityAgg.negativePct}% Negative (${polarityAgg.totalStatements} statements)`,
              type: 'groupedBar' as const,
              labels: polarityChartItems.map((item) => item.label),
              datasets: [
                {
                  label: '% Positive (+)',
                  data: polarityChartItems.map((item) => item.positivePct),
                  backgroundColor: '#4FA896',
                },
                {
                  label: '% Neutral (=)',
                  data: polarityChartItems.map((item) => item.neutralPct),
                  backgroundColor: '#94A3B8',
                },
                {
                  label: '% Negative (-)',
                  data: polarityChartItems.map((item) => item.negativePct),
                  backgroundColor: '#ED5353',
                },
              ],
              yAxisTitle: '% of Verified Statements',
              valueSuffix: '%',
            },
          },
        ]
      : []),
  ];
}

async function safeRenderStandardChart(spec: StandardChartSpec): Promise<RenderedPngAsset | null> {
  try {
    const blob = await renderStandardChartBlob(spec);
    if (!blob) return null;
    return blobToAsset(blob, 960, 540);
  } catch (err) {
    console.warn(`[step4Export] Chart render skipped for "${spec.title}":`, err);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. Step 4 Sheets (.xlsx) via ExcelJS (Tables + Empathy Maps + Embedded PNGs)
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
  row.height = 24;
}

function styleDataRow(row: ExcelJS.Row): void {
  row.font = { size: 10.5, color: { argb: 'FF1E293B' }, name: 'Calibri' };
  row.alignment = { vertical: 'top', horizontal: 'left', wrapText: true };
}

export async function exportStep4SheetsWithEmpathyMaps(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap
): Promise<void> {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const resolvedPolarity =
    polarityMap && Object.keys(polarityMap).length > 0
      ? polarityMap
      : buildHeuristicPolarityMap(verified);
  const activeRows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const polarityAgg = computeStep4PolarityAnalytics(verified, resolvedPolarity);
  const roleEmpathyItems = collectRoleEmpathyExportItems(verified);
  const chartSpecs = buildStep4ChartSpecs(verified, activeFormula, resolvedPolarity);

  const [standardCharts, rolePngs] = await Promise.all([
    Promise.all(chartSpecs.map((c) => safeRenderStandardChart(c.spec))),
    Promise.all(roleEmpathyItems.map((item) => renderRoleEmpathyMapPng(item))),
  ]);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'HaruPlate Malaysia · Empathy Study';
  workbook.created = new Date();

  // Sheet 0: Sentiment & Polarity Overview (Overall + Category + Product/Brand)
  const wsPolarity = workbook.addWorksheet('Sentiment & Polarity');
  wsPolarity.columns = [
    { width: 30 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 14 },
    { width: 34 },
  ];
  const polBanner = wsPolarity.addRow([
    'HaruPlate Malaysia · Step 4 Sentiment & Polarity Summary',
    '',
    '',
    '',
    '',
    '',
    `${polarityAgg.totalStatements} Verified Statements`,
  ]);
  styleBannerRow(polBanner, 'FF4FA896');
  wsPolarity.mergeCells('A1:F1');
  styleHeaderRow(
    wsPolarity.addRow([
      'Overall Polarity Metric',
      'Statements',
      '% Positive (+)',
      '% Neutral (=)',
      '% Negative (-)',
      'Net Score',
      'Top Driver / Friction',
    ])
  );
  styleDataRow(
    wsPolarity.addRow([
      `All Verified Interviews (${verified.length})`,
      polarityAgg.totalStatements,
      `${polarityAgg.positivePct}%`,
      `${polarityAgg.neutralPct}%`,
      `${polarityAgg.negativePct}%`,
      `${polarityAgg.netScore >= 0 ? '+' : ''}${polarityAgg.netScore}%`,
      `+ ${polarityAgg.topPositiveDriver?.driverNote || '—'} / - ${polarityAgg.topNegativeFriction?.driverNote || '—'}`,
    ])
  );

  wsPolarity.addRow([]);
  styleHeaderRow(
    wsPolarity.addRow([
      'ADKOTM Category',
      'Statements',
      '% Positive (+)',
      '% Neutral (=)',
      '% Negative (-)',
      'Net Score',
      'Top Signal',
    ])
  );
  for (const cat of polarityAgg.byCategory) {
    styleDataRow(
      wsPolarity.addRow([
        cat.label,
        cat.count,
        `${cat.positivePct}%`,
        `${cat.neutralPct}%`,
        `${cat.negativePct}%`,
        `${cat.netScore >= 0 ? '+' : ''}${cat.netScore}%`,
        cat.topDriverNote || '—',
      ])
    );
  }

  wsPolarity.addRow([]);
  styleHeaderRow(
    wsPolarity.addRow([
      'Product / Brand (PP / PP1)',
      'Mentions',
      '% Positive (+)',
      '% Neutral (=)',
      '% Negative (-)',
      'Net Score',
      'Top Driver / Friction',
    ])
  );
  if (polarityAgg.byProductBrand.length === 0) {
    styleDataRow(wsPolarity.addRow(['No products or brands recorded', 0, '0%', '0%', '0%', '0%', '—']));
  } else {
    for (const pb of polarityAgg.byProductBrand) {
      styleDataRow(
        wsPolarity.addRow([
          `${pb.label} (${pb.kind === 'brand' ? 'PP1' : 'PP'})`,
          pb.count,
          `${pb.positivePct}%`,
          `${pb.neutralPct}%`,
          `${pb.negativePct}%`,
          `${pb.netScore >= 0 ? '+' : ''}${pb.netScore}%`,
          pb.topDriverNote || '—',
        ])
      );
    }
  }

  // Sheet 0b: Traceable Coded Statements (Statement-Level Positive / Neutral / Negative)
  const wsStatements = workbook.addWorksheet('Coded Statements & Polarity');
  wsStatements.columns = [
    { width: 24 },
    { width: 22 },
    { width: 50 },
    { width: 20 },
    { width: 28 },
    { width: 16 },
    { width: 28 },
  ];
  const stBanner = wsStatements.addRow([
    'HaruPlate Malaysia · Traceable Coded Statements & Polarity',
    '',
    '',
    '',
    '',
    '',
    `${polarityAgg.statements.length} Statements`,
  ]);
  styleBannerRow(stBanner, 'FF528BCA');
  wsStatements.mergeCells('A1:F1');
  styleHeaderRow(
    wsStatements.addRow([
      'Respondent',
      'Participant Role',
      'Extracted Statement',
      'ADKOTM Code',
      'Sub-Code / Signal',
      'Polarity',
      'Driver Note',
    ])
  );
  for (const stmt of polarityAgg.statements) {
    styleDataRow(
      wsStatements.addRow([
        stmt.respondent,
        stmt.participantRole
          ? stmt.householdContext
            ? `${stmt.participantRole} (${stmt.householdContext})`
            : stmt.participantRole
          : 'Unspecified',
        stmt.statement,
        `${stmt.dimension} · ${ADKOTM_COLORS[stmt.dimension].name}`,
        stmt.subCode,
        stmt.polarity,
        stmt.driverNote,
      ])
    );
  }

  // Sheet 1: Decision Matrix (Active Model)
  const wsMatrix = workbook.addWorksheet('Decision Matrix (Active Model)');
  wsMatrix.columns = [
    { width: 28 },
    { width: 22 },
    { width: 22 },
    { width: 20 },
    { width: 10 },
    { width: 20 },
    { width: 48 },
  ];
  const mBanner = wsMatrix.addRow([
    `HaruPlate Malaysia · Step 4 Decision Matrix (${activeFormula.name})`,
    '',
    '',
    '',
    '',
    '',
    `${verified.length} Verified Interviews`,
  ]);
  styleBannerRow(mBanner);
  wsMatrix.mergeCells('A1:F1');
  styleHeaderRow(
    wsMatrix.addRow([
      'Participant',
      'Role / Entity',
      'Venue [IL]',
      'Residential [RL]',
      'Score',
      'Evaluation Tier',
      'Driver Breakdown',
    ])
  );
  for (const row of activeRows) {
    styleDataRow(
      wsMatrix.addRow([
        stripRecordingExtension(row.record.fileName),
        resolveDynamicEntityLabel(row.record) || 'Unstated',
        row.signals.IL || '—',
        row.signals.RL && !isRetailVenueName(row.signals.RL) ? row.signals.RL : '—',
        row.evaluation.score ?? 0,
        row.tier || 'Insufficient Signals',
        row.breakdownText || '—',
      ])
    );
  }

  // Sheet 2: All Formula Models
  const wsModels = workbook.addWorksheet('All Formula Models');
  wsModels.columns = [{ width: 28 }, ...formulas.map(() => ({ width: 26 }))];
  styleHeaderRow(
    wsModels.addRow(['Participant', ...formulas.map((f) => `${f.name} (${f.code})`)])
  );
  for (const rec of verified) {
    styleDataRow(
      wsModels.addRow([
        stripRecordingExtension(rec.fileName),
        ...formulas.map((f) => {
          const res = engine.evaluateRecord(rec, f);
          return `${res.tier || 'Unscored'} (${res.evaluation.score ?? 0} pts)`;
        }),
      ])
    );
  }

  // Sheet 3: Category Drivers (with embedded Step 4 Charts)
  const wsDrivers = workbook.addWorksheet('Category Drivers');
  wsDrivers.columns = [
    { width: 26 },
    { width: 18 },
    { width: 18 },
    { width: 20 },
    { width: 4 },
    { width: 18 },
  ];
  styleHeaderRow(
    wsDrivers.addRow(['ADKOTM Dimension', 'Formula Weight %', 'Stated Interviews', 'Avg Earned Points'])
  );
  for (const dim of activeFormula.dimensions) {
    const weight = activeFormula.weights?.[dim] ?? Math.round(100 / Math.max(1, activeFormula.dimensions.length));
    const stated = activeRows.filter((r) => r.evaluation.dimensionScores?.[dim]?.stated).length;
    const earnedList = activeRows
      .map((r) => r.evaluation.dimensionScores?.[dim]?.earned)
      .filter((v): v is number => typeof v === 'number');
    const avgEarned =
      earnedList.length > 0
        ? Math.round(earnedList.reduce((s, v) => s + v, 0) / earnedList.length)
        : 0;
    styleDataRow(wsDrivers.addRow([`${dim} · ${ADKOTM_COLORS[dim].name}`, weight, stated, avgEarned]));
  }
  let driverChartRow = wsDrivers.rowCount + 2;
  for (const asset of standardCharts) {
    if (!asset) continue;
    const imgId = workbook.addImage({ base64: asset.base64, extension: 'png' });
    wsDrivers.addImage(imgId, {
      tl: { col: 0, row: driverChartRow },
      ext: { width: 580, height: 326 },
    });
    driverChartRow += 19;
  }

  // Sheet 4: Empathy Maps (By Role)
  const wsEmpathy = workbook.addWorksheet('Empathy Maps (By Role)');
  wsEmpathy.columns = [
    { width: 24 },
    { width: 12 },
    { width: 15 },
    { width: 17 },
    { width: 34 },
    { width: 34 },
    { width: 32 },
    { width: 34 },
    { width: 34 },
    { width: 34 },
  ];
  const eBanner = wsEmpathy.addRow([
    'Role-Based Empathy Maps (Synthesized by Decoded Role / Entity + Manual Notes)',
  ]);
  styleBannerRow(eBanner);
  wsEmpathy.mergeCells('A1:J1');
  styleHeaderRow(
    wsEmpathy.addRow([
      'Role / Entity',
      'Interviews',
      'With Awareness',
      'Without Awareness',
      'SAYS (Quotes)',
      'THINKS (Knowledge)',
      'FEELS (Attitudes)',
      'DOES (Behaviors)',
      'PAINS (Barriers)',
      'GAINS (Motivations)',
    ])
  );
  for (const item of roleEmpathyItems) {
    const dr = wsEmpathy.addRow([
      item.roleLabel,
      item.interviewCount,
      item.withAwarenessCount,
      item.withoutAwarenessCount,
      item.bullets.says.map((s) => `• ${s}`).join('\n') || '—',
      item.bullets.thinks.map((s) => `• ${s}`).join('\n') || '—',
      item.bullets.feels.map((s) => `• ${s}`).join('\n') || '—',
      item.bullets.does.map((s) => `• ${s}`).join('\n') || '—',
      item.bullets.pains.map((s) => `• ${s}`).join('\n') || '—',
      item.bullets.gains.map((s) => `• ${s}`).join('\n') || '—',
    ]);
    styleDataRow(dr);
  }

  // Sheet 5: Awareness Pathways
  const wsPathways = workbook.addWorksheet('Awareness Pathways');
  wsPathways.columns = [
    { width: 26 },
    { width: 22 },
    { width: 28 },
    { width: 16 },
    { width: 42 },
  ];
  const pBanner = wsPathways.addRow(['Gut Health Awareness Pathways (Product Categories & Linked PP1 Brands)']);
  styleBannerRow(pBanner, 'FF4FA896');
  wsPathways.mergeCells('A1:E1');
  styleHeaderRow(
    wsPathways.addRow([
      'Role / Entity',
      'Awareness Pathway',
      'Product Category',
      'Interview Count',
      'Linked Brands [PP1]',
    ])
  );
  for (const item of roleEmpathyItems) {
    if (item.withAwarenessBranches.length === 0) {
      styleDataRow(
        wsPathways.addRow([item.roleLabel, `With Awareness (${item.withAwarenessCount})`, 'None recorded', 0, '—'])
      );
    } else {
      for (const b of item.withAwarenessBranches) {
        styleDataRow(
          wsPathways.addRow([
            item.roleLabel,
            `With Awareness (${item.withAwarenessCount})`,
            b.label,
            b.count,
            (b.children || []).map((c) => (c.count ? `${c.label} (${c.count})` : c.label)).join(', ') || '—',
          ])
        );
      }
    }
    if (item.withoutAwarenessBranches.length === 0) {
      styleDataRow(
        wsPathways.addRow([item.roleLabel, `Without Awareness (${item.withoutAwarenessCount})`, 'None recorded', 0, '—'])
      );
    } else {
      for (const b of item.withoutAwarenessBranches) {
        styleDataRow(
          wsPathways.addRow([
            item.roleLabel,
            `Without Awareness (${item.withoutAwarenessCount})`,
            b.label,
            b.count,
            (b.children || []).map((c) => (c.count ? `${c.label} (${c.count})` : c.label)).join(', ') || '—',
          ])
        );
      }
    }
  }

  // Sheet 6: Empathy Map Visuals (Embedded PNG Diagrams per Role)
  const wsVisuals = workbook.addWorksheet('Empathy Map Visuals');
  wsVisuals.columns = [{ width: 32 }, { width: 24 }, { width: 24 }, { width: 24 }];
  let visualRowCursor = 1;
  for (let i = 0; i < roleEmpathyItems.length; i++) {
    const item = roleEmpathyItems[i];
    const asset = rolePngs[i];
    const titleRow = wsVisuals.getRow(visualRowCursor);
    titleRow.values = [
      `${item.roleLabel} (${item.interviewCount} Interviews · With Awareness: ${item.withAwarenessCount} · Without Awareness: ${item.withoutAwarenessCount})`,
    ];
    styleBannerRow(titleRow, 'FF528BCA');
    wsVisuals.mergeCells(visualRowCursor, 1, visualRowCursor, 4);
    visualRowCursor++;

    if (asset) {
      const targetWidth = 820;
      const targetHeight = Math.round((asset.height / asset.width) * targetWidth);
      const imgId = workbook.addImage({ base64: asset.base64, extension: 'png' });
      wsVisuals.addImage(imgId, {
        tl: { col: 0, row: visualRowCursor },
        ext: { width: targetWidth, height: targetHeight },
      });
      visualRowCursor += Math.ceil(targetHeight / 19) + 3;
    } else {
      visualRowCursor += 2;
    }
  }

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, `HaruPlate-Step4-Cross-Analysis-${dateStamp()}.xlsx`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 4. Step 4 Word (.docx) Report (Cross-Analysis + Embedded Role Empathy Map PNGs)
// ─────────────────────────────────────────────────────────────────────────────

function docxHeading(
  text: string,
  level: typeof HeadingLevel.HEADING_1 | typeof HeadingLevel.HEADING_2 | typeof HeadingLevel.HEADING_3 = HeadingLevel.HEADING_2
): Paragraph {
  const size = level === HeadingLevel.HEADING_1 ? 32 : level === HeadingLevel.HEADING_2 ? 24 : 21;
  const color = level === HeadingLevel.HEADING_1 ? '1E293B' : level === HeadingLevel.HEADING_2 ? '234B78' : '356399';
  return new Paragraph({
    heading: level,
    spacing: { before: 240, after: 110 },
    children: [new TextRun({ text, bold: true, color, size, font: 'Calibri' })],
  });
}

function docxSubtitle(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 140 },
    children: [new TextRun({ text, color: '64748B', size: 20, font: 'Calibri' })],
  });
}

function docxImageParagraph(asset: RenderedPngAsset, maxWidth = 580): Paragraph {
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

export async function exportStep4DocxWithEmpathyMaps(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap
): Promise<void> {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const resolvedPolarity =
    polarityMap && Object.keys(polarityMap).length > 0
      ? polarityMap
      : buildHeuristicPolarityMap(verified);
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const polarityAgg = computeStep4PolarityAnalytics(verified, resolvedPolarity);
  const roleEmpathyItems = collectRoleEmpathyExportItems(verified);
  const chartSpecs = buildStep4ChartSpecs(verified, activeFormula, resolvedPolarity);

  const [standardCharts, rolePngs] = await Promise.all([
    Promise.all(chartSpecs.map((c) => safeRenderStandardChart(c.spec))),
    Promise.all(roleEmpathyItems.map((item) => renderRoleEmpathyMapPng(item))),
  ]);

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

  const categoryPolarityRows = polarityAgg.byCategory.map((c) => [
    c.label,
    String(c.count),
    `${c.positivePct}%`,
    `${c.neutralPct}%`,
    `${c.negativePct}%`,
    `${c.netScore >= 0 ? '+' : ''}${c.netScore}%`,
  ]);

  const productBrandPolarityRows = polarityAgg.byProductBrand.slice(0, 14).map((pb) => [
    `${pb.label} (${pb.kind === 'brand' ? 'PP1' : 'PP'})`,
    String(pb.count),
    `${pb.positivePct}%`,
    `${pb.neutralPct}%`,
    `${pb.negativePct}%`,
    pb.topDriverNote || '—',
  ]);

  const codedStatementRows = polarityAgg.statements.slice(0, 120).map((s) => [
    s.respondent,
    s.participantRole || 'Unspecified',
    s.statement,
    `${s.dimension} · ${ADKOTM_COLORS[s.dimension].name}`,
    `${s.subCode} (${s.driverNote})`,
    s.polarity,
  ]);

  const children: (Paragraph | Table)[] = [
    docxHeading(
      `HaruPlate Malaysia · Step 4 Cross-Analysis Report (${activeFormula.name})`,
      HeadingLevel.HEADING_1
    ),
    docxSubtitle(
      `Generated ${dateStamp()} · ${verified.length} Human-Verified Interviews · Polarity: ${polarityAgg.positivePct}% Positive / ${polarityAgg.neutralPct}% Neutral / ${polarityAgg.negativePct}% Negative · ${formulas.length} Scoring Models`
    ),
    docxHeading('Section 1: Sentiment & Polarity Overview'),
    docxSubtitle(
      `${polarityAgg.totalStatements} verified ADKOTM statements · Net Score: ${polarityAgg.netScore >= 0 ? '+' : ''}${polarityAgg.netScore}% · Top Positive Driver: ${polarityAgg.topPositiveDriver?.driverNote || '—'} · Top Negative Friction: ${polarityAgg.topNegativeFriction?.driverNote || '—'}`
    ),
    docxHeading('Polarity by ADKOTM Category (D, O, T, M, A, K)', HeadingLevel.HEADING_3),
    docxTable(
      ['ADKOTM Category', 'Statements', '% Positive', '% Neutral', '% Negative', 'Net Score'],
      categoryPolarityRows
    ),
  ];

  if (productBrandPolarityRows.length > 0) {
    children.push(
      docxHeading('Polarity by Product & Brand (PP / PP1)', HeadingLevel.HEADING_3),
      docxTable(
        ['Product / Brand', 'Mentions', '% Positive', '% Neutral', '% Negative', 'Top Signal'],
        productBrandPolarityRows
      )
    );
  }

  if (codedStatementRows.length > 0) {
    children.push(
      docxHeading(
        `Traceable Coded Statements (${codedStatementRows.length}${polarityAgg.statements.length > codedStatementRows.length ? ` of ${polarityAgg.statements.length}` : ''})`,
        HeadingLevel.HEADING_3
      ),
      docxTable(
        ['Respondent', 'Participant Role', 'Extracted Statement', 'ADKOTM Code', 'Sub-Code / Signal', 'Polarity'],
        codedStatementRows
      )
    );
  }

  children.push(docxHeading('Section 2: Tier Distribution, Category Drivers & Charts'));

  for (const chart of standardCharts) {
    if (chart) children.push(docxImageParagraph(chart, 560));
  }

  children.push(
    docxHeading('Section 3: Scoring Formula Models & Decision Matrix'),
    docxTable(['Model', 'Dimensions', 'Tiers', 'Rationale'], formulaRows),
    docxHeading(`Decision Matrix (${matrixRows.length} Verified Interviews)`, HeadingLevel.HEADING_3),
    docxTable(['Participant', 'Role / Entity', 'Venue [IL]', 'Score', 'Tier', 'Breakdown'], matrixRows),
    docxHeading('Section 4: Role-Based Empathy Maps & Gut Health Awareness Pathways')
  );

  for (let i = 0; i < roleEmpathyItems.length; i++) {
    const item = roleEmpathyItems[i];
    const png = rolePngs[i];

    children.push(
      docxHeading(
        `${item.roleLabel} (${item.interviewCount} Verified Interview${item.interviewCount === 1 ? '' : 's'})`,
        HeadingLevel.HEADING_3
      ),
      docxSubtitle(
        `With Gut Health Awareness: ${item.withAwarenessCount} · Without Gut Health Awareness: ${item.withoutAwarenessCount}`
      )
    );

    if (png) {
      children.push(docxImageParagraph(png, 580));
    }

    children.push(
      docxTable(
        ['Quadrant / Pathway', 'Synthesized Insights & Product / Brand Branches'],
        [
          ['SAYS (Quotes)', item.bullets.says.join(' • ') || 'No stated signals'],
          ['THINKS (Knowledge)', item.bullets.thinks.join(' • ') || 'No stated signals'],
          ['FEELS (Attitudes)', item.bullets.feels.join(' • ') || 'No stated signals'],
          ['DOES (Behaviors)', item.bullets.does.join(' • ') || 'No stated signals'],
          ['PAINS (Barriers)', item.bullets.pains.join(' • ') || 'No stated signals'],
          ['GAINS (Motivations)', item.bullets.gains.join(' • ') || 'No stated signals'],
          [
            `With Awareness (${item.withAwarenessCount})`,
            formatBranchesSummary(item.withAwarenessBranches),
          ],
          [
            `Without Awareness (${item.withoutAwarenessCount})`,
            formatBranchesSummary(item.withoutAwarenessBranches),
          ],
        ]
      )
    );
  }

  const doc = new Document({
    creator: 'HaruPlate Malaysia · Empathy Study',
    title: `Step 4 Cross-Analysis & Empathy Maps Report — ${activeFormula.name}`,
    sections: [{ children }],
  });

  const blob = await Packer.toBlob(doc);
  triggerBlobDownload(blob, `HaruPlate-Step4-Cross-Analysis-Report-${dateStamp()}.docx`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. Step 4 PDF Report via jsPDF + autoTable (with Role Empathy Map PNGs)
// ─────────────────────────────────────────────────────────────────────────────

function createPdfDoc(bannerLabel: string, title: string, subtitle: string): { doc: jsPDF; y: number } {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setFillColor(82, 139, 202);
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

function pdfSectionTitle(doc: jsPDF, text: string, y: number, subtitle?: string): number {
  const pageH = doc.internal.pageSize.getHeight();
  let curY = y;
  if (curY > pageH - 26) {
    doc.addPage();
    curY = 18;
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(35, 75, 120);
  doc.text(text, 14, curY);
  curY += 5.5;
  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(100, 116, 139);
    doc.text(subtitle, 14, curY);
    curY += 5;
  }
  return curY;
}

function pdfAddImage(doc: jsPDF, asset: RenderedPngAsset, y: number, maxW = 182): number {
  const pageH = doc.internal.pageSize.getHeight();
  const h = Math.min(130, (asset.height / asset.width) * maxW);
  let curY = y;
  if (curY + h > pageH - 20) {
    doc.addPage();
    curY = 18;
  }
  doc.addImage(asset.dataUrl, 'PNG', 14, curY, maxW, h, undefined, 'FAST');
  return curY + h + 7;
}

function pdfAddTable(doc: jsPDF, headers: string[], rows: string[][], y: number): number {
  const pageH = doc.internal.pageSize.getHeight();
  let startY = y;
  if (startY > pageH - 30) {
    doc.addPage();
    startY = 18;
  }
  autoTable(doc, {
    startY,
    head: [headers],
    body: rows,
    margin: { left: 14, right: 14 },
    styles: {
      fontSize: 8,
      cellPadding: 2.4,
      textColor: [30, 41, 59],
      lineColor: [226, 230, 228],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [234, 241, 250],
      textColor: [30, 41, 59],
      fontStyle: 'bold',
    },
    alternateRowStyles: { fillColor: [250, 252, 251] },
  });
  const finalY = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable?.finalY;
  return (finalY ?? startY + 20) + 8;
}

export async function exportStep4PdfWithEmpathyMaps(
  records: InterviewRecord[],
  formulas: CrossAnalysisFormula[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap
): Promise<void> {
  const verified = records.filter(isHumanVerifiedRecord);
  const engine = new CrossAnalysisEngine();
  const resolvedPolarity =
    polarityMap && Object.keys(polarityMap).length > 0
      ? polarityMap
      : buildHeuristicPolarityMap(verified);
  const rows = verified.map((r) => engine.evaluateRecord(r, activeFormula));
  const polarityAgg = computeStep4PolarityAnalytics(verified, resolvedPolarity);
  const roleEmpathyItems = collectRoleEmpathyExportItems(verified);
  const chartSpecs = buildStep4ChartSpecs(verified, activeFormula, resolvedPolarity);

  const [standardCharts, rolePngs] = await Promise.all([
    Promise.all(chartSpecs.map((c) => safeRenderStandardChart(c.spec))),
    Promise.all(roleEmpathyItems.map((item) => renderRoleEmpathyMapPng(item))),
  ]);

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

  const categoryPolarityRows = polarityAgg.byCategory.map((c) => [
    c.label,
    String(c.count),
    `${c.positivePct}%`,
    `${c.neutralPct}%`,
    `${c.negativePct}%`,
    `${c.netScore >= 0 ? '+' : ''}${c.netScore}%`,
  ]);

  const productBrandPolarityRows = polarityAgg.byProductBrand.slice(0, 12).map((pb) => [
    `${pb.label} (${pb.kind === 'brand' ? 'PP1' : 'PP'})`,
    String(pb.count),
    `${pb.positivePct}%`,
    `${pb.neutralPct}%`,
    `${pb.negativePct}%`,
    pb.topDriverNote || '—',
  ]);

  const codedStatementRows = polarityAgg.statements.slice(0, 90).map((s) => [
    s.respondent,
    s.participantRole || 'Unspecified',
    s.statement,
    `${s.dimension} · ${ADKOTM_COLORS[s.dimension].name}`,
    `${s.subCode} (${s.driverNote})`,
    s.polarity,
  ]);

  const { doc, y: startY } = createPdfDoc(
    'HaruPlate Malaysia · Step 4 Complete Report',
    `Cross-Analysis & Sentiment Polarity — ${activeFormula.name}`,
    `Generated ${dateStamp()} · ${verified.length} Verified Interviews · ${polarityAgg.positivePct}% Positive / ${polarityAgg.neutralPct}% Neutral / ${polarityAgg.negativePct}% Negative`
  );

  let y = startY;
  y = pdfSectionTitle(
    doc,
    '1. Sentiment & Polarity Breakdown',
    y,
    `${polarityAgg.totalStatements} statements · Net Score: ${polarityAgg.netScore >= 0 ? '+' : ''}${polarityAgg.netScore}% · Top +: ${polarityAgg.topPositiveDriver?.driverNote || '—'} · Top -: ${polarityAgg.topNegativeFriction?.driverNote || '—'}`
  );
  y = pdfAddTable(
    doc,
    ['ADKOTM Category', 'Stmts', '% Positive', '% Neutral', '% Negative', 'Net Score'],
    categoryPolarityRows,
    y
  );
  if (productBrandPolarityRows.length > 0) {
    y = pdfAddTable(
      doc,
      ['Product / Brand (PP/PP1)', 'Mentions', '% Positive', '% Neutral', '% Negative', 'Top Signal'],
      productBrandPolarityRows,
      y
    );
  }
  if (codedStatementRows.length > 0) {
    y = pdfAddTable(
      doc,
      ['Respondent', 'Participant Role', 'Extracted Statement', 'ADKOTM Code', 'Sub-Code / Signal', 'Polarity'],
      codedStatementRows,
      y
    );
  }

  y = pdfSectionTitle(doc, '2. Tier Distribution, Category Drivers & Charts', y);
  for (const chart of standardCharts) {
    if (chart) y = pdfAddImage(doc, chart, y, 182);
  }

  y = pdfSectionTitle(doc, '3. Scoring Formula Models', y);
  y = pdfAddTable(doc, ['Model', 'Dimensions', 'Tiers', 'Rationale'], formulaRows, y);

  y = pdfSectionTitle(doc, `4. Decision Matrix (${matrixRows.length} Verified)`, y);
  y = pdfAddTable(
    doc,
    ['Participant', 'Role / Entity', 'Venue [IL]', 'Score', 'Tier', 'Breakdown'],
    matrixRows,
    y
  );

  y = pdfSectionTitle(doc, '5. Role-Based Empathy Maps & Awareness Pathways', y);
  for (let i = 0; i < roleEmpathyItems.length; i++) {
    const item = roleEmpathyItems[i];
    const png = rolePngs[i];

    y = pdfSectionTitle(
      doc,
      `${item.roleLabel} (${item.interviewCount} Verified Interview${item.interviewCount === 1 ? '' : 's'})`,
      y,
      `With Awareness: ${item.withAwarenessCount} · Without Awareness: ${item.withoutAwarenessCount}`
    );

    if (png) {
      y = pdfAddImage(doc, png, y, 182);
    }

    y = pdfAddTable(
      doc,
      ['Quadrant / Pathway', 'Synthesized Insights & Product / Brand Branches'],
      [
        ['SAYS', item.bullets.says.join(' • ') || 'No stated signals'],
        ['THINKS', item.bullets.thinks.join(' • ') || 'No stated signals'],
        ['FEELS', item.bullets.feels.join(' • ') || 'No stated signals'],
        ['DOES', item.bullets.does.join(' • ') || 'No stated signals'],
        ['PAINS', item.bullets.pains.join(' • ') || 'No stated signals'],
        ['GAINS', item.bullets.gains.join(' • ') || 'No stated signals'],
        [
          `With Awareness (${item.withAwarenessCount})`,
          formatBranchesSummary(item.withAwarenessBranches),
        ],
        [
          `Without Awareness (${item.withoutAwarenessCount})`,
          formatBranchesSummary(item.withoutAwarenessBranches),
        ],
      ],
      y
    );
  }

  doc.save(`HaruPlate-Step4-Cross-Analysis-Report-${dateStamp()}.pdf`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. Step 4 Charts (.png) ZIP (Standard Charts + One PNG per Role Empathy Map)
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
    lv.setUint32(14, checksum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    localHeader.set(nameBytes, 30);
    localParts.push(localHeader, data);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, checksum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);
    centralParts.push(centralHeader);

    offset += localHeader.length + data.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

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

export async function exportStep4ChartsZipWithEmpathyMaps(
  records: InterviewRecord[],
  activeFormula: CrossAnalysisFormula,
  polarityMap?: StatementPolarityMap
): Promise<number> {
  const verified = records.filter(isHumanVerifiedRecord);
  const specs = buildStep4ChartSpecs(verified, activeFormula, polarityMap);
  const roleEmpathyItems = collectRoleEmpathyExportItems(verified);

  const zipEntries: { name: string; data: Uint8Array }[] = [];

  for (const item of specs) {
    const asset = await safeRenderStandardChart(item.spec);
    if (!asset) continue;
    zipEntries.push({ name: item.filename, data: asset.uint8 });
  }

  const usedSlugs = new Set<string>();
  for (const roleItem of roleEmpathyItems) {
    const asset = await renderRoleEmpathyMapPng(roleItem);
    if (!asset) continue;
    let slug = roleItem.roleSlug;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${roleItem.roleSlug}-${suffix++}`;
    }
    usedSlugs.add(slug);
    zipEntries.push({ name: `empathy-map-${slug}.png`, data: asset.uint8 });
  }

  if (zipEntries.length === 0) return 0;
  const zipBytes = buildStoreZip(zipEntries);
  const zipBlob = new Blob([zipBytes.buffer as ArrayBuffer], { type: 'application/zip' });
  triggerBlobDownload(zipBlob, `HaruPlate-Step4-Charts-${dateStamp()}.zip`);
  return zipEntries.length;
}
