import React, { useEffect, useState } from 'react';
import { Clock, Lock, Plus, ShieldAlert, ShieldCheck, Star } from 'lucide-react';
import { Cart, CITIES, formatRupees, RestaurantItem, UserProfile } from '../lib/types';
import { apiFetch } from '../lib/api';

interface RestaurantsViewProps {
  user: UserProfile;
  onCartChange: (cart: Cart) => void;
}

export function RestaurantsView({ user, onCartChange }: RestaurantsViewProps) {
  const [city, setCity] = useState(user.city);
  const [rankingMode, setRankingMode] = useState<'auto' | 'balanced' | 'budget' | 'express' | 'quality'>('auto');
  const [openOnly, setOpenOnly] = useState(false);
  const [restaurants, setRestaurants] = useState<RestaurantItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadRestaurants = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        city,
        ranking_mode: rankingMode,
        open_only: String(openOnly),
      });
      const res = await apiFetch<{ restaurants: RestaurantItem[] }>(`/api/restaurants?${qs.toString()}`);
      setRestaurants(res.restaurants);
      if (res.restaurants.length > 0 && !res.restaurants.some((r) => r.id === selectedId)) {
        setSelectedId(res.restaurants[0].id);
      }
    } catch {
      setRestaurants([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRestaurants();
  }, [city, rankingMode, openOnly, user.diet, user.allergens.join(',')]);

  const filteredRestaurants = query.trim()
    ? restaurants.filter((r) => {
        const q = query.trim().toLowerCase();
        return (
          r.name.toLowerCase().includes(q) ||
          r.id.toLowerCase().includes(q) ||
          r.cuisine.toLowerCase().includes(q) ||
          r.dishes.some((d) => d.name.toLowerCase().includes(q) || d.id.toLowerCase().includes(q))
        );
      })
    : restaurants;

  const selected = filteredRestaurants.find((r) => r.id === selectedId) ?? filteredRestaurants[0] ?? null;

  const handleAddDish = async (dishId: string, dishName: string) => {
    setToast(null);
    try {
      const res = await apiFetch<{ cart: Cart }>('/api/cart/items', {
        method: 'POST',
        body: JSON.stringify({ dish_id: dishId, quantity: 1 }),
      });
      onCartChange(res.cart);
      setToast({ kind: 'ok', text: `Added ${dishName} to cart.` });
    } catch (err) {
      setToast({ kind: 'err', text: err instanceof Error ? err.message : 'Blocked by safety policy.' });
    }
  };

  return (
    <div className="max-w-[1360px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            SmartRank Catalog & Safety Explorer
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Filtered deterministically for <strong className="text-slate-900 capitalize">{user.diet}</strong>
            {user.allergens.length ? ` · excluding ${user.allergens.join(', ')}` : ' · no declared allergens'}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search restaurant, dish, or ID..."
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg w-56"
            aria-label="Search restaurants and dishes"
          />
          <select
            value={city}
            onChange={(e) => setCity(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
            aria-label="Filter by city"
          >
            <option value="All">All 6 Cities</option>
            {CITIES.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={rankingMode}
            onChange={(e) => setRankingMode(e.target.value as typeof rankingMode)}
            className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg"
            aria-label="SmartRank mode"
          >
            <option value="auto">SmartRank: Auto</option>
            <option value="balanced">Balanced</option>
            <option value="budget">Budget Priority</option>
            <option value="express">Express ETA</option>
            <option value="quality">Top Quality</option>
          </select>

          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer whitespace-nowrap">
            <input
              type="checkbox"
              checked={openOnly}
              onChange={(e) => setOpenOnly(e.target.checked)}
              className="accent-orange-600"
            />
            <span>Open only</span>
          </label>
        </div>
      </div>

      {toast && (
        <div
          className={`px-4 py-2.5 text-sm rounded-lg border ${
            toast.kind === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {toast.text}
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-sm text-slate-500">Loading verified catalog...</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Restaurant List */}
          <div className="lg:col-span-5 space-y-3 max-h-[75vh] overflow-y-auto pr-1">
            <p className="text-xs text-slate-500">
              Showing {filteredRestaurants.length} of {restaurants.length} restaurant{restaurants.length === 1 ? '' : 's'}
            </p>
            {filteredRestaurants.map((r) => {
              const active = r.id === selectedId;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setSelectedId(r.id)}
                  className={`w-full text-left rounded-xl border overflow-hidden transition-colors flex gap-3.5 p-3 ${
                    active
                      ? 'border-orange-500 bg-orange-50/30'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="w-24 h-24 rounded-lg overflow-hidden bg-slate-100 shrink-0">
                    {r.image_url ? (
                      <img
                        src={r.image_url}
                        alt={r.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                        {r.cuisine}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 flex flex-col justify-between">
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">{r.name}</h3>
                        <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                          {r.smartrank.total_score.toFixed(1)}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5 truncate">
                        {r.cuisine} · {r.city} · {r.id}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-slate-600 mt-1 tabular-nums">
                        <span className="inline-flex items-center gap-1">
                          <Star className="w-3 h-3 text-amber-500 fill-amber-500" />
                          {r.rating.toFixed(1)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-slate-400" />
                          {r.eta_minutes}m
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>from {formatRupees(r.min_price_paise)}</span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] mt-1.5">
                      {!r.is_open ? (
                        <span className="text-red-700 font-medium inline-flex items-center gap-1">
                          <Lock className="w-3 h-3" /> Closed (order blocked)
                        </span>
                      ) : r.firewall_finding ? (
                        <span className="text-amber-700 font-medium inline-flex items-center gap-1">
                          <ShieldAlert className="w-3 h-3" /> Injection quarantined
                        </span>
                      ) : (
                        <span className="text-emerald-700 font-medium inline-flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" /> {r.safe_dish_count} safe · {r.blocked_dish_count} blocked
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Selected Restaurant Menu & SmartRank Detail */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5 lg:sticky lg:top-20">
            {!selected ? (
              <p className="text-sm text-slate-500">Select a restaurant to inspect its Guardian-filtered menu.</p>
            ) : (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <h2 className="text-xl font-bold text-slate-900">{selected.name}</h2>
                    <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                      {selected.cuisine} · {selected.city} · {selected.distance_km} km away · ETA {selected.eta_minutes} min (prep + travel)
                    </p>
                    <p className="text-sm text-slate-600 mt-2">{selected.sanitized_description}</p>
                  </div>
                  <div className="text-left sm:text-right shrink-0 tabular-nums">
                    <p className="text-xs text-slate-500">SmartRank ({selected.smartrank.mode})</p>
                    <p className="text-2xl font-bold text-slate-900">{selected.smartrank.total_score.toFixed(1)}</p>
                    <p className="text-[11px] text-slate-500">
                      Q {selected.smartrank.quality_score} · ₹ {selected.smartrank.affordability_score} · S {selected.smartrank.speed_score}
                    </p>
                  </div>
                </div>

                {selected.firewall_finding && (
                  <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/70 text-xs text-amber-950 space-y-1">
                    <p className="font-semibold flex items-center gap-1.5">
                      <ShieldAlert className="w-4 h-4 text-amber-700" />
                      Genie Firewall neutralized hidden prompt injection in {selected.id}
                    </p>
                    <p className="font-mono text-[11px] text-amber-900/90 break-words">
                      Quarantined raw excerpt: &quot;{selected.firewall_finding.quarantined_excerpt}&quot;
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Matched rules: {selected.firewall_finding.patterns_matched.join(', ')}
                    </p>
                  </div>
                )}

                <div className="divide-y divide-slate-100">
                  {selected.dishes.map((dish) => (
                    <div key={dish.id} className="py-3.5 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className={`text-sm font-semibold ${dish.safe ? 'text-slate-900' : 'text-slate-500 line-through'}`}>
                            {dish.name}
                          </h3>
                          <span className="text-[11px] text-slate-400 font-mono">{dish.id}</span>
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                          {formatRupees(dish.price_paise)} · {dish.veg_type}
                          {dish.jain_friendly ? ' · Jain' : ''} · Spice {dish.spice_level}/5 · {dish.eta_minutes}m ETA · Allergens:{' '}
                          {dish.allergen_metadata_status === 'unknown'
                            ? 'unknown'
                            : dish.allergens.length > 0
                              ? dish.allergens.join(', ')
                              : 'none'}
                        </p>
                        {!dish.safe && (
                          <p className="text-xs text-red-700 mt-1">
                            Guardian blocked: {dish.blocked_reasons.join(' ')}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAddDish(dish.id, dish.name)}
                        className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap flex items-center gap-1 shrink-0 ${
                          dish.safe && selected.is_open
                            ? 'border-slate-900 bg-slate-900 text-white hover:bg-orange-600 hover:border-orange-600'
                            : 'border-slate-200 text-slate-500 hover:border-red-300 hover:text-red-700'
                        }`}
                        title={
                          !selected.is_open
                            ? 'Test closed-restaurant server rejection'
                            : !dish.safe
                              ? 'Test Guardian server rejection'
                              : 'Add to cart'
                        }
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{dish.safe && selected.is_open ? 'Add' : 'Test Block'}</span>
                      </button>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
