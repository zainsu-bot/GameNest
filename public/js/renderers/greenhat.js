(() => {
  const board = document.getElementById('board');
  const status = document.getElementById('status');
  const error = document.getElementById('error');
  const stop = document.getElementById('stop');
  const levels = ['轻松', '进阶', '挑战'];
  const meters = ['嫉妒', '心动', '信任'];
  const effects = {
    明确拒绝: '拒绝虚构邀约，交给守望者表态',
    暧昧拉扯: '给虚构来客留下悬念，交给守望者表态',
    顺势推进: '在故事中接下邀约，交给守望者表态',
    吃醋叫停: '向伴侣表达嫉妒，叫停这次虚构邀约并结算',
    默许观察: '暂不干预伴侣的回复并结算',
    主动放行: '支持伴侣继续虚构剧情并结算',
    反客为主: '接过伴侣的话题，主导剧情并结算'
  };
  let room = new URLSearchParams(location.search).get('room');
  let socket, seat, view, retry, pendingStop;
  let roster = [];
  let busy = false;
  let concealed = false;
  let leaving = false;

  function button(action, text, disabled = false) {
    return `<button data-action="${action}" ${disabled ? 'disabled' : ''}>${text}</button>`;
  }

  function limits(settings) {
    return `<label>强度上限<select id="level">${levels.map((label, i) =>
      `<option value="${i + 1}" ${settings.level === i + 1 ? 'selected' : ''}>${label}</option>`).join('')}</select></label>
      <fieldset><legend>禁区（可多选）</legend>${view.tags.map(tag =>
        `<label><input name="blocked" type="checkbox" value="${tag}" ${settings.blocked.includes(tag) ? 'checked' : ''}>${tag}</label>`).join('')}</fieldset>`;
  }

  function seats() {
    return [0, 1].map(index => {
      const p = roster.find(player => player.index === index);
      if (!view.shared && !p) return '<p>等待另一位加入…</p>';
      const name = '玩家' + (index + 1);
      const avatar = AvatarUI.html(AvatarUI.isId(p?.avatar) ? p.avatar : 'a02', '', name);
      const role = view.round ? (index === (view.round - 1) % 2 ? '被试探者' : '守望者')
        : view.ready[index] ? '已确认' : '待确认';
      return `<p>${avatar} ${name}${!view.shared && seat === index ? '（我）' : ''} · ${role}
        ${!view.shared && p.isHost ? ' · 房主' : ''}${p && !p.connected ? ' · 离线' : ''}</p>`;
    }).join('');
  }

  function lobby(host, actor) {
    const { configured, settings, shared, ready } = view;
    const title = shared ? '同屏传机' : '房号 ' + room;
    let html = `<h1>情侣绿帽·心动试探</h1><p>${title} · 2 人 · 10 轮</p>
      <p>第三人由系统虚构，所有回复仅在游戏内生效。仅限成年情侣自愿参与，可随时跳过或停止。</p>${seats()}`;
    if (!configured) return html + (host ? limits(settings) + button('configure', '确认房间设置') : '等待房主设置强度和禁区');
    html += `<p>房间上限 · ${levels[settings.level - 1]}，禁区 · ${settings.blocked.join('、') || '无'}</p>`;
    if (ready.every(Boolean)) {
      const together = shared || (roster.length === 2 && roster.every(p => p.connected));
      return html + (host ? button('start', together ? '开始游戏' : '等待对方重连', !together) : '等待房主开局');
    }
    if (ready[actor]) return html + '等待对方确认';
    return html + `<h2>玩家${actor + 1} · 个人边界</h2><p>取三方最低强度，合并全部禁区。请确认自己的选择。</p>
      ${limits(settings)}<label><input type="checkbox" id="adult">本人已满 18 岁</label>
      <label><input type="checkbox" id="voluntary">本人自愿参与</label>
      <div>${button('agree', '确认边界并准备')}</div>`;
  }

  function values(numbers, delta = false) {
    return numbers.map((value, i) => meters[i] + ' ' + (delta && value > 0 ? '+' : '') + value).join(' · ');
  }

  function record(item) {
    const wishes = item.skipped ? '已跳过，本轮不计分' : item.wishes.map((wish, i) =>
      `玩家${i + 1}期待对方「${wish}」 · ${item.hits[i] ? '命中' : '未中，无惩罚'}`).join('<br>');
    return `<article><h2>第 ${item.round} 轮 · 玩家${(item.round - 1) % 2 + 1} 被试探</h2>
      <p>${item.scene || ''}</p><p>${item.reply || '未回复'} → ${item.reaction || '未表态'}</p>
      <p>${wishes}</p>${values(item.delta, true)}</article>`;
  }

  function choices(action, labels) {
    return '<div class="row">' + labels.map(label => button(action, label)).join('') + '</div>';
  }

  function stage(actor) {
    const { phase, round, currentPlayer, replies, reactions } = view;
    if (phase === 'desire') {
      if (view.chosen) return '心愿已锁定，请等待对方。';
      return '<h2>私选心愿 · 希望对方怎么做？</h2><p>结算时一起揭晓。</p>' +
        choices('wish', actor === (round - 1) % 2 ? reactions : replies);
    }
    if (phase === 'settle') {
      return record(view.history.at(-1)) + `<h2>情侣任务</h2><blockquote>${view.task}</blockquote>
        <p>请先征得对方同意，双方分别确认后继续。</p>` +
        (view.answered[actor] ? '等待对方确认' : button('done', '完成任务') + button('skip', '跳过任务'));
    }
    let html = `<h2>虚构来客发来消息</h2><blockquote>${view.scene}</blockquote>`;
    if (view.reply) html += `<p>被试探者回复 · ${view.reply}</p>`;
    if (actor !== currentPlayer) return html + `等待玩家${currentPlayer + 1} 选择`;
    if (phase === 'scene') return html + button('read', '已读，选择回复');
    return html + (phase === 'reply' ? choices('reply', replies) : choices('react', reactions));
  }

  function content(host) {
    const { phase, outcome, round, scores, shared, handoff, currentPlayer, level } = view;
    const actor = shared ? currentPlayer : seat;
    if (phase === 'ending') {
      return `<h1>${outcome}</h1>${host ? button('restart', '重开并重新确认') : '等待房主重开'}
        ${round ? '<p>' + values(scores) + '</p>' + view.history.map(record).join('') : ''}`;
    }
    const skip = !['lobby', 'settle'].includes(phase) ? button('skip', '跳过本轮 · 不计分') : '';
    if (handoff || (concealed && shared && actor >= 0)) {
      return `<h1>请传给玩家${actor + 1}</h1><p>请另一位暂时移开视线。</p>
        ${button(handoff ? 'accept' : 'show', '我是玩家' + (actor + 1) + '，确认查看')}${skip}`;
    }
    if (phase === 'lobby') return lobby(host, actor);
    const waiting = roster.some(p => !p.connected);
    return `<h1>第 ${round} / 10 轮 · ${levels[level - 1]}</h1>${seats()}<p>${values(scores)}</p>
      ${waiting ? '对方已断线，已保留座位，等待重连…' + (phase === 'settle' && !view.answered[actor] ? button('skip', '跳过任务') : '') : stage(actor)}<div class="row">${skip}</div>`;
  }

  function render() {
    const me = roster.find(p => p.index === seat);
    if (!view || !me || leaving || pendingStop) return;
    stop.hidden = view.phase === 'ending';
    // Keep an online player's unfinished form when the partner confirms first.
    const form = board.querySelector('#adult') && !view.shared && board.dataset.session === view.session &&
      board.dataset.revision === String(view.revision);
    const inputs = form ? [...board.querySelectorAll('input, select')] : [];
    board.innerHTML = '<section>' + content(me.isHost) + '</section>';
    board.dataset.session = view.session;
    board.dataset.revision = view.revision;
    if (form && board.querySelector('#adult')) {
      board.querySelectorAll('input, select').forEach((field, index) => {
        if (field.type === 'checkbox') field.checked = inputs[index].checked;
        else field.value = inputs[index].value;
      });
    }
  }

  function send(type, data) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, data }));
  }

  function submit(action, extra = {}) {
    busy = true;
    board.replaceChildren();
    error.textContent = '';
    status.textContent = '正在提交…';
    send('game_move', { session: view.session, revision: view.revision, action, ...extra });
  }

  board.onclick = ({ target }) => {
    const action = target.dataset.action;
    if (!action || busy || !view) return;
    concealed = false;
    if (action === 'show') return render();
    if (action === 'configure' || action === 'agree') {
      const data = {
        level: Number(document.getElementById('level').value),
        blocked: [...board.querySelectorAll('[name=blocked]:checked')].map(input => input.value)
      };
      if (action === 'agree') {
        data.adult = document.getElementById('adult').checked;
        data.voluntary = document.getElementById('voluntary').checked;
        if (!data.adult || !data.voluntary) {
          error.textContent = '请分别确认成年和自愿参与，或选择离开。';
          return;
        }
      }
      return submit(action, data);
    }
    if (['wish', 'reply', 'react'].includes(action)) {
      const choice = target.textContent;
      if (action !== 'wish' && !confirm(`确认选择「${choice}」？将${effects[choice]}，提交后锁定。`)) return;
      return submit(action, { choice });
    }
    submit(action);
  };

  document.getElementById('rules').onclick = () => showGameTutorial('greenhat');
  stop.onclick = () => {
    if (!view || pendingStop) return;
    closeGameTutorial();
    pendingStop = view.session;
    stop.hidden = true;
    submit('stop');
    view = null;
  };

  function hide() {
    if (view?.shared) {
      concealed = true;
      render();
    }
  }
  window.addEventListener('pagehide', hide);
  window.addEventListener('blur', hide);
  document.addEventListener('visibilitychange', hide);

  function forget() {
    try { sessionStorage.removeItem('greenhat-' + room); } catch {}
  }

  document.getElementById('leave').onclick = event => {
    event.preventDefault();
    leaving = true;
    clearTimeout(retry);
    forget();
    view = null;
    board.replaceChildren();
    stop.hidden = true;
    socket.onclose = null;
    send('leave_room');
    socket.close();
    location.replace('/');
  };

  function fail(message) {
    board.replaceChildren();
    stop.hidden = true;
    view = null;
    status.textContent = '';
    error.textContent = message;
  }

  function connect() {
    let token;
    try { token = sessionStorage.getItem('greenhat-' + room); } catch {}
    if (room !== null && (!/^\d{6}$/.test(room) || !token)) return fail('请在大厅输入六位房号加入。');
    let joined = false;
    status.textContent = '正在连接房间…';
    socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    socket.onopen = () => room === null
      ? send('create_room', { game: 'greenhat', shared: true, lang: 'zh' })
      : send('join_room', { game: 'greenhat', roomId: room, resumeToken: token });
    socket.onmessage = event => {
      if (leaving) return;
      const msg = JSON.parse(event.data);
      if (['kicked', 'seat_replaced'].includes(msg.type) || (msg.type === 'error' && !joined)) {
        socket.onclose = null;
        socket.close();
        forget();
        return fail('房间或座位已失效，请回大厅重新加入。');
      }
      if (msg.type === 'error') {
        if (pendingStop) return socket.close();
        busy = false;
        status.textContent = '';
        error.textContent = msg.message;
        return render();
      }
      if (msg.type === 'room_created') {
        room = msg.roomId;
        try {
          sessionStorage.setItem('greenhat-' + room, msg.resumeToken);
          history.replaceState(null, '', '?room=' + room);
        } catch {
          socket.onclose = null;
          send('leave_room');
          socket.close();
          return fail('请允许会话存储后重新进入。');
        }
      }
      if (['room_created', 'room_joined'].includes(msg.type)) {
        joined = true;
        seat = msg.playerIndex;
        concealed = msg.type === 'room_joined';
      }
      if (msg.players) roster = msg.players;
      if (msg.type === 'host_changed') roster = roster.map(p => ({ ...p, isHost: p.index === msg.hostIndex }));
      if (msg.state) {
        if (pendingStop === msg.state.session) {
          if (msg.type === 'room_joined') send('game_move', { session: pendingStop, action: 'stop' });
          return;
        }
        pendingStop = null;
        busy = false;
        view = msg.state;
        if (view.phase === 'ending') closeGameTutorial();
        if (document.hidden) concealed = true;
        status.textContent = error.textContent = '';
      }
      if (!busy && (msg.players || msg.state || msg.type === 'host_changed')) render();
    };
    socket.onclose = () => {
      fail('连接中断，正在重连…');
      retry = setTimeout(connect, 1200);
    };
  }
  connect();
})();
