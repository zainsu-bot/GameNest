// Shared by the server and the local pass-and-play table.
const CoupleUndercover = (() => {
  const node = typeof module === 'object';
  const words = node ? require('./coupleundercover-words') : CoupleUndercoverWords;
  const tasks = node ? require('./ghostcard') : OldMaid;
  const levels = ['light', 'medium', 'heavy'];
  const invalid = 'g_invalid_action';
  const maxDescription = 80;
  const tables = new WeakMap();
  const draws = new WeakMap();
  let revision = 0;

  function randomIndex(max) {
    if (node) return require('node:crypto').randomInt(max);
    const sample = new Uint32Array(1);
    const bound = 2 ** 32 - (2 ** 32 % max);
    do crypto.getRandomValues(sample); while (sample[0] >= bound);
    return sample[0] % max;
  }

  function validSettings(count, { undercover = 1, blank = false } = {}) {
    return Number.isInteger(count) && count >= 3 && count <= 6 &&
      (undercover === 1 || (undercover === 2 && count >= 5)) &&
      typeof blank === 'boolean' && (!blank || (count >= 4 && (undercover === 1 || count === 6)));
  }

  function roles(count) {
    if (count < 3) return tasks.roles(count);
    return [...tasks.roles(4), '舞伴甲', '舞伴乙'].slice(0, count);
  }

  function drawPair(key, cap, random) {
    const pool = levels.slice(0, levels.indexOf(cap) + 1)
      .flatMap(level => words[level].map(pair => ({ level, pair })));
    const history = draws.get(key) || { used: new Set(), last: null };
    let available = pool.filter(({ pair }) => !history.used.has(pair));
    if (!available.length) {
      pool.forEach(({ pair }) => history.used.delete(pair));
      available = pool.filter(({ pair }) => pair !== history.last);
    }
    const result = available[random(available.length)];
    history.last = result.pair;
    history.used.add(result.pair);
    draws.set(key, history);
    return result;
  }

  function initGame(state, count, cap = 'light', settings = {}, key = state, random = randomIndex) {
    if (!validSettings(count, settings) || !levels.includes(cap)) throw new RangeError('Invalid table settings');
    const { undercover = 1, blank = false } = settings;
    Object.assign(state, {
      roles: roles(count), cap, round: 1, winner: null, alive: Array(count).fill(true),
      eliminated: Array(count).fill(null), history: [], descriptions: [], speaker: null,
      submitted: Array(count).fill(false), log: [], task: null
    });
    const { level, pair } = drawPair(key, cap, random);
    const direction = random(2);
    const seats = state.roles.map((_, seat) => seat);
    for (let i = seats.length - 1; i > 0; i--) {
      const j = random(i + 1);
      [seats[i], seats[j]] = [seats[j], seats[i]];
    }
    const assignments = seats.map((_, seat) => {
      const position = seats.indexOf(seat);
      if (position < undercover) return { side: 'undercover', word: pair[1 - direction] };
      if (blank && position === undercover) return { side: 'blank', word: null };
      return { side: 'civilian', word: pair[direction] };
    });
    tables.set(state, {
      assignments, level, key, random, settings: { undercover, blank },
      votes: [], ballots: [], finale: [],
    });
    advance(state, 'deal');
  }

  const normalize = text => text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  // The blocked set is independent of the current assignment, so errors don't confirm guesses.
  const forbidden = Object.values(words).flat(2).map(normalize);

  function descriptionError(text) {
    if (typeof text !== 'string' || text.length > maxDescription * 2 ||
        /[\r\n\p{Cc}\p{Zl}\p{Zp}]/u.test(text) || [...text].length > maxDescription) {
      return 'coupleundercover_description';
    }
    const normalized = normalize(text);
    if (!normalized) return 'coupleundercover_description';
    return forbidden.some(word => normalized.includes(word)) ? 'coupleundercover_word' : null;
  }

  function tally(votes, alive) {
    const counts = alive.map(on => on ? 0 : null);
    votes.forEach(target => { if (target != null) counts[target]++; });
    const high = Math.max(0, ...counts);
    const leaders = counts.flatMap((count, seat) => count === high && high > 0 ? [seat] : []);
    return { counts, out: leaders.length === 1 ? leaders[0] : null };
  }

  function winnerFor(alive, assignments) {
    const remaining = assignments.filter((_, seat) => alive[seat]);
    const opposing = remaining.filter(({ side }) => side !== 'civilian').length;
    if (opposing === 0) return 'civilian';
    return remaining.length <= opposing + 1 ? 'undercover' : null;
  }

  function nextLiving(state, seat) {
    for (let offset = 1; offset < state.alive.length; offset++) {
      const next = (seat + offset) % state.alive.length;
      if (state.alive[next]) return next;
    }
    return null;
  }

  function setTask(state, seat, partner) {
    state.task = { seat, partner, ...tasks.drawInteraction(state.cap) };
  }

  function settleRound(state, table) {
    const winner = winnerFor(state.alive, table.assignments);
    if (winner) {
      state.winner = winner;
      table.finale = table.assignments.flatMap(({ side }, seat) =>
        (side === 'civilian') === (winner === 'civilian') ? [] : [seat]);
      state.phase = 'over';
      if (table.finale.length) {
        const seat = table.finale.shift();
        setTask(state, seat, nextLiving(state, seat));
      }
      return;
    }
    state.round++;
    startDescription(state);
  }

  function startDescription(state) {
    state.phase = 'describe';
    state.descriptions = [];
    state.speaker = state.alive.indexOf(true);
  }

  // Every accepted action (including safety changes) goes through this transition function.
  function advance(state, action, seat, value) {
    const table = tables.get(state);
    state.revision = ++revision;
    if (action === 'deal') {
      state.phase = 'deal';
    } else if (action === 'cap') {
      state.cap = value;
      if (state.task && levels.indexOf(state.task.level) > levels.indexOf(value)) {
        finishTask(state, table, 'cap');
      }
    } else if (state.phase === 'deal') {
      if (action === 'force') state.submitted.fill(true);
      else state.submitted[seat] = true;
      if (state.submitted.every(Boolean)) startDescription(state);
    } else if (state.phase === 'describe') {
      state.descriptions.push({ seat: state.speaker, text: action === 'force' ? null : value });
      const next = state.alive.indexOf(true, state.speaker + 1);
      state.speaker = next === -1 ? null : next;
      if (next === -1) {
        table.votes = state.alive.map(() => null);
        state.submitted.fill(false);
        state.phase = 'vote';
      }
    } else if (state.phase === 'vote') {
      if (action === 'force') state.submitted = state.alive.slice();
      else {
        table.votes[seat] = value;
        state.submitted[seat] = true;
      }
      if (state.alive.every((alive, i) => !alive || state.submitted[i])) {
        const { counts, out } = tally(table.votes, state.alive);
        if (out !== null) {
          state.alive[out] = false;
          state.eliminated[out] = table.assignments[out].side;
        }
        state.history.push({ round: state.round, descriptions: state.descriptions, counts, out });
        table.ballots.push(table.votes);
        state.phase = 'reveal';
      }
    } else if (state.phase === 'reveal') {
      const { out } = state.history.at(-1);
      if (out === null) settleRound(state, table);
      else {
        const partner = table.votes.findIndex(target => target === out);
        setTask(state, out, partner);
        state.phase = 'task';
      }
    } else finishTask(state, table, action);
  }

  function finishTask(state, table, action) {
    const { seat, partner } = state.task;
    state.log.push({ seat, partner, round: state.round, finale: state.phase === 'over', outcome: action });
    state.task = null;
    if (state.phase === 'task') settleRound(state, table);
    else if (table.finale.length) {
      const next = table.finale.shift();
      setTask(state, next, nextLiving(state, next));
    }
  }

  function handleMove(move, state, seat, host = false) {
    if (!tables.has(state) || !Number.isInteger(seat) || !state.roles[seat] ||
        move?.revision !== state.revision) return invalid;
    const { action, target, text } = move;
    let value;
    if (state.phase === 'deal') {
      if (!(action === 'force' && host) && !(action === 'ready' && !state.submitted[seat])) return invalid;
    } else if (state.phase === 'describe') {
      if (action !== 'force' || !host) {
        if (action !== 'describe' || seat !== state.speaker || !state.alive[seat]) return invalid;
        const error = descriptionError(text);
        if (error) return error;
        value = text.trim();
      }
    } else if (state.phase === 'vote') {
      if (action !== 'force' || !host) {
        if (action !== 'vote' || !state.alive[seat] || state.submitted[seat] ||
            !Number.isInteger(target) || target === seat || !state.alive[target]) return invalid;
        value = target;
      }
    } else if (state.phase === 'reveal') {
      if (!host || action !== 'next') return invalid;
    } else {
      const task = state.task;
      if (!task || !((action === 'complete' && seat === task.seat) ||
          (action === 'skip' && (host || seat === task.seat || seat === task.partner)))) return invalid;
    }
    advance(state, action, seat, value);
    return null;
  }

  function limit(state, cap) {
    const table = tables.get(state);
    if (!table || levels.indexOf(cap) < 0 || levels.indexOf(cap) >= levels.indexOf(state.cap)) return false;
    if (state.phase !== 'over' && levels.indexOf(table.level) > levels.indexOf(cap)) {
      initGame(state, state.roles.length, cap, table.settings, table.key, table.random);
    } else advance(state, 'cap', null, cap);
    return true;
  }

  function playerView(state, seat) {
    const table = tables.get(state);
    if (!table) return null;
    const { phase, roles, cap, revision, round, alive, eliminated, descriptions, speaker,
      submitted, history, task, log, winner } = state;
    const view = { phase, roles, cap, revision, round, alive, eliminated, descriptions, speaker,
      submitted, history, task, log, winner };
    if (Number.isInteger(seat) && table.assignments[seat]) view.myWord = table.assignments[seat].word;
    if (phase === 'over') {
      view.assignments = table.assignments;
      view.history = history.map((entry, i) => ({ ...entry, votes: table.ballots[i] }));
    }
    return view;
  }

  function getPendingActors(state) {
    if (state.phase === 'describe') return [state.speaker];
    if (state.phase === 'deal' || state.phase === 'vote') {
      return state.alive.flatMap((alive, seat) => alive && !state.submitted[seat] ? [seat] : []);
    }
    return [];
  }

  return { roles, maxDescription, validSettings, initGame, handleMove, limit, playerView, getPendingActors };
})();
if (typeof module === 'object') module.exports = CoupleUndercover;
