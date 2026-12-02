import React, { useState } from 'react';
import ReportGenerator from '../components/ReportGenerator';
import ReturnsReport from './ReturnsReport';
import ExpiringSoonReport from '../components/ExpiringSoonReport';
import { FileText, RotateCcw, Clock } from 'lucide-react';

const Reports: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'sales' | 'expiring' | 'returns'>('sales');

  return (
    <div className="space-y-6">
      {/* Tab Switcher */}
      <div className="flex flex-wrap border-b border-gray-200 dark:border-gray-700">
        <button
          onClick={() => setActiveTab('sales')}
          className={`flex items-center px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === 'sales'
              ? 'border-teal-600 text-teal-600 dark:text-teal-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 hover:border-gray-300'
          }`}
        >
          <FileText size={16} className="mr-2" />
          Dispensing &amp; Sales Reports
        </button>
        <button
          onClick={() => setActiveTab('expiring')}
          className={`flex items-center px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === 'expiring'
              ? 'border-teal-600 text-teal-600 dark:text-teal-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 hover:border-gray-300'
          }`}
        >
          <Clock size={16} className="mr-2" />
          Expiring Soon &amp; Low-Stock
        </button>
        <button
          onClick={() => setActiveTab('returns')}
          className={`flex items-center px-4 py-2.5 text-sm font-semibold border-b-2 transition-colors ${
            activeTab === 'returns'
              ? 'border-teal-600 text-teal-600 dark:text-teal-400'
              : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 hover:border-gray-300'
          }`}
        >
          <RotateCcw size={16} className="mr-2" />
          Returns &amp; Refunds Report
        </button>
      </div>

      {/* Tab Content */}
      {activeTab === 'sales' ? (
        <div className="space-y-8">
          <ReportGenerator />
        </div>
      ) : activeTab === 'expiring' ? (
        <ExpiringSoonReport />
      ) : (
        <ReturnsReport />
      )}
    </div>
  );
};

export default Reports;
