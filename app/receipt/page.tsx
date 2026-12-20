'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { isSuperAdminRole, usePageGuard } from '@/lib/auth/usePageGuard';

interface SaleRow {
  _id?: string;
  productname: string;
  productprice: string | number;
  productquantity: string | number;
  producttotal: string | number;
  paymentmethod?: string;
  saletype?: string;
  saledate?: string;
  seller?: string;
  deviceName?: string;
  sale_no?: number;
  discount?: number;
  customerName?: string;
}

interface GroupedItem {
  key: string;
  productname: string;
  productprice: number;
  productquantity: number;
  producttotal: number;
  saletype: string;
}

interface ReceiptMeta {
  sharedid: string;
  saledate: string;
  seller: string;
  deviceName?: string;
  sale_no: number | string;
  customerName?: string;
  discount: number;
}

function ReceiptContent() {
  const { isAuthorized, loading: authLoading, role, permissions } = usePageGuard({
    requiredAnyPermission: ['canViewSales', 'canSell', 'canManageReceipts'],
    redirectTo: '/dashboard',
  });
  const canReprint = isSuperAdminRole(role) || permissions.canReprint === true;
  const searchParams = useSearchParams();
  const [receipt, setReceipt] = useState<ReceiptMeta | null>(null);
  const [sales, setSales] = useState<SaleRow[]>([]);
  const [storeInfo, setStoreInfo] = useState({
    storeName: 'Gpower Frozen Foods',
    storeAddress: '',
    receiptFooter: 'Thank you for your business!',
    receiptDisclaimer: '',
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const sharedid = searchParams.get('id')?.trim();

    const load = async () => {
      setLoading(true);
      setError(null);
      setReceipt(null);
      setSales([]);

      if (!sharedid) {
        setError('No receipt ID was provided.');
        setLoading(false);
        return;
      }

      try {
        const [res, settingsRes] = await Promise.all([
          fetch(`/api/receipt/view?id=${encodeURIComponent(sharedid)}`),
          fetch('/api/settings/get').catch(() => null),
        ]);
        const data = await res.json().catch(() => ({}));
        if (!active) return;

        if (settingsRes?.ok) {
          const settingsData = await settingsRes.json().catch(() => ({}));
          if (active && settingsData.success && settingsData.settings) {
            setStoreInfo({
              storeName: settingsData.settings.storeName || 'Gpower Frozen Foods',
              storeAddress: settingsData.settings.storeAddress || '',
              receiptFooter: settingsData.settings.receiptFooter || 'Thank you for your business!',
              receiptDisclaimer: settingsData.settings.receiptDisclaimer || '',
            });
          }
        }

        if (!res.ok) {
          setError(data.error || 'Receipt not found.');
          setLoading(false);
          return;
        }

        const rows: SaleRow[] = Array.isArray(data.sales) ? data.sales : [];
        if (rows.length === 0) {
          setError('Receipt not found.');
          setLoading(false);
          return;
        }

        setSales(rows);
        const first = rows[0];
        const maxDiscount = rows.reduce((m, r) => Math.max(m, Number(r.discount) || 0), 0);
        setReceipt({
          sharedid,
          saledate: first.saledate || '',
          seller: first.seller || '',
          deviceName: first.deviceName || '',
          sale_no: first.sale_no ?? '',
          customerName: first.customerName,
          discount: maxDiscount,
        });
      } catch {
        if (active) setError('Failed to load receipt. Please try again.');
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();

    return () => {
      active = false;
    };
  }, [searchParams, isAuthorized]);

  if (authLoading || !isAuthorized || loading) {
    return <div className="p-6 text-center text-gray-600">Loading receipt...</div>;
  }

  if (error || !receipt) {
    return (
      <div className="p-6 max-w-xl mx-auto text-center">
        <p className="text-red-600 font-semibold mb-4">{error || 'Receipt not found.'}</p>
        <Link href="/sales/history" className="text-blue-600 hover:underline font-medium">
          Back to Sales History
        </Link>
      </div>
    );
  }

  // Group split-payment rows by line item; show pre-discount price * qty per line so Subtotal - Discount = Total
  const itemMap = new Map<string, GroupedItem>();
  const paymentBreakdown = new Map<string, number>();

  for (const row of sales) {
    const method = (row.paymentmethod || 'cash').toLowerCase();
    const rowTotal = parseFloat(String(row.producttotal)) || 0;
    paymentBreakdown.set(method, (paymentBreakdown.get(method) || 0) + rowTotal);

    const price = parseFloat(String(row.productprice)) || 0;
    const qty = parseFloat(String(row.productquantity)) || 0;
    const type = row.saletype || 'Cartons';
    const key = `${row.productname}|${type}|${price}|${qty}`;

    if (!itemMap.has(key)) {
      const lineTotal = Math.round((price * qty + Number.EPSILON) * 100) / 100;
      itemMap.set(key, {
        key,
        productname: row.productname,
        productprice: price,
        productquantity: qty,
        producttotal: lineTotal,
        saletype: type,
      });
    }
  }

  const groupedItems = Array.from(itemMap.values());
  const subtotal = Math.round(
    (groupedItems.reduce((sum, item) => sum + item.producttotal, 0) + Number.EPSILON) * 100
  ) / 100;
  const grandTotal = Math.round(
    (sales.reduce((sum, s) => sum + (parseFloat(String(s.producttotal)) || 0), 0) + Number.EPSILON) *
      100
  ) / 100;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-4 flex gap-3 print:hidden">
        {canReprint && (
          <button
            type="button"
            onClick={() => window.print()}
            className="bg-blue-600 text-white px-4 py-2 rounded hover:bg-blue-700"
          >
            Print Receipt
          </button>
        )}
        <Link
          href="/sales/history"
          className="bg-gray-200 text-gray-800 px-4 py-2 rounded hover:bg-gray-300"
        >
          Back to History
        </Link>
      </div>

      <div className="border p-6 bg-white">
        <div className="text-center mb-6">
          <h1 className="text-2xl font-bold">{storeInfo.storeName}</h1>
          {storeInfo.storeAddress && (
            <p className="text-xs text-gray-600 mt-1 whitespace-pre-line">{storeInfo.storeAddress}</p>
          )}
          <p className="text-sm mt-1">Receipt #{receipt.sale_no}</p>
        </div>

        <div className="mb-4 text-sm space-y-1">
          <p>
            <strong>Date:</strong> {receipt.saledate}
          </p>
          <p>
            <strong>Seller:</strong> {receipt.seller}
          </p>
          {receipt.deviceName && (
            <p>
              <strong>Device:</strong> {receipt.deviceName}
            </p>
          )}
          {receipt.customerName && (
            <p>
              <strong>Customer:</strong> {receipt.customerName}
            </p>
          )}
          <p>
            <strong>Receipt ID:</strong> {receipt.sharedid}
          </p>
        </div>

        <table className="w-full mb-4 text-sm">
          <thead>
            <tr className="border-b">
              <th className="text-left p-2">Item</th>
              <th className="text-right p-2">Price</th>
              <th className="text-right p-2">Qty</th>
              <th className="text-right p-2">Total</th>
            </tr>
          </thead>
          <tbody>
            {groupedItems.map((item) => (
              <tr key={item.key} className="border-b">
                <td className="p-2">{item.productname}</td>
                <td className="text-right p-2">₦{item.productprice.toLocaleString()}</td>
                <td className="text-right p-2">
                  {item.productquantity} {item.saletype === 'Kilos' ? 'KG' : 'Cartons'}
                </td>
                <td className="text-right p-2">₦{item.producttotal.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="text-right text-sm text-gray-700 mb-1">
          Subtotal: ₦{subtotal.toFixed(2)}
        </div>

        {receipt.discount > 0 && (
          <div className="text-right text-sm text-gray-700 mb-1">
            Discount: -₦{receipt.discount.toFixed(2)}
          </div>
        )}

        <div className="text-right font-bold text-lg mb-4">Total: ₦{grandTotal.toFixed(2)}</div>

        <div className="border-t pt-3 mb-4 text-sm">
          <p className="font-semibold mb-1">Payment Breakdown:</p>
          {Array.from(paymentBreakdown.entries()).map(([method, amount]) => (
            <div key={method} className="flex justify-between capitalize">
              <span>{method}</span>
              <span>₦{amount.toFixed(2)}</span>
            </div>
          ))}
        </div>

        <div className="text-center text-sm mt-6 space-y-1">
          <p>{storeInfo.receiptFooter}</p>
          {storeInfo.receiptDisclaimer && (
            <p className="text-xs text-gray-500">{storeInfo.receiptDisclaimer}</p>
          )}
        </div>
      </div>
    </div>
  );
}

export default function ReceiptPage() {
  return (
    <Suspense fallback={<div className="p-6">Loading...</div>}>
      <ReceiptContent />
    </Suspense>
  );
}
