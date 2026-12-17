import mongoose, { Schema, Model } from 'mongoose';
import { ICustomer } from '@/types';
import { normalizeName } from '@/lib/dateUtils';

function emptyToUndefined(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

const CustomerSchema = new Schema<ICustomer>({
  // Single collated unique index defined below (avoids duplicate/conflicting name_1 index)
  name: { type: String, required: true, trim: true, set: normalizeName },
  email: { type: String, index: true, sparse: true, lowercase: true, set: emptyToUndefined },
  phone: { type: String, unique: true, sparse: true, set: emptyToUndefined },
  address: { type: String, trim: true },
  totalPurchases: { type: Number, default: 0, min: 0 },
  lastPurchaseDate: { type: Date, index: true },
  createdAt: { type: Date, default: Date.now, index: true },
});

// Text index for fast search
CustomerSchema.index({ name: 'text', email: 'text' });
// Compound index for common queries
CustomerSchema.index({ name: 1, createdAt: -1 });
// Case-insensitive unique index for name
CustomerSchema.index(
  { name: 1 },
  {
    unique: true,
    collation: { locale: 'en', strength: 2 },
    name: 'name_unique_case_insensitive',
  }
);

const Customer: Model<ICustomer> =
  mongoose.models.Customer || mongoose.model<ICustomer>('Customer', CustomerSchema);

export default Customer;
