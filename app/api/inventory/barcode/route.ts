import { NextResponse } from 'next/server';
import crypto from 'crypto';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import { checkAnyServerPermission, checkServerPermission } from '@/lib/auth/serverAuth';
import {
  canBypassVisibilityForInventory,
  isCatalogItemHidden,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';

/**
 * Generates a valid 13-digit EAN-13 barcode using the GS1 in-store prefix "20"
 * so it scans cleanly on camera scanners, laser guns, and thermal barcode labels.
 */
function generateEan13(): string {
  const randomDigits = Array.from(crypto.randomBytes(10))
    .map((b) => String(b % 10))
    .join('');
  const body12 = `20${randomDigits}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = parseInt(body12[i], 10);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${body12}${checkDigit}`;
}

export async function GET(request: Request) {
  try {
    const auth = await checkAnyServerPermission(request, [
      'canSell',
      'canViewInventory',
      'canManageInventory',
    ]);
    if (!auth.authorized) {
      return auth.response!;
    }

    const { searchParams } = new URL(request.url);
    const code = (searchParams.get('code') || '').trim();
    if (!code) {
      return NextResponse.json(
        { success: false, message: 'Barcode query parameter "code" is required' },
        { status: 400 }
      );
    }

    await dbConnect();

    const bypass = canBypassVisibilityForInventory(auth, request);
    const visibility = bypass ? null : await resolveEffectiveCatalogRestrictions(auth);

    const [stock, product] = await Promise.all([
      Stock.findOne({ barcode: code })
        .select('_id stockname category barcode stockprice stockquantity stockweight')
        .lean(),
      Product.findOne({ barcode: code })
        .select('_id productname category barcode productprice productweight')
        .lean(),
    ]);

    if (stock) {
      if (
        visibility &&
        isCatalogItemHidden(visibility, {
          id: String(stock._id),
          saleType: 'Cartons',
          category: stock.category,
        })
      ) {
        return NextResponse.json(
          { success: false, message: `"${stock.stockname}" is not available on this device or account` },
          { status: 403 }
        );
      }
      return NextResponse.json({
        success: true,
        item: {
          id: String(stock._id),
          type: 'Cartons',
          name: stock.stockname,
          category: stock.category || '',
          barcode: stock.barcode,
          price: stock.stockprice,
          availableQuantity: stock.stockquantity,
          weight: stock.stockweight,
        },
      });
    }

    if (product) {
      if (
        visibility &&
        isCatalogItemHidden(visibility, {
          id: String(product._id),
          saleType: 'Kilos',
          category: product.category,
        })
      ) {
        return NextResponse.json(
          { success: false, message: `"${product.productname}" is not available on this device or account` },
          { status: 403 }
        );
      }
      return NextResponse.json({
        success: true,
        item: {
          id: String(product._id),
          type: 'Kilos',
          name: product.productname,
          category: product.category || '',
          barcode: product.barcode,
          price: product.productprice,
          availableQuantity: null,
          weight: product.productweight,
        },
      });
    }

    return NextResponse.json(
      { success: false, message: `No stock or product found for barcode "${code}"` },
      { status: 404 }
    );
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to look up barcode' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageInventory');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => ({}));
    const itemId = typeof body?.itemId === 'string' ? body.itemId.trim() : '';
    const rawItemType = body?.itemType;
    const itemType = rawItemType === 'Cartons' || rawItemType === 'Kilos' ? rawItemType : null;
    const preferredCode = typeof body?.preferredCode === 'string' ? body.preferredCode.trim() : '';

    if (itemId && !itemType) {
      return NextResponse.json(
        { success: false, message: 'itemType must be "Cartons" or "Kilos" when itemId is provided' },
        { status: 400 }
      );
    }

    if (itemId && !mongoose.Types.ObjectId.isValid(itemId)) {
      return NextResponse.json(
        { success: false, message: 'Invalid itemId' },
        { status: 400 }
      );
    }

    if (preferredCode && !/^[a-zA-Z0-9._-]{3,64}$/.test(preferredCode)) {
      return NextResponse.json(
        {
          success: false,
          message: 'preferredCode must be 3-64 characters (letters, digits, ., _, or -)',
        },
        { status: 400 }
      );
    }

    await dbConnect();

    let candidate = '';
    if (preferredCode) {
      const [inStock, inProduct] = await Promise.all([
        Stock.findOne(
          itemId && itemType === 'Cartons'
            ? { _id: { $ne: itemId }, barcode: preferredCode }
            : { barcode: preferredCode }
        )
          .select('_id')
          .lean(),
        Product.findOne(
          itemId && itemType === 'Kilos'
            ? { _id: { $ne: itemId }, barcode: preferredCode }
            : { barcode: preferredCode }
        )
          .select('_id')
          .lean(),
      ]);
      if (inStock || inProduct) {
        return NextResponse.json(
          { success: false, message: `Barcode "${preferredCode}" is already in use` },
          { status: 409 }
        );
      }
      candidate = preferredCode;
    } else {
      // Generate a unique EAN-13 not currently used by any Stock or Product
      for (let attempt = 0; attempt < 10; attempt++) {
        const code = generateEan13();
        const [inStock, inProduct] = await Promise.all([
          Stock.exists({ barcode: code }),
          Product.exists({ barcode: code }),
        ]);
        if (!inStock && !inProduct) {
          candidate = code;
          break;
        }
      }
    }

    if (!candidate) {
      return NextResponse.json(
        { success: false, message: 'Could not generate a unique barcode; please retry' },
        { status: 500 }
      );
    }

    // Optionally assign immediately to an existing stock/product item
    if (itemId && itemType) {
      if (itemType === 'Cartons') {
        const updated = await Stock.findByIdAndUpdate(
          itemId,
          { $set: { barcode: candidate } },
          { new: true, runValidators: true }
        ).lean();
        if (!updated) {
          return NextResponse.json({ success: false, message: 'Stock item not found' }, { status: 404 });
        }
      } else {
        const updated = await Product.findByIdAndUpdate(
          itemId,
          { $set: { barcode: candidate } },
          { new: true, runValidators: true }
        ).lean();
        if (!updated) {
          return NextResponse.json({ success: false, message: 'Product not found' }, { status: 404 });
        }
      }
    }

    return NextResponse.json({ success: true, barcode: candidate });
  } catch (error: unknown) {
    if ((error as { code?: number })?.code === 11000) {
      return NextResponse.json(
        { success: false, message: 'Barcode is already in use; please retry' },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { success: false, message: 'Failed to generate barcode' },
      { status: 500 }
    );
  }
}
