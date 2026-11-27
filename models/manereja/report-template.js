// models/manereja/report-template.js
//
// Added: alarms[] sub-document — admin-defined alarm configurations that
// are auto-provisioned on employee devices when they load tasks with
// pending reports for this template.
//
// Added: 'coordinates' column type — stores a lat/lng + address string
// (JSON-encoded) picked via MapPickerScreen on the Flutter client.
//
// Added: points scoring system — each column can carry an optional flat
// point value (points) and, for dropdown fields, a per-option point map
// (dropdownOptionPoints). The Flutter client scores rows locally using
// ReportTemplate.scoreRow(); the server stores the config and round-trips
// it without modification.
//
// Added: 'formula' column type — a computed column whose value is derived
// automatically from a mathematical expression (formulaExpression). Employees
// cannot edit formula cells. Formula columns are excluded from points scoring.
//
// Added: 'image' column type — supports multi-photo upload with maxImages
// (1–10) and imagePrefix for R2 storage organisation.
//
// Added: pointsFormula — an optional expression on any non-formula column
// that computes awarded points dynamically via the Flutter FormulaEngine.
// Takes precedence over the flat `points` value when present.
//
// Added: isPublic — marks a template as shared across all staff of the
// business profile. When false (default), only task assignees and managers
// can see the template and its submissions; approved submissions are frozen.
// When true, all staff can view submissions and admins/owners can edit rows
// even after approval.

const mongoose = require('mongoose');

// ─── Column sub-schema ────────────────────────────────────────────────────────

const reportTemplateColumnSchema = new mongoose.Schema({
  id:    { type: String, required: true },
  label: { type: String, required: true, trim: true },
  type: {
    type: String,
    enum: [
      'text', 'number', 'date', 'time', 'dropdown',
      'checkbox', 'currency', 'percentage',
      'coordinates',  // lat/lng + address — picked via MapPickerScreen
      'formula',      // computed column — read-only for employees
      'image',        // photo upload — stored in R2
    ],
    required: true,
  },
  required:        { type: Boolean, default: false },
  dropdownOptions: [{ type: String }],

  // ── Formula (value) ──────────────────────────────────────────────────────
  //
  // Only meaningful when type === 'formula'.
  //
  // Syntax:   {col_id} * {other_col} + 100
  // Supports: + - * / %
  //           ROUND(), FLOOR(), CEIL()
  //           IF(condition, then, else)
  //           SUM({col_id}), AVG({col_id})  ← across all submitted rows
  //
  // Formula columns are always read-only for employees and are excluded
  // from points scoring.
  formulaExpression: { type: String, default: undefined },

  minValue:        { type: Number },
  maxValue:        { type: Number },
  placeholder:     { type: String },
  defaultValue:    { type: String },

  publicWindow: {
  type: String,
  enum: ['all','today','this_week','this_month','this_quarter','this_year',
         'last_7_days','last_30_days','last_90_days'],
  default: 'all',
},

  // ── Image upload ──────────────────────────────────────────────────────────
  //
  // Only meaningful when type === 'image'.
  //
  // maxImages: how many photos the employee can attach (1–10, default 1).
  // imagePrefix: R2 storage prefix — defaults to 'reports/images' on the
  //   client. Admins can override to 'reports/site-photos', 'reports/receipts'
  //   etc. to keep uploads organised in the bucket.
  maxImages: {
    type:    Number,
    min:     1,
    max:     10,
    default: undefined,   // absent unless type === 'image'
  },
  imagePrefix: {
    type:    String,
    trim:    true,
    default: undefined,   // absent unless type === 'image'
  },

  // ── Points scoring ────────────────────────────────────────────────────────
  //
  // points
  //   The base point value for this field.
  //   • Non-dropdown fields: awarded when the field is filled in (non-empty).
  //   • Dropdown fields: used as a fallback when the selected option is not
  //     present in dropdownOptionPoints.
  //   • null/omitted → field is unscored (contributes 0 pts).
  //   • Formula columns always contribute 0 pts regardless of this value.
  //
  // pointsFormula
  //   Optional on any non-formula column. When set, the Flutter FormulaEngine
  //   evaluates this expression against the row's data and the result is used
  //   as the awarded points instead of the flat `points` value. Supply a
  //   static `points` value alongside it to give progress bars a meaningful
  //   ceiling; if omitted, the live ceiling equals the live awarded value.
  //
  //   Example: 'IF({quality_score} >= 90, 10, IF({quality_score} >= 70, 5, 0))'
  //
  // dropdownOptionPoints
  //   Only meaningful for type === 'dropdown'.
  //   A key-value map of { optionLabel: pointsInt } that overrides the flat
  //   'points' value for each specific option.
  //
  //   Example:
  //     dropdownOptions:      ["Employee", "Manager"]
  //     dropdownOptionPoints: { "Employee": 1, "Manager": 3 }
  //     points: 1   ← fallback for any option not listed above

  points: {
    type:    Number,
    min:     0,
    default: null,   // null = unscored
  },

  pointsFormula: { type: String, default: undefined },

  dropdownOptionPoints: {
    type:    Map,
    of:      Number,
    default: undefined,   // absent unless the column is a scored dropdown
  },

}, { _id: false });

// ─── Alarm sub-schema ─────────────────────────────────────────────────────────

const templateAlarmSchema = new mongoose.Schema({
  alarmDefinitionId: { type: String, required: true },
  title: { type: String, trim: true },
  body: { type: String, trim: true, default: '' },
  deliveryMode: {
    type:    String,
    enum:    ['notification', 'alarm'],
    default: 'notification',
  },
  repeat: {
    type:    String,
    enum:    ['once', 'hourly', 'daily', 'weekly', 'custom'],
    default: 'daily',
  },
  customIntervalMinutes: { type: Number, min: 1 },
  scheduledTime: {
    type:     String,
    required: true,
    validate: {
      validator: v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      message:   'scheduledTime must be HH:MM 24-hour format',
    },
  },
  isActive:   { type: Boolean, default: true },
  soundAsset: { type: String },
  createdAt:  { type: Date, default: Date.now },
}, { _id: false });

// ─── Main template schema ─────────────────────────────────────────────────────

const reportTemplateSchema = new mongoose.Schema({
  projectId: {
    type: mongoose.Schema.Types.ObjectId, ref: 'Project',
    required: true, index: true,
  },
  businessProfileId: {
    type: mongoose.Schema.Types.ObjectId, ref: 'BusinessProfile',
    required: true, index: true,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId, ref: 'ManerejaUser',
    required: true,
  },

  name:        { type: String, required: true, trim: true },
  description: { type: String, trim: true },

  reportType: {
    type: String, enum: ['operational', 'outcome_based'], default: 'operational',
  },

  columns: {
    type: [reportTemplateColumnSchema], required: true,
    validate: { validator: cols => cols.length > 0, message: 'At least one column is required' },
  },

  requiresApproval:         { type: Boolean, default: true },
  allowMultipleSubmissions: { type: Boolean, default: false },
  submissionFrequency: {
    type: String, enum: ['daily', 'weekly', 'monthly', 'per-task'], default: 'daily',
  },
  reportingTime: {
    type: String, default: '18:00',
    validate: {
      validator: v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      message: 'reportingTime must be HH:MM 24-hour format',
    },
  },

  // ── Visibility ─────────────────────────────────────────────────────────────
  //
  // false (default) — private template.
  //   Only the assignees of the task this template is attached to, plus
  //   managers / owners, can see it and its submissions.
  //   Approved submissions are frozen for everyone.
  //
  // true — shared template.
  //   Every staff member of [businessProfileId] can see the template and
  //   read every submission made against it.
  //   Admins / owners may still edit rows even after a submission is approved,
  //   making the shared dataset maintainable.
  //
  // The server must enforce this rule on every read and write; the Flutter
  // client uses it only for UI gating.
  isPublic: { type: Boolean, default: false },

  alarms: {
    type:    [templateAlarmSchema],
    default: [],
    validate: {
      validator: alarms => alarms.length <= 5,
      message:   'A template may have at most 5 alarm definitions',
    },
  },

  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date },
}, { timestamps: true });

reportTemplateSchema.index({ projectId: 1, isDeleted: 1 });
reportTemplateSchema.index({ businessProfileId: 1 });

module.exports = mongoose.model('ReportTemplate', reportTemplateSchema);