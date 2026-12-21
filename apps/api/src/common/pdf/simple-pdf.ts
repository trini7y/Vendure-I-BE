/**
 * A small writer for text-only PDF documents on A4 pages, using the 14 standard fonts every PDF reader has
 * (Helvetica, Helvetica-Bold, Courier), so nothing is embedded. Enough for a receipt: lines of text placed by
 * position, horizontal rules, and page breaks. Text is WinAnsi; characters outside it are replaced.
 */

export type PdfFont = 'regular' | 'bold' | 'mono';

export interface PdfRun {
  text: string;
  /** Points from the left edge of the page. With align 'right', where the text ends. */
  x: number;
  size?: number;
  font?: PdfFont;
  align?: 'left' | 'right';
  /** 0 to 1: 0 is black. */
  grey?: number;
}

export type PdfRow = { runs: PdfRun[]; height?: number } | { rule: true; height?: number } | { space: number };

export const A4 = { width: 595.28, height: 841.89 };
export const MARGIN = 50;

const FONT_NAMES: Record<PdfFont, string> = { regular: 'F1', bold: 'F2', mono: 'F3' };

// Average advance widths (per point of size), close enough to right-align and wrap text.
const AVERAGE_WIDTH: Record<PdfFont, number> = { regular: 0.5, bold: 0.55, mono: 0.6 };

const WIN_ANSI_EXTRAS: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  '−': '-',
  '…': '...',
  '₦': 'NGN ',
  ' ': ' ',
};

/** The text as WinAnsi bytes may carry it: known punctuation mapped, anything else outside Latin-1 replaced. */
export function toWinAnsi(text: string): string {
  return [...text]
    .map((ch) => WIN_ANSI_EXTRAS[ch] ?? ((ch.codePointAt(0) ?? 0) <= 0xff && ch >= ' ' ? ch : '?'))
    .join('');
}

export function textWidth(text: string, size: number, font: PdfFont = 'regular'): number {
  const t = toWinAnsi(text);
  if (font === 'mono') return t.length * size * AVERAGE_WIDTH.mono;
  // Capitals and digits run wider than the average in Helvetica.
  const wide = (t.match(/[A-Z0-9MW]/g) ?? []).length;
  return (t.length - wide) * size * AVERAGE_WIDTH[font] + wide * size * (font === 'bold' ? 0.72 : 0.66);
}

/** Splits text into lines that fit `width` points, breaking at spaces where it can. */
export function wrap(text: string, width: number, size: number, font: PdfFont = 'regular'): string[] {
  const max = Math.max(1, Math.floor(width / (size * AVERAGE_WIDTH[font])));
  const lines: string[] = [];
  let line = '';
  for (const word of toWinAnsi(text).split(/\s+/).filter(Boolean)) {
    if (!line) line = word;
    else if (line.length + 1 + word.length <= max) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
    while (line.length > max) {
      lines.push(line.slice(0, max));
      line = line.slice(max);
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

const escape = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
const num = (n: number) => (Math.round(n * 100) / 100).toString();

export function renderPdf(rows: PdfRow[], meta: { title?: string } = {}): Buffer {
  const pages: string[] = [];
  let ops: string[] = [];
  let y = A4.height - MARGIN;

  const newPage = () => {
    pages.push(ops.join('\n'));
    ops = [];
    y = A4.height - MARGIN;
  };

  for (const row of rows) {
    if ('space' in row) {
      y -= row.space;
      continue;
    }
    const height = row.height ?? ('rule' in row ? 12 : Math.max(...row.runs.map((r) => r.size ?? 10)) * 1.45);
    if (y - height < MARGIN) newPage();
    if ('rule' in row) {
      const at = y - height / 2;
      ops.push(`0.85 G 0.75 w ${num(MARGIN)} ${num(at)} m ${num(A4.width - MARGIN)} ${num(at)} l S`);
    } else {
      const baseline = y - height * 0.72;
      for (const r of row.runs) {
        const size = r.size ?? 10;
        const font = r.font ?? 'regular';
        const text = toWinAnsi(r.text);
        const x = r.align === 'right' ? r.x - textWidth(text, size, font) : r.x;
        ops.push(`BT ${num(r.grey ?? 0)} g /${FONT_NAMES[font]} ${size} Tf ${num(x)} ${num(baseline)} Td (${escape(text)}) Tj ET`);
      }
    }
    y -= height;
  }
  pages.push(ops.join('\n'));

  // Objects: 1 catalog, 2 pages, 3-5 fonts, 6 info, then a page and its content stream for each page.
  const objects: string[] = [];
  const pageIds = pages.map((_, i) => 7 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  objects[5] = '<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>';
  objects[6] = `<< /Title (${escape(toWinAnsi(meta.title ?? 'Document'))}) /Producer (VPI) >>`;
  pages.forEach((content, i) => {
    const pageId = pageIds[i];
    objects[pageId] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(A4.width)} ${num(A4.height)}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${pageId + 1} 0 R >>`;
    objects[pageId + 1] = `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`;
  });

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = Buffer.byteLength(out, 'latin1');
    out += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
