import mongoose from 'mongoose';
import Device from '@/models/Device';
import { ICatalogRestrictions } from '@/types';
import { isSuperAdminRole, type AuthResult } from '@/lib/auth/serverAuth';
import { escapeRegex, normalizeName } from '@/lib/dateUtils';

export interface EffectiveCatalogVisibility {
  unrestricted: boolean;
  hiddenSaleTypes: Set<'Cartons' | 'Kilos'>;
  hiddenCategoriesLower: Set<string>;
  hiddenStockIds: Set<string>;
  hiddenProductIds: Set<string>;
  raw: Required<ICatalogRestrictions>;
}

const VALID_SALE_TYPES = new Set<'Cartons' | 'Kilos'>(['Cartons', 'Kilos']);

export function emptyCatalogRestrictions(): Required<ICatalogRestrictions> {
  return {
    hiddenSaleTypes: [],
    hiddenCategories: [],
    hiddenStockIds: [],
    hiddenProductIds: [],
  };
}

/**
 * Strictly validates and deduplicates a `catalogRestrictions` payload so only valid sale types,
 * normalized category labels, and MongoDB ObjectId strings are persisted.
 */
export function sanitizeCatalogRestrictions(raw: unknown): Required<ICatalogRestrictions> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyCatalogRestrictions();
  }
  const obj = raw as Record<string, unknown>;

  const hiddenSaleTypes: ('Cartons' | 'Kilos')[] = [];
  if (Array.isArray(obj.hiddenSaleTypes)) {
    for (const v of obj.hiddenSaleTypes) {
      if (typeof v === 'string' && VALID_SALE_TYPES.has(v as 'Cartons' | 'Kilos')) {
        const typed = v as 'Cartons' | 'Kilos';
        if (!hiddenSaleTypes.includes(typed)) hiddenSaleTypes.push(typed);
      }
    }
  }

  const hiddenCategories: string[] = [];
  const seenCatLower = new Set<string>();
  if (Array.isArray(obj.hiddenCategories)) {
    for (const v of obj.hiddenCategories) {
      if (typeof v !== 'string') continue;
      const clean = normalizeName(v).slice(0, 60);
      const lower = clean.toLowerCase();
      if (clean && !seenCatLower.has(lower)) {
        seenCatLower.add(lower);
        hiddenCategories.push(clean);
        if (hiddenCategories.length >= 200) break;
      }
    }
  }

  const cleanObjectIds = (input: unknown): string[] => {
    if (!Array.isArray(input)) return [];
    const out: string[] = [];
    const seen = new Set<string>();
    for (const v of input) {
      if (typeof v !== 'string') continue;
      const trimmed = v.trim();
      if (mongoose.Types.ObjectId.isValid(trimmed) && !seen.has(trimmed)) {
        seen.add(trimmed);
        out.push(trimmed);
        if (out.length >= 500) break;
      }
    }
    return out;
  };

  return {
    hiddenSaleTypes,
    hiddenCategories,
    hiddenStockIds: cleanObjectIds(obj.hiddenStockIds),
    hiddenProductIds: cleanObjectIds(obj.hiddenProductIds),
  };
}

export function mergeCatalogRestrictions(
  a?: ICatalogRestrictions | null,
  b?: ICatalogRestrictions | null
): Required<ICatalogRestrictions> {
  const sa = sanitizeCatalogRestrictions(a);
  const sb = sanitizeCatalogRestrictions(b);
  return sanitizeCatalogRestrictions({
    hiddenSaleTypes: [...sa.hiddenSaleTypes, ...sb.hiddenSaleTypes],
    hiddenCategories: [...sa.hiddenCategories, ...sb.hiddenCategories],
    hiddenStockIds: [...sa.hiddenStockIds, ...sb.hiddenStockIds],
    hiddenProductIds: [...sa.hiddenProductIds, ...sb.hiddenProductIds],
  });
}

export async function getDeviceCatalogRestrictions(
  deviceId?: string | null
): Promise<Required<ICatalogRestrictions>> {
  const cleanId = deviceId?.trim();
  if (!cleanId) return emptyCatalogRestrictions();
  const deviceDoc = await Device.findOne({ deviceId: cleanId })
    .select('catalogRestrictions')
    .lean();
  return sanitizeCatalogRestrictions(deviceDoc?.catalogRestrictions);
}

/**
 * Resolves effective catalog visibility for the signed-in user on their current bound device:
 *  - Super Admins (`sadmin`) are ALWAYS unrestricted and see all categories & products.
 *  - Non-Super Admins inherit the union of their User restrictions + their bound Device restrictions.
 */
export async function resolveEffectiveCatalogRestrictions(
  auth: AuthResult
): Promise<EffectiveCatalogVisibility> {
  if (!auth.user || isSuperAdminRole(auth.user.role)) {
    return {
      unrestricted: true,
      hiddenSaleTypes: new Set(),
      hiddenCategoriesLower: new Set(),
      hiddenStockIds: new Set(),
      hiddenProductIds: new Set(),
      raw: emptyCatalogRestrictions(),
    };
  }

  const deviceRestrictions = await getDeviceCatalogRestrictions(auth.device?.deviceId);
  const merged = mergeCatalogRestrictions(auth.user.catalogRestrictions, deviceRestrictions);
  return {
    unrestricted: false,
    hiddenSaleTypes: new Set(merged.hiddenSaleTypes),
    hiddenCategoriesLower: new Set(merged.hiddenCategories.map((c) => c.toLowerCase())),
    hiddenStockIds: new Set(merged.hiddenStockIds),
    hiddenProductIds: new Set(merged.hiddenProductIds),
    raw: merged,
  };
}

export function isCatalogItemHidden(
  vis: EffectiveCatalogVisibility,
  item: { id?: string | null; saleType: 'Cartons' | 'Kilos'; category?: string | null }
): boolean {
  if (vis.unrestricted) return false;
  if (vis.hiddenSaleTypes.has(item.saleType)) return true;
  const cleanCat = typeof item.category === 'string' ? normalizeName(item.category).toLowerCase() : '';
  if (cleanCat && vis.hiddenCategoriesLower.has(cleanCat)) return true;
  const id = item.id ? String(item.id) : '';
  if (id) {
    if (item.saleType === 'Cartons' && vis.hiddenStockIds.has(id)) return true;
    if (item.saleType === 'Kilos' && vis.hiddenProductIds.has(id)) return true;
  }
  return false;
}

/**
 * Builds a MongoDB query filter excluding restricted Stock (Carton) or Product (Kilo) items.
 * Returns `{ _id: null }` if the entire saleType is hidden.
 */
export function buildCatalogVisibilityFilter(
  vis: EffectiveCatalogVisibility,
  saleType: 'Cartons' | 'Kilos'
): Record<string, unknown> {
  if (vis.unrestricted) return {};
  if (vis.hiddenSaleTypes.has(saleType)) {
    return { _id: null };
  }

  const clauses: Record<string, unknown>[] = [];
  const hiddenIds = saleType === 'Cartons' ? vis.hiddenStockIds : vis.hiddenProductIds;
  if (hiddenIds.size > 0) {
    const objectIds = Array.from(hiddenIds)
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));
    if (objectIds.length > 0) {
      clauses.push({ _id: { $nin: objectIds } });
    }
  }

  if (vis.hiddenCategoriesLower.size > 0) {
    const catRegexes = Array.from(vis.hiddenCategoriesLower).map(
      (cat) => new RegExp(`^\\s*${escapeRegex(cat)}\\s*$`, 'i')
    );
    clauses.push({ category: { $nin: catRegexes } });
  }

  if (clauses.length === 0) return {};
  if (clauses.length === 1) return clauses[0];
  return { $and: clauses };
}

/**
 * Returns true if the caller is permitted to pass `?forInventory=1` to view hidden items
 * in the Inventory list (per policy: hidden everywhere except Inventory lists).
 */
export function canBypassVisibilityForInventory(auth: AuthResult, request: Request): boolean {
  if (!auth.user) return false;
  if (isSuperAdminRole(auth.user.role)) return true;
  const url = new URL(request.url);
  if (url.searchParams.get('forInventory') !== '1') return false;
  const perms = (auth.user.permissions || {}) as Record<string, boolean | undefined>;
  return perms.canViewInventory === true || perms.canManageInventory === true;
}
