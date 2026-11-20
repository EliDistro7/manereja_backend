// ============================================
// backend/models/manereja/project.js
// ============================================
//
// Changes vs previous version:
//   • Added `expenseItemIds` array field (mirrors salesItemIds)
//   • All existing fields/virtuals/methods unchanged
//
// ============================================

const mongoose = require('mongoose');

const ProjectSchema = new mongoose.Schema(
  {
    // ── Identity ─────────────────────────────────────────────────────────────
    name: {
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

    // ── Ownership ─────────────────────────────────────────────────────────────
    businessProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'BusinessProfile',
      required: true,
      index: true,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ManerejaUser',
      required: true,
      index: true,
    },
    projectLead: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ManerejaUser',
      index: true,
    },
    memberIds: [
      {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'ManerejaUser',
      },
    ],

    // ── Status / Priority ─────────────────────────────────────────────────────
    status: {
      type: String,
      enum: ['draft', 'active', 'completed', 'on-hold', 'cancelled'],
      default: 'draft',
      index: true,
    },
    priority: {
      type: String,
      enum: ['low', 'medium', 'high', 'urgent'],
      default: 'medium',
    },

    // ── Dates ─────────────────────────────────────────────────────────────────
    startDate: { type: Date },
    endDate:   { type: Date },
    actualCompletionDate: { type: Date },

    // ── Goal ──────────────────────────────────────────────────────────────────
    goalDescription: { type: String, trim: true },
    goalTargetValue: { type: Number, min: 0 },
    goalUnit:        { type: String, trim: true },

    // ── Progress ──────────────────────────────────────────────────────────────
    totalTasks:          { type: Number, default: 0, min: 0 },
    completedTasks:      { type: Number, default: 0, min: 0 },
    progressPercentage:  { type: Number, default: 0, min: 0, max: 100 },
    totalTaskWeight:     { type: Number, default: 0, min: 0 },
    completedTaskWeight: { type: Number, default: 0, min: 0 },

    // ── Budget ────────────────────────────────────────────────────────────────
    estimatedBudget: { type: Number, min: 0 },
    actualSpent:     { type: Number, min: 0 },

    // ── Linked items ──────────────────────────────────────────────────────────
    /**
     * Sales items (products/services) linked to this project.
     * Stored as the SalesItem._id strings (uuid-keyed, same as SalesItem schema).
     */
    salesItemIds: {
      type: [String],
      default: [],
    },

    /**
     * Expense items linked to this project.
     * Stored as the ExpenseItem._id strings (uuid-keyed, same as ExpenseItem schema).
     */
    expenseItemIds: {
      type: [String],
      default: [],
    },

    // ── Media ─────────────────────────────────────────────────────────────────
    coverImageUrl: { type: String, default: null },

    // ── Soft-delete ───────────────────────────────────────────────────────────
    isDeleted: { type: Boolean, default: false, index: true },
  },
  {
    timestamps: true,
    toJSON: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret._id.toString();
        ret._id = ret._id.toString();
        return ret;
      },
    },
    toObject: {
      virtuals: true,
      transform(doc, ret) {
        ret.id  = ret._id.toString();
        ret._id = ret._id.toString();
        return ret;
      },
    },
  },
);

// ── Indexes ───────────────────────────────────────────────────────────────────

ProjectSchema.index({ businessProfileId: 1, status: 1 });
ProjectSchema.index({ businessProfileId: 1, isDeleted: 1 });
ProjectSchema.index({ createdBy: 1, isDeleted: 1 });
ProjectSchema.index({ memberIds: 1 });
ProjectSchema.index({ salesItemIds: 1 });
ProjectSchema.index({ expenseItemIds: 1 });   // ← new
ProjectSchema.index({ name: 'text', description: 'text' });
ProjectSchema.index({ createdAt: -1 });

// ── Virtuals ──────────────────────────────────────────────────────────────────

ProjectSchema.virtual('isOverBudget').get(function () {
  return (
    this.estimatedBudget != null &&
    this.actualSpent     != null &&
    this.actualSpent > this.estimatedBudget
  );
});

ProjectSchema.virtual('budgetUtilisation').get(function () {
  if (!this.estimatedBudget || this.estimatedBudget <= 0) return 0;
  return Math.min(100, ((this.actualSpent || 0) / this.estimatedBudget) * 100);
});

ProjectSchema.virtual('isComplete').get(function () {
  return this.status === 'completed';
});

ProjectSchema.virtual('isActive').get(function () {
  return this.status === 'active';
});

ProjectSchema.virtual('hasSalesItems').get(function () {
  return this.salesItemIds.length > 0;
});

ProjectSchema.virtual('hasExpenseItems').get(function () {
  return this.expenseItemIds.length > 0;
});

// ── Static helpers ────────────────────────────────────────────────────────────

/** All non-deleted projects for a profile. */
ProjectSchema.statics.findByProfile = function (businessProfileId, filters = {}) {
  return this.find({ businessProfileId, isDeleted: false, ...filters }).sort('-createdAt');
};

/** Projects where a user is creator, lead, or member. */
ProjectSchema.statics.findForUser = function (userId, businessProfileId, filters = {}) {
  return this.find({
    businessProfileId,
    isDeleted: false,
    $or: [{ createdBy: userId }, { projectLead: userId }, { memberIds: userId }],
    ...filters,
  }).sort('-updatedAt');
};

/** Projects linked to a specific sales item. */
ProjectSchema.statics.findBySalesItem = function (salesItemId, filters = {}) {
  return this.find({ salesItemIds: salesItemId, isDeleted: false, ...filters }).sort('-createdAt');
};

/** Projects linked to a specific expense item. */
ProjectSchema.statics.findByExpenseItem = function (expenseItemId, filters = {}) {
  return this.find({ expenseItemIds: expenseItemId, isDeleted: false, ...filters }).sort('-createdAt');
};

module.exports = mongoose.model('Project', ProjectSchema);