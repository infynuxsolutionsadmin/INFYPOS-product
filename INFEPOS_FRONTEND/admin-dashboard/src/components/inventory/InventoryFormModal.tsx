import React, { useState, useEffect, useMemo } from 'react';
import { X, Search, Package } from 'lucide-react';
import type { Inventory, CreateInventoryRequest, UpdateInventoryRequest, InventoryStatus } from '../../types/inventory';
import { createInventory, updateInventory } from '../../api/inventory.api';
import { getStores } from '../../api/stores.api';
import { getProducts } from '../../api/products.api';
import { useAuthStore } from '../../stores/authStore';
import type { Store } from '../../types/stores';
import type { Product } from '../../types/products';

interface InventoryFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: () => void;
  inventory?: Inventory | null;
}

const InventoryFormModal: React.FC<InventoryFormModalProps> = ({
  isOpen,
  onClose,
  onSuccess,
  inventory,
}) => {
  const isEditing = !!inventory;
  const user = useAuthStore((s) => s.user);
  const isStoreScoped = Boolean(user?.storeId && user?.roleCode !== 'OWNER' && user?.roleCode !== 'SYSTEM_ADMIN');
  
  const [formData, setFormData] = useState<CreateInventoryRequest & { status?: InventoryStatus }>({
    storeId: isStoreScoped ? (user?.storeId || '') : '',
    productId: '',
    quantityOnHand: 0,
    minimumStock: 0,
    maximumStock: 0,
    reorderLevel: 0,
    status: 'ACTIVE',
  });

  const [stores, setStores] = useState<Store[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [productSearch, setProductSearch] = useState('');
  
  const [loading, setLoading] = useState(false);
  const [fetchingData, setFetchingData] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const loadData = async () => {
      try {
        setFetchingData(true);
        const [storesRes, productsRes] = await Promise.all([
          getStores({ limit: 1000 }),
          getProducts({ limit: 1000, status: 'ACTIVE' }),
        ]);
        setStores(storesRes.items);
        setProducts(productsRes.items);
      } catch (err: any) {
        setError('Failed to load stores or products');
      } finally {
        setFetchingData(false);
      }
    };
    if (!isEditing) {
      loadData();
    }
  }, [isOpen, isEditing]);

  useEffect(() => {
    if (inventory) {
      setFormData({
        storeId: inventory.storeId,
        productId: inventory.productId,
        quantityOnHand: Number(inventory.quantityOnHand),
        minimumStock: Number(inventory.minimumStock),
        maximumStock: Number(inventory.maximumStock),
        reorderLevel: Number(inventory.reorderLevel),
        status: inventory.status,
      });
    } else {
      setFormData({
        storeId: isStoreScoped ? (user?.storeId || '') : '',
        productId: '',
        quantityOnHand: 0,
        minimumStock: 0,
        maximumStock: 0,
        reorderLevel: 0,
        status: 'ACTIVE',
      });
    }
    setError(null);
    setProductSearch('');
  }, [inventory, isOpen]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => {
      const nameMatch = p.name?.toLowerCase().includes(q);
      const skuMatch = p.sku?.toLowerCase().includes(q);
      const barcodeMatch = p.barcode?.toLowerCase().includes(q);
      return Boolean(nameMatch || skuMatch || barcodeMatch);
    });
  }, [products, productSearch]);

  const selectedProduct = useMemo(
    () => products.find((p) => p.id === formData.productId) as (Product & { inventories?: any[] }) | undefined,
    [products, formData.productId],
  );

  const matchedStoreInventory = useMemo(() => {
    if (isEditing || !selectedProduct || !formData.storeId) return null;
    const invList = Array.isArray(selectedProduct.inventories) ? selectedProduct.inventories : [];
    return invList.find((inv: any) => inv.storeId === formData.storeId) || null;
  }, [isEditing, selectedProduct, formData.storeId]);

  useEffect(() => {
    if (isEditing || !selectedProduct) return;
    const invList = Array.isArray(selectedProduct.inventories) ? selectedProduct.inventories : [];
    const matched = formData.storeId
      ? invList.find((inv: any) => inv.storeId === formData.storeId)
      : invList[0];

    if (matched) {
      setFormData((prev) => ({
        ...prev,
        quantityOnHand: Number(matched.quantityOnHand ?? 0),
        minimumStock: Number(matched.minimumStock ?? 0),
        maximumStock: Number(matched.maximumStock ?? 1000),
        reorderLevel: Number(matched.reorderLevel ?? 10),
      }));
    }
  }, [isEditing, selectedProduct, formData.storeId]);

  if (!isOpen) return null;

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    if (type === 'number') {
      setFormData((prev) => ({ ...prev, [name]: parseFloat(value) || 0 }));
    } else {
      setFormData((prev) => ({ ...prev, [name]: value }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (formData.maximumStock < formData.minimumStock) {
      setError('Maximum stock cannot be less than minimum stock');
      return;
    }
    if (formData.reorderLevel > formData.maximumStock) {
      setError('Reorder level cannot exceed maximum stock');
      return;
    }

    setLoading(true);

    try {
      if (isEditing && inventory) {
        const payload: UpdateInventoryRequest = {
          quantityOnHand: formData.quantityOnHand,
          minimumStock: formData.minimumStock,
          maximumStock: formData.maximumStock,
          reorderLevel: formData.reorderLevel,
          status: formData.status,
        };
        await updateInventory(inventory.id, payload);
      } else if (matchedStoreInventory?.id) {
        const payload: UpdateInventoryRequest = {
          quantityOnHand: formData.quantityOnHand,
          minimumStock: formData.minimumStock,
          maximumStock: formData.maximumStock,
          reorderLevel: formData.reorderLevel,
        };
        await updateInventory(matchedStoreInventory.id, payload);
      } else {
        const payload: CreateInventoryRequest = {
          storeId: formData.storeId,
          productId: formData.productId,
          quantityOnHand: formData.quantityOnHand,
          minimumStock: formData.minimumStock,
          maximumStock: formData.maximumStock,
          reorderLevel: formData.reorderLevel,
        };
        await createInventory(payload);
      }
      onSuccess();
      onClose();
    } catch (err: any) {
      let errorMessage = err.response?.data?.message || err.message || 'An error occurred';
      if (Array.isArray(errorMessage)) {
        errorMessage = errorMessage.join(', ');
      }
      setError(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div className="flex items-end justify-center min-h-screen pt-4 px-4 pb-20 text-center sm:block sm:p-0">
        <div className="fixed inset-0 transition-opacity" aria-hidden="true" onClick={onClose}>
          <div className="absolute inset-0 bg-slate-900/40 backdrop-blur-sm"></div>
        </div>

        <span className="hidden sm:inline-block sm:align-middle sm:h-screen" aria-hidden="true">&#8203;</span>

        <div className="inline-block align-bottom bg-white rounded-[30px] text-left overflow-hidden shadow-[0px_8px_40px_rgba(0,0,0,0.08)] border border-gray-100 transform transition-all sm:my-8 sm:align-middle sm:max-w-2xl w-full relative z-10">
          <div className="bg-white px-6 pt-6 pb-6 sm:p-8 sm:pb-8">
            <div className="flex justify-between items-center mb-5">
              <h3 className="text-xl font-bold text-[#1a1f36]">
                {isEditing ? 'Edit Inventory' : 'Add Inventory'}
              </h3>
              <button onClick={onClose} className="text-gray-400 hover:text-gray-500">
                <X className="h-6 w-6" />
              </button>
            </div>

            {error && (
              <div className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded relative" role="alert">
                <span className="block sm:inline">{error}</span>
              </div>
            )}

            {fetchingData ? (
              <div className="p-4 flex justify-center">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 gap-y-4 gap-x-4 sm:grid-cols-2">
                  {!isEditing && (
                    <>
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Store *</label>
                        <select
                          name="storeId"
                          required
                          value={formData.storeId}
                          onChange={handleChange}
                          disabled={isStoreScoped}
                          className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm disabled:opacity-75 disabled:cursor-not-allowed"
                        >
                          {!isStoreScoped && <option value="">Select a store</option>}
                          {stores
                            .filter(s => !isStoreScoped || s.id === user?.storeId)
                            .map(s => (
                              <option key={s.id} value={s.id}>{s.name} ({s.code})</option>
                            ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Product *</label>
                        <div className="relative mb-2">
                          <Search className="h-4 w-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            value={productSearch}
                            onChange={(e) => setProductSearch(e.target.value)}
                            placeholder="Search by product name, SKU, or barcode..."
                            className="block w-full border border-gray-200 bg-white rounded-2xl py-2 pl-9 pr-3 text-xs font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] shadow-sm"
                          />
                        </div>
                        <select name="productId" required value={formData.productId} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm">
                          <option value="">
                            {filteredProducts.length === 0
                              ? 'No matching products found'
                              : `Select a product (${filteredProducts.length})`}
                          </option>
                          {filteredProducts.map(p => (
                            <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
                          ))}
                        </select>
                      </div>

                      {selectedProduct && (
                        <div className="sm:col-span-2 bg-slate-50 border border-slate-200/80 rounded-2xl p-4 space-y-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Package className="h-4 w-4 text-[#5B58F2]" />
                              <span className="text-xs font-bold text-gray-800 uppercase tracking-wide">
                                Current Product &amp; Inventory Details
                              </span>
                            </div>
                            <span className="text-[11px] font-semibold text-indigo-700 bg-indigo-50 px-2.5 py-0.5 rounded-full border border-indigo-100">
                              SKU: {selectedProduct.sku}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                            <div className="bg-white rounded-xl p-2.5 border border-gray-100">
                              <span className="block text-[10px] font-bold text-gray-400 uppercase">Category / Unit</span>
                              <span className="font-semibold text-gray-800">{selectedProduct.category || 'General'} ({selectedProduct.unit})</span>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-gray-100">
                              <span className="block text-[10px] font-bold text-gray-400 uppercase">Barcode</span>
                              <span className="font-semibold text-gray-800 font-mono">{selectedProduct.barcode || '—'}</span>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-gray-100">
                              <span className="block text-[10px] font-bold text-gray-400 uppercase">Cost Price</span>
                              <span className="font-semibold text-gray-800">£{Number(selectedProduct.costPrice || 0).toFixed(2)}</span>
                            </div>
                            <div className="bg-white rounded-xl p-2.5 border border-gray-100">
                              <span className="block text-[10px] font-bold text-gray-400 uppercase">Selling Price</span>
                              <span className="font-semibold text-gray-800">£{Number(selectedProduct.sellingPrice || 0).toFixed(2)}</span>
                            </div>
                          </div>

                          {matchedStoreInventory && (
                            <div className="text-xs font-medium text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2">
                              Inventory already exists in this store — editing these values and clicking <strong>Save</strong> will update it directly.
                            </div>
                          )}

                          {Array.isArray(selectedProduct.inventories) && selectedProduct.inventories.length > 0 ? (
                            <div className="space-y-1.5">
                              <span className="block text-[11px] font-bold text-gray-500 uppercase">
                                Existing Store Inventory ({selectedProduct.inventories.length})
                              </span>
                              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                                {selectedProduct.inventories.map((inv: any) => {
                                  const st = stores.find((s) => s.id === inv.storeId);
                                  const isSelectedStore = formData.storeId && inv.storeId === formData.storeId;
                                  return (
                                    <div
                                      key={inv.storeId}
                                      className={`flex flex-wrap items-center justify-between gap-2 text-xs px-3 py-2 rounded-xl border ${
                                        isSelectedStore
                                          ? 'bg-indigo-50/70 border-indigo-200 text-indigo-950'
                                          : 'bg-white border-gray-100 text-gray-700'
                                      }`}
                                    >
                                      <span className="font-bold">
                                        {st ? `${st.name} (${st.code})` : inv.storeId}
                                      </span>
                                      <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium">
                                        <span>On Hand: <strong>{Number(inv.quantityOnHand ?? 0)}</strong></span>
                                        <span>Reserved: <strong>{Number(inv.reservedQuantity ?? 0)}</strong></span>
                                        <span>Min: <strong>{Number(inv.minimumStock ?? 0)}</strong></span>
                                        <span>Max: <strong>{Number(inv.maximumStock ?? 1000)}</strong></span>
                                        <span>Reorder: <strong>{Number(inv.reorderLevel ?? 10)}</strong></span>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          ) : (
                            <p className="text-xs text-gray-500">No store inventory records yet for this product.</p>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {isEditing && (
                    <>
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Store</label>
                        <input type="text" disabled value={inventory?.store?.name || ''} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 bg-gray-50 text-gray-500 sm:text-sm" />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Product</label>
                        <input type="text" disabled value={inventory?.product?.name || ''} className="mt-1 block w-full border border-gray-300 rounded-md shadow-sm py-2 px-3 bg-gray-50 text-gray-500 sm:text-sm" />
                      </div>
                    </>
                  )}

                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Quantity On Hand *</label>
                    <input type="number" step="0.01" min="0" name="quantityOnHand" required value={formData.quantityOnHand} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Minimum Stock *</label>
                    <input type="number" step="0.01" min="0" name="minimumStock" required value={formData.minimumStock} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Maximum Stock *</label>
                    <input type="number" step="0.01" min="0" name="maximumStock" required value={formData.maximumStock} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Reorder Level *</label>
                    <input type="number" step="0.01" min="0" name="reorderLevel" required value={formData.reorderLevel} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm" />
                  </div>
                  {isEditing && (
                    <div>
                      <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1.5">Status</label>
                      <select name="status" value={formData.status} onChange={handleChange} className="block w-full border border-gray-200 bg-gray-50/50 rounded-2xl py-2.5 px-4 text-sm font-medium text-gray-800 focus:ring-[#5B58F2] focus:border-[#5B58F2] focus:bg-white transition-colors shadow-sm">
                        <option value="ACTIVE">Active</option>
                        <option value="INACTIVE">Inactive</option>
                      </select>
                    </div>
                  )}
                </div>

                <div className="bg-slate-50/50 px-4 py-4 sm:px-8 sm:flex sm:flex-row-reverse mt-8 -mx-6 sm:-mx-8 -mb-6 sm:-mb-8 rounded-b-[30px] border-t border-gray-100">
                  <button type="submit" disabled={loading} className="w-full inline-flex justify-center rounded-full border border-transparent shadow-[0_4px_14px_0_rgba(99,102,241,0.39)] hover:shadow-[0_6px_20px_rgba(99,102,241,0.23)] px-6 py-2.5 bg-gradient-to-r from-indigo-500 to-purple-600 text-base font-bold text-white hover:from-indigo-600 hover:to-purple-700 focus:outline-none hover:-translate-y-0.5 transition-all sm:ml-3 sm:w-auto sm:text-sm disabled:opacity-50 disabled:pointer-events-none">
                    {loading ? 'Saving...' : 'Save'}
                  </button>
                  <button type="button" onClick={onClose} disabled={loading} className="mt-3 w-full inline-flex justify-center rounded-full border border-gray-200 shadow-sm px-6 py-2.5 bg-white text-base font-bold text-gray-700 hover:bg-gray-50 focus:outline-none hover:-translate-y-0.5 transition-all sm:mt-0 sm:ml-3 sm:w-auto sm:text-sm disabled:opacity-50 disabled:pointer-events-none">
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default InventoryFormModal;
