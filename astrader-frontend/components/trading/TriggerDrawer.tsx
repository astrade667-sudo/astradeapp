'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { X, Plus, Pencil, Trash2, Shield, Target, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  type Position,
  type TriggerOrder,
  type TriggerType,
  getTriggersForPosition,
  getTriggerHistory,
  createTrigger,
  createOCOTrigger,
  modifyTrigger,
  cancelTrigger,
  formatCurrency,
} from '@/lib/api/trading';
import { useMarketData } from '@/hooks/useWebSocket';

interface TriggerDrawerProps {
  position: Position | null;
  open: boolean;
  onClose: () => void;
  onTriggerChange?: () => void;
}

export function TriggerDrawer({ position, open, onClose, onTriggerChange }: TriggerDrawerProps) {
  // Keep a snapshot of position so it's readable during exit animation
  const positionRef = useRef<Position | null>(null);
  if (position) positionRef.current = position;
  const displayPosition = position || positionRef.current;

  const [activeTriggers, setActiveTriggers] = useState<TriggerOrder[]>([]);
  const [historyTriggers, setHistoryTriggers] = useState<TriggerOrder[]>([]);
  const [loading, setLoading] = useState(false);

  // Form state
  const [triggerType, setTriggerType] = useState<TriggerType>('STOP_LOSS');
  const [triggerPrice, setTriggerPrice] = useState<string>('');
  const [triggerQty, setTriggerQty] = useState<number>(1);
  const [isOCO, setIsOCO] = useState(false);
  const [ocoPrice, setOcoPrice] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);

  // Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editPrice, setEditPrice] = useState<string>('');
  const [editQty, setEditQty] = useState<number>(0);

  const symbolKey = displayPosition?.exchange ? `${displayPosition.exchange}:${displayPosition.symbol}` : displayPosition?.symbol || '';
  const marketData = useMarketData(symbolKey);
  const currentPrice = marketData?.ltp || displayPosition?.current_price || 0;

  const activeQty = activeTriggers.reduce((sum, t) => sum + t.quantity, 0);
  const availableQty = (displayPosition?.quantity || 0) - activeQty;

  const loadTriggers = useCallback(async () => {
    if (!displayPosition) return;
    setLoading(true);
    try {
      const [activeRes, historyRes] = await Promise.all([
        getTriggersForPosition(displayPosition.position_id),
        getTriggerHistory(1, 10, undefined, displayPosition.symbol),
      ]);
      if (activeRes.success) setActiveTriggers(activeRes.data || []);
      if (historyRes.success) setHistoryTriggers(historyRes.data?.triggers || []);
    } catch {
      toast.error('Failed to load triggers');
    } finally {
      setLoading(false);
    }
  }, [displayPosition]);

  useEffect(() => {
    if (open && displayPosition) loadTriggers();
  }, [open, displayPosition, loadTriggers]);

  // Group triggers by OCO group
  const ocoGroups: Map<string, TriggerOrder[]> = new Map();
  const standalone: TriggerOrder[] = [];
  for (const t of activeTriggers) {
    if (t.oco_group_id) {
      const group = ocoGroups.get(t.oco_group_id) || [];
      group.push(t);
      ocoGroups.set(t.oco_group_id, group);
    } else {
      standalone.push(t);
    }
  }

  const handleCreate = async () => {
    if (!displayPosition) return;
    setSubmitting(true);
    try {
      if (isOCO) {
        const slPrice = triggerType === 'STOP_LOSS' ? parseFloat(triggerPrice) : parseFloat(ocoPrice);
        const tpPrice = triggerType === 'TAKE_PROFIT' ? parseFloat(triggerPrice) : parseFloat(ocoPrice);
        const res = await createOCOTrigger({
          position_id: displayPosition.position_id,
          triggers: [
            { type: 'STOP_LOSS', trigger_price: slPrice, quantity: triggerQty },
            { type: 'TAKE_PROFIT', trigger_price: tpPrice, quantity: triggerQty },
          ],
        });
        if (res.success) {
          toast.success('OCO trigger pair created');
          resetForm();
          loadTriggers();
          onTriggerChange?.();
        } else {
          toast.error(res.error || 'Failed to create triggers');
        }
      } else {
        const res = await createTrigger({
          position_id: displayPosition.position_id,
          type: triggerType,
          trigger_price: parseFloat(triggerPrice),
          quantity: triggerQty,
        });
        if (res.success) {
          toast.success('Trigger created');
          resetForm();
          loadTriggers();
          onTriggerChange?.();
        } else {
          toast.error(res.error || 'Failed to create trigger');
        }
      }
    } catch {
      toast.error('Failed to create trigger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = async (triggerId: string) => {
    try {
      const res = await cancelTrigger(triggerId);
      if (res.success) {
        toast.success('Trigger cancelled');
        loadTriggers();
        onTriggerChange?.();
      } else {
        toast.error(res.error || 'Failed to cancel');
      }
    } catch {
      toast.error('Failed to cancel trigger');
    }
  };

  const handleEdit = async (triggerId: string) => {
    try {
      const updates: { trigger_price?: number; quantity?: number } = {};
      if (editPrice) updates.trigger_price = parseFloat(editPrice);
      if (editQty > 0) updates.quantity = editQty;

      const res = await modifyTrigger(triggerId, updates);
      if (res.success) {
        toast.success('Trigger updated');
        setEditingId(null);
        loadTriggers();
        onTriggerChange?.();
      } else {
        toast.error(res.error || 'Failed to update');
      }
    } catch {
      toast.error('Failed to update trigger');
    }
  };

  const resetForm = () => {
    setTriggerPrice('');
    setTriggerQty(1);
    setIsOCO(false);
    setOcoPrice('');
  };

  // Animation state: mount first, then animate in
  const [mounted, setMounted] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open && displayPosition) {
      setMounted(true);
      // Trigger animation on next frame
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
    } else {
      setVisible(false);
      const timer = setTimeout(() => {
        setMounted(false);
        positionRef.current = null;
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [open, displayPosition]);

  if (!mounted || !displayPosition) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        className={`absolute inset-0 bg-black/50 transition-opacity duration-300 ${visible ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />

      {/* Drawer */}
      <div className={`relative w-full max-w-md bg-gray-900 border-l border-gray-700 overflow-y-auto transition-transform duration-300 ease-out ${visible ? 'translate-x-0' : 'translate-x-full'}`}>
        {/* Header */}
        <div className="sticky top-0 bg-gray-900 border-b border-gray-700 p-4 z-10">
          <div className="flex items-center justify-between mb-2">
            <h2 className="text-lg font-semibold text-gray-100">
              {displayPosition.symbol}
              <span className="text-sm text-gray-400 ml-2">{displayPosition.exchange}</span>
            </h2>
            <button onClick={onClose} className="text-gray-400 hover:text-gray-200">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="flex items-center gap-4 text-sm">
            <span className={displayPosition.side === 'LONG' ? 'text-teal-400' : 'text-red-400'}>
              {displayPosition.side}
            </span>
            <span className="text-gray-300">{displayPosition.quantity} lots @ {formatCurrency(displayPosition.avg_price, 2)}</span>
            <span className="text-gray-400">LTP: {formatCurrency(currentPrice, 2)}</span>
            <span className={displayPosition.pnl >= 0 ? 'text-teal-400' : 'text-red-400'}>
              {displayPosition.pnl >= 0 ? '+' : ''}{formatCurrency(displayPosition.pnl, 2)}
            </span>
          </div>
        </div>

        <div className="p-4 space-y-6">
          {/* Active Triggers */}
          <div>
            <h3 className="text-sm font-medium text-gray-300 mb-3">Active Triggers</h3>

            {loading ? (
              <div className="space-y-2">
                {[1, 2].map(i => <div key={i} className="h-16 bg-gray-800 rounded animate-pulse" />)}
              </div>
            ) : activeTriggers.length === 0 ? (
              <p className="text-sm text-gray-500">No active triggers</p>
            ) : (
              <div className="space-y-3">
                {/* OCO Groups */}
                {Array.from(ocoGroups.entries()).map(([groupId, triggers]) => (
                  <div key={groupId} className="border border-blue-500/30 rounded-lg p-3 bg-blue-500/5">
                    <div className="flex items-center gap-2 mb-2">
                      <Link2 className="w-3 h-3 text-blue-400" />
                      <span className="text-xs text-blue-400 font-medium">OCO Pair</span>
                    </div>
                    {triggers.map(t => (
                      <TriggerRow
                        key={t.id}
                        trigger={t}
                        editing={editingId === t.id}
                        editPrice={editPrice}
                        editQty={editQty}
                        onStartEdit={() => { setEditingId(t.id); setEditPrice(String(t.trigger_price)); setEditQty(t.quantity); }}
                        onCancelEdit={() => setEditingId(null)}
                        onSaveEdit={() => handleEdit(t.id)}
                        onCancel={() => handleCancel(t.id)}
                        onEditPriceChange={setEditPrice}
                        onEditQtyChange={setEditQty}
                      />
                    ))}
                  </div>
                ))}

                {/* Standalone */}
                {standalone.map(t => (
                  <div key={t.id} className="border border-gray-700 rounded-lg p-3">
                    <TriggerRow
                      trigger={t}
                      editing={editingId === t.id}
                      editPrice={editPrice}
                      editQty={editQty}
                      onStartEdit={() => { setEditingId(t.id); setEditPrice(String(t.trigger_price)); setEditQty(t.quantity); }}
                      onCancelEdit={() => setEditingId(null)}
                      onSaveEdit={() => handleEdit(t.id)}
                      onCancel={() => handleCancel(t.id)}
                      onEditPriceChange={setEditPrice}
                      onEditQtyChange={setEditQty}
                    />
                  </div>
                ))}
              </div>
            )}

            {/* Available indicator */}
            <div className="mt-3 text-xs text-gray-400">
              Available: <span className={availableQty > 0 ? 'text-yellow-400' : 'text-gray-500'}>{availableQty} lots</span> (no trigger set)
            </div>
          </div>

          {/* Add New Trigger */}
          {availableQty > 0 && (
            <div className="border border-gray-700 rounded-lg p-4">
              <h3 className="text-sm font-medium text-gray-300 mb-3 flex items-center gap-2">
                <Plus className="w-4 h-4" />
                Add New Trigger
              </h3>

              <div className="space-y-3">
                {/* Type selector */}
                <div className="flex gap-2">
                  <button
                    onClick={() => setTriggerType('STOP_LOSS')}
                    className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                      triggerType === 'STOP_LOSS'
                        ? 'bg-red-500/20 text-red-400 border border-red-500/40'
                        : 'bg-gray-800 text-gray-400 border border-gray-700'
                    }`}
                  >
                    <Shield className="w-3 h-3 inline mr-1" />
                    Stop Loss
                  </button>
                  <button
                    onClick={() => setTriggerType('TAKE_PROFIT')}
                    className={`flex-1 py-2 px-3 rounded text-sm font-medium transition-colors ${
                      triggerType === 'TAKE_PROFIT'
                        ? 'bg-teal-500/20 text-teal-400 border border-teal-500/40'
                        : 'bg-gray-800 text-gray-400 border border-gray-700'
                    }`}
                  >
                    <Target className="w-3 h-3 inline mr-1" />
                    Take Profit
                  </button>
                </div>

                {/* Price */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">
                    {triggerType === 'STOP_LOSS' ? 'SL' : 'TP'} Price
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={triggerPrice}
                    onChange={(e) => setTriggerPrice(e.target.value)}
                    placeholder={`${triggerType === 'STOP_LOSS' ? 'Below' : 'Above'} ${formatCurrency(currentPrice, 2)}`}
                    className="w-full bg-gray-800 border border-gray-600 text-white text-sm rounded px-3 py-2 focus:border-yellow-400 focus:outline-none"
                  />
                </div>

                {/* Quantity */}
                <div>
                  <label className="text-xs text-gray-400 mb-1 block">
                    Quantity ({triggerQty} / {availableQty} available)
                  </label>
                  <input
                    type="range"
                    min={1}
                    max={availableQty}
                    value={triggerQty}
                    onChange={(e) => setTriggerQty(parseInt(e.target.value))}
                    className="w-full accent-yellow-400"
                  />
                  <div className="flex justify-between text-xs text-gray-500 mt-1">
                    <span>1</span>
                    <span>{availableQty}</span>
                  </div>
                </div>

                {/* OCO checkbox */}
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={isOCO}
                    onChange={(e) => setIsOCO(e.target.checked)}
                    className="accent-yellow-400"
                  />
                  <span className="text-sm text-gray-300">Create as OCO pair</span>
                  <Link2 className="w-3 h-3 text-blue-400" />
                </label>

                {/* OCO counterpart price */}
                {isOCO && (
                  <div>
                    <label className="text-xs text-gray-400 mb-1 block">
                      {triggerType === 'STOP_LOSS' ? 'TP' : 'SL'} Price (OCO pair)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      value={ocoPrice}
                      onChange={(e) => setOcoPrice(e.target.value)}
                      placeholder={`${triggerType === 'STOP_LOSS' ? 'Above' : 'Below'} ${formatCurrency(currentPrice, 2)}`}
                      className="w-full bg-gray-800 border border-gray-600 text-white text-sm rounded px-3 py-2 focus:border-yellow-400 focus:outline-none"
                    />
                  </div>
                )}

                <Button
                  onClick={handleCreate}
                  disabled={submitting || !triggerPrice || (isOCO && !ocoPrice)}
                  className="w-full bg-yellow-400 text-gray-900 hover:bg-yellow-500 disabled:opacity-50"
                >
                  {submitting ? 'Creating...' : isOCO ? 'Create OCO Pair' : 'Create Trigger'}
                </Button>
              </div>
            </div>
          )}

          {/* Recent History */}
          {historyTriggers.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-gray-300 mb-3">Recent History</h3>
              <div className="space-y-2">
                {historyTriggers.map(t => (
                  <div key={t.id} className="flex items-center justify-between text-xs py-2 border-b border-gray-800">
                    <div className="flex items-center gap-2">
                      <span className={t.type === 'STOP_LOSS' ? 'text-red-400' : 'text-teal-400'}>
                        {t.type === 'STOP_LOSS' ? 'SL' : 'TP'}
                      </span>
                      <span className="text-gray-300">{t.quantity} lot{t.quantity !== 1 ? 's' : ''} @ {formatCurrency(t.trigger_price, 2)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={
                        t.status === 'TRIGGERED' ? 'text-teal-400' :
                        t.status === 'CANCELLED' ? 'text-gray-500' :
                        'text-red-400'
                      }>
                        {t.status}
                      </span>
                      {t.cancel_reason && (
                        <span className="text-gray-600">({t.cancel_reason.replace(/_/g, ' ').toLowerCase()})</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// --- Sub-component for a single trigger row ---

function TriggerRow({
  trigger,
  editing,
  editPrice,
  editQty,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCancel,
  onEditPriceChange,
  onEditQtyChange,
}: {
  trigger: TriggerOrder;
  editing: boolean;
  editPrice: string;
  editQty: number;
  onStartEdit: () => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onCancel: () => void;
  onEditPriceChange: (v: string) => void;
  onEditQtyChange: (v: number) => void;
}) {
  const isSL = trigger.type === 'STOP_LOSS';

  if (editing) {
    return (
      <div className="flex items-center gap-2 py-1">
        <span className={`text-xs font-medium ${isSL ? 'text-red-400' : 'text-teal-400'}`}>
          {isSL ? 'SL' : 'TP'}
        </span>
        <input
          type="number"
          step="0.01"
          value={editPrice}
          onChange={(e) => onEditPriceChange(e.target.value)}
          className="w-24 bg-gray-800 border border-gray-600 text-white text-xs rounded px-2 py-1"
        />
        <input
          type="number"
          value={editQty}
          onChange={(e) => onEditQtyChange(parseInt(e.target.value) || 0)}
          className="w-14 bg-gray-800 border border-gray-600 text-white text-xs rounded px-2 py-1"
          min={1}
        />
        <span className="text-xs text-gray-500">lots</span>
        <button onClick={onSaveEdit} className="text-teal-400 hover:text-teal-300 text-xs">Save</button>
        <button onClick={onCancelEdit} className="text-gray-400 hover:text-gray-300 text-xs">Cancel</button>
      </div>
    );
  }

  return (
    <div className="flex items-center justify-between py-1">
      <div className="flex items-center gap-2">
        <span className={`text-xs font-medium ${isSL ? 'text-red-400' : 'text-teal-400'}`}>
          {isSL ? 'SL' : 'TP'}
        </span>
        <span className="text-sm text-gray-200">
          {trigger.quantity} lot{trigger.quantity !== 1 ? 's' : ''} @ {formatCurrency(trigger.trigger_price, 2)}
        </span>
      </div>
      <div className="flex items-center gap-1">
        <button onClick={onStartEdit} className="p-1 text-gray-400 hover:text-yellow-400">
          <Pencil className="w-3 h-3" />
        </button>
        <button onClick={onCancel} className="p-1 text-gray-400 hover:text-red-400">
          <Trash2 className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}
