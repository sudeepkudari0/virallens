import fs from 'node:fs/promises';
import path from 'node:path';
import mammoth from 'mammoth';

export interface ParsedBlock {
  type: 'heading' | 'text' | 'table';
  content: string;
  pageNumber: number | null;
  sectionTitle: string;
}

export interface ParsedDocument {
  pageCount: number | null;
  blocks: ParsedBlock[];
}

interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

interface PdfLine {
  y: number;
  items: PdfTextItem[];
}

/**
 * Group PDF text items into horizontal lines by Y-coordinate proximity.
 */
function groupItemsIntoLines(items: PdfTextItem[]): PdfLine[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: PdfLine[] = [];
  const yTolerance = 3.5;

  for (const item of sorted) {
    if (!item.str.trim()) continue;
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }

  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }

  return lines;
}

/**
 * Split a PDF line into column cells whenever there is a large horizontal gap
 * between adjacent text items (typical of tabular columns).
 */
function splitLineIntoCells(line: PdfLine): Array<{ x: number; text: string }> {
  if (line.items.length === 0) return [];
  const cells: Array<{ x: number; text: string }> = [];
  let currentX = line.items[0].x;
  let currentText = line.items[0].str.trim();
  let prevEnd = line.items[0].x + line.items[0].width;

  for (let i = 1; i < line.items.length; i++) {
    const item = line.items[i];
    const gap = item.x - prevEnd;
    const gapThreshold = Math.max(12, item.fontSize * 1.15);

    if (gap > gapThreshold) {
      cells.push({ x: currentX, text: currentText });
      currentX = item.x;
      currentText = item.str.trim();
    } else {
      currentText += (gap > 2 ? ' ' : '') + item.str.trim();
    }
    prevEnd = Math.max(prevEnd, item.x + item.width);
  }

  if (currentText) {
    cells.push({ x: currentX, text: currentText });
  }
  return cells;
}

/**
 * Convert a run of multi-column PDF lines into a GitHub-flavored Markdown table
 * by clustering cell X-coordinates into aligned columns.
 */
function buildMarkdownTableFromRows(
  rows: Array<Array<{ x: number; text: string }>>
): string {
  const allXs = rows.flatMap((r) => r.map((c) => c.x)).sort((a, b) => a - b);
  const colAnchors: number[] = [];
  const xTolerance = 18;

  for (const x of allXs) {
    const existing = colAnchors.find((a) => Math.abs(a - x) <= xTolerance);
    if (existing === undefined) {
      colAnchors.push(x);
    }
  }
  colAnchors.sort((a, b) => a - b);

  if (colAnchors.length < 2) {
    return rows.map((r) => r.map((c) => c.text).join(' ')).join('\n');
  }

  const grid: string[][] = rows.map((row) => {
    const cells = new Array<string>(colAnchors.length).fill('');
    for (const cell of row) {
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < colAnchors.length; i++) {
        const dist = Math.abs(colAnchors[i] - cell.x);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      const sanitized = cell.text.replace(/\|/g, '\\|').trim();
      cells[bestIdx] = cells[bestIdx] ? `${cells[bestIdx]} ${sanitized}` : sanitized;
    }
    return cells;
  });

  const header = `| ${grid[0].join(' | ')} |`;
  const separator = `| ${colAnchors.map(() => '---').join(' | ')} |`;
  const body = grid.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [header, separator, ...body].join('\n');
}

async function parsePdf(buffer: Buffer): Promise<ParsedDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const blocks: ParsedBlock[] = [];
  let currentSection = 'Document Start';

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();

    const rawItems: PdfTextItem[] = [];
    for (const item of textContent.items) {
      if ('str' in item && item.str.trim()) {
        const t = item.transform as number[];
        rawItems.push({
          str: item.str,
          x: t[4],
          y: t[5],
          width: item.width || 0,
          fontSize: Math.abs(t[0]) || Math.abs(t[3]) || 10,
        });
      }
    }

    if (rawItems.length === 0) continue;

    // Estimate median font size on page for heading detection
    const sizes = rawItems.map((i) => i.fontSize).sort((a, b) => a - b);
    const medianFont = sizes[Math.floor(sizes.length / 2)] || 10;

    const lines = groupItemsIntoLines(rawItems);
    const lineCells = lines.map((line) => ({
      line,
      cells: splitLineIntoCells(line),
      avgFont:
        line.items.reduce((acc, it) => acc + it.fontSize, 0) / line.items.length,
    }));

    let i = 0;
    let textBuffer: string[] = [];

    const flushText = () => {
      const joined = textBuffer.join('\n').trim();
      if (joined) {
        blocks.push({
          type: 'text',
          content: joined,
          pageNumber: pageNum,
          sectionTitle: currentSection,
        });
      }
      textBuffer = [];
    };

    while (i < lineCells.length) {
      const cur = lineCells[i];

      // Detect contiguous multi-column table rows (at least 2 consecutive rows with >= 2 cells)
      if (cur.cells.length >= 2) {
        let j = i;
        while (j < lineCells.length && lineCells[j].cells.length >= 2) {
          j++;
        }
        if (j - i >= 2) {
          flushText();
          const tableRows = lineCells.slice(i, j).map((r) => r.cells);
          const mdTable = buildMarkdownTableFromRows(tableRows);
          blocks.push({
            type: 'table',
            content: mdTable,
            pageNumber: pageNum,
            sectionTitle: currentSection,
          });
          i = j;
          continue;
        }
      }

      const plainLine = cur.cells.map((c) => c.text).join(' ').trim();
      const isHeading =
        plainLine.length > 0 &&
        plainLine.length <= 100 &&
        cur.cells.length === 1 &&
        cur.avgFont >= medianFont * 1.18;

      if (isHeading) {
        flushText();
        currentSection = plainLine;
        blocks.push({
          type: 'heading',
          content: plainLine,
          pageNumber: pageNum,
          sectionTitle: currentSection,
        });
      } else if (plainLine) {
        textBuffer.push(plainLine);
      }

      i++;
    }

    flushText();
  }

  return { pageCount, blocks };
}

function stripHtml(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function htmlTableToMarkdown(tableHtml: string): string {
  const rowMatches = [...tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)];
  const rows: string[][] = [];

  for (const rowMatch of rowMatches) {
    const cellMatches = [
      ...rowMatch[1].matchAll(/<(th|td)[^>]*>([\s\S]*?)<\/\1>/gi),
    ];
    const cells = cellMatches.map((m) => stripHtml(m[2]).replace(/\|/g, '\\|'));
    if (cells.length > 0) rows.push(cells);
  }

  if (rows.length === 0) return '';
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalized = rows.map((r) => {
    const copy = [...r];
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  const header = `| ${normalized[0].join(' | ')} |`;
  const sep = `| ${new Array(colCount).fill('---').join(' | ')} |`;
  const body = normalized.slice(1).map((r) => `| ${r.join(' | ')} |`);
  return [header, sep, ...body].join('\n');
}

async function parseDocx(buffer: Buffer): Promise<ParsedDocument> {
  const result = await mammoth.convertToHtml({ buffer });
  const html = result.value;
  const blocks: ParsedBlock[] = [];
  let currentSection = 'Document Start';

  const tokenRegex = /<(h[1-6]|p|li|table)[^>]*>([\s\S]*?)<\/\1>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(html)) !== null) {
    const tag = match[1].toLowerCase();
    const inner = match[2];

    if (tag === 'table') {
      const mdTable = htmlTableToMarkdown(match[0]);
      if (mdTable) {
        blocks.push({
          type: 'table',
          content: mdTable,
          pageNumber: null,
          sectionTitle: currentSection,
        });
      }
    } else if (tag.startsWith('h')) {
      const text = stripHtml(inner);
      if (text) {
        currentSection = text;
        blocks.push({
          type: 'heading',
          content: text,
          pageNumber: null,
          sectionTitle: currentSection,
        });
      }
    } else {
      const text = stripHtml(inner);
      if (text) {
        blocks.push({
          type: 'text',
          content: text,
          pageNumber: null,
          sectionTitle: currentSection,
        });
      }
    }
  }

  return { pageCount: null, blocks };
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseCsv(text: string): ParsedDocument {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return { pageCount: null, blocks: [] };

  const rows = lines.map(parseCsvLine);
  const colCount = Math.max(...rows.map((r) => r.length));
  const normalized = rows.map((r) => {
    const copy = r.map((c) => c.replace(/\|/g, '\\|'));
    while (copy.length < colCount) copy.push('');
    return copy;
  });

  const header = `| ${normalized[0].join(' | ')} |`;
  const sep = `| ${new Array(colCount).fill('---').join(' | ')} |`;
  const body = normalized.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return {
    pageCount: null,
    blocks: [
      {
        type: 'table',
        content: [header, sep, ...body].join('\n'),
        pageNumber: null,
        sectionTitle: 'CSV Data Table',
      },
    ],
  };
}

function parseMarkdownOrText(text: string, isMarkdown: boolean): ParsedDocument {
  const lines = text.split(/\r?\n/);
  const blocks: ParsedBlock[] = [];
  let currentSection = 'Document Start';
  let textBuf: string[] = [];
  let i = 0;

  const flushText = () => {
    const joined = textBuf.join('\n').trim();
    if (joined) {
      blocks.push({
        type: 'text',
        content: joined,
        pageNumber: null,
        sectionTitle: currentSection,
      });
    }
    textBuf = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    if (isMarkdown && /^#{1,6}\s+/.test(line)) {
      flushText();
      const title = line.replace(/^#{1,6}\s+/, '').trim();
      currentSection = title;
      blocks.push({
        type: 'heading',
        content: title,
        pageNumber: null,
        sectionTitle: currentSection,
      });
      i++;
      continue;
    }

    // Detect Markdown table block
    if (line.trim().startsWith('|') && line.trim().endsWith('|')) {
      let j = i;
      while (
        j < lines.length &&
        lines[j].trim().startsWith('|') &&
        lines[j].trim().endsWith('|')
      ) {
        j++;
      }
      if (j - i >= 2) {
        flushText();
        blocks.push({
          type: 'table',
          content: lines.slice(i, j).join('\n'),
          pageNumber: null,
          sectionTitle: currentSection,
        });
        i = j;
        continue;
      }
    }

    textBuf.push(line);
    i++;
  }

  flushText();
  return { pageCount: null, blocks };
}

export async function parseDocumentFile(filePath: string): Promise<ParsedDocument> {
  const ext = path.extname(filePath).toLowerCase();
  const buffer = await fs.readFile(filePath);

  if (ext === '.pdf') {
    return parsePdf(buffer);
  }
  if (ext === '.docx') {
    return parseDocx(buffer);
  }
  const text = buffer.toString('utf-8');
  if (ext === '.csv') {
    return parseCsv(text);
  }
  return parseMarkdownOrText(text, ext === '.md');
}
