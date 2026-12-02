
import React from 'react';
import DashboardStats from '../components/DashboardStats';
import ProductTable from '../components/ProductTable';
import SalesInterface from '../components/SalesInterface';

const Dashboard = () => {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">Pharmacy Dashboard</h1>
        <p className="text-gray-600 dark:text-gray-300 mt-1">Welcome back! Monitor dispensing, expiry alerts, and low-stock levels.</p>
      </div>
      
      <DashboardStats />
      
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div>
          <SalesInterface />
        </div>
        <div>
          <ProductTable />
        </div>
      </div>
    </div>
  );
};

export default Dashboard;
