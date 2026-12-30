const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const rules = require('../public/js/partywheel');
const game = require('../games/partywheel');
const deck = require('../public/partywheel.json');

const total = deck.sectors.reduce((sum, { weight }) => sum + weight, 0);

function start(count = 3) {
  const state = rules.createState();
  rules.initGame(state, count);
  return state;
}

function spin(state, id, cap = 'light', draw = 0) {
  const index = deck.sectors.findIndex(sector => sector.id === id);
  const first = deck.sectors.slice(0, index).reduce((sum, { weight }) => sum + weight, 0);
  const values = [(first + 0.5) / total, draw];
  return rules.handleMove({ action: 'spin', revision: state.revision }, state, state.currentPlayer, deck, cap, () => values.shift());
}

function move(state, action, seat = state.currentPlayer, revision = state.revision) {
  return rules.handleMove({ action, revision }, state, seat, deck, 'light');
}

function selectTier(state, tier, cap = 'heavy', seat = state.currentPlayer) {
  return game.handleMove({ action: 'set_tier', tier, revision: state.revision }, state, seat, cap);
}

test('only the current player selects within the cap, and redraw cools without spending a turn', () => {
  const state = start();
  assert.equal(state.tier, 'light');
  assert.equal(selectTier(state, 'heavy', 'medium'), 'g_invalid_action');
  assert.equal(selectTier(state, 'other'), 'g_invalid_action');
  assert.equal(selectTier(state, 'medium', 'heavy', 1), 'g_not_your_turn');
  assert.equal(state.revision, 0);
  assert.equal(selectTier(state, 'heavy'), null);
  assert.equal(spin(state, 'transfer', 'heavy'), null);
  assert.equal(selectTier(state, 'light'), 'g_not_your_turn');
  const redraw = seat => game.handleMove({ action: 'redraw', revision: state.revision }, state, seat, 'heavy');
  assert.equal(redraw(2), 'g_not_your_turn');
  for (const tier of ['medium', 'light', 'light']) {
    const previous = state.task.id;
    assert.equal(redraw(state.task.partner), null);
    assert.equal(state.tier, tier);
    assert.equal(state.task.tier, tier);
    assert.notEqual(state.task.id, previous);
    assert.equal(state.currentPlayer, 0);
    assert.deepEqual(state.turns, [0, 0, 0]);
  }
  assert.equal(move(state, 'complete', state.task.actor), null);
  assert.equal(state.currentPlayer, 1);
});

test('ordinary and special sectors exhaust one bag per level, including the refill boundary', () => {
  const state = start();
  const size = deck.tasks.filter(card => card.tier === 'light').length;
  for (let cycle = 0; cycle < 2; cycle++) {
    const seen = new Set();
    for (let i = 0; i < size; i++) {
      const previous = state.task?.id;
      const action = previous ? 'redraw' : 'spin';
      const random = [i % 2 ? 0.999 : 0, i === size - 1 ? 0 : 0.999];
      assert.equal(rules.handleMove({ action, revision: state.revision }, state, 0, deck, 'light', () => random.shift()), null);
      assert.notEqual(state.task.id, previous);
      seen.add(state.task.id);
    }
    assert.equal(seen.size, size);
  }
});

test('switching back resumes the bag, idle cap changes clamp the level and a new game clears it', () => {
  const state = start();
  spin(state, 'warm');
  const first = state.task.id;
  move(state, 'skip');
  selectTier(state, 'heavy');
  spin(state, 'warm', 'heavy');
  assert.equal(rules.limit(state, 'medium'), true);
  assert.equal(state.task, null);
  assert.equal(rules.limit(state, 'light'), true);
  spin(state, 'warm');
  assert.notEqual(state.task.id, first);
  rules.initGame(state, 3);
  assert.deepEqual(state, start());
});

test('12 configured sectors receive exactly their weight shares', () => {
  assert.equal(deck.sectors.length, 12);
  const picks = Array(12).fill(0);
  for (let ticket = 0; ticket < total; ticket++) {
    picks[rules.pickSector(deck.sectors, () => (ticket + 0.5) / total)]++;
  }
  assert.deepEqual(picks, deck.sectors.map(sector => sector.weight));
  assert.equal(rules.pickSector(deck.sectors, () => 0), 0);
  assert.equal(rules.pickSector(deck.sectors, () => 1 - Number.EPSILON), 11);
});

test('at least 60 unique cards offer each intensity at every ordinary sector', () => {
  assert.ok(deck.tasks.length >= 60);
  assert.equal(new Set(deck.tasks.map(card => card.id)).size, deck.tasks.length);
  assert.equal(new Set(deck.tasks.map(card => card.text)).size, deck.tasks.length);
  for (const { id } of deck.sectors.slice(0, 9)) {
    for (const tier of rules.tiers) {
      const state = start();
      assert.ok(deck.tasks.some(card => card.tags.includes(id) && card.tier === tier));
      assert.equal(selectTier(state, tier), null);
      assert.equal(spin(state, id, tier, 0.999), null);
      assert.equal(state.task.tier, tier);
      assert.equal(rules.limit(state, 'light'), tier !== 'light');
      assert.equal(state.currentPlayer, 0);
      if (tier !== 'light') assert.equal(state.task, null);
    }
  }
});

test('chain gives at most one extra spin and it may be declined', () => {
  const state = start();
  assert.equal(spin(state, 'chain'), null);
  assert.equal(move(state, 'complete'), null);
  assert.equal(state.canChain, true);
  assert.equal(state.turns[0], 0);
  assert.equal(spin(state, 'chain'), null);
  assert.equal(move(state, 'complete'), null);
  assert.equal(state.canChain, false);
  assert.equal(state.turns[0], 1);
  assert.equal(spin(state, 'chain'), null);
  assert.equal(move(state, 'complete'), null);
  assert.equal(move(state, 'pass_bonus', 2), 'g_not_your_turn');
  assert.equal(move(state, 'pass_bonus'), null);
  assert.equal(state.currentPlayer, 2);
});

test('transfer gives the next player completion rights and both players can skip', () => {
  for (const action of ['complete', 'skip']) {
    const state = start();
    spin(state, 'transfer');
    assert.equal(state.task.actor, 1);
    assert.equal(state.task.partner, 0);
    assert.equal(game.getCurrentActor(state), 1);
    assert.deepEqual(game.getPendingActors(state), [1, 0]);
    assert.equal(move(state, 'complete', 0), 'g_not_your_turn');
    assert.equal(move(state, 'skip', 2), 'g_not_your_turn');
    assert.equal(move(state, action, 1, 0), 'g_invalid_action');
    assert.equal(move(state, action, action === 'complete' ? 1 : 0), null);
    assert.equal(state.currentPlayer, 1);
    assert.equal(state.turns[0], 1);
  }
});

test('pass sector offers a skippable task and expired transfer seats cannot deadlock', () => {
  const state = start(4);
  spin(state, 'pass');
  assert.equal(state.task.special, 'pass');
  assert.equal(move(state, 'skip', 1), null);
  spin(state, 'transfer');
  rules.leave(state, 2);
  assert.equal(state.task, null);
  assert.equal(state.currentPlayer, 1);
  spin(state, 'transfer');
  assert.equal(state.task.actor, 3);
  rules.leave(state, 1);
  assert.equal(state.currentPlayer, 3);
  rules.leave(state, 3);
  assert.equal(state.winner, -1);
});

test('2–4 players finish after three turns each', () => {
  for (const seats of [2, 3, 4]) {
    const state = start(seats);
    for (let turn = 0; turn < seats * 3; turn++) {
      assert.equal(state.currentPlayer, turn % seats);
      assert.equal(spin(state, 'warm'), null);
      assert.equal(move(state, 'complete'), null);
    }
    assert.deepEqual(state.turns, Array(seats).fill(3));
    assert.equal(state.winner, -1);
    assert.deepEqual(game.getPendingActors(state), []);
  }
});

test('same-device role preview, twelve labels and Freeze share the actual renderer', async () => {
  const button = { dataset: { action: 'spin' } };
  const actorSkip = { dataset: { action: 'skip', skipSeat: '0' } };
  const partnerSkip = { dataset: { action: 'skip', skipSeat: '1' } };
  const random = [0, 0, 0.999, 0];
  let tick;
  const close = {};
  const dialog = {
    showModal() { this.open = true; },
    close() { this.open = false; },
    append() {}, before() {},
    querySelector: selector => selector === '[data-close]' ? close : {},
  };
  const settings = { '[data-night]': {}, '[data-mute]': {} };
  const stored = new Map();
  let audioStarts = 0;
  const panel = { classList: { toggle() {} }, querySelector: selector => settings[selector] };
  const controls = {
    '.pw-full': dialog, '.pw-panel': panel, '.pw-result': { classList: { remove() {} } },
    '#pwCount': { value: '3' }, '#pwRoles': {}, '#pwCap': { value: 'light' }, '.ps-primary': {},
  };
  const root = {
    querySelector: selector => controls[selector],
    querySelectorAll: selector => selector === '[data-action]' ? [button, actorSkip, partnerSkip] : [],
  };
  const elements = { pwLocal: root, pwFreeze: {}, pwPaused: { showModal() {} } };
  const context = {
    localStorage: { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) },
    window: {
      matchMedia: () => ({ matches: true }),
      AudioContext: class { constructor() { audioStarts++; } },
    },
    setInterval(callback) { tick = callback; },
    clearInterval() { tick = null; },
    document: { getElementById: id => elements[id] },
    fetch: async () => ({ json: () => deck }),
    Math: Object.create(Math, { random: { value: () => random.shift() } }),
  };
  for (const script of ['party-roles', 'party-freeze', 'partywheel', 'renderers/partywheel']) {
    vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/' + script), 'utf8'), context);
  }
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(controls['#pwRoles'].textContent, '丈夫 · 妻子 · 单男');
  controls['#pwCount'].value = '4';
  controls['#pwCount'].onchange();
  assert.match(controls['#pwRoles'].textContent, /夫妻B妻/);
  for (const toggle of Object.values(settings)) toggle.onclick({ currentTarget: { setAttribute() {} } });
  assert.equal(stored.get('pwNight'), '1');
  assert.equal(stored.get('gn_muted'), '1');
  controls['.ps-primary'].onclick();
  assert.match(root.innerHTML, /轮到 夫妻A夫/);
  assert.equal(root.innerHTML.match(/class="pw-label/g).length, 12);
  elements.pwFreeze.onclick();
  button.onclick();
  assert.match(root.innerHTML, /转动转盘/);
  elements.pwPaused.onclose();
  button.onclick();
  assert.match(root.innerHTML, /双方已完成/);
  assert.match(root.innerHTML, /pw-spin/);
  assert.equal(audioStarts, 0);
  assert.match(root.innerHTML, /夫妻A妻 跳过/);
  assert.equal(dialog.open, true);
  close.onclick();
  assert.equal(dialog.open, false);
  assert.equal(tick, null);
  partnerSkip.onclick();
  assert.match(root.innerHTML, /跳过次数 · 夫妻A夫 0 \/ 夫妻A妻 1/);
  button.dataset.action = 'spin';
  button.onclick();
  assert.match(root.innerHTML, /跳过（免记）/);
  assert.equal(dialog.open, true);
  for (let i = 0; i < 15; i++) tick();
  assert.equal(dialog.open, false);
  assert.equal(tick, null);
  actorSkip.onclick();
  assert.match(root.innerHTML, /跳过次数 · 夫妻A夫 0 \/ 夫妻A妻 1/);
});
