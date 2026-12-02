import React, { useEffect, useState } from 'react';
import { TrendingUp, Package, AlertTriangle, Clock } from 'lucide-react';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { COLLECTIONS } from '../lib/collections';
import { useCurrency } from '../contexts/CurrencyContext';
import { Medication, getMedicationDisplayStatus } from '../lib/pharmacyUtils';

const DashboardStats = () => {
  const { formatCurrency } = useCurrency();
  const [stats, setStats] = useState({
    totalRevenue: 0,
    medicationsDispensed: 0,
    expiringSoonOrExpired: 0,
    lowStockCount: 0,
  });

  useEffect(() => {
    const fetchStats = async () => {
      try {
        const [productsSnapshot, salesSnapshot] = await Promise.all([
          getDocs(collection(db, COLLECTIONS.MEDICATIONS)),
          getDocs(collection(db, COLLECTIONS.SALES)),
        ]);

        const medications = productsSnapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        })) as Medication[];

        const sales = salesSnapshot.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }))
          .filter((sale: any) => !sale.isDeleted);

        const totalRevenue = sales.reduce((sum, sale: any) => {
          const saleTotal =
            sale.adjustedTotal !== undefined
              ? sale.adjustedTotal
              : sale.refundAmount
              ? Math.max(0, (sale.totalPrice || 0) - sale.refundAmount)
              : sale.totalPrice || sale.total || 0;
          return sum + (typeof saleTotal === 'number' ? saleTotal : 0);
        }, 0);

        const medicationsDispensed = sales.reduce((sum, sale: any) => {
          const saleQuantity = Math.max(0, (sale.quantity || 1) - (sale.returnedQty || 0));
          return sum + (typeof saleQuantity === 'number' ? saleQuantity : 0);
        }, 0);

        let expiringSoonOrExpired = 0;
        let lowStockCount = 0;

        medications.forEach((med) => {
          const status = getMedicationDisplayStatus(med);
          if (status.expiredStock > 0 || status.expiringSoonStock > 0) {
            expiringSoonOrExpired++;
          }
          if (status.isLowStock || status.isOutOfStock) {
            lowStockCount++;
          }
        });

        setStats({
          totalRevenue,
          medicationsDispensed,
          expiringSoonOrExpired,
          lowStockCount,
        });
      } catch (error) {
        console.error('Error fetching dashboard stats:', error);
      }
    };

    fetchStats();
  }, []);

  const statsData = [
    {
      title: 'Total Revenue',
      value: formatCurrency(stats.totalRevenue),
      subtitle: 'Net dispensing revenue (ETB)',
      icon: TrendingUp,
      color: 'bg-emerald-600',
    },
    {
      title: 'Units Dispensed',
      value: stats.medicationsDispensed.toLocaleString(),
      subtitle: 'Total active medication units sold',
      icon: Package,
      color: 'bg-teal-600',
    },
    {
      title: 'Expiry Alerts (≤90d)',
      value: stats.expiringSoonOrExpired.toString(),
      subtitle: 'Expired or expiring within 90 days',
      icon: Clock,
      color: 'bg-amber-600',
    },
    {
      title: 'Low-Stock Alerts',
      value: stats.lowStockCount.toString(),
      subtitle: 'At or below reorder level',
      icon: AlertTriangle,
      color: 'bg-rose-600',
    },
  ];

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
      {statsData.map((stat, index) => (
        <div key={index} className="bg-white dark:bg-gray-800 p-6 rounded-lg shadow-sm border dark:border-gray-700">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium text-gray-600 dark:text-gray-300">{stat.title}</p>
              <p className="text-2xl font-bold text-gray-900 dark:text-white mt-1">{stat.value}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{stat.subtitle}</p>
            </div>
            <div className={`${stat.color} p-3 rounded-lg`}>
              <stat.icon className="text-white" size={24} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};

export default DashboardStats;
