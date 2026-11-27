const cron              = require('node-cron');
const SystemNotification = require('../models/manereja/SystemNotification');

const RETENTION_DAYS = 14;

async function deleteOldNotifications() {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - RETENTION_DAYS);

  console.log(`[notifCleanup] 🧹 Running — cutoff: ${cutoff.toISOString()}`);

  try {
    const result = await SystemNotification.deleteMany({
      createdAt: { $lt: cutoff },
    });

    console.log(`[notifCleanup] ✅ Deleted ${result.deletedCount} notification(s) older than ${RETENTION_DAYS} days`);
    return result.deletedCount;
  } catch (err) {
    console.error('[notifCleanup] 💥 Cleanup failed:', err);
    throw err;
  }
}

/**
 * Starts the nightly cleanup cron.
 * Runs at 02:00 AM server time every day.
 */
function startNotificationCleanupCron() {
  cron.schedule('0 2 * * *', async () => {
    await deleteOldNotifications();
  });

  console.log('[notifCleanup] ⏰ Nightly cleanup cron registered (02:00 daily)');
}

module.exports = { startNotificationCleanupCron, deleteOldNotifications };