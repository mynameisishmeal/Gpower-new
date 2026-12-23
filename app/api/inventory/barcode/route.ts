import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Stock from '@/models/Stock';
import Product from '@/models/Product';
import { checkAnyServerPermission, checkServerPermission } from '@/lib/auth/serverAuth';
import { generateUniqueSerialBarcode } from '@/lib/barcode';
import {
  canBypassVisibilityForInventory,
  isCatalogItemHidden,
  resolveEffectiveCatalogRestrictions,
} from '@/lib/catalogVisibility';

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
      candidate = await generateUniqueSerialBarcode();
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
