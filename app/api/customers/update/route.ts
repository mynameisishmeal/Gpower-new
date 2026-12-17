import { NextResponse } from 'next/server';
import mongoose from 'mongoose';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { hasInvalidWhitespace, normalizeName } from '@/lib/dateUtils';

export async function PUT(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageCustomers');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
    }

    const id = typeof body.id === 'string' ? body.id : '';
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Valid customer ID is required' }, { status: 400 });
    }

    const setUpdates: Record<string, unknown> = {};
    const unsetUpdates: Record<string, 1> = {};

    if (body.name !== undefined) {
      const rawName = typeof body.name === 'string' ? body.name : '';
      const name = normalizeName(rawName);
      if (!name) {
        return NextResponse.json({ error: 'Customer name cannot be empty' }, { status: 400 });
      }
      if (hasInvalidWhitespace(rawName)) {
        return NextResponse.json(
          { error: 'Customer name cannot start/end with spaces or contain extra spaces' },
          { status: 400 }
        );
      }
      setUpdates.name = name;
    }

    if (body.email !== undefined) {
      if (body.email !== null && typeof body.email !== 'string') {
        return NextResponse.json({ error: 'Email must be a string' }, { status: 400 });
      }
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      if (email) {
        setUpdates.email = email;
      } else {
        unsetUpdates.email = 1;
      }
    }

    if (body.phone !== undefined) {
      if (body.phone !== null && typeof body.phone !== 'string') {
        return NextResponse.json({ error: 'Phone must be a string' }, { status: 400 });
      }
      const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
      if (phone) {
        setUpdates.phone = phone;
      } else {
        unsetUpdates.phone = 1;
      }
    }

    if (body.address !== undefined) {
      if (body.address !== null && typeof body.address !== 'string') {
        return NextResponse.json({ error: 'Address must be a string' }, { status: 400 });
      }
      setUpdates.address = typeof body.address === 'string' ? body.address.trim() : '';
    }

    const updateOp: Record<string, unknown> = {};
    if (Object.keys(setUpdates).length > 0) updateOp.$set = setUpdates;
    if (Object.keys(unsetUpdates).length > 0) updateOp.$unset = unsetUpdates;

    if (Object.keys(updateOp).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
    }

    await dbConnect();

    const updated = await Customer.findByIdAndUpdate(id, updateOp, {
      new: true,
      runValidators: true,
    }).lean();

    if (!updated) {
      return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, customer: updated });
  } catch (error: unknown) {
    const errObj = error as { code?: number };
    if (errObj?.code === 11000) {
      return NextResponse.json(
        { error: 'Another customer already uses this name or phone number' },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: 'Failed to update customer' }, { status: 500 });
  }
}
