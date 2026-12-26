const dice = require('../../public/js/lovedice');
const crown = require('../../public/js/crown');
const maid = require('../../public/js/ghostcard');
const undercover = require('../coupleundercover');
const autoRoles = { lovedice: dice.roles, ghostcard: maid.roles, couplebomb: maid.roles, couplequiz: maid.roles, crown: crown.roles };
const ROLE_PRESETS = require('../../public/js/party-roles');
const tiers = ['light', 'medium', 'heavy'];
const caps = { red: 'light', yellow: 'medium', green: 'heavy' };
const countPresets = { 2: '2p_pair', 3: '3p_hwb', 4: '4p_swap', many: 'many' };

function create() {
  return { preset: '3p_hwb', intensity: 'medium', started: false, frozenBy: null };
}

function roleFor(preset, index) {
  if (preset === '2p_pair' && index < 2) preset = '3p_hwb';
  const [roleId, label] = Object.entries(ROLE_PRESETS[preset] || {})[index] || ['guest', '玩家' + (index + 1)];
  return { roleId, label };
}

function seats(room) {
  return [...room.players.values()].filter(p => !p.spectator).sort((a, b) => a.index - b.index);
}

function effectiveCap(room) {
  const levels = seats(room).map(p => tiers.indexOf(caps[p.calibration] || 'heavy'));
  if (room.common.started) levels.push(tiers.indexOf(room.common.effectiveCap));
  return tiers[Math.min(tiers.indexOf(room.common.intensity), ...levels)];
}

function start(room, count) {
  const c = room.common;
  if (!c.manual) c.preset = countPresets[count] || 'many';
  c.effectiveCap = effectiveCap(room);
  c.started = true;
}

// Keep private choices on the seat object retained by resume and swap.
function publicSnapshot(room, player) {
  const { preset, intensity, started, frozenBy, frozenAt } = room.common;
  const players = seats(room);
  const assignRoles = autoRoles[room.game];
  const count = room.common.target || Math.max(2, players.length);
  const roles = assignRoles && (room.state?.roles || assignRoles(count));
  const undercoverRoles = room.game === 'coupleundercover' &&
    (room.state?.roles || undercover.roles(Math.max(3, players.length)));
  const limit = effectiveCap(room);
  const boundary = players.some(p => caps[p.calibration] === limit);
  return {
    preset, intensity, started, effectiveCap: limit,
    ...(room.game === 'couplequiz' && { quizTotal: room.common.quizTotal || 10 }),
    ...(room.game === 'coupleundercover' && { undercoverSettings: room.common.undercoverSettings || { undercover: 1, blank: false } }),
    count: assignRoles ? String(roles.length) : preset === 'many' ? 'many' : preset[0],
    ...(assignRoles && { autoCount: !room.common.target }),
    // Report the limiting category without attaching a calibration to any seat.
    capSource: limit === intensity ? 'room' : boundary ? 'boundary' : 'locked',
    host: !!player && room.players.get(room.hostWS) === player,
    frozen: !!frozenBy, frozenBy: frozenBy?.index ?? null, mine: !!frozenBy && frozenBy === player,
    hostWait: frozenBy ? Math.max(0, frozenAt + 30000 - Date.now()) : 0,
    calibration: player?.calibration || null,
    readySeats: player?.calibration ? [player.index] : [],
    seats: players.map((p, position) => {
      const seat = started ? p.index : position;
      const role = undercoverRoles
        ? { roleId: 'seat' + seat, label: undercoverRoles[seat] }
        : roles ? { roleId: 'seat' + seat, label: roles[seat] } : roleFor(preset, p.index);
      return { index: p.index, nickname: p.name, skipCount: p.skipCount || 0, ...role };
    }),
  };
}

function update(room, ws, type, data = {}, now = Date.now()) {
  const c = room.common;
  const p = room.players.get(ws);
  if (!p || (p.spectator && !(ws === room.hostWS && type === 'common:unfreeze'))) return 'ERR_PLAYER_ONLY';
  switch (type) {
    case 'common:undercover_settings':
      if (room.game !== 'coupleundercover') return 'ERR_COMMON_ACTION';
      if (ws !== room.hostWS) return 'ERR_HOST_ONLY';
      if (c.started) return 'ERR_PRESET_LOCKED';
      if (![1, 2].includes(data.undercover) || typeof data.blank !== 'boolean') return 'ERR_COUNT';
      c.undercoverSettings = { undercover: data.undercover, blank: data.blank };
      break;
    case 'common:quiz_total':
      if (ws !== room.hostWS) return 'ERR_HOST_ONLY';
      if (c.started) return 'ERR_PRESET_LOCKED';
      if (room.game !== 'couplequiz' || ![5, 10, 15].includes(data.total)) return 'ERR_COUNT';
      c.quizTotal = data.total;
      break;
    case 'common:set_count':
      if (room.game === 'coupleundercover') return 'ERR_COUNT';
      if (ws !== room.hostWS) return 'ERR_HOST_ONLY';
      if (c.started) return 'ERR_PRESET_LOCKED';
      if (autoRoles[room.game] && room.game !== 'crown' && data.count === 'auto') {
        delete c.target;
        room.maxPlayers = 4;
        break;
      }
      if (typeof data.count !== 'string' || !Object.hasOwn(countPresets, data.count)) return 'ERR_COUNT';
      if (['peachslots', 'posedice', 'lovedice', 'ghostcard', 'couplebomb', 'couplequiz', 'crown', 'partywheel'].includes(room.game) && data.count === 'many') return 'ERR_COUNT';
      if (autoRoles[room.game]) {
        if (Number(data.count) < room.players.size) return 'ERR_COUNT';
        c.target = room.maxPlayers = Number(data.count);
      }
      c.preset = countPresets[data.count];
      c.manual = false;
      break;
    case 'common:set_preset':
      if (room.game === 'coupleundercover') return 'ERR_PRESET';
      if (autoRoles[room.game]) return 'ERR_PRESET';
      if (ws !== room.hostWS) return 'ERR_HOST_ONLY';
      if (c.started) return 'ERR_PRESET_LOCKED';
      if (typeof data.preset !== 'string' || !Object.hasOwn(ROLE_PRESETS, data.preset)) return 'ERR_PRESET';
      c.preset = data.preset;
      c.manual = true;
      break;
    case 'common:set_intensity':
      if (!tiers.includes(data.intensity)) return 'ERR_INTENSITY';
      if (c.started && tiers.indexOf(data.intensity) > tiers.indexOf(c.intensity)) return 'ERR_CAP_LOCKED';
      c.intensity = data.intensity;
      break;
    case 'common:calibration':
      if (typeof data.color !== 'string' || !Object.hasOwn(caps, data.color)) return 'ERR_COLOR';
      p.calibration = data.color;
      if (c.started) c.effectiveCap = effectiveCap(room);
      break;
    case 'common:freeze':
      if (!c.frozenBy) {
        c.frozenBy = p;
        c.frozenAt = now;
      }
      break;
    case 'common:unfreeze':
      if (c.frozenBy !== p && (ws !== room.hostWS || now - c.frozenAt < 30000)) return 'ERR_FREEZE_OWNER';
      c.frozenBy = null;
      break;
    case 'common:skip':
      if (c.frozenBy) return 'ERR_ROOM_FROZEN';
      p.skipCount = (p.skipCount || 0) + 1;
      break;
    case 'common:set_nickname': {
      if (typeof data.nickname !== 'string') return 'ERR_NICKNAME';
      const clean = data.nickname.replace(/[<>&"'`\u0000-\u001f\u007f]/g, '').trim();
      if (!clean) return 'ERR_NICKNAME';
      p.name = Array.from(clean).slice(0, 12).join('');
      break;
    }
    default: return 'ERR_COMMON_ACTION';
  }
}

module.exports = { ROLE_PRESETS, create, roleFor, effectiveCap, start, publicSnapshot, update };
