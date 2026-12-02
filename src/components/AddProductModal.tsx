import React, { useState, useEffect } from 'react';
import { X, Plus, AlertTriangle, TrendingUp, TrendingDown } from 'lucide-react';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useToast } from "@/hooks/use-toast";
import { addCategory } from '../lib/categoryService';
import { useCategories } from '../contexts/CategoryContext';
import { calculatePricing } from '../lib/pricingCalculator';
import { useAuth } from '../contexts/AuthContext';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import {
  PHARMACY_UNITS,
  DEFAULT_REORDER_LEVEL,
  createBatchId,
  MedicationBatch,
} from '../lib/pharmacyUtils';

interface AddProductModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProductAdded: () => void;
}

const AddProductModal = ({ isOpen, onClose, onProductAdded }: AddProductModalProps) => {
  const [formData, setFormData] = useState({
    code: '',
    drugName: '',
    genericName: '',
    category: '',
    manufacturer: '',
    unit: 'Tablet',
    packSize: '',
    batchNumber: '',
    expiryDate: '',
    reorderLevel: DEFAULT_REORDER_LEVEL,
    prescriptionRequired: false,
    storageNotes: '',
    purchasePrice: 0,
    sellingPrice: 0,
    stock: 0,
  });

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

  const pricing = calculatePricing(formData.purchasePrice, formData.sellingPrice);

  const handleCreateInlineCategory = async () => {
    if (!customCategoryInput.trim()) {
      toast({
        title: "Validation Error",
        description: "Category name cannot be empty",
        variant: "destructive"
      });
      return;
    }

    try {
      const addedCat = await addCategory(customCategoryInput.trim());
      await refreshCategories();
      setFormData(prev => ({ ...prev, category: addedCat }));
      setCustomCategoryInput('');
      setIsAddingNewCategory(false);
      toast({
        title: "Success",
        description: `Category "${addedCat}" added and selected!`
      });
    } catch (err: any) {
      toast({
        title: "Error",
        description: err?.message || "Failed to add category",
        variant: "destructive"
      });
    }
  };

  const resetForm = () => {
    setFormData({
      code: '',
      drugName: '',
      genericName: '',
      category: '',
      manufacturer: '',
      unit: 'Tablet',
      packSize: '',
      batchNumber: '',
      expiryDate: '',
      reorderLevel: DEFAULT_REORDER_LEVEL,
      prescriptionRequired: false,
      storageNotes: '',
      purchasePrice: 0,
      sellingPrice: 0,
      stock: 0,
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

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
    if (!formData.batchNumber.trim()) {
      toast({ title: "Validation Error", description: "Batch number is required", variant: "destructive" });
      return;
    }
    if (!formData.expiryDate) {
      toast({ title: "Validation Error", description: "Expiry date is required", variant: "destructive" });
      return;
    }
    if (formData.purchasePrice <= 0) {
      toast({ title: "Validation Error", description: "Purchase price must be greater than 0", variant: "destructive" });
      return;
    }
    if (formData.sellingPrice <= 0) {
      toast({ title: "Validation Error", description: "Selling price must be greater than 0", variant: "destructive" });
      return;
    }
    if (formData.stock < 0) {
      toast({ title: "Validation Error", description: "Stock quantity cannot be negative", variant: "destructive" });
      return;
    }

    setLoading(true);

    try {
      const medCode = formData.code.trim() || `MED-${Date.now().toString().slice(-6)}`;
      const calc = calculatePricing(formData.purchasePrice, formData.sellingPrice);
      const now = new Date();

      const initialBatch: MedicationBatch = {
        id: createBatchId(),
        batchNumber: formData.batchNumber.trim(),
        expiryDate: formData.expiryDate,
        quantity: formData.stock,
        purchasePrice: formData.purchasePrice,
        sellingPrice: formData.sellingPrice,
        receivedAt: now.toISOString().split('T')[0],
      };

      const medRef = await addDoc(collection(db, COLLECTIONS.MEDICATIONS), {
        code: medCode,
        name: formData.drugName.trim(),
        drugName: formData.drugName.trim(),
        genericName: formData.genericName.trim(),
        category: formData.category,
        manufacturer: formData.manufacturer.trim(),
        unit: formData.unit.trim() || 'Tablet',
        packSize: formData.packSize.trim(),
        batchNumber: initialBatch.batchNumber,
        expiryDate: initialBatch.expiryDate,
        batches: [initialBatch],
        reorderLevel: Math.max(0, Number(formData.reorderLevel) || 0),
        prescriptionRequired: formData.prescriptionRequired,
        storageNotes: formData.storageNotes.trim(),
        purchasePrice: formData.purchasePrice,
        sellingPrice: formData.sellingPrice,
        price: formData.sellingPrice,
        profitPerUnit: calc.profitPerUnit ?? 0,
        interestPercent: calc.interestPercent ?? 0,
        stock: formData.stock,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      await logActivity(
        'ADD_PRODUCT',
        `Added medication "${formData.drugName.trim()}" (${formData.genericName.trim()}, Batch: ${initialBatch.batchNumber}, Exp: ${initialBatch.expiryDate}, Selling Price: Br ${formData.sellingPrice.toFixed(2)}, Stock: ${formData.stock})`,
        userProfile ? { uid: userProfile.uid, name: userProfile.name } : undefined,
        {
          productId: medRef.id,
          code: medCode,
          name: formData.drugName.trim(),
          genericName: formData.genericName.trim(),
          category: formData.category,
          batchNumber: initialBatch.batchNumber,
          expiryDate: initialBatch.expiryDate,
          purchasePrice: formData.purchasePrice,
          sellingPrice: formData.sellingPrice,
          profitPerUnit: calc.profitPerUnit ?? 0,
          interestPercent: calc.interestPercent ?? 0,
          stock: formData.stock,
        }
      );

      resetForm();
      onClose();
      onProductAdded();

      toast({
        title: "Success",
        description: "Medication added successfully!"
      });
    } catch (error) {
      console.error('Error adding medication:', error);
      toast({
        title: "Error",
        description: "Failed to add medication. Please try again.",
        variant: "destructive"
      });
    } finally {
      setLoading(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
        <div className="flex justify-between items-center mb-4 pb-3 border-b dark:border-gray-700">
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">Add New Medication</h2>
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
                placeholder="e.g. MED-1001 or scan barcode"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Drug Name (Brand / Trade) *
              </label>
              <input
                type="text"
                value={formData.drugName}
                onChange={(e) => setFormData({ ...formData, drugName: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                placeholder="e.g. Amoxil 500mg"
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
                placeholder="e.g. Amoxicillin"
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
                placeholder="e.g. Addis Pharmaceutical Factory"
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
                  placeholder="e.g. 10x10 or 100ml"
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Batch Number *
              </label>
              <input
                type="text"
                value={formData.batchNumber}
                onChange={(e) => setFormData({ ...formData, batchNumber: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white font-mono text-sm"
                placeholder="e.g. BTH-2026-01"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Expiry Date *
              </label>
              <input
                type="date"
                value={formData.expiryDate}
                onChange={(e) => setFormData({ ...formData, expiryDate: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Purchase Price (ETB) *
              </label>
              <input
                type="number"
                value={formData.purchasePrice || ''}
                onChange={(e) => setFormData({ ...formData, purchasePrice: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                step="0.01"
                placeholder="0.00"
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
                onChange={(e) => setFormData({ ...formData, sellingPrice: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                step="0.01"
                placeholder="0.00"
                required
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Initial Batch Quantity *
              </label>
              <input
                type="number"
                value={formData.stock || ''}
                onChange={(e) => setFormData({ ...formData, stock: parseInt(e.target.value, 10) || 0 })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                min="0"
                placeholder="0"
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
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Storage Notes
              </label>
              <input
                type="text"
                value={formData.storageNotes}
                onChange={(e) => setFormData({ ...formData, storageNotes: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white text-sm"
                placeholder="e.g. Store below 25°C, protect from light"
              />
            </div>

            <label className="flex items-center space-x-2.5 pt-5 cursor-pointer">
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
          </div>

          {pricing.isBelowCost && (
            <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center text-xs text-amber-800">
              <AlertTriangle size={15} className="mr-1.5 flex-shrink-0 text-amber-600" />
              <span>
                <strong>Warning:</strong> Selling below cost (Loss: -Br {Math.abs(pricing.profitPerUnit || 0).toFixed(2)} per unit).
              </span>
            </div>
          )}

          <div className="p-3.5 bg-gray-50 dark:bg-gray-750 border border-gray-200 dark:border-gray-700 rounded-lg grid grid-cols-2 gap-4 text-sm">
            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400 font-medium text-xs uppercase tracking-wide">Profit / Unit:</span>
              <span
                className={`font-semibold text-sm ${
                  pricing.profitPerUnit === null
                    ? 'text-gray-400'
                    : pricing.profitPerUnit > 0
                    ? 'text-emerald-600'
                    : pricing.profitPerUnit < 0
                    ? 'text-rose-600'
                    : 'text-gray-700'
                }`}
              >
                {pricing.profitPerUnit !== null ? `Br ${pricing.profitFormatted}` : '—'}
              </span>
            </div>

            <div className="flex justify-between items-center">
              <span className="text-gray-600 dark:text-gray-400 font-medium text-xs uppercase tracking-wide">Markup %:</span>
              <span
                className={`font-bold text-sm flex items-center ${
                  pricing.interestPercent === null
                    ? 'text-gray-400'
                    : pricing.isPositive
                    ? 'text-emerald-600'
                    : 'text-rose-600'
                }`}
              >
                {pricing.isPositive && <TrendingUp size={14} className="mr-1" />}
                {pricing.isZeroOrNegative && <TrendingDown size={14} className="mr-1" />}
                {pricing.interestFormatted}
              </span>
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
              {loading ? 'Adding...' : 'Add Medication'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default AddProductModal;
