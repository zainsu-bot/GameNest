'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const cards = require('./greenhat-cards');

const replies = ['明确拒绝', '暧昧拉扯', '顺势推进'];
const reactions = ['吃醋叫停', '默许观察', '主动放行', '反客为主'];
// 回复为行，反应为列，每格依次为嫉妒、心动、信任的变化。
const matrix = [
  [[2, -2, 6], [-5, 1, 7], [-3, 2, 4], [1, 4, 5]],
  [[9, 3, -3], [4, 6, 2], [3, 8, 1], [5, 7, 3]],
  [[14, 2, -7], [9, 8, -2], [6, 11, 2], [7, 10, 4]]
];
const invalid = 'g_invalid_action';

function createState(shared = false) {
  return {
    session: randomUUID(), revision: 0, shared, phase: 'lobby', configured: false,
    settings: { level: 1, blocked: [] }, consent: [null, null], level: null,
    round: 0, scores: [20, 20, 50], history: [], outcome: null, gameOver: false,
    decks: {}, wishes: [null, null], scene: null, reply: null, task: null,
    responses: [null, null], currentPlayer: -1, handoff: false
  };
}

function validLimits({ level, blocked }) {
  return [1, 2, 3].includes(level) && Array.isArray(blocked) &&
    blocked.length <= cards.tags.length && blocked.every(tag => cards.tags.includes(tag));
}

function draw(hand) {
  if (!hand.remaining.length) hand.remaining = hand.pool.slice();
  return hand.remaining.splice(randomInt(hand.remaining.length), 1)[0].text;
}

function enter(s, phase, actor) {
  s.phase = phase;
  s.currentPlayer = actor;
  s.handoff = s.shared && actor >= 0;
}

function finish(s) {
  const [jealousy, heart, trust] = s.scores;
  if (trust === 100) s.outcome = '信任升温';
  else if (heart === 100) s.outcome = '心动失控';
  else if (jealousy === 100) s.outcome = '嫉妒爆表';
  else if (jealousy >= 75 && jealousy >= Math.max(heart, trust)) s.outcome = '嫉妒爆表';
  else if (heart >= 75 && heart >= trust) s.outcome = '心动失控';
  else s.outcome = trust >= 75 ? '信任升温' : '默契守界';
  s.consent = [null, null];
  s.decks = {};
  s.gameOver = true;
  enter(s, 'ending', -1);
}

function stop(s) {
  Object.assign(s, createState(s.shared), { phase: 'ending', outcome: '已安全停止', gameOver: true });
}

function nextRound(s) {
  s.scene = s.reply = s.task = null;
  s.responses = [null, null];
  s.wishes = [null, null];
  if (s.round === 10) return finish(s);
  s.round++;
  enter(s, 'desire', 0);
}

function start(s) {
  const limits = [s.settings, ...s.consent];
  s.level = Math.min(...limits.map(limit => limit.level));
  const blocked = new Set(limits.flatMap(limit => limit.blocked));
  for (const key of ['scenes', 'tasks']) {
    const pool = cards[key].filter(card => card.level <= s.level && !card.tags.some(tag => blocked.has(tag)));
    s.decks[key] = { pool, remaining: [] };
  }
  nextRound(s);
}

function settle(s, reaction) {
  const hits = s.wishes.map((wish, seat) => wish === (seat === (s.round - 1) % 2 ? reaction : s.reply));
  const bonus = hits.filter(Boolean).length * 2;
  const change = matrix[replies.indexOf(s.reply)][reactions.indexOf(reaction)];
  const before = s.scores;
  s.scores = change.map((delta, i) => Math.max(0, Math.min(100, before[i] + delta + (i ? bonus : 0))));
  s.history.push({ round: s.round, scene: s.scene, reply: s.reply, reaction, hits, wishes: s.wishes,
    delta: s.scores.map((value, i) => value - before[i]) });
  s.wishes = [null, null];
  if (s.scores.includes(100)) return finish(s);
  s.task = draw(s.decks.tasks);
  enter(s, 'settle', 0);
}

function lobby(s, move, actor, host, together) {
  if (move.action === 'configure' && host && validLimits(move)) {
    s.settings = { level: move.level, blocked: move.blocked };
    s.configured = true;
    s.consent = [null, null];
    enter(s, 'lobby', 0);
  } else if (move.action === 'agree' && s.configured && !s.consent[actor] &&
      move.adult === true && move.voluntary === true && validLimits(move)) {
    s.consent[actor] = { level: move.level, blocked: move.blocked };
    enter(s, 'lobby', s.consent.indexOf(null));
  } else if (move.action === 'start' && host && together && s.consent.every(Boolean)) {
    start(s);
  } else return invalid;
  return null;
}

function play(s, move, actor) {
  const { action, choice } = move;
  const tested = (s.round - 1) % 2;
  if (action === 'skip' && s.phase !== 'settle') {
    s.history.push({ round: s.round, scene: s.scene, reply: s.reply, skipped: true, delta: [0, 0, 0] });
    nextRound(s);
  } else if (s.handoff) {
    if (action !== 'accept') return invalid;
    s.handoff = false;
  } else if (s.phase === 'desire' && action === 'wish' && !s.wishes[actor] &&
      (actor === tested ? reactions : replies).includes(choice)) {
    s.wishes[actor] = choice;
    if (s.wishes.every(Boolean)) {
      s.scene = draw(s.decks.scenes);
      enter(s, 'scene', tested);
    } else enter(s, 'desire', 1 - actor);
  } else if (s.phase === 'scene' && action === 'read' && actor === tested) {
    enter(s, 'reply', tested);
    s.handoff = false;
  } else if (s.phase === 'reply' && action === 'reply' && actor === tested && replies.includes(choice)) {
    s.reply = choice;
    enter(s, 'reaction', 1 - tested);
  } else if (s.phase === 'reaction' && action === 'react' && actor !== tested && reactions.includes(choice)) {
    settle(s, choice);
  } else if (s.phase === 'settle' && ['done', 'skip'].includes(action) && !s.responses[actor]) {
    s.responses[actor] = action;
    if (s.responses.every(Boolean)) nextRound(s);
    else enter(s, 'settle', 1 - actor);
  } else return invalid;
  return null;
}

function handleMove(move, s, seat, host = false, together = true) {
  if (![0, 1].includes(seat) || (s.shared && seat !== 0) || move?.session !== s.session) return invalid;
  const { action } = move;
  const fields = ['session', 'revision', 'action'];
  if (['configure', 'agree'].includes(action)) fields.push('level', 'blocked');
  if (action === 'agree') fields.push('adult', 'voluntary');
  if (['wish', 'reply', 'react'].includes(action)) fields.push('choice');
  if (Object.keys(move).some(key => !fields.includes(key))) return invalid;
  // A stop can cross a phase change, even a final settlement, but never a restart.
  if (action === 'stop') {
    stop(s);
    return null;
  }
  if (move.revision !== s.revision) return invalid;
  if (s.phase === 'ending') {
    if (action !== 'restart' || !host) return invalid;
    Object.assign(s, createState(s.shared));
    return null;
  }
  const actor = s.shared ? s.currentPlayer : seat;
  const phase = s.phase;
  let error;
  if (phase === 'lobby') {
    if (s.handoff && action === 'accept') s.handoff = false;
    else if (s.handoff) return invalid;
    else error = lobby(s, move, actor, host, together);
  } else {
    if (!together && action !== 'skip') return invalid;
    error = play(s, move, actor);
  }
  if (error) return error;
  // Parallel online confirmations share a revision. Each seat can write its slot once.
  if (s.shared || phase !== s.phase || ['configure', 'accept'].includes(action) || (action === 'skip' && phase !== 'settle')) s.revision++;
  return null;
}

function playerView(s, seat) {
  const { session, revision, shared, phase, configured, settings, level, round, scores, history,
    outcome, currentPlayer, handoff, scene, reply, task } = s;
  const actor = shared ? currentPlayer : seat;
  return { session, revision, shared, phase, configured, settings, level, round, scores, history,
    outcome, currentPlayer, handoff, scene, reply, task, tags: cards.tags, replies, reactions,
    ready: s.consent.map(Boolean), answered: s.responses.map(Boolean),
    chosen: !shared && [0, 1].includes(actor) && Boolean(s.wishes[actor]) };
}

function roomMove(room, ws, move, broadcast) {
  const player = room.players.get(ws);
  const s = room.state;
  const together = s.shared || (room.players.size === 2 &&
    [...room.players].every(([socket, info]) => socket.readyState === 1 && !info.disconnectedAt));
  if (!player || player.spectator || handleMove(move, s, player.index, room.hostWS === ws, together)) {
    return ws.send(JSON.stringify({ type: 'error', message: '操作已过期或不符合当前阶段，请重新选择。' }));
  }
  room.phase = s.phase === 'lobby' ? 'lobby' : 'playing';
  broadcast(room);
}

module.exports = {
  name: 'greenhat', minPlayers: 2, maxPlayers: 2, createState, handleMove, playerView, roomMove,
  getCurrentActor: s => s.shared ? 0 : s.currentPlayer,
  onPlayerLeft: stop
};
