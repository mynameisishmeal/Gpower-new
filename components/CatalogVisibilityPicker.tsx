'use client';

import { useMemo, useState } from 'react';
import { EyeOff, Search, RotateCcw, Tag, Package, Layers } from 'lucide-react';
import { ICatalogRestrictions } from '@/types';

export interface VisibilityCatalogItem {
  id: string;
  name: string;
  saleType: 'Cartons' | 'Kilos';
  category: string;
}

interface CatalogVisibilityPickerProps {
  value: Required<ICatalogRestrictions>;
  onChange: (next: Required<ICatalogRestrictions>) => void;
  items: VisibilityCatalogItem[];
  categories: string[];
  targetLabel: string;
  compact?: boolean;
}

export function countRestrictionRules(r?: ICatalogRestrictions | null): number {
  if (!r) return 0;
  return (
    (r.hiddenSaleTypes?.length || 0) +
    (r.hiddenCategories?.length || 0) +
    (r.hiddenStockIds?.length || 0) +
    (r.hiddenProductIds?.length || 0)
  );
}

export function CatalogVisibilityPicker({
  value,
  onChange,
  items,
  categories,
  targetLabel,
  compact = false,
}: CatalogVisibilityPickerProps) {
  const [itemSearch, setItemSearch] = useState('');
  const [itemTypeFilter, setItemTypeFilter] = useState<'all' | 'Cartons' | 'Kilos'>('all');

  const hiddenSaleTypes = value.hiddenSaleTypes;
  const hiddenCategories = value.hiddenCategories;
  const hiddenStockIds = value.hiddenStockIds;
  const hiddenProductIds = value.hiddenProductIds;

  const hiddenCatLower = useMemo(
    () => new Set(hiddenCategories.map((c) => c.toLowerCase())),
    [hiddenCategories]
  );

  // Include any saved hidden categories even if currently 0 items use them
  const allCategories = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of [...categories, ...hiddenCategories]) {
      const clean = c.trim();
      if (!clean) continue;
      const lower = clean.toLowerCase();
      if (!map.has(lower)) map.set(lower, clean);
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [categories, hiddenCategories]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const it of items) {
      if (!it.category) continue;
      const lower = it.category.toLowerCase();
      counts.set(lower, (counts.get(lower) || 0) + 1);
    }
    return counts;
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    return items.filter((it) => {
      if (itemTypeFilter !== 'all' && it.saleType !== itemTypeFilter) return false;
      if (!q) return true;
      return (
        it.name.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        it.saleType.toLowerCase().includes(q)
      );
    });
  }, [items, itemSearch, itemTypeFilter]);

  const totalRules = countRestrictionRules(value);

  const toggleSaleType = (saleType: 'Cartons' | 'Kilos') => {
    const next = hiddenSaleTypes.includes(saleType)
      ? hiddenSaleTypes.filter((t) => t !== saleType)
      : [...hiddenSaleTypes, saleType];
    onChange({ ...value, hiddenSaleTypes: next });
  };

  const toggleCategory = (cat: string) => {
    const lower = cat.toLowerCase();
    const exists = hiddenCategories.some((c) => c.toLowerCase() === lower);
    const next = exists
      ? hiddenCategories.filter((c) => c.toLowerCase() !== lower)
      : [...hiddenCategories, cat];
    onChange({ ...value, hiddenCategories: next });
  };

  const toggleItem = (it: VisibilityCatalogItem) => {
    if (it.saleType === 'Cartons') {
      const next = hiddenStockIds.includes(it.id)
        ? hiddenStockIds.filter((id) => id !== it.id)
        : [...hiddenStockIds, it.id];
      onChange({ ...value, hiddenStockIds: next });
    } else {
      const next = hiddenProductIds.includes(it.id)
        ? hiddenProductIds.filter((id) => id !== it.id)
        : [...hiddenProductIds, it.id];
      onChange({ ...value, hiddenProductIds: next });
    }
  };

  const resetAll = () => {
    onChange({
      hiddenSaleTypes: [],
      hiddenCategories: [],
      hiddenStockIds: [],
      hiddenProductIds: [],
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <EyeOff className="w-4 h-4 text-rose-600" />
          <span className="text-xs font-bold text-slate-800">
            Hide Categories &amp; Products for {targetLabel}
          </span>
          {totalRules > 0 && (
            <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700">
              {totalRules} hidden rule{totalRules !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        {totalRules > 0 && (
          <button
            type="button"
            onClick={resetAll}
            className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Show All
          </button>
        )}
      </div>

      <p className="text-[11px] text-slate-500">
        Checked items below are hidden everywhere (Sell POS, barcode scanning, checkout, dashboard alerts &amp; analytics filters) except Inventory lists. Super Admins always see all products.
      </p>

      {/* 1. Hide Entire Sale Types */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
        <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
          <Layers className="w-3.5 h-3.5 text-indigo-600" />
          <span>Hide Entire Product Type</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {(['Cartons', 'Kilos'] as const).map((type) => {
            const isHidden = hiddenSaleTypes.includes(type);
            return (
              <label
                key={type}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border cursor-pointer transition ${
                  isHidden
                    ? 'bg-rose-50 border-rose-300 text-rose-900'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <input
                  type="checkbox"
                  checked={isHidden}
                  onChange={() => toggleSaleType(type)}
                  className="h-4 w-4 accent-rose-600 cursor-pointer"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold">
                    Hide all {type === 'Cartons' ? 'Cartons (Stock)' : 'Kilos (Products)'}
                  </p>
                  <p className="text-[10px] text-slate-500">
                    {isHidden ? 'Hidden on POS & checkout' : 'Visible by default'}
                  </p>
                </div>
              </label>
            );
          })}
        </div>
      </div>

      {/* 2. Hide Entire Custom Categories */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Tag className="w-3.5 h-3.5 text-amber-600" />
            <span>Hide Entire Categories ({allCategories.length})</span>
          </div>
          {hiddenCategories.length > 0 && (
            <span className="text-[10px] font-bold text-rose-700">
              {hiddenCategories.length} hidden
            </span>
          )}
        </div>
        {allCategories.length === 0 ? (
          <p className="text-[11px] text-slate-400">
            No custom categories created yet. Assign categories on Stock (/stock) or Products (/products) to hide whole groups in one click.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pr-1">
            {allCategories.map((cat) => {
              const isHidden = hiddenCatLower.has(cat.toLowerCase());
              const count = categoryCounts.get(cat.toLowerCase()) || 0;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => toggleCategory(cat)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 ${
                    isHidden
                      ? 'bg-rose-600 text-white border-rose-700 shadow-xs'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {isHidden && <EyeOff className="w-3 h-3" />}
                  <span>{cat}</span>
                  <span
                    className={`text-[10px] px-1.5 rounded-full ${
                      isHidden ? 'bg-rose-500 text-white' : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* 3. Hide Specific Products */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
            <Package className="w-3.5 h-3.5 text-blue-600" />
            <span>Hide Specific Products ({items.length})</span>
          </div>
          <div className="flex items-center gap-1">
            {(['all', 'Cartons', 'Kilos'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setItemTypeFilter(tab)}
                className={`px-2 py-0.5 rounded text-[11px] font-semibold cursor-pointer ${
                  itemTypeFilter === tab
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tab === 'all' ? 'All' : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={itemSearch}
            onChange={(e) => setItemSearch(e.target.value)}
            placeholder="Search products or categories to hide..."
            className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500 outline-none"
          />
        </div>

        <div
          className={`space-y-1 overflow-y-auto pr-1 ${compact ? 'max-h-44' : 'max-h-56'}`}
        >
          {filteredItems.length === 0 ? (
            <p className="text-[11px] text-slate-400 py-3 text-center">
              No matching products found.
            </p>
          ) : (
            filteredItems.map((it) => {
              const explicitlyHidden =
                it.saleType === 'Cartons'
                  ? hiddenStockIds.includes(it.id)
                  : hiddenProductIds.includes(it.id);
              const hiddenByType = hiddenSaleTypes.includes(it.saleType);
              const hiddenByCat =
                Boolean(it.category) && hiddenCatLower.has(it.category.toLowerCase());
              const effectiveHidden = explicitlyHidden || hiddenByType || hiddenByCat;

              return (
                <label
                  key={`${it.saleType}-${it.id}`}
                  className={`flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg border cursor-pointer text-xs transition ${
                    explicitlyHidden
                      ? 'bg-rose-50 border-rose-200 text-rose-900'
                      : effectiveHidden
                      ? 'bg-amber-50/70 border-amber-200 text-amber-900'
                      : 'bg-white border-slate-100 hover:bg-slate-50 text-slate-800'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={explicitlyHidden}
                    onChange={() => toggleItem(it)}
                    className="h-3.5 w-3.5 accent-rose-600 cursor-pointer flex-shrink-0"
                  />
                  <span className="font-medium truncate flex-1">{it.name}</span>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase flex-shrink-0 ${
                      it.saleType === 'Cartons'
                        ? 'bg-blue-100 text-blue-700'
                        : 'bg-emerald-100 text-emerald-700'
                    }`}
                  >
                    {it.saleType}
                  </span>
                  {it.category && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 flex-shrink-0 max-w-[90px] truncate">
                      {it.category}
                    </span>
                  )}
                  {!explicitlyHidden && effectiveHidden && (
                    <span className="text-[9px] font-bold text-amber-700 flex-shrink-0">
                      (via {hiddenByType ? 'type' : 'category'})
                    </span>
                  )}
                </label>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
