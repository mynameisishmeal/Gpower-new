import mongoose, { Schema, Model } from 'mongoose';

export interface IExpense {
  _id?: string;
  description: string;
  amount: number;
  category: string;
  expenseDate: string;
  paymentMethod: string;
  addedBy: string;
  notes?: string;
  createdAt?: Date;
  updatedAt?: Date;
}

const ExpenseSchema = new Schema<IExpense>(
  {
    description: { type: String, required: true, trim: true },
    amount: { type: Number, required: true, min: 0 },
    category: { type: String, required: true, trim: true, index: true },
    expenseDate: { type: String, required: true, index: true },
    paymentMethod: { type: String, required: true, trim: true },
    addedBy: { type: String, required: true, trim: true },
    notes: { type: String },
  },
  { timestamps: true }
);

const Expense: Model<IExpense> =
  mongoose.models.Expense || mongoose.model<IExpense>('Expense', ExpenseSchema);

export default Expense;
