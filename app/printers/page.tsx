'use client';

import { useState, useEffect, useCallback } from 'react';
import Navigation from '@/components/Navigation';
import { useToast } from '@/components/Toast';
import { usePageGuard } from '@/lib/auth/usePageGuard';
import { Printer, Copy, Loader2 } from 'lucide-react';

interface PrinterData {
  _id: string;
  email: string;
  serviceUUID: string;
  characteristicUUID: string;
  printerName?: string;
  printerType?: 'bluetooth' | 'wired' | 'network';
  isOwned: boolean;
}

export default function PrintersPage() {
  const { showToast, ToastContainer } = useToast();
  const { isAuthorized, loading: authLoading } = usePageGuard({
    requiredPermission: 'canManagePrinters',
    redirectTo: '/dashboard',
  });

  const [printers, setPrinters] = useState<PrinterData[]>([]);
  const [loading, setLoading] = useState(true);
  const [cloningId, setCloningId] = useState<string | null>(null);

  const fetchPrinters = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/printers/list');
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        showToast(data.error || 'Failed to load printers', 'error');
        setPrinters([]);
        return;
      }
      setPrinters(Array.isArray(data.printers) ? data.printers : []);
    } catch {
      showToast('Failed to load printers', 'error');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    let active = true;
    const load = async () => {
      try {
        const res = await fetch('/api/printers/list');
        const data = await res.json().catch(() => ({}));
        if (!active) return;
        if (!res.ok || !data.success) {
          showToast(data.error || 'Failed to load printers', 'error');
          setPrinters([]);
          return;
        }
        setPrinters(Array.isArray(data.printers) ? data.printers : []);
      } catch {
        if (active) showToast('Failed to load printers', 'error');
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    return () => {
      active = false;
    };
  }, [isAuthorized, showToast]);

  const clonePrinter = async (printerId: string) => {
    setCloningId(printerId);
    try {
      const res = await fetch('/api/printers/clone', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ printerId }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        // Sync cloned printer configuration into localStorage so POS uses it immediately
        const cloned = data.printer as PrinterData | undefined;
        if (cloned) {
          if (cloned.serviceUUID) {
            localStorage.setItem('serviceUUID', cloned.serviceUUID);
          }
          if (cloned.characteristicUUID) {
            localStorage.setItem('characteristicUUID', cloned.characteristicUUID);
          }
          if (cloned.printerName) {
            localStorage.setItem('wiredPrinterName', cloned.printerName);
          }
          if (cloned.printerType === 'wired') {
            localStorage.setItem('printerType', 'wired');
          } else if (cloned.serviceUUID && cloned.characteristicUUID) {
            localStorage.setItem('printerType', 'wireless');
          }
        }
        showToast('Printer cloned and applied to this device!', 'success');
        await fetchPrinters();
      } else {
        showToast(data.error || 'Failed to clone printer', 'error');
      }
    } catch {
      showToast('Network error cloning printer', 'error');
    } finally {
      setCloningId(null);
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
      </div>
    );
  }

  return (
    <>
      <ToastContainer />
      <Navigation />
      <div className="min-h-screen bg-gray-50 p-6">
        <div className="max-w-7xl mx-auto">
          <div className="bg-white rounded-xl shadow-sm border border-slate-200/80 p-6">
            <div className="flex items-center gap-3 mb-6">
              <Printer className="h-8 w-8 text-blue-600" />
              <h1 className="text-3xl font-bold text-gray-900">Available Printers</h1>
            </div>

            {loading ? (
              <div className="flex flex-col items-center justify-center py-12">
                <Loader2 className="h-10 w-10 text-blue-600 animate-spin mb-3" />
                <div className="text-gray-500">Loading printers...</div>
              </div>
            ) : printers.length === 0 ? (
              <div className="text-center py-12">
                <Printer className="h-16 w-16 text-gray-300 mx-auto mb-4" />
                <p className="text-gray-500 text-lg">No printers found in database</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {printers.map((printer) => (
                  <div
                    key={printer._id}
                    className={`rounded-lg p-6 shadow-sm border transition-shadow ${
                      printer.isOwned
                        ? 'bg-green-50 border-green-500'
                        : 'bg-white border-slate-200/80 hover:shadow-md'
                    }`}
                  >
                    <div className="flex items-start justify-between mb-4">
                      <Printer
                        className={`h-8 w-8 ${
                          printer.isOwned ? 'text-green-600' : 'text-gray-600'
                        }`}
                      />
                      {printer.isOwned && (
                        <span className="bg-green-600 text-white text-xs px-2 py-1 rounded-full font-semibold">
                          Your Printer
                        </span>
                      )}
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">Owner</label>
                        <p className="text-sm font-medium text-gray-900">{printer.email}</p>
                      </div>

                      {printer.printerName && (
                        <div>
                          <label className="text-xs font-semibold text-gray-500 uppercase">
                            Wired Printer Name
                          </label>
                          <p className="text-xs font-mono text-gray-700 break-all bg-gray-100 p-2 rounded">
                            {printer.printerName}
                          </p>
                        </div>
                      )}

                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">
                          Service UUID
                        </label>
                        <p className="text-xs font-mono text-gray-700 break-all bg-gray-100 p-2 rounded">
                          {printer.serviceUUID || '(empty - needs configuration)'}
                        </p>
                      </div>

                      <div>
                        <label className="text-xs font-semibold text-gray-500 uppercase">
                          Characteristic UUID
                        </label>
                        <p className="text-xs font-mono text-gray-700 break-all bg-gray-100 p-2 rounded">
                          {printer.characteristicUUID || '(empty - needs configuration)'}
                        </p>
                      </div>

                      {!printer.isOwned &&
                        ((printer.serviceUUID && printer.characteristicUUID) ||
                          printer.printerName) && (
                          <button
                            type="button"
                            onClick={() => void clonePrinter(printer._id)}
                            disabled={cloningId !== null}
                            className="w-full mt-4 bg-blue-600 text-white px-4 py-2 rounded-lg font-semibold hover:bg-blue-700 shadow-sm hover:shadow flex items-center justify-center gap-2 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                          >
                            {cloningId === printer._id ? (
                              <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                              <Copy className="h-4 w-4" />
                            )}
                            {cloningId === printer._id ? 'Cloning...' : 'Clone This Printer'}
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
