/* Parcours candidat : accueil → questions chronométrées → écran de fin */
(() => {
  const token = location.pathname.split('/').pop();
  const app = $('#app');
  const bottom = $('#bottomBar');
  const nextBtn = $('#nextBtn');
  const skipBtn = $('#skipBtn');
  const gTimer = $('#globalTimer');

  let info = null; // infos de session
  let cur = null; // question courante
  let selected = new Set();
  let clock = null; // { t0, q0, g0, remaining0 }
  let ticker = null;
  let busy = false;

  const base = `/api/play/${encodeURIComponent(token)}`;

  async function load() {
    try {
      info = await api(base);
    } catch (e) {
      return renderError(e.status === 404 ? 'Ce lien n’est pas valide. Vérifiez l’adresse reçue ou contactez votre manager JEMS.' : e.message);
    }
    if (info.current) return showQuestion(info.current);
    if (info.result) return renderEnd(info.result);
    renderWelcome();
  }

  function renderError(msg) {
    app.innerHTML = `<div class="card hero"><div class="hero-icon">${ICON.lock}</div><h1>Oups</h1><p class="muted">${esc(msg)}</p></div>`;
  }

  function renderWelcome() {
    const limit = info.timeLimitMin ? `<b>${info.timeLimitMin} minutes</b> maximum : à la fin du temps, le questionnaire est envoyé automatiquement.` : `Pas de limite : mais <b>le temps est mesuré</b>, globalement et pour chaque question.`;
    app.innerHTML = `
      <div class="card hero">
        <div class="hero-icon">${ICON.code}</div>
        <div class="eyebrow">Challenge ${esc(info.technology)}</div>
        <h1>Bonjour ${esc(info.firstName)} 👋</h1>
        <p class="muted">Vous êtes invité(e) à relever le <b>${esc(info.quizName)}</b>.</p>
        <ul class="rules">
          <li><span class="ic" style="background:var(--rose)">${info.questionCount}</span><span><b>${info.questionCount} questions</b> à choix multiples. Certaines ont plusieurs bonnes réponses : c’est indiqué.</span></li>
          <li><span class="ic" style="background:var(--orange)">⏱</span><span>${limit}</span></li>
          <li><span class="ic" style="background:var(--yellow)">→</span><span>Pas de retour en arrière, et pas de correction pendant le test : avancez jusqu’au bout.</span></li>
          <li><span class="ic" style="background:var(--teal)">✓</span><span>Votre score s’affiche à la fin. Le détail est transmis à votre manager JEMS.</span></li>
        </ul>
        <button class="btn btn-primary btn-block" id="startBtn">Démarrer le challenge</button>
        <p class="small muted" style="margin-top:12px">Le chronomètre démarre dès que vous cliquez.</p>
      </div>`;
    $('#startBtn').onclick = async (ev) => {
      ev.target.disabled = true;
      try {
        const r = await api(base + '/start', { method: 'POST' });
        r.finished ? renderEnd(r.result) : showQuestion(r.current);
      } catch (e) {
        ev.target.disabled = false;
        toast(e.message);
      }
    };
  }

  function showQuestion(q) {
    cur = q;
    selected = new Set();
    clock = { t0: performance.now(), q0: q.questionElapsedMs, g0: q.globalElapsedMs, r0: q.remainingMs };
    const pct = Math.round((q.position / q.total) * 100);
    app.innerHTML = `
      <div class="progress-label"><span>Question ${q.position + 1} / ${q.total}</span><span>${pct} %</span></div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="card q-card">
        <div class="q-meta">
          <span style="display:flex;gap:6px;flex-wrap:wrap"><span class="chip">${esc(q.theme)}</span>${q.level ? `<span class="chip grey">${esc(q.level)}</span>` : ''}</span>
          <span class="timer" id="qTimer" title="Temps sur cette question">${ICON.clock}<span>00:00</span></span>
        </div>
        <p class="q-text">${esc(q.question)}</p>
        ${q.code ? `<pre class="code">${esc(q.code)}</pre>` : ''}
        ${q.multiple ? `<div class="hint">Plusieurs réponses possibles : cochez toutes les bonnes.</div>` : ''}
        <div class="opts" role="${q.multiple ? 'group' : 'radiogroup'}">
          ${q.options.map((o) => `<button type="button" class="opt ${q.multiple ? 'multi' : ''}" data-k="${o.key}" aria-pressed="false"><span class="k">${o.key}</span><span class="t">${esc(o.text)}</span></button>`).join('')}
        </div>
      </div>`;
    app.querySelectorAll('.opt').forEach((b) => (b.onclick = () => toggle(b.dataset.k)));
    nextBtn.textContent = q.position + 1 === q.total ? 'Valider et terminer' : 'Valider';
    nextBtn.disabled = true;
    bottom.hidden = false;
    gTimer.hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    startTicker();
  }

  function toggle(k) {
    if (cur.multiple) selected.has(k) ? selected.delete(k) : selected.add(k);
    else selected = new Set([k]);
    app.querySelectorAll('.opt').forEach((b) => b.setAttribute('aria-pressed', selected.has(b.dataset.k)));
    nextBtn.disabled = selected.size === 0;
  }

  function startTicker() {
    clearInterval(ticker);
    const tick = () => {
      const d = performance.now() - clock.t0;
      const qt = $('#qTimer span');
      if (qt) qt.textContent = fmtClock(clock.q0 + d);
      if (clock.r0 !== null && clock.r0 !== undefined) {
        const rem = clock.r0 - d;
        gTimer.innerHTML = `${ICON.clock}<span>${fmtClock(rem)}</span>`;
        gTimer.classList.toggle('low', rem < 60000);
        gTimer.title = 'Temps restant';
        if (rem <= 0) {
          clearInterval(ticker);
          load(); // le serveur clôture la session
        }
      } else {
        gTimer.innerHTML = `${ICON.clock}<span>${fmtClock(clock.g0 + d)}</span>`;
        gTimer.title = 'Temps total';
      }
    };
    tick();
    ticker = setInterval(tick, 250);
  }

  async function submit(sel) {
    if (busy) return;
    busy = true;
    nextBtn.disabled = true;
    skipBtn.disabled = true;
    try {
      const r = await api(base + '/answer', { method: 'POST', body: { position: cur.position, selected: [...sel] } });
      r.finished ? renderEnd(r.result) : showQuestion(r.current);
    } catch (e) {
      toast(e.message);
      nextBtn.disabled = selected.size === 0;
    } finally {
      busy = false;
      skipBtn.disabled = false;
    }
  }
  nextBtn.onclick = () => submit(selected);
  skipBtn.onclick = () => {
    if (confirm('Passer cette question ? Elle sera comptée comme non répondue.')) submit([]);
  };

  function renderEnd(r) {
    clearInterval(ticker);
    bottom.hidden = true;
    gTimer.hidden = true;
    const C = 2 * Math.PI * 70;
    const color = r.percent >= 70 ? 'var(--green)' : r.percent >= 50 ? 'var(--orange)' : 'var(--rose)';
    app.innerHTML = `
      <div class="card hero">
        <div class="eyebrow">${r.status === 'timeout' ? 'Temps écoulé' : 'Challenge terminé'}</div>
        <h1>Merci ${esc(r.firstName)} !</h1>
        <div class="ring">
          <svg viewBox="0 0 160 160"><circle cx="80" cy="80" r="70" stroke="#ececf0" stroke-width="14" fill="none"/>
          <circle id="arc" cx="80" cy="80" r="70" stroke="${color}" stroke-width="14" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="transition:stroke-dashoffset 1.2s ease"/></svg>
          <div class="val"><div><b>${r.percent} %</b><span>${r.score} / ${r.maxScore} bonnes réponses</span></div></div>
        </div>
        <div class="stats">
          <div class="stat"><b>${r.score}/${r.maxScore}</b><span>Score global</span></div>
          <div class="stat"><b>${fmtDur(r.totalMs)}</b><span>Temps total</span></div>
        </div>
        <div class="card" style="background:var(--bg);box-shadow:none;text-align:left;display:flex;gap:12px;align-items:flex-start">
          <span class="chip ok" style="flex:none">${ICON.check.replace('<svg', '<svg width="14" height="14"')}</span>
          <span>Vos réponses ont bien été <b>envoyées à votre manager JEMS</b>. Il reviendra vers vous très prochainement pour en discuter.</span>
        </div>
        <p class="small muted" style="margin-top:16px">Vous pouvez fermer cette page.</p>
      </div>`;
    setTimeout(() => {
      const arc = $('#arc');
      if (arc) arc.setAttribute('stroke-dashoffset', C * (1 - r.percent / 100));
    }, 80);
  }

  // Raccourcis clavier (desktop) : A-F pour choisir, Entrée pour valider
  document.addEventListener('keydown', (e) => {
    if (!cur || bottom.hidden) return;
    const k = e.key.toUpperCase();
    if (cur.options.some((o) => o.key === k)) toggle(k);
    if (e.key === 'Enter' && !nextBtn.disabled) nextBtn.click();
  });

  load();
})();
