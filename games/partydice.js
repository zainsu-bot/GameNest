const rules = require('../public/js/partydice');

exports.name = 'partydice';
exports.minPlayers = 2;
exports.maxPlayers = 4;
exports.createState = rules.createState;
exports.initGame = rules.initGame;
exports.handleMove = rules.handleMove;
exports.setTaskRange = rules.setTaskRange;
exports.getPendingActors = state => state.currentPlayer < 0 ? [] : [state.currentPlayer];
