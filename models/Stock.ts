import mongoose, { Schema, Model } from 'mongoose';
import { IStock } from '@/types';
import { normalizeName } from '@/lib/dateUtils';

const emptyToUndefined = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
};

const emptyNormalized = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const clean = normalizeName(value).slice(0, 60);
  return clean.length > 0 ? clean : undefined;
};

const StockSchema = new Schema<IStock>({
  stockname: { type: String, required: true, trim: true, set: normalizeName, index: true },
  category: { type: String, trim: true, set: emptyNormalized, index: true },
  barcode: {
    type: String,
    trim: true,
    unique: true,
    sparse: true,
    set: emptyToUndefined,
  },
  email: { type: String },
  stockprice: { type: Number, required: true, min: 0 },
  stockquantity: { type: Number, required: true, min: 0, index: true },
  stockweight: { type: Number, required: true, min: 0 },
  regtime: { type: Date, default: Date.now, index: true },
});

// Create compound index for common queries
StockSchema.index({ stockname: 1, regtime: -1 });

const Stock: Model<IStock> =
  mongoose.models.Stock || mongoose.model<IStock>('Stock', StockSchema);

export default Stock;
