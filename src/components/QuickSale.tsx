import React, { useState, useEffect } from 'react';
import {
  Search,
  ShoppingCart,
  Package,
  Filter,
  Plus,
  Minus,
  Trash2,
  Receipt,
  DollarSign,
  CheckSquare,
  Download,
  AlertTriangle,
  Clock,
} from 'lucide-react';
import { collection, getDocs, addDoc, onSnapshot, serverTimestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useCurrency } from '../contexts/CurrencyContext';
import { useToast } from "@/hooks/use-toast";
import { generateSaleReceipt } from './PDFGenerator';
import { getCategories } from '../lib/categoryService';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import { processMedicationSale, DispenseCartItem } from '../lib/dispenseService';
import {
  Medication,
  getMedicationDisplayStatus,
  getDaysUntilExpiry,
} from '../lib/pharmacyUtils';

const QuickSale = () => {
  const [products, setProducts] = useState<Medication[]>([]);
  const [filteredProducts, setFilteredProducts] = useState<Medication[]>([]);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [cart, setCart] = useState<DispenseCartItem[]>([]);
  const [buyerName, setBuyerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [initialDeposit, setInitialDeposit] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState('Cash');
  const [sentToCashRegister, setSentToCashRegister] = useState(true);
  const [categories, setCategories] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastCompletedReceipt, setLastCompletedReceipt] = useState<any>(null);

  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(false);
  const [expenseData, setExpenseData] = useState({
    description: '',
    category: 'Transport',
    customCategory: '',
    amount: 0,
  });

  const { userProfile } = useAuth();
  const { formatCurrency } = useCurrency();
  const { toast } = useToast();

  const paymentMethods = [
    'Cash',
    'Loan / Credit',
    'CBE Mobile Banking',
    'Telebirr',
    'E-Birr Kaffi',
    'E-Birr Coop',
    'Dashen Bank',
    'Birhan Bank',
    'Amhara Bank',
    'Awash Bank',
    'Wegagen Bank',
    'Oromia Bank',
    'Abisiniya Bank',
    'Other',
  ];

  const expenseCategories = ['Transport', 'Rent', 'Utilities', 'Salaries', 'Supplies', 'Maintenance', 'Marketing', 'Other'];

  useEffect(() => {
    fetchProducts();

    const unsubscribe = onSnapshot(
      collection(db, COLLECTIONS.MEDICATIONS),
      (snapshot) => {
        const productsData = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Medication[];
        setProducts(productsData.filter((p) => (p.stock || 0) > 0));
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

  useEffect(() => {
    filterProducts();
  }, [products, searchTerm, selectedCategory]);

  const fetchProducts = async () => {
    try {
      const productsSnapshot = await getDocs(collection(db, COLLECTIONS.MEDICATIONS));
      const productsData = productsSnapshot.docs.map((docSnap) => ({
        id: docSnap.id,
        ...docSnap.data(),
      })) as Medication[];
      setProducts(productsData.filter((p) => (p.stock || 0) > 0));

      const cats = await getCategories();
      setCategories(cats);
    } catch (error) {
      console.error('Error fetching data:', error);
      toast({
        title: "Error",
        description: "Failed to load medications",
        variant: "destructive",
      });
    }
  };

  const filterProducts = () => {
    let filtered = products;

    if (searchTerm) {
      const term = searchTerm.toLowerCase();
      filtered = filtered.filter(
        (product) =>
          (product.drugName || product.name || '').toLowerCase().includes(term) ||
          (product.genericName || '').toLowerCase().includes(term) ||
          (product.code ? product.code.toLowerCase().includes(term) : false)
      );
    }

    if (selectedCategory) {
      filtered = filtered.filter((product) => product.category === selectedCategory);
    }

    setFilteredProducts(filtered);
  };

  const addToCart = (product: Medication) => {
    const status = getMedicationDisplayStatus(product);

    if (status.sellableStock <= 0) {
      toast({
        title: status.expiredStock > 0 ? "Expired Batch Blocked" : "Out of Stock",
        description:
          status.expiredStock > 0
            ? `Cannot dispense ${product.drugName || product.name}: all batches are expired.`
            : `${product.drugName || product.name} is out of stock.`,
        variant: "destructive",
      });
      return;
    }

    const existingCartItem = cart.find((item) => item.product.id === product.id);

    if (existingCartItem) {
      if (existingCartItem.quantity + 1 > status.sellableStock) {
        toast({
          title: "Stock Limit Reached",
          description: `Only ${status.sellableStock} non-expired unit(s) available.`,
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

  const getItemUnitPrice = (item: DispenseCartItem) => {
    return item.product.price;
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
        sourceLabel: 'Quick Dispense',
      });

      setLastCompletedReceipt(receiptData);
      setCart([]);
      setBuyerName('');
      setCustomerPhone('');
      setInitialDeposit(0);
      setSentToCashRegister(true);
      fetchProducts();

      toast({
        title: "Dispense Completed (FEFO)",
        description: "Sale processed from earliest-expiring valid batches. Click 'Download Receipt' to save the PDF.",
      });
    } catch (error: any) {
      console.error('Error processing sale:', error);
      toast({
        title: "Dispensing Blocked / Error",
        description: error?.message || "Failed to process sale",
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
      await addDoc(collection(db, COLLECTIONS.EXPENSES), {
        description: expenseData.description.trim(),
        category: finalCategory,
        amount: expenseData.amount,
        date: new Date().toISOString().split('T')[0],
        userId: userProfile?.uid || '',
        createdBy: userProfile?.name || 'Staff',
        creatorRole: userProfile?.role || 'staff',
        createdAt: serverTimestamp(),
      });

      logActivity(
        'ADD_EXPENSE',
        `Quick dispense user logged expense: ${finalCategory} - Br ${expenseData.amount} (${expenseData.description.trim()})`,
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
    <div className="space-y-6">
      {lastCompletedReceipt && (
        <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700 p-4 rounded-xl flex items-center justify-between shadow-sm">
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
              className="text-emerald-700 hover:text-emerald-900 text-xs px-2 py-1.5 font-bold"
              title="Dismiss"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between bg-white dark:bg-gray-800 p-4 rounded-lg shadow-sm border dark:border-gray-700">
        <div>
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">Quick Dispensing Counter (FEFO)</h2>
          <p className="text-xs text-gray-500">Earliest-expiring valid batches dispensed first; expired batches blocked</p>
        </div>
        <button
          onClick={() => setIsExpenseModalOpen(true)}
          className="flex items-center space-x-2 px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg text-xs font-semibold transition-colors"
        >
          <DollarSign size={14} />
          <span>Log Shift Expense</span>
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border dark:border-gray-700 p-6">
          <div className="flex items-center mb-4">
            <Package className="text-teal-600 mr-3" size={24} />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Available Medications</h3>
          </div>

          <div className="space-y-4 mb-6">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
              <input
                type="text"
                placeholder="Search medications by drug name, generic name, or code..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700 dark:text-white"
              />
            </div>
            <div className="relative">
              <Filter className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400" size={16} />
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700 dark:text-white"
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

          <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
            {filteredProducts.map((product) => {
              const status = getMedicationDisplayStatus(product);
              const expDays = status.activeBatch
                ? getDaysUntilExpiry(status.activeBatch.expiryDate)
                : null;
              const isBlocked = status.sellableStock <= 0;

              return (
                <div
                  key={product.id}
                  className={`p-3 border rounded-lg transition-colors ${
                    status.expiryStatus === 'expired'
                      ? 'bg-red-50/70 border-red-200 dark:bg-red-950/30 dark:border-red-800'
                      : status.expiryStatus === 'expiring_soon'
                      ? 'bg-amber-50/60 border-amber-200 dark:bg-amber-950/20 dark:border-amber-800'
                      : 'dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-750'
                  }`}
                >
                  <div className="flex justify-between items-center gap-2">
                    <div className="min-w-0">
                      <h4 className="font-medium text-gray-900 dark:text-white flex items-center flex-wrap gap-1.5">
                        {product.code && (
                          <span className="font-mono text-xs px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 border dark:border-gray-600 text-gray-600 dark:text-gray-300 rounded">
                            {product.code}
                          </span>
                        )}
                        <span>{product.drugName || product.name}</span>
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
                      </h4>
                      <p className="text-xs text-gray-500 dark:text-gray-400">
                        {product.genericName || '—'} • {product.category}
                        {status.activeBatch
                          ? ` • Batch: ${status.activeBatch.batchNumber} (Exp: ${status.activeBatch.expiryDate || 'N/A'})`
                          : ''}
                      </p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="font-semibold text-gray-900 dark:text-white">{formatCurrency(product.price)}</p>
                      <p className={`text-xs ${isBlocked ? 'text-red-600 font-bold' : status.isLowStock ? 'text-amber-600 font-semibold' : 'text-gray-500 dark:text-gray-400'}`}>
                        Sellable: {status.sellableStock}
                      </p>
                      <button
                        onClick={() => addToCart(product)}
                        disabled={isBlocked}
                        className="mt-1 bg-teal-600 text-white px-3 py-1 rounded text-xs font-medium hover:bg-teal-700 disabled:bg-gray-300 transition-colors"
                      >
                        {isBlocked ? 'Blocked' : 'Add to Cart'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                No medications found matching your criteria
              </div>
            )}
          </div>
        </div>

        <div className="bg-white dark:bg-gray-800 rounded-lg shadow-sm border dark:border-gray-700 p-6">
          <div className="flex items-center mb-4">
            <ShoppingCart className="text-emerald-600 mr-3" size={24} />
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white">Dispensing Cart &amp; Checkout</h3>
          </div>

          {cart.length > 0 ? (
            <div className="space-y-4">
              <div className="bg-gray-50 dark:bg-gray-750 p-4 rounded-lg border dark:border-gray-700 max-h-60 overflow-y-auto">
                <h4 className="font-medium text-xs uppercase tracking-wider text-gray-500 dark:text-gray-400 mb-3">Items in Cart (FEFO)</h4>
                <div className="space-y-2">
                  {cart.map((item) => {
                    const currentPrice = getItemUnitPrice(item);
                    const status = getMedicationDisplayStatus(item.product);

                    return (
                      <div key={item.product.id} className="flex flex-col sm:flex-row sm:items-center justify-between bg-white dark:bg-gray-800 p-2.5 rounded border dark:border-gray-700 gap-2">
                        <div className="flex-1 pr-2">
                          <span className="font-medium text-sm text-gray-900 dark:text-white block truncate">
                            {item.product.drugName || item.product.name}
                          </span>
                          <span className="text-[10px] text-gray-500 block">
                            Batch: {status.activeBatch?.batchNumber || 'N/A'} | Exp: {status.activeBatch?.expiryDate || 'N/A'}
                          </span>
                          <div className="flex items-center space-x-2 text-xs">
                            <span className="font-bold text-emerald-600">Br {currentPrice} / unit</span>
                          </div>
                        </div>

                        <div className="flex items-center space-x-2">

                          <div className="flex items-center space-x-1">
                            <button onClick={() => updateQuantity(item.product.id, item.quantity - 1)} className="p-1 bg-gray-200 dark:bg-gray-700 rounded hover:bg-gray-300">
                              <Minus size={10} />
                            </button>
                            <span className="px-1.5 text-xs font-semibold">{item.quantity}</span>
                            <button onClick={() => updateQuantity(item.product.id, item.quantity + 1)} className="p-1 bg-gray-200 dark:bg-gray-700 rounded hover:bg-gray-300">
                              <Plus size={10} />
                            </button>
                            <button onClick={() => removeFromCart(item.product.id)} className="p-1 bg-red-100 text-red-600 rounded ml-1">
                              <Trash2 size={10} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Patient / Customer Name {paymentMethod === 'Loan / Credit' ? '*' : '(Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. Abebe Kebede"
                    value={buyerName}
                    onChange={(e) => setBuyerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Customer Phone {paymentMethod === 'Loan / Credit' ? '*' : '(Optional)'}
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. +251 911 123456"
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
                    Payment Method
                  </label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-300 dark:border-gray-600 rounded-lg dark:bg-gray-700 dark:text-white font-medium"
                  >
                    {paymentMethods.map((method) => (
                      <option key={method} value={method}>{method}</option>
                    ))}
                  </select>
                </div>

                {paymentMethod === 'Loan / Credit' && (
                  <div>
                    <label className="block text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1">
                      Initial Down Payment / Deposit (Br)
                    </label>
                    <input
                      type="number"
                      min="0"
                      max={cartGrandTotal}
                      step="0.01"
                      placeholder="0.00"
                      value={initialDeposit || ''}
                      onChange={(e) => setInitialDeposit(parseFloat(e.target.value) || 0)}
                      className="w-full px-3 py-2 text-sm border border-amber-300 rounded-lg dark:bg-gray-700 dark:text-white font-bold text-emerald-600"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between p-2.5 bg-blue-50/70 border border-blue-200 rounded-lg text-xs">
                <div className="flex items-center space-x-2">
                  <CheckSquare className="text-blue-600" size={14} />
                  <span className="font-semibold text-blue-900">Sent to Cash Register</span>
                </div>
                <label className="flex items-center cursor-pointer space-x-1.5">
                  <input
                    type="checkbox"
                    checked={sentToCashRegister}
                    onChange={(e) => setSentToCashRegister(e.target.checked)}
                    className="w-3.5 h-3.5 text-blue-600 rounded focus:ring-blue-500"
                  />
                  <span className="text-[11px] text-gray-600 font-medium">
                    {sentToCashRegister ? 'Tax Linked' : 'Not Linked'}
                  </span>
                </label>
              </div>

              <div className="bg-slate-900 text-white p-4 rounded-lg">
                <div className="flex justify-between items-center text-sm font-bold text-emerald-400">
                  <span>Total Amount:</span>
                  <span className="text-lg">{formatCurrency(cartGrandTotal)}</span>
                </div>
              </div>

              <button
                onClick={handleSale}
                disabled={loading}
                className="w-full bg-teal-600 text-white py-3 rounded-lg hover:bg-teal-700 disabled:bg-gray-400 font-medium flex items-center justify-center transition-colors shadow-sm"
              >
                <ShoppingCart size={16} className="mr-2" />
                {loading ? 'Processing Dispense...' : 'Complete Dispense & Print Receipt'}
              </button>
            </div>
          ) : (
            <div className="text-center py-12 text-gray-500 dark:text-gray-400">
              <Package size={48} className="mx-auto mb-4 text-gray-300 dark:text-gray-600" />
              <p>Add medications to cart to dispense (FEFO)</p>
            </div>
          )}
        </div>
      </div>

      {isExpenseModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-xl border dark:border-gray-700">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              <DollarSign className="text-amber-600" size={20} />
              Log Shift Operating Expense
            </h3>
            <p className="text-xs text-gray-500">Record daily pharmacy expenses (transport, supplies, etc.) for reporting.</p>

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
                  min="1"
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
                  placeholder="e.g. Taxi fare for delivery"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm bg-white dark:bg-gray-700"
                  rows={2}
                  required
                />
              </div>

              <div className="flex space-x-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsExpenseModalOpen(false)}
                  className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-xs font-semibold text-gray-700 hover:bg-gray-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-amber-600 text-white rounded-lg text-xs font-semibold hover:bg-amber-700"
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

export default QuickSale;
