import React, { useEffect, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { formatRupees } from '../lib/types';

interface GroupDish {
  id: string;
  name: string;
  price_paise: number;
  veg_type: string;
  spice_level: number;
}

interface GroupOrderJoinViewProps {
  shareCode: string;
  onExit: () => void;
}

export function GroupOrderJoinView({ shareCode, onExit }: GroupOrderJoinViewProps) {
  const [group, setGroup] = useState<{
    share_code: string;
    host_name: string;
    city: string;
    diet_lock: string;
    allergens_lock: string[];
    contributors: Array<{ name: string; dish_name: string; price_paise: number; quantity: number }>;
  } | null>(null);
  const [dishes, setDishes] = useState<GroupDish[]>([]);
  const [friendName, setFriendName] = useState('Aarav');
  const [msg, setMsg] = useState('');

  const load = async () => {
    const res = await fetch(`/api/group/${encodeURIComponent(shareCode)}`);
    if (!res.ok) {
      setMsg('Group order link not found or expired.');
      return;
    }
    const data = await res.json();
    setGroup(data.group);
    setDishes(data.safe_dishes);
  };

  useEffect(() => {
    load();
  }, [shareCode]);

  const addItem = async (dishId: string, dishName: string) => {
    setMsg('');
    const res = await fetch(`/api/group/${encodeURIComponent(shareCode)}/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: friendName || 'Friend', dish_id: dishId, quantity: 1 }),
    });
    const data = await res.json();
    if (!res.ok) {
      setMsg(data.message || 'Could not add dish.');
      return;
    }
    setGroup(data.group);
    setMsg(`Added ${dishName} under ${friendName || 'Friend'}.`);
  };

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <button
        type="button"
        onClick={onExit}
        className="text-sm font-medium text-slate-600 hover:text-slate-900 inline-flex items-center gap-1.5"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Twiggy Genie</span>
      </button>

      {!group ? (
        <div className="p-6 bg-white border border-slate-200 rounded-xl text-sm text-slate-600">
          {msg || 'Loading shared group order...'}
        </div>
      ) : (
        <div className="space-y-6">
          <div className="p-6 bg-white border border-slate-200 rounded-xl space-y-3">
            <p className="text-xs font-medium text-orange-700">Shared Group Order · {group.share_code}</p>
            <h1 className="text-2xl font-bold text-slate-900">
              Add your dish to {group.host_name}&apos;s cart
            </h1>
            <p className="text-xs text-slate-600">
              Host safety lock enforced automatically: <strong className="capitalize">{group.diet_lock}</strong>
              {group.allergens_lock.length ? ` · no ${group.allergens_lock.join(', ')}` : ''} · {group.city}
            </p>
            <div className="pt-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Your Name</label>
              <input
                value={friendName}
                onChange={(e) => setFriendName(e.target.value)}
                className="w-full max-w-xs px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
            </div>
          </div>

          {msg && (
            <div className="px-4 py-2.5 text-sm bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-lg">
              {msg}
            </div>
          )}

          <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
            {dishes.map((d) => (
              <div key={d.id} className="p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-slate-900">{d.name}</p>
                  <p className="text-xs text-slate-500 tabular-nums">
                    {formatRupees(d.price_paise)} · {d.veg_type} · Spice {d.spice_level}/5
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => addItem(d.id, d.name)}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-orange-600 rounded-lg inline-flex items-center gap-1 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" /> Add
                </button>
              </div>
            ))}
          </div>

          {group.contributors.length > 0 && (
            <div className="p-5 bg-white border border-slate-200 rounded-xl space-y-2">
              <h2 className="text-sm font-semibold text-slate-900">Added by friends</h2>
              {group.contributors.map((c, i) => (
                <p key={i} className="text-xs text-slate-700 tabular-nums">
                  <strong>{c.name}</strong> added {c.quantity}× {c.dish_name} ({formatRupees(c.price_paise)})
                </p>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
