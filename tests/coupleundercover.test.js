const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../games/coupleundercover');
const deck = require('../public/js/coupleundercover-words');

function start(count = 3, settings = {}, key = {}, cap = 'light', random = () => 0) {
  const state = game.createState();
  game.initGame(state, count, cap, settings, key, random);
  return state;
}

function move(state, seat, action, fields = {}, host = seat === 0) {
  return game.handleMove({ action, revision: state.revision, ...fields }, state, seat, host);
}

function play(state, seat, action, fields, host) {
  assert.equal(move(state, seat, action, fields, host), null);
}

function toVote(state) {
  if (state.phase === 'deal') play(state, 0, 'force');
  while (state.phase === 'describe') play(state, 0, 'force');
  assert.equal(state.phase, 'vote');
}

test('valid seat configurations, distribution and independently capped word draws', () => {
  const { light, medium, heavy } = deck;
  for (const tier of [light, medium, heavy]) assert.ok(tier.length >= 30);
  const all = [...light, ...medium, ...heavy].flat();
  assert.equal(new Set(all).size, all.length);
  assert.throws(() => start(2), RangeError);
  assert.throws(() => start(4, { undercover: 2 }), RangeError);
  assert.throws(() => start(3, { blank: true }), RangeError);
  assert.throws(() => start(5, { undercover: 2, blank: true }), RangeError);

  const key = {};
  const draws = [];
  for (let i = 0; i < light.length + 1; i++) {
    const state = start(6, { undercover: 2, blank: true }, key);
    const drawn = state.roles.map((_, seat) => game.playerView(state, seat).myWord);
    assert.deepEqual(drawn, [light[i % light.length][0], light[i % light.length][1],
      light[i % light.length][1], null, light[i % light.length][0], light[i % light.length][0]]);
    draws.push(drawn[0]);
  }
  assert.equal(new Set(draws.slice(0, -1)).size, light.length);
  assert.notEqual(draws.at(-2), draws.at(-1));

  const heavyStart = start(3, {}, {}, 'heavy', max => max - 1);
  assert.ok(heavy.at(-1).includes(game.playerView(heavyStart, 0).myWord));
  const revision = heavyStart.revision;
  assert.equal(game.limit(heavyStart, 'light'), true);
  assert.equal(heavyStart.phase, 'deal');
  assert.ok(heavyStart.revision > revision);
  assert.ok(light.at(-1).includes(game.playerView(heavyStart, 0).myWord));
});

test('views and reloaded snapshots hide assignments and keep only vote submission status', () => {
  const state = start();
  toVote(state);
  const [civilianWord, undercoverWord] = deck.light[0];
  const before = state.roles.map((_, seat) => structuredClone(game.playerView(state, seat)));
  play(state, 1, 'vote', { target: 0 });
  for (const [seat, expected] of before.entries()) {
    expected.submitted[1] = true;
    expected.revision = state.revision;
    const serialized = JSON.stringify(game.playerView(state, seat));
    assert.deepEqual(JSON.parse(serialized), expected);
    assert.equal(serialized.includes(seat === 1 ? civilianWord : undercoverWord), false);
    assert.doesNotMatch(serialized, /assignments|votes|target|undercover|civilian|blank/);
  }
  for (const snapshot of [JSON.stringify(state), JSON.stringify(game.playerView(state, -1))]) {
    assert.ok(!snapshot.includes(civilianWord) && !snapshot.includes(undercoverWord));
    assert.doesNotMatch(snapshot, /myWord|assignments|votes|target/);
  }
  play(state, 0, 'vote', { target: 2 });
  play(state, 2, 'vote', { target: 0 });
  assert.deepEqual(state.history[0].counts, [2, 0, 1]);
  assert.equal(state.eliminated[0], 'civilian');
  assert.equal(Object.hasOwn(game.playerView(state, 2).history[0], 'votes'), false);
});

test('validates descriptions, actions, seats and revisions and allows host to skip missing turns', () => {
  const state = start();
  assert.equal(move(state, 1, 'force'), 'g_invalid_action');
  play(state, 0, 'ready');
  assert.equal(move(state, 0, 'ready'), 'g_invalid_action');
  play(state, 0, 'force');
  const stale = state.revision;
  const clue = '它更适合两个人一起做。';
  assert.equal(move(state, 1, 'describe', { text: clue }), 'g_invalid_action');
  for (const text of ['', '双\n人', '字'.repeat(81)]) {
    assert.equal(move(state, 0, 'describe', { text }), 'coupleundercover_description');
  }
  for (const word of deck.light[0]) {
    assert.equal(move(state, 0, 'describe', { text: [...word].join('、') }), 'coupleundercover_word');
  }
  play(state, 0, 'describe', { text: clue });
  assert.equal(move(state, 1, 'describe', { text: clue, revision: stale }), 'g_invalid_action');
  play(state, 0, 'force');
  play(state, 2, 'describe', { text: clue });
  assert.equal(move(state, -1, 'vote', { target: 1 }), 'g_invalid_action');
  assert.equal(move(state, 1, 'vote', { target: 1 }), 'g_invalid_action');
  assert.equal(move(state, 1, 'vote', { target: '0' }), 'g_invalid_action');
  assert.equal(move(state, 1, 'force'), 'g_invalid_action');
  play(state, 1, 'vote', { target: 2 });
  assert.equal(move(state, 1, 'vote', { target: 0 }), 'g_invalid_action');
  play(state, 0, 'force');
  assert.deepEqual(state.history[0].counts, [0, 0, 1]);
  assert.deepEqual(state.history[0].descriptions.map(d => d.text), [clue, null, clue]);
  assert.equal(state.history[0].out, 2);
});

test('ties and all-abstention rounds return to description without any elimination or task', () => {
  const state = start();
  toVote(state);
  [1, 2, 0].forEach((target, seat) => play(state, seat, 'vote', { target }));
  assert.equal(state.history[0].out, null);
  assert.equal(move(state, 2, 'next'), 'g_invalid_action');
  play(state, 0, 'next');
  assert.equal(state.round, 2);
  assert.equal(state.task, null);
  toVote(state);
  play(state, 0, 'force');
  assert.deepEqual(state.history[1].counts, [0, 0, 0]);
  play(state, 0, 'next');
  assert.equal(state.round, 3);
  assert.deepEqual(state.alive, [true, true, true]);
});

test('elimination leads to a task, then civilian victory with assignments, ballots and a finale', () => {
  const state = start();
  toVote(state);
  [1, 0, 1].forEach((target, seat) => play(state, seat, 'vote', { target }));
  assert.equal(state.phase, 'reveal');
  assert.equal(state.eliminated[1], 'undercover');
  assert.equal(state.winner, null);
  play(state, 0, 'next');
  assert.equal(state.phase, 'task');
  assert.deepEqual([state.task.seat, state.task.partner], [1, 0]);
  assert.equal(move(state, 2, 'skip'), 'g_invalid_action');
  play(state, 1, 'complete');
  const final = game.playerView(state, -1);
  assert.equal(final.winner, 'civilian');
  assert.deepEqual(final.assignments.map(a => a.side), ['civilian', 'undercover', 'civilian']);
  assert.deepEqual(final.history[0].votes, [1, 0, 1]);
  assert.equal(final.task.seat, 1);
  play(state, 0, 'skip');
  assert.equal(state.task, null);
  assert.deepEqual(state.log.map(entry => entry.outcome), ['complete', 'skip']);
});

test('blank counts toward the undercover side and eliminated players cannot describe or vote', () => {
  const state = start(5, { blank: true });
  toVote(state);
  [1, 2, 1, 1, 1].forEach((target, seat) => play(state, seat, 'vote', { target }));
  play(state, 0, 'next');
  play(state, 0, 'skip');
  assert.equal(state.winner, null); // The blank is still in play.
  assert.equal(move(state, 1, 'describe', { text: '它让人想起夏天。' }), 'g_invalid_action');
  toVote(state);
  assert.equal(move(state, 1, 'vote', { target: 0 }), 'g_invalid_action');
  assert.equal(move(state, 0, 'vote', { target: 1 }), 'g_invalid_action');
  play(state, 2, 'vote', { target: 0 });
  play(state, 0, 'force');
  play(state, 0, 'next');
  play(state, 2, 'skip');
  toVote(state);
  play(state, 2, 'vote', { target: 3 });
  play(state, 0, 'force');
  play(state, 0, 'next');
  play(state, 0, 'skip');
  assert.equal(state.winner, 'undercover');
  for (const seat of [0, 3, 4]) {
    assert.equal(state.task.seat, seat);
    play(state, 0, 'skip');
  }
  assert.equal(state.task, null);
});
