import { describe, expect, it } from 'bun:test';
import {
  buildContextHeader,
  chunkDocument,
  estimateTokens,
} from '../rag/chunker.js';
import { computeRrfScore } from '../rag/retrieve.js';
import { parseDocumentFile } from '../rag/parser.js';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

describe('Table-Aware Chunker & Parser', () => {
  it('prepends contextual headers to every chunk', () => {
    const header = buildContextHeader({
      fileName: 'Policy.pdf',
      version: 2,
      pageNumber: 4,
      sectionTitle: 'Pricing Table',
    });
    expect(header).toBe('[File: Policy.pdf | v2 | Page 4 | Section: Pricing Table]');
  });

  it('keeps small Markdown tables intact in their own table chunk', () => {
    const tableMd = [
      '| Plan | Monthly | Annual |',
      '| --- | --- | --- |',
      '| Starter | $29 | $290 |',
      '| Pro | $99 | $990 |',
    ].join('\n');

    const chunks = chunkDocument(
      [
        {
          type: 'text',
          content: 'Overview of our subscription tiers.',
          pageNumber: 1,
          sectionTitle: 'Pricing',
        },
        {
          type: 'table',
          content: tableMd,
          pageNumber: 1,
          sectionTitle: 'Pricing',
        },
      ],
      { fileName: 'Pricing.pdf', version: 1 }
    );

    expect(chunks).toHaveLength(2);
    expect(chunks[0].chunkType).toBe('text');
    expect(chunks[1].chunkType).toBe('table');
    expect(chunks[1].content).toBe(tableMd);
    expect(chunks[1].contextualContent).toContain(
      '[File: Pricing.pdf | v1 | Page 1 | Section: Pricing]'
    );
  });

  it('splits oversized tables by row batches and repeats the header row on every chunk', () => {
    const header = '| SKU | Description | Price |\n| --- | --- | --- |';
    const rows = Array.from({ length: 30 }, (_, i) =>
      `| SKU-${i + 1} | Enterprise widget number ${i + 1} with extended warranty | $${(i + 1) * 10} |`
    );
    const largeTable = `${header}\n${rows.join('\n')}`;

    const chunks = chunkDocument(
      [
        {
          type: 'table',
          content: largeTable,
          pageNumber: 3,
          sectionTitle: 'Catalog',
        },
      ],
      { fileName: 'Catalog.pdf', version: 3, maxTableTokens: 180 }
    );

    expect(chunks.length).toBeGreaterThan(1);
    for (const chunk of chunks) {
      expect(chunk.chunkType).toBe('table');
      expect(chunk.content.startsWith(header)).toBe(true);
      expect(estimateTokens(chunk.content)).toBeLessThanOrEqual(220);
    }
  });

  it('parses CSV files into Markdown tables', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'virallens-csv-'));
    const csvPath = path.join(tmpDir, 'metrics.csv');
    await fs.writeFile(csvPath, 'Quarter,Revenue,Margin\nQ1,120000,42%\nQ2,145000,45%\n');

    const parsed = await parseDocumentFile(csvPath);
    expect(parsed.blocks).toHaveLength(1);
    expect(parsed.blocks[0].type).toBe('table');
    expect(parsed.blocks[0].content).toContain('| Quarter | Revenue | Margin |');
    expect(parsed.blocks[0].content).toContain('| Q2 | 145000 | 45% |');

    await fs.rm(tmpDir, { recursive: true, force: true });
  });
});

describe('Reciprocal Rank Fusion (RRF)', () => {
  it('scores dual-list matches higher than single-list matches', () => {
    const bothTop3 = computeRrfScore(3, 3);
    const denseOnly1 = computeRrfScore(1, undefined);
    const sparseOnly1 = computeRrfScore(undefined, 1);

    expect(bothTop3).toBeGreaterThan(denseOnly1);
    expect(bothTop3).toBeGreaterThan(sparseOnly1);
    expect(computeRrfScore(undefined, undefined)).toBe(0);
  });
});
