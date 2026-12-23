'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Navigation from '@/components/Navigation';
import { Trash2, Bluetooth, Printer, TestTube2 } from 'lucide-react';
import { BluetoothPrinter } from '@/lib/bluetooth';
import { formatReceiptWithSettings } from '@/lib/receiptFormatter';
import {
  DEFAULT_STORE_TIMEZONE,
  formatDateDMYInTimeZone,
  formatTime12h,
} from '@/lib/dateUtils';
import { useToast } from '@/components/Toast';
import { SearchableSelect } from '@/components/SearchableSelect';
import { usePageGuard } from '@/lib/auth/usePageGuard';

interface Product {
  _id: string;
  productname: string;
  category?: string;
  productprice: number;
  productweight: number;
  productquantity: number;
}

interface Stock {
  _id: string;
  stockname: string;
  category?: string;
  stockprice: number;
  stockweight: number;
  stockquantity: number;
}

interface CartItem {
  id: string;
  itemId: string;
  name: string;
  price: number;
  quantity: number;
  total: number;
  type: 'carton' | 'piece';
}

type PaymentMethodKey = 'cash' | 'transfer' | 'card' | 'credit';

interface PaymentMethodsState {
  cash: { checked: boolean; amount: string };
  transfer: { checked: boolean; amount: string };
  card: { checked: boolean; amount: string };
  credit: { checked: boolean; amount: string };
}

const EMPTY_PAYMENTS: PaymentMethodsState = {
  cash: { checked: false, amount: '' },
  transfer: { checked: false, amount: '' },
  card: { checked: false, amount: '' },
  credit: { checked: false, amount: '' },
};

function round2(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export default function SellMixedPage() {
  const { isAuthorized, loading: authLoading, currentUser } = usePageGuard({
    requiredPermission: 'canSell',
    redirectTo: '/dashboard',
  });
  const { showToast, ToastContainer } = useToast();

  const [products, setProducts] = useState<Product[]>([]);
  const [stock, setStock] = useState<Stock[]>([]);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customers, setCustomers] = useState<string[]>([]);
  const [selectedItem, setSelectedItem] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [discount, setDiscount] = useState('');
  const [saleType, setSaleType] = useState<'carton' | 'piece'>('carton');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [printerMode, setPrinterMode] = useState<'wireless' | 'wired' | 'test'>('wireless');
  const [wiredPrinterName, setWiredPrinterName] = useState<string>('');
  const [bluetoothConnected, setBluetoothConnected] = useState(false);
  const [bluetoothDeviceName, setBluetoothDeviceName] = useState<string | null>(null);
  const [connectingBluetooth, setConnectingBluetooth] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [receiptSettings, setReceiptSettings] = useState({
    storeName: 'GPOWER CRM',
    storeAddress: '',
    receiptFooter: 'Thank you!',
    receiptDisclaimer: '',
    showDateTime: true,
    showSeller: true,
    showCustomer: true,
    showDiscount: true,
    showPaymentMethod: true,
    storeNameSize: 3,
    addressSize: 0,
    itemsSize: 0,
    priceSize: 0,
    totalSize: 2,
    footerSize: 0,
    autoCut: true,
    paperWidth: 58 as 58 | 80,
    timezone: DEFAULT_STORE_TIMEZONE,
  });
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethodsState>(EMPTY_PAYMENTS);

  const bluetoothPrinterRef = useRef<BluetoothPrinter | null>(null);
  const lastPrinterConfigRef = useRef<string>('');
  const restoredToastShownRef = useRef(false);

  const loadPrinterMode = useCallback(async () => {
    const mode = (localStorage.getItem('printerType') || 'wireless') as
      | 'wireless'
      | 'wired'
      | 'test';
    const wiredName = localStorage.getItem('wiredPrinterName') || '';
    const serviceUUID = localStorage.getItem('serviceUUID') || '';
    const characteristicUUID = localStorage.getItem('characteristicUUID') || '';

    setPrinterMode(mode);
    setWiredPrinterName(wiredName);

    const configKey = `${mode}|${serviceUUID}|${characteristicUUID}`;
    if (mode !== 'wireless') {
      setBluetoothConnected(false);
      lastPrinterConfigRef.current = configKey;
      return;
    }

    if (lastPrinterConfigRef.current === configKey && bluetoothPrinterRef.current) {
      const live = bluetoothPrinterRef.current.isConnected();
      setBluetoothConnected(live);
      setBluetoothDeviceName(live ? bluetoothPrinterRef.current.getDeviceName() : null);
      return;
    }

    lastPrinterConfigRef.current = configKey;
    const printer = new BluetoothPrinter(serviceUUID || undefined, characteristicUUID || undefined);
    bluetoothPrinterRef.current = printer;

    const restored = await printer.tryRestoreConnection();
    setBluetoothConnected(restored);
    setBluetoothDeviceName(restored ? printer.getDeviceName() : null);
    if (restored && !restoredToastShownRef.current) {
      restoredToastShownRef.current = true;
      showToast('Bluetooth connection restored!', 'success');
    }
  }, [showToast]);

  useEffect(() => {
    if (!isAuthorized) return;
    void loadPrinterMode();

    const handleStorageChange = (e: StorageEvent) => {
      if (
        e.key === 'printerType' ||
        e.key === 'wiredPrinterName' ||
        e.key === 'serviceUUID' ||
        e.key === 'characteristicUUID'
      ) {
        void loadPrinterMode();
      }
    };

    const handleFocus = () => {
      void loadPrinterMode();
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', handleFocus);
    };
  }, [isAuthorized, loadPrinterMode]);

  const fetchProducts = useCallback(async () => {
    try {
      const res = await fetch('/api/products/list');
      if (!res.ok) return;
      const data = await res.json();
      setProducts(Array.isArray(data.products) ? data.products : []);
    } catch {
      showToast('Failed to load products', 'error');
    }
  }, [showToast]);

  const fetchStock = useCallback(async () => {
    try {
      const res = await fetch('/api/stock/list');
      if (!res.ok) return;
      const data = await res.json();
      setStock(Array.isArray(data.stocks) ? data.stocks : []);
    } catch {
      showToast('Failed to load stock', 'error');
    }
  }, [showToast]);

  const fetchCustomers = useCallback(async () => {
    try {
      const res = await fetch('/api/customers/list');
      if (!res.ok) return;
      const data = await res.json();
      const names = Array.isArray(data.customers)
        ? data.customers
            .map((c: { name?: string }) => c?.name)
            .filter((n: unknown): n is string => typeof n === 'string' && n.trim().length > 0)
        : [];
      setCustomers(names);
    } catch {
      // non-fatal
    }
  }, []);

  const fetchReceiptSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/get');
      if (!res.ok) return;
      const data = await res.json();
      if (data.success && data.settings) {
        setReceiptSettings({
          storeName: data.settings.storeName || 'GPOWER CRM',
          storeAddress: data.settings.storeAddress || '',
          receiptFooter: data.settings.receiptFooter || 'Thank you!',
          receiptDisclaimer: data.settings.receiptDisclaimer || '',
          showDateTime: data.settings.showDateTime ?? true,
          showSeller: data.settings.showSeller ?? true,
          showCustomer: data.settings.showCustomer ?? true,
          showDiscount: data.settings.showDiscount ?? true,
          showPaymentMethod: data.settings.showPaymentMethod ?? true,
          storeNameSize: data.settings.storeNameSize ?? 3,
          addressSize: data.settings.addressSize ?? 0,
          itemsSize: data.settings.itemsSize ?? 0,
          priceSize: data.settings.priceSize ?? 0,
          totalSize: data.settings.totalSize ?? 2,
          footerSize: data.settings.footerSize ?? 0,
          autoCut: data.settings.autoCut ?? true,
          paperWidth: data.settings.paperWidth === 80 ? 80 : 58,
          timezone:
            typeof data.settings.timezone === 'string' && data.settings.timezone.trim()
              ? data.settings.timezone.trim()
              : DEFAULT_STORE_TIMEZONE,
        });
      }
    } catch {
      // use defaults
    }
  }, []);

  useEffect(() => {
    if (!isAuthorized) return;
    void Promise.all([fetchProducts(), fetchStock(), fetchCustomers(), fetchReceiptSettings()]);
  }, [isAuthorized, fetchProducts, fetchStock, fetchCustomers, fetchReceiptSettings]);

  const subtotal = round2(cart.reduce((sum, item) => sum + item.total, 0));
  const rawDiscount = parseFloat(discount);
  const validDiscount =
    Number.isFinite(rawDiscount) && rawDiscount > 0 ? Math.min(round2(rawDiscount), subtotal) : 0;
  const total = round2(Math.max(0, subtotal - validDiscount));
  const paymentTotal = round2(
    Object.values(paymentMethods).reduce(
      (sum, pm) => sum + (pm.checked ? Number(pm.amount) || 0 : 0),
      0
    )
  );
  const remaining = round2(total - paymentTotal);

  // Sync payment methods cleanly when cart/discount changes without corrupting split payments
  const syncPaymentsForTotal = useCallback((nextTotal: number, cartLength: number) => {
    if (cartLength === 0) {
      setPaymentMethods(EMPTY_PAYMENTS);
      return;
    }

    setPaymentMethods((prev) => {
      const checkedKeys = (Object.keys(prev) as PaymentMethodKey[]).filter((k) => prev[k].checked);
      if (checkedKeys.length === 0) {
        return {
          ...EMPTY_PAYMENTS,
          cash: { checked: true, amount: nextTotal.toString() },
        };
      }
      if (checkedKeys.length === 1) {
        const onlyKey = checkedKeys[0];
        return {
          ...prev,
          [onlyKey]: { checked: true, amount: nextTotal.toString() },
        };
      }
      // Multiple split methods active: leave amounts intact so cashier sees exact remaining/overpayment
      return prev;
    });
  }, []);

  const updateCartAndSync = (nextCart: CartItem[], nextDiscountStr: string = discount) => {
    setCart(nextCart);
    const nextSub = round2(nextCart.reduce((s, item) => s + item.total, 0));
    const parsedDisc = parseFloat(nextDiscountStr);
    const clampedDisc =
      Number.isFinite(parsedDisc) && parsedDisc > 0 ? Math.min(round2(parsedDisc), nextSub) : 0;
    const nextTot = round2(Math.max(0, nextSub - clampedDisc));
    syncPaymentsForTotal(nextTot, nextCart.length);
  };

  const getCartonQtyInCart = (stockId: string, list: CartItem[] = cart): number => {
    return round2(
      list
        .filter((c) => c.type === 'carton' && c.itemId === stockId)
        .reduce((sum, c) => sum + c.quantity, 0)
    );
  };

  const hiddenTypes = currentUser?.effectiveCatalogRestrictions?.hiddenSaleTypes || [];
  const cartonsHidden = hiddenTypes.includes('Cartons');
  const kilosHidden = hiddenTypes.includes('Kilos');
  const effectiveSaleType: 'carton' | 'piece' =
    saleType === 'carton' && cartonsHidden && !kilosHidden
      ? 'piece'
      : saleType === 'piece' && kilosHidden && !cartonsHidden
      ? 'carton'
      : saleType;

  const addToCart = () => {
    if (!selectedItem) return;

    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      showToast('Quantity must be greater than 0', 'error');
      return;
    }

    if (effectiveSaleType === 'carton') {
      const item = stock.find((s) => s._id === selectedItem);
      if (!item) return;

      const existingQty = getCartonQtyInCart(item._id);
      const nextTotalQty = round2(existingQty + qty);
      if (nextTotalQty > item.stockquantity) {
        showToast(
          `Insufficient stock! Only ${item.stockquantity} cartons available (${existingQty} already in cart)`,
          'error'
        );
        return;
      }

      const existingIdx = cart.findIndex((c) => c.type === 'carton' && c.itemId === item._id);
      let nextCart: CartItem[];
      if (existingIdx >= 0) {
        nextCart = cart.map((c, idx) =>
          idx === existingIdx
            ? {
                ...c,
                quantity: nextTotalQty,
                total: round2(c.price * nextTotalQty),
              }
            : c
        );
      } else {
        nextCart = [
          ...cart,
          {
            id: `carton-${item._id}-${Date.now()}`,
            itemId: item._id,
            name: item.stockname,
            price: item.stockprice,
            quantity: round2(qty),
            total: round2(item.stockprice * qty),
            type: 'carton',
          },
        ];
      }
      updateCartAndSync(nextCart);
    } else {
      const item = products.find((p) => p._id === selectedItem);
      if (!item) return;

      const existingIdx = cart.findIndex((c) => c.type === 'piece' && c.itemId === item._id);
      let nextCart: CartItem[];
      if (existingIdx >= 0) {
        const nextQty = round2(cart[existingIdx].quantity + qty);
        nextCart = cart.map((c, idx) =>
          idx === existingIdx
            ? { ...c, quantity: nextQty, total: round2(c.price * nextQty) }
            : c
        );
      } else {
        nextCart = [
          ...cart,
          {
            id: `piece-${item._id}-${Date.now()}`,
            itemId: item._id,
            name: item.productname,
            price: item.productprice,
            quantity: round2(qty),
            total: round2(item.productprice * qty),
            type: 'piece',
          },
        ];
      }
      updateCartAndSync(nextCart);
    }

    setSelectedItem('');
    setQuantity('1');
  };

  const handleAdjustCartQty = (itemId: string, delta: number) => {
    const target = cart.find((c) => c.id === itemId);
    if (!target) return;

    let newQty: number;
    if (delta < 0) {
      if (target.quantity <= 0.5) {
        newQty = Math.max(0.01, round2(target.quantity - 0.1));
      } else {
        newQty = Math.max(0.5, round2(target.quantity + delta));
      }
    } else {
      newQty = round2(target.quantity + delta);
    }

    if (target.type === 'carton' && newQty > target.quantity) {
      const stockItem = stock.find((s) => s._id === target.itemId);
      const otherQty = round2(getCartonQtyInCart(target.itemId) - target.quantity);
      if (stockItem && round2(otherQty + newQty) > stockItem.stockquantity) {
        showToast(
          `Insufficient stock! Only ${stockItem.stockquantity} cartons available`,
          'error'
        );
        return;
      }
    }

    const nextCart = cart.map((c) =>
      c.id === itemId ? { ...c, quantity: newQty, total: round2(c.price * newQty) } : c
    );
    updateCartAndSync(nextCart);
  };

  const handleRemoveCartItem = (itemId: string) => {
    const nextCart = cart.filter((c) => c.id !== itemId);
    updateCartAndSync(nextCart);
  };

  const clearAll = () => {
    setCart([]);
    setDiscount('');
    setPaymentMethods(EMPTY_PAYMENTS);
  };

  const handleDiscountChange = (val: string) => {
    if (val === '') {
      setDiscount('');
      syncPaymentsForTotal(subtotal, cart.length);
      return;
    }
    const num = parseFloat(val);
    if (!Number.isFinite(num) || num < 0) {
      return;
    }
    if (num > subtotal) {
      showToast('Discount cannot exceed subtotal', 'warning');
      const clamped = subtotal.toString();
      setDiscount(clamped);
      syncPaymentsForTotal(0, cart.length);
      return;
    }
    setDiscount(val);
    syncPaymentsForTotal(round2(subtotal - num), cart.length);
  };

  const handlePaymentCheck = (method: PaymentMethodKey, checked: boolean) => {
    setPaymentMethods((prev) => ({
      ...prev,
      [method]: {
        checked,
        amount: checked ? prev[method].amount || (remaining > 0 ? remaining.toString() : '') : '',
      },
    }));
  };

  const handlePaymentAmount = (method: PaymentMethodKey, amount: string) => {
    if (amount === '') {
      setPaymentMethods((prev) => ({ ...prev, [method]: { ...prev[method], amount: '' } }));
      return;
    }

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 0) {
      return;
    }

    const otherTotal = round2(
      Object.entries(paymentMethods).reduce((sum, [key, pm]) => {
        if (key === method) return sum;
        return sum + (pm.checked ? Number(pm.amount) || 0 : 0);
      }, 0)
    );

    if (round2(otherTotal + numAmount) > total + 0.001) {
      showToast('Payment total cannot exceed sale total!', 'error');
      return;
    }

    setPaymentMethods((prev) => ({
      ...prev,
      [method]: { ...prev[method], amount },
    }));
  };

  const handleBluetoothToggle = async () => {
    if (connectingBluetooth) return;
    const printer = bluetoothPrinterRef.current;
    if (!printer) {
      showToast('Bluetooth printer not initialized', 'error');
      return;
    }

    setConnectingBluetooth(true);
    try {
      if (bluetoothConnected) {
        await printer.disconnect();
        setBluetoothConnected(false);
        setBluetoothDeviceName(null);
        showToast('Bluetooth disconnected', 'success');
      } else {
        showToast('Connecting to Bluetooth printer...', 'warning');
        const connected = await printer.connect();
        if (connected) {
          setBluetoothConnected(true);
          setBluetoothDeviceName(printer.getDeviceName());
          showToast('Bluetooth connected successfully!', 'success');
        } else {
          setBluetoothConnected(false);
          setBluetoothDeviceName(null);
          showToast('Failed to connect to Bluetooth printer', 'error');
        }
      }
    } finally {
      setConnectingBluetooth(false);
    }
  };

  const buildReceiptText = (payload: {
    seller: string;
    deviceName?: string;
    saleNo?: number;
    saledate?: string;
    saletime?: string;
    customer: string;
    items: Array<{ name: string; price: number; quantity: number; total: number; saletype: string }>;
    subtotalVal: number;
    discountVal: number;
    totalVal: number;
    paymentsList: Array<{ method: string; amount: number }>;
  }) => {
    const now = new Date();
    const tz = receiptSettings.timezone || DEFAULT_STORE_TIMEZONE;
    const currentDate = payload.saledate || formatDateDMYInTimeZone(now, tz);
    const currentTime = payload.saletime || formatTime12h(now, tz);
    const cols = receiptSettings.paperWidth === 80 ? 48 : 32;
    const eq = '='.repeat(cols);
    const dash = '-'.repeat(cols);

    let receipt = `\n${eq}\n`;
    receipt += `${receiptSettings.storeName}\n`;
    if (receiptSettings.storeAddress) {
      receipt += `${receiptSettings.storeAddress}\n`;
    }
    receipt += `${eq}\n`;

    if (payload.saleNo) {
      receipt += `Receipt #: ${payload.saleNo}\n`;
    }

    if (receiptSettings.showDateTime) {
      receipt += `Date: ${currentDate}\n`;
      receipt += `Time: ${currentTime}\n`;
    }

    if (receiptSettings.showSeller) {
      receipt += `Seller: ${payload.seller}\n`;
    }

    if (payload.deviceName) {
      receipt += `Device: ${payload.deviceName}\n`;
    }

    receipt += `${eq}\n\n`;

    if (receiptSettings.showCustomer && payload.customer) {
      receipt += `Customer: ${payload.customer}\n\n`;
    }
    receipt += 'ITEMS:\n';
    receipt += `${dash}\n`;

    payload.items.forEach((item) => {
      receipt += `${item.name}\n`;
      receipt += `  ${item.quantity} ${item.saletype === 'Cartons' ? 'x' : 'KG x'} N${item.price.toLocaleString()}\n`;
      receipt += `  Total: N${item.total.toLocaleString()}\n\n`;
    });

    receipt += `${dash}\n`;
    receipt += `Subtotal: N${payload.subtotalVal.toLocaleString()}\n`;
    if (receiptSettings.showDiscount && payload.discountVal > 0) {
      receipt += `Discount: -N${payload.discountVal.toLocaleString()}\n`;
    }
    receipt += `TOTAL: N${payload.totalVal.toLocaleString()}\n`;
    receipt += `${eq}\n`;

    if (receiptSettings.showPaymentMethod && payload.paymentsList.length > 0) {
      receipt += '\nPAYMENT:\n';
      payload.paymentsList.forEach((pm) => {
        if (pm.amount > 0) {
          receipt += `${pm.method.toUpperCase()}: N${pm.amount.toLocaleString()}\n`;
        }
      });
      receipt += `\n${eq}\n`;
    }
    receipt += `${receiptSettings.receiptFooter}\n`;
    if (receiptSettings.receiptDisclaimer) {
      receipt += `${dash}\n`;
      receipt += `${receiptSettings.receiptDisclaimer}\n`;
    }
    receipt += `${eq}\n`;
    return receipt;
  };

  const handleCheckoutAndPrint = async () => {
    if (isProcessing) return;

    if (cart.length === 0) {
      showToast('Cart is empty!', 'warning');
      return;
    }

    const hasPaymentMethod = Object.values(paymentMethods).some((pm) => pm.checked);
    if (!hasPaymentMethod && total > 0) {
      showToast('Please select at least one payment method!', 'error');
      return;
    }

    if (remaining > 0.009) {
      showToast(`Payment incomplete! Remaining: ₦${remaining.toLocaleString()}`, 'error');
      return;
    }
    if (remaining < -0.009) {
      showToast(
        `Payment exceeds total by ₦${Math.abs(remaining).toLocaleString()}! Please adjust amounts.`,
        'error'
      );
      return;
    }

    const hasCredit = paymentMethods.credit.checked && Number(paymentMethods.credit.amount) > 0;
    if (hasCredit && !customerName.trim()) {
      showToast('Customer name is required for credit sales!', 'error');
      return;
    }

    const activeBtPrinter = bluetoothPrinterRef.current;
    if (printerMode === 'wireless' && (!activeBtPrinter || !activeBtPrinter.isConnected())) {
      setBluetoothConnected(false);
      showToast('Bluetooth printer is not connected!', 'error');
      return;
    }

    if (printerMode === 'wired' && !wiredPrinterName.trim()) {
      showToast('Wired printer is not configured. Go to Settings > Profile first.', 'error');
      return;
    }

    setIsProcessing(true);
    const seller = currentUser?.email || 'Unknown';
    const trimmedCustomer = customerName.trim();
    const cartSnapshot = [...cart];

    const salesData = cartSnapshot.map((item) => ({
      itemId: item.itemId,
      Column0: item.name,
      Column1: item.price,
      Column2: item.quantity,
      Column3: item.total,
      saletype: item.type === 'carton' ? 'Cartons' : 'Kilos',
    }));

    const paymentDetails = Object.entries(paymentMethods)
      .filter(([, pm]) => pm.checked && Number(pm.amount) > 0)
      .map(([method, pm]) => ({ method, amount: round2(Number(pm.amount)) }));

    try {
      // Step 1: Save the sale to MongoDB FIRST before printing any receipt
      const saveRes = await fetch('/api/sales/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: salesData,
          paymentDetails,
          discount: validDiscount,
          customerName: trimmedCustomer,
        }),
      });

      const saveResult = await saveRes.json().catch(() => ({}));
      if (!saveRes.ok || !saveResult.success) {
        showToast(saveResult.message || saveResult.error || 'Sale failed! Please try again.', 'error');
        return;
      }

      if (saveResult.data?.datentime) {
        localStorage.setItem('lastSaleTime', saveResult.data.datentime);
      }

      // Build authoritative receipt text from server response (accurate prices, totals & saleNo)
      const serverItems = Array.isArray(saveResult.data?.items)
        ? saveResult.data.items
        : cartSnapshot.map((it) => ({
            name: it.name,
            price: it.price,
            quantity: it.quantity,
            total: it.total,
            saletype: it.type === 'carton' ? 'Cartons' : 'Kilos',
          }));
      const serverPayments = Array.isArray(saveResult.data?.payments)
        ? saveResult.data.payments
        : paymentDetails;
      const receiptText = buildReceiptText({
        seller,
        deviceName: saveResult.data?.deviceName || currentUser?.device?.deviceName || '',
        saleNo: saveResult.data?.saleNo,
        saledate: saveResult.data?.saledate,
        saletime: saveResult.data?.saletime,
        customer: saveResult.data?.customerName || trimmedCustomer,
        items: serverItems,
        subtotalVal: Number(saveResult.data?.subtotal ?? subtotal),
        discountVal: Number(saveResult.data?.discount ?? validDiscount),
        totalVal: Number(saveResult.data?.total ?? total),
        paymentsList: serverPayments,
      });

      // Sale is committed — reset cart & refresh stock immediately
      clearAll();
      setCustomerName('');
      void Promise.all([fetchProducts(), fetchStock(), fetchCustomers()]);

      // Step 2: Print receipt now that sale is persisted (apply ESC/POS formatting for Bluetooth too!)
      if (printerMode === 'wireless' && activeBtPrinter) {
        const formattedEscPos = formatReceiptWithSettings(receiptText, {
          storeNameSize: receiptSettings.storeNameSize,
          addressSize: receiptSettings.addressSize,
          itemsSize: receiptSettings.itemsSize,
          priceSize: receiptSettings.priceSize,
          totalSize: receiptSettings.totalSize,
          footerSize: receiptSettings.footerSize,
          autoCut: receiptSettings.autoCut,
        });
        const printed = await activeBtPrinter.sendData(formattedEscPos);
        if (printed) {
          showToast('Sale completed & receipt printed!', 'success');
        } else {
          setBluetoothConnected(activeBtPrinter.isConnected());
          showToast(
            `Sale #${saveResult.data?.saleNo || ''} saved, but Bluetooth printing failed. Reprint from Sales History.`,
            'warning'
          );
        }
      } else if (printerMode === 'wired') {
        try {
          const printRes = await fetch('/api/print/wired', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: receiptText, printerName: wiredPrinterName }),
          });
          const printData = await printRes.json().catch(() => ({}));
          if (printRes.ok && printData.printed) {
            showToast('Sale completed & receipt printed!', 'success');
          } else if (printRes.ok && printData.webSerial) {
            showToast('Sale completed (Web Serial printing not configured on this OS)', 'warning');
          } else {
            showToast(
              `Sale #${saveResult.data?.saleNo || ''} saved, but printing failed: ${printData.error || 'Printer error'}`,
              'warning'
            );
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Print error';
          showToast(`Sale saved, but wired print error: ${msg}`, 'warning');
        }
      } else if (printerMode === 'test') {
        showToast('✅ Sale completed (Test Mode print simulated)!', 'success');
      }
    } catch {
      showToast('Network error while saving sale. Please check your connection.', 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  if (authLoading || !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50">
        <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-blue-600" />
      </div>
    );
  }

  const activeTypeCategories = Array.from(
    new Set(
      (effectiveSaleType === 'carton' ? stock : products)
        .map((it) => (it.category || '').trim())
        .filter(Boolean)
    )
  ).sort((a, b) => a.localeCompare(b));

  const effectiveCategoryFilter =
    categoryFilter === 'all' || activeTypeCategories.includes(categoryFilter)
      ? categoryFilter
      : 'all';

  const visibleStock =
    effectiveCategoryFilter === 'all'
      ? stock
      : stock.filter((s) => (s.category || '').trim() === effectiveCategoryFilter);

  const visibleProducts =
    effectiveCategoryFilter === 'all'
      ? products
      : products.filter((p) => (p.category || '').trim() === effectiveCategoryFilter);

  const stockOptions = visibleStock.map((s) => ({
    value: s._id,
    label: `${s.stockname}${s.category ? ` [${s.category}]` : ''} | ₦${s.stockprice} | ${s.stockquantity} Cartons`,
  }));

  const productOptions = visibleProducts.map((p) => ({
    value: p._id,
    label: `${p.productname}${p.category ? ` [${p.category}]` : ''} | ₦${p.productprice}/kg`,
  }));

  const checkoutDisabled =
    isProcessing ||
    (printerMode === 'wireless' && !bluetoothConnected) ||
    cart.length === 0 ||
    Math.abs(remaining) > 0.009;

  return (
    <>
      <ToastContainer />
      <div className="min-h-screen bg-gradient-to-br from-slate-50 via-blue-50 to-indigo-50">
        <Navigation />
        <div className="container mx-auto px-4 py-8">
          <div className="mb-8 flex flex-col md:flex-row md:justify-between md:items-center gap-4">
            <div>
              <h1 className="text-3xl md:text-4xl font-bold bg-gradient-to-r from-blue-600 to-indigo-600 bg-clip-text text-transparent">
                Sell Mixed (Cartons + Kilos)
              </h1>
              <div className="flex flex-wrap items-center gap-2 mt-1">
                <p className="text-sm text-gray-600">
                  Printer Mode: <span className="font-semibold capitalize">{printerMode}</span>
                </p>
                {currentUser?.device?.deviceName && (
                  <span className="inline-flex items-center rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 px-2.5 py-0.5 text-xs font-semibold">
                    Terminal: {currentUser.device.deviceName}
                  </span>
                )}
              </div>
            </div>
            {printerMode === 'wireless' && (
              <button
                type="button"
                onClick={() => void handleBluetoothToggle()}
                disabled={connectingBluetooth}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg font-semibold text-sm md:text-base disabled:opacity-50 ${
                  bluetoothConnected ? 'bg-green-600 text-white' : 'bg-gray-300 text-gray-700'
                }`}
              >
                <Bluetooth className="h-5 w-5" />
                <span className="hidden sm:inline">
                  {connectingBluetooth
                    ? 'Connecting...'
                    : bluetoothConnected
                    ? `Connected: ${bluetoothDeviceName || 'Device'}`
                    : 'Connect Bluetooth'}
                </span>
                <span className="sm:hidden">{bluetoothConnected ? 'Connected' : 'Connect'}</span>
              </button>
            )}
            {printerMode === 'wired' && (
              <div className="flex items-center gap-2 px-4 py-2 bg-blue-100 text-blue-700 rounded-lg font-semibold text-sm md:text-base">
                <Printer className="h-5 w-5" />
                <span>Wired: {wiredPrinterName || 'Not configured'}</span>
              </div>
            )}
            {printerMode === 'test' && (
              <div className="flex items-center gap-2 px-4 py-2 bg-yellow-100 text-yellow-700 rounded-lg font-semibold text-sm md:text-base">
                <TestTube2 className="h-5 w-5" />
                <span>Test Mode Active</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white rounded-2xl shadow-lg p-4 md:p-6">
              <div className="flex flex-col gap-4 mb-4">
                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
                  <div className="flex items-center gap-4">
                    <h2 className="text-xl font-semibold text-gray-800">Cart</h2>
                    <div className="h-6 w-px bg-gray-300"></div>
                    <div className="text-sm">
                      <span className="text-gray-600">Subtotal: </span>
                      <span className="font-bold text-blue-600">₦{subtotal.toLocaleString()}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearAll}
                    disabled={isProcessing}
                    className="px-4 py-2 bg-red-500 text-white rounded-lg hover:bg-red-600 transition-all w-full sm:w-auto disabled:opacity-50"
                  >
                    Clear All
                  </button>
                </div>

                <div className="bg-gradient-to-r from-blue-50 to-indigo-50 rounded-lg p-4">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    <div>
                      <p className="text-xs text-gray-600 mb-1">Subtotal</p>
                      <p className="text-lg font-bold text-gray-900">₦{subtotal.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-600 mb-1">Total</p>
                      <p className="text-lg font-bold text-blue-600">₦{total.toLocaleString()}</p>
                    </div>
                    <div>
                      <p className="text-xs text-gray-600 mb-1">Payment</p>
                      <p className="text-lg font-bold text-green-600">
                        ₦{paymentTotal.toLocaleString()}
                      </p>
                    </div>
                  </div>
                  {remaining > 0.009 && (
                    <div className="mt-3 pt-3 border-t border-blue-200">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-semibold text-red-600">Remaining:</span>
                        <span className="text-xl font-bold text-red-600">
                          ₦{remaining.toLocaleString()}
                        </span>
                      </div>
                    </div>
                  )}
                  {remaining < -0.009 && (
                    <div className="mt-3 pt-3 border-t border-red-200">
                      <div className="flex justify-between items-center">
                        <span className="text-sm font-semibold text-red-600">
                          Overpayment (reduce payment):
                        </span>
                        <span className="text-xl font-bold text-red-600">
                          ₦{Math.abs(remaining).toLocaleString()}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto -mx-4 md:mx-0">
                <div className="inline-block min-w-full align-middle">
                  <div className="overflow-hidden">
                    <table className="min-w-full w-full">
                      <thead className="bg-gray-50">
                        <tr>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Name</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Type</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Price</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Quantity</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Total</th>
                          <th className="px-4 py-3 text-left text-sm font-semibold text-gray-700">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cart.map((item) => (
                          <tr key={item.id} className="border-b hover:bg-gray-50">
                            <td className="px-4 py-3">{item.name}</td>
                            <td className="px-4 py-3">
                              <span
                                className={`px-2 py-1 rounded-full text-xs ${
                                  item.type === 'carton'
                                    ? 'bg-blue-100 text-blue-700'
                                    : 'bg-green-100 text-green-700'
                                }`}
                              >
                                {item.type === 'carton' ? 'Carton' : 'Kilo (KG)'}
                              </span>
                            </td>
                            <td className="px-4 py-3">₦{item.price.toLocaleString()}</td>
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleAdjustCartQty(item.id, -0.5)}
                                  className="px-2 py-1 bg-gray-200 rounded hover:bg-gray-300 text-sm font-bold"
                                >
                                  -
                                </button>
                                <span className="px-2 min-w-[60px] text-center">
                                  {item.quantity} {item.type === 'carton' ? 'Cartons' : 'KG'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleAdjustCartQty(item.id, 0.5)}
                                  className="px-2 py-1 bg-gray-200 rounded hover:bg-gray-300 text-sm font-bold"
                                >
                                  +
                                </button>
                              </div>
                            </td>
                            <td className="px-4 py-3">₦{item.total.toLocaleString()}</td>
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => handleRemoveCartItem(item.id)}
                                className="text-red-500 hover:text-red-700"
                              >
                                <Trash2 size={18} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-semibold text-gray-800 mb-4">Add Item</h2>

                <div className="mb-4">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">
                    Customer Name{' '}
                    {paymentMethods.credit.checked ? (
                      <span className="text-red-600">(Required for Credit)</span>
                    ) : (
                      '(Optional)'
                    )}
                  </label>
                  <SearchableSelect
                    options={[
                      { value: '', label: 'Walk-in Customer' },
                      ...customers.map((c) => ({ value: c, label: c })),
                    ]}
                    value={customerName}
                    onChange={setCustomerName}
                    placeholder="Search or type new customer name"
                    allowCustom={true}
                  />
                </div>

                {cartonsHidden && kilosHidden ? (
                  <div className="mb-4 p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 font-semibold">
                    All product categories are currently hidden for this device or account. Ask a Super Admin to enable products in Permissions.
                  </div>
                ) : (
                  <>
                    <div className="flex gap-2 mb-3">
                      {!cartonsHidden && (
                        <button
                          type="button"
                          onClick={() => {
                            setSaleType('carton');
                            setCategoryFilter('all');
                            setSelectedItem('');
                          }}
                          className={`flex-1 px-4 py-2 rounded-lg font-medium ${
                            effectiveSaleType === 'carton'
                              ? 'bg-blue-600 text-white'
                              : 'bg-gray-200 text-gray-800'
                          }`}
                        >
                          Carton
                        </button>
                      )}
                      {!kilosHidden && (
                        <button
                          type="button"
                          onClick={() => {
                            setSaleType('piece');
                            setCategoryFilter('all');
                            setSelectedItem('');
                          }}
                          className={`flex-1 px-4 py-2 rounded-lg font-medium ${
                            effectiveSaleType === 'piece'
                              ? 'bg-green-600 text-white'
                              : 'bg-gray-200 text-gray-800'
                          }`}
                        >
                          Kilo (KG)
                        </button>
                      )}
                    </div>

                    {activeTypeCategories.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-3">
                        <button
                          type="button"
                          onClick={() => {
                            setCategoryFilter('all');
                            setSelectedItem('');
                          }}
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                            effectiveCategoryFilter === 'all'
                              ? 'bg-slate-800 text-white border-slate-800'
                              : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                          }`}
                        >
                          All Categories
                        </button>
                        {activeTypeCategories.map((cat) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => {
                              setCategoryFilter(cat);
                              setSelectedItem('');
                            }}
                            className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
                              effectiveCategoryFilter === cat
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
                            }`}
                          >
                            {cat}
                          </button>
                        ))}
                      </div>
                    )}

                    <SearchableSelect
                      options={effectiveSaleType === 'carton' ? stockOptions : productOptions}
                      value={selectedItem}
                      onChange={setSelectedItem}
                      placeholder={`Select ${effectiveSaleType === 'carton' ? 'Stock' : 'Product'}`}
                    />
                  </>
                )}

                <div className="flex items-center gap-2 mb-4">
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity(String(Math.max(0.5, round2((Number(quantity) || 0) - 0.5))))
                    }
                    className="px-4 py-3 bg-gray-200 rounded-lg hover:bg-gray-300 font-bold text-xl"
                  >
                    -
                  </button>
                  <input
                    type="number"
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    min="0.5"
                    step="0.5"
                    placeholder={saleType === 'carton' ? 'Quantity (Cartons)' : 'Quantity (KG)'}
                    className="flex-1 px-4 py-3 border border-gray-300 rounded-lg text-center [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setQuantity(String(round2((Number(quantity) || 0) + 0.5)))
                    }
                    className="px-4 py-3 bg-gray-200 rounded-lg hover:bg-gray-300 font-bold text-xl"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  onClick={addToCart}
                  className="w-full px-4 py-3 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all"
                >
                  Add to Cart
                </button>
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6">
                <h2 className="text-xl font-semibold text-gray-800 mb-4">Payment Methods</h2>

                <div className="mb-4 pb-4 border-b border-gray-200">
                  <label className="block text-sm font-semibold text-gray-700 mb-2">Discount</label>
                  <input
                    type="number"
                    min="0"
                    max={subtotal}
                    value={discount}
                    onChange={(e) => handleDiscountChange(e.target.value)}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    placeholder="Enter discount amount"
                  />
                </div>

                {(Object.entries(paymentMethods) as Array<[PaymentMethodKey, { checked: boolean; amount: string }]>).map(
                  ([key, value]) => (
                    <div key={key} className="mb-4">
                      <label className="flex items-center mb-2">
                        <input
                          type="checkbox"
                          checked={value.checked}
                          onChange={(e) => handlePaymentCheck(key, e.target.checked)}
                          className="mr-2 w-5 h-5"
                        />
                        <span className="font-semibold capitalize">{key}</span>
                      </label>
                      {value.checked && (
                        <input
                          type="number"
                          min="0"
                          value={value.amount}
                          onChange={(e) => handlePaymentAmount(key, e.target.value)}
                          placeholder={`${key} amount`}
                          className="w-full px-4 py-2 border border-gray-300 rounded-lg [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                        />
                      )}
                    </div>
                  )
                )}
              </div>

              <div className="bg-white rounded-2xl shadow-lg p-6">
                <button
                  type="button"
                  onClick={() => void handleCheckoutAndPrint()}
                  disabled={checkoutDisabled}
                  className="w-full px-4 py-3 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-all text-lg font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isProcessing
                    ? 'Processing Sale...'
                    : printerMode === 'test'
                    ? 'Simulate Print & Complete Sale'
                    : 'Print Receipt & Complete Sale'}
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
