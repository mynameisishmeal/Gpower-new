import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import Customer from '@/models/Customer';
import Credit from '@/models/Credit';
import IdempotencyKey from '@/models/IdempotencyKey';
import { getNextSaleNo } from '@/models/Counter';
import { ApiResponse, IPaymentMethod } from '@/types';
import { checkServerPermission, isSuperAdminRole } from '@/lib/auth/serverAuth';
import { resolveDeviceTag } from '@/lib/device';
import {
  isCatalogItemHidden,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';
import {
  escapeRegex,
  formatDateDMYInTimeZone,
  formatTime12h,
  normalizeName,
  parseFiniteNumber,
  roundCurrency,
} from '@/lib/dateUtils';
import { getStoreTimezone } from '@/lib/storeTime';

interface RawSaleItem {
  itemId?: unknown; // Optional MongoDB Stock/Product _id (prevents whitespace & duplicate-name collisions)
  Column0?: unknown; // productname
  Column1?: unknown; // productprice
  Column2?: unknown; // productquantity
  Column3?: unknown; // producttotal
  saletype?: unknown;
}

interface NormalizedSaleItem {
  name: string;
  price: number;
  quantity: number;
  total: number;
  saletype: 'Cartons' | 'Kilos';
}

const VALID_PAYMENT_METHODS = new Set(['cash', 'transfer', 'card', 'credit']);

/**
 * Allocates `paymentAmount` proportionally across `itemTotals` in integer minor units (kobo)
 * using largest-remainder rounding so shares are always non-negative and sum exactly to `paymentAmount`.
 */
function allocatePaymentShares(itemTotals: number[], paymentAmount: number): number[] {
  const count = itemTotals.length;
  if (count === 0) return [];
  const totalKobo = Math.round(paymentAmount * 100);
  if (totalKobo <= 0) return itemTotals.map(() => 0);

  const sumWeights = itemTotals.reduce((acc, v) => acc + Math.max(0, v), 0);
  if (sumWeights <= 0) {
    // Equal split fallback if subtotal was 0
    const base = Math.floor(totalKobo / count);
    const rem = totalKobo - base * count;
    return itemTotals.map((_, i) => (base + (i < rem ? 1 : 0)) / 100);
  }

  const exact = itemTotals.map((w) => (Math.max(0, w) / sumWeights) * totalKobo);
  const floors = exact.map((e) => Math.floor(e));
  const remaining = totalKobo - floors.reduce((a, b) => a + b, 0);

  const remainders = exact
    .map((e, idx) => ({ idx, rem: e - floors[idx] }))
    .sort((a, b) => b.rem - a.rem);

  for (let i = 0; i < remaining && i < remainders.length; i++) {
    floors[remainders[i].idx] += 1;
  }

  return floors.map((kobo) => kobo / 100);
}

export async function POST(request: NextRequest) {
  const decrementedStocks: Array<{ stockId: string; quantity: number }> = [];
  let createdSharedId: string | null = null;
  let salesInserted = false;
  let customerPurchaseIncrement: { customerId: string; amount: number } | null = null;
  let claimedIdempotencyId: string | null = null;
  let idempotencyCompleted = false;

  const releaseIdempotencyClaim = async () => {
    if (claimedIdempotencyId && !idempotencyCompleted) {
      const keyToRelease = claimedIdempotencyId;
      claimedIdempotencyId = null;
      try {
        await IdempotencyKey.deleteOne({ _id: keyToRelease, status: 'in_progress' });
      } catch {
        // best-effort cleanup
      }
    }
  };

  const rollbackStocks = async () => {
    while (decrementedStocks.length > 0) {
      const prev = decrementedStocks.pop()!;
      try {
        await Stock.findByIdAndUpdate(prev.stockId, [
          {
            $set: {
              stockquantity: {
                $round: [{ $add: [{ $ifNull: ['$stockquantity', 0] }, prev.quantity] }, 4],
              },
            },
          },
        ]);
      } catch {
        // best-effort rollback
      }
    }
  };

  try {
    const auth = await checkServerPermission(request, 'canSell');
    if (!auth.authorized || !auth.user) {
      return auth.response!;
    }

    await dbConnect();

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Invalid JSON request body' },
        { status: 400 }
      );
    }

    const { data, paymentDetails, discount = 0, customerName, clientRequestId } = body as {
      data?: RawSaleItem[];
      paymentDetails?: unknown;
      discount?: unknown;
      customerName?: unknown;
      clientRequestId?: unknown;
    };

    const rawIdemKey =
      typeof clientRequestId === 'string' && clientRequestId.trim()
        ? clientRequestId.trim()
        : (request.headers.get('x-idempotency-key') || '').trim();
    const safeClientRequestId =
      rawIdemKey.length >= 8 && rawIdemKey.length <= 128 && /^[a-zA-Z0-9._:-]+$/.test(rawIdemKey)
        ? rawIdemKey
        : '';

    if (rawIdemKey && !safeClientRequestId) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Invalid clientRequestId format' },
        { status: 400 }
      );
    }

    if (!Array.isArray(data) || data.length === 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'No sale data provided' },
        { status: 400 }
      );
    }

    const seller = auth.user.email.trim().toLowerCase();
    const isSuperAdmin = isSuperAdminRole(auth.user.role);

    // Helper: reconstruct a replay response if sales already exist for this clientRequestId
    const buildReplayFromExistingSales = async (requestId: string) => {
      const existingSales = await Sales.find({ clientRequestId: requestId })
        .sort({ _id: 1 })
        .lean();
      if (existingSales.length === 0) return null;
      const first = existingSales[0];
      const existingSeller = String(first.seller || '').trim().toLowerCase();
      if (existingSeller && existingSeller !== seller && !isSuperAdmin) {
        return { forbidden: true as const };
      }
      const methodMap = new Map<string, number>();
      for (const r of existingSales) {
        const m = String(r.paymentmethod || 'cash').toLowerCase();
        methodMap.set(m, roundCurrency((methodMap.get(m) || 0) + (Number(r.producttotal) || 0)));
      }
      const firstMethod = existingSales[0]?.paymentmethod;
      const itemRows = existingSales.filter((r) => r.paymentmethod === firstMethod);
      const items = itemRows.map((r) => ({
        name: String(r.productname || ''),
        price: Number(r.productprice) || 0,
        quantity: Number(r.productquantity) || 0,
        total: roundCurrency((Number(r.productprice) || 0) * (Number(r.productquantity) || 0)),
        saletype: (r.saletype === 'Kilos' ? 'Kilos' : 'Cartons') as 'Cartons' | 'Kilos',
      }));
      const replaySubtotal = roundCurrency(items.reduce((s, it) => s + it.total, 0));
      const replayDiscount = roundCurrency(
        existingSales.reduce((m, r) => Math.max(m, Number(r.discount) || 0), 0)
      );
      const replayTotal = roundCurrency(
        existingSales.reduce((s, r) => s + (Number(r.producttotal) || 0), 0)
      );
      return {
        forbidden: false as const,
        data: {
          sharedId: String(first.sharedid || ''),
          saleNo: Number(first.sale_no) || 0,
          subtotal: replaySubtotal,
          discount: replayDiscount,
          total: replayTotal,
          items,
          payments: Array.from(methodMap.entries()).map(([method, amount]) => ({
            method: method as IPaymentMethod['method'],
            amount,
          })),
          customerName: first.customerName || undefined,
          deviceName: first.deviceName || '',
          datentime: first.datentime || '',
        },
      };
    };

    // 0. Check completed idempotency replay BEFORE stock validation so retries after buying
    // the last cartons return the original receipt instead of failing with 400 Insufficient stock.
    if (safeClientRequestId) {
      const lockId = `sale:${safeClientRequestId}`;
      const existingLock = await IdempotencyKey.findById(lockId).lean();
      if (existingLock?.status === 'completed' && existingLock.response) {
        if (existingLock.seller && existingLock.seller !== seller && !isSuperAdmin) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: 'Forbidden: Idempotency key belongs to another seller' },
            { status: 403 }
          );
        }
        return NextResponse.json<ApiResponse>({
          success: true,
          message: 'Sale already recorded (idempotent replay)',
          data: {
            ...(existingLock.response as Record<string, unknown>),
            idempotentReplay: true,
          },
        });
      }
      const existingSalesReplay = await buildReplayFromExistingSales(safeClientRequestId);
      if (existingSalesReplay) {
        if (existingSalesReplay.forbidden) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: 'Forbidden: Idempotency key belongs to another seller' },
            { status: 403 }
          );
        }
        await IdempotencyKey.updateOne(
          { _id: lockId },
          { $set: { status: 'completed', seller, response: existingSalesReplay.data } },
          { upsert: true }
        ).catch(() => {});
        return NextResponse.json<ApiResponse>({
          success: true,
          message: 'Sale already recorded (idempotent replay)',
          data: { ...existingSalesReplay.data, idempotentReplay: true },
        });
      }
    }

    // Device attribution comes from the signed session (never from the request body)
    const [deviceTag, catalogVisibility] = await Promise.all([
      resolveDeviceTag(auth.device?.deviceId),
      resolveEffectiveCatalogRestrictions(auth),
    ]);
    const trimmedCustomerName = normalizeName(customerName);

    // 1. Validate every item against DB records and compute authoritative server-side prices/totals
    const normalizedItems: NormalizedSaleItem[] = [];
    const requiredCartonTotals = new Map<
      string,
      { stockId: string; displayName: string; totalNeeded: number }
    >();

    for (const rawItem of data) {
      if (!rawItem || typeof rawItem !== 'object') {
        return NextResponse.json<ApiResponse>(
          { success: false, message: 'Invalid sale item' },
          { status: 400 }
        );
      }

      const rawName = typeof rawItem.Column0 === 'string' ? rawItem.Column0 : '';
      const trimmedName = rawName.trim();
      const rawItemId = typeof rawItem.itemId === 'string' ? rawItem.itemId.trim() : '';

      if (!trimmedName && !rawItemId) {
        return NextResponse.json<ApiResponse>(
          { success: false, message: 'Product name is required for every item' },
          { status: 400 }
        );
      }

      const rawQty = parseFiniteNumber(rawItem.Column2);
      const qty = rawQty !== null ? roundCurrency(rawQty) : null;
      if (qty === null || qty <= 0) {
        return NextResponse.json<ApiResponse>(
          { success: false, message: `Invalid quantity for "${trimmedName || rawItemId}"` },
          { status: 400 }
        );
      }

      const rawType = typeof rawItem.saletype === 'string' ? rawItem.saletype : 'Cartons';
      if (rawType !== 'Cartons' && rawType !== 'Kilos') {
        return NextResponse.json<ApiResponse>(
          { success: false, message: `Invalid sale type "${rawType}" for "${trimmedName}"` },
          { status: 400 }
        );
      }

      if (rawType === 'Cartons') {
        // 1) Exact _id lookup (handles duplicate names & leading/trailing spaces accurately)
        // 2) Exact raw stockname match (preserves legacy leading/trailing spaces)
        // 3) Whitespace-tolerant match (handles clients that trimmed leading/trailing spaces)
        let stock =
          rawItemId && mongoose.Types.ObjectId.isValid(rawItemId)
            ? await Stock.findById(rawItemId).lean()
            : null;
        if (!stock && rawName) {
          stock = await Stock.findOne({ stockname: rawName }).lean();
        }
        if (!stock && trimmedName) {
          stock = await Stock.findOne({
            stockname: { $regex: new RegExp(`^\\s*${escapeRegex(trimmedName)}\\s*$`) },
          }).lean();
        }

        if (!stock) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: `Product ${trimmedName || rawItemId} not found in stock` },
            { status: 400 }
          );
        }

        const stockId = String(stock._id);
        const displayName = stock.stockname.trim() || trimmedName;
        if (
          isCatalogItemHidden(catalogVisibility, {
            id: stockId,
            saleType: 'Cartons',
            category: stock.category,
          })
        ) {
          return NextResponse.json<ApiResponse>(
            {
              success: false,
              message: `"${displayName}" is hidden and cannot be sold on this device or account`,
            },
            { status: 403 }
          );
        }
        const prevEntry = requiredCartonTotals.get(stockId);
        const totalNeeded = roundCurrency((prevEntry?.totalNeeded || 0) + qty);
        if (totalNeeded > Number((stock.stockquantity + 1e-6).toFixed(6))) {
          return NextResponse.json<ApiResponse>(
            {
              success: false,
              message: `Insufficient stock for ${displayName}. Available: ${stock.stockquantity} cartons`,
            },
            { status: 400 }
          );
        }
        requiredCartonTotals.set(stockId, { stockId, displayName, totalNeeded });

        const unitPrice = stock.stockprice;
        normalizedItems.push({
          name: displayName,
          price: unitPrice,
          quantity: qty,
          total: roundCurrency(unitPrice * qty),
          saletype: 'Cartons',
        });
      } else {
        let product =
          rawItemId && mongoose.Types.ObjectId.isValid(rawItemId)
            ? await Product.findById(rawItemId).lean()
            : null;
        if (!product && rawName) {
          product = await Product.findOne({ productname: rawName }).lean();
        }
        if (!product && trimmedName) {
          product = await Product.findOne({
            productname: { $regex: new RegExp(`^\\s*${escapeRegex(trimmedName)}\\s*$`) },
          }).lean();
        }

        if (!product) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: `Product ${trimmedName || rawItemId} not found in products` },
            { status: 400 }
          );
        }

        const displayName = product.productname.trim() || trimmedName;
        if (
          isCatalogItemHidden(catalogVisibility, {
            id: String(product._id),
            saleType: 'Kilos',
            category: product.category,
          })
        ) {
          return NextResponse.json<ApiResponse>(
            {
              success: false,
              message: `"${displayName}" is hidden and cannot be sold on this device or account`,
            },
            { status: 403 }
          );
        }
        const unitPrice = product.productprice;
        normalizedItems.push({
          name: displayName,
          price: unitPrice,
          quantity: qty,
          total: roundCurrency(unitPrice * qty),
          saletype: 'Kilos',
        });
      }
    }

    // 2. Validate discount and totals
    const subtotal = roundCurrency(normalizedItems.reduce((sum, item) => sum + item.total, 0));
    const parsedDiscount =
      discount === null || discount === undefined || discount === ''
        ? 0
        : parseFiniteNumber(discount);

    if (parsedDiscount === null || parsedDiscount < 0) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Discount must be a valid non-negative number' },
        { status: 400 }
      );
    }

    const discountAmount = roundCurrency(parsedDiscount);
    if (discountAmount > subtotal) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Discount cannot exceed subtotal' },
        { status: 400 }
      );
    }

    const finalTotal = roundCurrency(subtotal - discountAmount);

    // 3. Validate and consolidate payment details BEFORE any DB write (prevents duplicate-method split corruption)
    let payments: IPaymentMethod[];
    if (paymentDetails === undefined || paymentDetails === null) {
      payments = [{ method: 'cash', amount: finalTotal }];
    } else if (!Array.isArray(paymentDetails)) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'paymentDetails must be an array' },
        { status: 400 }
      );
    } else if (paymentDetails.length === 0) {
      if (finalTotal === 0) {
        // 100% discounted sale still creates a 0-amount record so ledger stays consistent
        payments = [{ method: 'cash', amount: 0 }];
      } else {
        return NextResponse.json<ApiResponse>(
          { success: false, message: 'At least one payment method is required' },
          { status: 400 }
        );
      }
    } else {
      const mergedPayments = new Map<IPaymentMethod['method'], number>();
      for (const p of paymentDetails) {
        if (!p || typeof p !== 'object') {
          return NextResponse.json<ApiResponse>(
            { success: false, message: 'Invalid payment entry' },
            { status: 400 }
          );
        }
        const method = typeof (p as { method?: unknown }).method === 'string'
          ? (p as { method: string }).method.trim().toLowerCase()
          : '';
        const rawAmount = parseFiniteNumber((p as { amount?: unknown }).amount);
        const amount = rawAmount !== null ? roundCurrency(rawAmount) : null;

        if (!VALID_PAYMENT_METHODS.has(method)) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: `Invalid payment method "${method}"` },
            { status: 400 }
          );
        }
        if (amount === null || amount < 0 || (finalTotal > 0 && amount <= 0)) {
          return NextResponse.json<ApiResponse>(
            { success: false, message: `Invalid payment amount for ${method}` },
            { status: 400 }
          );
        }

        const typedMethod = method as IPaymentMethod['method'];
        mergedPayments.set(
          typedMethod,
          roundCurrency((mergedPayments.get(typedMethod) || 0) + amount)
        );
      }

      payments = Array.from(mergedPayments.entries()).map(([method, amount]) => ({
        method,
        amount,
      }));
    }

    const paymentSum = roundCurrency(payments.reduce((sum, p) => sum + p.amount, 0));
    if (Math.abs(paymentSum - finalTotal) > 0.001) {
      return NextResponse.json<ApiResponse>(
        {
          success: false,
          message: `Payment total (₦${paymentSum.toLocaleString()}) must equal sale total (₦${finalTotal.toLocaleString()})`,
        },
        { status: 400 }
      );
    }

    // 4. Validate credit requirement upfront (BEFORE inserting any Sales or mutating stock!)
    const totalCreditAmount = roundCurrency(
      payments.filter((p) => p.method === 'credit').reduce((sum, p) => sum + p.amount, 0)
    );
    if (totalCreditAmount > 0 && !trimmedCustomerName) {
      return NextResponse.json<ApiResponse>(
        { success: false, message: 'Customer name is required for credit sales' },
        { status: 400 }
      );
    }

    // 4b. Atomic idempotency claim (prevents duplicate sales on failover retries across servers)
    if (safeClientRequestId) {
      const lockId = `sale:${safeClientRequestId}`;
      try {
        await IdempotencyKey.create({ _id: lockId, status: 'in_progress', seller });
        claimedIdempotencyId = lockId;
      } catch (dupErr: unknown) {
        const code = (dupErr as { code?: number })?.code;
        if (code === 11000) {
          const existingLock = await IdempotencyKey.findById(lockId).lean();
          if (existingLock?.status === 'completed' && existingLock.response) {
            if (existingLock.seller && existingLock.seller !== seller && !isSuperAdmin) {
              return NextResponse.json<ApiResponse>(
                { success: false, message: 'Forbidden: Idempotency key belongs to another seller' },
                { status: 403 }
              );
            }
            return NextResponse.json<ApiResponse>({
              success: true,
              message: 'Sale already recorded (idempotent replay)',
              data: {
                ...(existingLock.response as Record<string, unknown>),
                idempotentReplay: true,
              },
            });
          }
          // Reclaim stale in_progress locks older than 2 minutes (e.g. crashed process)
          const staleCutoff = new Date(Date.now() - 120_000);
          if (
            existingLock?.status === 'in_progress' &&
            existingLock.createdAt &&
            existingLock.createdAt.getTime() < staleCutoff.getTime()
          ) {
            const existingSalesReplay = await buildReplayFromExistingSales(safeClientRequestId);
            if (existingSalesReplay) {
              if (existingSalesReplay.forbidden) {
                return NextResponse.json<ApiResponse>(
                  { success: false, message: 'Forbidden: Idempotency key belongs to another seller' },
                  { status: 403 }
                );
              }
              await IdempotencyKey.updateOne(
                { _id: lockId },
                { $set: { status: 'completed', seller, response: existingSalesReplay.data } }
              ).catch(() => {});
              return NextResponse.json<ApiResponse>({
                success: true,
                message: 'Sale already recorded (idempotent replay)',
                data: { ...existingSalesReplay.data, idempotentReplay: true },
              });
            }
            const reclaimed = await IdempotencyKey.findOneAndUpdate(
              { _id: lockId, status: 'in_progress', createdAt: { $lt: staleCutoff } },
              { $set: { createdAt: new Date(), seller } },
              { new: true }
            );
            if (reclaimed) {
              claimedIdempotencyId = lockId;
            }
          }
          if (!claimedIdempotencyId) {
            return NextResponse.json<ApiResponse>(
              {
                success: false,
                message: 'This sale request is already being processed. Please wait and check receipts.',
              },
              { status: 409 }
            );
          }
        } else {
          throw dupErr;
        }
      }
    }

    // 5. Atomically deduct carton stocks by exact _id with conditional $gte guard & 4-decimal rounding
    for (const { stockId, displayName, totalNeeded } of requiredCartonTotals.values()) {
      const minRequired = Math.max(0, Number((totalNeeded - 1e-6).toFixed(6)));
      const updatedStock = await Stock.findOneAndUpdate(
        { _id: stockId, stockquantity: { $gte: minRequired } },
        [
          {
            $set: {
              stockquantity: {
                $max: [
                  0,
                  { $round: [{ $subtract: ['$stockquantity', totalNeeded] }, 4] },
                ],
              },
            },
          },
        ],
        { new: true }
      );
      if (!updatedStock) {
        await rollbackStocks();
        await releaseIdempotencyClaim();
        return NextResponse.json<ApiResponse>(
          { success: false, message: `Insufficient stock for ${displayName} (concurrent update)` },
          { status: 409 }
        );
      }
      decrementedStocks.push({ stockId, quantity: totalNeeded });
    }

    // 6. Generate shared ID and atomic sale number
    const sharedId = generateSharedId();
    createdSharedId = sharedId;
    const nextSaleNo = await getNextSaleNo();
    const storeTz = await getStoreTimezone();
    const now = new Date();
    const saledate = formatDateDMYInTimeZone(now, storeTz);
    const saletime = formatTime12h(now, storeTz);
    const datentime = now.toLocaleString('en-US', {
      timeZone: storeTz,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });

    // 7. Upsert customer atomically with case-insensitive collation (retry once on concurrent insert race)
    let customerId: string | undefined;
    if (trimmedCustomerName) {
      const upsertCustomer = () =>
        Customer.findOneAndUpdate(
          { name: trimmedCustomerName },
          {
            $inc: { totalPurchases: finalTotal },
            $set: { lastPurchaseDate: now },
            $setOnInsert: { name: trimmedCustomerName },
          },
          {
            upsert: true,
            new: true,
            setDefaultsOnInsert: true,
            collation: { locale: 'en', strength: 2 },
          }
        );
      let customer;
      try {
        customer = await upsertCustomer();
      } catch (custErr: unknown) {
        if ((custErr as { code?: number })?.code === 11000) {
          customer = await upsertCustomer();
        } else {
          throw custErr;
        }
      }
      customerId = customer?._id?.toString();
      if (customerId && finalTotal > 0) {
        customerPurchaseIncrement = { customerId, amount: finalTotal };
      }
    }

    // 8. Build sales records with exact non-negative proportional split allocation
    const itemTotals = normalizedItems.map((i) => i.total);
    const salesRecords = [];

    for (let pIdx = 0; pIdx < payments.length; pIdx++) {
      const payment = payments[pIdx];
      const shares = allocatePaymentShares(itemTotals, payment.amount);

      for (let i = 0; i < normalizedItems.length; i++) {
        const item = normalizedItems[i];
        salesRecords.push({
          productname: item.name,
          productprice: item.price,
          productquantity: item.quantity,
          producttotal: shares[i],
          paymentmethod: payment.method,
          seller,
          sharedid: sharedId,
          saledate,
          saletime,
          saletype: item.saletype,
          datentime,
          regtime: now,
          sale_no: nextSaleNo,
          discount: pIdx === 0 && i === 0 ? discountAmount : 0,
          subtotal: pIdx === 0 && i === 0 ? subtotal : item.total,
          customerName: trimmedCustomerName || undefined,
          customerId,
          weightDeducted: false,
          ...(deviceTag
            ? {
                deviceId: deviceTag.deviceId,
                deviceName: deviceTag.deviceName,
                deviceType: deviceTag.deviceType,
              }
            : {}),
          ...(safeClientRequestId ? { clientRequestId: safeClientRequestId } : {}),
        });
      }
    }

    // 9. Persist sales and optional credit record
    await Sales.insertMany(salesRecords);
    salesInserted = true;

    if (totalCreditAmount > 0) {
      await Credit.create({
        customerId: customerId || '',
        customerName: trimmedCustomerName,
        saleId: sharedId,
        amount: totalCreditAmount,
        amountPaid: 0,
        amountRemaining: totalCreditAmount,
        status: 'pending',
        saleDate: saledate,
        payments: [],
      });
    }

    const responseData = {
      sharedId,
      saleNo: nextSaleNo,
      subtotal,
      discount: discountAmount,
      total: finalTotal,
      items: normalizedItems,
      payments,
      customerName: trimmedCustomerName || undefined,
      deviceName: deviceTag?.deviceName || '',
      saledate,
      saletime,
      datentime,
    };

    if (claimedIdempotencyId) {
      idempotencyCompleted = true;
      await IdempotencyKey.updateOne(
        { _id: claimedIdempotencyId },
        { $set: { status: 'completed', response: responseData } }
      ).catch(() => {});
    }

    return NextResponse.json<ApiResponse>({
      success: true,
      message: 'Sales created successfully',
      data: responseData,
    });
  } catch (error: unknown) {
    // Full compensating rollback in reverse order if Sales/Credit/Customer step failed
    await releaseIdempotencyClaim();
    if (salesInserted && createdSharedId) {
      try {
        await Sales.deleteMany({ sharedid: createdSharedId });
      } catch {
        // best-effort rollback
      }
    }

    if (customerPurchaseIncrement) {
      try {
        await Customer.updateOne(
          { _id: customerPurchaseIncrement.customerId },
          [
            {
              $set: {
                totalPurchases: {
                  $max: [
                    0,
                    {
                      $round: [
                        {
                          $subtract: [
                            { $ifNull: ['$totalPurchases', 0] },
                            customerPurchaseIncrement.amount,
                          ],
                        },
                        2,
                      ],
                    },
                  ],
                },
              },
            },
          ]
        );
      } catch {
        // best-effort rollback
      }
    }

    await rollbackStocks();

    console.error('Sales creation error:', error);
    return NextResponse.json<ApiResponse>(
      { success: false, message: 'Internal server error' },
      { status: 500 }
    );
  }
}

function generateSharedId(): string {
  return crypto.randomBytes(7).toString('hex').slice(0, 13);
}
