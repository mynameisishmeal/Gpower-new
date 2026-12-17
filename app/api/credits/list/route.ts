import { NextRequest, NextResponse } from 'next/server';
import connectDB from '@/lib/mongodb';
import Credit from '@/models/Credit';
import { checkAnyServerPermission } from '@/lib/auth/serverAuth';
import { roundCurrency } from '@/lib/dateUtils';

const VALID_STATUSES = new Set(['pending', 'partial', 'paid']);

export async function GET(req: NextRequest) {
  try {
    const auth = await checkAnyServerPermission(req, ['canViewFinance', 'canManageFinance']);
    if (!auth.authorized) {
      return auth.response!;
    }

    await connectDB();
    const { searchParams } = new URL(req.url);
    const customerId = searchParams.get('customerId')?.trim();
    const status = searchParams.get('status')?.trim();

    const baseFilter: Record<string, unknown> = {};
    if (customerId) baseFilter.customerId = customerId;

    const filter: Record<string, unknown> = { ...baseFilter };
    if (status && status !== 'all') {
      if (!VALID_STATUSES.has(status)) {
        return NextResponse.json(
          { success: false, message: 'Invalid status filter' },
          { status: 400 }
        );
      }
      filter.status = status;
    }

    const [credits, summaryAgg] = await Promise.all([
      Credit.find(filter).sort({ createdAt: -1 }).lean(),
      Credit.aggregate([
        { $match: baseFilter },
        {
          $group: {
            _id: null,
            totalOutstanding: {
              $sum: { $max: [0, { $ifNull: ['$amountRemaining', 0] }] },
            },
            pendingCount: {
              $sum: { $cond: [{ $eq: ['$status', 'pending'] }, 1, 0] },
            },
            partialCount: {
              $sum: { $cond: [{ $eq: ['$status', 'partial'] }, 1, 0] },
            },
            paidCount: {
              $sum: { $cond: [{ $eq: ['$status', 'paid'] }, 1, 0] },
            },
          },
        },
      ]),
    ]);

    const agg = summaryAgg[0];
    return NextResponse.json({
      success: true,
      credits,
      summary: {
        totalOutstanding: roundCurrency(agg?.totalOutstanding || 0),
        pendingCount: agg?.pendingCount || 0,
        partialCount: agg?.partialCount || 0,
        paidCount: agg?.paidCount || 0,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: 'Failed to load credits' },
      { status: 500 }
    );
  }
}
