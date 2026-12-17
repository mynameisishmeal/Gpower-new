import mongoose, { Schema, Model } from 'mongoose';
import { IPrinter } from '@/types';

const PrinterSchema = new Schema<IPrinter>({
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    index: true,
  },
  serviceUUID: {
    type: String,
    default: '',
    trim: true,
  },
  characteristicUUID: {
    type: String,
    default: '',
    trim: true,
  },
  printerName: {
    type: String,
    default: '',
    trim: true,
  },
  printerType: {
    type: String,
    enum: ['bluetooth', 'wired', 'network'],
    default: 'bluetooth',
  },
  regtime: {
    type: Date,
    default: Date.now,
  },
});

const Printer: Model<IPrinter> =
  mongoose.models.Printer || mongoose.model<IPrinter>('Printer', PrinterSchema, 'printers');

export default Printer;
