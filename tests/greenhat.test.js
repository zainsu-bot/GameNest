const test = require('node:test');
const assert = require('node:assert/strict');
const game = require('../games/greenhat');
const cards = require('../games/greenhat-cards');

const limits = { level: 3, blocked: [] };
const consent = { ...limits, adult: true, voluntary: true };

function packet(s, action, extra = {}) {
  return { session: s.session, revision: s.revision, action, ...extra };
}

function move(s, seat, action, extra) {
  assert.equal(game.handleMove(packet(s, action, extra), s, seat, seat === 0), null);
}

function reject(s, seat, action, extra) {
  const before = JSON.stringify(s);
  assert.equal(game.handleMove(packet(s, action, extra), s, seat, seat === 0), 'g_invalid_action');
  assert.equal(JSON.stringify(s), before);
}

function table(room = limits, first = consent, second = consent) {
  const s = game.createState();
  move(s, 0, 'configure', room);
  move(s, 0, 'agree', first);
  move(s, 1, 'agree', second);
  move(s, 0, 'start');
  return s;
}

function scene(s) {
  const tested = (s.round - 1) % 2;
  move(s, tested, 'wish', { choice: '吃醋叫停' });
  move(s, 1 - tested, 'wish', { choice: '明确拒绝' });
  assert.equal(s.phase, 'scene');
  return tested;
}

function resolve(s, reply, reaction) {
  const tested = scene(s);
  move(s, tested, 'read');
  move(s, tested, 'reply', { choice: reply });
  move(s, 1 - tested, 'react', { choice: reaction });
}

test('房主设置、成年自愿与双人就绪校验', () => {
  const s = game.createState();
  reject(s, 1, 'configure', limits);
  reject(s, 0, 'configure', { level: 4, blocked: [] });
  reject(s, 0, 'configure', { level: 1, blocked: ['未知'] });
  move(s, 0, 'configure', limits);
  reject(s, 0, 'agree', { ...consent, adult: false });
  reject(s, 1, 'agree', { ...consent, voluntary: false });
  move(s, 1, 'agree', consent);
  reject(s, 0, 'start');
  move(s, 0, 'agree', consent);
  reject(s, 1, 'start');
  assert.ok(game.handleMove(packet(s, 'start'), s, 0, true, false));
  move(s, 0, 'configure', { ...limits, level: 1 });
  assert.deepEqual(s.consent, [null, null]);
});

test('阶段与操作者、选项、心愿隐藏和重复提交', () => {
  const s = table();
  reject(s, 2, 'skip');
  reject(s, 0, 'read');
  reject(s, 0, 'wish', { choice: '明确拒绝' });
  reject(s, 0, 'wish', { choice: '反客为主', scores: [100, 100, 100] });
  move(s, 0, 'wish', { choice: '反客为主' });
  reject(s, 0, 'wish', { choice: '吃醋叫停' });
  assert.equal(game.playerView(s, 0).chosen, true);
  assert.equal(game.playerView(s, 1).chosen, false);
  move(s, 1, 'wish', { choice: '顺势推进' });
  reject(s, 1, 'read');
  move(s, 0, 'read');
  reject(s, 1, 'reply', { choice: '明确拒绝' });
  move(s, 0, 'reply', { choice: '顺势推进' });
  for (const seat of [0, 1, -1]) {
    const view = game.playerView(s, seat);
    for (const key of ['consent', 'wishes', 'decks']) assert.ok(!(key in view));
    assert.deepEqual(view.history, []);
  }
  reject(s, 0, 'react', { choice: '反客为主' });
  reject(s, 1, 'react', { choice: '未知' });
  move(s, 1, 'react', { choice: '反客为主' });
  assert.deepEqual(s.history[0].hits, [true, true]);
  assert.deepEqual(s.scores, [27, 34, 58]);
  move(s, 0, 'skip');
  reject(s, 0, 'done');
  move(s, 1, 'done');
  assert.equal(s.round, 2);
  assert.equal(scene(s), 1);
  reject(s, 0, 'read');
});

test('强度取最低值，禁区取并集，牌库用完前不重复', () => {
  const s = table({ level: 3, blocked: ['独处'] }, { ...consent, level: 2, blocked: ['旧情'] },
    { ...consent, blocked: ['昵称', '公开示好'] });
  assert.equal(s.level, 2);
  assert.equal(cards.scenes.length, 36);
  assert.equal(cards.tasks.length, 24);
  for (const deck of Object.values(s.decks)) {
    assert.ok(deck.pool.every(card => card.level <= 2 && !card.tags.length));
  }
  const scenes = new Set();
  const tasks = new Set();
  for (let i = 0; i < 10; i++) {
    resolve(s, '暧昧拉扯', '默许观察');
    scenes.add(s.scene);
    if (i < 8) tasks.add(s.task);
    assert.ok(s.task);
    move(s, 0, 'done');
    move(s, 1, 'skip');
  }
  assert.equal(scenes.size, 10);
  assert.equal(tasks.size, 8);
  assert.equal(s.outcome, '心动失控');
  assert.deepEqual(s.scores, [60, 80, 70]);
});

test('矩阵、未命中无罚、上下限与三种提前结局', () => {
  for (const [before, reply, reaction, after, outcome] of [
    [[99, 1, 1], '顺势推进', '吃醋叫停', [100, 5, 0], '嫉妒爆表'],
    [[0, 99, 1], '顺势推进', '主动放行', [6, 100, 3], '心动失控'],
    [[1, 0, 99], '明确拒绝', '默许观察', [0, 3, 100], '信任升温']
  ]) {
    const s = table();
    s.scores = before;
    resolve(s, reply, reaction);
    assert.deepEqual(s.scores, after);
    assert.equal(s.outcome, outcome);
    assert.equal(s.phase, 'ending');
    assert.equal(s.task, null);
    assert.deepEqual(s.history[0].delta, after.map((v, i) => v - before[i]));
  }
});

test('跳过零变化，旧请求不会跳过下一轮，重开重新确认', () => {
  const s = table();
  const old = packet(s, 'skip');
  move(s, 1, 'skip');
  assert.ok(game.handleMove(old, s, 1));
  while (s.phase !== 'ending') move(s, 0, 'skip');
  assert.equal(s.history.length, 10);
  assert.equal(s.outcome, '默契守界');
  assert.deepEqual(s.scores, [20, 20, 50]);
  reject(s, 1, 'restart');
  move(s, 0, 'restart');
  assert.equal(s.phase, 'lobby');
  assert.deepEqual(s.history, []);
  assert.equal(s.round, 0);
  assert.notEqual(s.session, old.session);
  reject(s, 0, 'start');
});

test('安全词优先于跨阶段结算，清空记录和私密状态，不能跨局重放', () => {
  const s = table();
  const stop = packet(s, 'stop');
  s.scores[0] = 99;
  resolve(s, '顺势推进', '吃醋叫停');
  assert.equal(game.handleMove(stop, s, 1), null);
  assert.equal(s.outcome, '已安全停止');
  assert.deepEqual(s.history, []);
  assert.deepEqual(s.decks, {});
  assert.deepEqual(s.wishes, [null, null]);
  assert.deepEqual(s.consent, [null, null]);
  move(s, 0, 'restart');
  assert.ok(game.handleMove(stop, s, 1));
});

test('同屏逐人确认，传机期间隐藏心愿并锁住选择', () => {
  const s = game.createState(true);
  move(s, 0, 'configure', limits);
  for (let i = 0; i < 2; i++) {
    reject(s, 0, 'agree', consent);
    move(s, 0, 'accept');
    move(s, 0, 'agree', consent);
  }
  move(s, 0, 'start');
  move(s, 0, 'accept');
  move(s, 0, 'wish', { choice: '主动放行' });
  assert.equal(s.handoff, true);
  assert.equal(s.currentPlayer, 1);
  assert.equal(game.playerView(s, 0).chosen, false);
  reject(s, 0, 'wish', { choice: '明确拒绝' });
  reject(s, 1, 'accept');
  move(s, 0, 'stop');
  assert.equal(s.phase, 'ending');
});
