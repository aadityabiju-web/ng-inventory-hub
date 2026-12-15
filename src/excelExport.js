import * as XLSX from 'xlsx';

export function exportInventoryToExcel(products, movements) {
  const stockSheetData = products.map((p) => ({
    SKU: p.sku,
    'Product Name': p.name,
    Category: p.category || 'General',
    'Factory Stock': p.factory_qty,
    'Store Stock': p.store_qty,
    'Total Stock': p.factory_qty + p.store_qty,
    Status:
      p.factory_qty === 0 || p.store_qty === 0
        ? 'OUT OF STOCK ALERT'
        : p.factory_qty + p.store_qty <= p.low_stock_threshold
        ? 'LOW STOCK'
        : 'IN STOCK',
    'Last Updated': new Date(p.updated_at).toLocaleString('en-IN'),
  }));

  const movementSheetData = movements.map((m) => ({
    'Date & Time': new Date(m.created_at).toLocaleString('en-IN'),
    Type:
      m.movement_type === 'RECEIVED'
        ? 'Stock Received (+)'
        : m.movement_type === 'DISPATCHED_SALE'
        ? 'Sales Dispatch (-)'
        : 'Damaged / Shrinkage (-)',
    Location: m.location,
    SKU: m.sku,
    'Product Name': m.product_name,
    Quantity: m.qty,
    'Reference / Note': m.reference_note || '-',
  }));

  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.json_to_sheet(stockSheetData);
  const ws2 = XLSX.utils.json_to_sheet(movementSheetData);

  XLSX.utils.book_append_sheet(wb, ws1, 'Current Stock');
  XLSX.utils.book_append_sheet(wb, ws2, '30-Day Ledger');

  const dateStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(wb, `NG_eNGe_Warehouse_Stock_${dateStr}.xlsx`);
}
