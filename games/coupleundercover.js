module.exports = {
  name: 'coupleundercover',
  minPlayers: 3,
  maxPlayers: 6,
  createState: () => ({ winner: null }),
  ...require('../public/js/coupleundercover')
};
