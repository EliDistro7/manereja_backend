// ============================================
// backend/models/manereja/ExpenseItem.js
// ============================================

const mongoose = require('mongoose');

// ─── Enums (mirrored from Dart) ────────────────────────────────────────────────

const EXPENSE_TYPES = ['business', 'nonBusiness', 'manufacturing', 'stock'];

const TRANSACTION_STATUSES = ['completed', 'pending', 'cancelled'];

const TRANSACTION_TYPES = ['purchase', 'usage', 'adjustment'];

// ─── ExpenseButtonConfig Sub-schema ───────────────────────────────────────────

const ExpenseButtonConfigSchema = new mongoose.Schema(
  {
    label:  { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    color:  { type: String },
  },
  { _id: false },
);

// ─── ExpenseItem Schema ────────────────────────────────────────────────────────

const ExpenseItemSchema = new mongoose.Schema(
  {
    // ── Identity ────────────────────────────────────────────────────────────
    _id: { type: String, required: true }, // uuid from Flutter client
    uuid: { type: String, index: true, sparse: true },

    // ── Ownership ───────────────────────────────────────────────────────────
    profileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Profile',
      required: true,
      index: true,
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ManerejaUser',
      required: true,
      index: true,
    },

    // ── Basic info ──────────────────────────────────────────────────────────
    title: {
      type: String,
      required: true,
      trim: true,
      index: true,
    },
    description: {
      type: String,
      trim: true,
      maxlength: 2000,
    },
    category: {
      type: String,
      trim: true,
      index: true,
    },

    // ── Classification ──────────────────────────────────────────────────────
    expenseType: {
      type: String,
      enum: EXPENSE_TYPES,
      default: 'nonBusiness',
      index: true,
    },

    // ── Quick-add buttons ───────────────────────────────────────────────────
    addButtons: [ExpenseButtonConfigSchema],

    // ── Savings / Goal linkage ──────────────────────────────────────────────
    linkedSavingsAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SavingsAccount',
      index: true,
      sparse: true,
    },
    linkedGoalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SavingsGoal',
      index: true,
      sparse: true,
    },
    autoDeductFromSavings: { type: Boolean, default: false },
    requireApproval:       { type: Boolean, default: true  },

    // ── Manufacturing linkage (multi-link) ──────────────────────────────────
    linkedManufacturingSalesItemIds: {
      type: [String], // array of SalesItem._id (uuid strings)
      default: [],
      index: true,
    },
    // Legacy single-link field — kept for read-time migration only, never written
    linkedManufacturingSalesItemId: {
      type: String,
      default: null,
    },
    autoAddToManufacturingCost: { type: Boolean, default: true },

    // ── Material / Inventory fields ─────────────────────────────────────────
    isMaterial: { type: Boolean, default: false, index: true },

    currentStock: {
      type: Number,
      default: 0,
      min: 0,
    },
    minimumStockLevel: {
      type: Number,
      default: 0,
      min: 0,
    },
    unit: {
      type: String,
      trim: true,
    },
    costPerUnit: {
      type: Number,
      default: 0,
      min: 0,
    },
    lastRestockDate: { type: Date },
    lastUsedDate:    { type: Date },

    // ── Misc ────────────────────────────────────────────────────────────────
    recordedDate: { type: Date },
  },
  {
    timestamps: true, // createdAt, updatedAt
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret.uuid || ret._id;
        ret._id = typeof ret._id === 'string' ? ret._id : ret._id.toString();
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret.uuid || ret._id;
        ret._id = typeof ret._id === 'string' ? ret._id : ret._id.toString();
        return ret;
      },
    },
  },
);

// ── Indexes ───────────────────────────────────────────────────────────────────

ExpenseItemSchema.index({ profileId: 1, expenseType: 1 });
ExpenseItemSchema.index({ userId:    1, expenseType: 1 });
ExpenseItemSchema.index({ isMaterial: 1, expenseType: 1 });
ExpenseItemSchema.index({ linkedManufacturingSalesItemIds: 1 });
ExpenseItemSchema.index({ title: 'text', description: 'text', category: 'text' });
ExpenseItemSchema.index({ createdAt: -1 });

// ── Virtuals ──────────────────────────────────────────────────────────────────

ExpenseItemSchema.virtual('expenseTypeLabel').get(function () {
  const labels = {
    business:        'Business',
    nonBusiness:     'Non-Business',
    manufacturing:   'Manufacturing',
    stock:           'Stock',
  };
  return labels[this.expenseType] || 'Unknown';
});

ExpenseItemSchema.virtual('isBusiness').get(function () {
  return this.expenseType === 'business';
});
ExpenseItemSchema.virtual('isNonBusiness').get(function () {
  return this.expenseType === 'nonBusiness';
});
ExpenseItemSchema.virtual('isManufacturing').get(function () {
  return this.expenseType === 'manufacturing';
});
ExpenseItemSchema.virtual('isStock').get(function () {
  return this.expenseType === 'stock';
});

ExpenseItemSchema.virtual('hasCategory').get(function () {
  return !!(this.category && this.category.trim().length > 0);
});
ExpenseItemSchema.virtual('displayCategory').get(function () {
  return this.category || 'Uncategorized';
});

ExpenseItemSchema.virtual('hasLinkedSavings').get(function () {
  return !!this.linkedSavingsAccountId;
});
ExpenseItemSchema.virtual('hasLinkedGoal').get(function () {
  return !!this.linkedGoalId;
});
ExpenseItemSchema.virtual('isFullyLinked').get(function () {
  return this.hasLinkedSavings && this.hasLinkedGoal;
});
ExpenseItemSchema.virtual('willAutoDeduct').get(function () {
  return this.hasLinkedSavings && this.autoDeductFromSavings;
});

// Manufacturing linkage virtuals
ExpenseItemSchema.virtual('isLinkedToManufacturingItem').get(function () {
  return this.linkedManufacturingSalesItemIds.length > 0;
});
ExpenseItemSchema.virtual('isLinkedToMultipleManufacturingItems').get(function () {
  return this.linkedManufacturingSalesItemIds.length > 1;
});
ExpenseItemSchema.virtual('willAutoAddToManufacturingCost').get(function () {
  return this.isLinkedToManufacturingItem && this.autoAddToManufacturingCost;
});
ExpenseItemSchema.virtual('manufacturingLinkageStatus').get(function () {
  const count = this.linkedManufacturingSalesItemIds.length;
  if (count === 0) return 'Not linked to any manufacturing item';
  if (count === 1) {
    return this.willAutoAddToManufacturingCost
      ? 'Auto-adds to 1 manufacturing item'
      : 'Linked to 1 item (manual cost addition)';
  }
  return this.willAutoAddToManufacturingCost
    ? `Auto-adds to ${count} manufacturing items`
    : `Linked to ${count} items (manual)`;
});

// Material virtuals
ExpenseItemSchema.virtual('isNonMaterial').get(function () {
  return !this.isMaterial;
});
ExpenseItemSchema.virtual('displayUnit').get(function () {
  return this.unit || 'units';
});
ExpenseItemSchema.virtual('isLowStock').get(function () {
  return this.isMaterial && this.currentStock <= this.minimumStockLevel;
});
ExpenseItemSchema.virtual('isOutOfStock').get(function () {
  return this.isMaterial && this.currentStock <= 0;
});
ExpenseItemSchema.virtual('totalStockValue').get(function () {
  return this.isMaterial ? this.currentStock * this.costPerUnit : 0;
});
ExpenseItemSchema.virtual('stockStatusLabel').get(function () {
  if (!this.isMaterial)      return 'N/A';
  if (this.isOutOfStock)     return 'Out of Stock';
  if (this.isLowStock)       return 'Low Stock';
  return 'In Stock';
});
ExpenseItemSchema.virtual('stockLevelPercentage').get(function () {
  if (!this.isMaterial || this.minimumStockLevel <= 0) return 0;
  return Math.min(100, (this.currentStock / this.minimumStockLevel) * 100);
});
ExpenseItemSchema.virtual('hasAnyIntegration').get(function () {
  return this.hasLinkedSavings || this.hasLinkedGoal || this.isLinkedToManufacturingItem;
});

// ── Instance methods ──────────────────────────────────────────────────────────

/**
 * Check whether this expense is linked to a specific sales item ID.
 */
ExpenseItemSchema.methods.isLinkedTo = function (salesItemId) {
  return this.linkedManufacturingSalesItemIds.includes(salesItemId);
};

/**
 * Add stock (material items only). Optionally update costPerUnit.
 */
ExpenseItemSchema.methods.addStock = function (amount, newCostPerUnit) {
  if (!this.isMaterial) throw new Error('Cannot add stock to a non-material expense item');
  if (amount <= 0)      throw new Error('Stock amount must be greater than zero');

  this.currentStock  += amount;
  if (newCostPerUnit !== undefined) this.costPerUnit = newCostPerUnit;
  this.lastRestockDate = new Date();
  return this.save();
};

/**
 * Deduct stock (material items only). Throws if insufficient.
 */
ExpenseItemSchema.methods.deductStock = function (amount) {
  if (!this.isMaterial)         throw new Error('Cannot deduct stock from a non-material expense item');
  if (amount > this.currentStock) {
    throw new Error(
      `Insufficient stock. Required: ${amount} ${this.displayUnit}, ` +
      `Available: ${this.currentStock} ${this.displayUnit}`,
    );
  }

  this.currentStock -= amount;
  this.lastUsedDate  = new Date();
  return this.save();
};

/**
 * Cost for a given quantity of material.
 */
ExpenseItemSchema.methods.calculateCostForAmount = function (amount) {
  return this.isMaterial ? amount * this.costPerUnit : 0;
};

/**
 * Check whether sufficient material stock is available.
 */
ExpenseItemSchema.methods.hasSufficientStock = function (requiredAmount) {
  return !this.isMaterial || this.currentStock >= requiredAmount;
};

/**
 * Returns a material-usage summary (mirrors the Dart helper).
 */
ExpenseItemSchema.methods.getMaterialUsageSummary = function () {
  if (!this.isMaterial) {
    return { isMaterial: false, message: 'This is not a material item' };
  }
  return {
    isMaterial:          true,
    currentStock:        this.currentStock,
    minimumStockLevel:   this.minimumStockLevel,
    unit:                this.displayUnit,
    costPerUnit:         this.costPerUnit,
    totalStockValue:     this.totalStockValue,
    stockStatus:         this.stockStatusLabel,
    isLowStock:          this.isLowStock,
    isOutOfStock:        this.isOutOfStock,
    stockLevelPercentage: this.stockLevelPercentage,
    lastRestockDate:     this.lastRestockDate,
    lastUsedDate:        this.lastUsedDate,
  };
};

/**
 * Validate a standard expense recording.
 */
ExpenseItemSchema.methods.validateExpenseRecording = function (amount, availableBalance) {
  if (amount <= 0) return 'Expense amount must be greater than zero';
  if (this.willAutoDeduct && availableBalance != null) {
    if (availableBalance < amount) {
      return (
        `Insufficient balance in linked savings account. ` +
        `Available: ${availableBalance.toFixed(0)} TZS, ` +
        `Required: ${amount.toFixed(0)} TZS`
      );
    }
  }
  return null;
};

/**
 * Validate a manufacturing-type expense recording.
 */
ExpenseItemSchema.methods.validateManufacturingExpense = function (amount) {
  if (!this.isManufacturing) return null;
  if (amount <= 0) return 'Manufacturing expense amount must be greater than zero';
  if (!this.isLinkedToManufacturingItem) {
    return 'Manufacturing expense must be linked to a manufacturing sales item';
  }
  return null;
};

/**
 * Validate material usage for a given amount.
 */
ExpenseItemSchema.methods.validateMaterialUsage = function (amount) {
  if (!this.isMaterial) return 'This is not a material item';
  if (amount <= 0)      return 'Usage amount must be greater than zero';
  if (!this.hasSufficientStock(amount)) {
    return (
      `Insufficient material stock. ` +
      `Required: ${amount} ${this.displayUnit}, ` +
      `Available: ${this.currentStock} ${this.displayUnit}`
    );
  }
  return null;
};

/**
 * Migration helper: promote a legacy single-link field to the multi-link array.
 * Call this once during a data-migration run, not on every request.
 */
ExpenseItemSchema.methods.migrateLegacyMfgLink = function () {
  const legacy = this.linkedManufacturingSalesItemId;
  if (
    legacy &&
    legacy.length > 0 &&
    !this.linkedManufacturingSalesItemIds.includes(legacy)
  ) {
    this.linkedManufacturingSalesItemIds.push(legacy);
    this.linkedManufacturingSalesItemId = null;
    return this.save();
  }
  return Promise.resolve(this);
};

// ── Static methods ────────────────────────────────────────────────────────────

/** Find all expense items for a profile. */
ExpenseItemSchema.statics.findByProfile = function (profileId, filters = {}) {
  return this.find({ profileId, ...filters }).sort('-createdAt');
};

/** Find all material items (optionally low-stock only). */
ExpenseItemSchema.statics.findMaterials = function (profileId, { lowStockOnly = false } = {}) {
  const query = { profileId, isMaterial: true };
  // Low-stock filter must be done in JS/aggregation because virtual fields
  // are not queryable directly; expose it via aggregation below if needed.
  return this.find(query).sort('title');
};

/** Find expenses linked to a specific manufacturing sales item. */
ExpenseItemSchema.statics.findByManufacturingItem = function (salesItemId, filters = {}) {
  return this.find({
    linkedManufacturingSalesItemIds: salesItemId,
    ...filters,
  }).sort('-createdAt');
};

/** Full-text search. */
ExpenseItemSchema.statics.searchItems = function (query, profileId, filters = {}) {
  return this.find({
    $text: { $search: query },
    profileId,
    ...filters,
  }).sort({ score: { $meta: 'textScore' } });
};

/** Aggregate total manufacturing cost across linked expense items for a sales item. */
ExpenseItemSchema.statics.getTotalManufacturingCostForItem = async function (salesItemId) {
  const ExpenseTransaction = mongoose.model('ExpenseTransaction');
  const result = await ExpenseTransaction.aggregate([
    {
      $match: {
        manufacturingSalesItemId: salesItemId,
        wasAddedToManufacturingCost: true,
        status: 'completed',
      },
    },
    {
      $group: {
        _id: null,
        totalCost: { $sum: '$amount' },
        transactionCount: { $sum: 1 },
      },
    },
  ]);
  return result[0] ?? { totalCost: 0, transactionCount: 0 };
};

const ExpenseItem = mongoose.model('ExpenseItem', ExpenseItemSchema);

// ─── ExpenseTransaction Schema ─────────────────────────────────────────────────

const ExpenseTransactionSchema = new mongoose.Schema(
  {
    // ── Identity ──────────────────────────────────────────────────────────
    _id: { type: String, required: true }, // uuid from Flutter

    // ── Core ──────────────────────────────────────────────────────────────
    expenseItemId: {
      type: String,
      ref: 'ExpenseItem',
      required: true,
      index: true,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
    notes: { type: String, trim: true, maxlength: 1000 },

    // ── Status / Type ──────────────────────────────────────────────────────
    status: {
      type: String,
      enum: TRANSACTION_STATUSES,
      default: 'completed',
      index: true,
    },
    transactionType: {
      type: String,
      enum: TRANSACTION_TYPES,
      default: 'purchase',
      index: true,
    },

    // ── Savings linkage ────────────────────────────────────────────────────
    savingsAccountId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SavingsAccount',
      sparse: true,
    },
    goalId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SavingsGoal',
      sparse: true,
    },
    wasAutoDeducted:      { type: Boolean, default: false },
    balanceAfterDeduction:{ type: Number },
    savingsTransactionId: { type: String },

    // ── Manufacturing linkage ──────────────────────────────────────────────
    manufacturingSalesItemId: {
      type: String, // SalesItem._id (uuid)
      index: true,
      sparse: true,
    },
    wasAddedToManufacturingCost: { type: Boolean, default: false },

    // ── Material usage ─────────────────────────────────────────────────────
    materialQuantityUsed:  { type: Number, min: 0 },
    stockAfterTransaction: { type: Number, min: 0 },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret._id;
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret._id;
        return ret;
      },
    },
  },
);

// ── Indexes ───────────────────────────────────────────────────────────────────

ExpenseTransactionSchema.index({ expenseItemId: 1, timestamp: -1 });
ExpenseTransactionSchema.index({ manufacturingSalesItemId: 1, status: 1 });
ExpenseTransactionSchema.index({ savingsAccountId: 1, status: 1 });
ExpenseTransactionSchema.index({ timestamp: -1 });

// ── Virtuals ──────────────────────────────────────────────────────────────────

ExpenseTransactionSchema.virtual('hasLinkedSavings').get(function () {
  return !!this.savingsAccountId;
});
ExpenseTransactionSchema.virtual('hasLinkedGoal').get(function () {
  return !!this.goalId;
});
ExpenseTransactionSchema.virtual('isCompleted').get(function () {
  return this.status === 'completed';
});
ExpenseTransactionSchema.virtual('isPending').get(function () {
  return this.status === 'pending';
});
ExpenseTransactionSchema.virtual('isCancelled').get(function () {
  return this.status === 'cancelled';
});
ExpenseTransactionSchema.virtual('isManufacturingExpense').get(function () {
  return !!this.manufacturingSalesItemId;
});
ExpenseTransactionSchema.virtual('manufacturingCostAdded').get(function () {
  return this.isManufacturingExpense && this.wasAddedToManufacturingCost;
});
ExpenseTransactionSchema.virtual('isMaterialTransaction').get(function () {
  return this.materialQuantityUsed != null && this.materialQuantityUsed > 0;
});
ExpenseTransactionSchema.virtual('isPurchase').get(function () {
  return this.transactionType === 'purchase';
});
ExpenseTransactionSchema.virtual('isUsage').get(function () {
  return this.transactionType === 'usage';
});
ExpenseTransactionSchema.virtual('isAdjustment').get(function () {
  return this.transactionType === 'adjustment';
});
ExpenseTransactionSchema.virtual('transactionTypeLabel').get(function () {
  const labels = {
    purchase:   'Purchase/Restock',
    usage:      'Material Usage',
    adjustment: 'Stock Adjustment',
  };
  return labels[this.transactionType] || 'Unknown';
});
ExpenseTransactionSchema.virtual('statusLabel').get(function () {
  const labels = {
    completed: 'Completed',
    pending:   'Pending Approval',
    cancelled: 'Cancelled',
  };
  return labels[this.status] || 'Unknown';
});

// ── Static methods ────────────────────────────────────────────────────────────

/** All transactions for a given expense item, newest first. */
ExpenseTransactionSchema.statics.findByExpenseItem = function (expenseItemId, filters = {}) {
  return this.find({ expenseItemId, ...filters }).sort('-timestamp');
};

/** All transactions feeding into a manufacturing sales item. */
ExpenseTransactionSchema.statics.findByManufacturingItem = function (salesItemId, filters = {}) {
  return this.find({ manufacturingSalesItemId: salesItemId, ...filters }).sort('-timestamp');
};

/** Transactions within a date range. */
ExpenseTransactionSchema.statics.findInDateRange = function (
  profileId,
  startDate,
  endDate,
  filters = {},
) {
  return this.find({
    timestamp: { $gte: startDate, $lte: endDate },
    ...filters,
  }).sort('-timestamp');
};

/** Aggregate spending totals per expense type for a list of expense-item IDs. */
ExpenseTransactionSchema.statics.getTotalsByType = function (expenseItemIds) {
  return this.aggregate([
    {
      $match: {
        expenseItemId: { $in: expenseItemIds },
        status: 'completed',
      },
    },
    {
      $lookup: {
        from: 'expenseitems',
        localField: 'expenseItemId',
        foreignField: '_id',
        as: 'expenseItem',
      },
    },
    { $unwind: '$expenseItem' },
    {
      $group: {
        _id: '$expenseItem.expenseType',
        totalAmount: { $sum: '$amount' },
        transactionCount: { $sum: 1 },
      },
    },
    { $sort: { totalAmount: -1 } },
  ]);
};

/** Approve a pending transaction. */
ExpenseTransactionSchema.methods.approve = function () {
  if (this.status !== 'pending') throw new Error('Only pending transactions can be approved');
  this.status = 'completed';
  return this.save();
};

/** Cancel a transaction. */
ExpenseTransactionSchema.methods.cancel = function () {
  if (this.status === 'cancelled') throw new Error('Transaction is already cancelled');
  this.status = 'cancelled';
  return this.save();
};

const ExpenseTransaction = mongoose.model('ExpenseTransaction', ExpenseTransactionSchema);

// ─── Exports ───────────────────────────────────────────────────────────────────

module.exports = {
  ExpenseItem,
  ExpenseTransaction,
  EXPENSE_TYPES,
  TRANSACTION_STATUSES,
  TRANSACTION_TYPES,
};