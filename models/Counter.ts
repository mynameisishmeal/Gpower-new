import mongoose, { Schema, Model } from 'mongoose';
import Sales from './Sales';

export interface ICounter {
  _id: string;
  seq: number;
}

const CounterSchema = new Schema<ICounter>({
  _id: { type: String, required: true },
  seq: { type: Number, required: true, default: 0 },
});

const Counter: Model<ICounter> =
  mongoose.models.Counter || mongoose.model<ICounter>('Counter', CounterSchema);

/**
 * Atomically returns the next sale_no sequence value.
 * Initializes the counter from the current max Sales.sale_no if not yet seeded.
 */
export async function getNextSaleNo(): Promise<number> {
  const existing = await Counter.findById('sale_no').lean();
  if (!existing) {
    const maxSaleDoc = await Sales.findOne().sort({ sale_no: -1 }).select('sale_no').lean();
    const currentMax =
      typeof maxSaleDoc?.sale_no === 'number' && Number.isFinite(maxSaleDoc.sale_no)
        ? maxSaleDoc.sale_no
        : 0;
    try {
      await Counter.updateOne(
        { _id: 'sale_no' },
        { $setOnInsert: { seq: currentMax } },
        { upsert: true }
      );
    } catch (err: unknown) {
      // Only ignore duplicate-key races when two requests seed the counter concurrently
      const code = (err as { code?: number })?.code;
      if (code !== 11000) {
        throw err;
      }
    }
  }

  const updated = await Counter.findOneAndUpdate(
    { _id: 'sale_no' },
    { $inc: { seq: 1 } },
    { new: true, upsert: true }
  ).lean();

  return updated?.seq ?? 1;
}

export default Counter;
