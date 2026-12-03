import { toBlob } from 'html-to-image';

/**
 * High-resolution (2x Retina) Chart-to-PNG & Clipboard Export Utility using html-to-image.
 * - Forces all IntersectionObserver scroll-triggered animations to 100% before capture
 * - Automatically excludes [data-export-ignore="true"] buttons from the snapshot
 * - Composites onto a clean #FFFFFF presentation card with padding & "HaruPlate Malaysia · Empathy Study" footer
 */

export const FORCE_CHART_REVEAL_EVENT = 'empathy_force_chart_reveal';

export function sanitizeExportFilename(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
  const dateStr = new Date().toISOString().slice(0, 10);
  const base = slug.startsWith('haruplate-') ? slug : `haruplate-${slug || 'chart'}`;
  return `${base}-${dateStr}.png`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const dlUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = dlUrl;
  a.download = sanitizeExportFilename(filename);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(dlUrl), 1200);
}

/**
 * Captures a DOM chart card via html-to-image at 2x pixelRatio and frames it
 * on a crisp #FFFFFF presentation card with "HaruPlate Malaysia · Empathy Study" footer.
 */
export async function renderElementToPresentationBlob(
  element: HTMLElement | null
): Promise<Blob | null> {
  if (!element || typeof window === 'undefined') return null;

  // 1. Force all scroll-triggered chart animations to 100% before capture
  window.dispatchEvent(new Event(FORCE_CHART_REVEAL_EVENT));
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

  // 2. Temporarily render in Light presentation mode so copied/exported PNGs always have crisp #FFFFFF slides
  const root = document.documentElement;
  const wasDark = root.classList.contains('dark');
  if (wasDark) {
    root.classList.remove('dark');
    await new Promise((r) => requestAnimationFrame(r));
  }

  let rawBlob: Blob | null = null;
  try {
    rawBlob = await toBlob(element, {
      pixelRatio: 2,
      backgroundColor: '#FFFFFF',
      cacheBust: true,
      filter: (node) => {
        if (node instanceof HTMLElement && node.dataset?.exportIgnore === 'true') {
          return false;
        }
        return true;
      },
    });
  } catch (err) {
    console.warn('[chartExport] html-to-image capture failed:', err);
    return null;
  } finally {
    if (wasDark) {
      root.classList.add('dark');
    }
  }

  if (!rawBlob) return null;

  // 3. Frame the 2x image onto a clean presentation canvas with subtle border, padding & footer watermark
  const imgUrl = URL.createObjectURL(rawBlob);
  return new Promise<Blob | null>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const scale = 2;
        const pad = 24 * scale;
        const footerH = 34 * scale;
        const totalW = img.width + pad * 2;
        const totalH = img.height + pad * 2 + footerH;

        const canvas = document.createElement('canvas');
        canvas.width = totalW;
        canvas.height = totalH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(imgUrl);
          resolve(rawBlob);
          return;
        }

        // Crisp white presentation card background
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, totalW, totalH);

        // Subtle outer border
        ctx.strokeStyle = '#E2E6E4';
        ctx.lineWidth = scale;
        ctx.strokeRect(scale / 2, scale / 2, totalW - scale, totalH - scale);

        // Draw captured 2x chart card
        ctx.drawImage(img, pad, pad);

        // Footer divider & HaruPlate Malaysia watermark
        const footerY = totalH - footerH;
        ctx.beginPath();
        ctx.moveTo(pad, footerY);
        ctx.lineTo(totalW - pad, footerY);
        ctx.strokeStyle = '#EEF1F0';
        ctx.lineWidth = scale;
        ctx.stroke();

        ctx.font = `600 ${11 * scale}px Inter, Roboto, -apple-system, sans-serif`;
        ctx.fillStyle = '#64748B';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'left';
        ctx.fillText('HaruPlate Malaysia · Empathy Study', pad, footerY + footerH / 2);

        ctx.font = `500 ${10 * scale}px Inter, Roboto, -apple-system, sans-serif`;
        ctx.fillStyle = '#94A3B8';
        ctx.textAlign = 'right';
        ctx.fillText(new Date().toISOString().slice(0, 10), totalW - pad, footerY + footerH / 2);

        URL.revokeObjectURL(imgUrl);
        canvas.toBlob((framedBlob) => resolve(framedBlob || rawBlob), 'image/png');
      } catch {
        URL.revokeObjectURL(imgUrl);
        resolve(rawBlob);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(imgUrl);
      resolve(rawBlob);
    };
    img.src = imgUrl;
  });
}

export async function downloadChartAsPng(
  element: HTMLElement | null,
  filename: string
): Promise<boolean> {
  const blob = await renderElementToPresentationBlob(element);
  if (!blob) return false;
  triggerBlobDownload(blob, filename);
  return true;
}

export const exportElementAsPng = downloadChartAsPng;

export async function copyElementImageToClipboard(
  element: HTMLElement | null,
  fallbackFilename: string
): Promise<'copied' | 'downloaded_fallback' | 'failed'> {
  const blob = await renderElementToPresentationBlob(element);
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
    console.warn('[chartExport] Clipboard write blocked; falling back to PNG download:', err);
  }

  // Graceful fallback: download PNG directly if clipboard API is unavailable or denied
  triggerBlobDownload(blob, fallbackFilename);
  return 'downloaded_fallback';
}

/**
 * Sequentially exports every visible [data-exportable-chart] container inside the active view.
 */
export async function exportAllVisibleChartsAsPng(
  root: HTMLElement | Document = document
): Promise<{ count: number; names: string[] }> {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>('[data-exportable-chart]')).filter(
    (el) => {
      const rect = el.getBoundingClientRect();
      return rect.width > 40 && rect.height > 40;
    }
  );

  const exportedNames: string[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const name = node.getAttribute('data-export-name') || `chart-${i + 1}`;
    const ok = await exportElementAsPng(node, name);
    if (ok) exportedNames.push(name);
    if (i < nodes.length - 1) {
      await new Promise((r) => setTimeout(r, 240));
    }
  }

  return { count: exportedNames.length, names: exportedNames };
}

// ─────────────────────────────────────────────────────────────────────────────
// Structured SVG/PNG Chart Exporters (used by AnalysisCharts & Bento Cards)
// ─────────────────────────────────────────────────────────────────────────────

export interface ExportChartOptions {
  title: string;
  code?: string;
  subtitle?: string;
  chartType: 'pie' | 'bar';
  data: { label: string; count: number; color: string }[];
  total: number;
}

export async function exportChartAsPng(options: ExportChartOptions): Promise<void> {
  const blob = await renderChartToBlob(options);
  if (!blob) return;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = sanitizeExportFilename(`${options.title}-${options.chartType}`);
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export async function copyChartToClipboard(options: ExportChartOptions): Promise<boolean> {
  try {
    const blob = await renderChartToBlob(options);
    if (!blob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    return true;
  } catch (err) {
    console.warn('Clipboard write error:', err);
    return false;
  }
}

export function exportChartAsSvg(options: ExportChartOptions): void {
  const svgString = buildExportableSvg(options);
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeName = options.title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
  a.download = `${safeName}_${options.chartType}_vector.svg`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildExportableSvg(options: ExportChartOptions): string {
  const { title, code, subtitle, chartType, data, total } = options;
  const width = 640;
  const legendRows = Math.min(data.length, 12);
  const height = 360 + legendRows * 24;

  let chartGraphics = '';

  if (chartType === 'pie') {
    const cx = 170;
    const cy = 200;
    const rOuter = 85;
    const rInner = 48;

    if (data.length === 1) {
      chartGraphics = `
        <circle cx="${cx}" cy="${cy}" r="${(rOuter + rInner) / 2}" fill="none" stroke="${data[0].color}" stroke-width="${rOuter - rInner}" />
        <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="20" font-weight="bold" fill="#1c1917" font-family="Inter,Roboto,sans-serif">${data[0].count}</text>
        <text x="${cx}" y="${cy + 18}" text-anchor="middle" font-size="11" font-weight="600" fill="#64748B" font-family="Inter,Roboto,sans-serif">100%</text>
      `;
    } else {
      let accum = 0;
      const paths = data.map((d) => {
        const rawAngle = total > 0 ? (d.count / total) * 360 : 0;
        const angle = Math.min(rawAngle, 359.99);
        const startAngle = accum;
        const endAngle = accum + angle;
        accum += rawAngle;

        const startRad = ((startAngle - 90) * Math.PI) / 180;
        const endRad = ((endAngle - 90) * Math.PI) / 180;

        const x1 = cx + rOuter * Math.cos(startRad);
        const y1 = cy + rOuter * Math.sin(startRad);
        const x2 = cx + rOuter * Math.cos(endRad);
        const y2 = cy + rOuter * Math.sin(endRad);

        const x3 = cx + rInner * Math.cos(endRad);
        const y3 = cy + rInner * Math.sin(endRad);
        const x4 = cx + rInner * Math.cos(startRad);
        const y4 = cy + rInner * Math.sin(startRad);

        const largeArc = angle > 180 ? 1 : 0;
        const p = `M ${x1} ${y1} A ${rOuter} ${rOuter} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${rInner} ${rInner} 0 ${largeArc} 0 ${x4} ${y4} Z`;

        return `<path d="${p}" fill="${d.color}" stroke="#ffffff" stroke-width="2" />`;
      });

      chartGraphics = `
        ${paths.join('\n')}
        <circle cx="${cx}" cy="${cy}" r="${rInner}" fill="#ffffff" />
        <text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="22" font-weight="bold" fill="#1E293B" font-family="Inter,Roboto,sans-serif">${total}</text>
        <text x="${cx}" y="${cy + 16}" text-anchor="middle" font-size="10" font-weight="bold" fill="#64748B" font-family="Inter,Roboto,sans-serif" letter-spacing="1">SIGNALS</text>
      `;
    }
  } else {
    const maxVal = Math.max(...data.map((d) => d.count), 1);
    const startY = 120;
    const barHeight = 22;
    const gap = 8;
    const maxBarW = 200;

    const bars = data.slice(0, 8).map((d, i) => {
      const y = startY + i * (barHeight + gap);
      const w = Math.max(Math.round((d.count / maxVal) * maxBarW), 6);
      return `
        <rect x="70" y="${y}" width="${w}" height="${barHeight}" rx="6" fill="${d.color}" />
        <text x="${70 + w + 8}" y="${y + 15}" font-size="11" font-weight="bold" fill="#1E293B" font-family="Inter,Roboto,sans-serif">${d.count}</text>
      `;
    });

    chartGraphics = bars.join('\n');
  }

  const legendX = 330;
  let legendY = 130;
  const legendItems = data.slice(0, 12).map((d) => {
    const pct = total > 0 ? Math.round((d.count / total) * 100) : 0;
    const item = `
      <circle cx="${legendX + 6}" cy="${legendY + 6}" r="5" fill="${d.color}" />
      <text x="${legendX + 18}" y="${legendY + 10}" font-size="12" font-weight="600" fill="#1E293B" font-family="Inter,Roboto,sans-serif">${escapeXml(d.label)}</text>
      <text x="${width - 40}" y="${legendY + 10}" text-anchor="end" font-size="12" font-weight="bold" fill="#1E293B" font-family="Inter,Roboto,sans-serif">${d.count} <tspan fill="#64748B" font-weight="normal">(${pct}%)</tspan></text>
    `;
    legendY += 24;
    return item;
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect x="0.5" y="0.5" width="${width - 1}" height="${height - 1}" fill="#ffffff" rx="20" stroke="#E2E6E4" stroke-width="1" />
  <rect x="24" y="24" width="${width - 48}" height="70" rx="12" fill="#F2F5F3" />
  <text x="40" y="46" font-size="10" font-weight="bold" fill="#528BCA" font-family="Inter,Roboto,sans-serif" letter-spacing="1">HARUPLATE MALAYSIA · EMPATHY STUDY</text>
  ${code ? `<rect x="40" y="56" width="36" height="18" rx="9" fill="#EAF1FA" /><text x="58" y="69" text-anchor="middle" font-size="10" font-weight="bold" fill="#356399" font-family="Inter,Roboto,sans-serif">${code}</text>` : ''}
  <text x="${code ? 86 : 40}" y="70" font-size="15" font-weight="bold" fill="#1E293B" font-family="Inter,Roboto,sans-serif">${escapeXml(title)}</text>
  ${subtitle ? `<text x="40" y="86" font-size="11" fill="#64748B" font-family="Inter,Roboto,sans-serif">${escapeXml(subtitle)}</text>` : ''}
  <text x="${width - 40}" y="65" text-anchor="end" font-size="11" font-weight="bold" fill="#64748B" font-family="Inter,Roboto,sans-serif">Total: ${total}</text>
  ${chartGraphics}
  <text x="${legendX}" y="116" font-size="10" font-weight="bold" fill="#64748B" font-family="Inter,Roboto,sans-serif" letter-spacing="1">BREAKDOWN &amp; COVERAGE</text>
  ${legendItems.join('\n')}
  <line x1="24" y1="${height - 35}" x2="${width - 24}" y2="${height - 35}" stroke="#EEF1F0" stroke-width="1" />
  <text x="24" y="${height - 15}" font-size="10" font-weight="600" fill="#64748B" font-family="Inter,Roboto,sans-serif">HaruPlate Malaysia · Empathy Study</text>
  <text x="${width - 24}" y="${height - 15}" text-anchor="end" font-size="10" font-family="Inter,Roboto,sans-serif" fill="#94A3B8">${new Date().toISOString().split('T')[0]}</text>
</svg>`;
}

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

async function renderChartToBlob(options: ExportChartOptions): Promise<Blob | null> {
  const svgString = buildExportableSvg(options);
  const blobSvg = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blobSvg);

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        resolve(null);
        return;
      }
      ctx.scale(scale, scale);
      ctx.drawImage(img, 0, 0);
      URL.revokeObjectURL(url);

      canvas.toBlob((blob) => {
        resolve(blob);
      }, 'image/png');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}
