// A shared screen has one controller. Online, the server binds the owner to a seat.
function updateFreeze(common, player, isHost, type, now = Date.now()) {
  if (type === 'common:freeze') {
    if (!common.frozenBy) {
      common.frozenBy = player;
      common.frozenAt = now;
    }
    return;
  }
  if (!common.frozenBy || (common.frozenBy !== player && (!isHost || now - common.frozenAt < 30000))) {
    return 'ERR_FREEZE_OWNER';
  }
  common.frozenBy = null;
}

if (typeof module === 'object') module.exports = updateFreeze;
