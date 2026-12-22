/* Espace manager : challenges, résultats détaillés, questionnaires */
(() => {
  const app = $('#app');
  const userBox = $('#userBox');
  let quizzes = [];
  let refreshTimer = null;
  const state = { filter: 'all', search: '', qaFilter: 'all' };

  const STATUS = {
    pending: ['À faire', 'grey'],
    in_progress: ['En cours', 'info'],
    completed: ['Terminé', 'ok'],
    timeout: ['Temps écoulé', 'warn'],
  };
  const statusChip = (s) => `<span class="chip ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
  const scoreColor = (p) => (p >= 70 ? 'var(--green)' : p >= 50 ? 'var(--orange)' : 'var(--rose)');
  const dateFr = (t) => (t ? new Date(t).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const i = document.createElement('textarea');
      i.value = text;
      document.body.appendChild(i);
      i.select();
      document.execCommand('copy');
      i.remove();
    }
    toast('Lien copié');
  }

  // ---------- Routing ----------
  async function route() {
    clearInterval(refreshTimer);
    const h = location.hash.replace(/^#/, '') || '/';
    try {
      await api('/api/admin/me');
    } catch {
      return renderLogin();
    }
    userBox.hidden = false;
    if (!quizzes.length) quizzes = await api('/api/admin/quizzes');
    const m = h.match(/^\/session\/(\d+)/);
    if (m) return renderSession(m[1]);
    if (h.startsWith('/quizzes')) return renderQuizzes();
    renderDashboard();
  }
  window.addEventListener('hashchange', route);

  // ---------- Login ----------
  function renderLogin() {
    userBox.hidden = true;
    app.innerHTML = `
      <div class="wrap" style="padding-top:20px">
        <div class="card hero">
          <div class="hero-icon">${ICON.lock}</div>
          <h1>Espace manager</h1>
          <p class="muted">Connectez-vous pour créer des challenges et consulter les résultats.</p>
          <form id="loginForm" style="text-align:left;margin-top:16px">
            <label class="field"><span>Identifiant</span><input class="input" name="username" autocomplete="username" required value="admin" /></label>
            <label class="field"><span>Mot de passe</span><input class="input" name="password" type="password" autocomplete="current-password" required autofocus /></label>
            <div class="error" id="loginErr"></div>
            <button class="btn btn-primary btn-block">Se connecter</button>
          </form>
        </div>
      </div>`;
    $('#loginForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api('/api/admin/login', { method: 'POST', body: { username: f.get('username'), password: f.get('password') } });
        route();
      } catch (err) {
        $('#loginErr').textContent = err.message;
      }
    };
  }
  $('#logoutBtn').onclick = async () => {
    await api('/api/admin/logout', { method: 'POST' });
    location.hash = '#/';
    route();
  };
  $('#newBtn').onclick = () => openNewModal();

  const tabs = (active) => `
    <div class="tabs" style="max-width:420px;margin-bottom:18px">
      <button class="${active === 'dash' ? 'on' : ''}" onclick="location.hash='#/'">Challenges</button>
      <button class="${active === 'quizzes' ? 'on' : ''}" onclick="location.hash='#/quizzes'">Questionnaires</button>
    </div>`;

  // ---------- Dashboard ----------
  async function renderDashboard() {
    let sessions;
    try {
      sessions = await api('/api/admin/sessions');
    } catch (e) {
      if (e.status === 401) return renderLogin();
      throw e;
    }
    const done = sessions.filter((s) => s.status === 'completed' || s.status === 'timeout');
    const avg = done.length ? Math.round(done.reduce((a, s) => a + s.percent, 0) / done.length) : null;
    const avgTime = done.length ? done.reduce((a, s) => a + s.totalMs, 0) / done.length : null;
    const inProgress = sessions.filter((s) => s.status === 'in_progress').length;

    const list = sessions.filter((s) => {
      if (state.filter === 'todo' && s.status !== 'pending') return false;
      if (state.filter === 'progress' && s.status !== 'in_progress') return false;
      if (state.filter === 'done' && !(s.status === 'completed' || s.status === 'timeout')) return false;
      const q = state.search.toLowerCase();
      return !q || `${s.firstName} ${s.lastName} ${s.email || ''} ${s.quizName}`.toLowerCase().includes(q);
    });

    app.innerHTML = `
      ${tabs('dash')}
      <div class="kpis">
        <div class="kpi" style="--c:var(--rose)"><b>${sessions.length}</b><span>Challenges envoyés</span></div>
        <div class="kpi" style="--c:var(--teal)"><b>${inProgress}</b><span>En cours</span></div>
        <div class="kpi" style="--c:var(--green)"><b>${done.length}</b><span>Terminés</span></div>
        <div class="kpi" style="--c:var(--yellow)"><b>${avg === null ? '—' : avg + ' %'}</b><span>Score moyen${avgTime ? ' · ' + fmtDur(avgTime) : ''}</span></div>
      </div>
      <div class="section-head">
        <h2>Consultants</h2>
        <a class="btn btn-ghost btn-sm" href="/api/admin/export.csv">Exporter CSV</a>
      </div>
      <div class="row" style="grid-template-columns:1fr;margin-bottom:12px">
        <input class="input" id="search" placeholder="Rechercher un consultant…" value="${esc(state.search)}" />
      </div>
      <div class="filters" id="filters">
        ${[['all', 'Tous'], ['todo', 'À faire'], ['progress', 'En cours'], ['done', 'Terminés']].map(([k, l]) => `<button data-f="${k}" class="${state.filter === k ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div class="list">
        ${list.length ? list.map(itemHtml).join('') : `<div class="card empty">${sessions.length ? 'Aucun résultat pour ce filtre.' : 'Aucun challenge pour l’instant.<br><br><button class="btn btn-primary" id="emptyNew">Créer le premier challenge</button>'}</div>`}
      </div>`;

    $('#search').oninput = (e) => {
      state.search = e.target.value;
      clearTimeout(renderDashboard.t);
      renderDashboard.t = setTimeout(async () => {
        const pos = e.target.selectionStart;
        await renderDashboard();
        const s = $('#search');
        s.focus();
        s.setSelectionRange(pos, pos);
      }, 200);
    };
    app.querySelectorAll('#filters button').forEach((b) => (b.onclick = () => ((state.filter = b.dataset.f), renderDashboard())));
    app.querySelectorAll('.item').forEach((el) => (el.onclick = (e) => {
      if (e.target.closest('[data-copy]')) return copy(e.target.closest('[data-copy]').dataset.copy);
      location.hash = '#/session/' + el.dataset.id;
    }));
    const en = $('#emptyNew');
    if (en) en.onclick = () => openNewModal();
    if (inProgress) refreshTimer = setInterval(() => document.activeElement?.id !== 'search' && renderDashboard(), 15000);
  }

  function itemHtml(s) {
    const finished = s.status === 'completed' || s.status === 'timeout';
    const right = finished
      ? `<div class="score-pill" style="color:${scoreColor(s.percent)}">${s.percent} %<small>${s.score}/${s.maxScore}</small></div>`
      : s.status === 'in_progress'
        ? `<div class="score-pill" style="font-size:15px">${s.progress}/${s.total}<small>questions</small></div>`
        : `<button class="btn btn-ghost btn-sm" data-copy="${esc(s.link)}">Copier le lien</button>`;
    return `
      <div class="item" data-id="${s.id}">
        <div><div class="name">${esc(s.firstName)} ${esc(s.lastName)}</div></div>
        ${right}
        <div class="sub">
          ${statusChip(s.status)}
          <span>${esc(s.quizName)}</span>
          ${finished ? `<span>⏱ ${fmtDur(s.totalMs)}</span>` : ''}
          <span>${finished ? 'Terminé ' + dateFr(s.finishedAt) : 'Créé ' + dateFr(s.createdAt)}</span>
        </div>
        ${s.status === 'in_progress' ? `<div class="bar" style="grid-column:1/-1"><i style="width:${(100 * s.progress) / s.total}%;background:var(--grad)"></i></div>` : ''}
      </div>`;
  }

  // ---------- Nouveau challenge ----------
  function openNewModal() {
    const bg = document.createElement('div');
    bg.className = 'modal-bg';
    const q0 = quizzes[0];
    bg.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-head"><h2>Nouveau challenge</h2><button class="btn btn-link" data-close>✕</button></div>
        <form id="newForm">
          <label class="field"><span>Questionnaire</span>
            <select class="input" name="quizId">${quizzes.map((q) => `<option value="${esc(q.id)}">${esc(q.name)} (${q.questionCount} q.)</option>`).join('')}</select>
          </label>
          <div class="row row-2">
            <label class="field"><span>Prénom *</span><input class="input" name="firstName" required autocomplete="off" /></label>
            <label class="field"><span>Nom *</span><input class="input" name="lastName" required autocomplete="off" /></label>
          </div>
          <label class="field"><span>Email (optionnel)</span><input class="input" name="email" type="email" autocomplete="off" placeholder="prenom.nom@jems-group.com" /></label>
          <div class="row row-2">
            <label class="field"><span>Nombre de questions</span>
              <select class="input" name="questionCount" id="qc"></select>
            </label>
            <label class="field"><span>Durée maximale</span>
              <select class="input" name="timeLimitMin">
                <option value="">Sans limite (chronométré)</option>
                <option value="15">15 min</option><option value="30">30 min</option><option value="45">45 min</option>
                <option value="60">1 h</option><option value="90">1 h 30</option><option value="120">2 h</option>
              </select>
            </label>
          </div>
          <label class="check" style="margin-bottom:16px"><input type="checkbox" name="shuffle" checked /> Mélanger l’ordre des questions</label>
          <div class="error" id="newErr"></div>
          <button class="btn btn-primary btn-block">Générer le lien</button>
        </form>
      </div>`;
    document.body.appendChild(bg);
    const close = () => bg.remove();
    bg.addEventListener('click', (e) => (e.target === bg || e.target.closest('[data-close]')) && close());
    const fillCount = (quiz) => {
      const n = quiz?.questionCount || 0;
      const opts = [10, 20, 30, 40, 50].filter((x) => x < n);
      $('#qc', bg).innerHTML = opts.map((x) => `<option value="${x}">${x} questions (tirage aléatoire)</option>`).join('') + `<option value="${n}" selected>Toutes (${n})</option>`;
    };
    fillCount(q0);
    $('[name=quizId]', bg).onchange = (e) => fillCount(quizzes.find((q) => q.id === e.target.value));
    $('[name=firstName]', bg).focus();

    $('#newForm', bg).onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const s = await api('/api/admin/sessions', {
          method: 'POST',
          body: {
            quizId: f.get('quizId'),
            firstName: f.get('firstName'),
            lastName: f.get('lastName'),
            email: f.get('email') || null,
            questionCount: Number(f.get('questionCount')),
            timeLimitMin: f.get('timeLimitMin') ? Number(f.get('timeLimitMin')) : null,
            shuffle: f.get('shuffle') === 'on',
          },
        });
        showCreated(bg, s);
        if (!location.hash.startsWith('#/session')) renderDashboard();
      } catch (err) {
        $('#newErr', bg).textContent = err.message;
      }
    };
  }

  function showCreated(bg, s) {
    const subject = `Challenge ${s.technology} JEMS`;
    const body = `Bonjour ${s.firstName},\n\nJe t'invite à relever le challenge « ${s.quizName} » (${s.total} questions, chronométré).\n\nTon lien personnel : ${s.link}\n\nBon courage !`;
    const mailto = `mailto:${encodeURIComponent(s.email || '')}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    $('.modal', bg).innerHTML = `
      <div class="modal-head"><h2>Lien prêt 🎉</h2><button class="btn btn-link" data-close>✕</button></div>
      <p class="muted">Challenge créé pour <b>${esc(s.firstName)} ${esc(s.lastName)}</b> · ${s.total} questions${s.timeLimitMin ? ' · ' + s.timeLimitMin + ' min max' : ''}. Ce lien est unique et ne peut être utilisé qu’une fois.</p>
      <div class="link-box"><input readonly value="${esc(s.link)}" id="lnk" /><button class="btn btn-primary btn-sm" id="cp">Copier</button></div>
      <div class="row row-2">
        <a class="btn btn-ghost" href="${esc(mailto)}">Envoyer par email</a>
        ${navigator.share ? '<button class="btn btn-ghost" id="shr">Partager…</button>' : `<a class="btn btn-ghost" href="#/session/${s.id}" data-close>Voir le suivi</a>`}
      </div>`;
    $('#cp', bg).onclick = () => copy(s.link);
    $('#lnk', bg).onclick = (e) => e.target.select();
    const shr = $('#shr', bg);
    if (shr) shr.onclick = () => navigator.share({ title: subject, text: body }).catch(() => {});
  }

  // ---------- Détail d'un consultant ----------
  async function renderSession(id) {
    let d;
    try {
      d = await api('/api/admin/sessions/' + id);
    } catch (e) {
      app.innerHTML = `<div class="card empty">${esc(e.message)}<br><br><a href="#/">← Retour</a></div>`;
      return;
    }
    const finished = d.status === 'completed' || d.status === 'timeout';
    const answered = d.questions.filter((q) => q.selected && q.selected.length);
    const times = d.questions.filter((q) => q.timeMs !== null).map((q) => q.timeMs);
    const avgQ = times.length ? times.reduce((a, b) => a + b, 0) / times.length : null;
    const slowest = d.questions.filter((q) => q.timeMs !== null).sort((a, b) => b.timeMs - a.timeMs)[0];
    const C = 2 * Math.PI * 70;
    const errors = d.questions.filter((q) => q.correct === false).length;

    const qaList = d.questions.filter((q) => {
      if (state.qaFilter === 'ko') return q.correct === false && q.selected && q.selected.length;
      if (state.qaFilter === 'ok') return q.correct === true;
      if (state.qaFilter === 'na') return q.selected !== null && !q.selected.length;
      return true;
    });

    app.innerHTML = `
      <a href="#/" class="btn btn-link" style="padding-left:0">← Tous les challenges</a>
      <div class="card">
        <div style="display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start">
          <div>
            <div class="eyebrow">${esc(d.quizName)}</div>
            <h1 style="margin-bottom:4px">${esc(d.firstName)} ${esc(d.lastName)}</h1>
            <div class="muted small" style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">${statusChip(d.status)} ${d.email ? `<a href="mailto:${esc(d.email)}">${esc(d.email)}</a>` : ''} <span>Créé ${dateFr(d.createdAt)}</span>${d.startedAt ? `<span>Démarré ${dateFr(d.startedAt)}</span>` : ''}</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${!finished ? `<button class="btn btn-ghost btn-sm" id="cpl">Copier le lien</button>` : ''}
            <a class="btn btn-ghost btn-sm" href="/api/admin/sessions/${d.id}/export.csv">CSV</a>
            <button class="btn btn-danger btn-sm" id="del">Supprimer</button>
          </div>
        </div>
      </div>

      ${d.status === 'pending' ? `<div class="card empty">Le consultant n’a pas encore démarré le challenge.<div class="link-box" style="max-width:560px;margin:16px auto 0"><input readonly value="${esc(d.link)}" /><button class="btn btn-primary btn-sm" id="cpl2">Copier</button></div></div>` : `
      <div class="row" style="margin-top:16px;grid-template-columns:minmax(0,1fr)">
        <div class="card" style="display:grid;gap:16px;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));align-items:center">
          <div class="ring" style="margin:0 auto">
            <svg viewBox="0 0 160 160"><circle cx="80" cy="80" r="70" stroke="#ececf0" stroke-width="14" fill="none"/>
            ${finished ? `<circle cx="80" cy="80" r="70" stroke="${scoreColor(d.percent)}" stroke-width="14" fill="none" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - d.percent / 100)}"/>` : ''}</svg>
            <div class="val"><div>${finished ? `<b>${d.percent} %</b><span>${d.score} / ${d.maxScore}</span>` : `<b style="font-size:28px">${d.progress}/${d.total}</b><span>en cours…</span>`}</div></div>
          </div>
          <div class="stats" style="margin:0">
            <div class="stat"><b>${finished ? fmtDur(d.totalMs) : '…'}</b><span>Temps total</span></div>
            <div class="stat"><b>${fmtDur(avgQ)}</b><span>Moyenne / question</span></div>
            <div class="stat"><b>${errors}</b><span>Erreurs</span></div>
            <div class="stat"><b>${answered.length}/${d.total}</b><span>Répondues</span></div>
            ${slowest ? `<div class="stat" style="grid-column:1/-1"><b style="font-size:16px">Q${slowest.position + 1} · ${fmtDur(slowest.timeMs)}</b><span>Question la plus longue</span></div>` : ''}
          </div>
        </div>

        <div class="card">
          <h2>Par thème</h2>
          <div style="display:grid;gap:14px">
            ${d.themes.map((t) => {
              const p = Math.round((100 * t.correct) / t.total);
              return `<div><div style="display:flex;justify-content:space-between;font-size:14px;margin-bottom:6px"><b>${esc(t.theme)}</b><span class="muted">${t.correct}/${t.total} · ${p} % · ${fmtDur(t.timeMs)}</span></div><div class="bar"><i style="width:${p}%;background:${scoreColor(p)}"></i></div></div>`;
            }).join('')}
          </div>
        </div>

        <div class="card">
          <div class="section-head" style="margin-top:0"><h2>Réponses détaillées</h2></div>
          <div class="filters" id="qaf">
            ${[['all', 'Toutes'], ['ko', 'Erreurs'], ['ok', 'Correctes'], ['na', 'Non répondues']].map(([k, l]) => `<button data-f="${k}" class="${state.qaFilter === k ? 'on' : ''}">${l}</button>`).join('')}
          </div>
          <div>${qaList.length ? qaList.map(qaHtml).join('') : '<div class="empty">Aucune question.</div>'}</div>
        </div>
      </div>`}`;

    const cp = () => copy(d.link);
    if ($('#cpl')) $('#cpl').onclick = cp;
    if ($('#cpl2')) $('#cpl2').onclick = cp;
    $('#del').onclick = async () => {
      if (!confirm(`Supprimer définitivement le challenge de ${d.firstName} ${d.lastName} et ses réponses ?`)) return;
      await api('/api/admin/sessions/' + d.id, { method: 'DELETE' });
      toast('Challenge supprimé');
      location.hash = '#/';
    };
    app.querySelectorAll('#qaf button').forEach((b) => (b.onclick = () => ((state.qaFilter = b.dataset.f), renderSession(id))));
    if (d.status === 'in_progress') refreshTimer = setInterval(() => renderSession(id), 10000);
  }

  function qaHtml(q) {
    const st = q.selected === null ? 'na' : q.correct ? 'ok' : q.selected.length ? 'ko' : 'na';
    const sel = new Set(q.selected || []);
    const good = new Set(q.answer);
    return `
      <div class="qa">
        <div class="qa-head">
          <span class="qa-num ${st}">${q.position + 1}</span>
          <div class="qa-q">${esc(q.question)}
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">
              <span class="chip grey">${esc(q.theme)}</span>${q.level ? `<span class="chip grey">${esc(q.level)}</span>` : ''}
              ${q.timeMs !== null ? `<span class="chip info">⏱ ${fmtDur(q.timeMs)}</span>` : ''}
              ${q.selected !== null && !q.selected.length ? '<span class="chip warn">Non répondue</span>' : ''}
              ${q.selected === null ? '<span class="chip grey">Pas encore vue</span>' : ''}
            </div>
          </div>
        </div>
        ${q.code ? `<pre class="code">${esc(q.code)}</pre>` : ''}
        <ul class="qa-opts">
          ${q.options.map((o) => {
            const isGood = good.has(o.key), isSel = sel.has(o.key);
            const cls = isGood ? 'good' : isSel ? 'bad' : '';
            const tag = isSel && isGood ? 'Choisie ✓' : isSel ? 'Choisie ✗' : isGood ? 'Bonne réponse' : '';
            return `<li class="${cls}"><b>${o.key}</b><span>${esc(o.text)}</span>${tag ? `<em>${tag}</em>` : ''}</li>`;
          }).join('')}
        </ul>
        ${q.explanation ? `<details class="qa-expl"><summary>Correction</summary><p>${esc(q.explanation)}</p></details>` : ''}
      </div>`;
  }

  // ---------- Questionnaires ----------
  async function renderQuizzes() {
    quizzes = await api('/api/admin/quizzes');
    app.innerHTML = `
      ${tabs('quizzes')}
      <div class="list">
        ${quizzes.map((q) => `
          <div class="card" style="margin:0">
            <div style="display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
              <div><div class="eyebrow">${esc(q.technology)}</div><h2 style="margin:2px 0 4px">${esc(q.name)}</h2><p class="muted small" style="margin:0">${esc(q.description || '')}</p></div>
              <div class="score-pill">${q.questionCount}<small>questions</small></div>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px">${Object.entries(q.themes).map(([t, n]) => `<span class="chip grey">${esc(t)} · ${n}</span>`).join('')}</div>
          </div>`).join('')}
      </div>
      <div class="card" style="margin-top:20px">
        <h2>Importer un questionnaire Excel</h2>
        <p class="muted small">Même modèle que le QCM Databricks : colonnes <b>N°, Thème, Notion, Niveau, Question, Code ou données, Réponse A–D, Bonne(s) réponse(s), Correction</b>. Réimporter avec le même nom et la même technologie met le questionnaire à jour.</p>
        <form id="impForm">
          <div class="row row-2">
            <label class="field"><span>Nom *</span><input class="input" name="name" required placeholder="QCM Data Engineer — Snowflake" /></label>
            <label class="field"><span>Technologie *</span><input class="input" name="technology" required placeholder="Snowflake" /></label>
          </div>
          <label class="field"><span>Description</span><input class="input" name="description" /></label>
          <label class="field"><span>Fichier .xlsx *</span><input class="input" type="file" name="file" accept=".xlsx" required /></label>
          <div class="error" id="impErr"></div>
          <button class="btn btn-primary">Importer</button>
        </form>
      </div>`;
    $('#impForm').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const qs = new URLSearchParams({ name: f.get('name'), technology: f.get('technology'), description: f.get('description') || '' });
      try {
        const r = await api('/api/admin/quizzes/import?' + qs, { method: 'POST', body: f.get('file') });
        toast(`${r.questionCount} questions importées`);
        renderQuizzes();
      } catch (err) {
        $('#impErr').textContent = err.message;
      }
    };
  }

  route();
})();
