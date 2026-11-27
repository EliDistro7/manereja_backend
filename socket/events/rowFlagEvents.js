// socket/events/rowFlagEvents.js
//
// Room naming:  flag_<rowFlagId>
//
// DELIVERY MODEL
//   A client joins flag_<id> only while the thread screen is open, and leaves
//   it again on dispose. A room-only emit therefore reaches a participant
//   exactly when they already have the thread open — which is exactly when
//   the client does NOT count the message as unread. The unread badge in the
//   main app bar could never move on its own.
//
//   So the module-level emitToFlagRoom at the bottom of this file does two
//   things:
//     1. emits to the room  — live update for anyone with the thread open
//     2. fans the same payload out to each participant's own sockets,
//        skipping sockets already in the room so nobody receives it twice
//
//   Participants = flaggedBy + assignedTo + assigneeIds, which is the same
//   set join_flag_room admits.
//
// Events emitted TO clients:
//   flag_message_new            – new user/system message posted in thread
//   flag_status_changed         – flag resolved / reopened / stage advanced
//   flag_title_updated          – contextHeader renamed
//   flag_reassigned             – new assignee set
//   flag_room_joined            – ack to the joining socket
//   flag_room_left              – ack to the leaving socket
//   flag_room_error             – error ack
//   scheduled_message_updated   – a pending scheduled message was edited
//
// Events received FROM clients:
//   join_flag_room  { flagId }
//   leave_flag_room { flagId }

const RowFlag = require('../../models/manereja/RowFlag');

// Captured on first registration. The module-level emitToFlagRoom below is
// called from controllers, which hold only `app` and cannot reach these
// per-connection closure args, so the map is stashed here. It is the same
// object reference on every connection, so one assignment is enough.
//
// Until the first socket connects this stays null and emitToFlagRoom falls
// back to room-only delivery — i.e. exactly the behaviour before this change.
let _userSockets = null;

module.exports = function rowFlagEvents(io, socket, userSockets, roomSocketsMap, socketToUser) {

  _userSockets = userSockets;

  function getRoomName(flagId) {
    return `flag_${flagId}`;
  }

  function emitToFlagRoom(flagId, event, data) {
    io.to(getRoomName(flagId)).emit(event, data);
  }

  function getCallerId() {
    return socketToUser[socket.id];
  }

  // ── join_flag_room ────────────────────────────────────────────────────────
  socket.on('join_flag_room', async ({ flagId }) => {
    try {
      const userId = getCallerId();

      if (!userId) {
        return socket.emit('flag_room_error', { error: 'Not authenticated' });
      }
      if (!flagId) {
        return socket.emit('flag_room_error', { error: 'flagId required' });
      }

      // Guard: user must be the creator OR any assignee (primary or multi).
      const rowFlag = await RowFlag.findOne({
        _id:       flagId,
        isDeleted: false,
        $or: [
          { flaggedBy:  userId },
          { assignedTo: userId },
          { assigneeIds: userId },   // multi-assignee support
        ],
      }).lean();

      if (!rowFlag) {
        return socket.emit('flag_room_error', { error: 'Flag not found or access denied' });
      }

      const roomName = getRoomName(flagId);
      socket.join(roomName);

      if (!roomSocketsMap[roomName]) {
        roomSocketsMap[roomName] = { userIds: new Set(), socketToUser: new Map() };
      }
      const room = roomSocketsMap[roomName];
      room.userIds.add(userId);
      room.socketToUser.set(socket.id, userId);

      console.log(`🚩 User ${userId} joined flag room: ${roomName}`);
      socket.emit('flag_room_joined', { flagId, roomName });

    } catch (err) {
      console.error('join_flag_room error:', err);
      socket.emit('flag_room_error', { error: 'Failed to join flag room' });
    }
  });

  // ── leave_flag_room ───────────────────────────────────────────────────────
  socket.on('leave_flag_room', ({ flagId }) => {
    try {
      const userId   = getCallerId();
      const roomName = getRoomName(flagId);

      socket.leave(roomName);
      _cleanupFlagRoom(roomName, socket.id, userId);

      console.log(`🚩 User ${userId} left flag room: ${roomName}`);
      socket.emit('flag_room_left', { flagId });

    } catch (err) {
      console.error('leave_flag_room error:', err);
    }
  });

  // ── disconnect cleanup ────────────────────────────────────────────────────
  socket.on('disconnect', () => {
    const userId = getCallerId();
    if (!userId) return;

    for (const roomName of Object.keys(roomSocketsMap)) {
      if (!roomName.startsWith('flag_')) continue;
      const room = roomSocketsMap[roomName];
      if (!room.socketToUser.has(socket.id)) continue;
      _cleanupFlagRoom(roomName, socket.id, userId);
    }
  });

  // ── cleanup helper ────────────────────────────────────────────────────────
  function _cleanupFlagRoom(roomName, socketId, userId) {
    const room = roomSocketsMap[roomName];
    if (!room) return;

    room.socketToUser.delete(socketId);
    const stillHasSocket = [...room.socketToUser.values()].includes(userId);
    if (!stillHasSocket) room.userIds.delete(userId);

    if (room.userIds.size === 0) {
      delete roomSocketsMap[roomName];
      console.log(`🗑️  Removed empty flag room: ${roomName}`);
    }
  }
};

// ── Module-level helpers for controllers ─────────────────────────────────────

// Everyone who should hear about a flag: its author plus every assignee,
// primary or multi. Mirrors the join_flag_room guard, so a user who gets the
// fan-out is always a user who would have been let into the room.
function _participantIds(rowFlag) {
  const ids = [
    rowFlag.flaggedBy,
    rowFlag.assignedTo,
    ...(rowFlag.assigneeIds || []),
  ];
  return [...new Set(ids.filter(Boolean).map(String))];
}

// Emit to one participant's sockets, skipping any socket already in the flag
// room: that socket received the payload from the room emit, and a second
// copy would double-count unread on any client that counts per delivery.
function _emitToUserOutsideRoom(io, roomName, userId, event, data) {
  const sockets = _userSockets && _userSockets[userId];
  if (!sockets || sockets.size === 0) return 0;

  const room = io.sockets.adapter.rooms.get(roomName); // Set<socketId> | undefined
  let sent = 0;
  for (const socketId of sockets) {
    if (room && room.has(socketId)) continue;
    io.to(socketId).emit(event, data);
    sent++;
  }
  return sent;
}

// ── Bell + push for new replies ──────────────────────────────────────────────
//
// The fan-out above only reaches live sockets, so a member with the app shut
// hears nothing until their next loadFlags(). businessNotificationService
// persists a SystemNotification and falls back to FCM, which covers them.
//
// Throttled per user per thread: without this, ten quick replies would
// persist ten notifications and fire ten pushes. In-memory on purpose — it is
// noise control, not state, and resetting on restart costs nothing.
const _NOTIFY_THROTTLE_MS = 5 * 60 * 1000;
const _lastNotifiedAt = new Map();  // `${userId}:${flagId}` -> epoch ms

function _throttlePasses(userId, flagId, now) {
  const key  = `${userId}:${flagId}`;
  const prev = _lastNotifiedAt.get(key);
  if (prev && now - prev < _NOTIFY_THROTTLE_MS) return false;

  _lastNotifiedAt.set(key, now);

  // Keep the map from growing without bound.
  if (_lastNotifiedAt.size > 5000) {
    for (const [k, ts] of _lastNotifiedAt) {
      if (now - ts >= _NOTIFY_THROTTLE_MS) _lastNotifiedAt.delete(k);
    }
  }
  return true;
}

// The emitted message carries its sender in one of two shapes: a separate
// `sender` object (as _emitSystemMessage builds it) or a populated `senderId`.
// RowFlagMessage.fromJson on the Flutter side accepts both, so this must too.
// Note these are server fields — name / email. `displayName` is a Dart-side
// getter and never appears in the payload.
function _senderRef(message) {
  if (message.sender   && typeof message.sender   === 'object') return message.sender;
  if (message.senderId && typeof message.senderId === 'object') return message.senderId;
  return null;
}

function _senderIdOf(message) {
  const s = message.senderId;
  if (!s) return null;
  if (typeof s === 'object') return String(s._id ?? s.id ?? '') || null;
  return String(s);
}

function _notifyFlagMessage(flagId, rowFlag, participants, data) {
  const message = data && data.message;
  if (!message) return;

  // System lines ('Stage moved to: …') are not somebody talking, and the
  // Flutter client does not count them as unread either.
  if (message.messageType === 'system' || !message.senderId) return;

  const senderId = _senderIdOf(message);
  if (!senderId) return;

  const now = Date.now();

  const recipientIds = participants
    .filter((uid) => uid !== senderId)
    .filter((uid) => _throttlePasses(uid, flagId, now));

  if (recipientIds.length === 0) return;

  const sender = _senderRef(message);

  // Lazily required, matching how this file's siblings reach into services,
  // and avoiding any load-order coupling at startup.
  const { notifyFlagMessage } = require('../../services/businessNotificationService');

  notifyFlagMessage({
    recipientIds,
    flagId:            String(flagId),
    messageId:         message.id ?? message._id ?? null,
    senderId,
    senderName:        sender?.name || sender?.email || 'Someone',
    contextHeader:     rowFlag.contextHeader || '',
    preview:           message.content || '',
    imageCount:        Array.isArray(message.imageUrls) ? message.imageUrls.length : 0,
    businessProfileId: rowFlag.businessProfileId
                         ? String(rowFlag.businessProfileId)
                         : null,
  }).catch((e) =>
    console.error(`notifyFlagMessage failed for flag ${flagId}:`, e.message)
  );
}

// Emits to the flag room AND to each participant's own sockets.
//
// The room emit is synchronous, so existing callers that do not await still
// get the live-thread update immediately; the fan-out has to resolve the
// flag's participants first and lands a tick later. Pass
// { participants: false } for a payload that genuinely only concerns people
// who already have the thread open.
module.exports.emitToFlagRoom = function emitToFlagRoom(app, flagId, event, data, opts = {}) {
  const io = app.get('io');
  if (!io) return;

  const roomName = `flag_${flagId}`;
  io.to(roomName).emit(event, data);

  if (opts.participants === false) return;
  if (!_userSockets) return;  // no socket has registered yet

  RowFlag.findById(flagId)
    .select('flaggedBy assignedTo assigneeIds contextHeader businessProfileId')
    .lean()
    .then((rowFlag) => {
      if (!rowFlag) return;
      const participants = _participantIds(rowFlag);

      let reached = 0;
      for (const uid of participants) {
        reached += _emitToUserOutsideRoom(io, roomName, uid, event, data);
      }
      if (reached > 0) {
        console.log(`🚩 ${event} → fanned out to ${reached} socket(s) outside ${roomName}`);
      }

      if (event === 'flag_message_new') {
        _notifyFlagMessage(flagId, rowFlag, participants, data);
      }
    })
    .catch((e) =>
      console.error(`emitToFlagRoom fan-out failed for ${roomName}:`, e.message)
    );
};