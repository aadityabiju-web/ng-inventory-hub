import React, { useState, useEffect } from 'react';
import { supabase } from './supabaseClient';
import { parseStockPdf } from './pdfParser';
import { exportInventoryToExcel } from './excelExport';
import {
  Lock,
  Warehouse,
  Store,
  FileUp,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  ArrowUpRight,
  Trash2,
  Download,
  Plus,
  RefreshCw,
  Package,
  Pencil,
  Save,
  X,
  RotateCcw,
} from 'lucide-react';

const APP_PIN = import.meta.env.VITE_APP_PIN || '4321';

export default function App() {
  const [authenticated, setAuthenticated] = useState(
    () => sessionStorage.getItem('ng_inv_auth') === 'true'
  );
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  const [activeTab, setActiveTab] = useState('dashboard');
  const [products, setProducts] = useState([]);
  const [pendingUploads, setPendingUploads] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(false);

  // Inline Edit State
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    sku: '',
    name: '',
    factory_qty: 0,
    store_qty: 0,
    low_stock_threshold: 10,
  });

  const [pdfPreviewItems, setPdfPreviewItems] = useState([]);
  const [pdfFilename, setPdfFilename] = useState('');
  const [rawPdfText, setRawPdfText] = useState('');

  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newThreshold, setNewThreshold] = useState(10);

  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedLocation, setSelectedLocation] = useState('STORE');
  const [actionQty, setActionQty] = useState('');
  const [actionNote, setActionNote] = useState('');

  useEffect(() => {
    if (authenticated) {
      fetchAllData();
    }
  }, [authenticated]);

  const handlePinSubmit = (e) => {
    e.preventDefault();
    if (pinInput.trim() === APP_PIN) {
      sessionStorage.setItem('ng_inv_auth', 'true');
      setAuthenticated(true);
      setPinError('');
    } else {
      setPinError('Incorrect PIN. Try again.');
      setPinInput('');
    }
  };

  async function fetchAllData() {
    setLoading(true);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const [prodRes, pendRes, movRes] = await Promise.all([
      supabase.from('inventory_products').select('*').order('name', { ascending: true }),
      supabase
        .from('pending_stock_uploads')
        .select('*')
        .eq('status', 'PENDING')
        .order('uploaded_at', { ascending: false }),
      supabase
        .from('stock_movements')
        .select('*')
        .gte('created_at', thirtyDaysAgo.toISOString())
        .order('created_at', { ascending: false }),
    ]);

    if (prodRes.data) {
      setProducts(prodRes.data);
      if (!selectedProductId && prodRes.data.length > 0) {
        setSelectedProductId(prodRes.data[0].id);
      }
    }
    if (pendRes.data) setPendingUploads(pendRes.data);
    if (movRes.data) setMovements(movRes.data);
    setLoading(false);
  }

  // Start Editing a Product Row
  const startEdit = (product) => {
    setEditingId(product.id);
    setEditForm({
      sku: product.sku,
      name: product.name,
      factory_qty: product.factory_qty,
      store_qty: product.store_qty,
      low_stock_threshold: product.low_stock_threshold ?? 10,
    });
  };

  const cancelEdit = () => {
    setEditingId(null);
  };

  const saveEdit = async (id) => {
    setLoading(true);
    const { error } = await supabase
      .from('inventory_products')
      .update({
        sku: editForm.sku.trim().toUpperCase(),
        name: editForm.name.trim(),
        factory_qty: Math.max(0, parseInt(editForm.factory_qty, 10) || 0),
        store_qty: Math.max(0, parseInt(editForm.store_qty, 10) || 0),
        low_stock_threshold: Math.max(0, parseInt(editForm.low_stock_threshold, 10) || 0),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id);

    if (error) {
      alert('Failed to save changes: ' + error.message);
    } else {
      setEditingId(null);
      await fetchAllData();
    }
    setLoading(false);
  };

  const deleteProduct = async (product) => {
    const ok = window.confirm(
      `Delete "${product.name}" (${product.sku}) permanently? This also removes its movement history.`
    );
    if (!ok) return;
    setLoading(true);
    const { error } = await supabase.from('inventory_products').delete().eq('id', product.id);
    if (error) {
      alert('Delete failed: ' + error.message);
    } else {
      await fetchAllData();
    }
    setLoading(false);
  };

  // Undo & Delete a Movement Entry (Reverses stock count automatically)
  const handleUndoMovement = async (movement) => {
    const actionLabel =
      movement.movement_type === 'RECEIVED'
        ? `subtract ${movement.qty} from`
        : `add ${movement.qty} back to`;

    const ok = window.confirm(
      `Undo this entry for "${movement.product_name}"?

This will ${actionLabel} ${movement.location} stock and delete the log entry.`
    );
    if (!ok) return;

    setLoading(true);
    try {
      // Find the product by product_id or fallback to sku
      let { data: prod } = await supabase
        .from('inventory_products')
        .select('*')
        .eq('id', movement.product_id)
        .maybeSingle();

      if (!prod && movement.sku) {
        const res = await supabase
          .from('inventory_products')
          .select('*')
          .eq('sku', movement.sku)
          .maybeSingle();
        prod = res.data;
      }

      if (prod) {
        const delta = movement.movement_type === 'RECEIVED' ? -movement.qty : movement.qty;
        const updateFields =
          movement.location === 'FACTORY'
            ? {
                factory_qty: Math.max(0, prod.factory_qty + delta),
                updated_at: new Date().toISOString(),
              }
            : {
                store_qty: Math.max(0, prod.store_qty + delta),
                updated_at: new Date().toISOString(),
              };

        const { error: updErr } = await supabase
          .from('inventory_products')
          .update(updateFields)
          .eq('id', prod.id);
        if (updErr) throw updErr;
      }

      const { error: delErr } = await supabase
        .from('stock_movements')
        .delete()
        .eq('id', movement.id);
      if (delErr) throw delErr;

      await fetchAllData();
    } catch (err) {
      alert('Undo failed: ' + err.message);
    }
    setLoading(false);
  };

  // Clear All Movement Logs (keeps current product stock counts)
  const handleClearMovementLog = async () => {
    const ok = window.confirm(
      'Clear all movement history logs? Your current product stock counts will NOT be changed.'
    );
    if (!ok) return;
    setLoading(true);
    const { error } = await supabase
      .from('stock_movements')
      .delete()
      .neq('id', '00000000-0000-0000-0000-000000000000');
    if (error) {
      alert('Failed to clear logs: ' + error.message);
    } else {
      await fetchAllData();
    }
    setLoading(false);
  };

  // Clear ALL Warehouse Data (Products, Pending Uploads, and Movements)
  const handleClearAllData = async () => {
    const first = window.confirm(
      'WARNING: This will permanently delete ALL products, ALL pending PDF approvals, and ALL movement logs. Continue?'
    );
    if (!first) return;
    const second = window.prompt('Type CLEAR to confirm wiping all warehouse data:');
    if (second !== 'CLEAR') return;

    setLoading(true);
    try {
      await supabase
        .from('stock_movements')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');
      await supabase
        .from('pending_stock_uploads')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');
      await supabase
        .from('inventory_products')
        .delete()
        .neq('id', '00000000-0000-0000-0000-000000000000');
      await fetchAllData();
      alert('All warehouse data has been cleared.');
    } catch (err) {
      alert('Error clearing data: ' + err.message);
    }
    setLoading(false);
  };

  const outOfStockAlerts = products.filter(
    (p) => p.factory_qty === 0 || p.store_qty === 0
  );

  const handlePdfFileChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setPdfFilename(file.name);
    setLoading(true);
    try {
      const { parsedItems, rawText } = await parseStockPdf(file);
      setPdfPreviewItems(parsedItems);
      setRawPdfText(rawText);
    } catch (err) {
      alert('Failed to read PDF: ' + err.message);
    }
    setLoading(false);
  };

  const handleQueuePdfBatch = async () => {
    if (pdfPreviewItems.length === 0) return;
    setLoading(true);
    const rows = pdfPreviewItems.map((item) => ({
      batch_filename: pdfFilename,
      sku: item.sku.toUpperCase(),
      product_name: item.product_name,
      qty: Number(item.qty),
      status: 'PENDING',
    }));

    const { error } = await supabase.from('pending_stock_uploads').insert(rows);
    if (error) {
      alert('Error queuing batch: ' + error.message);
    } else {
      setPdfPreviewItems([]);
      setPdfFilename('');
      setRawPdfText('');
      await fetchAllData();
      alert('Stock PDF queued for location approval!');
    }
    setLoading(false);
  };

  const handleApprovePending = async (pendingItem, targetLocation) => {
    setLoading(true);
    try {
      let { data: existingProd } = await supabase
        .from('inventory_products')
        .select('*')
        .eq('sku', pendingItem.sku)
        .maybeSingle();

      if (!existingProd) {
        const { data: createdProd, error: createErr } = await supabase
          .from('inventory_products')
          .insert({
            sku: pendingItem.sku,
            name: pendingItem.product_name,
            factory_qty: targetLocation === 'FACTORY' ? pendingItem.qty : 0,
            store_qty: targetLocation === 'STORE' ? pendingItem.qty : 0,
          })
          .select()
          .single();
        if (createErr) throw createErr;
        existingProd = createdProd;
      } else {
        const updatedFactory =
          targetLocation === 'FACTORY'
            ? existingProd.factory_qty + pendingItem.qty
            : existingProd.factory_qty;
        const updatedStore =
          targetLocation === 'STORE'
            ? existingProd.store_qty + pendingItem.qty
            : existingProd.store_qty;

        const { error: updErr } = await supabase
          .from('inventory_products')
          .update({
            factory_qty: updatedFactory,
            store_qty: updatedStore,
            updated_at: new Date().toISOString(),
          })
          .eq('id', existingProd.id);
        if (updErr) throw updErr;
      }

      await supabase.from('stock_movements').insert({
        product_id: existingProd.id,
        sku: pendingItem.sku,
        product_name: pendingItem.product_name,
        location: targetLocation,
        movement_type: 'RECEIVED',
        qty: pendingItem.qty,
        reference_note: `PDF: ${pendingItem.batch_filename}`,
      });

      await supabase
        .from('pending_stock_uploads')
        .update({
          status: 'APPROVED',
          assigned_location: targetLocation,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', pendingItem.id);

      await fetchAllData();
    } catch (err) {
      alert('Approval failed: ' + err.message);
    }
    setLoading(false);
  };

  const handleRejectPending = async (id) => {
    await supabase
      .from('pending_stock_uploads')
      .update({ status: 'REJECTED', resolved_at: new Date().toISOString() })
      .eq('id', id);
    fetchAllData();
  };

  const handleOutwardMovement = async (e, movementType) => {
    e.preventDefault();
    const qtyNum = parseInt(actionQty, 10);
    if (!selectedProductId || !qtyNum || qtyNum <= 0) return;

    const product = products.find((p) => p.id === selectedProductId);
    if (!product) return;

    const currentLocStock =
      selectedLocation === 'FACTORY' ? product.factory_qty : product.store_qty;

    if (qtyNum > currentLocStock) {
      alert(
        `Insufficient stock at ${selectedLocation}. Available: ${currentLocStock}, Requested: ${qtyNum}`
      );
      return;
    }

    setLoading(true);
    const updatedFields =
      selectedLocation === 'FACTORY'
        ? { factory_qty: product.factory_qty - qtyNum, updated_at: new Date().toISOString() }
        : { store_qty: product.store_qty - qtyNum, updated_at: new Date().toISOString() };

    const { error: updErr } = await supabase
      .from('inventory_products')
      .update(updatedFields)
      .eq('id', product.id);

    if (updErr) {
      alert('Update error: ' + updErr.message);
      setLoading(false);
      return;
    }

    await supabase.from('stock_movements').insert({
      product_id: product.id,
      sku: product.sku,
      product_name: product.name,
      location: selectedLocation,
      movement_type: movementType,
      qty: qtyNum,
      reference_note: actionNote || (movementType === 'DAMAGE' ? 'Damaged stock' : 'Order dispatch'),
    });

    setActionQty('');
    setActionNote('');
    await fetchAllData();
    alert(
      movementType === 'DISPATCHED_SALE'
        ? 'Sales dispatch recorded & stock deducted!'
        : 'Damaged stock logged & deducted!'
    );
    setLoading(false);
  };

  const handleAddProduct = async (e) => {
    e.preventDefault();
    if (!newSku.trim() || !newName.trim()) return;
    setLoading(true);
    const { error } = await supabase.from('inventory_products').insert({
      sku: newSku.trim().toUpperCase(),
      name: newName.trim(),
      low_stock_threshold: Number(newThreshold) || 10,
      factory_qty: 0,
      store_qty: 0,
    });
    if (error) {
      alert('Could not add product: ' + error.message);
    } else {
      setNewSku('');
      setNewName('');
      await fetchAllData();
    }
    setLoading(false);
  };

  if (!authenticated) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-4">
        <form
          onSubmit={handlePinSubmit}
          className="bg-slate-900 border border-slate-800 rounded-2xl p-8 w-full max-w-sm shadow-2xl text-center"
        >
          <div className="w-14 h-14 bg-emerald-600/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto mb-4">
            <Lock className="w-7 h-7" />
          </div>
          <h1 className="text-xl font-bold text-white mb-1">Warehouse Stock Hub</h1>
          <p className="text-slate-400 text-sm mb-6">Factory &amp; Store Inventory Control</p>
          <input
            type="password"
            maxLength={6}
            value={pinInput}
            onChange={(e) => setPinInput(e.target.value)}
            placeholder="Enter PIN"
            className="w-full text-center tracking-[0.5em] text-2xl font-bold bg-slate-800 border border-slate-700 text-white rounded-xl py-3 mb-3 focus:outline-none focus:border-emerald-500"
            autoFocus
          />
          {pinError && <p className="text-red-400 text-xs mb-3">{pinError}</p>}
          <button
            type="submit"
            className="w-full bg-emerald-600 hover:bg-emerald-500 text-white font-semibold py-3 rounded-xl transition"
          >
            Unlock Inventory
          </button>
        </form>
      </div>
    );
  }

  const totalFactoryUnits = products.reduce((acc, p) => acc + p.factory_qty, 0);
  const totalStoreUnits = products.reduce((acc, p) => acc + p.store_qty, 0);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="bg-[#02682F] text-white shadow-md sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Package className="w-6 h-6" />
            <div>
              <h1 className="font-bold text-lg leading-tight">
                Naturally Green &amp; eNGe — Warehouse Hub
              </h1>
              <p className="text-xs text-emerald-100">
                Dual-Space Stock Control (Factory &amp; HSR Store)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={fetchAllData}
              className="p-2 bg-white/10 hover:bg-white/20 rounded-lg transition"
              title="Refresh Data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              onClick={() => exportInventoryToExcel(products, movements)}
              className="flex items-center gap-1.5 bg-white text-[#02682F] font-semibold text-sm px-3.5 py-2 rounded-lg hover:bg-emerald-50 transition shadow-sm"
            >
              <Download className="w-4 h-4" />
              Export Excel (30-Day)
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-4 py-6 space-y-6">
        {outOfStockAlerts.length > 0 && (
          <div className="bg-red-50 border-l-4 border-red-600 p-4 rounded-r-xl shadow-sm">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-red-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h2 className="font-bold text-red-900 text-sm">
                  Out-of-Stock Alert ({outOfStockAlerts.length} Product
                  {outOfStockAlerts.length > 1 ? 's' : ''})
                </h2>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {outOfStockAlerts.map((item) => (
                    <span
                      key={item.id}
                      className="inline-flex items-center gap-1.5 bg-red-100 text-red-800 text-xs font-medium px-2.5 py-1 rounded-md border border-red-200"
                    >
                      <strong>{item.name}</strong>:
                      {item.factory_qty === 0 && ' Factory (0)'}
                      {item.factory_qty === 0 && item.store_qty === 0 && ' &'}
                      {item.store_qty === 0 && ' Store (0)'}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Factory Stock</p>
              <p className="text-3xl font-bold text-slate-900 mt-1">{totalFactoryUnits}</p>
              <p className="text-xs text-slate-400 mt-0.5">Total units at Factory</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Warehouse className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">Store Stock</p>
              <p className="text-3xl font-bold text-slate-900 mt-1">{totalStoreUnits}</p>
              <p className="text-xs text-slate-400 mt-0.5">Total units at Store</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Store className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">
                Pending PDF Approvals
              </p>
              <p className="text-3xl font-bold text-blue-600 mt-1">{pendingUploads.length}</p>
              <p className="text-xs text-slate-400 mt-0.5">Awaiting location assignment</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center">
              <FileUp className="w-6 h-6" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {[
            { id: 'dashboard', label: '1. Live Stock & Count' },
            { id: 'upload', label: `2. Upload PDF & Approve (${pendingUploads.length})` },
            { id: 'dispatch', label: '3. Sales Dispatch (Out)' },
            { id: 'damage', label: '4. Stock Damage' },
            { id: 'ledger', label: '5. 30-Day Movement Log' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-lg text-sm font-semibold transition ${
                activeTab === tab.id
                  ? 'bg-[#02682F] text-white shadow-sm'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {activeTab === 'dashboard' && (
          <div className="space-y-6">
            <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-3">
                  <h2 className="font-bold text-slate-800">Complete Product Inventory</h2>
                  <span className="text-xs text-slate-500">{products.length} SKUs tracked</span>
                </div>
                <button
                  onClick={handleClearAllData}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear All Data
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-slate-100 text-slate-600 uppercase text-xs">
                    <tr>
                      <th className="px-4 py-3">SKU</th>
                      <th className="px-4 py-3">Product Name</th>
                      <th className="px-4 py-3 text-right">Factory Qty</th>
                      <th className="px-4 py-3 text-right">Store Qty</th>
                      <th className="px-4 py-3 text-right">Total Count</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {products.length === 0 ? (
                      <tr>
                        <td colSpan="7" className="px-4 py-8 text-center text-slate-400">
                          No products yet. Add your first product below or upload a stock PDF.
                        </td>
                      </tr>
                    ) : (
                      products.map((p) => {
                        const isEditing = editingId === p.id;
                        const isOOS = p.factory_qty === 0 || p.store_qty === 0;

                        if (isEditing) {
                          return (
                            <tr key={p.id} className="bg-emerald-50/70">
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={editForm.sku}
                                  onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })}
                                  className="w-28 border border-slate-300 rounded px-2 py-1 text-xs font-mono"
                                />
                              </td>
                              <td className="px-3 py-2">
                                <input
                                  type="text"
                                  value={editForm.name}
                                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                                  className="w-full min-w-[160px] border border-slate-300 rounded px-2 py-1 text-xs"
                                />
                              </td>
                              <td className="px-3 py-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  value={editForm.factory_qty}
                                  onChange={(e) =>
                                    setEditForm({ ...editForm, factory_qty: e.target.value })
                                  }
                                  className="w-20 border border-slate-300 rounded px-2 py-1 text-xs text-right font-bold"
                                />
                              </td>
                              <td className="px-3 py-2 text-right">
                                <input
                                  type="number"
                                  min="0"
                                  value={editForm.store_qty}
                                  onChange={(e) =>
                                    setEditForm({ ...editForm, store_qty: e.target.value })
                                  }
                                  className="w-20 border border-slate-300 rounded px-2 py-1 text-xs text-right font-bold"
                                />
                              </td>
                              <td className="px-3 py-2 text-right font-bold text-[#02682F]">
                                {(parseInt(editForm.factory_qty, 10) || 0) +
                                  (parseInt(editForm.store_qty, 10) || 0)}
                              </td>
                              <td className="px-3 py-2 text-xs text-slate-500">Editing...</td>
                              <td className="px-3 py-2 text-right whitespace-nowrap">
                                <button
                                  onClick={() => saveEdit(p.id)}
                                  className="inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold px-2.5 py-1 rounded mr-1"
                                >
                                  <Save className="w-3.5 h-3.5" /> Save
                                </button>
                                <button
                                  onClick={cancelEdit}
                                  className="inline-flex items-center gap-1 bg-slate-200 hover:bg-slate-300 text-slate-700 text-xs font-semibold px-2 py-1 rounded"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          );
                        }

                        return (
                          <tr key={p.id} className={isOOS ? 'bg-red-50/50' : 'hover:bg-slate-50'}>
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-600">
                              {p.sku}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                            <td
                              className={`px-4 py-3 text-right font-bold ${
                                p.factory_qty === 0 ? 'text-red-600' : 'text-slate-800'
                              }`}
                            >
                              {p.factory_qty}
                            </td>
                            <td
                              className={`px-4 py-3 text-right font-bold ${
                                p.store_qty === 0 ? 'text-red-600' : 'text-slate-800'
                              }`}
                            >
                              {p.store_qty}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold text-[#02682F]">
                              {p.factory_qty + p.store_qty}
                            </td>
                            <td className="px-4 py-3">
                              {isOOS ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">
                                  OUT OF STOCK
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">
                                  IN STOCK
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              <button
                                onClick={() => startEdit(p)}
                                className="inline-flex items-center gap-1 text-blue-600 hover:bg-blue-50 text-xs font-semibold px-2 py-1 rounded mr-1"
                                title="Edit Product & Stock"
                              >
                                <Pencil className="w-3.5 h-3.5" /> Edit
                              </button>
                              <button
                                onClick={() => deleteProduct(p)}
                                className="inline-flex items-center gap-1 text-red-600 hover:bg-red-50 text-xs font-semibold px-2 py-1 rounded"
                                title="Delete Product"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            <form
              onSubmit={handleAddProduct}
              className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm flex flex-wrap items-end gap-3"
            >
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">SKU Code</label>
                <input
                  type="text"
                  required
                  placeholder="NG-NEW-1KG"
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  className="border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div className="flex-1 min-w-[200px]">
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Product Name
                </label>
                <input
                  type="text"
                  required
                  placeholder="Product Name & Weight"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Alert Threshold
                </label>
                <input
                  type="number"
                  value={newThreshold}
                  onChange={(e) => setNewThreshold(e.target.value)}
                  className="w-24 border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <button
                type="submit"
                className="bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold px-4 py-2 rounded-lg flex items-center gap-1.5"
              >
                <Plus className="w-4 h-4" /> Add Product
              </button>
            </form>
          </div>
        )}

        {activeTab === 'upload' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <h2 className="font-bold text-slate-800 flex items-center gap-2">
                <FileUp className="w-5 h-5 text-[#02682F]" />
                Upload Stock Receipt PDF
              </h2>
              <p className="text-xs text-slate-500">
                Upload a stock update PDF. Parsed items go into the approval queue where you assign
                whether they were received at the <strong>Factory</strong> or <strong>Store</strong>.
              </p>

              <input
                type="file"
                accept="application/pdf"
                onChange={handlePdfFileChange}
                className="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-emerald-50 file:text-[#02682F] hover:file:bg-emerald-100"
              />

              {pdfPreviewItems.length > 0 && (
                <div className="space-y-3 pt-2">
                  <h3 className="text-xs font-bold uppercase text-slate-500">
                    Extracted Items ({pdfPreviewItems.length}) — Edit if needed
                  </h3>
                  <div className="space-y-2 max-h-64 overflow-y-auto">
                    {pdfPreviewItems.map((item, idx) => (
                      <div key={idx} className="flex items-center gap-2 text-sm">
                        <input
                          value={item.sku}
                          onChange={(e) => {
                            const copy = [...pdfPreviewItems];
                            copy[idx].sku = e.target.value;
                            setPdfPreviewItems(copy);
                          }}
                          className="w-28 border rounded px-2 py-1 font-mono text-xs"
                        />
                        <input
                          value={item.product_name}
                          onChange={(e) => {
                            const copy = [...pdfPreviewItems];
                            copy[idx].product_name = e.target.value;
                            setPdfPreviewItems(copy);
                          }}
                          className="flex-1 border rounded px-2 py-1 text-xs"
                        />
                        <input
                          type="number"
                          value={item.qty}
                          onChange={(e) => {
                            const copy = [...pdfPreviewItems];
                            copy[idx].qty = e.target.value;
                            setPdfPreviewItems(copy);
                          }}
                          className="w-20 border rounded px-2 py-1 text-xs text-right font-bold"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={handleQueuePdfBatch}
                    className="w-full bg-[#02682F] hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg text-sm"
                  >
                    Send {pdfPreviewItems.length} Items to Approval Queue
                  </button>
                </div>
              )}

              {rawPdfText && pdfPreviewItems.length === 0 && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                  No structured rows matched automatically. Extracted text preview:
                  <pre className="mt-2 whitespace-pre-wrap text-[11px] max-h-32 overflow-y-auto">
                    {rawPdfText}
                  </pre>
                </div>
              )}
            </div>

            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <h2 className="font-bold text-slate-800">
                Pending Location Approvals ({pendingUploads.length})
              </h2>
              {pendingUploads.length === 0 ? (
                <p className="text-sm text-slate-400 py-8 text-center">
                  No pending stock approvals right now.
                </p>
              ) : (
                <div className="space-y-3 max-h-[450px] overflow-y-auto">
                  {pendingUploads.map((item) => (
                    <div
                      key={item.id}
                      className="p-3.5 border border-slate-200 rounded-xl bg-slate-50 flex flex-col gap-2"
                    >
                      <div className="flex justify-between items-start">
                        <div>
                          <span className="text-[11px] font-mono bg-slate-200 px-1.5 py-0.5 rounded">
                            {item.sku}
                          </span>
                          <p className="font-bold text-sm text-slate-900 mt-1">
                            {item.product_name}
                          </p>
                          <p className="text-xs text-slate-500">File: {item.batch_filename}</p>
                        </div>
                        <span className="text-lg font-extrabold text-[#02682F]">+{item.qty}</span>
                      </div>

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          onClick={() => handleApprovePending(item, 'FACTORY')}
                          className="flex-1 flex items-center justify-center gap-1 bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold py-2 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve to Factory
                        </button>
                        <button
                          onClick={() => handleApprovePending(item, 'STORE')}
                          className="flex-1 flex items-center justify-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold py-2 rounded-lg"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve to Store
                        </button>
                        <button
                          onClick={() => handleRejectPending(item.id)}
                          className="p-2 text-red-600 hover:bg-red-100 rounded-lg"
                          title="Reject"
                        >
                          <XCircle className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'dispatch' && (
          <form
            onSubmit={(e) => handleOutwardMovement(e, 'DISPATCHED_SALE')}
            className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm max-w-xl space-y-4"
          >
            <h2 className="font-bold text-slate-800 flex items-center gap-2">
              <ArrowUpRight className="w-5 h-5 text-blue-600" />
              Record Sales Dispatch (Stock Out)
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Dispatch Location
              </label>
              <div className="grid grid-cols-2 gap-3">
                {['STORE', 'FACTORY'].map((loc) => (
                  <button
                    type="button"
                    key={loc}
                    onClick={() => setSelectedLocation(loc)}
                    className={`py-2.5 rounded-lg font-semibold text-sm border ${
                      selectedLocation === loc
                        ? 'bg-blue-600 text-white border-blue-600'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Select Product
              </label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — Factory: {p.factory_qty} | Store: {p.store_qty}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Quantity Dispatched
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={actionQty}
                  onChange={(e) => setActionQty(e.target.value)}
                  placeholder="0"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Order ID / Channel Note
                </label>
                <input
                  type="text"
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="e.g. Amazon / Walk-in / Porter"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2.5 rounded-lg text-sm"
            >
              Confirm Sales Dispatch &amp; Deduct Stock
            </button>
          </form>
        )}

        {activeTab === 'damage' && (
          <form
            onSubmit={(e) => handleOutwardMovement(e, 'DAMAGE')}
            className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm max-w-xl space-y-4"
          >
            <h2 className="font-bold text-red-700 flex items-center gap-2">
              <Trash2 className="w-5 h-5" />
              Report Damaged / Spoiled Stock
            </h2>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Location Where Damage Occurred
              </label>
              <div className="grid grid-cols-2 gap-3">
                {['FACTORY', 'STORE'].map((loc) => (
                  <button
                    type="button"
                    key={loc}
                    onClick={() => setSelectedLocation(loc)}
                    className={`py-2.5 rounded-lg font-semibold text-sm border ${
                      selectedLocation === loc
                        ? 'bg-red-600 text-white border-red-600'
                        : 'bg-slate-50 text-slate-700 border-slate-300'
                    }`}
                  >
                    {loc}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Select Product
              </label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.sku}) — Factory: {p.factory_qty} | Store: {p.store_qty}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Damaged Quantity
                </label>
                <input
                  type="number"
                  min="1"
                  required
                  value={actionQty}
                  onChange={(e) => setActionQty(e.target.value)}
                  placeholder="0"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">
                  Damage Reason
                </label>
                <input
                  type="text"
                  required
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="e.g. Torn pouch / Moisture"
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm"
                />
              </div>
            </div>

            <button
              type="submit"
              className="w-full bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-lg text-sm"
            >
              Log Damaged Stock &amp; Deduct
            </button>
          </form>
        )}

        {activeTab === 'ledger' && (
          <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 border-b border-slate-200 flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="font-bold text-slate-800">
                  Rolling 1-Month Stock History (Received, Dispatched &amp; Damaged)
                </h2>
                <span className="text-xs text-slate-500">
                  {movements.length} records (last 30 days) — click Undo to reverse a wrong entry
                </span>
              </div>
              {movements.length > 0 && (
                <button
                  onClick={handleClearMovementLog}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 border border-red-200 px-3 py-1.5 rounded-lg transition"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear History Log
                </button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-100 text-slate-600 uppercase text-xs">
                  <tr>
                    <th className="px-4 py-3">Date &amp; Time</th>
                    <th className="px-4 py-3">Event</th>
                    <th className="px-4 py-3">Location</th>
                    <th className="px-4 py-3">Product</th>
                    <th className="px-4 py-3 text-right">Qty</th>
                    <th className="px-4 py-3">Note / Reference</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {movements.length === 0 ? (
                    <tr>
                      <td colSpan="7" className="px-4 py-8 text-center text-slate-400">
                        No stock movements recorded in the last 30 days.
                      </td>
                    </tr>
                  ) : (
                    movements.map((m) => (
                      <tr key={m.id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 text-xs text-slate-500 whitespace-nowrap">
                          {new Date(m.created_at).toLocaleString('en-IN')}
                        </td>
                        <td className="px-4 py-3">
                          {m.movement_type === 'RECEIVED' && (
                            <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-100 text-emerald-800">
                              RECEIVED (+)
                            </span>
                          )}
                          {m.movement_type === 'DISPATCHED_SALE' && (
                            <span className="px-2 py-0.5 rounded text-xs font-semibold bg-blue-100 text-blue-800">
                              DISPATCHED (-)
                            </span>
                          )}
                          {m.movement_type === 'DAMAGE' && (
                            <span className="px-2 py-0.5 rounded text-xs font-semibold bg-red-100 text-red-800">
                              DAMAGED (-)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-semibold text-xs">{m.location}</td>
                        <td className="px-4 py-3 font-medium">
                          {m.product_name}{' '}
                          <span className="text-xs text-slate-400 font-mono">({m.sku})</span>
                        </td>
                        <td className="px-4 py-3 text-right font-bold">{m.qty}</td>
                        <td className="px-4 py-3 text-xs text-slate-500">{m.reference_note}</td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <button
                            onClick={() => handleUndoMovement(m)}
                            className="inline-flex items-center gap-1 text-red-600 hover:bg-red-50 border border-red-200 text-xs font-semibold px-2.5 py-1 rounded-md transition"
                            title="Reverse stock count and delete this entry"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Undo
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
