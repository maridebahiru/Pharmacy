import React, { useState, useEffect } from 'react';
import { Package, Plus, Edit, Trash2, FileSpreadsheet, Tag, X, AlertTriangle, Clock } from 'lucide-react';
import { collection, getDocs, deleteDoc, doc, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import AddProductModal from './AddProductModal';
import EditProductModal from './EditProductModal';
import ImportProductsModal from './ImportProductsModal';
import CategoryManager from './CategoryManager';
import { useAuth } from '../contexts/AuthContext';
import { useCategories } from '../contexts/CategoryContext';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import {
  Medication,
  getMedicationDisplayStatus,
  getDaysUntilExpiry,
  normalizeBatches,
} from '../lib/pharmacyUtils';

type AlertFilter = 'all' | 'expiring_soon' | 'expired' | 'low_stock' | 'rx_only';

const ProductTable = () => {
  const [products, setProducts] = useState<Medication[]>([]);
  const [loading, setLoading] = useState(true);
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<Medication | null>(null);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [alertFilter, setAlertFilter] = useState<AlertFilter>('all');
  const { categories, refreshCategories } = useCategories();
  const { userProfile } = useAuth();

  useEffect(() => {
    refreshCategories();

    const unsubscribe = onSnapshot(
      collection(db, COLLECTIONS.MEDICATIONS),
      (snapshot) => {
        const productsData = snapshot.docs.map(docSnap => ({
          id: docSnap.id,
          ...docSnap.data()
        })) as Medication[];
        setProducts(productsData);
        setLoading(false);
      },
      (error) => {
        console.error('Error listening to medications:', error);
        setLoading(false);
      }
    );

    const handleInventoryUpdate = () => {
      fetchProducts();
    };
    window.addEventListener('inventory-updated', handleInventoryUpdate);

    return () => {
      unsubscribe();
      window.removeEventListener('inventory-updated', handleInventoryUpdate);
    };
  }, []);

  const fetchProducts = async () => {
    setLoading(true);
    try {
      const snapshot = await getDocs(collection(db, COLLECTIONS.MEDICATIONS));
      const productsData = snapshot.docs.map(docSnap => ({
        id: docSnap.id,
        ...docSnap.data()
      })) as Medication[];
      setProducts(productsData);
    } catch (error) {
      console.error('Error fetching medications:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    const productToDelete = products.find(p => p.id === productId);
    if (confirm('Are you sure you want to delete this medication?')) {
      try {
        await deleteDoc(doc(db, COLLECTIONS.MEDICATIONS, productId));
        setProducts(products.filter(p => p.id !== productId));

        await logActivity(
          'DELETE_PRODUCT',
          `Deleted medication "${productToDelete?.name || 'Unknown'}" (Code: ${productToDelete?.code || 'N/A'}, Category: ${productToDelete?.category || 'N/A'}, Price: Br ${(productToDelete?.price || 0).toFixed(2)}, Stock: ${productToDelete?.stock ?? 0})`,
          userProfile ? { uid: userProfile.uid, name: userProfile.name } : undefined,
          {
            productId,
            code: productToDelete?.code,
            name: productToDelete?.name,
            category: productToDelete?.category,
            price: productToDelete?.price,
            stock: productToDelete?.stock,
          }
        );
      } catch (error) {
        console.error('Error deleting medication:', error);
      }
    }
  };

  const handleEditProduct = (product: Medication) => {
    setSelectedProduct(product);
    setIsEditModalOpen(true);
  };

  // Summary counts for alert pills
  const summaryCounts = products.reduce(
    (acc, med) => {
      const status = getMedicationDisplayStatus(med);
      if (status.expiredStock > 0) acc.expired++;
      if (status.expiringSoonStock > 0) acc.expiringSoon++;
      if (status.isLowStock || status.isOutOfStock) acc.lowStock++;
      if (med.prescriptionRequired) acc.rx++;
      return acc;
    },
    { expired: 0, expiringSoon: 0, lowStock: 0, rx: 0 }
  );

  const filteredProducts = products.filter(product => {
    const term = searchTerm.toLowerCase();
    const nameMatch = (product.drugName || product.name || '').toLowerCase().includes(term);
    const genericMatch = (product.genericName || '').toLowerCase().includes(term);
    const codeMatch = (product.code || '').toLowerCase().includes(term);
    const mfgMatch = (product.manufacturer || '').toLowerCase().includes(term);
    const batchMatch = normalizeBatches(product).some(b =>
      b.batchNumber.toLowerCase().includes(term)
    );
    const searchMatch = !term || nameMatch || genericMatch || codeMatch || mfgMatch || batchMatch;

    const categoryMatch = selectedCategory
      ? product.category?.trim().toLowerCase() === selectedCategory.trim().toLowerCase()
      : true;

    if (!searchMatch || !categoryMatch) return false;

    const status = getMedicationDisplayStatus(product);
    if (alertFilter === 'expiring_soon') return status.expiringSoonStock > 0;
    if (alertFilter === 'expired') return status.expiredStock > 0;
    if (alertFilter === 'low_stock') return status.isLowStock || status.isOutOfStock;
    if (alertFilter === 'rx_only') return Boolean(product.prescriptionRequired);

    return true;
  });

  return (
    <>
      <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border dark:border-gray-700">
        <div className="p-6 border-b dark:border-gray-700">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div className="flex items-center">
              <Package className="text-teal-600 mr-3" size={24} />
              <div>
                <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Medications Inventory</h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Batch expiry tracking (90-day alerts) &amp; per-item reorder levels
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setIsCategoryModalOpen(true)}
                className="bg-purple-600 text-white px-3.5 py-2 rounded-lg hover:bg-purple-700 transition-colors flex items-center shadow-sm text-sm font-medium"
              >
                <Tag size={16} className="mr-1.5" />
                Categories
              </button>
              <button
                onClick={() => setIsImportModalOpen(true)}
                className="bg-emerald-600 text-white px-3.5 py-2 rounded-lg hover:bg-emerald-700 transition-colors flex items-center shadow-sm text-sm font-medium"
              >
                <FileSpreadsheet size={16} className="mr-1.5" />
                Import Excel
              </button>
              <button
                onClick={() => setIsAddModalOpen(true)}
                className="bg-teal-600 text-white px-3.5 py-2 rounded-lg hover:bg-teal-700 transition-colors flex items-center shadow-sm text-sm font-medium"
              >
                <Plus size={16} className="mr-1.5" />
                Add Medication
              </button>
            </div>
          </div>

          {/* Alert Filter Pills */}
          <div className="flex flex-wrap gap-2 mt-4">
            <button
              onClick={() => setAlertFilter('all')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                alertFilter === 'all'
                  ? 'bg-teal-600 text-white border-teal-600'
                  : 'bg-gray-50 dark:bg-gray-700 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-gray-600'
              }`}
            >
              All ({products.length})
            </button>
            <button
              onClick={() => setAlertFilter('expiring_soon')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border flex items-center gap-1 transition-colors ${
                alertFilter === 'expiring_soon'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 text-amber-800 border-amber-200'
              }`}
            >
              <Clock size={12} />
              Expiring ≤90d ({summaryCounts.expiringSoon})
            </button>
            <button
              onClick={() => setAlertFilter('expired')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border flex items-center gap-1 transition-colors ${
                alertFilter === 'expired'
                  ? 'bg-red-600 text-white border-red-600'
                  : 'bg-red-50 text-red-800 border-red-200'
              }`}
            >
              <AlertTriangle size={12} />
              Expired ({summaryCounts.expired})
            </button>
            <button
              onClick={() => setAlertFilter('low_stock')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                alertFilter === 'low_stock'
                  ? 'bg-orange-600 text-white border-orange-600'
                  : 'bg-orange-50 text-orange-800 border-orange-200'
              }`}
            >
              Low / Out of Stock ({summaryCounts.lowStock})
            </button>
            <button
              onClick={() => setAlertFilter('rx_only')}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors ${
                alertFilter === 'rx_only'
                  ? 'bg-indigo-600 text-white border-indigo-600'
                  : 'bg-indigo-50 text-indigo-800 border-indigo-200'
              }`}
            >
              Rx Required ({summaryCounts.rx})
            </button>
          </div>
        </div>

        <div className="p-4">
          <div className="mb-4 flex flex-col md:flex-row gap-4">
            <div className="flex-1">
              <input
                type="text"
                placeholder="Search by drug name, generic name, code, batch #, or manufacturer..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white focus:ring-2 focus:ring-teal-500 text-sm"
              />
            </div>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:ring-2 focus:ring-teal-500 bg-white dark:bg-gray-700 text-gray-900 dark:text-white min-w-[200px] text-sm"
            >
              <option value="">All Categories</option>
              {categories.map((category) => (
                <option key={category} value={category}>
                  {category}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 dark:bg-gray-750">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Code</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Medication</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Category</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">FEFO Batch &amp; Expiry</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Price</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Profit %</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Stock / Reorder</th>
                <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
              </tr>
            </thead>
            <tbody className="bg-white dark:bg-gray-800 divide-y divide-gray-200 dark:divide-gray-700">
              {filteredProducts.map((product) => {
                const status = getMedicationDisplayStatus(product);
                const batches = normalizeBatches(product);
                const activeExpDays = status.activeBatch
                  ? getDaysUntilExpiry(status.activeBatch.expiryDate)
                  : null;

                const rowHighlight =
                  status.expiryStatus === 'expired'
                    ? 'bg-red-50/60 dark:bg-red-950/20'
                    : status.expiryStatus === 'expiring_soon'
                    ? 'bg-amber-50/50 dark:bg-amber-950/15'
                    : 'hover:bg-gray-50 dark:hover:bg-gray-750';

                return (
                  <tr key={product.id} className={rowHighlight}>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className="font-mono text-xs px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 rounded border border-gray-200 dark:border-gray-600">
                        {product.code || 'N/A'}
                      </span>
                    </td>

                    <td className="px-4 py-3.5">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-gray-900 dark:text-white">
                          {product.drugName || product.name}
                        </span>
                        {product.prescriptionRequired && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-100 text-indigo-800 rounded">
                            Rx
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-gray-500 dark:text-gray-400">
                        {product.genericName || '—'}
                        {product.manufacturer ? ` • ${product.manufacturer}` : ''}
                        {product.packSize ? ` • ${product.packSize}` : ''}
                      </div>
                      {product.storageNotes && (
                        <div className="text-[11px] text-teal-700 dark:text-teal-400 mt-0.5">
                          {product.storageNotes}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap text-xs text-gray-800 dark:text-gray-200">
                      <div>{product.category}</div>
                      <div className="text-[11px] text-gray-400">{product.unit || 'Unit'}</div>
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                      {status.activeBatch ? (
                        <div>
                          <div className="font-mono font-semibold text-gray-800 dark:text-gray-200">
                            {status.activeBatch.batchNumber}
                            {batches.length > 1 && (
                              <span className="ml-1 text-[10px] text-teal-600 font-sans">
                                (+{batches.length - 1} batches)
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-gray-600 dark:text-gray-300">
                              {status.activeBatch.expiryDate || 'No date'}
                            </span>
                            {status.expiryStatus === 'expired' && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-red-100 text-red-800">
                                EXPIRED
                              </span>
                            )}
                            {status.expiryStatus === 'expiring_soon' && activeExpDays !== null && (
                              <span className="px-1.5 py-0.5 text-[10px] font-bold rounded bg-amber-100 text-amber-800">
                                {activeExpDays}d left
                              </span>
                            )}
                          </div>
                        </div>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap font-medium text-gray-900 dark:text-white text-xs">
                      Br {(product.sellingPrice ?? product.price ?? 0).toFixed(2)}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                      {product.interestPercent !== undefined && product.interestPercent !== null ? (
                        <span
                          className={`font-semibold ${
                            product.interestPercent > 0
                              ? 'text-emerald-600'
                              : product.interestPercent < 0
                              ? 'text-rose-600'
                              : 'text-gray-600'
                          }`}
                        >
                          {product.interestPercent >= 0 ? '+' : ''}
                          {product.interestPercent.toFixed(2)}%
                        </span>
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span
                        className={`px-2 py-1 text-xs rounded-full font-medium ${
                          status.isOutOfStock
                            ? 'bg-red-100 text-red-800'
                            : status.isLowStock
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {status.sellableStock} {product.unit || 'units'}
                      </span>
                      <div className="text-[10px] text-gray-400 mt-0.5">
                        Reorder ≤ {status.reorderLevel}
                        {status.expiredStock > 0 && (
                          <span className="text-red-600 font-semibold ml-1">
                            ({status.expiredStock} exp)
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <div className="flex space-x-2">
                        <button
                          onClick={() => handleEditProduct(product)}
                          className="text-teal-600 hover:text-teal-800"
                          title="Edit medication & manage batches"
                        >
                          <Edit size={16} />
                        </button>
                        <button
                          onClick={() => handleDeleteProduct(product.id)}
                          className="text-red-600 hover:text-red-800"
                          title="Delete medication"
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {loading && (
          <div className="text-center py-8 text-gray-500 text-sm">Loading medications...</div>
        )}

        {!loading && filteredProducts.length === 0 && (
          <div className="text-center py-8 text-gray-500 text-sm">
            {searchTerm || selectedCategory || alertFilter !== 'all'
              ? 'No medications found matching your filters.'
              : 'No medications found in inventory.'}
          </div>
        )}
      </div>

      {userProfile?.role === 'admin' && (
        <>
          <AddProductModal
            isOpen={isAddModalOpen}
            onClose={() => setIsAddModalOpen(false)}
            onProductAdded={fetchProducts}
          />

          <EditProductModal
            isOpen={isEditModalOpen}
            onClose={() => setIsEditModalOpen(false)}
            onProductUpdated={fetchProducts}
            product={selectedProduct}
          />

          <ImportProductsModal
            isOpen={isImportModalOpen}
            onClose={() => setIsImportModalOpen(false)}
            onProductsImported={fetchProducts}
          />

          {isCategoryModalOpen && (
            <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
              <div className="bg-white dark:bg-gray-800 rounded-lg w-full max-w-3xl max-h-[90vh] overflow-y-auto relative p-2">
                <button
                  onClick={() => {
                    setIsCategoryModalOpen(false);
                    fetchProducts();
                    refreshCategories();
                  }}
                  className="absolute top-4 right-4 text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 z-10"
                >
                  <X size={24} />
                </button>
                <CategoryManager
                  onCategoriesChanged={() => {
                    fetchProducts();
                    refreshCategories();
                  }}
                />
              </div>
            </div>
          )}
        </>
      )}
    </>
  );
};

export default ProductTable;
