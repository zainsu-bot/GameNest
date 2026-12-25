const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const game = require('../games/partydice');
const bot = require('../bots/partydice').createBot();

test('shared screen assigns roles, pauses with the common control and displays all five faces', () => {
  const roll = { dataset: { action: 'roll' } };
  const table = { querySelectorAll: () => [roll] };
  const elements = {
    fiveLocal: table, count: { value: '4' }, humans: { value: '2', options: [] },
    floor: { add() {}, selectedIndex: 0 }, cap: { add() {} },
    seats: {}, setup: {}, pause: {}, resume: {}, fivePaused: { showModal() {}, close() {} },
  };
  const context = vm.createContext({
    document: { getElementById: id => elements[id] },
    Option: class {}, clearTimeout,
  });
  for (const file of ['party-roles', 'party-freeze', 'partydice', 'renderers/partydice']) {
    vm.runInContext(fs.readFileSync(require.resolve('../public/js/' + file), 'utf8'), context);
  }
  assert.equal(elements.seats.textContent.match(/电脑/g).length, 2);
  elements.setup.onsubmit({ preventDefault() {} });
  elements.pause.onclick();
  roll.onclick();
  assert.doesNotMatch(table.innerHTML, /data-face/);
  elements.resume.onclick();
  roll.onclick();
  assert.equal(table.innerHTML.match(/data-face/g).length, 5);
  assert.match(table.innerHTML, /轮到 夫妻A妻/);
});

function start(count) {
  const state = game.createState();
  game.initGame(state, count);
  return state;
}

function act(state, action, value = 0) {
  return game.handleMove({ action, revision: state.revision }, state, state.currentPlayer, () => value);
}

test('five dice per seat, tied lowest scores, optional tasks and a fresh round', () => {
  const state = start(3);
  game.setTaskRange(state, 'medium', 'heavy');
  for (const value of [0, 0.99, 0]) assert.equal(act(state, 'roll', value), null);
  assert.deepEqual(state.rolls.map(hand => hand.total), [5, 30, 5]);
  assert.deepEqual(state.losers, [0, 2]);
  assert.equal(act(state, 'roll'), 'g_invalid_action');
  assert.equal(act(state, 'draw'), null);
  assert.equal(state.tasks[0].tier, 1);
  assert.equal(act(state, 'skip'), null);
  assert.equal(state.tasks[2], null);
  assert.equal(state.phase, 'round_end');
  assert.equal(game.handleMove({ action: 'next', revision: state.revision }, state, 1), null);
  assert.equal(state.round, 2);
  assert.deepEqual(state.rolls, [null, null, null]);
  assert.deepEqual(state.tasks, [null, null, null]);
});

test('automatic seats finish a round and the personal cap takes precedence', () => {
  for (const count of [2, 3, 4]) {
    const state = start(count);
    game.setTaskRange(state, 'heavy', 'heavy');
    for (let step = 0; step < count * 2; step++) {
      const seat = state.currentPlayer;
      assert.deepEqual(game.getPendingActors(state), [seat]);
      assert.equal(game.handleMove(bot.getMove(state), state, seat, () => 0.5), null);
    }
    assert.deepEqual(game.getPendingActors(state), []);
    assert.ok(state.tasks.every(task => task.tier === 2));
    game.setTaskRange(state, 'heavy', 'light');
    assert.ok(state.tasks.every(task => task === null));
    assert.equal(state.minTier, 0);
  }
});
