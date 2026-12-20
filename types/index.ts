export interface ICatalogRestrictions {
  hiddenSaleTypes?: ('Cartons' | 'Kilos')[];
  hiddenCategories?: string[];
  hiddenStockIds?: string[];
  hiddenProductIds?: string[];
}

// User Types
export interface IUser {
  _id?: string;
  unique_id?: number;
  email: string;
  password?: string;
  firstname?: string;
  lastname?: string;
  phonenumber?: string;
  role: 'sadmin' | 'admin' | 'worker';
  permissions?: {
    canViewDashboard?: boolean;
    canSell?: boolean;
    canViewSales?: boolean;
    canReprint?: boolean;
    canManageReceipts?: boolean;
    canViewInventory?: boolean;
    canManageInventory?: boolean;
    canViewCustomers?: boolean;
    canManageCustomers?: boolean;
    canViewFinance?: boolean;
    canManageFinance?: boolean;
    canViewAnalytics?: boolean;
    canManageUsers?: boolean;
    canManagePrinters?: boolean;
    canViewSettings?: boolean;
    canViewAllDevices?: boolean;
    canViewOthersSales?: boolean;
  };
  allowedDeviceIds?: string[];
  catalogRestrictions?: ICatalogRestrictions;
  city?: string;
  birthday?: number;
  birthmonth?: number;
  birthyear?: number;
  gender?: string;
  country?: string;
  countrycode?: string;
  regtime?: Date;
}

// Stock Types
export interface IStock {
  _id?: string;
  stockname: string;
  category?: string;
  barcode?: string;
  email?: string;
  stockprice: number;
  stockquantity: number;
  stockweight: number;
  regtime?: Date;
}

// Product Types (Kilo products)
export interface IProduct {
  _id?: string;
  unique_id?: number;
  email?: string;
  productname: string;
  category?: string;
  barcode?: string;
  productprice: number;
  productquantity?: number;
  productweight: number;
  regtime?: Date;
}

export interface IServerEndpoint {
  id: string;
  name: string;
  url: string;
  type: 'local-pc' | 'cloudflare' | 'vps' | 'vercel' | 'custom';
  priority: number;
  enabled: boolean;
}

export interface CloudflareTunnelStatus {
  status: 'stopped' | 'downloading' | 'starting' | 'connected' | 'error' | 'authenticating';
  mode: 'quick' | 'named';
  publicUrl: string;
  autoStart: boolean;
  hasToken: boolean;
  hasCloudflareCert: boolean;
  namedAuthMethod: 'token' | 'oauth';
  customHostname: string;
  tunnelId: string;
  tunnelName: string;
  binaryInstalled: boolean;
  downloadPercent: number;
  message: string;
  lastError: string;
  updatedAt: string;
}

// Payment Method Types
export interface IPaymentMethod {
  method: 'cash' | 'transfer' | 'card' | 'credit';
  amount: number;
}

// Sale Types
export interface ISale {
  _id?: string;
  productname: string;
  productprice: string | number;
  productquantity: string | number;
  producttotal: string | number;
  paymentmethod: string;
  seller: string;
  sharedid: string;
  saledate: string;
  saletime?: string;
  saletype?: 'Kilos' | 'Cartons' | string;
  datentime?: string;
  regtime?: Date;
  sale_no: number;
  discount?: number;
  subtotal?: number;
  customerName?: string;
  customerId?: string;
  weightDeducted?: boolean;
  clientRequestId?: string;
  deviceId?: string;
  deviceName?: string;
  deviceType?: string;
}

// Customer Types
export interface ICustomer {
  _id?: string;
  name: string;
  email?: string;
  phone?: string;
  address?: string;
  totalPurchases?: number;
  lastPurchaseDate?: Date;
  createdAt?: Date;
}

// Printer Types
export interface IPrinter {
  _id?: string;
  email: string;
  serviceUUID?: string;
  characteristicUUID?: string;
  printerName?: string;
  printerType?: 'bluetooth' | 'wired' | 'network';
  regtime?: Date;
}

// Session Types
export interface ISession {
  userId: string;
  email: string;
  role: string;
  firstname?: string;
  lastname?: string;
  permissions?: Record<string, boolean>;
  deviceId?: string;
  deviceName?: string;
  deviceType?: string;
}

// API Response Types
export interface ApiResponse<T = unknown> {
  success: boolean;
  message?: string;
  data?: T;
  error?: string;
}

// Sales Summary Types
export interface ISalesSummary {
  totalSales: number;
  totalDiscount: number;
  netSales: number;
  transactionCount: number;
  averageTransaction: number;
  topProducts: Array<{
    productname: string;
    quantity: number;
    revenue: number;
  }>;
}

export interface UpdateStatusEvent {
  status:
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloading'
    | 'downloaded'
    | 'installing'
    | 'error';
  version?: string;
  releaseDate?: string;
  releaseNotes?: string;
  percent?: number;
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  message?: string;
  timestamp?: string;
  forceUpdate?: boolean;
  forceInstallAt?: number;
  gracePeriodMs?: number;
}

export interface BluetoothDiscoveredDevice {
  deviceId: string;
  deviceName?: string;
}

// Electron API Types
export interface ElectronAPI {
  isElectron: boolean;
  platform?: string;
  getVersion: () => Promise<string>;
  getUpdateStatus?: () => Promise<UpdateStatusEvent | null>;
  checkForUpdates: () => Promise<{
    success: boolean;
    error?: string;
    updateAvailable?: boolean;
    downloaded?: boolean;
    version?: string;
    forceInstallAt?: number;
  }>;
  startDownload: () => Promise<{ success: boolean; error?: string }>;
  installUpdate: () => Promise<{ success: boolean }> | void;
  onUpdateStatus: (callback: (data: UpdateStatusEvent) => void) => () => void;
  onBluetoothDevicesFound?: (
    callback: (devices: BluetoothDiscoveredDevice[]) => void
  ) => () => void;
  selectBluetoothDevice?: (deviceId: string) => void;
  cancelBluetoothDevice?: () => void;
  minimizeWindow?: () => Promise<void>;
  maximizeWindow?: () => Promise<void>;
  closeWindow?: () => Promise<void>;
  getTunnelStatus?: () => Promise<CloudflareTunnelStatus>;
  startQuickTunnel?: (opts?: { autoStart?: boolean }) => Promise<CloudflareTunnelStatus>;
  startNamedTunnelToken?: (opts: {
    token?: string;
    publicUrl?: string;
    autoStart?: boolean;
  }) => Promise<CloudflareTunnelStatus>;
  signInWithCloudflare?: () => Promise<CloudflareTunnelStatus>;
  provisionCloudflareDomain?: (opts: {
    hostname: string;
    autoStart?: boolean;
  }) => Promise<CloudflareTunnelStatus>;
  startSavedTunnel?: () => Promise<CloudflareTunnelStatus>;
  stopTunnel?: () => Promise<CloudflareTunnelStatus>;
  setTunnelAutoStart?: (enabled: boolean) => Promise<CloudflareTunnelStatus>;
  openCloudflareDashboard?: () => Promise<{ success: boolean }>;
  onTunnelStatus?: (callback: (data: CloudflareTunnelStatus) => void) => () => void;
}

declare global {
  interface Window {
    electronAPI?: ElectronAPI;
  }
}
