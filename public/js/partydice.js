// The room server and pass-and-play use the same five-dice rules.
const PartyDice = (() => {
  const tiers = ['light', 'medium', 'heavy'];
  const decks = [
    [
      '给这五颗骰子起一个乐队名。',
      '用一句天气预报形容此刻的心情。',
      '替点数最小的骰子说一句获奖感言。',
      '用手指在空中画出下一轮想摇到的总分。',
      '给下一位玩家送一句押韵的祝福。',
      '用三种语气说一遍「下次一定」。',
    ],
    [
      '用十秒钟把骰盅推销成一件厨房神器。',
      '不说数字，用动作演出刚才的总分。',
      '模仿体育解说员，回放这一轮的最后一次摇骰。',
      '用两句顺口溜夸一夸本轮的对手。',
      '用机器人语气向骰子下达三条新指令。',
      '选两颗骰子，演出它们第一次见面的对话。',
    ],
    [
      '扮演法官和证人，演一段二十秒的骰子失踪案庭审。',
      '现场编唱四句小调，每句都以不同的点数开头。',
      '请大家给出三个名词，把它们编成一段半分钟的冒险故事。',
      '用默剧演出从稳操胜券到落败的全过程，让大家配音。',
      '以落败的骰子为主角，即兴讲一个有两次反转的小故事。',
      '用三种不同角色的口吻，在半分钟内表演一段骰王大赛预告。',
    ],
  ];

  function createState() {
    return {
      phase: 'waiting', round: 0, revision: 0, currentPlayer: -1, winner: null,
      rolls: [], losers: [], tasks: [], minTier: 0, maxTier: 1,
    };
  }

  function initGame(state, count) {
    if (![2, 3, 4].includes(count)) throw new RangeError('Expected 2–4 seats');
    state.phase = 'rolling';
    state.round++;
    state.rolls = Array(count).fill(null);
    state.tasks = Array(count).fill(null);
    state.losers = [];
    state.currentPlayer = 0;
  }

  function setTaskRange(state, floor, cap) {
    state.maxTier = tiers.indexOf(cap);
    state.minTier = Math.min(state.maxTier, tiers.indexOf(floor));
    state.tasks.forEach((task, seat) => {
      if (task && task.tier > state.maxTier) state.tasks[seat] = null;
    });
  }

  function roll(state, seat, random) {
    const faces = Array.from({ length: 5 }, () => 1 + Math.floor(random() * 6));
    state.rolls[seat] = { faces, total: faces.reduce((sum, face) => sum + face, 0) };
    if (++state.currentPlayer < state.rolls.length) return;
    const lowest = Math.min(...state.rolls.map(hand => hand.total));
    state.rolls.forEach((hand, index) => {
      if (hand.total === lowest) state.losers.push(index);
    });
    state.phase = 'task';
    state.currentPlayer = state.losers[0];
  }

  function handleMove(move, state, seat, random = Math.random) {
    if (!Number.isInteger(seat) || seat < 0 || seat >= state.rolls.length) return 'g_not_your_turn';
    if (move?.revision !== state.revision) return 'g_invalid_action';
    if (state.phase === 'round_end') {
      if (move.action !== 'next') return 'g_invalid_action';
      initGame(state, state.rolls.length);
    } else if (seat !== state.currentPlayer) {
      return 'g_not_your_turn';
    } else if (state.phase === 'rolling' && move.action === 'roll') {
      roll(state, seat, random);
    } else if (state.phase === 'task' && ['draw', 'skip'].includes(move.action)) {
      if (move.action === 'draw') {
        const tier = state.minTier + Math.floor(random() * (state.maxTier - state.minTier + 1));
        const deck = decks[tier];
        state.tasks[seat] = { tier, text: deck[Math.floor(random() * deck.length)] };
      }
      state.currentPlayer = state.losers[state.losers.indexOf(seat) + 1] ?? -1;
      if (state.currentPlayer === -1) state.phase = 'round_end';
    } else {
      return 'g_invalid_action';
    }
    state.revision++;
    return null;
  }

  function botMove(state) {
    return { action: state.phase === 'rolling' ? 'roll' : 'draw', revision: state.revision };
  }

  return { createState, initGame, setTaskRange, handleMove, botMove, tiers };
})();

if (typeof module === 'object') module.exports = PartyDice;
