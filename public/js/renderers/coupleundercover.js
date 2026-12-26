(() => {
  const local = document.getElementById('coupleUndercoverLocal');
  const sides = { undercover: '卧底', civilian: '平民', blank: '白板' };
  const phases = { deal: '确认词语', describe: '依次描述', vote: '私密投票', reveal: '揭晓票数', task: '谢幕任务', over: '终局' };
  const statuses = { complete: '已完成', skip: '已跳过', cap: '强度下调，已取消' };
  const rules = `3–6 人，2 人不能开局。默认 1 名卧底，5–6 人可选 2 名。4 人起可加 1 名白板，两名卧底同时加白板需 6 人。白板无词，和卧底同阵营。每人按座位顺序说一句，最多 80 字，不能直接写出词库原词。
    存活玩家各投一票，不能投自己。最高票只有一人时该玩家出局并公开身份，平票或全员弃票时无人出局。卧底和白板都出局则平民胜。剩余总人数不超过存活的卧底与白板人数加一时，卧底方胜。
    出局者邀请投给自己的座位最靠前的一位完成谢幕任务。终局由败方各抽一张任务卡，搭档为按座位顺序数的下一位存活玩家。先征得对方同意，双方都可以跳过，房主也可代为跳过。
    房主可跳过词语确认或当前描述，投票时可将尚未提交的票记为弃票。房间强度下调后，超档词语会重新发放，超档任务会取消。`;
  const messages = {
    coupleundercover_description: '请输入一句有效描述，最多 80 字。',
    coupleundercover_word: '描述不能直接包含词库原词，请换一种说法。',
    g_invalid_action: '当前无法执行此操作。',
  };
  const escape = value => String(value).replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
  const drawKey = {};
  let root = local;
  let names, table, view, settings, cap, me;
  let masked = false;
  let wordVisible = false;
  let safety = null;
  let frozen = false;

  function player(seat) {
    return window.gamePlayers?.find(p => p.index === seat);
  }

  function name(seat) {
    return escape((local ? names[seat] : player(seat)?.name) || view.roles[seat] || `座位 ${seat + 1}`);
  }

  function seatLabel(seat) {
    const info = local ? null : player(seat);
    const avatar = info && window.AvatarUI
      ? `<span class="cu-seat-avatar" aria-hidden="true">${AvatarUI.html(info.avatar, 'fill', info)}</span> ` : '';
    return `${avatar}座位 ${seat + 1} · ${name(seat)}`;
  }

  function setup() {
    root.innerHTML = `<section class="gc cu gc-setup">
      <a href="/">返回大厅</a><h1>谁是卧底·情侣绿帽版</h1>
      <p>18+ · 同屏传机 · 自愿参与，可暂停或跳过任何任务。</p>
      <form>
        <label>人数 <select name="count"><option>3</option><option>4</option><option>5</option><option>6</option></select></label>
        <label>卧底人数 <select name="undercover"><option>1</option><option>2</option></select></label>
        <label><input name="blank" type="checkbox">加入一名白板</label>
        <label>全员强度上限 <select name="cap">
          <option value="light">轻</option><option value="medium">中</option><option value="heavy">重</option>
        </select></label>
        <div class="cu-names"></div><p class="cu-error" role="alert"></p>
        <button class="gc-gold">全员同意，开始发词</button>
      </form><details><summary>规则</summary><p>${rules}</p></details>
    </section>`;
    const form = root.querySelector('form');
    const { count, undercover, blank } = form.elements;
    function updateSettings() {
      undercover.options[1].disabled = Number(count.value) < 5;
      if (undercover.selectedOptions[0].disabled) undercover.value = '1';
      blank.disabled = !CoupleUndercover.validSettings(Number(count.value),
        { undercover: Number(undercover.value), blank: true });
      if (blank.disabled) blank.checked = false;
    }
    function updateNames() {
      const fields = root.querySelector('.cu-names');
      const previous = [...fields.querySelectorAll('input')].map(field => field.value);
      fields.innerHTML = CoupleUndercover.roles(Number(count.value)).map((role, i) =>
        `<label>${role}<input maxlength="12" placeholder="玩家 ${i + 1}"></label>`).join('');
      fields.querySelectorAll('input').forEach((field, i) => { field.value = previous[i] || ''; });
      updateSettings();
    }
    count.onchange = updateNames;
    undercover.onchange = updateSettings;
    updateNames();
    form.onsubmit = event => {
      event.preventDefault();
      settings = { undercover: Number(undercover.value), blank: blank.checked };
      if (!CoupleUndercover.validSettings(Number(count.value), settings)) {
        root.querySelector('.cu-error').textContent = '请按规则选择人数与身份。';
        return;
      }
      names = Array.from(root.querySelectorAll('.cu-names input'), field => field.value.trim() || field.placeholder);
      cap = form.elements.cap.value;
      start();
    };
  }

  function start() {
    table = {};
    CoupleUndercover.initGame(table, names.length, cap, settings, drawKey);
    refresh();
  }

  function refresh() {
    view = CoupleUndercover.playerView(table);
    me = CoupleUndercover.getPendingActors(table)[0] ?? -1;
    masked = me !== -1;
    wordVisible = false;
    render(true);
  }

  function wordCard() {
    if (!Object.hasOwn(view, 'myWord') || view.phase === 'over') return '';
    const word = view.myWord === null ? '白板 · 你没有词' : escape(view.myWord);
    return `<div class="cu-word">
      <button data-ui="word" aria-expanded="${wordVisible}" aria-controls="cuPrivateWord">${wordVisible ? '遮盖词语' : '查看我的词语'}</button>
      <span id="cuPrivateWord" ${wordVisible ? '' : 'hidden'}>${wordVisible ? word : ''}</span>
    </div>`;
  }

  function roster() {
    return `<div class="gc-seats">${view.alive.map((on, seat) => {
      const status = !on ? '出局 · ' + sides[view.eliminated[seat]] :
        view.phase === 'deal' ? (view.submitted[seat] ? '已确认' : '待确认') :
        view.phase === 'vote' ? (view.submitted[seat] ? '已投票' : '待投票') :
        seat === view.speaker ? '正在描述' : '存活';
      return `<div class="${!on ? 'cu-out' : seat === view.speaker ? 'active' : ''}">
        ${seatLabel(seat)}<br>${status}</div>`;
    }).join('')}</div>`;
  }

  function clues(entries) {
    return entries.length ? `<ul>${entries.map(({ seat, text }) =>
      `<li><strong>${name(seat)}</strong> · ${text === null ? '已跳过描述' : escape(text)}</li>`).join('')}</ul>`
      : '<p>还没有描述。</p>';
  }

  function review(entry) {
    const result = entry.out === null ? '平票或全员弃票，本轮无人出局。' :
      `${name(entry.out)} 出局，身份为${sides[view.eliminated[entry.out]]}。`;
    const votes = entry.votes?.map((target, seat) => entry.counts[seat] === null ? '' :
      `<li>${name(seat)} → ${target === null ? '弃票' : name(target)}</li>`).join('');
    return `<article class="cu-review">
      <h3>第 ${entry.round} 轮</h3>
      ${clues(entry.descriptions)}
      <p>${entry.counts.flatMap((n, seat) => n === null ? [] : [`${name(seat)} ${n} 票`]).join(' · ')}</p>
      <p>${result}</p>${votes ? `<ul aria-label="逐票回顾">${votes}</ul>` : ''}
    </article>`;
  }

  function taskCard(host) {
    if (!view.task) return '';
    const { seat, partner, action, part, level } = view.task;
    const tier = { light: '轻', medium: '中', heavy: '重' }[level];
    return `<section class="gc-focus">
      <h3>${view.phase === 'over' ? '终局任务' : '出局谢幕任务'} · ${tier}</h3>
      <p>${name(seat)} · ${action}${name(partner)}的${part}。</p>
      <p>征得双方同意后进行，任一方都可以跳过。</p>
      ${local || me === seat ? '<button data-action="complete">确认完成</button>' : ''}
      ${host || me === seat || me === partner ? '<button data-action="skip">跳过任务</button>' : ''}
    </section>`;
  }

  function board(host) {
    const { phase } = view;
    let controls = '';
    if (phase === 'deal') {
      controls = me >= 0 && !view.submitted[me] ? '<button class="gc-gold" data-action="ready">确认，已看词</button>' : '<p>等待其他玩家确认。</p>';
    } else if (phase === 'describe') {
      controls = `<p>轮到 ${name(view.speaker)} 描述。</p>`;
      if (me === view.speaker) controls += `<form class="cu-description">
        <label>一句话描述（最多 80 字）<input name="clue" required maxlength="160" autocomplete="off"></label>
        <button class="gc-gold">提交描述</button></form>`;
    } else if (phase === 'vote') {
      controls = me >= 0 && view.alive[me] && !view.submitted[me]
        ? `<p>选中一位即提交。</p><div class="cu-votes" role="group" aria-label="选择怀疑对象">
          ${view.alive.map((on, seat) => on && seat !== me
            ? `<button data-action="vote" data-target="${seat}">${seatLabel(seat)}</button>` : '').join('')}</div>`
        : '<p>等待存活玩家投票，提交后同时揭晓。</p>';
    } else if (phase === 'reveal') {
      controls = review(view.history.at(-1)) +
        (host ? '<button class="gc-gold" data-action="next">继续结算本轮</button>' : '<p>等待房主继续本轮结算。</p>');
    } else if (phase === 'over') {
      controls = `<h2>${sides[view.winner]}方获胜</h2>${taskCard(host)}
        ${view.task ? '' : '<button class="gc-gold" data-ui="again">再来一局</button>'}
        <h3>全员身份与词语</h3><ul class="cu-review">${view.assignments.map(({ side, word }, seat) =>
          `<li>${name(seat)} · ${sides[side]} · ${word === null ? '无词' : escape(word)}</li>`).join('')}</ul>
        <h3>逐轮回顾</h3>${view.history.map(review).join('')}`;
    } else controls = taskCard(host);
    const forcing = { deal: '跳过尚未确认的座位', describe: '跳过本次描述', vote: '未提交按弃票，立即揭晓' }[phase];
    const past = phase === 'reveal' ? view.history.slice(0, -1) : view.history;
    return `<h1>谁是卧底·情侣绿帽版</h1>
      <p tabindex="-1" data-stage role="status">第 ${view.round} 轮 · ${phases[phase]} · ${view.alive.filter(Boolean).length} 人存活</p>
      ${wordCard()}${controls}
      <p class="cu-error" role="alert"></p>
      ${host && forcing ? `<button data-action="force">${forcing}</button>` : ''}
      ${roster()}
      ${['describe', 'vote'].includes(phase) ? `<details open><summary>本轮描述</summary>${clues(view.descriptions)}</details>` : ''}
      ${phase !== 'over' && past.length ? `<details><summary>往轮记录</summary>${past.map(review).join('')}</details>` : ''}
      ${view.log.length ? `<details><summary>任务记录</summary><ul>${view.log.map(({ seat, partner, round, finale, outcome }) =>
        `<li>${finale ? '终局' : `第 ${round} 轮`} · ${name(seat)} / ${name(partner)} · ${statuses[outcome]}</li>`).join('')}</ul></details>` : ''}
      <details><summary>规则</summary><p>${rules}</p></details>`;
  }

  function move(action, fields) {
    if (frozen) return;
    const intent = { action, revision: view.revision, ...fields };
    if (!local) return window.makeGameMove(intent);
    const seat = action === 'complete' ? view.task.seat : Math.max(0, me);
    const error = CoupleUndercover.handleMove(intent, table, seat, true);
    if (!error) refresh();
    else root.querySelector('.cu-error').textContent = messages[error];
  }

  function render(focusStage = false) {
    if (!root || !view) return;
    const host = !!local || !!safety?.host;
    let content;
    if (frozen) content = '<h2 tabindex="-1" data-stage>Freeze · 全桌暂停</h2>';
    else if (masked) {
      const force = { deal: '跳过尚未确认的座位', describe: '跳过本次描述', vote: '未提交按弃票，立即揭晓' }[view.phase];
      content = `<h2 tabindex="-1" data-stage>请把设备交给<br>${seatLabel(me)}</h2>
        <button class="gc-gold" data-ui="show">本人确认接手</button>
        <button data-action="force">${force}</button>`;
    } else content = board(host);
    root.innerHTML = `<section class="gc cu ${local && (masked || frozen) ? 'gc-mask' : ''}"><div>${content}
      <div class="cu-controls">
        ${local ? `<button data-ui="freeze">${frozen ? '解除暂停' : 'Freeze 暂停'}</button>` : ''}
        <button data-ui="leave">返回大厅</button>
      </div></div></section>`;
    const form = root.querySelector('.cu-description');
    if (form) form.onsubmit = event => {
      event.preventDefault();
      move('describe', { text: form.elements.clue.value });
    };
    root.querySelectorAll('button[data-ui], button[data-action]').forEach(button => {
      button.onclick = () => {
        if (!button.isConnected) return;
        const { ui, action, target } = button.dataset;
        if (action) return move(action, target === undefined ? {} : { target: Number(target) });
        if (ui === 'leave') return local ? location.assign('/') : window.doLeaveRoom();
        if (ui === 'again') return local ? start() : window.doRestart();
        if (ui === 'word') {
          // Toggle only the private card so an in-progress clue keeps its text and focus.
          wordVisible = !wordVisible;
          const word = root.querySelector('#cuPrivateWord');
          word.hidden = !wordVisible;
          word.textContent = wordVisible ? (view.myWord ?? '白板 · 你没有词') : '';
          button.setAttribute('aria-expanded', wordVisible);
          button.textContent = wordVisible ? '遮盖词语' : '查看我的词语';
          return;
        }
        if (ui === 'show') {
          masked = false;
          view = CoupleUndercover.playerView(table, me);
        } else if (ui === 'freeze') {
          frozen = !frozen;
          masked = me >= 0;
          wordVisible = false;
          view = CoupleUndercover.playerView(table);
        }
        render(true);
      };
    });
    if (focusStage) root.querySelector('[data-stage]')?.focus();
  }

  function conceal() {
    if (!view) return;
    if (local && me >= 0 && !masked) {
      masked = true;
      wordVisible = false;
      view = CoupleUndercover.playerView(table);
      render();
    } else if (wordVisible) root.querySelector('[data-ui="word"]')?.click();
  }

  window.addEventListener('blur', conceal);
  window.addEventListener('pagehide', conceal);
  document.addEventListener('visibilitychange', () => { if (document.hidden) conceal(); });
  if (local) setup();
  else {
    window.gameRenderers = window.gameRenderers || new Map();
    window.gameRenderers.set('coupleundercover', {
      render(next, container, seat) {
        const changed = view?.revision !== next.revision || me !== seat;
        const focusStage = changed && container.contains(document.activeElement);
        if (changed) wordVisible = false;
        root = container;
        me = seat;
        view = next;
        safety = window.roomCommon;
        frozen = !!safety?.frozen;
        render(focusStage);
      },
      onSafety(common) {
        const changed = frozen !== common.frozen || safety?.host !== common.host;
        safety = common;
        frozen = common.frozen;
        if (frozen) wordVisible = false;
        if (changed) render();
      },
      onReturnToLobby() { root = view = null; wordVisible = false; }
    });
  }
})();
