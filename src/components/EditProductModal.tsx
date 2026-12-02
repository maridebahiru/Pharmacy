import React, { useState, useEffect } from 'react';
import { X, Plus, Trash2, AlertTriangle, TrendingUp, TrendingDown, Layers } from 'lucide-react';
import { updateDoc, doc, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useToast } from "@/hooks/use-toast";
import { addCategory } from '../lib/categoryService';
import { useCategories } from '../contexts/CategoryContext';
import { calculatePricing } from '../lib/pricingCalculator';
import { useAuth } from '../contexts/AuthContext';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import {
  Medication,
  MedicationBatch,
  PHARMACY_UNITS,
  DEFAULT_REORDER_LEVEL,
  createBatchId,
  normalizeBatches,
  sortBatchesFEFO,
  getTotalBatchStock,
  getNextActiveBatch,
  getExpiryStatus,
  getDaysUntilExpiry,
} from '../lib/pharmacyUtils';

interface EditProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProductUpdated: () => void;
  product: Medication | null;
}

const EditProductModal = ({ isOpen, onClose, onProductUpdated, product }: EditProductModalProps) => {
  const [formData, setFormData] = useState({
    code: '',
    drugName: '',
    genericName: '',
    category: '',
    manufacturer: '',
    unit: 'Tablet',
    packSize: '',
    reorderLevel: DEFAULT_REORDER_LEVEL,
    prescriptionRequired: false,
    storageNotes: '',
    purchasePrice: 0,
    sellingPrice: 0,
  });

  const [batches, setBatches] = useState<MedicationBatch[]>([]);
  const [newBatch, setNewBatch] = useState({
    batchNumber: '',
    expiryDate: '',
    quantity: 0,
  });

  const [priceModified, setPriceModified] = useState(false);
  const { categories, refreshCategories } = useCategories();
  const [isAddingNewCategory, setIsAddingNewCategory] = useState(false);
  const [customCategoryInput, setCustomCategoryInput] = useState('');
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();
  const { userProfile } = useAuth();

  useEffect(() => {
    if (isOpen) {
      refreshCategories();
    }
  }, [isOpen, refreshCategories]);

  useEffect(() => {
    if (product) {
      const savedSellingPrice = product.sellingPrice !== undefined ? product.sellingPrice : (product.price || 0);
      const savedPurchasePrice = product.purchasePrice || 0;

      setFormData({
        code: product.code || '',
        drugName: product.drugName || product.name || '',
        genericName: product.genericName || '',
        category: product.category || '',
        manufacturer: product.manufacturer || '',
        unit: product.unit || 'Tablet',
        packSize: product.packSize || '',
        reorderLevel: product.reorderLevel ?? DEFAULT_REORDER_LEVEL,
        prescriptionRequired: Boolean(product.prescriptionRequired),
        storageNotes: product.storageNotes || '',
        purchasePrice: savedPurchasePrice,
        sellingPrice: savedSellingPrice,
      });

      setBatches(sortBatchesFEFO(normalizeBatches(product)));
      setNewBatch({ batchNumber: '', expiryDate: '', quantity: 0 });
      setPriceModified(false);
    }
  }, [product]);

  const livePricing = calculatePricing(formData.purchasePrice, formData.sellingPrice);
  const displayInterestPercent = priceModified
    ? livePricing.interestPercent
    : (product?.interestPercent !== undefined ? product.interestPercent : livePricing.interestPercent);
  const displayProfitPerUnit = priceModified
    ? livePricing.profitPerUnit
    : (product?.profitPerUnit !== undefined ? product.profitPerUnit : livePricing.profitPerUnit);

  const isPositive = displayInterestPercent !== null && displayInterestPercent !== undefined && displayInterestPercent > 0;
  const isZeroOrNegative = displayInterestPercent !== null && displayInterestPercent !== undefined && displayInterestPercent <= 0;
  const isBelowCost = formData.purchasePrice > 0 && formData.sellingPrice > 0 && formData.sellingPrice < formData.purchasePrice;

  const totalStock = getTotalBatchStock(batches);

  const handleCreateInlineCategory = async () => {
    if (!customCategoryInput.trim()) {
      toast({ title: "Validation Error", description: "Category name cannot be empty", variant: "destructive" });
      return;
    }

    try {
      const addedCat = await addCategory(customCategoryInput.trim());
      await refreshCategories();
      setFormData(prev => ({ ...prev, category: addedCat }));
      setCustomCategoryInput('');
      setIsAddingNewCategory(false);
      toast({ title: "Success", description: `Category "${addedCat}" added and selected!` });
    } catch (err: any) {
      toast({ title: "Error", description: err?.message || "Failed to add category", variant: "destructive" });
    }
  };

  const handleAddBatchRow = () => {
    if (!newBatch.batchNumber.trim() || !newBatch.expiryDate || newBatch.quantity <= 0) {
      toast({
        title: "Batch Validation",
        description: "Enter batch number, expiry date, and quantity > 0.",
        variant: "destructive"
      });
      return;
    }

    const batchItem: MedicationBatch = {
      id: createBatchId(),
      batchNumber: newBatch.batchNumber.trim(),
      expiryDate: newBatch.expiryDate,
      quantity: newBatch.quantity,
      purchasePrice: formData.purchasePrice,
      sellingPrice: formData.sellingPrice,
      receivedAt: new Date().toISOString().split('T')[0],
    };

    setBatches(prev => sortBatchesFEFO([...prev, batchItem]));
    setNewBatch({ batchNumber: '', expiryDate: '', quantity: 0 });
  };

  const handleUpdateBatchField = (id: string, field: keyof MedicationBatch, value: string | number) => {
    setBatches(prev =>
      prev.map(b => (b.id === id ? { ...b, [field]: value } : b))
    );
  };

  const handleRemoveBatch = (id: string) => {
    if (batches.length <= 1) {
      toast({
        title: "Cannot Remove Last Batch",
        description: "A medication must keep at least one batch record. You can set its quantity to 0 instead.",
        variant: "destructive"
      });
      return;
    }
    setBatches(prev => prev.filter(b => b.id !== id));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product) return;

    if (!formData.code.trim()) {
      toast({ title: "Validation Error", description: "Drug Code / SKU is required", variant: "destructive" });
      return;
    }
    if (!formData.drugName.trim()) {
      toast({ title: "Validation Error", description: "Drug name is required", variant: "destructive" });
      return;
    }
    if (!formData.genericName.trim()) {
      toast({ title: "Validation Error", description: "Generic name is required", variant: "destructive" });
      return;
    }
    if (!formData.category) {
      toast({ title: "Validation Error", description: "Please select a category", variant: "destructive" });
      return;
    }
    if (formData.purchasePrice <= 0 || formData.sellingPrice <= 0) {
      toast({ title: "Validation Error", description: "Purchase and selling prices must be greater than 0", variant: "destructive" });
      return;
    }

    for (const b of batches) {
      if (!b.batchNumber.trim() || !b.expiryDate) {
        toast({
          title: "Batch Validation Error",
          description: "Every batch must have a Batch Number and Expiry Date.",
          variant: "destructive"
        });
        return;
      }
      if (b.quantity < 0) {
        toast({
          title: "Batch Validation Error",
          description: "Batch quantity cannot be negative.",
          variant: "destructive"
        });
        return;
      }
    }

    setLoading(true);

    try {
      const medCode = formData.code.trim() || `MED-${Date.now().toString().slice(-6)}`;
      const sortedBatches = sortBatchesFEFO(
        batches.map(b => ({
          ...b,
          batchNumber: b.batchNumber.trim(),
          quantity: Math.max(0, Number(b.quantity) || 0),
          purchasePrice: Number(b.purchasePrice ?? formData.purchasePrice),
          sellingPrice: Number(b.sellingPrice ?? formData.sellingPrice),
        }))
      );
      const nextActive = getNextActiveBatch(sortedBatches);
      const computedStock = getTotalBatchStock(sortedBatches);

      const updatePayload: Record<string, any> = {
        code: medCode,
        name: formData.drugName.trim(),
        drugName: formData.drugName.trim(),
        genericName: formData.genericName.trim(),
        category: formData.category,
        manufacturer: formData.manufacturer.trim(),
        unit: formData.unit.trim() || 'Tablet',
        packSize: formData.packSize.trim(),
        reorderLevel: Math.max(0, Number(formData.reorderLevel) || 0),
        prescriptionRequired: formData.prescriptionRequired,
        storageNotes: formData.storageNotes.trim(),
        batches: sortedBatches,
        batchNumber: nextActive?.batchNumber || sortedBatches[0]?.batchNumber || '',
        expiryDate: nextActive?.expiryDate || sortedBatches[0]?.expiryDate || '',
        stock: computedStock,
        updatedAt: serverTimestamp(),
      };

      if (priceModified) {
        const calc = calculatePricing(formData.purchasePrice, formData.sellingPrice);
        updatePayload.purchasePrice = formData.purchasePrice;
        updatePayload.sellingPrice = formData.sellingPrice;
        updatePayload.price = formData.sellingPrice;
        updatePayload.profitPerUnit = calc.profitPerUnit ?? 0;
        updatePayload.interestPercent = calc.interestPercent ?? 0;
      }

      await updateDoc(doc(db, COLLECTIONS.MEDICATIONS, product.id), updatePayload);

      await logActivity(
        'EDIT_PRODUCT',
        `Edited medication "${formData.drugName.trim()}" (${medCode}): Stock ${product.stock} -> ${computedStock}, Batches: ${sortedBatches.length}`,
        userProfile ? { uid: userProfile.uid, name: userProfile.name } : undefined,
        {
          productId: product.id,
          code: medCode,
          name: formData.drugName.trim(),
          stock: computedStock,
          batchCount: sortedBatches.length,
        }
      );

      onClose();
      onProductUpdated();

      toast({
        title: "Success",
        description: "Medication & batches updated successfully!"
      });
    } catch (error) {
      console.error('Error updating medication:', error);
      toast({
        title: "Error",
        description: "Failed to update medication. Please try again.",
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen || !product) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 w-full max-w-3xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex justify-between items-center mb-4 pb-3 border-b dark:border-gray-700">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Edit Medication & Batches</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700 dark:text-gray-400">
            <X size={24} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Drug Code / SKU *
              </label>
              <input
                type="text"
                value={formData.code}
                onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white font-mono text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Drug Name *
              </label>
              <input
                type="text"
                value={formData.drugName}
                onChange={(e) => setFormData({ ...formData, drugName: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Generic Name *
              </label>
              <input
                type="text"
                value={formData.genericName}
                onChange={(e) => setFormData({ ...formData, genericName: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                required
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300">
                  Category (Dosage Form) *
                </label>
                <button
                  type="button"
                  onClick={() => setIsAddingNewCategory(!isAddingNewCategory)}
                  className="text-xs text-teal-600 hover:text-teal-800 font-medium flex items-center"
                >
                  <Plus size={12} className="mr-0.5" />
                  {isAddingNewCategory ? 'Cancel' : 'New Category'}
                </button>
              </div>

              {isAddingNewCategory ? (
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={customCategoryInput}
                    onChange={(e) => setCustomCategoryInput(e.target.value)}
                    placeholder="Enter new category..."
                    className="flex-1 px-3 py-1.5 border border-gray-300 rounded-lg text-sm"
                  />
                  <button
                    type="button"
                    onClick={handleCreateInlineCategory}
                    className="px-3 py-1.5 bg-teal-600 text-white rounded-lg text-xs font-medium hover:bg-teal-700"
                  >
                    Add
                  </button>
                </div>
              ) : (
                <select
                  value={formData.category}
                  onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                  required
                >
                  <option value="">Select Category</option>
                  {categories.map((category) => (
                    <option key={category} value={category}>
                      {category}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Manufacturer
              </label>
              <input
                type="text"
                value={formData.manufacturer}
                onChange={(e) => setFormData({ ...formData, manufacturer: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Unit *
                </label>
                <select
                  value={formData.unit}
                  onChange={(e) => setFormData({ ...formData, unit: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                >
                  {PHARMACY_UNITS.map((u) => (
                    <option key={u} value={u}>{u}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Pack Size
                </label>
                <input
                  type="text"
                  value={formData.packSize}
                  onChange={(e) => setFormData({ ...formData, packSize: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                  placeholder="e.g. 10x10"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Purchase Price (ETB) *
              </label>
              <input
                type="number"
                value={formData.purchasePrice || ''}
                onChange={(e) => {
                  setFormData({ ...formData, purchasePrice: parseFloat(e.target.value) || 0 });
                  setPriceModified(true);
                }}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                step="0.01"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Selling Price (ETB) *
              </label>
              <input
                type="number"
                value={formData.sellingPrice || ''}
                onChange={(e) => {
                  setFormData({ ...formData, sellingPrice: parseFloat(e.target.value) || 0 });
                  setPriceModified(true);
                }}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                step="0.01"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Reorder Level (Low-Stock Alert) *
              </label>
              <input
                type="number"
                value={formData.reorderLevel}
                onChange={(e) => setFormData({ ...formData, reorderLevel: parseInt(e.target.value, 10) || 0 })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Storage Notes
              </label>
              <input
                type="text"
                value={formData.storageNotes}
                onChange={(e) => setFormData({ ...formData, storageNotes: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                placeholder="e.g. Store below 25°C"
              />
            </div>
          </div>

          <label className="flex items-center space-x-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={formData.prescriptionRequired}
              onChange={(e) => setFormData({ ...formData, prescriptionRequired: e.target.checked })}
              className="w-4 h-4 text-teal-600 rounded focus:ring-teal-500"
            />
            <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
              Prescription Required (Rx Only)
            </span>
          </label>

          {isBelowCost && (
            <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center text-xs text-amber-800">
              <AlertTriangle size={15} className="mr-1.5 flex-shrink-0 text-amber-600" />
              <span>
                <strong>Warning:</strong> Selling below cost (Loss: -Br {Math.abs(displayProfitPerUnit || 0).toFixed(2)} per unit).
              </span>
            </div>
          )}

          <div className="p-3 bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700 rounded-lg grid grid-cols-3 gap-3 text-sm">
            <div>
              <span className="text-gray-500 text-xs uppercase block">Profit / Unit</span>
              <span className={`font-semibold ${displayProfitPerUnit && displayProfitPerUnit > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                {displayProfitPerUnit !== null && displayProfitPerUnit !== undefined ? `Br ${displayProfitPerUnit.toFixed(2)}` : '—'}
              </span>
            </div>
            <div>
              <span className="text-gray-500 text-xs uppercase block">Markup %</span>
              <span className={`font-bold flex items-center ${isPositive ? 'text-emerald-600' : isZeroOrNegative ? 'text-rose-600' : 'text-gray-500'}`}>
                {isPositive && <TrendingUp size={14} className="mr-1" />}
                {isZeroOrNegative && <TrendingDown size={14} className="mr-1" />}
                {displayInterestPercent !== null && displayInterestPercent !== undefined
                  ? `${displayInterestPercent >= 0 ? '+' : ''}${displayInterestPercent.toFixed(2)}%`
                  : '—'}
              </span>
            </div>
            <div>
              <span className="text-gray-500 text-xs uppercase block">Total Batch Stock</span>
              <span className="font-bold text-gray-900 dark:text-white">{totalStock} {formData.unit}(s)</span>
            </div>
          </div>

          {/* Batches Management (FEFO order) */}
          <div className="border dark:border-gray-700 rounded-lg p-4 space-y-3 bg-slate-50/70 dark:bg-gray-900/30">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-1.5">
                <Layers size={16} className="text-teal-600" />
                <span>Medication Batches (FEFO Dispensing Order)</span>
              </h3>
              <span className="text-xs text-gray-500">{batches.length} batch(es)</span>
            </div>

            <div className="space-y-2 max-h-48 overflow-y-auto">
              {batches.map((b) => {
                const status = getExpiryStatus(b.expiryDate);
                const days = getDaysUntilExpiry(b.expiryDate);
                return (
                  <div
                    key={b.id}
                    className={`grid grid-cols-12 gap-2 items-center p-2 rounded border text-xs ${
                      status === 'expired'
                        ? 'bg-red-50 border-red-200 dark:bg-red-950/30 dark:border-red-800'
                        : status === 'expiring_soon'
                        ? 'bg-amber-50 border-amber-200 dark:bg-amber-950/30 dark:border-amber-800'
                        : 'bg-white border-gray-200 dark:bg-gray-800 dark:border-gray-700'
                    }`}
                  >
                    <div className="col-span-4">
                      <label className="text-[10px] text-gray-500 block">Batch #</label>
                      <input
                        type="text"
                        value={b.batchNumber}
                        onChange={(e) => handleUpdateBatchField(b.id, 'batchNumber', e.target.value)}
                        className="w-full px-2 py-1 border rounded font-mono text-xs bg-white dark:bg-gray-700"
                      />
                    </div>
                    <div className="col-span-4">
                      <label className="text-[10px] text-gray-500 block">
                        Expiry {days !== null ? (days <= 0 ? '(EXPIRED)' : days <= 90 ? `(${days}d left)` : '') : ''}
                      </label>
                      <input
                        type="date"
                        value={b.expiryDate}
                        onChange={(e) => handleUpdateBatchField(b.id, 'expiryDate', e.target.value)}
                        className="w-full px-2 py-1 border rounded text-xs bg-white dark:bg-gray-700"
                      />
                    </div>
                    <div className="col-span-3">
                      <label className="text-[10px] text-gray-500 block">Qty</label>
                      <input
                        type="number"
                        min="0"
                        value={b.quantity}
                        onChange={(e) => handleUpdateBatchField(b.id, 'quantity', parseInt(e.target.value, 10) || 0)}
                        className="w-full px-2 py-1 border rounded text-xs font-bold bg-white dark:bg-gray-700"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end pt-3">
                      <button
                        type="button"
                        onClick={() => handleRemoveBatch(b.id)}
                        className="p-1 text-red-600 hover:text-red-800"
                        title="Remove batch"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Add New Batch Inline */}
            <div className="pt-2 border-t dark:border-gray-700">
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-2">Receive / Add New Batch</p>
              <div className="grid grid-cols-12 gap-2 items-end">
                <div className="col-span-4">
                  <input
                    type="text"
                    placeholder="Batch #"
                    value={newBatch.batchNumber}
                    onChange={(e) => setNewBatch({ ...newBatch, batchNumber: e.target.value })}
                    className="w-full px-2.5 py-1.5 border rounded text-xs font-mono bg-white dark:bg-gray-700"
                  />
                </div>
                <div className="col-span-4">
                  <input
                    type="date"
                    value={newBatch.expiryDate}
                    onChange={(e) => setNewBatch({ ...newBatch, expiryDate: e.target.value })}
                    className="w-full px-2.5 py-1.5 border rounded text-xs bg-white dark:bg-gray-700"
                  />
                </div>
                <div className="col-span-2">
                  <input
                    type="number"
                    min="1"
                    placeholder="Qty"
                    value={newBatch.quantity || ''}
                    onChange={(e) => setNewBatch({ ...newBatch, quantity: parseInt(e.target.value, 10) || 0 })}
                    className="w-full px-2.5 py-1.5 border rounded text-xs bg-white dark:bg-gray-700"
                  />
                </div>
                <div className="col-span-2">
                  <button
                    type="button"
                    onClick={handleAddBatchRow}
                    className="w-full py-1.5 bg-teal-600 hover:bg-teal-700 text-white rounded text-xs font-medium flex items-center justify-center"
                  >
                    <Plus size={14} className="mr-0.5" /> Add
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex space-x-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors"
              disabled={loading}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 px-4 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors font-medium"
            >
              {loading ? 'Updating...' : 'Update Medication'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default EditProductModal;
