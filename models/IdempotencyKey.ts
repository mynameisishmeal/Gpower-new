import mongoose, { Schema, Model } from 'mongoose';

export interface IIdempotencyKey {
  _id: string;
  status: 'in_progress' | 'completed';
  seller?: string;
  response?: Record<string, unknown>;
  createdAt?: Date;
}

const IdempotencyKeySchema = new Schema<IIdempotencyKey>({
  _id: { type: String, required: true },
  status: { type: String, enum: ['in_progress', 'completed'], default: 'in_progress' },
  seller: { type: String, trim: true, lowercase: true },
  response: { type: Schema.Types.Mixed },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 7 }, // 7-day TTL
});

const IdempotencyKey: Model<IIdempotencyKey> =
  mongoose.models.IdempotencyKey ||
  mongoose.model<IIdempotencyKey>('IdempotencyKey', IdempotencyKeySchema);

export default IdempotencyKey;
