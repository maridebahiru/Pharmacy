
import React from 'react';
import ProductTable from '../components/ProductTable';

const Products = () => {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Medication &amp; Batch Management</h1>
        <p className="text-gray-600 dark:text-gray-300 mt-1">Manage medications, dosage categories, batches, expiry dates, and reorder levels.</p>
      </div>
      
      <ProductTable />
    </div>
  );
};

export default Products;
