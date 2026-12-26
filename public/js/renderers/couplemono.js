(() => {
  const game = CoupleMono;
  const root = document.getElementById('board');
  const status = document.getElementById('status');
  const freeze = document.getElementById('freeze');
  const roomId = new URLSearchParams(location.search).get('room');
  const tokenKey = 'couplemono-' + roomId;
  const categories = {
    flirt: '调情', roleplay: '角色扮演', fantasy: '幻想', task: '任务', truth: '真心话', reward_penalty: '彩头'
  };
  let table, view, seat, socket, clock, pending;
  let revealed = false;
  let selectedRounds = 20;
  let draft = null;

  function escape(value) {
    return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
  }

  function random(count) {
    return Math.floor(Math.random() * count);
  }

  function button(action, title, disabled = false, target = '') {
    return `<button data-action="${action}" data-target="${target}" ${disabled ? 'disabled' : ''}>${title}</button>`;
  }

  function marker(p) {
    return `<b class="piece color${game.colors.indexOf(p.color)}">${p.index + 1}</b>`;
  }

  function roster() {
    const lobby = ['lobby', 'consent'].includes(view.phase);
    return view.players.map(p => {
      const controls = roomId && seat === view.host && seat !== p.index && view.phase !== 'moving';
      return `<div class="player ${p.index === view.currentPlayer ? 'active' : ''}">
        <span>${marker(p)} ${escape(p.name)}${seat === p.index && roomId ? ' · 我' : ''}
          ${view.host === p.index ? ' · 房主' : ''}${p.connected ? '' : ' · 重连中'}</span>
        <strong>${lobby ? (p.ready ? '已确认' : '待确认') :
          `${p.focus ? '焦点 · ' : ''}筹码 ${p.chips}　♥ ${p.points}　地 ${game.properties(view, p.index).length}`}</strong>
        ${controls ? `<details><summary>管理</summary>${button('transfer', '移交房主', !p.connected, p.index)}
          ${button('kick', '移出房间', false, p.index)}</details>` : ''}
      </div>`;
    }).join('');
  }

  function boundaries(p, setup) {
    const values = draft || view.mine || { level: 1, disabled: game.switches };
    const names = { 吃醋: '语言吃醋 / 嫉妒', 接触: '轻度肢体接触', 代入: '第三方 / 虚拟角色代入' };
    return `<section id="limits">
      ${setup ? `<h2>请 ${escape(p.name)} 本人设置</h2>
        <div class="row"><label>昵称 / 代称<input id="nickname" maxlength="12" value="${escape(values.name ?? p.name)}"></label>
        <label>棋子<select id="color">${game.colors.map(color => {
          const taken = view.players.some(q => q.index !== seat && q.ready && q.color === color);
          return `<option ${taken ? 'disabled' : color === (values.color || p.color) ? 'selected' : ''}>${color}</option>`;
        }).join('')}</select></label></div>` : '<h2>调整我的边界</h2>'}
      <label>个人强度上限<select id="level">${['破冰轻暧昧', '情绪升温', '高张力幻想'].map((title, i) =>
        `<option value="${i + 1}" ${values.level === i + 1 ? 'selected' : ''}>L${i + 1} · ${title}</option>`).join('')}</select></label>
      <p>仅勾选愿意接受的内容。未选标签全桌禁用，强度取全桌最低值。</p>
      ${game.tags.map(tag => `<label class="check"><input type="checkbox" data-tag="${tag}"
        ${values.disabled.includes(tag) ? '' : 'checked'}>${names[tag] || tag}</label>`).join('')}
      ${setup ? `<hr><label class="check"><input type="checkbox" id="adult" ${values.adult ? 'checked' : ''}>我已满 18 岁</label>
        <label class="check"><input type="checkbox" id="willing" ${values.voluntary ? 'checked' : ''}>我知情并自愿参与，可随时跳过或暂停</label>
        ${button('consent', '确认我的设置')}` : button('adjust', '保存并结束回合')}
    </section>`;
  }

  function readLimits() {
    return {
      name: root.querySelector('#nickname')?.value.trim(),
      color: root.querySelector('#color')?.value,
      adult: root.querySelector('#adult')?.checked,
      voluntary: root.querySelector('#willing')?.checked,
      level: +root.querySelector('#level').value,
      disabled: Array.from(root.querySelectorAll('[data-tag]:not(:checked)'), input => input.dataset.tag)
    };
  }

  function lobby() {
    const me = game.player(view, seat);
    const ready = view.players.length >= 2 && view.players.every(p => p.ready && p.connected);
    return `<section><h1>${roomId ? '房间 ' + escape(roomId) : '同屏传机'}</h1>
      ${roomId ? `<div class="row">${button('invite', '复制邀请链接')}
        ${seat === view.host ? button('lock', view.locked ? '解锁房间' : '锁定房间') : ''}</div>` : ''}
      <p>每人 1000 筹码，绕行起点 +200。同组集齐三处，心动 +30，租金翻倍。互动先征得同意。</p>
      ${roster()}</section>
      ${!me.ready ? boundaries(me, true) : ''}
      ${seat === view.host ? `<section><label>轮数<select id="rounds">${game.rounds.map(n =>
        `<option ${selectedRounds === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
        ${button('start', ready ? '开始本局' : '等待至少两人到齐并全员确认', !ready)}</section>` :
        me.ready ? '<p>等待房主开局</p>' : ''}`;
  }

  function tileAt(tile, i) {
    const row = i <= 6 ? 1 : i <= 12 ? i - 5 : i <= 18 ? 7 : 25 - i;
    const col = i <= 6 ? i + 1 : i <= 12 ? 7 : i <= 18 ? 19 - i : 1;
    const owner = game.player(view, view.owners[i] ?? -1);
    const here = view.players.filter(p => p.position === i);
    return `<div class="tile group${tile.group ?? ''} ${here.some(p => p.index === view.currentPlayer) ? 'lit' : ''}"
        style="grid-area:${row}/${col}">
      <span>${tile.name}</span>
      ${owner ? `<small>属 ${marker(owner)}</small>` : tile.price ? `<small>${tile.price}</small>` : ''}
      <div class="tokens">${here.map(marker).join('')}</div></div>`;
  }

  function resolve(p) {
    const tile = game.board[p.position];
    const owner = game.player(view, view.owners[p.position] ?? -1);
    if (tile.type === 'rest') {
      return button('recover', '休息 · 恢复 100 筹码') +
        `<details><summary>或调整个人标签</summary>${boundaries(p, false)}</details>`;
    }
    const title = `<h2>${game.groups[tile.group].name} · ${tile.name}</h2>`;
    if (!owner) return title + `<p>基础租金 ${tile.rent} · 互动上限 L${tile.level}</p>
      <div class="row">${button('buy', '购入 ' + tile.price, p.chips < tile.price)}${button('pass', '放弃')}</div>`;
    const cost = game.rent(view);
    return title + `<p>地主 · ${escape(owner.name)}</p>
      ${button('pay', '支付租金 ' + cost, p.chips < cost)}
      ${button('interact', '抽互动卡抵租 · 最高 L' + tile.level)}
      ${p.chips < cost ? button('gentle', '温和卡抵租 · L1') + game.properties(view, seat).map(i =>
        button('cede', '让渡' + game.board[i].name + '抵租', false, i)).join('') : ''}`;
  }

  function reviews() {
    return view.players.filter(p => p.focus && !p.reviewed && (table || p.index === seat)).map(p =>
      button('review', escape(p.name) + ' · 已口头点评 +50', false, p.index)).join('');
  }

  function cardPanel(p) {
    if (!view.card) return reviews() || '<p>等待 ' + escape(p.name) + ' 处理私密卡</p>';
    if (!revealed) return `<aside><section><h2>私密抽卡</h2>
      <p>${roomId ? '请确认周围环境适合查看。' : '请其他人移开视线，把设备交给 ' + escape(p.name) + '。'}</p>
      ${button('show', '确认我是 ' + escape(p.name))}${button('skip', '直接跳过')}${reviews()}</section></aside>`;
    const c = view.card;
    const target = { all: '全桌', self: '自己', virtual: '虚构角色' }[c.target] || game.player(view, c.recipient)?.name;
    return `<aside><section><small>L${c.level} · ${categories[c.category]} · ${escape(target)}</small>
      <h2>${c.title}</h2><p>${c.text}</p>
      <small>双方愿意再互动 · 心动 +${c.points}${c.chips ? ' · 筹码 +' + c.chips : ''}</small>
      ${button('complete', '自愿完成')}${button('skip', c.skipText)}
      ${button('lower', c.level === 1 ? '换一张低强度卡 · 已是 L1' : '换一张低强度卡')}
      ${table && reviews() ? button('hide', '遮住卡片，交给焦点席点评') : ''}</section></aside>`;
  }

  function play() {
    const p = game.player(view);
    const mine = seat === p.index;
    const phase = { rolling: '掷骰', moving: '移动中', resolving: '选择落点操作', card: '处理私密卡' }[view.phase];
    let controls = '';
    if (view.phase === 'card') controls = cardPanel(p);
    else if (mine && view.phase === 'resolving') controls = resolve(p);
    else controls = button('roll', mine ? phase : '等待 ' + escape(p.name) + ' · ' + phase, !mine || view.phase !== 'rolling');
    return `<div class="ring">${game.board.map(tileAt).join('')}
      <div class="center"><small>第 ${view.round} / ${view.rounds} 轮</small>
        <strong>${marker(p)} ${escape(p.name)} 的回合</strong>
        <div class="die">${view.die ? '⚀⚁⚂⚃⚄⚅'[view.die - 1] : '♜'}</div>
        <b>${p.connected ? (mine ? '' : '等待对方') + phase : '等待重连'}</b>
        <small>${escape(view.notice)}</small></div></div>
      <section class="actions">${controls}</section><section>${roster()}</section>`;
  }

  function results() {
    return `<h1>今晚的心动收藏</h1><p>感谢彼此陪伴。总分 = 心动值 + 筹码每 10 折 1 分 + 地产原价</p>
      ${game.ranking(view).map((p, i) => `<section><h2>第 ${i + 1} 名 · ${escape(p.name)} · ${p.score} 分</h2>
        <strong>${p.title}</strong><p>心动 ${p.points} · 筹码 ${p.chips} · 地产 ${p.value}</p>
        ${p.sites.map(pos => game.board[pos].name).join(' · ') || '轻装旅行'}</section>`).join('')}`;
  }

  function render() {
    const frozen = view.phase === 'freeze';
    freeze.disabled = false;
    freeze.hidden = frozen || view.phase === 'finished';
    document.querySelector('nav a').hidden = frozen;
    if (frozen) {
      revealed = false;
      draft = null;
      root.innerHTML = `<section><h1>Freeze 中</h1><p>请先确认大家愿意继续。由触发者或房主恢复。</p>
        ${button('resume', '恢复', roomId && seat !== view.by && seat !== view.host)}
        ${button('end', '结束本局')}</section>`;
    } else if (view.phase === 'finished') root.innerHTML = results();
    else if (['lobby', 'consent'].includes(view.phase)) root.innerHTML = lobby();
    else root.innerHTML = play();
  }

  function localRender() {
    clearTimeout(clock);
    if (table.phase === 'consent') seat = table.players.find(p => !p.ready)?.index ?? table.host;
    else if (table.phase === 'freeze') seat = table.by;
    else seat = table.currentPlayer;
    view = game.playerView(table, seat);
    render();
    if (table.phase === 'moving') {
      clock = setTimeout(() => {
        table = game.step(table, random);
        localRender();
      }, 260);
    }
  }

  function send(action, fields = {}) {
    const move = { action, revision: view.revision, freezeEpoch: view.freezeEpoch, ...fields };
    status.textContent = '';
    revealed = false;
    if (table) {
      const actor = action === 'review' ? fields.target : seat;
      if (action === 'review') delete move.target;
      const next = game.handleMove(table, actor, move, random);
      if (!next) {
        status.textContent = '请检查本次选择。';
        return;
      }
      table = next;
      draft = null;
      localRender();
    } else {
      if (socket.readyState !== WebSocket.OPEN || (pending && action !== 'freeze')) return;
      pending = action;
      root.querySelectorAll('button').forEach(b => b.disabled = true);
      if (action === 'freeze') {
        freeze.disabled = true;
        root.replaceChildren();
      }
      status.textContent = '同步中…';
      socket.send(JSON.stringify({ type: 'game_move', data: move }));
    }
  }

  async function copyInvite() {
    let url = location.origin + '/join/' + roomId;
    try {
      const response = await fetch('/api/share-url?room=' + roomId);
      url = (await response.json()).url || url;
      await navigator.clipboard.writeText(url);
      status.textContent = '已复制邀请链接';
    } catch {
      window.prompt('复制邀请链接', url);
    }
  }

  root.oninput = event => {
    if (event.target.id === 'rounds') selectedRounds = +event.target.value;
    if (event.target.closest('#limits')) draft = readLimits();
  };
  root.onclick = event => {
    const control = event.target.closest('[data-action]');
    if (!control || control.disabled) return;
    const { action, target } = control.dataset;
    if (event.detail > 1) return;
    if (action === 'setup') {
      table = game.createState();
      const count = +root.querySelector('#count').value;
      for (let i = 0; i < count; i++) game.addSeat(table, i);
      return localRender();
    }
    if (action === 'invite') return copyInvite();
    if (action === 'hide') return conceal();
    if (action === 'show') {
      revealed = true;
      return render();
    }
    if (action === 'consent' || action === 'adjust') {
      const values = readLimits();
      if (action === 'consent' && (!values.name || !values.adult || !values.voluntary)) {
        status.textContent = '请填写代称并由本人确认年龄和参与意愿。';
        return;
      }
      if (action === 'adjust') return send(action, { level: values.level, disabled: values.disabled });
      return send(action, values);
    }
    if (action === 'start') return send(action, { rounds: selectedRounds });
    if (action === 'cede') return send(action, { site: +target });
    if (action === 'review' && roomId) return send(action);
    send(action, target === '' ? {} : { target: +target });
  };
  freeze.onclick = () => send('freeze');

  function conceal() {
    if (!revealed) return;
    revealed = false;
    render();
  }
  window.addEventListener('pagehide', conceal);
  window.addEventListener('blur', conceal);
  document.addEventListener('visibilitychange', conceal);

  function connect() {
    let resumeToken;
    try { resumeToken = sessionStorage.getItem(tokenKey); } catch {}
    if (!resumeToken) {
      status.textContent = '请从大厅输入房间码加入。';
      return;
    }
    status.textContent = '座位重连中…';
    const protocol = location.protocol === 'https:' ? 'wss://' : 'ws://';
    socket = new WebSocket(protocol + location.host);
    let joined = false;
    socket.onopen = () => socket.send(JSON.stringify({ type: 'join_room', data: { roomId, resumeToken, game: 'couplemono' } }));
    socket.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (msg.type === 'kicked' || msg.type === 'seat_replaced' || (msg.type === 'error' && !joined)) {
        if (msg.type !== 'seat_replaced') sessionStorage.removeItem(tokenKey);
        socket.onclose = null;
        socket.close();
        root.replaceChildren();
        freeze.hidden = true;
        document.querySelector('nav a').hidden = false;
        status.textContent = msg.type === 'seat_replaced' ? '座位已在另一页面恢复' :
          msg.type === 'kicked' ? '已被移出房间' : '座位已失效，请返回大厅。';
        return;
      }
      if (msg.type === 'error') {
        pending = null;
        status.textContent = msg.message;
        return render();
      }
      if (msg.type === 'room_joined') {
        seat = msg.playerIndex;
        joined = true;
      } else if (msg.type !== 'game_state') return;
      if (pending === 'freeze' && !['freeze', 'finished'].includes(msg.state.phase)) return;
      if (view?.card?.id !== msg.state.card?.id) revealed = false;
      view = msg.state;
      if (view.phase !== 'consent' && view.phase !== 'lobby' && view.phase !== 'resolving') draft = null;
      if (pending === 'consent' && view.players?.some(p => p.index === seat && p.ready)) draft = null;
      pending = null;
      status.textContent = '';
      render();
    };
    socket.onclose = () => {
      pending = null;
      view = null;
      root.replaceChildren();
      revealed = false;
      freeze.hidden = true;
      status.textContent = '连接中断，正在重连…';
      setTimeout(connect, 1200);
    };
  }

  if (roomId) connect();
  else root.innerHTML = `<section><h1>同屏轮玩</h1>
    <p>18+ · 每位玩家依次设置自己的边界。仅限自愿参与，任何互动都可以跳过。</p>
    <label>人数<select id="count"><option>2</option><option>3</option><option>4</option></select></label>
    ${button('setup', '依次确认')}</section>`;
})();
