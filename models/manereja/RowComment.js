// models/manereja/RowComment.js
//
// A comment left on one row of a report table.
//
// Comments belong to the ROW, not to a person: every staff member of the
// business profile reads the same thread. That is the difference from RowFlag,
// which is scoped to its creator and assignees and is meant for follow-up
// rather than discussion.
//
// A row is identified by (submissionId, rowId) — the same pair RowFlag uses.
// Storing it that way means a comment survives edits to the row's values and
// can be fetched without loading the submission.

const mongoose = require('mongoose');

const rowCommentSchema = new mongoose.Schema({
  // ── Row identity ──────────────────────────────────────────────────────────
  submissionId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ReportSubmission',
    required: true,
    index:    true,
  },
  rowId: {
    type:     String,
    required: true,
    index:    true,
  },

  // ── Scope ─────────────────────────────────────────────────────────────────
  // templateId drives the table-wide fetch (one request gets every comment on
  // the table). businessProfileId is the authorisation boundary. Both are
  // derived server-side from the template, never trusted from the client.
  templateId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ReportTemplate',
    required: true,
    index:    true,
  },
  projectId: {
    type:    mongoose.Schema.Types.ObjectId,
    ref:     'Project',
    default: null,
  },
  businessProfileId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'BusinessProfile',
    required: true,
    index:    true,
  },

  authorId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ManerejaUser',
    required: true,
  },

  content: {
    type:      String,
    required:  true,
    trim:      true,
    maxlength: 2000,
  },

  // ── Lifecycle ─────────────────────────────────────────────────────────────
  editedAt:  { type: Date,    default: null },
  isDeleted: { type: Boolean, default: false },
  deletedAt: { type: Date,    default: null },

}, { timestamps: true });

// Table-wide fetch: every live comment on a template, oldest first.
rowCommentSchema.index(
  { templateId: 1, isDeleted: 1, createdAt: 1 },
  { name: 'idx_template_live_chrono' },
);

// Single-thread fetch for one row.
rowCommentSchema.index(
  { submissionId: 1, rowId: 1, isDeleted: 1, createdAt: 1 },
  { name: 'idx_row_live_chrono' },
);

module.exports = mongoose.model('RowComment', rowCommentSchema);