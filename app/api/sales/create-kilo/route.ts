import { NextResponse } from 'next/server';
import crypto from 'crypto';
import dbConnect from '@/lib/mongodb';
import Sales from '@/models/Sales';
import Product from '@/models/Product';
import { getNextSaleNo } from '@/models/Counter';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import {
  formatDateDMY,
  formatTime12h,
  parseFiniteNumber,
  roundCurrency,
} from '@/lib/dateUtils';

const VALID_PAYMENT_METHODS = new Set(['cash', 'transfer', 'card']);

export async function POST(request: Request) {
  const decrementedProducts: Array<{ productname: string; quantity: number }> = [];

  const rollbackProducts = async () => {
    while (decrementedProducts.length > 0) {
      const prev = decrementedProducts.pop()!;
      try {
        await Product.findOneAndUpdate(
          { productname: prev.productname },
          { $inc: { productweight: prev.quantity } }
        );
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
    const data = body?.data;
    const paymentDetails = body?.paymentDetails;

    if (!Array.isArray(data) || data.length === 0) {
      return NextResponse.json({ error: 'No sale data provided' }, { status: 400 });
    }

    if (!Array.isArray(paymentDetails) || paymentDetails.length === 0) {
      return NextResponse.json({ error: 'Payment details are required' }, { status: 400 });
    }

    // Validate products & aggregate required weights upfront
    const normalizedItems: Array<{ name: string; price: number; quantity: number; total: number }> = [];
    const requiredWeights = new Map<string, number>();

    for (const row of data) {
      const name = typeof row?.Column0 === 'string' ? row.Column0.trim() : '';
      const rawQty = parseFiniteNumber(row?.Column2);
      const qty = rawQty !== null ? roundCurrency(rawQty) : null;

      if (!name || qty === null || qty <= 0) {
        return NextResponse.json(
          { error: 'Each item must have a valid product name and positive quantity' },
          { status: 400 }
        );
      }

      const product = await Product.findOne({ productname: name }).lean();
      if (!product) {
        return NextResponse.json({ error: `Product ${name} not found` }, { status: 400 });
      }

      const needed = roundCurrency((requiredWeights.get(name) || 0) + qty);
      if (needed > product.productweight) {
        return NextResponse.json(
          { error: `Insufficient weight for ${name}. Available: ${product.productweight} KG` },
          { status: 400 }
        );
      }
      requiredWeights.set(name, needed);

      normalizedItems.push({
        name,
        price: product.productprice,
        quantity: qty,
        total: roundCurrency(product.productprice * qty),
      });
    }

    const totalSaleAmount = roundCurrency(normalizedItems.reduce((sum, r) => sum + r.total, 0));

    const mergedPayments = new Map<string, number>();
    for (const p of paymentDetails) {
      const method = typeof p?.method === 'string' ? p.method.trim().toLowerCase() : '';
      const rawAmount = parseFiniteNumber(p?.amount);
      const amount = rawAmount !== null ? roundCurrency(rawAmount) : null;
      if (method === 'credit') {
        return NextResponse.json(
          { error: 'Credit sales must be processed via /api/sales/create with customer details' },
          { status: 400 }
        );
      }
      if (!VALID_PAYMENT_METHODS.has(method) || amount === null || amount <= 0) {
        return NextResponse.json({ error: 'Invalid payment method or amount' }, { status: 400 });
      }
      mergedPayments.set(method, roundCurrency((mergedPayments.get(method) || 0) + amount));
    }

    const validPayments = Array.from(mergedPayments.entries()).map(([method, amount]) => ({
      method,
      amount,
    }));

    const paymentSum = roundCurrency(validPayments.reduce((s, p) => s + p.amount, 0));
    if (Math.abs(paymentSum - totalSaleAmount) > 0.001) {
      return NextResponse.json(
        { error: 'Payment total must match sale total' },
        { status: 400 }
      );
    }

    // Atomically decrement product weights with $gte guard
    for (const [productname, qty] of requiredWeights) {
      const updated = await Product.findOneAndUpdate(
        { productname, productweight: { $gte: qty } },
        { $inc: { productweight: -qty } },
        { new: true }
      );
      if (!updated) {
        await rollbackProducts();
        return NextResponse.json(
          { error: `Insufficient weight for ${productname} (concurrent update)` },
          { status: 409 }
        );
      }
      decrementedProducts.push({ productname, quantity: qty });
    }

    const now = new Date();
    const saledate = formatDateDMY(now);
    const saletime = formatTime12h(now);
    const datentime = now.toLocaleString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    const sharedId = crypto.randomBytes(7).toString('hex').slice(0, 13);
    const nextSaleNo = await getNextSaleNo();

    const salesRecords = [];
    for (const payment of validPayments) {
      const totalKobo = Math.round(payment.amount * 100);
      const exact = normalizedItems.map((it) =>
        totalSaleAmount > 0 ? (it.total / totalSaleAmount) * totalKobo : 0
      );
      const floors = exact.map((e) => Math.floor(e));
      const rem = totalKobo - floors.reduce((a, b) => a + b, 0);
      exact
        .map((e, idx) => ({ idx, frac: e - floors[idx] }))
        .sort((a, b) => b.frac - a.frac)
        .slice(0, rem)
        .forEach((r) => {
          floors[r.idx] += 1;
        });

      for (let idx = 0; idx < normalizedItems.length; idx++) {
        const item = normalizedItems[idx];
        salesRecords.push({
          productname: item.name,
          productprice: item.price,
          productquantity: item.quantity,
          producttotal: floors[idx] / 100,
          paymentmethod: payment.method,
          seller: auth.user.email,
          sharedid: sharedId,
          saledate,
          saletime,
          saletype: 'Kilos',
          datentime,
          regtime: now,
          sale_no: nextSaleNo,
          weightDeducted: true,
        });
      }
    }

    await Sales.insertMany(salesRecords);

    return NextResponse.json({ success: true, message: 'Sale completed', sharedId, saleNo: nextSaleNo });
  } catch (error) {
    await rollbackProducts();
    console.error('Error creating kilo sale:', error);
    return NextResponse.json({ error: 'Failed to create sale' }, { status: 500 });
  }
}
