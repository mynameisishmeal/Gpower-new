import mongoose, { Schema, Model } from 'mongoose';
import { IServerEndpoint } from '@/types';

export interface ISettings {
  _id?: string;
  singletonKey?: string;
  storeName: string;
  timezone?: string;
  storeLogo?: string;
  storeAddress?: string;
  receiptFooter?: string;
  receiptDisclaimer?: string;
  lowStockThreshold: number;
  inventoryAlertsEnabled: boolean;
  saleAlertsEnabled: boolean;
  alertEmail?: string;
  alertTelegram?: string;
  // Receipt text sizes (0=normal, 1=double height, 2=double width, 3=double both)
  headerTextSize?: number;
  storeNameSize?: number;
  addressSize?: number;
  itemsSize?: number;
  priceSize?: number;
  totalSize?: number;
  footerSize?: number;
  // Receipt formatting
  paperWidth?: number; // 58mm or 80mm
  showLogo?: boolean;
  showDateTime?: boolean;
  showSeller?: boolean;
  showCustomer?: boolean;
  showDiscount?: boolean;
  showPaymentMethod?: boolean;
  autoCut?: boolean;
  lineSpacing?: number; // 0=tight, 1=normal, 2=loose
  // Multi-server automatic failover list synced to Android POS / mobile clients
  serverEndpoints?: IServerEndpoint[];
  cloudflareTunnel?: {
    enabled?: boolean;
    mode?: 'quick' | 'named';
    publicUrl?: string;
    updatedAt?: Date;
  };
  createdAt?: Date;
  updatedAt?: Date;
}

const SettingsSchema = new Schema<ISettings>(
  {
    singletonKey: { type: String, default: 'global', enum: ['global'], unique: true },
    storeName: { type: String, required: true, default: 'GPOWER CRM' },
    timezone: { type: String, default: 'Africa/Lagos', trim: true },
    storeLogo: { type: String },
    storeAddress: { type: String },
    receiptFooter: { type: String, default: 'Thank you!' },
    receiptDisclaimer: { type: String },
    lowStockThreshold: { type: Number, default: 10, min: 1 },
    inventoryAlertsEnabled: { type: Boolean, default: false },
    saleAlertsEnabled: { type: Boolean, default: false },
    alertEmail: { type: String },
    alertTelegram: { type: String },
    // Receipt customization
    headerTextSize: { type: Number, default: 1, min: 0, max: 3 },
    storeNameSize: { type: Number, default: 3, min: 0, max: 3 },
    addressSize: { type: Number, default: 0, min: 0, max: 3 },
    itemsSize: { type: Number, default: 0, min: 0, max: 3 },
    priceSize: { type: Number, default: 0, min: 0, max: 3 },
    totalSize: { type: Number, default: 2, min: 0, max: 3 },
    footerSize: { type: Number, default: 0, min: 0, max: 3 },
    paperWidth: { type: Number, default: 58, enum: [58, 80] },
    showLogo: { type: Boolean, default: false },
    showDateTime: { type: Boolean, default: true },
    showSeller: { type: Boolean, default: true },
    showCustomer: { type: Boolean, default: true },
    showDiscount: { type: Boolean, default: true },
    showPaymentMethod: { type: Boolean, default: true },
    autoCut: { type: Boolean, default: true },
    lineSpacing: { type: Number, default: 1, min: 0, max: 2 },
    serverEndpoints: [
      {
        id: { type: String, required: true, trim: true },
        name: { type: String, required: true, trim: true },
        url: { type: String, required: true, trim: true },
        type: {
          type: String,
          enum: ['local-pc', 'cloudflare', 'vps', 'vercel', 'custom'],
          default: 'custom',
        },
        priority: { type: Number, required: true, min: 1, max: 99, default: 1 },
        enabled: { type: Boolean, default: true },
      },
    ],
    cloudflareTunnel: {
      enabled: { type: Boolean, default: false },
      mode: { type: String, enum: ['quick', 'named'], default: 'quick' },
      publicUrl: { type: String, trim: true },
      updatedAt: { type: Date },
    },
  },
  { timestamps: true }
);

const Settings: Model<ISettings> =
  mongoose.models.Settings || mongoose.model<ISettings>('Settings', SettingsSchema);

export default Settings;
