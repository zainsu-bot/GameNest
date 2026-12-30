// Shared by same-device play and the room server.
const PartyWheel = (() => {
  const tiers = ['light', 'medium', 'heavy'];
  const rounds = 3;
  const specials = new Set(['chain', 'transfer', 'pass']);

  function pickSector(sectors, random = Math.random) {
    const total = sectors.reduce((sum, sector) => sum + sector.weight, 0);
    let ticket = random() * total;
    return sectors.findIndex(sector => (ticket -= sector.weight) < 0);
  }

  function createState() {
    return {
      tier: tiers[0], bags: {},
      turns: [], left: [], currentPlayer: 0, task: null, sector: null,
      revision: 0, spins: 0, bonus: false, canChain: false, winner: null,
    };
  }

  function initGame(state, count) {
    Object.assign(state, createState(), { turns: Array(count).fill(0), left: Array(count).fill(false) });
  }

  function next(state, needsTurn) {
    for (let offset = 1; offset <= state.left.length; offset++) {
      const index = (state.currentPlayer + offset) % state.left.length;
      if (!state.left[index] && (!needsTurn || state.turns[index] < rounds)) return index;
    }
    return -1;
  }

  function advance(state) {
    const nextSeat = next(state, true);
    if (nextSeat < 0 || state.left.filter(left => !left).length < 2) state.winner = -1;
    else state.currentPlayer = nextSeat;
    state.task = null;
    state.canChain = state.bonus = false;
  }

  function leave(state, seat) {
    if (state.winner !== null || state.left[seat] !== false) return;
    state.left[seat] = true;
    if (seat === state.currentPlayer || state.left.filter(left => !left).length < 2) advance(state);
    else if (state.task?.actor === seat || state.task?.partner === seat) state.task = null;
    state.revision++;
  }

  function limit(state, cap) {
    if (!tiers.includes(cap) || tiers.indexOf(state.tier) <= tiers.indexOf(cap)) return false;
    state.tier = cap;
    state.task = null;
    state.revision++;
    return true;
  }

  function canSkip(state, seat) {
    return !!state.task && (seat === state.task.actor || seat === state.task.partner);
  }

  function finishTurn(state) {
    state.turns[state.currentPlayer]++;
    advance(state);
  }

  // Shuffle lazily: choose among sectors still represented in the bag, then
  // remove one random matching card. Special sectors share the same inventory.
  function draw(state, deck, random) {
    const { tier, currentPlayer } = state;
    const bag = state.bags[tier] ??= { remaining: [], last: null };
    if (!bag.remaining.length) {
      bag.remaining = deck.tasks.filter(card => card.tier === tier).map(card => card.id);
    }
    const available = deck.tasks.filter(card => bag.remaining.includes(card.id) &&
      (bag.remaining.length === 1 || card.id !== bag.last));
    const sectors = deck.sectors.filter(({ id }) => specials.has(id) ||
      available.some(card => card.tags.includes(id)));
    const sector = sectors[pickSector(sectors, random)];
    state.sector = deck.sectors.indexOf(sector);
    const special = specials.has(sector.id) ? sector.id : null;
    const matches = special ? available : available.filter(card => card.tags.includes(sector.id));
    const card = matches[Math.floor(random() * matches.length)];
    bag.remaining.splice(bag.remaining.indexOf(card.id), 1);
    bag.last = card.id;
    const neighbor = next(state, false);
    const [actor, partner] = special === 'transfer' ? [neighbor, currentPlayer] : [currentPlayer, neighbor];
    state.task = { id: card.id, tier, text: card.text, special, actor, partner };
    state.spins++;
  }

  function handleMove(move, state, seat, deck, cap, random = Math.random) {
    if (state.winner !== null || state.left[seat] !== false) return 'g_not_your_turn';
    if (move?.revision !== state.revision || !tiers.includes(cap)) return 'g_invalid_action';
    if (tiers.indexOf(state.tier) > tiers.indexOf(cap)) return 'g_invalid_action';
    const { task, currentPlayer } = state;
    if (!task) {
      if (seat !== currentPlayer) return 'g_not_your_turn';
      if (move.action === 'set_tier') {
        if (!tiers.includes(move.tier) || tiers.indexOf(move.tier) > tiers.indexOf(cap)) return 'g_invalid_action';
        state.tier = move.tier;
      } else if (state.canChain && move.action === 'pass_bonus') finishTurn(state);
      else if (move.action === 'spin') {
        state.bonus ||= state.canChain;
        state.canChain = false;
        draw(state, deck, random);
      } else return 'g_invalid_action';
    } else if (move.action === 'redraw' && canSkip(state, seat)) {
      state.tier = tiers[Math.max(0, tiers.indexOf(state.tier) - 1)];
      draw(state, deck, random);
    } else if (move.action === 'skip' && canSkip(state, seat)) {
      finishTurn(state);
    } else if (move.action === 'complete' && seat === task.actor) {
      if (task.special === 'chain' && !state.bonus) {
        state.task = null;
        state.canChain = true;
      } else finishTurn(state);
    } else return 'g_not_your_turn';
    state.revision++;
    return null;
  }

  return { tiers, rounds, createState, initGame, pickSector, handleMove, canSkip, limit, leave };
})();
if (typeof module === 'object') module.exports = PartyWheel;
