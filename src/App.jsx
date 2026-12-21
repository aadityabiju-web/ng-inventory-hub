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
  Sparkles,
  Image as ImageIcon,
} from 'lucide-react';

const APP_PIN = import.meta.env.VITE_APP_PIN || '4321';
const CLEAR_DATA_PIN = import.meta.env.VITE_CLEAR_DATA_PIN || '9999';

// Compress large phone photos so they upload fast and stay under Vercel's 4.5MB limit
function compressImageToBase64(file, maxWidth = 1600, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.onload = () => {
      const img = new window.Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxWidth) {
          height = Math.round((height * maxWidth) / width);
          width = maxWidth;
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64: dataUrl.split(',')[1],
          mimeType: 'image/jpeg',
          previewUrl: dataUrl,
        });
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      resolve(dataUrl.split(',')[1]);
    };
    reader.readAsDataURL(file);
  });
}


// Helper functions for Company, Location Tracking (N/A), and Per-Location Thresholds
function getCompany(p) {
  if (p.company) return p.company;
  return (p.sku || '').toUpperCase().startsWith('KY-') ? 'KYARI' : 'NG';
}

function isFactoryTracked(p) {
  return p.track_factory !== false;
}

function isStoreTracked(p) {
  if (getCompany(p) === 'KYARI') return false;
  return p.track_store !== false;
}

function getFactoryMin(p) {
  return p.factory_low_threshold ?? p.low_stock_threshold ?? 10;
}

function getStoreMin(p) {
  return p.store_low_threshold ?? p.low_stock_threshold ?? 10;
}

function getStockStatus(p) {
  const fTracked = isFactoryTracked(p);
  const sTracked = isStoreTracked(p);
  const fMin = getFactoryMin(p);
  const sMin = getStoreMin(p);

  const factoryOOS = fTracked && p.factory_qty === 0;
  const storeOOS = sTracked && p.store_qty === 0;
  const factoryLow = fTracked && p.factory_qty > 0 && p.factory_qty <= fMin;
  const storeLow = sTracked && p.store_qty > 0 && p.store_qty <= sMin;

  return {
    fTracked,
    sTracked,
    fMin,
    sMin,
    factoryOOS,
    storeOOS,
    factoryLow,
    storeLow,
    isOOS: factoryOOS || storeOOS,
    isLow: !factoryOOS && !storeOOS && (factoryLow || storeLow),
  };
}

export default function App() {
  const [authenticated, setAuthenticated] = useState(
    () => sessionStorage.getItem('ng_inv_auth') === 'true'
  );
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');

  // Separate code modal for the Clear All Data button
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearCodeInput, setClearCodeInput] = useState('');
  const [clearCodeError, setClearCodeError] = useState('');

  const [activeTab, setActiveTab] = useState('dashboard');
  const [products, setProducts] = useState([]);
  const [pendingUploads, setPendingUploads] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(false);

  const [companyFilter, setCompanyFilter] = useState('ALL');

  // Inline Edit State
  const [editingId, setEditingId] = useState(null);
  const [editForm, setEditForm] = useState({
    company: 'NG',
    sku: '',
    name: '',
    track_factory: true,
    track_store: true,
    factory_qty: 0,
    store_qty: 0,
    factory_low_threshold: 10,
    store_low_threshold: 10,
  });

  // Upload (Photo or PDF) State
  const [pdfPreviewItems, setPdfPreviewItems] = useState([]);
  const [pdfFilename, setPdfFilename] = useState('');
  const [uploadedImagePreview, setUploadedImagePreview] = useState('');
  const [rawPdfText, setRawPdfText] = useState('');
  const [parsingStatus, setParsingStatus] = useState('');

  const [newCompany, setNewCompany] = useState('NG');
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newTrackFactory, setNewTrackFactory] = useState(true);
  const [newTrackStore, setNewTrackStore] = useState(true);
  const [newFactoryMin, setNewFactoryMin] = useState(10);
  const [newStoreMin, setNewStoreMin] = useState(10);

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

  // Inline Edit Handlers
  const startEdit = (product) => {
    const comp = getCompany(product);
    setEditingId(product.id);
    setEditForm({
      company: comp,
      sku: product.sku,
      name: product.name,
      track_factory: isFactoryTracked(product),
      track_store: comp === 'KYARI' ? false : isStoreTracked(product),
      factory_qty: product.factory_qty,
      store_qty: product.store_qty,
      factory_low_threshold: getFactoryMin(product),
      store_low_threshold: getStoreMin(product),
    });
  };

  const cancelEdit = () => setEditingId(null);

  const saveEdit = async (id) => {
    setLoading(true);
    const isKyari = editForm.company === 'KYARI';
    const trackFactory = Boolean(editForm.track_factory);
    const trackStore = isKyari ? false : Boolean(editForm.track_store);
    const fMin = Math.max(0, parseInt(editForm.factory_low_threshold, 10) || 0);
    const sMin = Math.max(0, parseInt(editForm.store_low_threshold, 10) || 0);

    const { error } = await supabase
      .from('inventory_products')
      .update({
        company: editForm.company,
        sku: editForm.sku.trim().toUpperCase(),
        name: editForm.name.trim(),
        track_factory: trackFactory,
        track_store: trackStore,
        factory_qty: trackFactory ? Math.max(0, parseInt(editForm.factory_qty, 10) || 0) : 0,
        store_qty: trackStore ? Math.max(0, parseInt(editForm.store_qty, 10) || 0) : 0,
        factory_low_threshold: fMin,
        store_low_threshold: sMin,
        low_stock_threshold: fMin,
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

  // Undo Movement Entry
  const handleUndoMovement = async (movement) => {
    const actionLabel =
      movement.movement_type === 'RECEIVED'
        ? `subtract ${movement.qty} from`
        : `add ${movement.qty} back to`;

    const ok = window.confirm(
      `Undo this entry for "${movement.product_name}"?\n\nThis will ${actionLabel} ${movement.location} stock and delete the log entry.`
    );
    if (!ok) return;

    setLoading(true);
    try {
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

  const handleClearAllData = () => {
    setClearCodeInput('');
    setClearCodeError('');
    setShowClearModal(true);
  };

  const confirmClearAllData = async (e) => {
    e.preventDefault();
    if (clearCodeInput.trim() !== CLEAR_DATA_PIN) {
      setClearCodeError('Incorrect delete code. Data was NOT cleared.');
      setClearCodeInput('');
      return;
    }

    setShowClearModal(false);
    setClearCodeInput('');
    setClearCodeError('');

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

  const outOfStockAlerts = products.filter((p) => getStockStatus(p).isOOS);
  const lowStockAlerts = products.filter((p) => getStockStatus(p).isLow);
  const filteredProducts = products.filter((p) =>
    companyFilter === 'ALL' ? true : getCompany(p) === companyFilter
  );

  // Upload Photo (JPG/PNG/WEBP) OR PDF -> AI Vision with PDF fallback
  const handleDocumentUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const isImage = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (!isImage && !isPdf) {
      alert('Please upload a JPG/PNG image or a PDF file.');
      return;
    }

    setPdfFilename(file.name);
    setPdfPreviewItems([]);
    setRawPdfText('');
    setUploadedImagePreview('');
    setParsingStatus('Reading document with AI Vision...');
    setLoading(true);

    try {
      let base64 = '';
      let mimeType = file.type;

      if (isImage) {
        const compressed = await compressImageToBase64(file);
        base64 = compressed.base64;
        mimeType = compressed.mimeType;
        setUploadedImagePreview(compressed.previewUrl);
      } else {
        base64 = await fileToBase64(file);
        mimeType = 'application/pdf';
      }

      const resp = await fetch('/api/parse-po', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileBase64: base64,
          mimeType,
          fileName: file.name,
          existingProducts: products.map((p) => ({ sku: p.sku, name: p.name })),
        }),
      });

      const data = await resp.json();

      if (resp.ok && Array.isArray(data.items)) {
        setPdfPreviewItems(data.items);
        setParsingStatus(
          data.items.length > 0
            ? `AI Vision extracted ${data.items.length} item(s). Review & edit below before queuing.`
            : 'AI Vision did not find any line items. You can add rows manually below.'
        );
      } else {
        throw new Error(data?.error || 'AI Vision request failed');
      }
    } catch (aiErr) {
      // Fallback to local PDF parser if it was a PDF
      if (isPdf) {
        try {
          const { parsedItems, rawText } = await parseStockPdf(file);
          setPdfPreviewItems(parsedItems);
          setRawPdfText(rawText);
          setParsingStatus(
            `Used built-in PDF parser (AI Vision note: ${aiErr.message}).`
          );
        } catch (pdfErr) {
          setParsingStatus('');
          alert('Failed to read PDF: ' + pdfErr.message);
        }
      } else {
        setParsingStatus(`AI Vision error: ${aiErr.message}`);
        alert(
          `Could not read image with AI Vision: ${aiErr.message}\n\nMake sure GEMINI_API_KEY is added in Vercel Settings -> Environment Variables and redeployed.`
        );
      }
    } finally {
      setLoading(false);
    }
  };

  const addBlankExtractedRow = () => {
    setPdfPreviewItems((prev) => [
      ...prev,
      { sku: 'NG-NEW', product_name: '', qty: 1 },
    ]);
  };

  const removeExtractedRow = (idx) => {
    setPdfPreviewItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleQueuePdfBatch = async () => {
    const validItems = pdfPreviewItems.filter(
      (it) => it.product_name.trim() && Number(it.qty) > 0
    );
    if (validItems.length === 0) {
      alert('Add at least one valid product and quantity.');
      return;
    }

    setLoading(true);
    const rows = validItems.map((item) => ({
      batch_filename: pdfFilename || 'Manual Upload',
      sku: (item.sku || 'NG-ITEM').trim().toUpperCase(),
      product_name: item.product_name.trim(),
      qty: Number(item.qty),
      status: 'PENDING',
    }));

    const { error } = await supabase.from('pending_stock_uploads').insert(rows);
    if (error) {
      alert('Error queuing batch: ' + error.message);
    } else {
      setPdfPreviewItems([]);
      setPdfFilename('');
      setUploadedImagePreview('');
      setRawPdfText('');
      setParsingStatus('');
      await fetchAllData();
      alert('Items queued for location approval!');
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
        reference_note: `PO: ${pendingItem.batch_filename}`,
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
    const isKyari = newCompany === 'KYARI';
    const fMin = Math.max(0, parseInt(newFactoryMin, 10) || 0);
    const sMin = Math.max(0, parseInt(newStoreMin, 10) || 0);

    const { error } = await supabase.from('inventory_products').insert({
      company: newCompany,
      sku: newSku.trim().toUpperCase(),
      name: newName.trim(),
      track_factory: newTrackFactory,
      track_store: isKyari ? false : newTrackStore,
      factory_low_threshold: fMin,
      store_low_threshold: sMin,
      low_stock_threshold: fMin,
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

  const totalFactoryUnits = products
    .filter((p) => getCompany(p) === 'NG' && isFactoryTracked(p))
    .reduce((acc, p) => acc + p.factory_qty, 0);
  const totalStoreUnits = products
    .filter((p) => getCompany(p) === 'NG' && isStoreTracked(p))
    .reduce((acc, p) => acc + p.store_qty, 0);
  const totalKyariUnits = products
    .filter((p) => getCompany(p) === 'KYARI')
    .reduce((acc, p) => acc + p.factory_qty, 0);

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
                  {outOfStockAlerts.map((item) => {
                    const st = getStockStatus(item);
                    return (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1.5 bg-red-100 text-red-800 text-xs font-medium px-2.5 py-1 rounded-md border border-red-200"
                      >
                        <strong>{item.name}</strong>:
                        {st.factoryOOS && ' Factory (0)'}
                        {st.factoryOOS && st.storeOOS && ' &'}
                        {st.storeOOS && ' Store (0)'}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        {lowStockAlerts.length > 0 && (
          <div className="bg-amber-50 border-l-4 border-amber-500 p-4 rounded-r-xl shadow-sm">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div className="flex-1">
                <h2 className="font-bold text-amber-900 text-sm">
                  Low-Stock Alert ({lowStockAlerts.length} Product
                  {lowStockAlerts.length > 1 ? 's' : ''})
                </h2>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {lowStockAlerts.map((item) => {
                    const st = getStockStatus(item);
                    return (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1.5 bg-amber-100 text-amber-900 text-xs font-medium px-2.5 py-1 rounded-md border border-amber-200"
                      >
                        <strong>{item.name}</strong>:
                        {st.factoryLow && ` Factory (${item.factory_qty} ≤ ${st.fMin})`}
                        {st.factoryLow && st.storeLow && ' &'}
                        {st.storeLow && ` Store (${item.store_qty} ≤ ${st.sMin})`}
                      </span>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">NG Factory Stock</p>
              <p className="text-3xl font-bold text-slate-900 mt-1">{totalFactoryUnits}</p>
              <p className="text-xs text-slate-400 mt-0.5">Naturally Green at Factory</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center">
              <Warehouse className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">NG Store Stock</p>
              <p className="text-3xl font-bold text-slate-900 mt-1">{totalStoreUnits}</p>
              <p className="text-xs text-slate-400 mt-0.5">HSR Store (eNGe)</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <Store className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">KYARI Warehouse</p>
              <p className="text-3xl font-bold text-purple-700 mt-1">{totalKyariUnits}</p>
              <p className="text-xs text-slate-400 mt-0.5">Warehouse only (Store N/A)</p>
            </div>
            <div className="w-12 h-12 rounded-xl bg-purple-100 text-purple-700 flex items-center justify-center">
              <Package className="w-6 h-6" />
            </div>
          </div>

          <div className="bg-white p-5 rounded-xl border border-slate-200 shadow-sm flex items-center justify-between">
            <div>
              <p className="text-xs font-semibold uppercase text-slate-500">
                Pending PO Approvals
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
            { id: 'upload', label: `2. Upload PO (Photo / PDF) (${pendingUploads.length})` },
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
              <div className="p-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-bold text-slate-800">Complete Product Inventory</h2>
                  <span className="text-xs text-slate-500">
                    {filteredProducts.length} of {products.length} SKUs
                  </span>
                  <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg">
                    {[
                      { id: 'ALL', label: 'All' },
                      { id: 'NG', label: 'Naturally Green / eNGe' },
                      { id: 'KYARI', label: 'KYARI (Warehouse Only)' },
                    ].map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => setCompanyFilter(f.id)}
                        className={`px-2.5 py-1 rounded-md text-xs font-semibold transition ${
                          companyFilter === f.id
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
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
                      <th className="px-4 py-3">Company</th>
                      <th className="px-4 py-3">SKU</th>
                      <th className="px-4 py-3">Product Name</th>
                      <th className="px-4 py-3 text-right">Factory Qty (Min)</th>
                      <th className="px-4 py-3 text-right">Store Qty (Min)</th>
                      <th className="px-4 py-3 text-right">Total</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredProducts.length === 0 ? (
                      <tr>
                        <td colSpan="8" className="px-4 py-8 text-center text-slate-400">
                          No products in this category yet. Add a product below or upload a PO.
                        </td>
                      </tr>
                    ) : (
                      filteredProducts.map((p) => {
                        const isEditing = editingId === p.id;
                        const comp = getCompany(p);
                        const st = getStockStatus(p);

                        if (isEditing) {
                          const editIsKyari = editForm.company === 'KYARI';
                          return (
                            <tr key={p.id} className="bg-emerald-50/70 align-top">
                              <td className="px-3 py-2.5">
                                <select
                                  value={editForm.company}
                                  onChange={(e) => {
                                    const nextComp = e.target.value;
                                    setEditForm({
                                      ...editForm,
                                      company: nextComp,
                                      track_store:
                                        nextComp === 'KYARI' ? false : editForm.track_store,
                                    });
                                  }}
                                  className="border border-slate-300 rounded px-2 py-1 text-xs font-semibold bg-white"
                                >
                                  <option value="NG">NG / eNGe</option>
                                  <option value="KYARI">KYARI</option>
                                </select>
                              </td>
                              <td className="px-3 py-2.5">
                                <input
                                  type="text"
                                  value={editForm.sku}
                                  onChange={(e) => setEditForm({ ...editForm, sku: e.target.value })}
                                  className="w-24 border border-slate-300 rounded px-2 py-1 text-xs font-mono bg-white"
                                />
                              </td>
                              <td className="px-3 py-2.5">
                                <input
                                  type="text"
                                  value={editForm.name}
                                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                                  className="w-full min-w-[150px] border border-slate-300 rounded px-2 py-1 text-xs bg-white"
                                />
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className="flex flex-col items-end gap-1">
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={editForm.track_factory}
                                      onChange={(e) =>
                                        setEditForm({ ...editForm, track_factory: e.target.checked })
                                      }
                                    />
                                    Track Factory
                                  </label>
                                  {editForm.track_factory ? (
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        value={editForm.factory_qty}
                                        onChange={(e) =>
                                          setEditForm({ ...editForm, factory_qty: e.target.value })
                                        }
                                        className="w-16 border border-slate-300 rounded px-1.5 py-1 text-xs text-right font-bold bg-white"
                                        title="Factory Qty"
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        value={editForm.factory_low_threshold}
                                        onChange={(e) =>
                                          setEditForm({
                                            ...editForm,
                                            factory_low_threshold: e.target.value,
                                          })
                                        }
                                        className="w-14 border border-amber-300 rounded px-1.5 py-1 text-xs text-right bg-amber-50"
                                        title="Factory Lowest Limit"
                                        placeholder="Min"
                                      />
                                    </div>
                                  ) : (
                                    <span className="text-xs font-semibold text-slate-400">N/A</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right">
                                <div className="flex flex-col items-end gap-1">
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      disabled={editIsKyari}
                                      checked={!editIsKyari && editForm.track_store}
                                      onChange={(e) =>
                                        setEditForm({ ...editForm, track_store: e.target.checked })
                                      }
                                    />
                                    {editIsKyari ? 'Store N/A' : 'Track Store'}
                                  </label>
                                  {!editIsKyari && editForm.track_store ? (
                                    <div className="flex items-center gap-1">
                                      <input
                                        type="number"
                                        min="0"
                                        value={editForm.store_qty}
                                        onChange={(e) =>
                                          setEditForm({ ...editForm, store_qty: e.target.value })
                                        }
                                        className="w-16 border border-slate-300 rounded px-1.5 py-1 text-xs text-right font-bold bg-white"
                                        title="Store Qty"
                                      />
                                      <input
                                        type="number"
                                        min="0"
                                        value={editForm.store_low_threshold}
                                        onChange={(e) =>
                                          setEditForm({
                                            ...editForm,
                                            store_low_threshold: e.target.value,
                                          })
                                        }
                                        className="w-14 border border-amber-300 rounded px-1.5 py-1 text-xs text-right bg-amber-50"
                                        title="Store Lowest Limit"
                                        placeholder="Min"
                                      />
                                    </div>
                                  ) : (
                                    <span className="text-xs font-semibold text-slate-400">N/A</span>
                                  )}
                                </div>
                              </td>
                              <td className="px-3 py-2.5 text-right font-bold text-[#02682F]">
                                {(editForm.track_factory ? parseInt(editForm.factory_qty, 10) || 0 : 0) +
                                  (!editIsKyari && editForm.track_store
                                    ? parseInt(editForm.store_qty, 10) || 0
                                    : 0)}
                              </td>
                              <td className="px-3 py-2.5 text-xs text-slate-500">Editing...</td>
                              <td className="px-3 py-2.5 text-right whitespace-nowrap">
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

                        const totalCount =
                          (st.fTracked ? p.factory_qty : 0) + (st.sTracked ? p.store_qty : 0);

                        return (
                          <tr
                            key={p.id}
                            className={
                              st.isOOS
                                ? 'bg-red-50/50'
                                : st.isLow
                                ? 'bg-amber-50/40'
                                : 'hover:bg-slate-50'
                            }
                          >
                            <td className="px-4 py-3 whitespace-nowrap">
                              {comp === 'KYARI' ? (
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-100 text-purple-800">
                                  KYARI
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-bold bg-emerald-100 text-emerald-800">
                                  NG / eNGe
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-600">
                              {p.sku}
                            </td>
                            <td className="px-4 py-3 font-medium text-slate-900">{p.name}</td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {st.fTracked ? (
                                <>
                                  <span
                                    className={`font-bold ${
                                      st.factoryOOS
                                        ? 'text-red-600'
                                        : st.factoryLow
                                        ? 'text-amber-600'
                                        : 'text-slate-800'
                                    }`}
                                  >
                                    {p.factory_qty}
                                  </span>
                                  <span className="text-[11px] text-slate-400 ml-1">
                                    (min {st.fMin})
                                  </span>
                                </>
                              ) : (
                                <span className="text-xs font-semibold text-slate-400">N/A</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {st.sTracked ? (
                                <>
                                  <span
                                    className={`font-bold ${
                                      st.storeOOS
                                        ? 'text-red-600'
                                        : st.storeLow
                                        ? 'text-amber-600'
                                        : 'text-slate-800'
                                    }`}
                                  >
                                    {p.store_qty}
                                  </span>
                                  <span className="text-[11px] text-slate-400 ml-1">
                                    (min {st.sMin})
                                  </span>
                                </>
                              ) : (
                                <span className="text-xs font-semibold text-slate-400">N/A</span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-extrabold text-[#02682F]">
                              {totalCount}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              {st.isOOS ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">
                                  OUT OF STOCK
                                </span>
                              ) : st.isLow ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-800">
                                  LOW STOCK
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
                                title="Edit Product, Limits & Locations"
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
              className="bg-white p-4 rounded-xl border border-slate-200 shadow-sm space-y-3"
            >
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Company</label>
                  <select
                    value={newCompany}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewCompany(val);
                      if (val === 'KYARI') {
                        setNewTrackFactory(true);
                        setNewTrackStore(false);
                      } else {
                        setNewTrackStore(true);
                      }
                    }}
                    className="border border-slate-300 rounded-lg px-3 py-2 text-sm font-semibold bg-white"
                  >
                    <option value="NG">Naturally Green / eNGe</option>
                    <option value="KYARI">KYARI (Warehouse Only)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">SKU Code</label>
                  <input
                    type="text"
                    required
                    placeholder={newCompany === 'KYARI' ? 'KY-NEW' : 'NG-NEW-1KG'}
                    value={newSku}
                    onChange={(e) => setNewSku(e.target.value)}
                    className="w-32 border border-slate-300 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div className="flex-1 min-w-[180px]">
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
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newTrackFactory}
                      onChange={(e) => setNewTrackFactory(e.target.checked)}
                    />
                    Factory Min
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={!newTrackFactory}
                    value={newFactoryMin}
                    onChange={(e) => setNewFactoryMin(e.target.value)}
                    className="w-24 border border-slate-300 rounded-lg px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
                <div>
                  <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-600 mb-1 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={newCompany === 'KYARI'}
                      checked={newCompany !== 'KYARI' && newTrackStore}
                      onChange={(e) => setNewTrackStore(e.target.checked)}
                    />
                    {newCompany === 'KYARI' ? 'Store (N/A)' : 'Store Min'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    disabled={newCompany === 'KYARI' || !newTrackStore}
                    value={newStoreMin}
                    onChange={(e) => setNewStoreMin(e.target.value)}
                    className="w-24 border border-slate-300 rounded-lg px-3 py-2 text-sm disabled:bg-slate-100 disabled:text-slate-400"
                  />
                </div>
                <button
                  type="submit"
                  className="bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold px-4 py-2 rounded-lg flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" /> Add Product
                </button>
              </div>
            </form>
          </div>
        )}

        {activeTab === 'upload' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white p-6 rounded-xl border border-slate-200 shadow-sm space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold text-slate-800 flex items-center gap-2">
                  <ImageIcon className="w-5 h-5 text-[#02682F]" />
                  Upload PO / Invoice (Photo or PDF)
                </h2>
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-emerald-50 text-[#02682F] border border-emerald-200 px-2 py-0.5 rounded-full">
                  <Sparkles className="w-3 h-3" /> AI Vision Ready
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Upload a <strong>photo / WhatsApp screenshot (JPG, PNG)</strong> or a{' '}
                <strong>PDF invoice</strong>. AI extracts the items into the approval queue where
                you assign them to <strong>Factory</strong> or <strong>Store</strong>.
              </p>

              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={handleDocumentUpload}
                className="block w-full text-sm text-slate-600 file:mr-4 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-semibold file:bg-emerald-50 file:text-[#02682F] hover:file:bg-emerald-100"
              />

              {parsingStatus && (
                <div className="p-2.5 rounded-lg bg-slate-100 text-xs text-slate-700 font-medium">
                  {parsingStatus}
                </div>
              )}

              {uploadedImagePreview && (
                <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-50">
                  <img
                    src={uploadedImagePreview}
                    alt="Uploaded PO preview"
                    className="max-h-48 w-full object-contain"
                  />
                </div>
              )}

              {pdfPreviewItems.length > 0 && (
                <div className="space-y-3 pt-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase text-slate-500">
                      Extracted Items ({pdfPreviewItems.length}) — Edit if needed
                    </h3>
                    <button
                      type="button"
                      onClick={addBlankExtractedRow}
                      className="text-xs font-semibold text-[#02682F] hover:underline"
                    >
                      + Add Row
                    </button>
                  </div>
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
                          placeholder="SKU"
                          className="w-28 border rounded px-2 py-1 font-mono text-xs"
                        />
                        <input
                          value={item.product_name}
                          onChange={(e) => {
                            const copy = [...pdfPreviewItems];
                            copy[idx].product_name = e.target.value;
                            setPdfPreviewItems(copy);
                          }}
                          placeholder="Product Name"
                          className="flex-1 border rounded px-2 py-1 text-xs"
                        />
                        <input
                          type="number"
                          min="1"
                          value={item.qty}
                          onChange={(e) => {
                            const copy = [...pdfPreviewItems];
                            copy[idx].qty = e.target.value;
                            setPdfPreviewItems(copy);
                          }}
                          className="w-20 border rounded px-2 py-1 text-xs text-right font-bold"
                        />
                        <button
                          type="button"
                          onClick={() => removeExtractedRow(idx)}
                          className="p-1 text-red-500 hover:bg-red-50 rounded"
                          title="Remove row"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={handleQueuePdfBatch}
                    className="w-full bg-[#02682F] hover:bg-emerald-800 text-white font-semibold py-2.5 rounded-lg text-sm"
                  >
                    Send {pdfPreviewItems.length} Item{pdfPreviewItems.length > 1 ? 's' : ''} to
                    Approval Queue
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
      {showClearModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={confirmClearAllData}
            className="bg-white border border-red-200 rounded-2xl p-6 w-full max-w-sm shadow-2xl text-center"
          >
            <div className="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-3">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-bold text-slate-900">Clear All Warehouse Data</h3>
            <p className="text-xs text-slate-600 mt-1 mb-4">
              This will permanently delete <strong>ALL products</strong>,{' '}
              <strong>ALL pending approvals</strong>, and <strong>ALL movement logs</strong>. Enter
              the separate delete code to confirm.
            </p>
            <input
              type="password"
              maxLength={10}
              value={clearCodeInput}
              onChange={(e) => setClearCodeInput(e.target.value)}
              placeholder="Enter Delete Code"
              className="w-full text-center tracking-[0.4em] text-xl font-bold bg-slate-50 border border-slate-300 text-slate-900 rounded-xl py-2.5 mb-2 focus:outline-none focus:border-red-500"
              autoFocus
            />
            {clearCodeError && (
              <p className="text-red-600 text-xs font-medium mb-3">{clearCodeError}</p>
            )}
            <div className="flex gap-2 mt-3">
              <button
                type="button"
                onClick={() => {
                  setShowClearModal(false);
                  setClearCodeInput('');
                  setClearCodeError('');
                }}
                className="flex-1 bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold py-2.5 rounded-xl text-sm transition"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 bg-red-600 hover:bg-red-700 text-white font-semibold py-2.5 rounded-xl text-sm transition"
              >
                Delete All Data
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

