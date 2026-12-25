// tests/lan-rooms.test.js
// 验证 GET /api/rooms 局域网房间列表与 set_private 私密房间功能。
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const vm = require('node:vm');
const fs = require('node:fs');
const WebSocket = require('ws');
const QRCode = require('qrcode');
const errors = require('../lang/server-zh');

const PORT = 3193;
const delay = ms => new Promise(r => setTimeout(r, ms));

async function withServer(entry, fn) {
  const srv = spawn(process.execPath, [entry], {
    env: { ...process.env, PORT: String(PORT), GAMENEST_DEBUG: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  srv.stderr.on('data', d => { err += d; });
  try {
    await new Promise((res, rej) => {
      const t = setInterval(() => {
        const w = new WebSocket(`ws://127.0.0.1:${PORT}`);
        w.on('open', () => { w.close(); clearInterval(t); res(); });
        w.on('error', () => {});
      }, 150);
      setTimeout(() => rej(new Error('server not listening: ' + err.slice(-200))), 8000);
    });
    await fn();
  } finally {
    srv.kill();
  }
}

async function client() {
  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
  ws.on('message', raw => msgs.push(JSON.parse(raw.toString())));
  await new Promise(r => ws.on('open', r));
  return { ws, msgs, send: o => ws.send(JSON.stringify(o)) };
}

async function fetchRooms() {
  const res = await fetch(`http://127.0.0.1:${PORT}/api/rooms`);
  return res.json();
}

async function requestRoom(host, game) {
  host.send({ type: 'create_room', data: { game } });
  const [raw] = await once(host.ws, 'message', { signal: AbortSignal.timeout(3000) });
  return JSON.parse(raw.toString());
}

test('launch server creates a Truth or Dare room', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const created = await requestRoom(host, 'truthdare');
    assert.equal(created.type, 'room_created');
    assert.equal(created.game, 'truthdare');
    assert.match(created.roomId, /^\d{6}$/);
    const { rooms } = await fetchRooms();
    assert.deepEqual(rooms.map(room => room.roomId), [created.roomId]);
    host.ws.close();
  });
});

// Run the served lobby's invite handler and Join button against a real socket.
async function openInvite(path, saved, name, session) {
  const response = await fetch(`http://127.0.0.1:${PORT}${path}`, { redirect: 'error' });
  assert.equal(response.status, 200);
  const html = await response.text();
  assert.match(html, /id="roomCodeInput"[^>]*maxlength="6"/);
  const join = html.slice(html.indexOf('function joinRoom('), html.indexOf('function fetchLanRooms('));
  const start = html.indexOf('(function() {\n  const params = new URLSearchParams');
  const init = html.slice(start, html.indexOf('})();', start) + 5);
  let seat = saved;
  let profileOpened = false;
  const elements = {
    roomCodeInput: { addEventListener() {} },
    joinBtn: { addEventListener(event, handler) { this.click = handler; } },
    meBtn: { click() { profileOpened = true; } },
  };
  const joined = new Promise((resolve, reject) => {
    vm.runInNewContext(join + '\n' + init, {
      location: new URL(response.url), URLSearchParams,
      history: { replaceState() { assert.ok(saved, 'keep the invite URL during profile setup'); } },
      document: {
        getElementById: id => elements[id],
        addEventListener(event, handler) { if (event === 'DOMContentLoaded') handler(); },
      },
      __isMobileData: false, __saved: saved, window: {}, WebSocket,
      getSocketURL: () => `ws://127.0.0.1:${PORT}`,
      GNSession: session || {
        getProfile: () => ({ name }), get: () => seat,
        set(value) { seat = value; }, sendProfile() {},
      },
      releaseOldSeat() {}, rememberLastGame() {},
      goToRoom: () => resolve(session ? session.get() : seat), toast: reject,
    });
  });
  return { elements, profileOpened, joined };
}

test('typing all six digits joins the room even with a stale legacy seat', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const { roomId } = await requestRoom(host, 'truthdare');
    const old = { roomId: '2DZ', resumeToken: 'old' };
    const lobby = await openInvite('/', old, '小林');
    lobby.elements.roomCodeInput.value = roomId;
    lobby.elements.joinBtn.click();
    const seat = await lobby.joined;
    assert.equal(seat.roomId, roomId);
    assert.notEqual(seat.resumeToken, old.resumeToken);
    host.ws.close();
  });
});

test('QR and HTTPS share URL encode the same six digits, including leading zeros', async () => {
  await withServer('server.js', async () => {
    const base = `http://127.0.0.1:${PORT}`;
    const options = { headers: { 'x-forwarded-proto': 'https' } };
    const share = await fetch(base + '/api/share-url?room=004217', options);
    const { url } = await share.json();
    assert.equal(new URL(url).protocol, 'https:');
    assert.equal(new URL(url).pathname, '/join/004217');
    const lobby = await openInvite(new URL(url).pathname, null, null);
    assert.equal(lobby.elements.roomCodeInput.value, '004217');
    const qr = await fetch(base + '/qr?room=004217', options);
    assert.equal(qr.headers.get('content-type'), 'image/png');
    const expected = await QRCode.toBuffer(url, {
      width: 256, margin: 2, color: { dark: '#1a1a1a', light: '#ffffff' },
    });
    assert.deepEqual(Buffer.from(await qr.arrayBuffer()), expected);
  });
});

test('GET /join/:code opens profile setup and Join enters the invited room', { timeout: 8000 }, async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const { roomId } = await requestRoom(host, 'truthdare');
    assert.match(roomId, /^\d{6}$/);
    const invite = await openInvite('/join/' + roomId, null, null);
    assert.equal(invite.profileOpened, true);
    assert.equal(invite.elements.roomCodeInput.value, roomId);
    invite.elements.joinBtn.click();
    assert.equal((await invite.joined).roomId, roomId);
    host.ws.close();
  });
});

test('an invite overrides a different saved seat and query links reuse the matching seat', { timeout: 8000 }, async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const { roomId } = await requestRoom(host, 'truthdare');
    const old = { roomId: 'OTHER', resumeToken: 'old' };
    const invite = await openInvite('/join/' + roomId, old, '小林');
    const seat = await invite.joined;
    assert.equal(seat.roomId, roomId);
    assert.notEqual(seat.resumeToken, old.resumeToken);
    const again = await openInvite('/?room=' + roomId, seat, '小林');
    const resumed = await again.joined;
    assert.equal(resumed.resumeToken, seat.resumeToken);
    assert.equal(resumed.playerIndex, seat.playerIndex);
    host.ws.close();
  });
});

function storage() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: key => items.delete(key),
  };
}

function loadTab(localStorage, sessionStorage) {
  const window = { localStorage, sessionStorage };
  vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/session-store.js'), 'utf8'), { window });
  return window.GNSession;
}

async function waitForMessage(peer, type) {
  const signal = AbortSignal.timeout(3000);
  while (!peer.msgs.some(msg => msg.type === type)) {
    await once(peer.ws, 'message', { signal });
  }
  return peer.msgs.find(msg => msg.type === type);
}

test('two live tabs receive ready, Freeze and thaw together, including on foreground', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const guest = await client();
    const { roomId, resumeToken } = await requestRoom(host, 'truthdare');
    guest.send({ type: 'join_room', data: { roomId, resumeToken, invite: true } });
    assert.equal((await waitForMessage(guest, 'room_joined')).playerIndex, 1);
    for (const peer of [host, guest]) await waitForMessage(peer, 'common:snapshot');
    host.send({ type: 'page_hidden', data: { hidden: true } });
    for (const [type, ready, frozen] of [
      ['player_ready', true, false], ['common:freeze', true, true],
      ['common:unfreeze', true, false], ['player_ready', false, false],
    ]) {
      for (const peer of [host, guest]) peer.msgs.length = 0;
      guest.send({ type });
      for (const peer of [host, guest]) {
        const snapshot = await waitForMessage(peer, 'common:snapshot');
        assert.equal(snapshot.common.frozen, frozen);
        assert.equal(snapshot.players.find(p => p.index === 1).ready, ready);
        if (type === 'player_ready') assert.equal((await waitForMessage(peer, 'room_update')).phase, snapshot.phase);
      }
    }
    host.msgs.length = 0;
    host.send({ type: 'page_hidden', data: { hidden: false } });
    assert.equal((await waitForMessage(host, 'common:snapshot')).phase, 'lobby');
    host.ws.close();
    guest.ws.close();
  });
});

test('common snapshots survive resume, freeze both clients and cap Truth or Dare draws', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const created = await requestRoom(host, 'truthdare');
    assert.equal(created.common.preset, '3p_hwb');
    const guest = await client();
    const roomId = created.roomId;
    guest.send({ type: 'join_room', data: { roomId } });
    const { resumeToken } = await waitForMessage(guest, 'room_joined');
    host.send({ type: 'set_option', data: { key: 'intensity', value: 'heavy' } });
    await waitForMessage(guest, 'room_update');
    guest.msgs.length = 0;
    guest.send({ type: 'common:calibration', data: { color: 'red' } });
    guest.send({ type: 'player_ready' });
    await waitForMessage(guest, 'room_update');
    host.send({ type: 'start_game' });
    for (const peer of [host, guest]) {
      await waitForMessage(peer, 'game_started');
      peer.msgs.length = 0;
    }
    guest.send({ type: 'common:freeze' });
    for (const peer of [host, guest]) {
      const { common } = await waitForMessage(peer, 'common:snapshot');
      assert.equal(common.frozen, true);
      assert.equal(common.calibration, peer === host ? null : 'red');
    }
    const draw = { type: 'game_move', data: { action: 'draw', kind: 'truth' } };
    host.send(draw);
    assert.equal((await waitForMessage(host, 'common:error')).code, 'ERR_ROOM_FROZEN');
    guest.ws.close();
    const resumed = await client();
    resumed.send({ type: 'join_room', data: { roomId, resumeToken } });
    const { common } = await waitForMessage(resumed, 'room_joined');
    assert.equal(common.mine, true);
    assert.equal(common.calibration, 'red');
    assert.equal(common.intensity, 'medium');
    assert.equal(common.effectiveCap, 'light');
    assert.equal(common.capSource, 'boundary');
    assert.equal(common.count, '2');
    host.msgs.length = 0;
    resumed.send({ type: 'common:unfreeze' });
    resumed.send({ type: 'common:skip' });
    resumed.send(draw);
    const { state } = await waitForMessage(host, 'game_state');
    assert.equal(state.currentCard.deck, 'icebreaker');
    assert.equal(state.drawCount, 1);
    assert.equal(host.msgs.filter(m => m.common).at(-1).common.seats[1].skipCount, 1);
    host.ws.close();
    resumed.ws.close();
  });
});

test('pair quiz resumes only the seat progress and Freeze blocks certificate requests', async () => {
  await withServer('server.js', async () => {
    const peers = [await client(), await client(), await client()];
    const [host, guest] = peers;
    const { roomId } = await requestRoom(host, 'pairquiz');
    assert.match(roomId, /^\d{6}$/);
    for (const p of peers.slice(1)) {
      p.send({ type: 'join_room', data: { roomId } });
      const joined = await waitForMessage(p, 'room_joined');
      p.token = joined.resumeToken;
      p.send({ type: 'player_ready' });
      await waitForMessage(p, 'room_update');
    }
    host.send({ type: 'start_game' });
    const { state } = await waitForMessage(guest, 'game_started');
    guest.send({ type: 'game_move', data: { action: 'answer', id: state.question.id, choice: 1 } });
    const other = await waitForMessage(host, 'game_state');
    assert.equal(other.state.index, 0);
    assert.equal(other.state.answers, undefined);
    assert.equal(other.state.results, undefined);
    guest.ws.close();
    const resumed = peers[1] = await client();
    resumed.send({ type: 'join_room', data: { roomId, resumeToken: guest.token } });
    const joined = await waitForMessage(resumed, 'room_joined');
    assert.equal(joined.state.index, 1);
    assert.equal(joined.common.seats[1].label, '妻子');
    host.send({ type: 'common:freeze' });
    while (!resumed.msgs.some(m => m.common?.frozen)) await once(resumed.ws, 'message', { signal: AbortSignal.timeout(3000) });
    resumed.send({ type: 'game_move', data: { action: 'certificate', ticket: 1 } });
    assert.equal((await waitForMessage(resumed, 'common:error')).code, 'ERR_ROOM_FROZEN');
    peers.forEach(p => p.ws.close());
  });
});

test('same-tab refresh reclaims the host even before the previous socket closes', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const created = await requestRoom(host, 'truthdare');
    const shared = storage();
    const tab = storage();
    loadTab(shared, tab).set(created);
    const refreshed = await client();
    refreshed.send({ type: 'join_room', data: loadTab(shared, tab).get() });
    const seat = await waitForMessage(refreshed, 'room_joined');
    assert.equal(seat.resumeToken, created.resumeToken);
    assert.equal(seat.players.length, 1);
    assert.equal(seat.players[0].isHost, true);
    host.ws.close();
    refreshed.ws.close();
  });
});

test('a second tab joins as an independent guest and both tabs start Truth or Dare', async () => {
  await withServer('server.js', async () => {
    const host = await client();
    const created = await requestRoom(host, 'truthdare');
    const shared = storage();
    const primary = loadTab(shared, storage());
    primary.set(created);
    primary.saveName('小林');
    primary.saveAvatar('a01');
    primary.sendProfile(host.ws);

    const tab = storage();
    const guest = loadTab(shared, tab);
    const invite = await openInvite('/join/' + created.roomId, guest.get(), null, guest);
    const seat = await invite.joined;
    assert.notEqual(seat.resumeToken, created.resumeToken);
    assert.notEqual(seat.playerIndex, created.playerIndex);
    assert.notEqual(guest.getProfile().name, '小林');
    guest.saveName('小叶');
    guest.saveAvatar('a02');
    assert.deepEqual({ ...primary.getProfile() }, { name: '小林', avatar: 'a01' });
    assert.equal(primary.get().resumeToken, created.resumeToken);

    const reloaded = loadTab(shared, tab);
    assert.equal(reloaded.get().resumeToken, seat.resumeToken);
    assert.equal(reloaded.getProfile().name, '小叶');
    const peer = await client();
    peer.send({ type: 'join_room', data: reloaded.get() });
    const joined = await waitForMessage(peer, 'room_joined');
    assert.equal(joined.players.length, 2);
    assert.equal(joined.players.find(p => p.isHost).index, created.playerIndex);
    assert.equal(joined.playerIndex, seat.playerIndex);
    peer.send({ type: 'player_ready' });
    await waitForMessage(peer, 'room_update');
    host.send({ type: 'start_game' });
    await Promise.all([host, peer].map(player => waitForMessage(player, 'game_started')));
    reloaded.clear();
    assert.equal(reloaded.get(), null);
    assert.equal(primary.get().resumeToken, created.resumeToken);
    peer.ws.close();
    host.ws.close();
  });
});

for (const game of ['flightchess', 'gomoku']) {
  test(`launch server rejects ${game} without allocating a room`, async () => {
    await withServer('server.js', async () => {
      const host = await client();
      const reply = await requestRoom(host, game);
      assert.deepEqual(reply, { type: 'error', message: errors.invalid_game_type });
      // The debug list includes even private, full and abandoned rooms.
      const response = await fetch(`http://127.0.0.1:${PORT}/api/debug/rooms`);
      assert.deepEqual(await response.json(), { rooms: [] });
      host.ws.close();
    });
  });
}

test('GET /api/rooms returns public waiting rooms and filters private/playing/full rooms', async () => {
  await withServer('tests/fixtures/upstream-server.js', async () => {
    // 1. Initially no rooms
    let data = await fetchRooms();
    assert.deepEqual(data.rooms, []);

    // 2. Client A creates a room (gomoku, 2 players)
    const a = await client();
    a.send({ type: 'create_room', data: { game: 'gomoku', lang: 'zh' } });
    await delay(150);
    const createMsg = a.msgs.find(m => m.type === 'room_created');
    assert(createMsg, 'room_created should arrive');
    const roomIdA = createMsg.roomId;
    assert.equal(createMsg.isPrivate, false);

    // 3. /api/rooms now lists roomIdA
    data = await fetchRooms();
    assert.equal(data.rooms.length, 1);
    assert.equal(data.rooms[0].roomId, roomIdA);
    assert.equal(data.rooms[0].game, 'gomoku');
    assert.equal(data.rooms[0].playerCount, 1);
    assert.equal(data.rooms[0].maxPlayers, 2);

    // 4. Host sets room to private
    a.send({ type: 'set_private', data: { isPrivate: true } });
    await delay(150);
    const updateMsg = a.msgs.filter(m => m.type === 'room_update').pop();
    assert(updateMsg && updateMsg.isPrivate === true, 'room_update should report isPrivate: true');

    // 5. Room disappears from /api/rooms
    data = await fetchRooms();
    assert.deepEqual(data.rooms, [], 'Private room must not appear in /api/rooms');

    // 6. Host sets room back to public
    a.send({ type: 'set_private', data: { isPrivate: false } });
    await delay(150);
    data = await fetchRooms();
    assert.equal(data.rooms.length, 1);
    assert.equal(data.rooms[0].roomId, roomIdA);

    // 7. Client B joins the room
    const b = await client();
    b.send({ type: 'join_room', data: { roomId: roomIdA } });
    await delay(150);
    const joinMsg = b.msgs.find(m => m.type === 'room_joined');
    assert(joinMsg, 'client B joined');
    assert.equal(joinMsg.isPrivate, false);

    // Non-host B tries to set private -> error
    b.send({ type: 'set_private', data: { isPrivate: true } });
    await delay(150);
    const bErr = b.msgs.find(m => m.type === 'error');
    assert(bErr, 'non-host set_private must return error');

    // Room is now full (2/2) -> should not appear in /api/rooms
    data = await fetchRooms();
    assert.equal(data.rooms.length, 0, 'Full room must not appear in /api/rooms');

    // Close connections
    a.ws.close();
    b.ws.close();
    await delay(100);
  });
});

test('party flying chess synchronizes seat configuration, server roll, task, reconnect and resolution', async () => {
  await withServer('server.js', async () => {
    const peers = [await client(), await client()];
    const room = await requestRoom(peers[0], 'partyludo');
    assert.match(room.roomId, /^\d{6}$/);
    peers[1].send({ type: 'join_room', data: { roomId: room.roomId } });
    const guest = await waitForMessage(peers[1], 'room_joined');
    peers[1].send({ type: 'player_ready' });
    await waitForMessage(peers[1], 'room_update');
    peers[0].send({ type: 'start_game' });
    await Promise.all(peers.map(p => waitForMessage(p, 'game_started')));
    async function move(seat, data) {
      for (const peer of peers) peer.msgs.length = 0;
      peers[seat].send({ type: 'game_move', data });
      const [host, other] = await Promise.all(peers.map(p => waitForMessage(p, 'game_state')));
      assert.deepEqual(host.state, other.state);
      assert.equal(host.state.packs, undefined);
      return host.state;
    }
    const configure = name => ({ action: 'configure', config: { name, role: 'LADY', ids: ['sweet'], mixed: false } });
    assert.equal((await move(0, configure('甲'))).phase, 'setup');
    const start = await move(1, configure('乙'));
    const rolled = await move(start.first, { action: 'roll', face: 99, winner: 1 });
    assert.ok(rolled.roll.face >= 1 && rolled.roll.face <= 6);
    assert.equal(rolled.players[start.first].step, rolled.roll.face);
    assert.ok(rolled.card.text);
    peers[1].ws.close();
    peers[1] = await client();
    peers[1].send({ type: 'join_room', data: { roomId: room.roomId, resumeToken: guest.resumeToken } });
    const resumed = await waitForMessage(peers[1], 'room_joined');
    assert.equal(resumed.playerIndex, 1);
    assert.deepEqual(resumed.state.card, rolled.card);
    const next = await move(start.first, { action: 'accept' });
    assert.equal(next.currentPlayer, 1 - start.first);
    assert.equal(next.card, null);
    peers.forEach(p => p.ws.close());
  });
});

test('five dice fills empty seats, pauses the scheduled bot and resumes it', async () => {
  await withServer('server.js', async () => {
    for (const count of [2, 3, 4]) {
      const host = await client();
      await requestRoom(host, 'partydice');
      host.send({ type: 'common:set_count', data: { count: String(count) } });
      host.send({ type: 'start_game' });
      const started = await waitForMessage(host, 'game_started');
      assert.equal(started.players.filter(p => p.isBot).length, count - 1);
      assert.equal(started.state.rolls.length, count);
      if (count === 2) {
        host.send({ type: 'game_move', data: { action: 'roll', revision: 0 } });
        await waitForMessage(host, 'game_state');
        host.msgs.length = 0;
        host.send({ type: 'common:freeze' });
        assert.equal((await waitForMessage(host, 'common:snapshot')).common.frozen, true);
        await delay(2500);
        assert.ok(!host.msgs.some(m => m.type === 'game_state'));
        host.send({ type: 'common:unfreeze' });
        const next = await waitForMessage(host, 'game_state');
        assert.equal(next.state.rolls[1].faces.length, 5);
      }
      host.ws.close();
    }
  });
});

test('five dice validates turns and revisions, restores rolls and shares the optional task', async () => {
  await withServer('server.js', async () => {
    const peers = [await client(), await client()];
    const { roomId } = await requestRoom(peers[0], 'partydice');
    assert.match(roomId, /^\d{6}$/);
    peers[0].send({ type: 'common:set_count', data: { count: '2' } });
    peers[0].send({ type: 'common:set_floor', data: { floor: 'medium' } });
    await waitForMessage(peers[0], 'common:snapshot');
    peers[1].send({ type: 'join_room', data: { roomId } });
    const guest = await waitForMessage(peers[1], 'room_joined');
    peers[1].send({ type: 'player_ready' });
    await waitForMessage(peers[1], 'room_update');
    peers[0].send({ type: 'start_game' });
    await Promise.all(peers.map(p => waitForMessage(p, 'game_started')));
    async function move(seat, action, revision) {
      peers.forEach(p => { p.msgs.length = 0; });
      peers[seat].send({ type: 'game_move', data: { action, revision, faces: [99], total: 999, losers: [], task: 'fake' } });
      const results = await Promise.all(peers.map(p => waitForMessage(p, 'game_state')));
      assert.deepEqual(results[0].state, results[1].state);
      return results[0].state;
    }
    const roll = { type: 'game_move', data: { action: 'roll', revision: 0 } };
    peers[1].send(roll);
    assert.equal((await waitForMessage(peers[1], 'error')).code, 'g_not_your_turn');
    const first = await move(0, 'roll', 0);
    peers[1].ws.close();
    peers[1] = await client();
    peers[1].send({ type: 'join_room', data: { roomId, resumeToken: guest.resumeToken } });
    const resumed = await waitForMessage(peers[1], 'room_joined');
    assert.equal(resumed.playerIndex, 1);
    assert.deepEqual(resumed.state.rolls, first.rolls);
    peers[1].send(roll);
    assert.equal((await waitForMessage(peers[1], 'error')).code, 'g_invalid_action');
    const result = await move(1, 'roll', 1);
    for (const { faces, total } of result.rolls) {
      assert.equal(faces.length, 5);
      assert.ok(faces.every(n => Number.isInteger(n) && n >= 1 && n <= 6));
      assert.equal(total, faces.reduce((sum, n) => sum + n, 0));
    }
    const loser = result.currentPlayer;
    assert.equal(result.rolls[loser].total, Math.min(...result.rolls.map(hand => hand.total)));
    const drawn = await move(loser, 'draw', 2);
    assert.equal(drawn.tasks[loser].tier, 1);
    assert.ok(drawn.tasks[loser].text);
    peers.forEach(p => p.ws.close());
  });
});

async function verifyPartyTurn(game, action) {
  await withServer('server.js', async () => {
    const host = await client();
    const { roomId } = await requestRoom(host, game);
    assert.match(roomId, /^\d{6}$/);
    const guest = await client();
    guest.send({ type: 'join_room', data: { roomId } });
    const { resumeToken } = await waitForMessage(guest, 'room_joined');
    guest.send({ type: 'common:calibration', data: { color: 'red' } });
    guest.send({ type: 'player_ready' });
    await waitForMessage(guest, 'room_update');
    host.send({ type: 'start_game' });
    for (const peer of [host, guest]) {
      await waitForMessage(peer, 'game_started');
      peer.msgs.length = 0;
    }
    const attempt = { type: 'game_move', data: { action, revision: 0, winner: 1, words: ['fake'], faces: [99] } };
    guest.send(attempt);
    assert.equal((await waitForMessage(guest, 'error')).code, 'g_not_your_turn');
    host.send(attempt);
    const { state } = await waitForMessage(host, 'game_state');
    const guestView = await waitForMessage(guest, 'game_state');
    assert.deepEqual(guestView.state, state);
    if (game === 'posedice') assert.equal(guestView.yourTurn, true);
    assert.equal(state.task.tier, 'light');
    if (game === 'posedice') {
      assert.equal(state.task.faces.length, 4);
      assert.ok(state.task.faces.every(face => Number.isInteger(face) && face >= 1 && face <= 6));
    } else assert.equal(state.task.words.length, 3);
    assert.equal(state.winner, null);
    host.msgs.length = 0;
    guest.send({ type: 'common:freeze' });
    assert.equal((await waitForMessage(host, 'common:snapshot')).common.frozen, true);
    const skip = { type: 'game_move', data: { action: 'skip', revision: 1 } };
    host.send(skip);
    assert.equal((await waitForMessage(host, 'common:error')).code, 'ERR_ROOM_FROZEN');
    guest.ws.close();
    const resumed = await client();
    resumed.send({ type: 'join_room', data: { roomId, resumeToken } });
    const joined = await waitForMessage(resumed, 'room_joined');
    assert.deepEqual(joined.state.task, state.task);
    assert.equal(joined.common.preset, '2p_pair');
    assert.equal(joined.common.mine, true);
    host.msgs.length = 0;
    resumed.send({ type: 'common:unfreeze' });
    while (!host.msgs.some(msg => msg.type === 'common:snapshot' && !msg.common.frozen)) {
      await once(host.ws, 'message', { signal: AbortSignal.timeout(3000) });
    }
    host.msgs.length = 0;
    resumed.send(skip);
    const next = (await waitForMessage(host, 'game_state')).state;
    assert.equal(next.currentPlayer, 1);
    if (game === 'posedice') assert.deepEqual(next.turns, [1, 0]);
    else assert.deepEqual(next.scores, [0, 0]);
    assert.equal((await waitForMessage(host, 'common:snapshot')).common.seats[1].skipCount, 1);
    host.ws.close();
    resumed.ws.close();
  });
}

test('peach slots enforces turn, calibration and Freeze, restores the same reels on reconnect',
  () => verifyPartyTurn('peachslots', 'spin'));
test('pose dice synchronizes four authoritative faces, Freeze, resume and partner skip',
  () => verifyPartyTurn('posedice', 'roll'));
