const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../games/partyludo');
const rules = require('../public/js/party-ludo');
const themes = require('../public/party-ludo.json');
const { LAUNCHED_GAMES } = require('../games/lib/launch');

const config = { name: '小云', role: 'GENTLEMAN', mixed: false, ids: ['sweet'] };
function start(count = 2, random = () => 0, library = themes) {
  const state = game.createState();
  game.initGame(state, count);
  for (let seat = 0; seat < count; seat++) {
    assert.equal(rules.handleMove({ action: 'configure', config }, state, seat, library, random), null);
  }
  return state;
}

function roll(state, face) {
  return rules.handleMove({ action: 'roll' }, state, state.currentPlayer, themes, () => (face - 1) / 6);
}

test('only the party variant joins the launch list and all four routes finish in 52 steps', () => {
  assert.deepEqual([...LAUNCHED_GAMES].sort(), ['adventure', 'couplebomb', 'couplemono', 'couplequiz', 'coupleundercover', 'crown', 'desireauction', 'ghostcard', 'lovedice', 'pairquiz', 'partyludo', 'partywheel', 'peachslots', 'posedice', 'truthdare']);
  assert.equal(new Set(rules.ring.map(String)).size, 48);
  rules.paths.forEach((path, seat) => {
    assert.equal(path.length, 53);
    assert.deepEqual(path[52], [6, 6]);
    const state = start(4, () => seat / 4);
    assert.equal(state.currentPlayer, seat);
    state.players[seat].step = 49;
    roll(state, seat ? 6 : 3);
    assert.equal(state.players[seat].step, 52);
    assert.equal(state.winner, seat);
    assert.equal(state.card, null);
    assert.equal(game.handleMove({ action: 'roll' }, state, seat), 'g_invalid_action');
  });
});

test('role isolation, empty selection and exactly two distinct mixed packs are enforced on the server', () => {
  assert.deepEqual(themes.slice(0, 5).map(t => t.tasks.length), [43, 42, 42, 42, 42]);
  for (const role of Object.keys(rules.roles)) {
    const available = themes.filter(t => rules.eligible(t, role));
    assert.equal(available.length, 13);
    assert.ok(available.slice(5).every(t => t.tasks.length === 37 && t.audience === role));
  }
  const state = game.createState();
  game.initGame(state, 2);
  for (const ids of [[], ['sweet'], ['sweet', 'sweet'], ['sweet', 'love', 'couple'], ['sweet', 'school_wife']]) {
    assert.equal(game.handleMove({ action: 'configure', config: { ...config, mixed: true, ids } }, state, 0), 'g_invalid_action');
  }
  assert.equal(game.handleMove({ action: 'roll' }, state, 0), 'g_invalid_action');
  assert.equal(game.handleMove({ action: 'configure', config: { ...config, mixed: true, ids: ['sweet', 'school_husband'] } }, state, 0), null);
  assert.equal(state.phase, 'setup');
  assert.equal(state.players[1].config, null);
});

test('roll, resolve and reject are turn gated, rejection moves back two with a floor at zero', () => {
  const state = start();
  assert.equal(game.handleMove({ action: 'roll' }, state, 1), 'g_not_your_turn');
  roll(state, 5);
  assert.equal(state.players[0].step, 5);
  assert.equal(game.handleMove({ action: 'accept' }, state, 1), 'g_not_your_turn');
  assert.equal(roll(state, 2), 'g_invalid_action');
  game.handleMove({ action: 'reject' }, state, 0);
  assert.equal(state.players[0].step, 3);
  assert.equal(state.currentPlayer, 1);
  roll(state, 1);
  game.handleMove({ action: 'reject' }, state, 1);
  assert.equal(state.players[1].step, 0);
  assert.equal(state.currentPlayer, 0);
});

test('a star or neighbor draws a reward and a collision transfers the decision to the occupant', () => {
  for (const step of [7, 8, 9]) {
    const state = start();
    state.players[0].step = step - 1;
    roll(state, 1);
    assert.match(state.card.text, /\[★/);
  }
  const state = start(3);
  state.players[0].step = 12;
  state.players[1].step = 1;
  roll(state, 1);
  assert.equal(state.card.executor, 1);
  assert.equal(game.handleMove({ action: 'reject' }, state, 0), 'g_not_your_turn');
  assert.equal(game.handleMove({ action: 'reject' }, state, 1), null);
  assert.equal(state.players[1].step, 0);
  assert.equal(state.players[0].step, 13);
  assert.equal(state.currentPlayer, 1);
});

test('shuffled task cycles span seats and survive local JSON resume without changing configuration', () => {
  const tasks = ['A', 'B', 'C', 'D'];
  let state = start(2, () => 0, [{ ...themes[0], tasks }]);
  const seen = [];
  for (let i = 0; i < 8; i++) {
    roll(state, 1);
    state = JSON.parse(JSON.stringify(state));
    seen.push(state.card.text);
    assert.deepEqual(state.players[state.currentPlayer].config, config);
    assert.equal(state.card.source, themes[0].name);
    assert.equal(game.handleMove({ action: 'accept' }, state, i % 2), null);
  }
  assert.notDeepEqual(seen.slice(0, 4), tasks);
  assert.deepEqual(seen.slice(0, 4).sort(), tasks);
  assert.deepEqual(seen.slice(4).sort(), tasks);
  assert.equal(game.playerView(state).bags, undefined);
  assert.equal(game.playerView(state).packs, undefined);
  assert.equal(game.handleMove({ action: 'stop' }, state, 1), null);
  assert.equal(state.phase, 'setup');
});

test('same-device renderer returns to saved setup and can resume the board after reload', async () => {
  const vm = require('node:vm');
  const fs = require('node:fs');
  const renderer = fs.readFileSync(require.resolve('../public/js/renderers/partyludo'), 'utf8');
  const active = start();
  const seats = active.players.map(player => player.config);
  seats[1] = { ...config, mixed: true, ids: ['sweet', 'love'] };
  let storage = JSON.stringify({ count: 2, seats, edits: [], state: active });

  async function open() {
    const timers = [];
    const controls = new Map();
    let html = '';
    const local = {
      classList: { add() {} },
      set innerHTML(value) {
        html = value;
        controls.clear();
        for (const [, id] of value.matchAll(/id="([^"]+)"/g)) {
          controls.set('#' + id, { classList: { add() {} } });
        }
        for (const [, seat] of value.matchAll(/data-seat="(\d+)" class="pl-piece"/g)) {
          controls.set(`.pl-piece[data-seat="${seat}"]`, { style: {} });
        }
      },
      get innerHTML() { return html; },
      querySelector: selector => selector === '.pl-board, .pl-setup' ? local : controls.get(selector),
      querySelectorAll: () => [],
      append(modal) { this.card = modal; },
      runAnimation() { while (timers.length) timers.shift()(); },
    };
    vm.runInNewContext(renderer, {
      PartyLudo: rules,
      window: {},
      document: {
        getElementById: () => local,
        createElement: () => ({ show() {}, addEventListener() {}, querySelector: () => ({}) }),
      },
      localStorage: { getItem: () => storage, setItem: (_, value) => { storage = value; } },
      fetch: async () => ({ json: async () => structuredClone(themes) }),
      clearTimeout,
      setTimeout(callback, delay) {
        if (!local.firstDelay) local.firstDelay = delay;
        timers.push(callback);
      },
    });
    await new Promise(resolve => setImmediate(resolve));
    return local;
  }

  let local = await open();
  assert.match(local.innerHTML, /先手 · 小云/);
  assert.equal(local.innerHTML.match(/class="pl-star"/g).length, rules.stars.length);
  assert.doesNotMatch(local.innerHTML, /ϟ/);
  assert.match(local.innerHTML, /class="pl-camp pl-active"/);
  local.querySelector('#stopFlight').onclick();
  assert.match(local.innerHTML, /甜蜜日常 \+ 暧昧升温/);
  assert.match(local.innerHTML, /主题库/);
  assert.deepEqual(JSON.parse(storage).seats, seats);
  local = await open();
  assert.ok(local.querySelector('#rollFlight'));
  assert.match(local.innerHTML, /0\/52/);
  local.querySelector('#rollFlight').onclick();
  assert.equal(local.firstDelay, 650);
  assert.match(local.innerHTML, /--roll-duration:650ms/);
  assert.match(local.innerHTML, /id="rollFlight"[^>]*disabled/);
  assert.equal(local.card, undefined);
  local.runAnimation();
  const rolled = JSON.parse(storage).state;
  assert.equal(local.innerHTML.match(/<i style="grid-area:/g).length, rolled.roll.face);
  assert.equal(local.card.className, 'pl-dialog pl-task');
  assert.doesNotMatch(local.card.innerHTML, /Freeze|叫停/);
  assert.equal(local.inert, true);
  const [r, c] = rules.paths[0][rolled.players[0].step];
  assert.equal(local.querySelector('.pl-piece[data-seat="0"]').style.gridArea, (r + 1) + '/' + (c + 1));
  assert.match(local.card.innerHTML, /接受任务/);
});

test('returning to the lobby clears an open online task before the next setup', async () => {
  const window = {};
  const root = {
    classList: { add() {} },
    querySelector: () => ({}),
    append(modal) { this.modal = modal; },
    replaceChildren() { this.modal = null; this.innerHTML = ''; },
  };
  const document = {
    getElementById: () => null,
    createElement: () => ({ show() { this.open = true; }, addEventListener() {}, querySelector: () => ({}) }),
  };
  const script = require('node:fs').readFileSync(require.resolve('../public/js/renderers/partyludo'), 'utf8');
  require('node:vm').runInNewContext(script, {
    PartyLudo: rules, window, document, clearTimeout, fetch: async () => ({ json: async () => themes }),
  });
  const renderer = window.gameRenderers.get('partyludo');
  const state = start();
  roll(state, 3);
  renderer.render(state, root, 0);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(root.modal.open, true);
  renderer.onReturnToLobby();
  assert.equal(root.modal, null);
  assert.equal(root.innerHTML, '');
});

test('expired seats stop blocking setup, preserve roll order, and leave no plane on the track', () => {
  const state = game.createState();
  game.initGame(state, 4);
  assert.equal(game.handleMove({ action: 'configure', config }, state, 0), null);
  assert.equal(game.handleMove({ action: 'configure', config }, state, 1), null);
  game.onPlayerLeft(state, 2);
  assert.equal(state.phase, 'setup');
  game.onPlayerLeft(state, 3);
  assert.equal(state.phase, 'play');
  state.currentPlayer = 0;
  state.players[0].step = 12;
  state.players[3].step = rules.paths[3].indexOf(rules.paths[0][13]);
  roll(state, 1);
  assert.equal(state.card.executor, 0);
  game.handleMove({ action: 'stop' }, state, 0);
  assert.deepEqual(game.getPendingActors(state), [0, 1]);

  const collision = start(4);
  collision.players[0].step = 36;
  collision.players[2].step = 1;
  roll(collision, 1);
  assert.equal(collision.card.executor, 2);
  game.onPlayerLeft(collision, 2);
  assert.equal(collision.card, null);
  assert.equal(collision.currentPlayer, 1);
});

test('expiry of the last seat clears the turn for remaining spectators', () => {
  const state = start();
  game.onPlayerLeft(state, 1);
  game.onPlayerLeft(state, 0);
  assert.equal(state.phase, 'setup');
  assert.equal(state.currentPlayer, null);
  assert.deepEqual(game.getPendingActors(state), []);
});
