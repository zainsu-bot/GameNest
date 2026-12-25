const { botMove } = require('../public/js/partydice');

exports.name = 'partydice';
exports.createBot = () => ({ getMove: botMove });
