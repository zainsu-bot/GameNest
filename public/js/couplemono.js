const CoupleMono = (() => {
  const cards = typeof module === 'object' ? require('./couplemono-cards') : CoupleMonoCards;
  const colors = ['哑金', '酒红', '米白', '深灰'];
  const switches = ['吃醋', '接触', '代入'];
  const tags = [...switches, '表演', '对视', '称呼'];
  const rounds = [10, 15, 20, 25];
  const groups = [
    { name: '鎏金', level: 1, price: 120, rent: 40, sites: ['弦月廊', '星屑亭', '流光庭'] },
    { name: '绯酒', level: 2, price: 180, rent: 70, sites: ['藏香阁', '晚宴厅', '醉影台'] },
    { name: '墨玉', level: 2, price: 220, rent: 90, sites: ['夜航港', '听潮屋', '暗礁湾'] },
    { name: '赤霞', level: 3, price: 280, rent: 120, sites: ['落日塔', '余晖殿', '暮云楼'] }
  ];
  const events = { start: '起点', chance: '幻想', task: '真心', rest: '休息', focus: '焦点' };
  const board = groups.flatMap((group, index) => {
    const corner = ['start', 'focus', 'task', 'focus'][index];
    const side = index % 2 ? 'rest' : 'task';
    const event = type => ({ type, name: events[type] });
    const site = name => ({ type: 'site', group: index, price: group.price, rent: group.rent, level: group.level, name });
    const [first, second, third] = group.sites.map(site);
    return [event(corner), first, event('chance'), second, event(side), third];
  });

  /**
   * @typedef {'lobby'|'consent'|'rolling'|'moving'|'resolving'|'card'|'freeze'|'finished'} Phase
   * @typedef {{level: number, disabled: string[]}} Limits
   * @typedef {{index: number, name: string, color: string, connected: boolean, ready: boolean,
   *   position: number, chips: number, points: number, focus: boolean, reviewed: boolean}} Player
   * @typedef {{phase: Phase, revision: number, freezeEpoch: number, host: number, locked: boolean,
   *   players: Player[], limits: Record<number, Limits>, owners: Record<number, number>, recent: string[],
   *   card: (typeof cards[number] & {recipient: number|null})|null, winner: number|null,
   *   currentPlayer: number, round: number, rounds: number, die: number, steps: number,
   *   notice: string, by?: number, paused?: Phase|'advance'}} State
   * @typedef {{action: string, revision: number, freezeEpoch: number, target?: number, site?: number,
   *   rounds?: number, adult?: boolean, voluntary?: boolean, name?: string, color?: string,
   *   level?: number, disabled?: string[]}} Move
   */

  /** @returns {State} */
  function createState() {
    return {
      phase: 'lobby', revision: 0, freezeEpoch: 0, host: 0, locked: false,
      players: [], limits: {}, owners: {}, recent: [], card: null, winner: null,
      currentPlayer: -1, round: 1, rounds: 20, die: 0, steps: 0, notice: ''
    };
  }

  function addSeat(state, index) {
    const color = colors.find(c => !state.players.some(p => p.color === c));
    state.players.push({
      index, name: '玩家' + (index + 1), color, connected: true, ready: false,
      position: 0, chips: 1000, points: 0, focus: false, reviewed: false
    });
    state.players.sort((a, b) => a.index - b.index);
    state.phase = state.players.length >= 2 ? 'consent' : 'lobby';
    state.revision++;
  }

  function player(state, index = state.currentPlayer) {
    return state.players.find(p => p.index === index);
  }

  function playerView(state, index) {
    const { limits, recent, card, paused, ...view } = state;
    if (state.phase === 'freeze') {
      return { phase: state.phase, revision: state.revision, host: state.host, by: state.by };
    }
    if (index === state.currentPlayer && state.phase === 'card') view.card = card;
    if (limits[index]) view.mine = limits[index];
    return view;
  }

  function properties(state, index) {
    return board.flatMap((tile, i) => state.owners[i] === index ? [i] : []);
  }

  function completeSet(state, owner, group) {
    return properties(state, owner).filter(i => board[i].group === group).length === 3;
  }

  function rent(state) {
    const pos = player(state).position;
    const tile = board[pos];
    return tile.rent * (completeSet(state, state.owners[pos], tile.group) ? 2 : 1);
  }

  function assign(state, pos, owner) {
    state.owners[pos] = owner.index;
    if (completeSet(state, owner.index, board[pos].group)) {
      owner.points += 30;
      state.notice = owner.name + ' 集齐色组，心动 +30，租金翻倍';
    }
  }

  function ranking(state) {
    const titles = ['夜幕领航者', '星河收藏家', '月光旅人', '微光诗人'];
    return state.players.map(p => {
      const sites = properties(state, p.index);
      const value = sites.reduce((sum, i) => sum + board[i].price, 0);
      return { ...p, sites, value, score: p.points + Math.floor(p.chips / 10) + value };
    }).sort((a, b) => b.score - a.score).map((p, i) => ({ ...p, title: titles[i] }));
  }

  function finish(state) {
    state.phase = 'finished';
    state.card = null;
    state.currentPlayer = -1;
    state.winner = ranking(state)[0]?.index ?? -1;
  }

  function nextTurn(state) {
    state.card = null;
    state.steps = 0;
    state.die = 0;
    state.phase = 'rolling';
    // A full table of focused players may each sit out once.
    while (true) {
      let next = state.players.find(p => p.index > state.currentPlayer);
      if (!next) {
        if (state.round >= state.rounds) return finish(state);
        state.round++;
        next = state.players[0];
      }
      state.currentPlayer = next.index;
      if (!next.focus) return;
      next.focus = false;
      state.notice = next.name + ' 在焦点席休息一轮';
    }
  }

  function removeSeat(state, index) {
    // The result belongs to all players who finished, even after they leave.
    if (state.phase === 'finished') return;
    state.players = state.players.filter(p => p.index !== index);
    delete state.limits[index];
    for (const i of properties(state, index)) delete state.owners[i];
    state.revision++;
    const phase = state.phase === 'freeze' ? state.paused : state.phase;
    if (['lobby', 'consent'].includes(phase)) {
      const lobby = state.players.length < 2 ? 'lobby' : 'consent';
      if (state.phase === 'freeze') state.paused = lobby;
      else state.phase = lobby;
    } else if (state.players.length < 2) {
      finish(state);
    } else if (state.currentPlayer === index || state.card?.recipient === index) {
      if (state.phase === 'freeze') state.paused = 'advance';
      else nextTurn(state);
    }
  }

  function draw(state, categories, maxLevel, random, matchLevel = false) {
    const limits = Object.values(state.limits);
    const cap = Math.min(maxLevel, ...limits.map(l => l.level));
    const banned = new Set(limits.flatMap(l => l.disabled));
    const eligible = cards.filter(c => categories.includes(c.category) && c.level <= cap &&
      !c.tags.some(tag => banned.has(tag)) && c.id !== state.card?.id);
    const atLevel = eligible.filter(c => c.level === cap);
    const allowed = matchLevel && atLevel.length ? atLevel : eligible;
    // For a sparse pool, reuse the least recent eligible card first.
    let pool = allowed.filter(c => !state.recent.includes(c.id));
    if (!pool.length) {
      const oldest = state.recent.find(id => allowed.some(c => c.id === id));
      pool = allowed.filter(c => c.id === oldest);
    }
    if (!pool.length) return nextTurn(state);
    const card = pool[random(pool.length)];
    const others = state.players.filter(p => p.index !== state.currentPlayer);
    const partner = others.find(p => p.index > state.currentPlayer) || others[0];
    const recipient = card.target === 'partner' ? partner.index :
      card.target === 'other' ? others[random(others.length)].index : null;
    state.card = { ...card, recipient };
    state.recent = [...state.recent.filter(id => id !== card.id), card.id].slice(-10);
    state.phase = 'card';
  }

  // Only the local or server clock calls this. No network move accepts a step or die.
  /**
   * @param {State} state
   * @param {(count: number) => number} random
   */
  function step(state, random) {
    if (state.phase !== 'moving') return state;
    const next = structuredClone(state);
    next.revision++;
    const p = player(next);
    p.position = (p.position + 1) % board.length;
    if (!p.position) {
      p.chips += 200;
      next.notice = p.name + ' 经过起点 +200';
    }
    if (--next.steps) return next;
    const tile = board[p.position];
    next.phase = 'resolving';
    if (tile.type === 'chance') draw(next, ['fantasy', 'roleplay', 'reward_penalty'], 3, random);
    if (tile.type === 'task') draw(next, ['truth', 'task'], 3, random);
    if (tile.type === 'focus') {
      p.focus = true;
      p.reviewed = false;
      next.notice = p.name + ' 入座焦点席，下次停走，可点评一次';
      nextTurn(next);
    }
    if (tile.type === 'start' || next.owners[p.position] === p.index) nextTurn(next);
    return next;
  }

  function validLimits(move) {
    return [1, 2, 3].includes(move.level) && Array.isArray(move.disabled) &&
      move.disabled.length <= tags.length && move.disabled.every(tag => tags.includes(tag));
  }

  function resolve(state, p, move, random) {
    const tile = board[p.position];
    const owner = player(state, state.owners[p.position] ?? -1);
    const { action } = move;
    if (tile.type === 'rest') {
      if (action === 'recover') p.chips += 100;
      else if (action === 'adjust' && validLimits(move)) {
        state.limits[p.index] = { level: move.level, disabled: move.disabled };
      } else return false;
    } else if (tile.type !== 'site') return false;
    else if (!owner) {
      if (action === 'buy' && p.chips >= tile.price) {
        p.chips -= tile.price;
        assign(state, p.position, p);
      } else if (action !== 'pass') return false;
    } else {
      const cost = rent(state);
      if (action === 'interact' || (action === 'gentle' && p.chips < cost)) {
        draw(state, ['flirt', 'roleplay', 'fantasy'], action === 'gentle' ? 1 : tile.level, random, true);
        return true;
      }
      if (action === 'pay' && p.chips >= cost) {
        p.chips -= cost;
        owner.chips += cost;
      } else if (action === 'cede' && p.chips < cost && properties(state, p.index).includes(move.site)) {
        assign(state, move.site, owner);
      } else return false;
    }
    nextTurn(state);
    return true;
  }

  function apply(state, p, move, random) {
    const { action } = move;
    const host = state.host === p.index;
    const lobby = ['lobby', 'consent'].includes(state.phase);
    if (state.phase === 'finished') return false;
    if (state.phase === 'freeze') {
      if (action === 'end') finish(state);
      else if (action === 'resume' && (host || p.index === state.by)) {
        if (state.paused === 'advance') nextTurn(state);
        else state.phase = state.paused;
      } else return false;
      delete state.paused;
      delete state.by;
    } else if (action === 'freeze') {
      state.paused = state.phase;
      state.phase = 'freeze';
      state.by = p.index;
      state.freezeEpoch++;
    } else if (host && ['kick', 'transfer'].includes(action)) {
      const target = state.players.find(other => other.index === move.target && other !== p);
      if (!target) return false;
      if (action === 'kick') removeSeat(state, target.index);
      else if (target.connected) state.host = target.index;
      else return false;
    } else if (lobby) {
      if (action === 'consent' && !p.ready && move.adult === true && move.voluntary === true && validLimits(move)) {
        const name = typeof move.name === 'string' && move.name.trim();
        if (!name || name.length > 12 || !colors.includes(move.color)) return false;
        const other = state.players.find(q => q !== p && q.color === move.color);
        if (other?.ready) return false;
        if (other) other.color = p.color;
        Object.assign(p, { name, color: move.color, ready: true });
        state.limits[p.index] = { level: move.level, disabled: move.disabled };
      } else if (host && action === 'lock') state.locked = !state.locked;
      else if (host && action === 'start' && rounds.includes(move.rounds) && state.phase === 'consent' &&
          state.players.every(q => q.ready && q.connected)) {
        state.rounds = move.rounds;
        state.locked = true;
        nextTurn(state);
      } else return false;
    } else if (state.phase === 'card' && action === 'review' && p.focus && !p.reviewed && p.index !== state.currentPlayer) {
      p.reviewed = true;
      p.chips += 50;
    } else if (p.index !== state.currentPlayer) return false;
    else if (state.phase === 'rolling' && action === 'roll') {
      state.die = random(6) + 1;
      state.steps = state.die;
      state.notice = p.name + ' 掷出 ' + state.die;
      state.phase = 'moving';
    } else if (state.phase === 'resolving') return resolve(state, p, move, random);
    else if (state.phase === 'card') {
      if (action === 'lower') {
        draw(state, ['task', 'truth', 'flirt'], Math.max(1, state.card.level - 1), random);
      } else if (action === 'complete' || action === 'skip') {
        if (action === 'complete') {
          p.points += state.card.points;
          p.chips += state.card.chips;
        }
        nextTurn(state);
      } else return false;
    } else return false;
    return true;
  }

  const payloads = new Map([
    ['consent', ['name', 'color', 'level', 'disabled', 'adult', 'voluntary']],
    ['adjust', ['level', 'disabled']], ['start', ['rounds']],
    ['kick', ['target']], ['transfer', ['target']], ['cede', ['site']]
  ]);

  /**
   * @param {State} state
   * @param {number} index
   * @param {Move} move
   * @param {(count: number) => number} random
   * @returns {State|null}
   */
  function handleMove(state, index, move, random) {
    if (!move || typeof move.action !== 'string') return null;
    const fields = ['action', 'revision', 'freezeEpoch', ...(payloads.get(move.action) || [])];
    if (Object.keys(move).some(key => !fields.includes(key))) return null;
    // A separate Freeze sequence survives concurrent movement ticks.
    if (move.action === 'freeze') {
      if (move.freezeEpoch !== state.freezeEpoch) return null;
    } else if (move.revision !== state.revision) return null;
    const next = structuredClone(state);
    const actor = player(next, index);
    if (!actor?.connected || !apply(next, actor, move, random)) return null;
    next.revision = state.revision + 1;
    return next;
  }

  return { createState, addSeat, removeSeat, playerView, handleMove, step, board, groups,
    colors, switches, tags, rounds, player, rent, properties, ranking };
})();
if (typeof module === 'object') module.exports = CoupleMono;
