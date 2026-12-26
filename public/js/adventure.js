// Each row is one step. Shared rows have one node with an exit per lane.
const Adventure = (() => {
  const lanes = [0, 1, 2, 3];
  const roles = count => lanes.slice(0, count).map(i => (i + 1) + ' 号道');
  const tiers = ['light', 'medium', 'heavy'];
  const rows = [
    ['start', true], ['task', true], ['cross'], ['forward'],
    ['normal', true], ['cross'], ['back'], ['task', true],
    ['rest'], ['cross'], ['normal'], ['finish']
  ];
  let id = 0;
  const board = rows.map(([type, privateLane], step) =>
    (privateLane ? lanes : [null]).map(lane => ({
      id: ++id, type, step, lane, next: {}
    })));
  function cell(step, lane) {
    return board[step][lane] || board[step][0];
  }
  for (const lane of lanes) {
    for (let step = 0; step < board.length - 1; step++) {
      cell(step, lane).next[lane] = cell(step + 1, lane).id;
    }
  }
  const cells = new Map(board.flat().map(node => [node.id, node]));
  const routes = lanes.map(lane => {
    const route = [];
    for (let node = cell(0, lane); node; node = cells.get(node.next[lane])) route.push(node);
    return route;
  });

  function createState() {
    return { players: [], currentPlayer: 0, revision: 0, phase: 'roll', winner: null,
      task: null, last: null, log: [], finale: null };
  }

  function initGame(state, count, revision = 0) {
    if (![2, 3, 4].includes(count)) throw new RangeError('需要 2–4 人');
    const players = lanes.slice(0, count).map(() => ({ step: 0, rest: false, left: false, skips: 0 }));
    Object.assign(state, createState(), { players, revision });
  }

  function advance(state, outcome) {
    if (state.task) {
      const { actor, partner, cell, id } = state.task;
      state.log.push({ actor, partner, cell, id, outcome });
      if (state.log.length > 30) state.log.shift();
      state.task = null;
    }
    if (state.players.filter(p => !p.left).length < 2) {
      state.winner = -1;
      state.phase = 'over';
      return;
    }
    state.phase = 'roll';
    // A resting seat consumes its marker once, even if everyone is resting.
    do {
      state.currentPlayer = (state.currentPlayer + 1) % state.players.length;
      const player = state.players[state.currentPlayer];
      if (player.left) continue;
      if (!player.rest) return;
      player.rest = false;
      state.last.skipped.push(state.currentPlayer);
    } while (true);
  }

  function draw(deck, cap, random, except) {
    const cards = deck.tasks.filter(card => card.id !== except &&
      tiers.includes(card.tier) && tiers.indexOf(card.tier) <= tiers.indexOf(cap));
    const { id, text, tier } = cards[Math.floor(random() * cards.length)];
    return { id, text, tier };
  }

  function roll(state, deck, cap, random) {
    const actor = state.currentPlayer;
    const player = state.players[actor];
    const route = routes[actor];
    const die = 1 + Math.floor(random() * 6);
    const end = route.length - 1;
    player.step = end - Math.abs(end - player.step - die);
    const landing = route[player.step];
    state.last = { actor, die, landing: landing.id, skipped: [] };
    if (landing.type === 'forward') player.step += 2;
    if (landing.type === 'back') player.step -= 2;
    const node = route[player.step];
    if (node.type === 'finish') {
      state.winner = actor;
      state.phase = 'over';
      const active = lanes.filter(i => state.players[i] && !state.players[i].left);
      const loser = active.reduce((a, b) => state.players[a].step <= state.players[b].step ? a : b);
      state.finale = { ...draw(deck, 'light', random), actor: loser, partner: actor };
      return;
    }
    if (node.type === 'rest') player.rest = true;
    if (node.type === 'task' || node.type === 'cross') {
      const count = state.players.length;
      for (let offset = 1; offset < count; offset++) {
        const partner = (actor + offset) % count;
        const other = state.players[partner];
        if (other.left || (node.type === 'cross' && routes[partner][other.step].id !== node.id)) continue;
        state.task = { ...draw(deck, cap, random), actor, partner, cell: node.id };
        state.phase = 'task';
        return;
      }
    }
    advance(state);
  }

  function handleMove(move, state, seat, deck, cap, random = Math.random) {
    if (state.winner !== null || !state.players[seat] || state.players[seat].left) return 'g_not_your_turn';
    if (!move || move.revision !== state.revision || !tiers.includes(cap)) return 'g_invalid_action';
    const { task, currentPlayer } = state;
    const partnerSkip = task && seat === task.partner && move.action === 'skip';
    if (seat !== currentPlayer && !partnerSkip) return 'g_not_your_turn';
    if (state.phase === 'roll' && move.action === 'roll') roll(state, deck, cap, random);
    else if (state.phase === 'task' && move.action === 'redraw') {
      Object.assign(task, draw(deck, cap, random, task.id));
    } else if (state.phase === 'task' && ['complete', 'skip'].includes(move.action)) {
      if (move.action === 'skip') state.players[seat].skips++;
      advance(state, move.action);
    } else return 'g_invalid_action';
    state.revision++;
    return null;
  }

  function limit(state, cap) {
    if (!state.task || tiers.indexOf(state.task.tier) <= tiers.indexOf(cap)) return false;
    advance(state, 'limit');
    state.revision++;
    return true;
  }

  function leave(state, seat) {
    const player = state.players[seat];
    if (!player || player.left || state.winner !== null) return;
    player.left = true;
    if (seat === state.currentPlayer || seat === state.task?.partner ||
        state.players.filter(p => !p.left).length < 2) advance(state, 'leave');
    state.revision++;
  }

  return { roles, board, routes, createState, initGame, handleMove, limit, leave };
})();
if (typeof module === 'object') module.exports = Adventure;
