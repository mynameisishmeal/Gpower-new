import { NextResponse } from 'next/server';
import dbConnect from '@/lib/mongodb';
import Customer from '@/models/Customer';
import { checkServerPermission } from '@/lib/auth/serverAuth';
import { hasInvalidWhitespace, normalizeName } from '@/lib/dateUtils';

export async function POST(request: Request) {
  try {
    const auth = await checkServerPermission(request, 'canManageCustomers');
    if (!auth.authorized) {
      return auth.response!;
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'Invalid request body' },
        { status: 400 }
      );
    }

    const rawName = typeof body.name === 'string' ? body.name : '';
    const name = normalizeName(rawName);
    const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : undefined;
    const email = typeof body.email === 'string' && body.email.trim() ? body.email.trim().toLowerCase() : undefined;
    const address = typeof body.address === 'string' ? body.address.trim() : undefined;

    if (!name) {
      return NextResponse.json(
        { success: false, error: 'Customer name is required' },
        { status: 400 }
      );
    }
    if (hasInvalidWhitespace(rawName)) {
      return NextResponse.json(
        { success: false, error: 'Customer name cannot start/end with spaces or contain extra spaces' },
        { status: 400 }
      );
    }

    await dbConnect();

    // Case-insensitive exact lookup using collated index (no RegExp injection)
    const existingCustomer = await Customer.findOne({ name })
      .collation({ locale: 'en', strength: 2 })
      .select('_id name')
      .lean();

    if (existingCustomer) {
      return NextResponse.json(
        {
          success: false,
          error: 'Customer already exists',
          message: `Customer "${existingCustomer.name}" already exists`,
        },
        { status: 409 }
      );
    }

    if (phone) {
      const existingPhone = await Customer.findOne({ phone }).select('_id name').lean();
      if (existingPhone) {
        return NextResponse.json(
          {
            success: false,
            error: 'Phone number already exists',
            message: `Phone number already registered to "${existingPhone.name}"`,
          },
          { status: 409 }
        );
      }
    }

    const customer = await Customer.create({
      name,
      ...(phone ? { phone } : {}),
      ...(email ? { email } : {}),
      ...(address ? { address } : {}),
    });

    return NextResponse.json({ success: true, customer }, { status: 201 });
  } catch (error: unknown) {
    const errObj = error as { code?: number };
    if (errObj?.code === 11000) {
      return NextResponse.json(
        { success: false, error: 'Customer with this name or phone already exists' },
        { status: 409 }
      );
    }
    return NextResponse.json(
      { success: false, error: 'Failed to create customer' },
      { status: 500 }
    );
  }
}
