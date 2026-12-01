// controllers/manereja/rowCommentController.js
//
// Comments on report-table rows. See models/manereja/RowComment.js for why
// these are separate from RowFlag: a comment is readable by every staff member
// of the business profile, a flag only by its creator and assignees.
//
// Routes (mirror the row-flags mount point):
//   GET    /api/row-comments/unread?businessProfileId=…
//   GET    /api/row-comments?templateId=…[&submissionId=&rowId=]
//   POST   /api/row-comments
//   POST   /api/row-comments/bulk
//   PATCH  /api/row-comments/read
//   PATCH  /api/row-comments/:id
//   DELETE /api/row-comments/:id
//
// UNREAD
//   The list response carries the caller's read receipts alongside the
//   comments, and the client works out what is unread from the two. That is
//   deliberate: computing it here would mean a countDocuments per row, which
//   is what listRowFlags does and is the reason a long flag list is slow.
//   One extra query serves a whole table instead.
//
// AUTHORISATION
//   Scope is derived from the TEMPLATE, never from the request body — a client
//   cannot nominate the profile it is writing into. Any role on the profile
//   (owner / admin / editor / viewer) may read and comment; there is no
//   'member' role, so the check is simply "has a role".
//   Editing is author-only. Deleting is author, owner or admin.

const mongoose         = require('mongoose');
const RowComment       = require('../../models/manereja/RowComment');
const RowCommentRead   = require('../../models/manereja/rowCommentRead');
const ReportTemplate   = require('../../models/manereja/report-template.js');
const ReportSubmission = require('../../models/manereja/report-submission');
const BusinessProfile  = require('../../models/manereja/business-profile');
const User             = require('../../models/manereja/user');
const { notifyUser }   = require('../../services/businessNotificationService');

const MAX_BULK_ROWS = 100;

// ── Notification throttle ─────────────────────────────────────────────────────
// Per recipient per table. A back-and-forth on one row would otherwise persist
// a notification and fire a push for every line. In-memory on purpose: this is
// noise control, not state, and losing it on restart costs nothing.
const NOTIFY_THROTTLE_MS = 2 * 60 * 1000;
const lastNotifiedAt = new Map();   // `${userId}:${templateId}` -> epoch ms

function throttlePasses(userId, templateId, now) {
  const key  = `${userId}:${templateId}`;
  const prev = lastNotifiedAt.get(key);
  if (prev && now - prev < NOTIFY_THROTTLE_MS) return false;

  lastNotifiedAt.set(key, now);
  if (lastNotifiedAt.size > 5000) {
    for (const [k, ts] of lastNotifiedAt) {
      if (now - ts >= NOTIFY_THROTTLE_MS) lastNotifiedAt.delete(k);
    }
  }
  return true;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatComment(doc) {
  const author = doc.authorId;
  const isPopulated = author && typeof author === 'object' && author._id;

  return {
    id:           doc._id.toString(),
    submissionId: doc.submissionId.toString(),
    rowId:        doc.rowId,
    templateId:   doc.templateId.toString(),
    projectId:    doc.projectId ? doc.projectId.toString() : null,
    businessProfileId: doc.businessProfileId.toString(),
    author: isPopulated
      ? {
          id:             author._id.toString(),
          name:           author.name           ?? null,
          email:          author.email          ?? null,
          profilePicture: author.profilePicture ?? null,
        }
      : { id: author ? author.toString() : '', name: null, email: null, profilePicture: null },
    content:   doc.content,
    editedAt:  doc.editedAt  ? doc.editedAt.toISOString()  : null,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

// Resolves the template and the caller's role on its profile in one place.
// Returns { template, profile, role, privileged } or null when access is denied.
async function resolveScope(templateId, userId) {
  if (!templateId) return null;

  const template = await ReportTemplate.findById(templateId)
    .select('_id name projectId businessProfileId isDeleted');
  if (!template || template.isDeleted) return null;

  const profile = await BusinessProfile.findById(template.businessProfileId);
  if (!profile) return null;

  const role = profile.getUserRole(userId.toString());
  if (!role) return null;

  return {
    template,
    templateName: template.name || 'a shared table',
    profile,
    role,
    privileged: role === 'owner' || role === 'admin',
  };
}

// Live update to every staff member of the profile. Comments are shared, so
// this is a profile-wide fan-out rather than the participant list a flag uses.
async function emitToProfileStaff(profile, event, payload) {
  try {
    const ids = new Set([profile.ownerId.toString()]);

    const members = profile.members instanceof Map
      ? Object.fromEntries(profile.members)
      : (profile.members || {});
    for (const uid of Object.keys(members)) ids.add(uid.toString());

    const { getIo, userSockets } = require('../../socket/base');
    const io = getIo();
    if (!io) return;

    let sent = 0;
    for (const uid of ids) {
      const sockets = userSockets[uid];
      if (!sockets || sockets.size === 0) continue;
      for (const sid of sockets) io.to(sid).emit(event, payload);
      sent++;
    }
    console.log(`[rowComment] 📡 ${event} → ${sent}/${ids.size} staff online`);
  } catch (err) {
    console.error('[rowComment] emitToProfileStaff failed:', err.message);
  }
}

// Who hears about a new comment.
//
// Not every member of the profile: on a table the whole company reads, a
// comment on one of five thousand rows is not news to everyone. The people
// with a stake in that row are the ones already talking on it and the person
// whose entry it is.
//
//   • anyone who has commented on the same row before
//   • whoever recorded the row (submission.submittedBy)
//   • minus the person doing the commenting
//
// To notify the whole profile instead, swap the two queries below for the
// ownerId + members list that emitToProfileStaff already builds.
async function resolveCommentRecipients({
  submissionId,
  rowId,
  excludeUserId,
}) {
  const ids = new Set();

  const priorAuthors = await RowComment.find({
    submissionId,
    rowId,
    isDeleted: false,
  }).select('authorId').lean();
  for (const c of priorAuthors) ids.add(c.authorId.toString());

  const submission = await ReportSubmission.findById(submissionId)
    .select('submittedBy')
    .lean();
  if (submission?.submittedBy) ids.add(submission.submittedBy.toString());

  ids.delete(excludeUserId.toString());
  return [...ids];
}

// Bell entry + FCM fallback for the recipients. Fire-and-forget: a comment is
// saved whether or not anyone could be told about it.
async function notifyAboutComments({
  recipientIds,
  template,
  tableName,
  actorName,
  preview,
  rowCount,
}) {
  if (recipientIds.length === 0) return;

  const templateId = template._id.toString();
  const now = Date.now();
  const targets = recipientIds.filter(uid => throttlePasses(uid, templateId, now));
  if (targets.length === 0) return;

  const title = rowCount > 1
    ? `💬 ${actorName} commented on ${rowCount} rows`
    : `💬 ${actorName} commented on a row`;

  const trimmed = (preview || '').trim();
  const body = rowCount > 1
    ? `In "${tableName}": ${trimmed.length > 110 ? `${trimmed.slice(0, 109)}…` : trimmed}`
    : `${tableName} — ${trimmed.length > 120 ? `${trimmed.slice(0, 119)}…` : trimmed}`;

  await Promise.allSettled(targets.map(uid =>
    notifyUser(uid, {
      title,
      body,
      type:     'alert',
      priority: 'normal',
      persist:  true,
      businessProfileId: template.businessProfileId,
      metadata: {
        event:      'row_comment',
        templateId,
        rowCount:   String(rowCount),
      },
      actions: [
        {
          label:     'Open table',
          deepLink:  `/data/${templateId}`,
          isPrimary: true,
        },
      ],
    })
  ));
}

// Confirms the row actually exists on the submission, and that the submission
// belongs to the template being commented on. Without this a typo'd rowId
// would create a comment nothing can ever display.
async function rowExists(submissionId, rowId, templateId) {
  const submission = await ReportSubmission.findById(submissionId)
    .select('rows templateId isDeleted')
    .lean();
  if (!submission || submission.isDeleted) return false;
  if (submission.templateId.toString() !== templateId.toString()) return false;
  return (submission.rows || []).some(r => r.rowId === rowId);
}

// ── GET /api/row-comments/unread ──────────────────────────────────────────────
// Per-template unread counts for the caller across one business profile.
//
// This exists for the bottom-nav badge, which has to be right before any table
// has been opened — a count derived from what the client happens to have
// cached would read zero on a cold start.
//
// One aggregation rather than a query per template: $lookup pulls the caller's
// receipt for each comment's row, and anything with no receipt or a receipt
// older than the comment counts.

exports.getUnreadSummary = async (req, res) => {
  try {
    const { businessProfileId } = req.query;
    if (!businessProfileId) {
      return res.status(400).json({
        success: false,
        message: 'businessProfileId is required',
      });
    }

    const profile = await BusinessProfile.findById(businessProfileId);
    if (!profile || !profile.getUserRole(req.user.id.toString())) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const userId    = new mongoose.Types.ObjectId(req.user.id);
    const profileId = new mongoose.Types.ObjectId(businessProfileId);

    const rows = await RowComment.aggregate([
      {
        $match: {
          businessProfileId: profileId,
          isDeleted: false,
          authorId: { $ne: userId },   // your own words are never unread
        },
      },
      {
        $lookup: {
          from: RowCommentRead.collection.name,
          let: { s: '$submissionId', r: '$rowId' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $eq: ['$submissionId', '$$s'] },
                    { $eq: ['$rowId', '$$r'] },
                    { $eq: ['$userId', userId] },
                  ],
                },
              },
            },
            { $project: { lastReadAt: 1 } },
          ],
          as: 'receipt',
        },
      },
      { $addFields: { lastReadAt: { $arrayElemAt: ['$receipt.lastReadAt', 0] } } },
      {
        $match: {
          $expr: {
            $or: [
              { $not: ['$lastReadAt'] },               // never opened the row
              { $gt: ['$createdAt', '$lastReadAt'] },  // posted since
            ],
          },
        },
      },
      { $group: { _id: '$templateId', count: { $sum: 1 } } },
    ]);

    const byTemplate = {};
    let total = 0;
    for (const r of rows) {
      byTemplate[r._id.toString()] = r.count;
      total += r.count;
    }

    return res.json({ success: true, total, byTemplate });
  } catch (err) {
    console.error('getUnreadSummary error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── GET /api/row-comments ─────────────────────────────────────────────────────
// templateId is required — it is what scopes the read. Pass submissionId+rowId
// as well to fetch a single row's thread.

exports.listRowComments = async (req, res) => {
  try {
    const { templateId, submissionId, rowId } = req.query;

    const scope = await resolveScope(templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const query = { templateId, isDeleted: false };
    if (submissionId) query.submissionId = submissionId;
    if (rowId)        query.rowId        = rowId;

    const comments = await RowComment.find(query)
      .populate('authorId', 'name email profilePicture')
      .sort({ createdAt: 1 });

    // The caller's receipts for this template. Scoped to the same row when the
    // request was, so a single-thread fetch stays a single-thread fetch.
    const readQuery = { templateId, userId: req.user.id };
    if (submissionId) readQuery.submissionId = submissionId;
    if (rowId)        readQuery.rowId        = rowId;

    const receipts = await RowCommentRead.find(readQuery)
      .select('submissionId rowId lastReadAt')
      .lean();

    return res.json({
      success:  true,
      comments: comments.map(formatComment),
      reads: receipts.map(r => ({
        submissionId: r.submissionId.toString(),
        rowId:        r.rowId,
        lastReadAt:   r.lastReadAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error('listRowComments error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── POST /api/row-comments ────────────────────────────────────────────────────

exports.createRowComment = async (req, res) => {
  try {
    const { submissionId, rowId, templateId, content } = req.body;

    if (!submissionId || !rowId || !templateId) {
      return res.status(400).json({
        success: false,
        message: 'submissionId, rowId and templateId are required',
      });
    }
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ success: false, message: 'content is required' });
    }

    const scope = await resolveScope(templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    if (!(await rowExists(submissionId, rowId, templateId))) {
      return res.status(404).json({ success: false, message: 'Row not found on that submission' });
    }

    const comment = await RowComment.create({
      submissionId,
      rowId,
      templateId,
      projectId:         scope.template.projectId ?? null,
      businessProfileId: scope.template.businessProfileId,
      authorId:          req.user.id,
      content:           content.trim(),
    });

    await comment.populate('authorId', 'name email profilePicture');
    const payload = formatComment(comment);

    await emitToProfileStaff(scope.profile, 'row_comment_created', { comment: payload });

    // Recipients are resolved before this comment is counted as a prior one,
    // which is why the query above runs after the create: the actor is removed
    // from the set anyway, so including their own new row is harmless.
    const recipientIds = await resolveCommentRecipients({
      submissionId,
      rowId,
      excludeUserId: req.user.id,
    });
    const actor = await User.findById(req.user.id).select('name').lean();
    notifyAboutComments({
      recipientIds,
      template:  scope.template,
      tableName: scope.templateName,
      actorName: actor?.name ?? 'A teammate',
      preview:   content.trim(),
      rowCount:  1,
    }).catch(e => console.error('[rowComment] notify failed:', e.message));

    return res.status(201).json({ success: true, comment: payload });
  } catch (err) {
    console.error('createRowComment error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── POST /api/row-comments/bulk ───────────────────────────────────────────────
// One comment, many rows — what the table's multi-select does. Rows that fail
// validation are reported back rather than failing the whole batch, so a stale
// selection does not lose the comment on the rows that were still valid.

exports.createRowCommentsBulk = async (req, res) => {
  try {
    const { templateId, content, rows } = req.body;

    if (!templateId || !Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'templateId and a non-empty rows array are required',
      });
    }
    if (rows.length > MAX_BULK_ROWS) {
      return res.status(400).json({
        success: false,
        message: `A single request may not comment on more than ${MAX_BULK_ROWS} rows`,
      });
    }
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ success: false, message: 'content is required' });
    }

    const scope = await resolveScope(templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const trimmed = content.trim();
    const created = [];
    const skipped = [];

    for (const entry of rows) {
      const submissionId = entry?.submissionId;
      const rowId        = entry?.rowId;

      if (!submissionId || !rowId) {
        skipped.push({ submissionId: submissionId ?? null, rowId: rowId ?? null, reason: 'missing ids' });
        continue;
      }
      if (!(await rowExists(submissionId, rowId, templateId))) {
        skipped.push({ submissionId, rowId, reason: 'row not found' });
        continue;
      }

      const comment = await RowComment.create({
        submissionId,
        rowId,
        templateId,
        projectId:         scope.template.projectId ?? null,
        businessProfileId: scope.template.businessProfileId,
        authorId:          req.user.id,
        content:           trimmed,
      });
      await comment.populate('authorId', 'name email profilePicture');
      created.push(formatComment(comment));
    }

    if (created.length > 0) {
      await emitToProfileStaff(scope.profile, 'row_comments_created', { comments: created });

      // One notification per recipient for the whole batch, not one per row.
      const recipients = new Set();
      for (const c of created) {
        const ids = await resolveCommentRecipients({
          submissionId:  c.submissionId,
          rowId:         c.rowId,
          excludeUserId: req.user.id,
        });
        for (const id of ids) recipients.add(id);
      }
      const actor = await User.findById(req.user.id).select('name').lean();
      notifyAboutComments({
        recipientIds: [...recipients],
        template:     scope.template,
        tableName:    scope.templateName,
        actorName:    actor?.name ?? 'A teammate',
        preview:      trimmed,
        rowCount:     created.length,
      }).catch(e => console.error('[rowComment] bulk notify failed:', e.message));
    }

    return res.status(201).json({
      success:  true,
      comments: created,
      skipped,
    });
  } catch (err) {
    console.error('createRowCommentsBulk error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── PATCH /api/row-comments/read ──────────────────────────────────────────────
// Called when a member opens a row's thread. Upserts their receipt to now.
//
// Not broadcast: a read receipt is the reader's own business, and emitting it
// to the whole profile would be a lot of traffic to tell nineteen people
// something none of them can see.

exports.markRowCommentsRead = async (req, res) => {
  try {
    const { templateId, submissionId, rowId } = req.body;

    if (!templateId || !submissionId || !rowId) {
      return res.status(400).json({
        success: false,
        message: 'templateId, submissionId and rowId are required',
      });
    }

    const scope = await resolveScope(templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const lastReadAt = new Date();
    await RowCommentRead.findOneAndUpdate(
      { submissionId, rowId, userId: req.user.id },
      { lastReadAt, templateId },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );

    return res.json({
      success: true,
      read: {
        submissionId: submissionId.toString(),
        rowId,
        lastReadAt: lastReadAt.toISOString(),
      },
    });
  } catch (err) {
    console.error('markRowCommentsRead error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── PATCH /api/row-comments/:id ───────────────────────────────────────────────
// Author only. An admin editing someone else's words would be worse than
// leaving it alone; they can delete instead.

exports.updateRowComment = async (req, res) => {
  try {
    const { content } = req.body;
    if (!content || typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ success: false, message: 'content is required' });
    }

    const comment = await RowComment.findOne({ _id: req.params.id, isDeleted: false });
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found' });
    }

    const scope = await resolveScope(comment.templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    if (comment.authorId.toString() !== req.user.id.toString()) {
      return res.status(403).json({ success: false, message: 'Only the author can edit a comment' });
    }

    comment.content  = content.trim();
    comment.editedAt = new Date();
    await comment.save();

    await comment.populate('authorId', 'name email profilePicture');
    const payload = formatComment(comment);

    await emitToProfileStaff(scope.profile, 'row_comment_updated', { comment: payload });

    return res.json({ success: true, comment: payload });
  } catch (err) {
    console.error('updateRowComment error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};

// ── DELETE /api/row-comments/:id ──────────────────────────────────────────────
// Author, owner or admin. Soft delete, matching the rest of the codebase.

exports.deleteRowComment = async (req, res) => {
  try {
    const comment = await RowComment.findOne({ _id: req.params.id, isDeleted: false });
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found' });
    }

    const scope = await resolveScope(comment.templateId, req.user.id);
    if (!scope) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }

    const isAuthor = comment.authorId.toString() === req.user.id.toString();
    if (!isAuthor && !scope.privileged) {
      return res.status(403).json({
        success: false,
        message: 'Only the author, an admin or the owner can delete a comment',
      });
    }

    comment.isDeleted = true;
    comment.deletedAt = new Date();
    await comment.save();

    await emitToProfileStaff(scope.profile, 'row_comment_deleted', {
      commentId:    comment._id.toString(),
      submissionId: comment.submissionId.toString(),
      rowId:        comment.rowId,
      templateId:   comment.templateId.toString(),
    });

    return res.json({ success: true, message: 'Comment deleted' });
  } catch (err) {
    console.error('deleteRowComment error:', err);
    return res.status(500).json({ success: false, message: err.message });
  }
};