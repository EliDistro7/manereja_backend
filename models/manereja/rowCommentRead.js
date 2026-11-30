// models/manereja/RowCommentRead.js
//
// Per-user read receipt for one row's comment thread. Same shape as
// RowFlagRead: a single lastReadAt per (row, user), and anything newer than it
// counts as unread.
//
// Thread-level rather than per-comment on purpose. One document per row a user
// has actually opened, instead of one per comment per user — on a shared table
// with thousands of rows and twenty staff, the per-comment version is the
// collection that eventually hurts.

const mongoose = require('mongoose');

const rowCommentReadSchema = new mongoose.Schema({
  // Row identity — matches RowComment.
  submissionId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ReportSubmission',
    required: true,
  },
  rowId: {
    type:     String,
    required: true,
  },

  // Carried so the table-wide fetch can pull every receipt for a template in
  // one query instead of one per row.
  templateId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ReportTemplate',
    required: true,
    index:    true,
  },

  userId: {
    type:     mongoose.Schema.Types.ObjectId,
    ref:      'ManerejaUser',
    required: true,
  },

  lastReadAt: {
    type:    Date,
    default: Date.now,
  },
}, { timestamps: true });

// One receipt per user per row — upserted on every open.
rowCommentReadSchema.index(
  { submissionId: 1, rowId: 1, userId: 1 },
  { unique: true, name: 'idx_row_user_unique' },
);

// The read path: every receipt this user holds on this template.
rowCommentReadSchema.index(
  { templateId: 1, userId: 1 },
  { name: 'idx_template_user' },
);

module.exports = mongoose.model('RowCommentRead', rowCommentReadSchema);