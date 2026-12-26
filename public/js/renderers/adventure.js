(() => {
  const local = document.getElementById('adLocal');
  const labels = {
    start: '起', normal: '普通', task: '任务', cross: '交汇',
    forward: '前进 2', back: '后退 2', rest: '休息一轮', finish: '终点'
  };
  const levels = { light: '轻松', medium: '进阶', heavy: '挑战' };
  const outcomes = { complete: '已完成', skip: '已跳过', limit: '上限下调', leave: '玩家离开' };
  const notice = '<small>18+ · 互动前先征得同意，随时可跳过或暂停。</small>';
  const guide = '<small>沿本色向下走 ↓ 横条共享，交汇同格抽双人任务。超出终点反弹。</small>';
  let root = local;
  let state, deck, cap, me;
  let frozen = false;
  let nextClick = 0;

  function name(i) {
    if (local) return (i + 1) + ' 号玩家';
    const text = window.getPlayerName(i);
    return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }

  function piece(i) {
    return `<b class="ad-piece ad-lane-${i}" aria-label="${i + 1} 号棋子">${i + 1}</b>`;
  }

  function board() {
    const nodes = Adventure.board.flat().map(node => {
      const pieces = state.players.map((p, i) =>
        !p.left && Adventure.routes[i][p.step].id === node.id ? piece(i) : '').join('');
      const lane = node.lane === null ? 'ad-shared' : 'ad-lane-' + node.lane;
      return `<div class="ad-cell ${lane} ad-${node.type}">
        <span>${node.id} ${labels[node.type]}</span>${pieces}</div>`;
    });
    return '<div class="ad-board" role="group" aria-label="24 格冒险棋盘">' + nodes.join('') + '</div>';
  }

  function controls() {
    const { winner, currentPlayer, task, finale } = state;
    if (winner !== null) {
      const ending = finale ? `<p>赢家选择下一款游戏</p>
        <div class="ad-card">自愿谢幕 · ${name(finale.actor)} 与 ${name(finale.partner)}
        <p>${finale.text}</p>可直接跳过</div>` : '';
      return ending + '<button class="ps-primary" data-again>再来一局</button>';
    }
    if (!task) {
      return me === currentPlayer ? '<button class="ps-primary" data-action="roll">掷骰</button>' : '等待对方掷骰';
    }
    const actor = me === task.actor;
    return `<div class="ad-card">${levels[task.tier]} · ${name(task.actor)} 与 ${name(task.partner)}
      <p>${task.text}</p></div>
      ${actor ? '<button class="ps-primary" data-action="complete">完成</button><button data-action="redraw">换题</button>' : ''}
      ${actor || me === task.partner ? '<button data-action="skip">跳过</button>' : '等待双方确认'}`;
  }

  function lastRoll() {
    const { last, players } = state;
    if (!last) return '';
    const landing = Adventure.board.flat().find(node => node.id === last.landing);
    const end = Adventure.routes[last.actor][players[last.actor].step];
    const extra = landing === end ? '' : ' → ' + end.id + ' ' + labels[end.type];
    const skipped = last.skipped.map(i => ' · ' + name(i) + ' 休息').join('');
    return `<p>${name(last.actor)} 掷出 <strong>${last.die}</strong> 点 · ${landing.id} ${labels[landing.type]}${extra}${skipped}</p>`;
  }

  function draw() {
    const { currentPlayer, winner, log, revision } = state;
    const title = winner === null ? '轮到 ' + name(currentPlayer) :
      winner === -1 ? '人数不足，本局结束' : name(winner) + ' 获胜';
    const seats = state.players.map((p, i) => {
      const status = p.left ? '离开' : '格 ' + Adventure.routes[i][p.step].id + (p.rest ? ' · 待休息' : '');
      return `<div class="${i === currentPlayer ? 'ps-active' : ''}">${piece(i)} ${name(i)} · ${status}${local ? " · 跳过 " + p.skips : ""}</div>`;
    });
    const history = log.slice().reverse().map(item =>
      `<p>格 ${item.cell} · ${name(item.actor)} × ${name(item.partner)} · ${outcomes[item.outcome]}</p>`);
    root.innerHTML = `<section class="ps-panel ad-panel">
      <div aria-live="polite"><h2>${title}</h2>${lastRoll()}${controls()}</div>
      <div class="ps-scores">${seats.join('')}</div>
      ${guide}${board()}${notice}
      ${history.length ? '<details><summary>近期任务记录</summary>' + history.join('') + '</details>' : ''}
      </section>`;
    for (const button of root.querySelectorAll('[data-action]')) {
      button.onclick = () => {
        if (frozen || revision !== state.revision || performance.now() < nextClick) return;
        // A skipped seat can give the same player another roll immediately.
        nextClick = performance.now() + 350;
        const move = { action: button.dataset.action, revision };
        if (!local) return window.makeGameMove(move);
        if (Adventure.handleMove(move, state, me, deck, cap)) return;
        if (state.winner === null && state.currentPlayer !== me) handoff();
        else draw();
      };
    }
    const again = root.querySelector('[data-again]');
    if (again) again.onclick = local ? setup : window.doRestart;
    root.querySelector('.ad-panel').inert = frozen;
  }

  function handoff() {
    me = state.currentPlayer;
    root.innerHTML = `<section class="ps-panel ad-panel">${lastRoll()}
      <h2>请传给 ${piece(me)} ${name(me)}</h2>
      <button class="ps-primary">已接手，查看棋盘</button></section>`;
    root.querySelector('button').onclick = draw;
  }

  function setup() {
    document.getElementById('adFreeze').hidden = true;
    root.innerHTML = `<section class="ps-panel"><h1>冒险棋</h1>
      <img class="ps-cover" src="/assets/party/adventure.webp" alt="">
      ${guide}<p>任务格与下一位搭档，休息格跳过下一回合。最先停在终点获胜。</p>
      <label>同屏人数 <select id="adCount"><option>2</option><option>3</option><option>4</option></select></label>
      <label>共同上限 <select id="adCap"><option value="light">轻松</option>
        <option value="medium">进阶</option><option value="heavy">挑战</option></select></label>
      ${notice}<button class="ps-primary">开始游戏</button></section>`;
    root.querySelector('button').onclick = () => {
      cap = root.querySelector('#adCap').value;
      state = Adventure.createState();
      Adventure.initGame(state, Number(root.querySelector('#adCount').value));
      document.getElementById('adFreeze').hidden = false;
      me = state.currentPlayer;
      draw();
    };
  }

  async function load() {
    try {
      const response = await fetch('/partywheel.json');
      deck = await response.json();
      setup();
    } catch {
      root.innerHTML = '<button>任务加载失败，重试</button>';
      root.querySelector('button').onclick = load;
    }
  }

  if (local) {
    bindPartyFreeze(document.getElementById('adFreeze'), document.getElementById('psPaused'),
      value => { frozen = value; });
    load();
  } else {
    window.gameRenderers = window.gameRenderers || new Map();
    window.gameRenderers.set('adventure', {
      render(next, container, index) {
        root = container;
        state = next;
        me = index;
        frozen = !!window.roomCommon?.frozen;
        draw();
      },
      onSafety(common) {
        frozen = common.frozen;
        if (root && state) draw();
      },
      onReturnToLobby() { root = state = null; }
    });
  }
})();
