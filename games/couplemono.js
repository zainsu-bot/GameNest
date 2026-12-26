const { randomInt } = require('node:crypto');
const rules = require('../public/js/couplemono');

function publish(room, broadcast) {
  const state = room.state;
  room.isPrivate = state.locked || state.phase === 'freeze';
  if (!['lobby', 'consent', 'freeze'].includes(state.phase)) room.phase = 'playing';
  broadcast(room);
  if (state.phase !== 'moving') {
    clearTimeout(room.stepTimer);
    room.stepTimer = null;
  } else if (!room.stepTimer) {
    room.stepTimer = setTimeout(() => {
      room.stepTimer = null;
      if (!room.players.size) return;
      room.state = rules.step(room.state, randomInt);
      publish(room, broadcast);
    }, 260);
  }
}

// Keep stable seat numbers, including gaps after an expiry. Credentials stay
// on GameNest's socket records and never enter the shared game state.
function syncRoom(room, broadcast) {
  const state = room.state;
  const seats = new Set();
  for (const [socket, info] of room.players) {
    seats.add(info.index);
    if (!rules.player(state, info.index)) rules.addSeat(state, info.index);
    rules.player(state, info.index).connected = socket.readyState === 1 && !info.disconnectedAt;
  }
  for (const p of state.players) {
    if (!seats.has(p.index)) rules.removeSeat(state, p.index);
  }
  state.host = room.players.get(room.hostWS)?.index ?? -1;
  state.revision++;
  if (broadcast) publish(room, broadcast);
}

function roomMove(room, socket, move, broadcast) {
  const info = room.players.get(socket);
  if (!info || info.disconnectedAt || socket.readyState !== 1) return;
  const next = rules.handleMove(room.state, info.index, move, randomInt);
  if (!next) {
    socket.send(JSON.stringify({ type: 'error', message: '操作无效或状态已更新，请重新选择。' }));
    return;
  }
  room.state = next;
  for (const [client, seat] of room.players) {
    const p = rules.player(next, seat.index);
    if (!p) {
      clearTimeout(seat._disconnectTimer);
      room.players.delete(client);
      (room._removed ||= new Set()).add(seat.resumeToken);
      if (client.readyState === 1) {
        client.send(JSON.stringify({ type: 'kicked' }));
        client.close();
      }
    } else {
      seat.name = p.name;
      if (p.index === next.host) room.hostWS = client;
    }
  }
  publish(room, broadcast);
}

module.exports = {
  name: 'couplemono', minPlayers: 2, maxPlayers: 4,
  createState: rules.createState, playerView: rules.playerView, handleMove: rules.handleMove,
  syncRoom, roomMove
};
