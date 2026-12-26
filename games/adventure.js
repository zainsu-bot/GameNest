const rules = require('../public/js/adventure');
const deck = require('../public/partywheel.json');
const { randomInt } = require('node:crypto');

exports.name = 'adventure';
exports.minPlayers = 2;
exports.maxPlayers = 4;
exports.createState = rules.createState;
// Separate revision ranges prevent replaying an opening roll after a restart.
exports.initGame = (state, count) => rules.initGame(state, count, randomInt(2 ** 46));
exports.handleMove = (move, state, seat, cap = 'light') =>
  rules.handleMove(move, state, seat, deck, cap);
exports.limit = rules.limit;
exports.onPlayerLeft = rules.leave;
exports.getCurrentActor = state => state.currentPlayer;
exports.getPendingActors = state => state.winner !== null ? [] :
  state.task ? [state.currentPlayer, state.task.partner] : [state.currentPlayer];
