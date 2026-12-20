import mongoose, { Schema, Model } from 'mongoose';
import { ISale } from '@/types';

const SalesSchema = new Schema<ISale>({
  productname: { type: String, required: true, index: true },
  productprice: { type: Schema.Types.Mixed, required: true },
  productquantity: { type: Schema.Types.Mixed, required: true },
  producttotal: { type: Schema.Types.Mixed, required: true },
  paymentmethod: { type: String, required: true, index: true },
  seller: { type: String, required: true, index: true },
  sharedid: { type: String, required: true, index: true },
  saledate: { type: String, required: true, index: true },
  saletime: { type: String },
  saletype: { type: String, index: true },
  datentime: { type: String },
  regtime: { type: Date, default: Date.now, index: true },
  // Non-unique: multiple line items / split payments in one transaction share a sale_no
  sale_no: { type: Number, required: true },

  // Discount and customer tracking
  discount: { type: Number, default: 0, min: 0 },
  subtotal: { type: Number, min: 0 },
  customerName: { type: String, index: true },
  customerId: { type: String, index: true },
  weightDeducted: { type: Boolean, default: false },
  clientRequestId: { type: String, index: true, sparse: true },

  // Device & seller attribution (stamped server-side from the signed session)
  deviceId: { type: String, index: true },
  deviceName: { type: String },
  deviceType: { type: String },
});

// Compound indexes for common queries
SalesSchema.index({ deviceId: 1, saledate: -1 });
SalesSchema.index({ deviceId: 1, seller: 1, saledate: -1 });
SalesSchema.index({ saledate: -1, seller: 1 });
SalesSchema.index({ seller: 1, saledate: -1 });
SalesSchema.index({ sharedid: 1, saledate: -1 });
SalesSchema.index({ sale_no: -1, _id: -1 });

const Sales: Model<ISale> = mongoose.models.Sales || mongoose.model<ISale>('Sales', SalesSchema);

export default Sales;
