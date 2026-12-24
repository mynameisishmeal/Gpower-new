import mongoose, { Schema, Model } from 'mongoose';
import { IUser } from '@/types';

const UserSchema = new Schema<IUser>({
  unique_id: { type: Number },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true, select: false },
  firstname: { type: String, trim: true },
  lastname: { type: String, trim: true },
  phonenumber: { type: String, trim: true },
  role: {
    type: String,
    enum: ['sadmin', 'admin', 'worker'],
    default: 'worker',
    set: (v: unknown) => {
      if (typeof v !== 'string') return 'worker';
      const normalized = v.trim().toLowerCase();
      return normalized === 'super admin' ? 'sadmin' : normalized;
    },
  },
  permissions: {
    canViewDashboard: { type: Boolean, default: true },
    canSell: { type: Boolean, default: true },
    canViewSales: { type: Boolean, default: true },
    canReprint: { type: Boolean, default: false },
    canManageReceipts: { type: Boolean, default: false },
    canViewInventory: { type: Boolean, default: false },
    canManageInventory: { type: Boolean, default: false },
    canViewCustomers: { type: Boolean, default: false },
    canManageCustomers: { type: Boolean, default: false },
    canViewFinance: { type: Boolean, default: false },
    canManageFinance: { type: Boolean, default: false },
    canViewAnalytics: { type: Boolean, default: false },
    canManageUsers: { type: Boolean, default: false },
    canManagePrinters: { type: Boolean, default: true },
    canViewSettings: { type: Boolean, default: true },
    canViewAllDevices: { type: Boolean, default: false },
    canViewOthersSales: { type: Boolean, default: false },
  },
  // Extra devices (besides their own) whose sales this user may view — assigned by Super Admin
  allowedDeviceIds: { type: [String], default: [] },
  // Categories, sale types, or specific items hidden from this user (Super Admin managed)
  catalogRestrictions: {
    hiddenSaleTypes: { type: [String], default: [] },
    hiddenCategories: { type: [String], default: [] },
    hiddenStockIds: { type: [String], default: [] },
    hiddenProductIds: { type: [String], default: [] },
  },
  city: { type: String },
  birthday: { type: Number },
  birthmonth: { type: Number },
  birthyear: { type: Number },
  gender: { type: String },
  country: { type: String },
  countrycode: { type: String },
  regtime: { type: Date, default: Date.now },
});

const User: Model<IUser> = mongoose.models.User || mongoose.model<IUser>('User', UserSchema);

export default User;
