import mongoose, { Schema, Model } from 'mongoose';
import { IStock } from '@/types';

const StockSchema = new Schema<IStock>({
  stockname: { type: String, required: true, trim: true, index: true },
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
