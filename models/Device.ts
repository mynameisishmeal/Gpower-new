import mongoose, { Schema, Model } from 'mongoose';
import { ICatalogRestrictions } from '@/types';

export interface IDevice {
  _id?: string;
  deviceId: string;
  name: string;
  type: 'android' | 'desktop' | 'web';
  firstSeenAt?: Date;
  lastSeenAt?: Date;
  lastSellerEmail?: string;
  catalogRestrictions?: ICatalogRestrictions;
}

const DeviceSchema = new Schema<IDevice>({
  deviceId: { type: String, required: true, unique: true },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ['android', 'desktop', 'web'], default: 'web' },
  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  lastSellerEmail: { type: String, trim: true, lowercase: true },
  catalogRestrictions: {
    hiddenSaleTypes: { type: [String], default: [] },
    hiddenCategories: { type: [String], default: [] },
    hiddenStockIds: { type: [String], default: [] },
    hiddenProductIds: { type: [String], default: [] },
  },
});

const Device: Model<IDevice> =
  mongoose.models.Device || mongoose.model<IDevice>('Device', DeviceSchema);

export default Device;
