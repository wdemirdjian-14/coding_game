import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseQuizXlsx } from './importXlsx.js';
import { notifyCompletion } from './mailer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LETTERS = 'ABCDEF';

export function createApp(db, config) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy || 'loopback');
  app.use(express.json({ limit: '1mb' }));

  const now = () => Date.now();
  const secret = config.sessionSecret || crypto.randomBytes(32).toString('hex');

  // ---------- helpers ----------
  const quizCache = new Map();
  function getQuiz(id) {
    const row = db.prepare('SELECT * FROM quizzes WHERE id = ?').get(id);
    if (!row) return null;
    const cached = quizCache.get(id);
    if (cached && cached.raw === row.questions_json) return cached.quiz;
    const questions = JSON.parse(row.questions_json);
    const quiz = { ...row, questions, byId: new Map(questions.map((q) => [q.id, q])) };
    quizCache.set(id, { raw: row.questions_json, quiz });
    return quiz;
  }

  const isCorrect = (q, selected) => {
    const s = [...new Set(selected)].sort().join(',');
    return s === [...q.answer].sort().join(',');
  };

  function publicUrl(req) {
    return (config.publicUrl || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');
  }

  function sign(payload) {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const mac = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    return `${body}.${mac}`;
  }
  function verify(token) {
    if (!token) return null;
    const [body, mac] = token.split('.');
    if (!body || !mac) return null;
    const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
    if (mac.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null;
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    return payload.exp > now() ? payload : null;
  }
  const readCookie = (req, name) => {
    const m = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(name + '='));
    return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
  };
  const safeEqual = (a, b) => {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  };

  // ---------- session de quiz (logique de jeu) ----------
  function finalize(session, reason = 'completed', base = config.publicUrl) {
    const quiz = getQuiz(session.quiz_id);
    const ids = JSON.parse(session.question_ids_json);
    const answered = db.prepare('SELECT position, is_correct FROM answers WHERE session_id = ?').all(session.id);
    const done = new Set(answered.map((a) => a.position));
    const t = now();
    // questions non traitées (temps écoulé) : enregistrées comme non répondues
    const ins = db.prepare(
      'INSERT OR IGNORE INTO answers (session_id, position, question_id, selected_json, is_correct, time_ms, answered_at) VALUES (?,?,?,?,?,?,?)'
    );
    ids.forEach((qid, pos) => {
      if (!done.has(pos)) {
        const timeMs = pos === session.current_index && session.current_shown_at ? t - session.current_shown_at : 0;
        ins.run(session.id, pos, qid, '[]', 0, timeMs, t);
      }
    });
    const score = answered.reduce((s, a) => s + a.is_correct, 0);
    db.prepare(
      `UPDATE sessions SET status = ?, finished_at = ?, score = ?, max_score = ?, current_index = ? WHERE id = ?`
    ).run(reason, t, score, ids.length, ids.length, session.id);
    const updated = db.prepare('SELECT * FROM sessions WHERE id = ?').get(session.id);
    notifyCompletion(config, updated, quiz, base).catch((e) => console.error('[mail]', e.message));
    return updated;
  }

  function loadSession(token, base) {
    let s = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
    if (!s) return null;
    if (s.status === 'in_progress' && s.time_limit_min && now() > s.started_at + s.time_limit_min * 60000) {
      s = finalize(s, 'timeout', base);
    }
    return s;
  }

  function currentQuestionPayload(s) {
    const quiz = getQuiz(s.quiz_id);
    const ids = JSON.parse(s.question_ids_json);
    const q = quiz.byId.get(ids[s.current_index]);
    const t = now();
    return {
      position: s.current_index,
      total: ids.length,
      theme: q.theme,
      level: q.level,
      question: q.question,
      code: q.code,
      options: q.options.map((text, i) => ({ key: LETTERS[i], text })),
      multiple: q.multiple,
      questionElapsedMs: t - s.current_shown_at,
      globalElapsedMs: t - s.started_at,
      remainingMs: s.time_limit_min ? s.started_at + s.time_limit_min * 60000 - t : null,
    };
  }

  function endPayload(s) {
    return {
      status: s.status,
      firstName: s.first_name,
      score: s.score,
      maxScore: s.max_score,
      percent: s.max_score ? Math.round((100 * s.score) / s.max_score) : 0,
      totalMs: s.finished_at - s.started_at,
    };
  }

  // ---------- API candidat ----------
  app.get('/api/play/:token', (req, res) => {
    const s = loadSession(req.params.token, publicUrl(req));
    if (!s) return res.status(404).json({ error: 'Lien invalide ou expiré' });
    const quiz = getQuiz(s.quiz_id);
    const base = {
      status: s.status,
      firstName: s.first_name,
      lastName: s.last_name,
      quizName: quiz.name,
      technology: quiz.technology,
      questionCount: JSON.parse(s.question_ids_json).length,
      timeLimitMin: s.time_limit_min,
    };
    if (s.status === 'in_progress') return res.json({ ...base, current: currentQuestionPayload(s) });
    if (s.status === 'completed' || s.status === 'timeout') return res.json({ ...base, result: endPayload(s) });
    res.json(base);
  });

  app.post('/api/play/:token/start', (req, res) => {
    const s = loadSession(req.params.token, publicUrl(req));
    if (!s) return res.status(404).json({ error: 'Lien invalide' });
    if (s.status === 'pending') {
      const t = now();
      db.prepare(`UPDATE sessions SET status = 'in_progress', started_at = ?, current_index = 0, current_shown_at = ? WHERE id = ? AND status = 'pending'`).run(t, t, s.id);
    }
    const fresh = loadSession(req.params.token, publicUrl(req));
    if (fresh.status !== 'in_progress') return res.json({ finished: true, result: endPayload(fresh) });
    res.json({ current: currentQuestionPayload(fresh) });
  });

  app.post('/api/play/:token/answer', (req, res) => {
    const s = loadSession(req.params.token, publicUrl(req));
    if (!s) return res.status(404).json({ error: 'Lien invalide' });
    if (s.status !== 'in_progress') return res.json({ finished: true, result: endPayload(s) });

    const { position, selected } = req.body || {};
    if (position !== s.current_index) {
      // double clic / onglet obsolète : on renvoie simplement l'état courant
      return res.json({ current: currentQuestionPayload(s) });
    }
    const quiz = getQuiz(s.quiz_id);
    const ids = JSON.parse(s.question_ids_json);
    const q = quiz.byId.get(ids[s.current_index]);
    const valid = LETTERS.slice(0, q.options.length);
    const sel = Array.isArray(selected) ? [...new Set(selected.map(String).filter((k) => valid.includes(k)))].sort() : [];
    if (!q.multiple && sel.length > 1) return res.status(400).json({ error: 'Une seule réponse attendue' });

    const t = now();
    db.prepare(
      'INSERT OR IGNORE INTO answers (session_id, position, question_id, selected_json, is_correct, time_ms, answered_at) VALUES (?,?,?,?,?,?,?)'
    ).run(s.id, s.current_index, q.id, JSON.stringify(sel), sel.length && isCorrect(q, sel) ? 1 : 0, t - s.current_shown_at, t);

    const next = s.current_index + 1;
    if (next >= ids.length) {
      const done = finalize({ ...s, current_index: next }, 'completed', publicUrl(req));
      return res.json({ finished: true, result: endPayload(done) });
    }
    db.prepare('UPDATE sessions SET current_index = ?, current_shown_at = ? WHERE id = ?').run(next, t, s.id);
    res.json({ current: currentQuestionPayload({ ...s, current_index: next, current_shown_at: t }) });
  });

  // ---------- Auth admin ----------
  const attempts = new Map();
  app.post('/api/admin/login', (req, res) => {
    const ip = req.ip;
    const a = attempts.get(ip) || { n: 0, until: 0 };
    if (a.until > now()) return res.status(429).json({ error: 'Trop de tentatives, réessayez dans une minute' });
    const { username, password } = req.body || {};
    if (!config.adminPassword || !safeEqual(username || '', config.adminUser) || !safeEqual(password || '', config.adminPassword)) {
      a.n += 1;
      if (a.n >= 5) Object.assign(a, { n: 0, until: now() + 60000 });
      attempts.set(ip, a);
      return res.status(401).json({ error: 'Identifiants incorrects' });
    }
    attempts.delete(ip);
    const token = sign({ u: config.adminUser, exp: now() + 12 * 3600 * 1000 });
    res.setHeader('Set-Cookie', `cg_admin=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${12 * 3600}`);
    res.json({ ok: true, user: config.adminUser });
  });

  app.post('/api/admin/logout', (req, res) => {
    res.setHeader('Set-Cookie', 'cg_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  const requireAdmin = (req, res, next) => {
    const p = verify(readCookie(req, 'cg_admin'));
    if (!p) return res.status(401).json({ error: 'Non authentifié' });
    req.admin = p.u;
    next();
  };
  app.use('/api/admin', requireAdmin);

  app.get('/api/admin/me', (req, res) => res.json({ user: req.admin }));

  // ---------- Questionnaires ----------
  app.get('/api/admin/quizzes', (req, res) => {
    const rows = db.prepare('SELECT id FROM quizzes ORDER BY created_at').all();
    res.json(
      rows.map(({ id }) => {
        const q = getQuiz(id);
        const themes = {};
        q.questions.forEach((x) => (themes[x.theme] = (themes[x.theme] || 0) + 1));
        return { id, name: q.name, technology: q.technology, description: q.description, questionCount: q.questions.length, themes };
      })
    );
  });

  app.post('/api/admin/quizzes/import', express.raw({ type: '*/*', limit: '10mb' }), async (req, res) => {
    try {
      const name = String(req.query.name || '').trim();
      const technology = String(req.query.technology || '').trim();
      if (!name || !technology) return res.status(400).json({ error: 'Nom et technologie obligatoires' });
      const questions = await parseQuizXlsx(req.body);
      const id = (technology + '-' + name).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
      db.prepare(
        `INSERT INTO quizzes (id, name, technology, description, questions_json) VALUES (?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, technology = excluded.technology, description = excluded.description, questions_json = excluded.questions_json`
      ).run(id, name, technology, String(req.query.description || '') || null, JSON.stringify(questions));
      res.json({ id, questionCount: questions.length });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // ---------- Challenges (sessions) ----------
  function summarize(s) {
    const quiz = getQuiz(s.quiz_id);
    const total = JSON.parse(s.question_ids_json).length;
    return {
      id: s.id,
      token: s.token,
      firstName: s.first_name,
      lastName: s.last_name,
      email: s.email,
      quizId: s.quiz_id,
      quizName: quiz?.name,
      technology: quiz?.technology,
      status: s.status,
      progress: s.status === 'pending' ? 0 : Math.min(s.current_index, total),
      total,
      timeLimitMin: s.time_limit_min,
      score: s.score,
      maxScore: s.max_score,
      percent: s.max_score ? Math.round((100 * s.score) / s.max_score) : null,
      createdAt: s.created_at,
      startedAt: s.started_at,
      finishedAt: s.finished_at,
      totalMs: s.finished_at && s.started_at ? s.finished_at - s.started_at : null,
    };
  }

  app.get('/api/admin/sessions', (req, res) => {
    const rows = db.prepare('SELECT * FROM sessions ORDER BY created_at DESC').all();
    const base = publicUrl(req);
    res.json(rows.map((s) => ({ ...summarize(loadSession(s.token, base) || s), link: `${base}/q/${s.token}` })));
  });

  app.post('/api/admin/sessions', (req, res) => {
    const { quizId, firstName, lastName, email, questionCount, timeLimitMin, shuffle = true } = req.body || {};
    const quiz = getQuiz(quizId);
    if (!quiz) return res.status(400).json({ error: 'Questionnaire inconnu' });
    if (!String(firstName || '').trim() || !String(lastName || '').trim()) return res.status(400).json({ error: 'Nom et prénom obligatoires' });
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Email invalide' });

    let ids = quiz.questions.map((q) => q.id);
    const n = Number(questionCount) || ids.length;
    if (shuffle || n < ids.length) {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = crypto.randomInt(i + 1);
        [ids[i], ids[j]] = [ids[j], ids[i]];
      }
    }
    ids = ids.slice(0, Math.max(1, Math.min(n, ids.length)));
    if (!shuffle) ids.sort((a, b) => a - b);

    const token = crypto.randomBytes(18).toString('base64url');
    const limit = Number(timeLimitMin) > 0 ? Math.round(Number(timeLimitMin)) : null;
    const r = db
      .prepare(
        `INSERT INTO sessions (token, quiz_id, first_name, last_name, email, time_limit_min, question_ids_json, created_at)
         VALUES (?,?,?,?,?,?,?,?)`
      )
      .run(token, quiz.id, firstName.trim(), lastName.trim(), email ? email.trim() : null, limit, JSON.stringify(ids), now());
    const s = db.prepare('SELECT * FROM sessions WHERE id = ?').get(r.lastInsertRowid);
    res.status(201).json({ ...summarize(s), link: `${publicUrl(req)}/q/${token}` });
  });

  function sessionDetail(s) {
    const quiz = getQuiz(s.quiz_id);
    const ids = JSON.parse(s.question_ids_json);
    const answers = new Map(
      db.prepare('SELECT * FROM answers WHERE session_id = ?').all(s.id).map((a) => [a.position, a])
    );
    const questions = ids.map((qid, pos) => {
      const q = quiz.byId.get(qid) || { id: qid, question: '(question supprimée)', options: [], answer: [] };
      const a = answers.get(pos);
      return {
        position: pos,
        id: q.id,
        theme: q.theme,
        notion: q.notion,
        level: q.level,
        question: q.question,
        code: q.code,
        options: q.options.map((text, i) => ({ key: LETTERS[i], text })),
        answer: q.answer,
        explanation: q.explanation,
        selected: a ? JSON.parse(a.selected_json) : null,
        correct: a ? !!a.is_correct : null,
        timeMs: a ? a.time_ms : null,
      };
    });
    const themes = {};
    for (const q of questions) {
      const t = (themes[q.theme] ||= { theme: q.theme, total: 0, correct: 0, timeMs: 0 });
      t.total += 1;
      if (q.correct) t.correct += 1;
      t.timeMs += q.timeMs || 0;
    }
    return { ...summarize(s), questions, themes: Object.values(themes) };
  }

  app.get('/api/admin/sessions/:id', (req, res) => {
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).json({ error: 'Introuvable' });
    const s = loadSession(row.token, publicUrl(req));
    res.json({ ...sessionDetail(s), link: `${publicUrl(req)}/q/${s.token}` });
  });

  app.delete('/api/admin/sessions/:id', (req, res) => {
    db.prepare('DELETE FROM answers WHERE session_id = ?').run(req.params.id);
    db.prepare('DELETE FROM sessions WHERE id = ?').run(req.params.id);
    res.json({ ok: true });
  });

  const csvCell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[";\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s;
  };
  const csv = (rows) => '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');

  app.get('/api/admin/export.csv', (req, res) => {
    const rows = db.prepare('SELECT * FROM sessions ORDER BY created_at DESC').all().map((s) => summarize(s));
    const out = [['Nom', 'Prénom', 'Email', 'Questionnaire', 'Statut', 'Score', 'Sur', '%', 'Durée (s)', 'Créé le', 'Terminé le']];
    for (const s of rows)
      out.push([s.lastName, s.firstName, s.email, s.quizName, s.status, s.score, s.maxScore, s.percent,
        s.totalMs ? Math.round(s.totalMs / 1000) : '', new Date(s.createdAt).toISOString(), s.finishedAt ? new Date(s.finishedAt).toISOString() : '']);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="coding-game-resultats.csv"');
    res.send(csv(out));
  });

  app.get('/api/admin/sessions/:id/export.csv', (req, res) => {
    const row = db.prepare('SELECT * FROM sessions WHERE id = ?').get(req.params.id);
    if (!row) return res.status(404).end();
    const d = sessionDetail(row);
    const out = [['#', 'Thème', 'Niveau', 'Question', 'Réponse donnée', 'Bonne réponse', 'Correct', 'Temps (s)']];
    for (const q of d.questions)
      out.push([q.position + 1, q.theme, q.level, q.question, (q.selected || []).join(', '), q.answer.join(', '),
        q.correct ? 'oui' : 'non', q.timeMs !== null ? (q.timeMs / 1000).toFixed(1) : '']);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    const fn = `${d.lastName}-${d.firstName}.csv`.normalize('NFD').replace(/[^\w.-]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${fn}"`);
    res.send(csv(out));
  });

  // ---------- Front ----------
  app.get('/healthz', (req, res) => res.json({ ok: true, version: config.version }));
  const pub = path.join(__dirname, '..', 'public');
  app.use(express.static(pub, { index: false, maxAge: 0 }));
  app.get('/q/:token', (req, res) => res.sendFile(path.join(pub, 'quiz.html')));
  app.get(['/admin', '/admin/*'], (req, res) => res.sendFile(path.join(pub, 'admin.html')));
  app.get('/', (req, res) => res.sendFile(path.join(pub, 'index.html')));

  app.use((err, req, res, next) => {
    console.error(err);
    res.status(500).json({ error: 'Erreur serveur' });
  });

  return app;
}
