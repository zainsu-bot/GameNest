const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../public/js/adventure');
const game = require('../games/adventure');
const deck = require('../public/partywheel.json');

function start(count = 2) {
  const state = rules.createState();
  rules.initGame(state, count);
  return state;
}

function move(state, action, seat = state.currentPlayer, die = 1) {
  const intent = { action, revision: state.revision };
  return rules.handleMove(intent, state, seat, deck, 'light', () => (die - 1) / 6);
}

test('24 unique cells, four private starts and three shared crossings with lane exits', () => {
  const cells = rules.board.flat();
  assert.equal(cells.length, 24);
  assert.equal(new Set(cells.map(node => node.id)).size, 24);
  const crossings = cells.filter(node => node.type === 'cross');
  assert.equal(crossings.length, 3);
  assert.equal(rules.routes.length, 4);
  rules.routes.forEach((route, lane) => {
    assert.equal(route[0].lane, lane);
    assert.equal(route[0].type, 'start');
    assert.equal(route.at(-1).type, 'finish');
    assert.deepEqual(route.filter(node => node.type === 'cross'), crossings);
    route.slice(1).forEach((node, i) => {
      assert.equal(route[i].next[lane], node.id);
      assert.ok(node.lane === null || node.lane === lane);
    });
  });
});

test('all six faces and both displacement cells settle exactly once', () => {
  for (const die of [1, 2, 3, 4, 5, 6]) {
    const state = start();
    assert.equal(move(state, 'roll', 0, die), null);
    assert.equal(state.last.die, die);
    assert.equal(state.players[0].step, [1, 2, 5, 4, 5, 4][die - 1]);
    assert.equal(state.currentPlayer, die === 1 ? 0 : 1);
    assert.equal(state.revision, 1);
  }
});

test('passing a crossing does not pair, landing via forward chooses the next co-occupant', () => {
  const state = start(4);
  state.players[1].step = 2;
  state.players[2].step = state.players[3].step = 5;
  assert.equal(move(state, 'roll', 0, 3), null);
  assert.equal(state.task.partner, 2);
  assert.equal(state.task.cell, rules.routes[2][5].id);
  assert.equal(state.task.tier, 'light');
  assert.ok(move(state, 'complete', 2));
  assert.ok(move(state, 'skip', 1));
  assert.equal(move(state, 'skip', 2), null);
  assert.equal(state.phase, 'roll');
  assert.equal(state.currentPlayer, 1);
});

test('task redraw keeps the turn, complete and skip both advance once', () => {
  for (const action of ['complete', 'skip']) {
    const state = start();
    move(state, 'roll');
    const first = state.task.id;
    assert.equal(move(state, 'redraw'), null);
    assert.notEqual(state.task.id, first);
    assert.equal(state.currentPlayer, 0);
    assert.equal(move(state, action), null);
    assert.equal(state.currentPlayer, 1);
    assert.equal(state.task, null);
    assert.equal(state.log[0].outcome, action);
    assert.ok(move(state, action));
    assert.equal(state.currentPlayer, 1);
  }
});

test('rest consumes one turn, including when both seats land there', () => {
  const state = start();
  for (const player of state.players) player.step = 7;
  move(state, 'roll');
  assert.equal(state.players[0].rest, true);
  move(state, 'roll');
  assert.deepEqual(state.last.skipped, [0, 1]);
  assert.equal(state.currentPlayer, 0);
  assert.ok(state.players.every(p => !p.rest));
});

test('overshoot bounces back, exact arrival settles once', () => {
  const state = start();
  state.players[0].step = 10;
  move(state, 'roll', 0, 3);
  assert.equal(state.players[0].step, 9);
  assert.equal(state.winner, null);
  state.players[1].step = 10;
  move(state, 'roll');
  assert.equal(state.winner, 1);
  assert.equal(state.finale.actor, 0);
  assert.ok(move(state, 'roll'));
});

test('server rejects stale, wrong-seat and wrong-phase moves and ignores forged outcomes', () => {
  const state = start();
  const request = { action: 'roll', revision: 0, die: 99, winner: 0, step: 11 };
  assert.ok(game.handleMove(request, state, 1));
  assert.ok(game.handleMove({ action: 'skip', revision: 0 }, state, 0));
  assert.equal(game.handleMove(request, state, 0), null);
  assert.ok(state.last.die >= 1 && state.last.die <= 6);
  assert.equal(state.winner, null);
  const snapshot = structuredClone(state);
  assert.ok(game.handleMove(request, state, state.currentPlayer));
  assert.deepEqual(state, snapshot);
  const taskState = start();
  move(taskState, 'roll');
  assert.ok(move(taskState, 'roll'));
  assert.equal(taskState.revision, 1);
});

test('withdrawn consent and a departed partner both release a pending turn', () => {
  const state = start(3);
  move(state, 'roll');
  state.task.tier = 'heavy';
  assert.ok(game.limit(state, 'light'));
  assert.equal(state.currentPlayer, 1);
  move(state, 'roll');
  game.onPlayerLeft(state, 2);
  assert.equal(state.currentPlayer, 0);
  assert.equal(state.task, null);
  game.onPlayerLeft(state, 1);
  assert.equal(state.winner, -1);
});
