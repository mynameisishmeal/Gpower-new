import mongoose, { Schema, Model } from 'mongoose';

export type MoniepointPaymentStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED';

export interface IMoniepointPayment {
  reference: string;
  terminalId: string;
  amount: number;
  currency: string;
  status: MoniepointPaymentStatus;
  providerTransactionRef?: string;
  maskedPan?: string;
  cardType?: string;
  message?: string;
  seller: string;
  deviceId?: string;
  rawWebhook?: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}

const MoniepointPaymentSchema = new Schema<IMoniepointPayment>(
  {
    reference: { type: String, required: true, unique: true, trim: true },
    terminalId: { type: String, required: true, trim: true },
    amount: { type: Number, required: true },
    currency: { type: String, default: 'NGN', trim: true },
    status: {
      type: String,
      enum: ['PENDING', 'SUCCESS', 'FAILED', 'CANCELLED'],
      default: 'PENDING',
      index: true,
    },
    providerTransactionRef: { type: String, trim: true },
    maskedPan: { type: String, trim: true },
    cardType: { type: String, trim: true },
    message: { type: String, trim: true },
    seller: { type: String, required: true, trim: true, lowercase: true },
    deviceId: { type: String, trim: true },
    rawWebhook: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

MoniepointPaymentSchema.index({ createdAt: -1 });

const MoniepointPayment: Model<IMoniepointPayment> =
  mongoose.models.MoniepointPayment ||
  mongoose.model<IMoniepointPayment>('MoniepointPayment', MoniepointPaymentSchema);

export default MoniepointPayment;
