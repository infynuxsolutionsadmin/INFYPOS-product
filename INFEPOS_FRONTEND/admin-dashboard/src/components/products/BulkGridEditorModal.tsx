import React, { useEffect, useMemo, useState } from 'react';
import {
  X,
  Plus,
  Save,
  Trash2,
  Search,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Table2,
  Store as StoreIcon,
  Loader2,
} from 'lucide-react';
import {
  getProducts,
  createProduct,
  updateProduct,
  deleteProduct,
} from '../../api/products.api';
import { createInventory, updateInventory } from '../../api/inventory.api';
import { getStores } from '../../api/stores.api';
import { useAuthStore } from '../../stores/authStore';
import type { ProductStatus } from '../../types/products';
import type { Store } from '../../types/stores';

interface BulkGridEditorModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  initialStoreId?: string;
}

interface GridRow {
  rowKey: string;
  id?: string;
  isNew: boolean;
  isDirty: boolean;
  productDirty: boolean;
  inventoryDirty: boolean;
  markedForArchive: boolean;
  inventoryId?: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  brand: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  vatRate: number;
  status: ProductStatus;
  quantityOnHand: number;
  minimumStock: number;
  maximumStock: number;
  reorderLevel: number;
  error?: string | null;
}

function buildRowFromProduct(p: any, storeId: string): GridRow {
  const invList = Array.isArray(p.inventories) ? p.inventories : [];
  const inv = storeId ? invList.find((i: any) => i.storeId === storeId) : invList[0];

  return {
    rowKey: p.id,
    id: p.id,
    isNew: false,
    isDirty: false,
    productDirty: false,
    inventoryDirty: false,
    markedForArchive: false,
    inventoryId: inv?.id,
    name: p.name || '',
    sku: p.sku || '',
    barcode: p.barcode || '',
    category: p.category || '',
    brand: p.brand || '',
    unit: p.unit || 'pcs',
    costPrice: Number(p.costPrice ?? 0),
    sellingPrice: Number(p.sellingPrice ?? 0),
    vatRate: p.vatRate !== undefined && p.vatRate !== null ? Number(p.vatRate) : 20,
    status: (p.status || 'ACTIVE') as ProductStatus,
    quantityOnHand: inv ? Number(inv.quantityOnHand ?? 0) : 0,
    minimumStock: inv ? Number(inv.minimumStock ?? 0) : 0,
    maximumStock: inv ? Number(inv.maximumStock ?? 1000) : 1000,
    reorderLevel: inv ? Number(inv.reorderLevel ?? 10) : 10,
    error: null,
  };
}

export const BulkGridEditorModal: React.FC<BulkGridEditorModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  initialStoreId,
}) => {
  const user = useAuthStore((s) => s.user);
  const isStoreScoped = Boolean(user?.storeId && user?.roleCode !== 'OWNER' && user?.roleCode !== 'SYSTEM_ADMIN');

  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStoreId, setSelectedStoreId] = useState<string>('');
  const [rawProducts, setRawProducts] = useState<any[]>([]);
  const [rows, setRows] = useState<GridRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ALL' | 'CHANGED'>('ALL');
  const [viewScope, setViewScope] = useState<'STORE' | 'ALL'>('STORE');
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [saveSummary, setSaveSummary] = useState<string | null>(null);

  const buildScopedRows = (items: any[], storeId: string, scope: 'STORE' | 'ALL') => {
    const filtered =
      scope === 'STORE' && storeId
        ? items.filter((p: any) =>
            Array.isArray(p.inventories) &&
            p.inventories.some((i: any) => i.storeId === storeId && i.status === 'ACTIVE'),
          )
        : items;
    return filtered.map((p: any) => buildRowFromProduct(p, storeId));
  };

  const loadAll = async (preferredStoreId?: string, scopeOverride?: 'STORE' | 'ALL') => {
    setLoading(true);
    setGlobalError(null);
    try {
      const [prodRes, storeRes] = await Promise.all([
        getProducts({ page: 1, limit: 10000 }),
        getStores({ limit: 100 }),
      ]);
      const activeStores = (storeRes.items || []).filter((s) => s.status === 'ACTIVE');
      setStores(activeStores);

      const resolvedStore =
        (isStoreScoped && user?.storeId) ||
        preferredStoreId ||
        selectedStoreId ||
        activeStores[0]?.id ||
        '';
      setSelectedStoreId(resolvedStore);

      const activeScope = scopeOverride ?? viewScope;
      const items = prodRes.items || [];
      setRawProducts(items);
      setRows(buildScopedRows(items, resolvedStore, activeScope));
    } catch (err: any) {
      setGlobalError(err?.response?.data?.message || err?.message || 'Failed to load catalog for grid editor.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen) {
      setSaveSummary(null);
      setSearch('');
      setFilterMode('ALL');
      setViewScope('STORE');
      loadAll(initialStoreId, 'STORE');
    }
  }, [isOpen]);

  const dirtyCount = useMemo(
    () => rows.filter((r) => r.isNew || r.isDirty || r.markedForArchive).length,
    [rows],
  );

  const handleStoreChange = (newStoreId: string) => {
    if (dirtyCount > 0) {
      const ok = window.confirm(
        `You have ${dirtyCount} unsaved row(s). Switching stores will reload stock columns and discard unsaved edits. Continue?`,
      );
      if (!ok) return;
    }
    setSelectedStoreId(newStoreId);
    setRows(buildScopedRows(rawProducts, newStoreId, viewScope));
    setSaveSummary(null);
    setGlobalError(null);
  };

  const handleViewScopeChange = (newScope: 'STORE' | 'ALL') => {
    if (newScope === viewScope) return;
    if (dirtyCount > 0) {
      const ok = window.confirm(
        `You have ${dirtyCount} unsaved row(s). Switching view mode will reload rows and discard unsaved edits. Continue?`,
      );
      if (!ok) return;
    }
    setViewScope(newScope);
    setRows(buildScopedRows(rawProducts, selectedStoreId, newScope));
    setSaveSummary(null);
    setGlobalError(null);
  };

  const updateCell = (
    rowKey: string,
    field: keyof GridRow,
    value: any,
    scope: 'product' | 'inventory',
  ) => {
    setSaveSummary(null);
    setRows((prev) =>
      prev.map((r) => {
        if (r.rowKey !== rowKey) return r;
        return {
          ...r,
          [field]: value,
          isDirty: true,
          productDirty: scope === 'product' ? true : r.productDirty,
          inventoryDirty: scope === 'inventory' ? true : r.inventoryDirty,
          error: null,
        };
      }),
    );
  };

  const handleAddRow = () => {
    const newKey = `new-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const blankRow: GridRow = {
      rowKey: newKey,
      isNew: true,
      isDirty: true,
      productDirty: true,
      inventoryDirty: true,
      markedForArchive: false,
      name: '',
      sku: '',
      barcode: '',
      category: 'General',
      brand: '',
      unit: 'pcs',
      costPrice: 0,
      sellingPrice: 0,
      vatRate: 20,
      status: 'ACTIVE',
      quantityOnHand: 0,
      minimumStock: 5,
      maximumStock: 1000,
      reorderLevel: 10,
      error: null,
    };
    setRows((prev) => [blankRow, ...prev]);
    setFilterMode('ALL');
    setSearch('');
  };

  const handleToggleDelete = (row: GridRow) => {
    if (row.isNew) {
      setRows((prev) => prev.filter((r) => r.rowKey !== row.rowKey));
      return;
    }
    setRows((prev) =>
      prev.map((r) =>
        r.rowKey === row.rowKey ? { ...r, markedForArchive: !r.markedForArchive, error: null } : r,
      ),
    );
  };

  const handleDiscardAll = () => {
    setRows(buildScopedRows(rawProducts, selectedStoreId, viewScope));
    setGlobalError(null);
    setSaveSummary(null);
  };

  const handleSaveAll = async () => {
    setGlobalError(null);
    setSaveSummary(null);

    const pending = rows.filter((r) => r.isNew || r.isDirty || r.markedForArchive);
    if (pending.length === 0) return;

    // 1. Validate SKUs & constraints before sending API calls
    const seenSkus = new Set<string>();
    for (const r of rows) {
      if (r.markedForArchive) continue;
      const skuNorm = r.sku.trim().toLowerCase();
      if (skuNorm) {
        if (seenSkus.has(skuNorm) && (r.isNew || r.isDirty)) {
          setRows((prev) =>
            prev.map((x) => (x.rowKey === r.rowKey ? { ...x, error: `Duplicate SKU "${r.sku}"` } : x)),
          );
          setGlobalError('Fix highlighted validation errors before saving.');
          return;
        }
        seenSkus.add(skuNorm);
      }
    }

    let hasValidationErrors = false;
    const validatedRows = rows.map((r) => {
      if (!(r.isNew || r.isDirty) || r.markedForArchive) return r;
      if (!r.name.trim() || !r.sku.trim() || !r.unit.trim()) {
        hasValidationErrors = true;
        return { ...r, error: 'Name, SKU, and Unit are required.' };
      }
      if (r.costPrice < 0 || r.sellingPrice < 0) {
        hasValidationErrors = true;
        return { ...r, error: 'Prices cannot be negative.' };
      }
      if (r.quantityOnHand < 0 || r.minimumStock < 0 || r.maximumStock < 0 || r.reorderLevel < 0) {
        hasValidationErrors = true;
        return { ...r, error: 'Stock values cannot be negative.' };
      }
      if (r.maximumStock < r.minimumStock) {
        hasValidationErrors = true;
        return { ...r, error: 'Max stock cannot be less than Min stock.' };
      }
      if (r.reorderLevel > r.maximumStock) {
        hasValidationErrors = true;
        return { ...r, error: 'Reorder level cannot exceed Max stock.' };
      }
      return { ...r, error: null };
    });

    if (hasValidationErrors) {
      setRows(validatedRows);
      setGlobalError('Fix highlighted validation errors before saving.');
      return;
    }

    setSaving(true);
    let savedCount = 0;
    let archivedCount = 0;
    let failedCount = 0;

    const updatedMap = new Map<string, Partial<GridRow>>();

    for (const r of pending) {
      try {
        if (r.markedForArchive && r.id) {
          await deleteProduct(r.id);
          archivedCount++;
          updatedMap.set(r.rowKey, {
            markedForArchive: false,
            isDirty: false,
            status: 'INACTIVE',
            error: null,
          });
          continue;
        }

        if (r.isNew) {
          await createProduct({
            name: r.name.trim(),
            sku: r.sku.trim(),
            barcode: r.barcode.trim() || undefined,
            category: r.category.trim() || undefined,
            brand: r.brand.trim() || undefined,
            unit: r.unit.trim() || 'pcs',
            costPrice: r.costPrice,
            sellingPrice: r.sellingPrice,
            vatRate: r.vatRate,
            status: r.status,
            trackInventory: true,
            storeId: selectedStoreId || undefined,
            initialStock: r.quantityOnHand,
            minimumStock: r.minimumStock,
            maximumStock: r.maximumStock,
            reorderLevel: r.reorderLevel,
          });
          savedCount++;
          updatedMap.set(r.rowKey, { isNew: false, isDirty: false, productDirty: false, inventoryDirty: false, error: null });
          continue;
        }

        if (r.id && r.productDirty) {
          await updateProduct(r.id, {
            name: r.name.trim(),
            sku: r.sku.trim(),
            barcode: r.barcode.trim() || undefined,
            category: r.category.trim() || undefined,
            brand: r.brand.trim() || undefined,
            unit: r.unit.trim() || 'pcs',
            costPrice: r.costPrice,
            sellingPrice: r.sellingPrice,
            vatRate: r.vatRate,
            status: r.status,
          });
        }

        if (r.id && r.inventoryDirty && selectedStoreId) {
          if (r.inventoryId) {
            await updateInventory(r.inventoryId, {
              quantityOnHand: r.quantityOnHand,
              minimumStock: r.minimumStock,
              maximumStock: r.maximumStock,
              reorderLevel: r.reorderLevel,
            });
          } else {
            await createInventory({
              storeId: selectedStoreId,
              productId: r.id,
              quantityOnHand: r.quantityOnHand,
              minimumStock: r.minimumStock,
              maximumStock: r.maximumStock,
              reorderLevel: r.reorderLevel,
            });
          }
        }

        savedCount++;
        updatedMap.set(r.rowKey, { isDirty: false, productDirty: false, inventoryDirty: false, error: null });
      } catch (err: any) {
        failedCount++;
        const rawMsg = err?.response?.data?.message || err?.message || 'Save failed';
        const msg = Array.isArray(rawMsg) ? rawMsg.join(', ') : String(rawMsg);
        updatedMap.set(r.rowKey, { error: msg });
      }
    }

    if (failedCount === 0) {
      await loadAll(selectedStoreId);
      onSuccess();
      setSaveSummary(
        `Saved ${savedCount} product(s)${archivedCount > 0 ? ` and archived ${archivedCount}` : ''}. POS catalog & store inventory are now up to date.`,
      );
    } else {
      setRows((prev) =>
        prev.map((r) => (updatedMap.has(r.rowKey) ? { ...r, ...updatedMap.get(r.rowKey) } : r)),
      );
      onSuccess();
      setGlobalError(`${failedCount} row(s) failed to save (highlighted in red). ${savedCount} succeeded.`);
    }

    setSaving(false);
  };

  const visibleRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (filterMode === 'CHANGED' && !(r.isNew || r.isDirty || r.markedForArchive)) return false;
      if (!q) return true;
      return (
        r.name.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.barcode.toLowerCase().includes(q) ||
        r.category.toLowerCase().includes(q) ||
        r.brand.toLowerCase().includes(q)
      );
    });
  }, [rows, search, filterMode]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-2 sm:p-4">
      <div className="bg-white rounded-3xl shadow-2xl border border-gray-200 w-full max-w-[96vw] h-[92vh] flex flex-col overflow-hidden">
        {/* Top Header */}
        <div className="px-6 py-4 bg-gradient-to-r from-[#1a1f36] to-[#2c3354] text-white flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-white/10 rounded-2xl">
              <Table2 className="h-5 w-5 text-indigo-200" />
            </div>
            <div>
              <h3 className="text-lg font-bold leading-tight">Bulk Catalog &amp; Inventory Grid Editor</h3>
              <p className="text-xs text-indigo-200">
                Edit products, prices, and store stock levels inline like Excel — updates Dashboard, Inventory &amp; POS
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 bg-white/10 px-3 py-1.5 rounded-xl border border-white/15">
              <StoreIcon className="h-4 w-4 text-indigo-200" />
              <select
                value={selectedStoreId}
                onChange={(e) => handleStoreChange(e.target.value)}
                disabled={isStoreScoped || loading || saving}
                className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer disabled:opacity-75"
              >
                {stores.map((s) => (
                  <option key={s.id} value={s.id} className="text-gray-900">
                    Shop: {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="p-2 rounded-xl text-white/75 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Toolbar */}
        <div className="px-6 py-3 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[260px]">
            <div className="relative flex-1 max-w-sm">
              <Search className="h-4 w-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by Name, SKU, Barcode, Brand..."
                className="w-full pl-9 pr-3 py-2 bg-white border border-gray-200 rounded-xl text-xs font-medium text-gray-800 focus:ring-2 focus:ring-[#5B58F2] focus:outline-none"
              />
            </div>

            <div className="inline-flex rounded-xl bg-white border border-gray-200 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => handleViewScopeChange('STORE')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewScope === 'STORE' ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
                title="Show only products stocked/assigned to this shop"
              >
                This Shop Only
              </button>
              <button
                type="button"
                onClick={() => handleViewScopeChange('ALL')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  viewScope === 'ALL' ? 'bg-indigo-600 text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
                title="Show full company catalog (lets you assign existing items to this shop)"
              >
                All Catalog ({rawProducts.length})
              </button>
            </div>

            <div className="inline-flex rounded-xl bg-white border border-gray-200 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setFilterMode('ALL')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  filterMode === 'ALL' ? 'bg-[#5B58F2] text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                All ({rows.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('CHANGED')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  filterMode === 'CHANGED' ? 'bg-amber-500 text-white' : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                Unsaved ({dirtyCount})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAddRow}
              disabled={loading || saving}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold shadow-sm transition-colors cursor-pointer disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              Add Row
            </button>
            {dirtyCount > 0 && (
              <button
                type="button"
                onClick={handleDiscardAll}
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white border border-gray-200 hover:bg-gray-100 text-gray-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Discard
              </button>
            )}
          </div>
        </div>

        {/* Alerts */}
        {(globalError || saveSummary) && (
          <div className="px-6 pt-3 shrink-0">
            {globalError && (
              <div className="bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-red-600 shrink-0" />
                <span>{globalError}</span>
              </div>
            )}
            {saveSummary && (
              <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{saveSummary}</span>
              </div>
            )}
          </div>
        )}

        {/* Spreadsheet Table */}
        <div className="flex-1 overflow-auto px-6 py-3">
          {loading ? (
            <div className="h-full flex flex-col items-center justify-center text-gray-500 gap-2">
              <Loader2 className="h-7 w-7 animate-spin text-[#5B58F2]" />
              <span className="text-xs font-medium">Loading products &amp; store inventory...</span>
            </div>
          ) : (
            <table className="min-w-[1400px] w-full border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-gray-600 uppercase text-[10px] font-bold tracking-wider">
                <tr>
                  <th className="border border-gray-200 px-2 py-2.5 text-center w-10">#</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left min-w-[190px]">Name *</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left min-w-[110px]">SKU *</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left min-w-[125px]">Barcode</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left min-w-[120px]">Category</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left min-w-[110px]">Brand</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-left w-20">Unit *</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-24">Cost (£)</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-24">Price (£)</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-center w-20">VAT %</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-24 bg-indigo-50/60">Stock</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-20 bg-indigo-50/60">Min</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-20 bg-indigo-50/60">Max</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-right w-20 bg-indigo-50/60">Reorder</th>
                  <th className="border border-gray-200 px-2.5 py-2.5 text-center w-24">Status</th>
                  <th className="border border-gray-200 px-2 py-2.5 text-center w-14">Del</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row, idx) => {
                  const rowBg = row.error
                    ? 'bg-red-50'
                    : row.markedForArchive
                    ? 'bg-rose-50/70 opacity-65'
                    : row.isNew
                    ? 'bg-emerald-50/50'
                    : row.isDirty
                    ? 'bg-amber-50/60'
                    : 'bg-white hover:bg-slate-50/70';

                  return (
                    <React.Fragment key={row.rowKey}>
                      <tr className={rowBg}>
                        <td className="border border-gray-200 px-2 py-1 text-center text-[11px] font-bold text-gray-500">
                          {idx + 1}
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.name}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'name', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded font-medium text-gray-900"
                            placeholder="Product name"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.sku}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'sku', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded font-mono text-gray-800"
                            placeholder="SKU"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.barcode}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'barcode', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded font-mono text-gray-700"
                            placeholder="Barcode"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.category}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'category', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-gray-700"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.brand}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'brand', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-gray-700"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="text"
                            value={row.unit}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'unit', e.target.value, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-gray-700"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.costPrice}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'costPrice', parseFloat(e.target.value) || 0, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            value={row.sellingPrice}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'sellingPrice', parseFloat(e.target.value) || 0, 'product')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono font-bold text-gray-900"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <select
                            value={row.vatRate}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'vatRate', Number(e.target.value), 'product')}
                            className="w-full px-1 py-1.5 bg-transparent focus:bg-white focus:outline-none rounded text-center"
                          >
                            <option value={20}>20%</option>
                            <option value={5}>5%</option>
                            <option value={0}>0%</option>
                          </select>
                        </td>
                        <td className="border border-gray-200 p-0.5 bg-indigo-50/20">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={row.quantityOnHand}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'quantityOnHand', parseFloat(e.target.value) || 0, 'inventory')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono font-bold text-indigo-950"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5 bg-indigo-50/20">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={row.minimumStock}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'minimumStock', parseFloat(e.target.value) || 0, 'inventory')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5 bg-indigo-50/20">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={row.maximumStock}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'maximumStock', parseFloat(e.target.value) || 0, 'inventory')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5 bg-indigo-50/20">
                          <input
                            type="number"
                            step="1"
                            min="0"
                            value={row.reorderLevel}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'reorderLevel', parseFloat(e.target.value) || 0, 'inventory')}
                            className="w-full px-2 py-1.5 bg-transparent focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#5B58F2] rounded text-right font-mono"
                          />
                        </td>
                        <td className="border border-gray-200 p-0.5">
                          <select
                            value={row.status}
                            disabled={row.markedForArchive}
                            onChange={(e) => updateCell(row.rowKey, 'status', e.target.value as ProductStatus, 'product')}
                            className="w-full px-1 py-1.5 bg-transparent focus:bg-white focus:outline-none rounded text-center font-semibold"
                          >
                            <option value="ACTIVE">ACTIVE</option>
                            <option value="INACTIVE">INACTIVE</option>
                            <option value="DRAFT">DRAFT</option>
                          </select>
                        </td>
                        <td className="border border-gray-200 p-1 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleDelete(row)}
                            title={row.isNew ? 'Remove row' : row.markedForArchive ? 'Undo archive' : 'Archive product'}
                            className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                              row.markedForArchive
                                ? 'bg-red-600 text-white'
                                : 'text-red-500 hover:bg-red-50'
                            }`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                      {row.error && (
                        <tr className="bg-red-50">
                          <td colSpan={16} className="border border-red-200 px-3 py-1 text-[11px] font-semibold text-red-700">
                            Row {idx + 1} Error: {row.error}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
                {visibleRows.length === 0 && (
                  <tr>
                    <td colSpan={16} className="py-12 text-center text-gray-400 text-xs font-medium">
                      No matching rows. Click <strong>+ Add Row</strong> to create a product inline.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>

        {/* Sticky Footer */}
        <div className="px-6 py-3.5 bg-slate-50 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-xs text-gray-500 font-medium">
            Showing <strong>{visibleRows.length}</strong> of <strong>{rows.length}</strong> products •{' '}
            <span className="text-amber-700 font-bold">{dirtyCount} pending change(s)</span>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-5 py-2 rounded-full border border-gray-200 bg-white text-gray-700 text-xs font-bold hover:bg-gray-100 transition-colors cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={handleSaveAll}
              disabled={saving || dirtyCount === 0}
              className="inline-flex items-center gap-2 px-6 py-2.5 rounded-full bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white text-xs font-bold shadow-md disabled:opacity-50 disabled:pointer-events-none transition-all cursor-pointer"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>{saving ? 'Saving Changes...' : `Save All Changes (${dirtyCount})`}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BulkGridEditorModal;
