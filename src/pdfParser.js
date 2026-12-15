import * as pdfjsLib from 'pdfjs-dist';
import pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

// Noise words that should never be treated as product names
const IGNORE_LINE_REGEX =
  /^(invoice|due date|billed|gstin|pan|terms|bank details|account|ifsc|authorised|total|sub\s*total|cgst|sgst|igst|amount|taxable|hsn|sac|rate|karnataka|india|bengaluru|bangalore|vehicle|page|tax invoice|round off)/i;

const STOP_TABLE_REGEX =
  /^(terms and conditions|bank details|total|sub\s*total|taxable value|amount|cgst|sgst|igst|authorised signatory|total tax in words)/i;

function makeAutoSku(name) {
  const clean = name
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, '')
    .trim()
    .split(/\s+/)
    .slice(0, 3)
    .map((w) => w.slice(0, 4))
    .join('-');
  return clean ? `NG-${clean}` : 'NG-ITEM';
}

export async function parseStockPdf(file) {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;

  const allRows = [];
  let fullText = '';

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    // Group items by Y-coordinate (tolerance 6px so slightly misaligned columns stay on one row)
    const rowsMap = [];
    for (const item of content.items) {
      const str = item.str.trim();
      if (!str) continue;
      const x = item.transform[4];
      const y = item.transform[5];

      let existingRow = rowsMap.find((r) => Math.abs(r.y - y) <= 6);
      if (!existingRow) {
        existingRow = { y, cells: [] };
        rowsMap.push(existingRow);
      }
      existingRow.cells.push({ x, str });
    }

    // Sort top-to-bottom (higher Y is higher on page in PDF coordinates)
    rowsMap.sort((a, b) => b.y - a.y);

    for (const row of rowsMap) {
      row.cells.sort((a, b) => a.x - b.x);
      const lineStr = row.cells.map((c) => c.str).join(' | ');
      fullText += lineStr + '\n';
      allRows.push({ y: row.y, cells: row.cells, text: lineStr });
    }
  }

  const parsedItems = [];

  // STRATEGY 1: GST Tax Invoice Table Parser (Header-driven using X-coordinates)
  let inItemsTable = false;
  let qtyHeaderX = null;
  let hsnHeaderX = null;

  for (let i = 0; i < allRows.length; i++) {
    const row = allRows[i];
    const lowerText = row.text.toLowerCase();

    // Detect the start of the Items table header
    const hasItemCol = /(item|description|particulars|product)/i.test(lowerText);
    const hasQtyCol = /(qty|quantity|nos|pcs|bags)/i.test(lowerText);

    if (hasItemCol && hasQtyCol) {
      inItemsTable = true;
      const qtyCell = row.cells.find((c) => /(qty|quantity)/i.test(c.str));
      const hsnCell = row.cells.find((c) => /(hsn|sac)/i.test(c.str));
      qtyHeaderX = qtyCell ? qtyCell.x : null;
      hsnHeaderX = hsnCell ? hsnCell.x : null;
      continue;
    }

    if (inItemsTable) {
      // Stop when we reach summary/footer sections
      if (STOP_TABLE_REGEX.test(row.text) || /^hsn/i.test(row.text)) {
        inItemsTable = false;
        continue;
      }

      // Skip secondary header lines like "Rate" under "GST"
      if (/^(rate|gst|tax|cgst|sgst|amount|total)$/i.test(row.text.replace(/\|/g, '').trim())) {
        continue;
      }

      // Try to extract product name & quantity from this table row
      let qty = null;
      let qtyCellRef = null;

      if (qtyHeaderX !== null) {
        // Find numeric cell closest to the Quantity column X-coordinate
        const numericCells = row.cells.filter(
          (c) =>
            /^[\d,]+(\.\d+)?$/.test(c.str.replace(/\s*(pcs|nos|kg|kgs|bags|units)$/i, '')) &&
            !c.str.includes('%') &&
            !c.str.includes('₹')
        );
        let bestDist = Infinity;
        for (const c of numericCells) {
          const dist = Math.abs(c.x - qtyHeaderX);
          if (dist < bestDist && dist < 80) {
            bestDist = dist;
            qtyCellRef = c;
          }
        }
        if (qtyCellRef) {
          qty = parseInt(qtyCellRef.str.replace(/,/g, ''), 10);
        }
      }

      // Fallback if X-alignment didn't catch it: look for a numbered row like "1. PRAANAAH COIR PITH LOOSE | 53050040 | 5% | 960 | ..."
      if (qty === null) {
        for (const c of row.cells) {
          if (c.str.includes('%') || c.str.includes('₹')) continue;
          if (hsnHeaderX !== null && Math.abs(c.x - hsnHeaderX) < 40) continue;
          // Skip 6-8 digit HSN codes and serial numbers like "1."
          if (/^\d{6,8}$/.test(c.str) || /^\d+\.$/.test(c.str)) continue;
          if (/^\d{1,5}$/.test(c.str)) {
            qty = parseInt(c.str, 10);
            qtyCellRef = c;
            break;
          }
        }
      }

      // Build product name from text cells to the left of HSN / Quantity
      const cutoffX = Math.min(
        hsnHeaderX !== null ? hsnHeaderX - 15 : Infinity,
        qtyHeaderX !== null ? qtyHeaderX - 15 : Infinity,
        qtyCellRef ? qtyCellRef.x - 10 : Infinity
      );

      const nameParts = row.cells
        .filter((c) => c.x < cutoffX)
        .map((c) => c.str)
        .join(' ')
        .replace(/^\d+[\.\)]\s*/, '') // Strip leading "1. " or "1) "
        .trim();

      if (nameParts && nameParts.length >= 3 && qty !== null && qty > 0 && !IGNORE_LINE_REGEX.test(nameParts)) {
        parsedItems.push({
          sku: makeAutoSku(nameParts),
          product_name: nameParts,
          qty,
        });
      }
    }
  }

  // STRATEGY 2: Fallback for simple custom stock sheets (SKU | Product Name | Qty)
  if (parsedItems.length === 0) {
    const lines = fullText
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    for (const line of lines) {
      if (IGNORE_LINE_REGEX.test(line) || line.includes('₹')) continue;

      const pipeMatch = line.match(/^([A-Z]{2,5}-[A-Z0-9-]{2,})\s*\|\s*(.+?)\s*\|\s*(\d{1,5})/i);
      if (pipeMatch) {
        parsedItems.push({
          sku: pipeMatch[1].toUpperCase(),
          product_name: pipeMatch[2].trim(),
          qty: parseInt(pipeMatch[3], 10),
        });
      }
    }
  }

  return { parsedItems, rawText: fullText };
}
