import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export async function parseStockPdf(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  let fullText = '';

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const linesMap = {};
    for (const item of content.items) {
      const y = Math.round(item.transform[5] / 5) * 5;
      if (!linesMap[y]) linesMap[y] = [];
      linesMap[y].push({ x: item.transform[4], str: item.str });
    }
    const sortedYs = Object.keys(linesMap).sort((a, b) => Number(b) - Number(a));
    for (const y of sortedYs) {
      const lineStr = linesMap[y]
        .sort((a, b) => a.x - b.x)
        .map((i) => i.str.trim())
        .filter(Boolean)
        .join(' | ');
      fullText += lineStr + '\n';
    }
  }

  const lines = fullText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const parsedItems = [];

  for (const line of lines) {
    const pipeMatch = line.match(/^([A-Z0-9-]{3,})\s*\|\s*(.+?)\s*\|\s*(\d+)\b/i);
    if (pipeMatch) {
      parsedItems.push({
        sku: pipeMatch[1].toUpperCase(),
        product_name: pipeMatch[2].trim(),
        qty: parseInt(pipeMatch[3], 10),
      });
      continue;
    }

    const trailingQtyMatch = line.match(
      /^([A-Za-z0-9\s().-]{4,}?)\s+(\d{1,5})(?:\s*(?:pcs|nos|bags|units))?$/i
    );
    if (trailingQtyMatch && !/total|date|invoice|page|gst/i.test(trailingQtyMatch[1])) {
      const cleanName = trailingQtyMatch[1].replace(/\|/g, ' ').trim();
      const autoSku =
        'SKU-' + cleanName.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
      parsedItems.push({
        sku: autoSku,
        product_name: cleanName,
        qty: parseInt(trailingQtyMatch[2], 10),
      });
    }
  }

  return { parsedItems, rawText: fullText };
}
