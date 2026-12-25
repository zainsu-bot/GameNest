(() => {
  const el = id => document.getElementById(id);
  const local = el('fiveLocal');
  const common = { frozenBy: null };
  const controller = {};
  const levels = ['轻松', '进阶', '挑战'];
  const dots = [[], [5], [3, 7], [3, 5, 7], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]];
  let root = local;
  let state, me, names, timer;

  function name(seat) {
    if (local) return names[seat];
    const role = window.roomCommon?.seats.find(p => p.index === seat);
    const text = role ? role.nickname + ' · ' + role.label : window.getPlayerName(seat);
    return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }

  function die(face) {
    const pips = dots[face].map(n =>
      `<i style="grid-area:${Math.ceil(n / 3)}/${(n - 1) % 3 + 1}"></i>`).join('');
    return `<span class="five-die" data-face="${face}" aria-label="${face} 点">${pips}</span>`;
  }

  function row(hand, seat) {
    const task = state.tasks[seat];
    const lost = state.losers.includes(seat);
    return `<div class="five-row ${state.currentPlayer === seat ? 'five-active' : ''}">
      <div><b>${name(seat)}</b>${lost ? ' · 最低分' : ''}</div>
      <div class="five-score">
        ${hand ? hand.faces.map(die).join('') + '<strong>' + hand.total + ' 点</strong>' : '<small>等待摇骰</small>'}
      </div>
      ${task ? `<div class="five-task">${levels[task.tier]} · ${task.text}</div>` : ''}
    </div>`;
  }

  function controls() {
    const seat = state.currentPlayer;
    if (state.phase === 'round_end') {
      if (!local && me < 0) return '';
      return '<button class="ps-primary" data-action="next">再摇一轮</button>' +
        (local ? '<button id="reset">重新设置</button>' : '');
    }
    const active = local ? seat < Number(el('humans').value) : seat === me;
    if (!active) return '等待 ' + name(seat) + (state.phase === 'rolling' ? ' 摇骰' : ' 选择任务');
    if (state.phase === 'rolling') return '<button class="ps-primary" data-action="roll">摇 5 颗骰子</button>';
    return '<button class="ps-primary" data-action="draw">抽一张任务</button><button data-action="skip">跳过</button>';
  }

  function move(request) {
    if (!local) {
      if (!window.roomCommon?.frozen) window.makeGameMove(request);
      return;
    }
    if (common.frozenBy) return;
    const seat = state.phase === 'round_end' ? 0 : state.currentPlayer;
    if (!PartyDice.handleMove(request, state, seat)) draw();
  }

  function draw() {
    const revision = state.revision;
    root.innerHTML = `<section class="ps-panel five-table">
      <small>大话骰 · 第 ${state.round} 轮</small>
      <h2>${state.phase === 'round_end' ? '本轮结束' : '轮到 ' + name(state.currentPlayer)}</h2>
      ${state.rolls.map(row).join('')}
      <div class="five-controls">${controls()}</div>
      <small>总点数最低者可抽任务或跳过 · 并列时依次选择</small>
    </section>`;
    root.querySelectorAll('[data-action]').forEach(button => {
      button.onclick = () => move({ action: button.dataset.action, revision });
    });
    if (!local) return;
    clearTimeout(timer);
    if (state.currentPlayer >= Number(el('humans').value)) {
      timer = setTimeout(() => move(PartyDice.botMove(state)), 1000);
    }
    if (el('reset')) el('reset').onclick = () => {
      root.replaceChildren();
      el('pause').hidden = true;
      el('setup').hidden = false;
    };
  }

  function setup() {
    const count = el('count');
    const humans = el('humans');
    const floor = el('floor');
    const cap = el('cap');
    function assignSeats() {
      const size = Number(count.value);
      humans.value = Math.min(size, Number(humans.value));
      for (const option of humans.options) option.disabled = Number(option.value) > size;
      const roles = Object.values(ROLE_PRESETS[size === 4 ? '4p_swap' : '3p_hwb']);
      names = roles.slice(0, size).map((role, i) => i < Number(humans.value) ? role : role + '（电脑）');
      el('seats').textContent = names.join(' · ');
    }
    count.onchange = humans.onchange = assignSeats;
    assignSeats();
    for (const label of levels) {
      floor.add(new Option(label));
      cap.add(new Option(label));
    }
    cap.selectedIndex = 1;
    floor.onchange = () => { cap.selectedIndex = Math.max(cap.selectedIndex, floor.selectedIndex); };
    cap.onchange = () => { floor.selectedIndex = Math.min(cap.selectedIndex, floor.selectedIndex); };
    el('setup').onsubmit = event => {
      event.preventDefault();
      assignSeats();
      state = PartyDice.createState();
      PartyDice.initGame(state, names.length);
      PartyDice.setTaskRange(state, PartyDice.tiers[floor.selectedIndex], PartyDice.tiers[cap.selectedIndex]);
      el('setup').hidden = true;
      el('pause').hidden = false;
      draw();
    };
    el('pause').onclick = () => {
      updateFreeze(common, controller, true, 'common:freeze');
      clearTimeout(timer);
      el('fivePaused').showModal();
    };
    el('fivePaused').oncancel = event => event.preventDefault();
    el('resume').onclick = () => {
      updateFreeze(common, controller, true, 'common:unfreeze');
      el('fivePaused').close();
      draw();
    };
  }

  if (local) setup();
  else {
    window.gameRenderers = window.gameRenderers || new Map();
    window.gameRenderers.set('partydice', {
      render(next, container, index) {
        state = next;
        root = container;
        me = index;
        draw();
      },
      onReturnToLobby() { root = state = null; },
    });
  }
})();
