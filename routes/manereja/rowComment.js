// routes/manereja/rowComment-routes.js
//
// Mounted at /api/row-comments in index.js.
//
// Kept separate from rowFlag-routes rather than folded into it: that router is
// mounted at /api/row-flags, so a '/row-comments' path declared there would
// resolve to /api/row-flags/row-comments — a URL that reads as though comments
// belong to flags, which is exactly the thing they are not.

const express = require('express');
const router  = express.Router();
const { authenticateToken } = require('../../middleware/auth');

const {
  getUnreadSummary,
  listRowComments,
  createRowComment,
  createRowCommentsBulk,
  markRowCommentsRead,
  updateRowComment,
  deleteRowComment,
} = require('../../controllers/manereja/rowCommentController');

router.use(authenticateToken);

// '/unread', '/bulk' and '/read' are fixed segments and must be declared
// before any '/:id' route, otherwise Express would try to match them as a
// comment id.
router.get  ('/unread', getUnreadSummary);
router.post ('/bulk',   createRowCommentsBulk);
router.patch('/read',   markRowCommentsRead);

router.get   ('/',    listRowComments);
router.post  ('/',    createRowComment);
router.patch ('/:id', updateRowComment);
router.delete('/:id', deleteRowComment);

module.exports = router;