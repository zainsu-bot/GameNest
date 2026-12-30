// The server chooses the landing sector. The browser only presents the result.
(() => {
  const local = document.getElementById('pwLocal');
  const tierNames = { light: '1 级 · 轻松', medium: '2 级 · 进阶', heavy: '3 级 · 挑战' };
  const notice = '<small>18+ · 每次任务先征得双方同意，随时可跳过或暂停。</small>';
  const credit = '<a class="ps-credit" href="/third-party/lucky-canvas/NOTICE">转盘参考 · lucky-canvas · Apache-2.0</a>';
  const effects = {
    chain: '完成后可加转一次。',
    transfer: '下一位接手，由接手者确认完成。',
    pass: '本次跳过免记次数。',
  };
  let root = local;
  let deck, state, me, roles, cap, localSkips;
  let loading = false;
  let frozen = false;

  let night = false;
  let muted = false;
  let audio;
  let timer;
  let seconds = 0;
  try {
    night = localStorage.getItem('pwNight') === '1';
    muted = localStorage.getItem('gn_muted') === '1';
  } catch {}

  function preferences() {
    return `<div class="pw-settings">
      <button data-night aria-pressed="${night}">夜间</button>
      ${local ? `<button data-mute aria-pressed="${muted}">静音</button>` : ''}
    </div>`;
  }

  function bindSettings() {
    const panel = root.querySelector('.pw-panel');
    panel.classList.toggle('pw-night', night);
    panel.querySelector('[data-night]').onclick = event => {
      night = !night;
      panel.classList.toggle('pw-night', night);
      event.currentTarget.setAttribute('aria-pressed', night);
      try { localStorage.setItem('pwNight', night ? '1' : '0'); } catch {}
    };
    // Online play already uses the room's persistent mute control and turn cue.
    if (local) panel.querySelector('[data-mute]').onclick = event => {
      muted = !muted;
      if (muted && audio) {
        audio.close();
        audio = null;
      }
      event.currentTarget.setAttribute('aria-pressed', muted);
      try { localStorage.setItem('gn_muted', muted ? '1' : '0'); } catch {}
    };
  }

  function spinCue() {
    if (muted) return;
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)();
      audio.resume();
      const tone = audio.createOscillator();
      const volume = audio.createGain();
      volume.gain.value = 0.08;
      volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.2);
      tone.connect(volume).connect(audio.destination);
      tone.start();
      tone.stop(audio.currentTime + 0.2);
    } catch {}
  }

  function closeResult() {
    clearInterval(timer);
    const dialog = root?.querySelector('.pw-full');
    if (!dialog?.open) return;
    dialog.close();
    dialog.before(dialog.querySelector('.pw-result'));
  }

  function showResult() {
    if (frozen || !seconds) return;
    const dialog = root.querySelector('.pw-full');
    if (dialog.open) return;
    const result = root.querySelector('.pw-result');
    result.classList.remove('pw-reveal');
    dialog.append(result);
    const dismiss = () => {
      seconds = 0;
      closeResult();
    };
    dialog.oncancel = dismiss;
    dialog.querySelector('[data-close]').onclick = dismiss;
    const pause = local ? document.getElementById('pwFreeze') : document.querySelector('#roomSafety .freeze');
    const freeze = dialog.querySelector('[data-freeze]');
    freeze.hidden = !pause || pause.disabled;
    freeze.onclick = () => pause.click();
    const counter = dialog.querySelector('output');
    counter.textContent = seconds;
    dialog.showModal();
    timer = setInterval(() => {
      counter.textContent = --seconds;
      if (!seconds) dismiss();
    }, 1000);
  }

  function escape(text) {
    return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  }

  function name(index) {
    if (local) return roles[index];
    const seat = window.roomCommon?.seats.find(s => s.index === index);
    return seat ? escape(seat.nickname) + ' · ' + escape(seat.label) : escape(window.getPlayerName(index));
  }

  function wheel(sector = 0, previous = sector, spinning = false) {
    const labels = deck.sectors.map(({ label, id }, i) => {
      const angle = i * Math.PI / 6;
      return `<span class="pw-label ${effects[id] ? 'pw-special' : ''}"
        style="--x:${50 + Math.sin(angle) * 35}%;--y:${50 - Math.cos(angle) * 35}%">${label}</span>`;
    }).join('');
    return `<div class="pw-stage ${spinning ? 'pw-spin' : ''}" aria-hidden="true">
      <div class="pw-dial" style="--from:${-previous * 30}deg;--to:${1080 - sector * 30}deg">${labels}</div>
      <span class="pw-pointer"></span><span class="pw-hub">✦</span>
    </div>`;
  }

  function setup() {
    state = null;
    document.getElementById('pwFreeze').hidden = true;
    root.innerHTML = `<section class="ps-panel pw-panel">
      ${preferences()}<h1>情趣转盘</h1>${notice}${wheel()}
      <label>同屏人数 <select id="pwCount"><option>2</option><option selected>3</option><option>4</option></select></label>
      <p id="pwRoles"></p>
      <label>共同上限 <select id="pwCap"><option value="light">轻松 · 口头与手势</option>
        <option value="medium">进阶 · 轻触</option><option value="heavy">挑战 · 亲密互动</option></select></label>
      <p>按全员最低边界选档。每人三轮，从 1 级开始，转动前可选档。</p>
      <button class="ps-primary">开始轮玩</button>${credit}</section>`;
    bindSettings();
    const count = root.querySelector('#pwCount');
    count.onchange = () => {
      const preset = count.value === '4' ? '4p_swap' : '3p_hwb';
      roles = Object.values(ROLE_PRESETS[preset]).slice(0, Number(count.value));
      root.querySelector('#pwRoles').textContent = roles.join(' · ');
    };
    count.onchange();
    root.querySelector('.ps-primary').onclick = () => {
      cap = root.querySelector('#pwCap').value;
      state = PartyWheel.createState();
      PartyWheel.initGame(state, roles.length);
      localSkips = roles.map(() => 0);
      document.getElementById('pwFreeze').hidden = false;
      draw();
    };
  }

  function seatToAct() {
    return state.task?.actor ?? state.currentPlayer;
  }

  function move(action, seat = seatToAct(), tier) {
    if (frozen) return;
    const request = { action, tier, revision: state.revision };
    if (!local) return window.makeGameMove(request);
    const previous = state.sector ?? 0;
    const countSkip = action === 'skip' && state.task?.special !== 'pass';
    if (PartyWheel.handleMove(request, state, seat, deck, cap)) return;
    if (countSkip) localSkips[seat]++;
    if (action === 'spin') spinCue();
    draw(action === 'spin', previous, action === 'spin' || action === 'redraw');
  }

  function controls() {
    const { task, currentPlayer, canChain } = state;
    if (state.winner !== null) return local ? '<button data-again>再玩一局</button>' : '';
    if (!task) {
      if (!local && me !== currentPlayer) return '等待转盘';
      const maximum = cap ?? 'light';
      const choices = PartyWheel.tiers.map((tier, index) =>
        `<option value="${tier}" ${tier === state.tier ? 'selected' : ''}
          ${index > PartyWheel.tiers.indexOf(maximum) ? 'disabled' : ''}>${tierNames[tier]}</option>`).join('');
      return `<label>强度 <select id="pwTier">${choices}</select></label>` +
        (canChain ? '<button data-action="pass_bonus">结束本轮</button>' : '') +
        `<button class="ps-primary" data-action="spin">${canChain ? '连锁加转' : '转动转盘'}</button>`;
    }
    const skipLabel = task.special === 'pass' ? '跳过（免记）' : '跳过';
    const redraw = `<button data-action="redraw">换一题 · ${state.tier === 'light' ? '保持轻松' : '降一级'}（免费）</button>`;
    const skip = local
      ? [task.actor, task.partner].map(seat => `<button data-action="skip" data-skip-seat="${seat}">${name(seat)} ${skipLabel}</button>`).join('')
      : `<button data-action="skip">${skipLabel}</button>`;
    if (local || me === task.actor) return redraw + skip + '<button class="ps-primary" data-action="complete">双方已完成</button>';
    return '等待执行者确认' + (PartyWheel.canSkip(state, me) ? redraw + skip : '');
  }

  function draw(spinning = false, previous, fresh = spinning) {
    closeResult();
    if (!state.task) seconds = 0;
    else if (fresh) seconds = 15;
    const { task, sector, currentPlayer, turns, winner, canChain } = state;
    const done = winner !== null;
    const title = done ? '本局结束' : '轮到 ' + name(currentPlayer);
    const selected = sector !== null && deck.sectors[sector];
    const effect = task?.special === 'chain' && state.bonus ? '本轮的加转机会已用完。' : effects[task?.special];
    const taskText = task ? `<small>${selected.label} · ${tierNames[task.tier]}</small>
      <p>${escape(task.text)}</p>
      <small>执行者 ${name(task.actor)} · 搭档 ${name(task.partner)}</small>
      ${task.special ? `<small class="pw-effect">${effect}</small>` : ''}` :
      (canChain ? '<p>连锁已生效。双方可商量是否加转。</p>' : '');
    root.innerHTML = `<section class="ps-panel pw-panel">
      ${preferences()}<small>情趣转盘 · ${done ? '谢谢参与' : '第 ' + (turns[currentPlayer] + 1) + ' / ' + PartyWheel.rounds + ' 轮'}</small>
      <h2>${title}</h2>
      ${done ? '' : `<small>当前强度 · ${tierNames[state.tier]}</small>`}
      ${done ? '' : wheel(sector ?? 0, previous, spinning)}
      <div class="pw-result ${spinning ? 'pw-reveal' : ''}" aria-live="polite">
        ${taskText}${controls()}
      </div>
      <dialog class="pw-full" aria-label="转盘结果">
        <button data-close>收起（<output></output> 秒）</button>
        <button data-freeze>暂停</button>
      </dialog>
      ${local ? `<small>跳过次数 · ${roles.map((role, i) => role + ' ' + localSkips[i]).join(' / ')}</small>` : ''}
      ${notice}${credit}</section>`;
    bindSettings();
    const tier = root.querySelector('#pwTier');
    if (tier) tier.onchange = () => move('set_tier', state.currentPlayer, tier.value);
    root.querySelectorAll('[data-action]').forEach(button => {
      button.onclick = () => move(button.dataset.action, button.dataset.skipSeat === undefined
        ? seatToAct() : Number(button.dataset.skipSeat));
    });
    const again = root.querySelector('[data-again]');
    if (again) again.onclick = setup;
    root.querySelector('.pw-panel').classList.toggle('pw-paused', frozen);
    if (spinning && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      root.querySelector('.pw-dial').onanimationend = showResult;
    } else showResult();
  }

  function setFrozen(value) {
    if (value === frozen) return;
    frozen = value;
    if (value) closeResult();
    else if (state && deck) draw();
    root?.querySelector('.pw-panel')?.classList.toggle('pw-paused', frozen);
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const response = await fetch('/partywheel.json');
      deck = await response.json();
    } catch {
      if (root) {
        root.innerHTML = '<button>词库加载失败，点此重试</button>';
        root.querySelector('button').onclick = load;
      }
      return;
    } finally {
      loading = false;
    }
    if (local) setup();
    else if (root) draw();
  }

  if (local) {
    const pause = document.getElementById('pwPaused');
    bindPartyFreeze(document.getElementById('pwFreeze'), pause, setFrozen);
    load();
  } else {
    window.gameRenderers = window.gameRenderers || new Map();
    window.gameRenderers.set('partywheel', {
      render(next, container, index) {
        const fresh = !!next.task && next.spins !== state?.spins;
        const spinning = fresh && !!state && !state.task;
        const previous = state?.sector ?? 0;
        cap = window.roomCommon?.effectiveCap;
        state = next;
        root = container;
        me = index;
        frozen = !!window.roomCommon?.frozen;
        if (deck) draw(spinning, previous, fresh);
        else {
          seconds = next.task ? 15 : 0;
          load();
        }
      },
      onSafety(common) {
        setFrozen(common.frozen);
        if (cap !== common.effectiveCap) {
          cap = common.effectiveCap;
          if (state && deck && !state.task) draw();
        }
      },
      onReturnToLobby() { closeResult(); seconds = 0; root = state = null; },
    });
  }
})();
