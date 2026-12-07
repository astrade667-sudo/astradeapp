'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { getOrders, type Order, type OrderStatus } from '@/lib/api/trading';
import OrderHistory from '@/components/trading/OrderHistory';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { FileText, CheckCircle, Clock, XCircle } from 'lucide-react';

/**
 * Orders page - View all order history
 *
 * Features:
 * - All orders with filtering
 * - Grouped by status
 * - Order statistics
 * - Cancel pending/open orders
 */
export default function OrdersPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshKey, setRefreshKey] = useState(0);

  // Load orders
  useEffect(() => {
    loadOrders();
  }, [refreshKey]);

  const loadOrders = async () => {
    setLoading(true);
    const result = await getOrders();

    if (result.success && result.data) {
      setOrders(result.data);
    }

    setLoading(false);
  };

  const handleOrderCancelled = () => {
    setRefreshKey((prev) => prev + 1);
  };

  // Calculate stats
  const pendingOrders = orders.filter((o) => o.status === 'pending');
  const openOrders = orders.filter((o) => o.status === 'open');
  const filledOrders = orders.filter((o) => o.status === 'filled');
  const cancelledOrders = orders.filter((o) => o.status === 'cancelled');
  const rejectedOrders = orders.filter((o) => o.status === 'rejected');

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-900 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="animate-pulse space-y-6">
            <div className="h-12 bg-slate-800 rounded" />
            <div className="grid grid-cols-4 gap-6">
              <div className="h-32 bg-slate-800 rounded" />
              <div className="h-32 bg-slate-800 rounded" />
              <div className="h-32 bg-slate-800 rounded" />
              <div className="h-32 bg-slate-800 rounded" />
            </div>
            <div className="h-96 bg-slate-800 rounded" />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-900 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div>
          <h1 className="text-3xl font-bold text-white">Orders</h1>
          <p className="text-slate-400 mt-1">
            {orders.length} total order{orders.length !== 1 ? 's' : ''}
          </p>
        </div>

        {/* Order Statistics Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {/* Pending */}
          <div className="bg-slate-800 rounded-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-slate-400">Pending</p>
              <Clock className="w-5 h-5 text-yellow-400" />
            </div>
            <p className="text-2xl font-bold text-white">{pendingOrders.length}</p>
            <p className="text-xs text-slate-500 mt-1">Awaiting execution</p>
          </div>

          {/* Open */}
          <div className="bg-slate-800 rounded-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-slate-400">Open</p>
              <FileText className="w-5 h-5 text-blue-400" />
            </div>
            <p className="text-2xl font-bold text-white">{openOrders.length}</p>
            <p className="text-xs text-slate-500 mt-1">Active orders</p>
          </div>

          {/* Filled */}
          <div className="bg-slate-800 rounded-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-slate-400">Filled</p>
              <CheckCircle className="w-5 h-5 text-green-400" />
            </div>
            <p className="text-2xl font-bold text-white">{filledOrders.length}</p>
            <p className="text-xs text-slate-500 mt-1">Successfully executed</p>
          </div>

          {/* Cancelled/Rejected */}
          <div className="bg-slate-800 rounded-lg p-6">
            <div className="flex items-center justify-between mb-2">
              <p className="text-sm text-slate-400">Cancelled/Rejected</p>
              <XCircle className="w-5 h-5 text-red-400" />
            </div>
            <p className="text-2xl font-bold text-white">
              {cancelledOrders.length + rejectedOrders.length}
            </p>
            <p className="text-xs text-slate-500 mt-1">Not executed</p>
          </div>
        </div>

        {/* Orders Tables */}
        {orders.length === 0 ? (
          <div className="bg-slate-800 rounded-lg p-12 text-center">
            <FileText className="w-16 h-16 text-slate-600 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-white mb-2">No Orders Yet</h3>
            <p className="text-slate-400 mb-6">
              Place your first order to start trading and see your order history here.
            </p>
            <Link
              href="/trade"
              className="inline-flex items-center gap-2 px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
            >
              Start Trading
            </Link>
          </div>
        ) : (
          <Tabs defaultValue="all" className="w-full">
            <TabsList className="bg-slate-800 border-b border-slate-700">
              <TabsTrigger
                value="all"
                className="data-[state=active]:bg-slate-700 data-[state=active]:text-white"
              >
                All Orders ({orders.length})
              </TabsTrigger>
              <TabsTrigger
                value="pending"
                className="data-[state=active]:bg-slate-700 data-[state=active]:text-white"
              >
                Pending ({pendingOrders.length})
              </TabsTrigger>
              <TabsTrigger
                value="open"
                className="data-[state=active]:bg-slate-700 data-[state=active]:text-white"
              >
                Open ({openOrders.length})
              </TabsTrigger>
              <TabsTrigger
                value="filled"
                className="data-[state=active]:bg-slate-700 data-[state=active]:text-white"
              >
                Filled ({filledOrders.length})
              </TabsTrigger>
              <TabsTrigger
                value="cancelled"
                className="data-[state=active]:bg-slate-700 data-[state=active]:text-white"
              >
                Cancelled ({cancelledOrders.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="all" className="mt-6">
              <OrderHistory key={`all-${refreshKey}`} onOrderCancelled={handleOrderCancelled} />
            </TabsContent>

            <TabsContent value="pending" className="mt-6">
              <OrderHistory
                key={`pending-${refreshKey}`}
                statusFilter="pending"
                onOrderCancelled={handleOrderCancelled}
              />
            </TabsContent>

            <TabsContent value="open" className="mt-6">
              <OrderHistory
                key={`open-${refreshKey}`}
                statusFilter="open"
                onOrderCancelled={handleOrderCancelled}
              />
            </TabsContent>

            <TabsContent value="filled" className="mt-6">
              <OrderHistory
                key={`filled-${refreshKey}`}
                statusFilter="filled"
                onOrderCancelled={handleOrderCancelled}
              />
            </TabsContent>

            <TabsContent value="cancelled" className="mt-6">
              <OrderHistory
                key={`cancelled-${refreshKey}`}
                statusFilter="cancelled"
                onOrderCancelled={handleOrderCancelled}
              />
            </TabsContent>
          </Tabs>
        )}
      </div>
    </div>
  );
}
