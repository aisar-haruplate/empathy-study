import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  DoughnutController,
  Legend,
  LinearScale,
  PieController,
  Title,
  Tooltip,
  type ChartConfiguration,
  type Plugin,
} from 'chart.js';
import { sanitizeExportFilename } from './chartExport';

Chart.register(
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  DoughnutController,
  Legend,
  LinearScale,
  PieController,
  Title,
  Tooltip
);

export const SHEETS_CHART_PALETTE = [
  '#528BCA', // HaruPlate Cornflower Blue / Sheets Blue
  '#4FA896', // HaruPlate Mint Green / Sheets Green
  '#E5B822', // HaruPlate Sunburst Yellow / Sheets Amber
  '#D97A75', // HaruPlate Coral / Sheets Red
  '#7E8CE0', // Soft Periwinkle
  '#7B8C84', // Sage Slate
  '#4285F4', // Google Blue
  '#34A853', // Google Green
  '#FBBC04', // Google Yellow
  '#EA4335', // Google Coral
] as const;

export type StandardChartType =
  | 'pie'
  | 'doughnut'
  | 'horizontalBar'
  | 'bar'
  | 'stackedBar'
  | 'groupedBar';

export interface StandardChartDataset {
  label: string;
  data: number[];
  backgroundColor?: string | string[];
}

export interface StandardChartSpec {
  title: string;
  subtitle?: string;
  type: StandardChartType;
  labels: string[];
  datasets: StandardChartDataset[];
  xAxisTitle?: string;
  yAxisTitle?: string;
  valueSuffix?: string;
  showPercentages?: boolean;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeExportFilename(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

function truncateLabel(label: string, maxLen = 30): string {
  const clean = String(label || '').trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}...` : clean;
}

/**
 * Wraps long x-axis labels into clean multi-line arrays for Chart.js so vertical bar
 * charts display full product/category names without ugly ellipsis clipping.
 */
function wrapAxisLabel(label: string, maxCharsPerLine = 15, maxLines = 2): string | string[] {
  const clean = String(label || '').trim();
  if (clean.length <= maxCharsPerLine) return clean;
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        current = word;
      } else {
        lines.push(word.slice(0, maxCharsPerLine));
        current = word.slice(maxCharsPerLine);
      }
      if (lines.length >= maxLines - 1) {
        break;
      }
    }
  }
  const remainingIdx = words.length > 0 ? words.indexOf(current.split(' ')[0]) : -1;
  if (lines.length >= maxLines - 1 && remainingIdx >= 0) {
    const tail = current || '';
    if (tail) lines.push(tail.length > maxCharsPerLine + 4 ? `${tail.slice(0, maxCharsPerLine + 2)}...` : tail);
  } else if (current) {
    lines.push(current);
  }
  return lines.length > 1 ? lines.slice(0, maxLines) : lines[0] || clean;
}

/**
 * Renders a crisp, standard Google Sheets / Excel-style 2x Retina PNG Blob
 * directly from structured chart data via an off-screen Chart.js canvas.
 */
export async function renderStandardChartBlob(
  spec: StandardChartSpec
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const isPieLike = spec.type === 'pie' || spec.type === 'doughnut';
  const isHorizontal = spec.type === 'horizontalBar' || spec.type === 'stackedBar';
  const isStacked = spec.type === 'stackedBar';

  const rowCount = Math.max(1, spec.labels.length);
  const width = 960;
  const height = isPieLike
    ? 540
    : isHorizontal
    ? Math.max(460, Math.min(820, 190 + rowCount * 42))
    : 580;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;

  const displayLabels = isHorizontal || isPieLike
    ? spec.labels.map((l) => truncateLabel(l, 34))
    : spec.labels.map((l) => wrapAxisLabel(l, 15, 2));
  const suffix = spec.valueSuffix || '';
  const isPercentScale = suffix === '%';

  const pieTotal = isPieLike
    ? Math.max(
        1,
        (spec.datasets[0]?.data || []).reduce((sum, v) => sum + (Number(v) || 0), 0)
      )
    : 1;

  const normalizedDatasets = spec.datasets.map((ds, dsIdx) => {
    const defaultColors = isPieLike || spec.datasets.length === 1
      ? spec.labels.map((_, i) => SHEETS_CHART_PALETTE[i % SHEETS_CHART_PALETTE.length])
      : SHEETS_CHART_PALETTE[dsIdx % SHEETS_CHART_PALETTE.length];

    return {
      label: ds.label,
      data: ds.data.map((v) => (Number.isFinite(v) ? v : 0)),
      backgroundColor: ds.backgroundColor || defaultColors,
      borderColor: isPieLike ? '#FFFFFF' : 'transparent',
      borderWidth: isPieLike ? 2 : 0,
      borderRadius: isPieLike ? 0 : isStacked ? 3 : 6,
      maxBarThickness: isHorizontal ? 28 : 44,
    };
  });

  // Custom plugin: crisp #FFFFFF card background, subtle border, footer watermark, and direct value/percentage data labels
  const sheetsFrameAndLabelsPlugin: Plugin = {
    id: 'sheetsFrameAndLabels',
    beforeDraw(chart) {
      const { ctx, width: w, height: h } = chart;
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.strokeStyle = '#E5E7EB';
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
      ctx.restore();
    },
    afterDatasetsDraw(chart) {
      const { ctx, width: w, height: h } = chart;
      ctx.save();

      // 1. Draw crisp value / percentage labels directly on bars or pie/donut slices
      if (isPieLike) {
        const meta = chart.getDatasetMeta(0);
        const rawData = (chart.data.datasets[0]?.data || []) as number[];
        ctx.font = '600 12px Inter, Roboto, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        meta.data.forEach((arc: any, idx: number) => {
          const val = Number(rawData[idx] || 0);
          if (val <= 0) return;
          const pct = Math.round((val / pieTotal) * 100);
          if (pct < 6) return;
          const pos = arc.tooltipPosition();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(`${pct}%`, pos.x, pos.y - 6);
          ctx.font = '500 10px Inter, Roboto, -apple-system, sans-serif';
          ctx.fillText(`(${val})`, pos.x, pos.y + 8);
          ctx.font = '600 12px Inter, Roboto, -apple-system, sans-serif';
        });
      } else if (isStacked) {
        // Draw totals at the right end of each stacked horizontal bar
        ctx.font = '600 12px Inter, Roboto, -apple-system, sans-serif';
        ctx.fillStyle = '#1E293B';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';

        const numLabels = spec.labels.length;
        for (let i = 0; i < numLabels; i++) {
          let rowSum = 0;
          let maxX = 0;
          let yPos = 0;
          chart.data.datasets.forEach((ds, dsIdx) => {
            const val = Number((ds.data as number[])[i] || 0);
            rowSum += val;
            const bar = chart.getDatasetMeta(dsIdx).data[i] as any;
            if (bar) {
              maxX = Math.max(maxX, bar.x);
              yPos = bar.y;
            }
          });
          if (rowSum > 0 && maxX > 0) {
            ctx.fillText(`${rowSum}${suffix}`, maxX + 8, yPos);
          }
        }
      } else {
        // Horizontal or Vertical standard / grouped bars
        ctx.font = '600 12px Inter, Roboto, -apple-system, sans-serif';
        ctx.fillStyle = '#1E293B';
        chart.data.datasets.forEach((ds, dsIdx) => {
          const meta = chart.getDatasetMeta(dsIdx);
          meta.data.forEach((bar: any, idx: number) => {
            const val = Number((ds.data as number[])[idx] || 0);
            if (val <= 0) return;
            const labelText = spec.showPercentages
              ? `${val}${suffix}`
              : `${val}${suffix}`;
            if (isHorizontal) {
              ctx.textAlign = 'left';
              ctx.textBaseline = 'middle';
              const clampedX = Math.min(chart.chartArea.right + 44, bar.x + 8);
              ctx.fillText(labelText, clampedX, bar.y);
            } else {
              ctx.textAlign = 'center';
              ctx.textBaseline = 'bottom';
              const clampedY = Math.max(chart.chartArea.top + 13, bar.y - 6);
              ctx.fillText(labelText, bar.x, clampedY);
            }
          });
        });
      }

      // 2. Footer divider & HaruPlate Malaysia watermark
      const footerY = h - 32;
      ctx.beginPath();
      ctx.moveTo(28, footerY);
      ctx.lineTo(w - 28, footerY);
      ctx.strokeStyle = '#F1F5F9';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = '600 11px Inter, Roboto, -apple-system, sans-serif';
      ctx.fillStyle = '#64748B';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('HaruPlate Malaysia · Empathy Study', 28, h - 15);

      ctx.font = '500 10px Inter, Roboto, -apple-system, sans-serif';
      ctx.fillStyle = '#94A3B8';
      ctx.textAlign = 'right';
      ctx.fillText(new Date().toISOString().slice(0, 10), w - 28, h - 15);

      ctx.restore();
    },
  };

  const chartJsType =
    spec.type === 'pie'
      ? 'pie'
      : spec.type === 'doughnut'
      ? 'doughnut'
      : 'bar';

  const config: ChartConfiguration = {
    type: chartJsType,
    data: {
      labels: displayLabels,
      datasets: normalizedDatasets,
    },
    options: {
      responsive: false,
      animation: false,
      devicePixelRatio: 2,
      indexAxis: isHorizontal ? 'y' : 'x',
      layout: {
        padding: {
          top: 24,
          right: isHorizontal ? 64 : 32,
          bottom: 44,
          left: 28,
        },
      },
      plugins: {
        title: {
          display: true,
          text: spec.subtitle ? [spec.title, spec.subtitle] : spec.title,
          align: 'start',
          color: '#1E293B',
          font: {
            family: 'Roboto, Inter, -apple-system, sans-serif',
            size: 16,
            weight: 'bold',
          },
          padding: { top: 0, bottom: 18 },
        },
        legend: {
          display: isPieLike || spec.datasets.length > 1,
          position: isPieLike ? 'right' : 'top',
          align: isPieLike ? 'center' : 'start',
          labels: {
            color: '#334155',
            usePointStyle: true,
            pointStyle: 'circle',
            boxWidth: 10,
            padding: 14,
            font: {
              family: 'Inter, Roboto, -apple-system, sans-serif',
              size: 12,
              weight: 500,
            },
            ...(isPieLike
              ? {
                  generateLabels(chart) {
                    const ds = chart.data.datasets[0];
                    const bg = ds?.backgroundColor as string[];
                    const vals = (ds?.data || []) as number[];
                    return (chart.data.labels || []).map((lbl, idx) => {
                      const v = Number(vals[idx] || 0);
                      const pct = Math.round((v / pieTotal) * 100);
                      return {
                        text: `${String(lbl)} — ${v} (${pct}%)`,
                        fillStyle: Array.isArray(bg)
                          ? bg[idx % bg.length]
                          : SHEETS_CHART_PALETTE[idx % SHEETS_CHART_PALETTE.length],
                        strokeStyle: '#FFFFFF',
                        lineWidth: 1,
                        index: idx,
                      };
                    });
                  },
                }
              : {}),
          },
        },
        tooltip: { enabled: false },
      },
      ...(isPieLike
        ? {}
        : {
            scales: {
              x: {
                stacked: isStacked,
                beginAtZero: true,
                ...(isHorizontal ? { grace: '18%' } : {}),
                grid: {
                  color: '#F1F5F9',
                  display: isHorizontal,
                },
                border: { color: '#CBD5E1' },
                ticks: {
                  color: '#475569',
                  precision: 0,
                  autoSkip: false,
                  maxRotation: 0,
                  minRotation: 0,
                  font: { family: 'Inter, Roboto, sans-serif', size: 11 },
                },
                title: spec.xAxisTitle
                  ? {
                      display: true,
                      text: spec.xAxisTitle,
                      color: '#64748B',
                      font: { family: 'Inter, Roboto, sans-serif', size: 11, weight: 'bold' },
                    }
                  : undefined,
              },
              y: {
                stacked: isStacked,
                beginAtZero: true,
                ...(!isHorizontal
                  ? isPercentScale
                    ? { max: 118 }
                    : { grace: '24%' }
                  : {}),
                grid: {
                  color: '#F1F5F9',
                  display: !isHorizontal,
                },
                border: { color: '#CBD5E1' },
                ticks: {
                  color: '#1E293B',
                  precision: 0,
                  ...(!isHorizontal && isPercentScale
                    ? {
                        stepSize: 20,
                        callback: (value: string | number) => {
                          const n = Number(value);
                          return n <= 100 ? `${n}%` : '';
                        },
                      }
                    : {}),
                  font: { family: 'Inter, Roboto, sans-serif', size: 12, weight: 500 },
                },
                title: spec.yAxisTitle
                  ? {
                      display: true,
                      text: spec.yAxisTitle,
                      color: '#64748B',
                      font: { family: 'Inter, Roboto, sans-serif', size: 11, weight: 'bold' },
                    }
                  : undefined,
              },
            },
          }),
    },
    plugins: [sheetsFrameAndLabelsPlugin],
  };

  const chart = new Chart(canvas, config);
  chart.draw();

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/png');
  });

  chart.destroy();
  return blob;
}

export async function downloadStandardChartPng(
  spec: StandardChartSpec,
  filename?: string
): Promise<boolean> {
  const blob = await renderStandardChartBlob(spec);
  if (!blob) return false;
  triggerBlobDownload(blob, filename || spec.title);
  return true;
}

export async function copyStandardChartToClipboard(
  spec: StandardChartSpec,
  fallbackFilename?: string
): Promise<'copied' | 'downloaded_fallback' | 'failed'> {
  const blob = await renderStandardChartBlob(spec);
  if (!blob) return 'failed';

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.write === 'function' &&
      typeof ClipboardItem !== 'undefined'
    ) {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return 'copied';
    }
  } catch (err) {
    console.warn('[sheetsChartExport] Clipboard write blocked; falling back to PNG download:', err);
  }

  triggerBlobDownload(blob, fallbackFilename || spec.title);
  return 'downloaded_fallback';
}
