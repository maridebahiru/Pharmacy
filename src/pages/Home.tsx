
import React from 'react';
import QuickSale from '../components/QuickSale';

const Home = () => {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Quick Dispense POS</h1>
        <p className="text-gray-600 dark:text-gray-300 mt-1">Search medications and dispense from earliest-expiring valid batches (FEFO).</p>
      </div>
      
      <QuickSale />
    </div>
  );
};

export default Home;
