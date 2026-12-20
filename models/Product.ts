import mongoose, { Schema, Model } from 'mongoose';
import { IProduct } from '@/types';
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

const ProductSchema = new Schema<IProduct>({
  unique_id: { type: Number },
  email: { type: String },
  productname: { type: String, required: true, trim: true, set: normalizeName, index: true },
  category: { type: String, trim: true, set: emptyNormalized, index: true },
  barcode: {
    type: String,
    trim: true,
    unique: true,
    sparse: true,
    set: emptyToUndefined,
  },
  productprice: { type: Number, required: true, min: 0 },
  productquantity: { type: Number, default: 0, min: 0 },
  productweight: { type: Number, required: true, min: 0 },
  regtime: { type: Date, default: Date.now, index: true },
});

// Create compound index
ProductSchema.index({ productname: 1, regtime: -1 });

const Product: Model<IProduct> =
  mongoose.models.Product || mongoose.model<IProduct>('Product', ProductSchema);

export default Product;
