import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Clock,
  Printer,
  Download,
  Search,
  Package,
  ShieldAlert,
} from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { COLLECTIONS } from '../lib/collections';
import { useCurrency } from '../contexts/CurrencyContext';
import { useToast } from '@/hooks/use-toast';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import {
  Medication,
  normalizeBatches,
  getDaysUntilExpiry,
  getExpiryStatus,
  getMedicationDisplayStatus,
  EXPIRY_WARNING_DAYS,
} from '../lib/pharmacyUtils';

type ExpiryFilterMode = 'action_needed' | 'expired' | 'within_30' | 'within_90' | 'low_stock' | 'all';

interface BatchReportRow {
  medicationId: string;
  code: string;
  drugName: string;
  genericName: string;
  category: string;
  manufacturer: string;
  unit: string;
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  daysLeft: number | null;
  quantity: number;
  reorderLevel: number;
  sellableTotal: number;
  isLowStock: boolean;
  costValue: number;
  status: 'expired' | 'expiring_soon' | 'valid' | 'unknown';
}

const ExpiringSoonReport: React.FC = () => {
  const [medications, setMedications] = useState<Medication[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState<ExpiryFilterMode>('action_needed');
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const { formatCurrency } = useCurrency();
  const { toast } = useToast();

  useEffect(() => {
    const unsubscribe = onSnapshot(
      collection(db, COLLECTIONS.MEDICATIONS),
      (snapshot) => {
        const list = snapshot.docs.map((d) => ({
          id: d.id,
          ...d.data(),
        })) as Medication[];
        setMedications(list);
        setLoading(false);
      },
      (error) => {
        console.error('Error loading medications for expiry report:', error);
        setLoading(false);
      }
    );

    return () => unsubscribe();
  }, []);

  const allBatchRows: BatchReportRow[] = [];
  medications.forEach((med) => {
    const medStatus = getMedicationDisplayStatus(med);
    const batches = normalizeBatches(med);
    batches.forEach((b) => {
      if (b.quantity <= 0) return;
      const daysLeft = getDaysUntilExpiry(b.expiryDate);
      const status = getExpiryStatus(b.expiryDate, EXPIRY_WARNING_DAYS);
      allBatchRows.push({
        medicationId: med.id,
        code: med.code || '',
        drugName: med.drugName || med.name || '',
        genericName: med.genericName || '',
        category: med.category || 'Uncategorized',
        manufacturer: med.manufacturer || '',
        unit: med.unit || 'units',
        batchId: b.id,
        batchNumber: b.batchNumber || 'N/A',
        expiryDate: b.expiryDate || '',
        daysLeft,
        quantity: b.quantity,
        reorderLevel: medStatus.reorderLevel,
        sellableTotal: medStatus.sellableStock,
        isLowStock: medStatus.isLowStock || medStatus.isOutOfStock,
        costValue: b.quantity * (b.purchasePrice || med.purchasePrice || 0),
        status,
      });
    });
  });

  allBatchRows.sort((a, b) => {
    if (!a.expiryDate && !b.expiryDate) return 0;
    if (!a.expiryDate) return 1;
    if (!b.expiryDate) return -1;
    return a.expiryDate.localeCompare(b.expiryDate);
  });

  const categories = Array.from(new Set(medications.map((m) => m.category).filter(Boolean))).sort();

  const filteredRows = allBatchRows.filter((row) => {
    if (filterMode === 'action_needed' && row.status !== 'expired' && row.status !== 'expiring_soon') {
      return false;
    }
    if (filterMode === 'expired' && row.status !== 'expired') return false;
    if (filterMode === 'within_30' && (row.daysLeft === null || row.daysLeft <= 0 || row.daysLeft > 30)) {
      return false;
    }
    if (filterMode === 'within_90' && row.status !== 'expiring_soon') return false;
    if (filterMode === 'low_stock' && !row.isLowStock) return false;

    if (categoryFilter && row.category.toLowerCase() !== categoryFilter.toLowerCase()) {
      return false;
    }

    if (searchTerm.trim()) {
      const term = searchTerm.trim().toLowerCase();
      const match =
        row.drugName.toLowerCase().includes(term) ||
        row.genericName.toLowerCase().includes(term) ||
        row.batchNumber.toLowerCase().includes(term) ||
        row.code.toLowerCase().includes(term) ||
        row.manufacturer.toLowerCase().includes(term);
      if (!match) return false;
    }

    return true;
  });

  const expiredRows = allBatchRows.filter((r) => r.status === 'expired');
  const expiring90Rows = allBatchRows.filter((r) => r.status === 'expiring_soon');
  const lowStockMedCount = medications.filter((m) => {
    const st = getMedicationDisplayStatus(m);
    return st.isLowStock || st.isOutOfStock;
  }).length;

  const expiredUnits = expiredRows.reduce((s, r) => s + r.quantity, 0);
  const expiredCostValue = expiredRows.reduce((s, r) => s + r.costValue, 0);
  const expiring90Units = expiring90Rows.reduce((s, r) => s + r.quantity, 0);
  const expiring90CostValue = expiring90Rows.reduce((s, r) => s + r.costValue, 0);

  const handlePrint = () => {
    const content = document.getElementById('expiring-soon-table');
    if (!content) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;

    printWindow.document.write(`
      <html>
        <head>
          <title>Expiring Soon &amp; Stock Alert Report</title>
          <style>
            body { font-family: Arial, sans-serif; margin: 20px; color: #1e293b; }
            table { width: 100%; border-collapse: collapse; margin-top: 15px; font-size: 12px; }
            th, td { border: 1px solid #cbd5e1; padding: 7px 10px; text-align: left; }
            th { background-color: #f1f5f9; font-weight: bold; }
            .header { text-align: center; margin-bottom: 20px; }
            .print-date { text-align: right; font-size: 11px; color: #64748b; margin-bottom: 10px; }
          </style>
        </head>
        <body>
          <div class="header">
            <h1 style="margin: 0; font-size: 20px;">PHARMACY Managment</h1>
            <h2 style="margin: 5px 0; font-size: 15px; color: #475569;">Expiring Soon (&le; 90 Days) &amp; Expired Batch Report</h2>
          </div>
          <div class="print-date">
            Generated on: ${new Date().toLocaleDateString()} at ${new Date().toLocaleTimeString()}
          </div>
          ${content.innerHTML}
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    printWindow.close();
  };

  const handleExportCSV = () => {
    const headers = [
      'Code',
      'Drug Name',
      'Generic Name',
      'Category',
      'Batch Number',
      'Expiry Date',
      'Days Remaining',
      'Status',
      'Batch Qty',
      'Total Sellable',
      'Reorder Level',
      'Cost Value (ETB)',
    ];
    const rows = filteredRows.map((r) => [
      r.code,
      r.drugName,
      r.genericName,
      r.category,
      r.batchNumber,
      r.expiryDate || 'N/A',
      r.daysLeft !== null ? r.daysLeft : 'N/A',
      r.status === 'expired' ? 'EXPIRED' : r.status === 'expiring_soon' ? 'Expiring Soon' : 'Valid',
      r.quantity,
      r.sellableTotal,
      r.reorderLevel,
      r.costValue.toFixed(2),
    ]);

    const csv = [
      headers.join(','),
      ...rows.map((row) => row.map((c) => `"${c}"`).join(',')),
    ].join('\n');

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `pharmacy_expiring_report_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    toast({
      title: 'Exported',
      description: 'Expiring soon report exported to CSV.',
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[40vh]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-teal-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
            <Clock className="text-amber-600" size={24} />
            Expiring Soon (&le; 90 Days) &amp; Low-Stock Report
          </h2>
          <p className="text-xs text-gray-600 dark:text-gray-400 mt-1">
            Monitor expired batches (blocked at POS), batches expiring within 90 days, and medications at or below reorder level.
          </p>
        </div>

        <div className="flex items-center space-x-2">
          <button
            onClick={handlePrint}
            className="flex items-center px-3 py-2 bg-teal-600 text-white rounded-lg hover:bg-teal-700 text-xs font-medium shadow-sm"
          >
            <Printer size={14} className="mr-1.5" />
            Print Report
          </button>
          <button
            onClick={handleExportCSV}
            className="flex items-center px-3 py-2 bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 text-xs font-medium shadow-sm"
          >
            <Download size={14} className="mr-1.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-red-50/70 dark:bg-red-950/30 p-4 rounded-xl border border-red-200 dark:border-red-900 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-red-800 dark:text-red-300 uppercase">Expired Batches</p>
            <h3 className="text-xl font-bold text-red-900 dark:text-red-100 mt-1">
              {expiredRows.length} batch(es) ({expiredUnits} units)
            </h3>
            <p className="text-xs text-red-700 dark:text-red-400">Cost: {formatCurrency(expiredCostValue)}</p>
          </div>
          <ShieldAlert className="text-red-600" size={24} />
        </div>

        <div className="bg-amber-50/70 dark:bg-amber-950/30 p-4 rounded-xl border border-amber-200 dark:border-amber-900 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-amber-800 dark:text-amber-300 uppercase">Expiring &le; 90 Days</p>
            <h3 className="text-xl font-bold text-amber-900 dark:text-amber-100 mt-1">
              {expiring90Rows.length} batch(es) ({expiring90Units} units)
            </h3>
            <p className="text-xs text-amber-700 dark:text-amber-400">Cost: {formatCurrency(expiring90CostValue)}</p>
          </div>
          <Clock className="text-amber-600" size={24} />
        </div>

        <div className="bg-orange-50/70 dark:bg-orange-950/30 p-4 rounded-xl border border-orange-200 dark:border-orange-900 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-orange-800 dark:text-orange-300 uppercase">Low / Out of Stock</p>
            <h3 className="text-xl font-bold text-orange-900 dark:text-orange-100 mt-1">
              {lowStockMedCount} medication(s)
            </h3>
            <p className="text-xs text-orange-700 dark:text-orange-400">At or below reorder level</p>
          </div>
          <AlertTriangle className="text-orange-600" size={24} />
        </div>

        <div className="bg-white dark:bg-gray-800 p-4 rounded-xl border dark:border-gray-700 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-gray-500 uppercase">Active Batches Tracked</p>
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mt-1">{allBatchRows.length}</h3>
            <p className="text-xs text-gray-500">{medications.length} total medications</p>
          </div>
          <Package className="text-teal-600" size={24} />
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-gray-800 p-4 rounded-xl border dark:border-gray-700 space-y-3">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'action_needed', label: `Expired & Expiring ≤90d (${expiredRows.length + expiring90Rows.length})` },
            { id: 'expired', label: `Expired Only (${expiredRows.length})` },
            { id: 'within_30', label: 'Expiring ≤ 30 Days' },
            { id: 'within_90', label: `Expiring ≤ 90 Days (${expiring90Rows.length})` },
            { id: 'low_stock', label: 'Low Stock Items' },
            { id: 'all', label: `All Batches (${allBatchRows.length})` },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setFilterMode(tab.id as ExpiryFilterMode)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                filterMode === tab.id
                  ? 'bg-teal-600 text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t dark:border-gray-700">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
            <input
              type="text"
              placeholder="Search drug name, generic name, batch #, or manufacturer..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 dark:text-white"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="px-3 py-1.5 border border-gray-300 dark:border-gray-600 rounded-lg text-xs bg-white dark:bg-gray-700 dark:text-white"
          >
            <option value="">All Categories</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>{cat}</option>
            ))}
          </select>
        </div>
      </div>

      {/* Table */}
      <div id="expiring-soon-table" className="bg-white dark:bg-gray-800 rounded-xl border dark:border-gray-700 overflow-hidden">
        <Table>
          <TableHeader className="bg-gray-50 dark:bg-gray-750">
            <TableRow>
              <TableHead className="text-xs">Medication</TableHead>
              <TableHead className="text-xs">Category</TableHead>
              <TableHead className="text-xs">Batch #</TableHead>
              <TableHead className="text-xs">Expiry Date</TableHead>
              <TableHead className="text-xs text-center">Status</TableHead>
              <TableHead className="text-xs text-right">Batch Qty</TableHead>
              <TableHead className="text-xs text-right">Reorder Level</TableHead>
              <TableHead className="text-xs text-right">Cost Value</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredRows.length > 0 ? (
              filteredRows.map((row) => (
                <TableRow
                  key={`${row.medicationId}-${row.batchId}`}
                  className={
                    row.status === 'expired'
                      ? 'bg-red-50/60 dark:bg-red-950/20'
                      : row.status === 'expiring_soon'
                      ? 'bg-amber-50/50 dark:bg-amber-950/15'
                      : ''
                  }
                >
                  <TableCell className="text-xs">
                    <div className="font-semibold text-gray-900 dark:text-white">{row.drugName}</div>
                    <div className="text-[11px] text-gray-500">
                      {row.genericName || '—'} {row.code ? `• ${row.code}` : ''}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">{row.category}</TableCell>
                  <TableCell className="text-xs font-mono font-semibold">{row.batchNumber}</TableCell>
                  <TableCell className="text-xs">{row.expiryDate || 'N/A'}</TableCell>
                  <TableCell className="text-center text-xs">
                    {row.status === 'expired' ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800">
                        EXPIRED ({Math.abs(row.daysLeft ?? 0)}d ago)
                      </span>
                    ) : row.status === 'expiring_soon' ? (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                        {row.daysLeft} day(s) left
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-100 text-emerald-800">
                        {row.daysLeft !== null ? `${row.daysLeft} days left` : 'Valid'}
                      </span>
                    )}
                  </TableCell>
                  <TableCell className="text-right text-xs font-bold">
                    {row.quantity} {row.unit}
                  </TableCell>
                  <TableCell className="text-right text-xs">
                    <span className={row.isLowStock ? 'text-orange-600 font-bold' : 'text-gray-500'}>
                      {row.reorderLevel} {row.isLowStock ? '(Low)' : ''}
                    </span>
                  </TableCell>
                  <TableCell className="text-right text-xs font-semibold">
                    {formatCurrency(row.costValue)}
                  </TableCell>
                </TableRow>
              ))
            ) : (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-8 text-gray-500 text-xs">
                  No medication batches match the active filter.
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  );
};

export default ExpiringSoonReport;
