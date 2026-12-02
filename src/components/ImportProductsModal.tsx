import React, { useState } from 'react';
import { X, Upload, FileSpreadsheet, Download, CheckCircle, AlertTriangle } from 'lucide-react';
import { collection, addDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { useToast } from "@/hooks/use-toast";
import * as XLSX from 'xlsx';
import { useAuth } from '../contexts/AuthContext';
import { logActivity } from '../lib/activityLogger';
import { COLLECTIONS } from '../lib/collections';
import { DEFAULT_REORDER_LEVEL, createBatchId } from '../lib/pharmacyUtils';
import { calculatePricing } from '../lib/pricingCalculator';

interface ImportProductsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onProductsImported: () => void;
}

interface ParsedMedicationRow {
  code: string;
  drugName: string;
  genericName: string;
  category: string;
  batchNumber: string;
  expiryDate: string;
  manufacturer: string;
  unit: string;
  packSize: string;
  reorderLevel: number;
  prescriptionRequired: boolean;
  storageNotes: string;
  purchasePrice: number;
  interestPercent: number;
  sellingPrice: number;
  stock: number;
  isValid: boolean;
  error?: string;
}

function normalizeExcelDate(raw: any): string {
  if (!raw && raw !== 0) return '';
  if (typeof raw === 'number') {
    const parsed = XLSX.SSF.parse_date_code(raw);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const str = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  return str;
}

const ImportProductsModal: React.FC<ImportProductsModalProps> = ({ isOpen, onClose, onProductsImported }) => {
  const [parsedRows, setParsedRows] = useState<ParsedMedicationRow[]>([]);
  const [importing, setImporting] = useState(false);
  const { toast } = useToast();
  const { userProfile } = useAuth();

  if (!isOpen) return null;

  const generateAndDownloadTemplate = () => {
    try {
      const templateData = [
        {
          "Code": "MED-1001",
          "Drug Name": "Amoxil 500mg",
          "Generic Name": "Amoxicillin",
          "Category": "Capsule",
          "Batch Number": "AMX-2026A",
          "Expiry Date": "2027-08-15",
          "Manufacturer": "Addis Pharmaceutical Factory",
          "Unit": "Capsule",
          "Pack Size": "10x10",
          "Reorder Level": 20,
          "Prescription Required": "Yes",
          "Storage Notes": "Store below 25°C",
          "Purchase Price": 180,
          "Interest Percent": 25,
          "Stock": 100
        },
        {
          "Code": "MED-1002",
          "Drug Name": "Panadol Syrup 120mg/5ml",
          "Generic Name": "Paracetamol",
          "Category": "Syrup",
          "Batch Number": "PCM-2026B",
          "Expiry Date": "2027-05-20",
          "Manufacturer": "Julphar",
          "Unit": "Bottle",
          "Pack Size": "100 ml",
          "Reorder Level": 15,
          "Prescription Required": "No",
          "Storage Notes": "Protect from direct sunlight",
          "Purchase Price": 95,
          "Interest Percent": 30,
          "Stock": 45
        }
      ];

      const worksheet = XLSX.utils.json_to_sheet(templateData);
      const workbook = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(workbook, worksheet, "Medications");

      const excelBuffer = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' });
      const blob = new Blob([excelBuffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      });

      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.style.display = 'none';
      a.href = url;
      a.setAttribute('download', 'pharmacy_import_template.xlsx');
      document.body.appendChild(a);
      a.click();

      setTimeout(() => {
        if (document.body.contains(a)) {
          document.body.removeChild(a);
        }
        window.URL.revokeObjectURL(url);
      }, 200);

      toast({
        title: "Excel Template Downloaded",
        description: "pharmacy_import_template.xlsx downloaded successfully."
      });
    } catch (err: any) {
      toast({
        title: "Download Error",
        description: err?.message || "Could not generate Excel file.",
        variant: "destructive"
      });
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const uploadedFile = e.target.files?.[0];
    if (!uploadedFile) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const buffer = evt.target?.result;
        const workbook = XLSX.read(buffer, { type: 'array' });
        const firstSheetName = workbook.SheetNames[0];
        const worksheet = workbook.Sheets[firstSheetName];
        const rawJson: Record<string, any>[] = XLSX.utils.sheet_to_json(worksheet, { defval: "" });

        const processedRows: ParsedMedicationRow[] = rawJson.map((row) => {
          const codeRaw = (row["Code"] || row["Drug Code"] || row["SKU"] || row["code"] || "").toString().trim();
          const drugNameRaw = (row["Drug Name"] || row["Name"] || row["Product Name"] || row["name"] || "").toString().trim();
          const genericNameRaw = (row["Generic Name"] || row["genericName"] || "").toString().trim();
          const categoryRaw = (row["Category"] || row["Dosage Form"] || row["category"] || "").toString().trim();
          const batchRaw = (row["Batch Number"] || row["Batch"] || row["batchNumber"] || "").toString().trim();
          const expiryRaw = normalizeExcelDate(row["Expiry Date"] || row["Expiry"] || row["expiryDate"] || "");
          const manufacturerRaw = (row["Manufacturer"] || row["manufacturer"] || "").toString().trim();
          const unitRaw = (row["Unit"] || row["unit"] || "Tablet").toString().trim();
          const packSizeRaw = (row["Pack Size"] || row["packSize"] || "").toString().trim();
          const reorderRaw = parseInt(row["Reorder Level"] || row["reorderLevel"] || DEFAULT_REORDER_LEVEL, 10);
          const rxRaw = (row["Prescription Required"] || row["Rx"] || row["prescriptionRequired"] || "").toString().trim().toLowerCase();
          const prescriptionRequired = rxRaw === 'yes' || rxRaw === 'true' || rxRaw === '1' || rxRaw === 'rx';
          const storageNotesRaw = (row["Storage Notes"] || row["storageNotes"] || "").toString().trim();

          const pPriceRaw = parseFloat(row["Purchase Price"] || row["Cost"] || row["purchasePrice"] || 0);
          const interestRaw = parseFloat(row["Interest Percent"] || row["Margin %"] || row["interestPercent"] || 0);
          const explicitSelling = parseFloat(row["Selling Price"] || row["sellingPrice"] || 0);
          const sellingPrice = explicitSelling > 0
            ? explicitSelling
            : pPriceRaw + (pPriceRaw * (isNaN(interestRaw) ? 0 : interestRaw) / 100);
          const stockRaw = parseInt(row["Stock"] || row["Quantity"] || row["Qty"] || row["stock"] || 0, 10);

          let isValid = true;
          let error = "";

          if (!codeRaw) {
            isValid = false;
            error = "Missing Code / SKU";
          } else if (!drugNameRaw) {
            isValid = false;
            error = "Missing Drug Name";
          } else if (!categoryRaw) {
            isValid = false;
            error = "Missing Category";
          } else if (!batchRaw) {
            isValid = false;
            error = "Missing Batch Number";
          } else if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryRaw)) {
            isValid = false;
            error = "Invalid Expiry Date (YYYY-MM-DD)";
          } else if (isNaN(pPriceRaw) || pPriceRaw <= 0) {
            isValid = false;
            error = "Invalid Purchase Price (> 0)";
          } else if (isNaN(stockRaw) || stockRaw < 0) {
            isValid = false;
            error = "Invalid Stock (>= 0)";
          }

          return {
            code: codeRaw,
            drugName: drugNameRaw,
            genericName: genericNameRaw || drugNameRaw,
            category: categoryRaw,
            batchNumber: batchRaw,
            expiryDate: expiryRaw,
            manufacturer: manufacturerRaw,
            unit: unitRaw || 'Tablet',
            packSize: packSizeRaw,
            reorderLevel: isNaN(reorderRaw) ? DEFAULT_REORDER_LEVEL : Math.max(0, reorderRaw),
            prescriptionRequired,
            storageNotes: storageNotesRaw,
            purchasePrice: isNaN(pPriceRaw) ? 0 : pPriceRaw,
            interestPercent: isNaN(interestRaw) ? 0 : interestRaw,
            sellingPrice,
            stock: isNaN(stockRaw) ? 0 : stockRaw,
            isValid,
            error,
          };
        });

        setParsedRows(processedRows);
      } catch (err) {
        console.error("Error reading file:", err);
        toast({
          title: "File Parse Error",
          description: "Could not parse Excel/CSV file. Please ensure valid format.",
          variant: "destructive"
        });
      }
    };

    reader.readAsArrayBuffer(uploadedFile);
  };

  const handleImport = async () => {
    const validRows = parsedRows.filter(r => r.isValid);
    if (validRows.length === 0) {
      toast({
        title: "No Valid Rows",
        description: "Please fix invalid rows or upload a valid Excel file.",
        variant: "destructive"
      });
      return;
    }

    setImporting(true);
    let successCount = 0;

    try {
      const now = new Date();
      for (const row of validRows) {
        const calc = calculatePricing(row.purchasePrice, row.sellingPrice);
        const initialBatch = {
          id: createBatchId(),
          batchNumber: row.batchNumber,
          expiryDate: row.expiryDate,
          quantity: row.stock,
          purchasePrice: row.purchasePrice,
          sellingPrice: row.sellingPrice,
          receivedAt: now.toISOString().split('T')[0],
        };

        const medRef = await addDoc(collection(db, COLLECTIONS.MEDICATIONS), {
          code: row.code,
          name: row.drugName,
          drugName: row.drugName,
          genericName: row.genericName,
          category: row.category,
          manufacturer: row.manufacturer,
          unit: row.unit,
          packSize: row.packSize,
          batchNumber: row.batchNumber,
          expiryDate: row.expiryDate,
          batches: [initialBatch],
          reorderLevel: row.reorderLevel,
          prescriptionRequired: row.prescriptionRequired,
          storageNotes: row.storageNotes,
          purchasePrice: row.purchasePrice,
          sellingPrice: row.sellingPrice,
          price: row.sellingPrice,
          profitPerUnit: calc.profitPerUnit ?? 0,
          interestPercent: calc.interestPercent ?? row.interestPercent,
          stock: row.stock,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await logActivity(
          'ADD_PRODUCT',
          `Imported medication "${row.drugName}" (Batch: ${row.batchNumber}, Exp: ${row.expiryDate}, Selling Price: Br ${row.sellingPrice.toFixed(2)}, Stock: ${row.stock})`,
          userProfile ? { uid: userProfile.uid, name: userProfile.name } : undefined,
          {
            productId: medRef.id,
            code: row.code,
            name: row.drugName,
            batchNumber: row.batchNumber,
            expiryDate: row.expiryDate,
            stock: row.stock,
            source: 'excel_import',
          }
        );

        successCount++;
      }

      toast({
        title: "Import Successful",
        description: `Successfully imported ${successCount} medication(s) into pharmacy inventory.`
      });

      onProductsImported();
      onClose();
    } catch (err) {
      console.error("Error importing medications:", err);
      toast({
        title: "Import Error",
        description: "An error occurred while saving imported medications.",
        variant: "destructive"
      });
    } finally {
      setImporting(false);
    }
  };

  const validCount = parsedRows.filter(r => r.isValid).length;
  const invalidCount = parsedRows.filter(r => !r.isValid).length;

  return (
    <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4">
      <div className="bg-white dark:bg-gray-800 rounded-lg p-6 w-full max-w-5xl max-h-[90vh] overflow-y-auto flex flex-col">
        <div className="flex justify-between items-center pb-4 border-b dark:border-gray-700">
          <div className="flex items-center space-x-2">
            <FileSpreadsheet className="text-teal-600" size={24} />
            <h2 className="text-xl font-bold text-gray-900 dark:text-white">Import Medications from Excel / CSV</h2>
          </div>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-700">
            <X size={24} />
          </button>
        </div>

        <div className="my-4 p-4 bg-emerald-50/70 dark:bg-emerald-950/30 rounded-lg border border-emerald-200 dark:border-emerald-800 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="font-semibold text-sm text-emerald-950 dark:text-emerald-200">1. Download Pharmacy Excel Template (.xlsx)</h3>
            <p className="text-xs text-emerald-700 dark:text-emerald-400">
              Includes Drug Name, Generic Name, Category, Batch Number, Expiry Date, Manufacturer, Unit, Pack Size, Reorder Level, and Rx flag.
            </p>
          </div>
          <button
            type="button"
            onClick={generateAndDownloadTemplate}
            className="flex items-center space-x-2 px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg shadow transition-colors flex-shrink-0"
          >
            <Download size={16} />
            <span>Download Excel Template (.xlsx)</span>
          </button>
        </div>

        <div className="mb-4">
          <label className="block text-sm font-semibold text-gray-700 dark:text-gray-300 mb-2">2. Upload Excel / CSV File</label>
          <input
            type="file"
            accept=".xlsx, .xls, .csv"
            onChange={handleFileUpload}
            className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-md file:border-0 file:text-sm file:font-semibold file:bg-teal-50 file:text-teal-700 hover:file:bg-teal-100 cursor-pointer"
          />
        </div>

        {parsedRows.length > 0 && (
          <div className="mb-4 p-3 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-between">
            <div className="flex items-center space-x-4 text-xs font-medium">
              <span className="text-blue-900">Total Rows: {parsedRows.length}</span>
              <span className="text-green-700 flex items-center"><CheckCircle size={14} className="mr-1" /> Valid: {validCount}</span>
              {invalidCount > 0 && (
                <span className="text-red-600 flex items-center"><AlertTriangle size={14} className="mr-1" /> Invalid: {invalidCount}</span>
              )}
            </div>
          </div>
        )}

        {parsedRows.length > 0 && (
          <div className="flex-1 overflow-x-auto border rounded-lg max-h-60 mb-4">
            <table className="w-full text-xs text-left text-gray-600">
              <thead className="bg-gray-100 sticky top-0 text-gray-700 font-semibold uppercase">
                <tr>
                  <th className="px-3 py-2 border-b">Status</th>
                  <th className="px-3 py-2 border-b">Code</th>
                  <th className="px-3 py-2 border-b">Drug Name</th>
                  <th className="px-3 py-2 border-b">Generic</th>
                  <th className="px-3 py-2 border-b">Batch #</th>
                  <th className="px-3 py-2 border-b">Expiry</th>
                  <th className="px-3 py-2 border-b">Selling Price</th>
                  <th className="px-3 py-2 border-b">Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200">
                {parsedRows.map((row, idx) => (
                  <tr key={idx} className={row.isValid ? "hover:bg-gray-50" : "bg-red-50"}>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {row.isValid ? (
                        <span className="px-2 py-0.5 rounded text-[10px] bg-green-100 text-green-800 font-medium">Valid</span>
                      ) : (
                        <span className="px-2 py-0.5 rounded text-[10px] bg-red-100 text-red-800 font-medium">{row.error}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-900">{row.code}</td>
                    <td className="px-3 py-2 font-medium text-gray-900">{row.drugName || "-"}</td>
                    <td className="px-3 py-2">{row.genericName || "-"}</td>
                    <td className="px-3 py-2 font-mono">{row.batchNumber || "-"}</td>
                    <td className="px-3 py-2">{row.expiryDate || "-"}</td>
                    <td className="px-3 py-2 font-medium text-gray-900">Br {row.sellingPrice.toFixed(2)}</td>
                    <td className="px-3 py-2">{row.stock}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex justify-end space-x-3 pt-3 border-t dark:border-gray-700">
          <button
            type="button"
            onClick={onClose}
            disabled={importing}
            className="px-4 py-2 text-sm text-gray-700 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleImport}
            disabled={importing || validCount === 0}
            className="px-5 py-2 text-sm bg-teal-600 text-white font-medium rounded-lg hover:bg-teal-700 disabled:bg-gray-300 disabled:cursor-not-allowed flex items-center space-x-2 transition-colors"
          >
            <Upload size={16} />
            <span>{importing ? "Importing Medications..." : `Import ${validCount} Medications`}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default ImportProductsModal;
