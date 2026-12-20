import mongoose, { Schema, Model } from 'mongoose';

export interface IDevice {
  _id?: string;
  deviceId: string;
  name: string;
  type: 'android' | 'desktop' | 'web';
  firstSeenAt?: Date;
  lastSeenAt?: Date;
  lastSellerEmail?: string;
}

const DeviceSchema = new Schema<IDevice>({
  deviceId: { type: String, required: true, unique: true, index: true },
  name: { type: String, required: true, trim: true },
  type: { type: String, enum: ['android', 'desktop', 'web'], default: 'web' },
  firstSeenAt: { type: Date, default: Date.now },
  lastSeenAt: { type: Date, default: Date.now },
  lastSellerEmail: { type: String, trim: true, lowercase: true },
});

const Device: Model<IDevice> =
  mongoose.models.Device || mongoose.model<IDevice>('Device', DeviceSchema);

export default Device;
