// routes/manereja/rowReport-routes.js

const express  = require('express');
const router   = express.Router();
const ctrl     = require('../../controllers/manereja/rowReportController');
const { authenticateToken } = require('../../middleware/auth');

// ── Workflow CRUD ─────────────────────────────────────────────────────────────
router.post  ('/',              authenticateToken, ctrl.createRowReport);
router.get   ('/',              authenticateToken, ctrl.listRowReports);       // active + paused only
router.get   ('/deactivated',   authenticateToken, ctrl.listDeactivatedRowReports); // cancelled + completed

// ── Bulk sheet ops — MUST come before /:id to avoid param collision ───────────
router.post  ('/sheets/bulk',           authenticateToken, ctrl.listSheetsBulk);
router.post  ('/:id/sheets/bulk-submit', authenticateToken, ctrl.bulkSubmitSheets);

// ── Single workflow ───────────────────────────────────────────────────────────
router.get   ('/:id',           authenticateToken, ctrl.getRowReport);
router.patch ('/:id/pause',     authenticateToken, ctrl.pauseRowReport);
router.patch ('/:id/resume',    authenticateToken, ctrl.resumeRowReport);
router.delete('/:id',           authenticateToken, ctrl.cancelRowReport);

// ── Sheet operations ──────────────────────────────────────────────────────────
router.get   ('/:id/sheets',                  authenticateToken, ctrl.listSheets);
router.patch ('/:id/sheets/:sheetId',         authenticateToken, ctrl.saveSheet);
router.patch ('/:id/sheets/:sheetId/approve', authenticateToken, ctrl.approveSheet);
router.patch ('/:id/sheets/:sheetId/reject',  authenticateToken, ctrl.rejectSheet);

module.exports = router;