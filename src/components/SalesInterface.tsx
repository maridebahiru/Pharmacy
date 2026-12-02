import React, { useState, useEffect } from 'react';
import {
  ShoppingCart,
  Receipt,
  User,
  Plus,
  Minus,
  Trash2,
  DollarSign,
  Search,
  Filter,
  Download,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import { collection, getDocs, addDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { generateSaleReceipt } from './PDFGenerator';
import { useToast } from "@/hooks/use-toast";
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import { processMedicationSale, DispenseCartItem } from '../lib/dispenseService';
import {
  Medication,
  getMedicationDisplayStatus,
  getDaysUntilExpiry,
} from '../lib/pharmacyUtils';

const SalesInterface = () => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [buyerName, setBuyerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [initialDeposit, setInitialDeposit] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [sentToCashRegister, setSentToCashRegister] = useState(true);
  const [products, setProducts] = useState<Medication[]>([]);
  const [cart, setCart] = useState<DispenseCartItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastCompletedReceipt, setLastCompletedReceipt] = useState<any>(null);

  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseData, setExpenseData] = useState({
    description: '',
    category: 'Transport',
    customCategory: '',
    amount: 0,
  });
  const expenseCategories = ['Transport', 'Rent', 'Utilities', 'Salaries', 'Supplies', 'Maintenance', 'Marketing', 'Other'];

  const { userProfile } = useAuth();
  const { toast } = useToast();

  useEffect(() => {
    fetchProducts();

    const unsubscribe = onSnapshot(
      collection(db, COLLECTIONS.MEDICATIONS),
      (snapshot) => {
        const productsData = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Medication[];
        setProducts(productsData);
        const uniqueCats = Array.from(new Set(productsData.map((p) => p.category).filter(Boolean)));
        setCategories(uniqueCats);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, COLLECTIONS.MEDICATIONS);
      }
    );

    const handleInventoryUpdated = () => {
      fetchProducts();
    };
    window.addEventListener('inventory-updated', handleInventoryUpdated);

    return () => {
      unsubscribe();
      window.removeEventListener('inventory-updated', handleInventoryUpdated);
    };
  }, []);

  const fetchProducts = async () => {
    try {
      const productsSnapshot = await getDocs(collection(db, COLLECTIONS.MEDICATIONS));
      const productsData = productsSnapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      })) as Medication[];
      setProducts(productsData);

      const uniqueCats = Array.from(new Set(productsData.map((p) => p.category).filter(Boolean)));
      setCategories(uniqueCats);
    } catch (error) {
      console.error('Error fetching medications:', error);
    }
  };

  const filteredProducts = products.filter((product) => {
    const term = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !term ||
      (product.drugName || product.name || '').toLowerCase().includes(term) ||
      (product.genericName || '').toLowerCase().includes(term) ||
      (product.code && product.code.toLowerCase().includes(term)) ||
      (product.category || '').toLowerCase().includes(term);
    const matchesCategory = selectedCategory ? product.category === selectedCategory : true;
    return matchesSearch && matchesCategory;
  });

  const addToCartDirect = (product: Medication) => {
    const status = getMedicationDisplayStatus(product);

    if (status.sellableStock <= 0) {
      toast({
        title: status.expiredStock > 0 ? "Expired Batch Blocked" : "Out of Stock",
        description:
          status.expiredStock > 0
            ? `Cannot dispense ${product.drugName || product.name}: all available batches are expired.`
            : `${product.drugName || product.name} is currently out of stock.`,
        variant: "destructive",
      });
      return;
    }

    const existingCartItem = cart.find((item) => item.product.id === product.id);

    if (existingCartItem) {
      if (existingCartItem.quantity + 1 > status.sellableStock) {
        toast({
          title: "Stock Limit Reached",
          description: `Only ${status.sellableStock} non-expired unit(s) available for ${product.drugName || product.name}.`,
          variant: "destructive",
        });
        return;
      }
      setCart(
        cart.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + 1 }
            : item
        )
      );
    } else {
      setCart([...cart, { product, quantity: 1 }]);
    }

    toast({
      title: "Added to Dispensing Cart",
      description: `Added 1x ${product.drugName || product.name} (FEFO Batch: ${status.activeBatch?.batchNumber || 'N/A'})`,
    });
  };

  const handleKeyDownSearch = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!searchTerm.trim()) return;

      const exactMatch = products.find(
        (p) => p.code?.toLowerCase() === searchTerm.trim().toLowerCase()
      );
      const targetProduct = exactMatch || (filteredProducts.length === 1 ? filteredProducts[0] : null);

      if (targetProduct) {
        addToCartDirect(targetProduct);
        setSearchTerm('');
      } else {
        toast({
          title: "Medication Not Found",
          description: `No matching drug code found for "${searchTerm.trim()}"`,
          variant: "destructive",
        });
      }
    }
  };

  const getItemUnitPrice = (item: DispenseCartItem): number => {
    return item.product.price;
  };

  const updateQuantity = (productId: string, newQuantity: number) => {
    const product = products.find((p) => p.id === productId);
    if (!product) return;

    const status = getMedicationDisplayStatus(product);
    if (newQuantity > status.sellableStock) {
      toast({
        title: "Non-Expired Stock Limit",
        description: `Only ${status.sellableStock} non-expired unit(s) available.`,
        variant: "destructive",
      });
      return;
    }

    if (newQuantity <= 0) {
      removeFromCart(productId);
      return;
    }

    setCart(
      cart.map((item) =>
        item.product.id === productId
          ? { ...item, quantity: newQuantity }
          : item
      )
    );
  };

  const removeFromCart = (productId: string) => {
    setCart(cart.filter((item) => item.product.id !== productId));
  };

  const cartGrandTotal = cart.reduce((sum, item) => sum + getItemUnitPrice(item) * item.quantity, 0);

  const handleSale = async () => {
    if (cart.length === 0 || !userProfile) return;

    if (paymentMethod === 'Loan / Credit') {
      if (!buyerName.trim()) {
        toast({
          title: "Validation Error",
          description: "Patient / Customer Name is required for Credit / Loan sales.",
          variant: "destructive",
        });
        return;
      }
      if (!customerPhone.trim()) {
        toast({
          title: "Validation Error",
          description: "Customer Phone Number is required for Credit / Loan sales.",
          variant: "destructive",
        });
        return;
      }
    }

    setLoading(true);
    try {
      const receiptData = await processMedicationSale({
        cart,
        buyerName,
        customerPhone,
        initialDeposit,
        paymentMethod,
        sentToCashRegister,
        userProfile,
        sourceLabel: 'POS',
      });

      setLastCompletedReceipt(receiptData);
      setCart([]);
      setBuyerName('');
      setCustomerPhone('');
      setInitialDeposit(0);
      setSentToCashRegister(true);

      await fetchProducts();

      toast({
        title: "Dispense Completed (FEFO)",
        description: "Sale processed from earliest-expiring valid batches. Click 'Download Receipt' to save the PDF.",
      });
    } catch (error: any) {
      console.error('Error processing sale:', error);
      toast({
        title: "Dispensing Blocked / Error",
        description: error?.message || "Error processing sale. Please try again.",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  const handleLogSellerExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!expenseData.description.trim() || expenseData.amount <= 0) {
      toast({
        title: "Validation Error",
        description: "Enter a valid description and amount",
        variant: "destructive",
      });
      return;
    }

    if (expenseData.category === 'Other' && !expenseData.customCategory.trim()) {
      toast({
        title: "Validation Error",
        description: "Please specify the custom category name for Other expense.",
        variant: "destructive",
      });
      return;
    }

    const finalCategory =
      expenseData.category === 'Other' && expenseData.customCategory.trim()
        ? `Other (${expenseData.customCategory.trim()})`
        : expenseData.category;

    try {
      const todayStr = new Date().toISOString().split('T')[0];
      await addDoc(collection(db, COLLECTIONS.EXPENSES), {
        description: expenseData.description.trim(),
        category: finalCategory,
        amount: expenseData.amount,
        date: todayStr,
        userId: userProfile?.uid || '',
        createdBy: userProfile?.name || 'Dispenser',
        creatorRole: userProfile?.role || 'seller',
        createdAt: serverTimestamp(),
      });

      logActivity(
        'ADD_EXPENSE',
        `Dispenser logged expense: ${finalCategory} - Br ${expenseData.amount} (${expenseData.description.trim()})`,
        undefined,
        {
          category: finalCategory,
          amount: expenseData.amount,
          description: expenseData.description.trim(),
        }
      );

      setIsExpenseModalOpen(false);
      setExpenseData({ description: '', category: 'Transport', customCategory: '', amount: 0 });
      toast({
        title: "Expense Recorded",
        description: `Logged Br ${expenseData.amount} under ${finalCategory}`,
      });
    } catch (error) {
      console.error('Error logging expense:', error);
      toast({
        title: "Error",
        description: "Failed to record expense",
        variant: "destructive",
      });
    }
  };

  return (
    <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border dark:border-gray-700 p-6">
      <div className="flex items-center justify-between mb-6 pb-3 border-b dark:border-gray-700">
        <div className="flex items-center">
          <ShoppingCart className="text-teal-600 mr-3" size={24} />
          <div>
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Dispensing POS (FEFO)</h3>
            <p className="text-xs text-gray-500">Auto-dispenses earliest-expiring valid batches &amp; blocks expired stock</p>
          </div>
        </div>

        <button
          onClick={() => setIsExpenseModalOpen(true)}
          className="flex items-center space-x-2 px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300 rounded-lg text-xs font-bold transition-colors shadow-sm"
        >
          <DollarSign size={16} className="text-amber-700" />
          <span>Log Operating Expense</span>
        </button>
      </div>

      {lastCompletedReceipt && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 p-4 rounded-xl mb-4 flex items-center justify-between shadow-sm">
          <div className="flex items-center space-x-3">
            <div className="bg-emerald-600 text-white p-2 rounded-full flex-shrink-0">
              <Receipt size={20} />
            </div>
            <div>
              <h4 className="text-sm font-semibold text-emerald-900 dark:text-emerald-100">Dispensing Completed!</h4>
              <p className="text-xs text-emerald-700 dark:text-emerald-300">
                Patient/Customer: {lastCompletedReceipt.buyerName} | Total: Br {lastCompletedReceipt.totalAmount?.toFixed(2)}
              </p>
            </div>
          </div>
          <div className="flex items-center space-x-2">
            <button
              onClick={() => generateSaleReceipt(lastCompletedReceipt, userProfile)}
              className="flex items-center px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow transition-colors"
            >
              <Download size={15} className="mr-1.5" />
              Download Receipt
            </button>
            <button
              onClick={() => setLastCompletedReceipt(null)}
              className="text-emerald-700 hover:text-emerald-900 dark:text-emerald-400 text-xs px-2 py-1.5 font-bold"
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="space-y-4">
        <div className="bg-slate-50 dark:bg-slate-900/60 p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-3">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
              <Search size={14} className="text-teal-600" />
              <span>Medication Search &amp; Barcode Scan</span>
            </label>
            <span className="text-[11px] text-slate-400 font-medium">Press Enter on Code to Add</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="sm:col-span-2 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
              <input
                type="text"
                placeholder="Search drug name, generic name, SKU/barcode, or category..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={handleKeyDownSearch}
                className="w-full pl-9 pr-3 py-2 border border-slate-300 dark:border-slate-600 rounded-lg text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium focus:ring-2 focus:ring-teal-500"
              />
            </div>

            <div className="relative">
              <Filter className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full pl-8 pr-3 py-2 border border-slate-300 dark:border-slate-600 rounded-lg text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-medium"
              >
                <option value="">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1 pt-1 border-t dark:border-slate-700">
            {filteredProducts.map((product) => {
              const status = getMedicationDisplayStatus(product);
              const expDays = status.activeBatch
                ? getDaysUntilExpiry(status.activeBatch.expiryDate)
                : null;
              const isBlocked = status.sellableStock <= 0;

              return (
                <div
                  key={product.id}
                  className={`flex items-center justify-between p-2.5 rounded-lg border transition-colors ${
                    status.expiryStatus === 'expired'
                      ? 'bg-red-50/70 border-red-200 dark:bg-red-950/30 dark:border-red-800'
                      : status.expiryStatus === 'expiring_soon'
                      ? 'bg-amber-50/60 border-amber-200 dark:bg-amber-950/20 dark:border-amber-800'
                      : 'bg-white dark:bg-slate-800 border-slate-200 dark:border-slate-700 hover:bg-teal-50/40'
                  }`}
                >
                  <div className="flex-1 pr-2 min-w-0">
                    <div className="flex items-center flex-wrap gap-1.5">
                      {product.code && (
                        <span className="font-mono text-[11px] px-1.5 py-0.5 bg-slate-100 dark:bg-slate-700 text-slate-600 dark:text-slate-300 rounded font-bold">
                          {product.code}
                        </span>
                      )}
                      <span className="font-semibold text-xs text-slate-900 dark:text-white truncate">
                        {product.drugName || product.name}
                      </span>
                      {product.prescriptionRequired && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-100 text-indigo-800 rounded">
                          Rx
                        </span>
                      )}
                      {status.expiryStatus === 'expired' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-red-100 text-red-800 rounded flex items-center gap-0.5">
                          <AlertTriangle size={10} /> EXPIRED
                        </span>
                      )}
                      {status.expiryStatus === 'expiring_soon' && expDays !== null && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-amber-100 text-amber-800 rounded flex items-center gap-0.5">
                          <Clock size={10} /> {expDays}d
                        </span>
                      )}
                      {status.isLowStock && (
                        <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-orange-800 rounded">
                          Low Stock
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500 truncate">
                      {product.genericName || '—'} • {product.category}
                      {status.activeBatch
                        ? ` • FEFO Batch: ${status.activeBatch.batchNumber} (Exp: ${status.activeBatch.expiryDate || 'N/A'})`
                        : ''}
                    </p>
                  </div>

                  <div className="flex items-center space-x-3 flex-shrink-0">
                    <div className="text-right">
                      <span className="font-bold text-xs text-emerald-600 dark:text-emerald-400 block">
                        Br {product.price}
                      </span>
                      <span
                        className={`text-[10px] font-bold ${
                          isBlocked
                            ? 'text-red-600'
                            : status.isLowStock
                            ? 'text-amber-600'
                            : 'text-slate-400'
                        }`}
                      >
                        Sellable: {status.sellableStock}
                      </span>
                    </div>

                    <button
                      onClick={() => addToCartDirect(product)}
                      disabled={isBlocked}
                      className="px-2.5 py-1 bg-teal-600 hover:bg-teal-700 disabled:bg-slate-300 text-white rounded-md text-xs font-bold transition-colors flex items-center space-x-1"
                    >
                      <Plus size={13} />
                      <span>{status.expiredStock > 0 && status.sellableStock === 0 ? 'Blocked' : 'Add'}</span>
                    </button>
                  </div>
                </div>
              );
            })}

            {filteredProducts.length === 0 && (
              <div className="text-center py-6 text-xs text-slate-400">
                No medications found matching "{searchTerm}"
              </div>
            )}
          </div>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
            Payment Method
          </label>
          <select
            value={paymentMethod}
            onChange={(e) => setPaymentMethod(e.target.value)}
            className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white font-medium"
          >
            <option value="Cash">Cash</option>
            <option value="Loan / Credit">Loan / Credit Sale (Patient Debt)</option>
            <option value="CBE Mobile Banking">CBE Mobile Banking</option>
            <option value="Telebirr">Telebirr</option>
            <option value="Amhara Bank">Amhara Bank</option>
            <option value="Awash Bank">Awash Bank</option>
            <option value="Wegagen Bank">Wegagen Bank</option>
            <option value="Oromia Bank">Oromia Bank</option>
            <option value="Abisiniya Bank">Abisiniya Bank</option>
            <option value="Other">Other</option>
          </select>
        </div>

        {paymentMethod === 'Loan / Credit' && (
          <div className="bg-amber-50/70 border border-amber-200 p-3.5 rounded-lg space-y-3">
            <div className="text-xs font-bold text-amber-900 uppercase">
              Credit Sale Details (Accounts Receivable)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Patient / Customer Name *</label>
                <input
                  type="text"
                  value={buyerName}
                  onChange={(e) => setBuyerName(e.target.value)}
                  placeholder="Enter full name"
                  className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">Customer Phone # *</label>
                <input
                  type="tel"
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="e.g. +251 91 123 4567"
                  className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
                  required
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">Initial Down Payment / Deposit (ETB)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={initialDeposit || ''}
                onChange={(e) => setInitialDeposit(parseFloat(e.target.value) || 0)}
                placeholder="0.00"
                className="w-full px-3 py-1.5 border border-gray-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-between p-3 bg-amber-50/80 border border-amber-200 rounded-lg text-sm">
          <div className="flex items-center space-x-2">
            <Receipt className="text-amber-700" size={16} />
            <span className="font-semibold text-amber-900">
              Send Sale to Cash Register (Official Tax Machine)
            </span>
          </div>
          <label className="flex items-center cursor-pointer space-x-2">
            <input
              type="checkbox"
              checked={sentToCashRegister}
              onChange={(e) => setSentToCashRegister(e.target.checked)}
              className="w-4 h-4 text-amber-600 rounded focus:ring-amber-500"
            />
            <span className="text-xs font-bold text-amber-800">
              {sentToCashRegister ? 'ON (Official Taxable)' : 'OFF (Internal/Off-Book)'}
            </span>
          </label>
        </div>

        {cart.length > 0 && (
          <div className="bg-gray-50 dark:bg-gray-750 p-4 rounded-lg space-y-3">
            <h4 className="font-medium text-gray-900 dark:text-white mb-2">Dispensing Cart Items (FEFO)</h4>
            <div className="space-y-2">
              {cart.map((item) => {
                const currentPrice = getItemUnitPrice(item);
                const status = getMedicationDisplayStatus(item.product);

                return (
                  <div key={item.product.id} className="flex flex-col sm:flex-row sm:items-center justify-between bg-white dark:bg-gray-800 p-3 rounded-lg border dark:border-gray-700 gap-2 shadow-sm">
                    <div className="flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-semibold text-gray-900 dark:text-white text-sm">
                          {item.product.drugName || item.product.name}
                        </span>
                        {item.product.prescriptionRequired && (
                          <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-100 text-indigo-800 rounded">
                            Rx
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-gray-500">
                        FEFO Batch: {status.activeBatch?.batchNumber || 'N/A'} • Exp: {status.activeBatch?.expiryDate || 'N/A'}
                      </p>
                      <div className="flex items-center space-x-2 text-xs mt-1">
                        <span className="font-bold text-emerald-600">Br {currentPrice} / unit</span>
                      </div>
                    </div>

                    <div className="flex items-center space-x-2">
                      <button
                        onClick={() => updateQuantity(item.product.id, item.quantity - 1)}
                        className="p-1 bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                      >
                        <Minus size={12} />
                      </button>
                      <span className="px-2 font-bold text-xs">{item.quantity}</span>
                      <button
                        onClick={() => updateQuantity(item.product.id, item.quantity + 1)}
                        className="p-1 bg-gray-200 text-gray-700 rounded hover:bg-gray-300"
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        onClick={() => removeFromCart(item.product.id)}
                        className="p-1 bg-red-100 text-red-600 rounded hover:bg-red-200"
                      >
                        <Trash2 size={12} />
                      </button>
                      <span className="font-bold min-w-[70px] text-right text-gray-900 dark:text-white text-sm">
                        Br {(currentPrice * item.quantity).toFixed(2)}
                      </span>
                    </div>
                  </div>
                );
              })}

              <div className="border-t pt-2 space-y-1 text-sm">
                <div className="flex justify-between font-bold text-base text-gray-900 dark:text-white pt-1">
                  <span>Total Amount:</span>
                  <span>Br {cartGrandTotal.toFixed(2)}</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {paymentMethod !== 'Loan / Credit' && (
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
              Patient / Customer Name (Optional)
            </label>
            <div className="relative">
              <User className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                placeholder="Enter patient or customer name"
                className="w-full pl-10 pr-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white"
              />
            </div>
          </div>
        )}

        <div className="flex space-x-3">
          <button
            onClick={handleSale}
            disabled={cart.length === 0 || loading}
            className="flex-1 bg-teal-600 text-white py-2.5 px-4 rounded-lg hover:bg-teal-700 disabled:bg-gray-300 disabled:cursor-not-allowed transition-colors flex items-center justify-center font-medium"
          >
            <ShoppingCart size={16} className="mr-2" />
            {loading ? 'Processing...' : `Complete Dispense (Br ${cartGrandTotal.toFixed(2)})`}
          </button>
        </div>
      </div>

      {isExpenseModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl border dark:border-gray-700">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <DollarSign className="text-amber-600" size={20} />
              Log Operating Expense (Dispenser Shift)
            </h3>
            <p className="text-xs text-gray-500">Record daily pharmacy operating costs (transport, utilities, supplies, etc.).</p>

            <form onSubmit={handleLogSellerExpense} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Expense Category *</label>
                <select
                  value={expenseData.category}
                  onChange={(e) => setExpenseData({ ...expenseData, category: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700 font-medium"
                >
                  {expenseCategories.map((cat) => (
                    <option key={cat} value={cat}>{cat}</option>
                  ))}
                </select>
              </div>

              {expenseData.category === 'Other' && (
                <div>
                  <label className="block text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                    Specify Custom Expense Category *
                  </label>
                  <input
                    type="text"
                    value={expenseData.customCategory}
                    onChange={(e) => setExpenseData({ ...expenseData, customCategory: e.target.value })}
                    placeholder="e.g. Cold Chain Packaging..."
                    className="w-full px-3 py-2 border border-amber-300 rounded-lg text-sm bg-white dark:bg-gray-700 dark:text-white"
                    required
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Amount (ETB) *</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={expenseData.amount || ''}
                  onChange={(e) => setExpenseData({ ...expenseData, amount: parseFloat(e.target.value) || 0 })}
                  placeholder="0.00"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">Description / Notes *</label>
                <textarea
                  value={expenseData.description}
                  onChange={(e) => setExpenseData({ ...expenseData, description: e.target.value })}
                  placeholder="e.g. Delivery transport for medication restock"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700"
                  rows={2}
                  required
                />
              </div>

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="flex-1 py-2 text-gray-700 dark:text-gray-300 border border-gray-300 dark:border-gray-600 rounded-lg text-sm font-medium hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2 bg-amber-600 text-white rounded-lg text-sm font-bold hover:bg-amber-700"
                >
                  Save Expense
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default SalesInterface;
