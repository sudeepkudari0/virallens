import type { ParsedBlock } from './parser.js';

export interface DocumentChunk {
  chunkIndex: number;
  pageNumber: number | null;
  sectionTitle: string;
  chunkType: 'text' | 'table';
  content: string;
  contextualContent: string;
  tokenCount: number;
}

export interface ChunkerOptions {
  fileName: string;
  version: number;
  targetTokens?: number;
  overlapTokens?: number;
  maxTableTokens?: number;
}

export function estimateTokens(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Standard heuristic: ~4 chars per token for English + punctuation
  return Math.ceil(trimmed.length / 4);
}

export function buildContextHeader(params: {
  fileName: string;
  version: number;
  pageNumber: number | null;
  sectionTitle: string;
}): string {
  const parts = [`File: ${params.fileName}`, `v${params.version}`];
  if (params.pageNumber !== null) {
    parts.push(`Page ${params.pageNumber}`);
  }
  if (params.sectionTitle) {
    parts.push(`Section: ${params.sectionTitle}`);
  }
  return `[${parts.join(' | ')}]`;
}

function splitProseWithOverlap(
  text: string,
  targetTokens: number,
  overlapTokens: number
): string[] {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // If single huge paragraph, split by sentences
  const units: string[] = [];
  for (const para of paragraphs) {
    if (estimateTokens(para) <= targetTokens) {
      units.push(para);
    } else {
      const sentences = para.match(/[^.!?]+[.!?]+(?:\s|$)|[^.!?]+$/g) || [para];
      for (const s of sentences) {
        const trimmed = s.trim();
        if (trimmed) units.push(trimmed);
      }
    }
  }

  const chunks: string[] = [];
  let current: string[] = [];
  let currentTokens = 0;

  for (const unit of units) {
    const unitTokens = estimateTokens(unit);

    if (currentTokens + unitTokens > targetTokens && current.length > 0) {
      chunks.push(current.join('\n\n'));

      // Keep trailing units up to overlapTokens
      const overlapUnits: string[] = [];
      let overlapCount = 0;
      for (let i = current.length - 1; i >= 0; i--) {
        const t = estimateTokens(current[i]);
        if (overlapCount + t > overlapTokens && overlapUnits.length > 0) break;
        overlapUnits.unshift(current[i]);
        overlapCount += t;
      }
      current = overlapUnits;
      currentTokens = overlapCount;
    }

    current.push(unit);
    currentTokens += unitTokens;
  }

  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }

  return chunks;
}

function splitMarkdownTable(tableMd: string, maxTableTokens: number): string[] {
  if (estimateTokens(tableMd) <= maxTableTokens) {
    return [tableMd];
  }

  const lines = tableMd.split('\n').filter((l) => l.trim().length > 0);
  if (lines.length <= 2) {
    return [tableMd];
  }

  const headerLine = lines[0];
  const separatorLine = lines[1];
  const headerBlock = `${headerLine}\n${separatorLine}`;
  const headerTokens = estimateTokens(headerBlock);
  const dataRows = lines.slice(2);

  const chunks: string[] = [];
  let currentRows: string[] = [];
  let currentTokens = headerTokens;

  for (const row of dataRows) {
    const rowTokens = estimateTokens(row);
    if (currentTokens + rowTokens > maxTableTokens && currentRows.length > 0) {
      chunks.push(`${headerBlock}\n${currentRows.join('\n')}`);
      currentRows = [];
      currentTokens = headerTokens;
    }
    currentRows.push(row);
    currentTokens += rowTokens;
  }

  if (currentRows.length > 0) {
    chunks.push(`${headerBlock}\n${currentRows.join('\n')}`);
  }

  return chunks;
}

export function chunkDocument(
  blocks: ParsedBlock[],
  options: ChunkerOptions
): DocumentChunk[] {
  const targetTokens = options.targetTokens ?? 420;
  const overlapTokens = options.overlapTokens ?? 60;
  const maxTableTokens = options.maxTableTokens ?? 600;

  const result: DocumentChunk[] = [];
  let chunkIndex = 0;

  // Group adjacent prose blocks with same page & section for cleaner chunking
  let proseBuffer: string[] = [];
  let prosePage: number | null = null;
  let proseSection = 'Document Start';

  const flushProse = () => {
    const joined = proseBuffer.join('\n\n').trim();
    proseBuffer = [];
    if (!joined) return;

    const pieces = splitProseWithOverlap(joined, targetTokens, overlapTokens);
    for (const piece of pieces) {
      const header = buildContextHeader({
        fileName: options.fileName,
        version: options.version,
        pageNumber: prosePage,
        sectionTitle: proseSection,
      });
      const contextualContent = `${header}\n${piece}`;
      result.push({
        chunkIndex: chunkIndex++,
        pageNumber: prosePage,
        sectionTitle: proseSection,
        chunkType: 'text',
        content: piece,
        contextualContent,
        tokenCount: estimateTokens(contextualContent),
      });
    }
  };

  for (const block of blocks) {
    if (block.type === 'heading') {
      flushProse();
      proseSection = block.sectionTitle;
      prosePage = block.pageNumber;
      continue;
    }

    if (block.type === 'table') {
      flushProse();
      const tablePieces = splitMarkdownTable(block.content, maxTableTokens);
      for (const piece of tablePieces) {
        const header = buildContextHeader({
          fileName: options.fileName,
          version: options.version,
          pageNumber: block.pageNumber,
          sectionTitle: block.sectionTitle,
        });
        const contextualContent = `${header}\n${piece}`;
        result.push({
          chunkIndex: chunkIndex++,
          pageNumber: block.pageNumber,
          sectionTitle: block.sectionTitle,
          chunkType: 'table',
          content: piece,
          contextualContent,
          tokenCount: estimateTokens(contextualContent),
        });
      }
      continue;
    }

    // Prose text block
    if (
      proseBuffer.length > 0 &&
      (prosePage !== block.pageNumber || proseSection !== block.sectionTitle)
    ) {
      flushProse();
    }
    prosePage = block.pageNumber;
    proseSection = block.sectionTitle;
    proseBuffer.push(block.content);
  }

  flushProse();
  return result;
}
