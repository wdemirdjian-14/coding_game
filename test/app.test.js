import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb, seedQuizzes } from '../src/db.js';
import { createApp } from '../src/app.js';
import { parseQuizXlsx } from '../src/importXlsx.js';
import ExcelJS from 'exceljs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const bank = JSON.parse(fs.readFileSync(path.join(root, 'data/quizzes/databricks-data-engineer.json'), 'utf8'));
let server, base, cookie;
const config = { adminUser: 'admin', adminPassword: 'secret', sessionSecret: 'x', publicUrl: '', smtp: {}, version: 'test' };

const call = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, headers: res.headers, json: await res.json().catch(() => null) };
};

before(async () => {
  const db = openDb(':memory:');
  seedQuizzes(db, path.join(root, 'data/quizzes'));
  server = createApp(db, config).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

test('la banque Databricks est complète', () => {
  assert.equal(bank.questions.length, 84);
  for (const q of bank.questions) {
    assert.equal(q.options.length, 4);
    assert.ok(q.answer.every((a) => 'ABCD'.includes(a)));
  }
});

test('admin : refus sans auth puis connexion', async () => {
  assert.equal((await call('GET', '/api/admin/sessions')).status, 401);
  assert.equal((await call('POST', '/api/admin/login', { username: 'admin', password: 'bad' })).status, 401);
  const ok = await call('POST', '/api/admin/login', { username: 'admin', password: 'secret' });
  assert.equal(ok.status, 200);
  cookie = ok.headers.get('set-cookie').split(';')[0];
});

test('parcours complet : création, réponses, score, détail admin', async () => {
  const c = await call('POST', '/api/admin/sessions', { quizId: bank.slug, firstName: 'Ada', lastName: 'Lovelace', questionCount: 5 });
  assert.equal(c.status, 201);
  const token = c.json.link.split('/q/')[1];
  const saved = cookie;
  cookie = null; // le candidat n'est pas authentifié

  const info = await call('GET', `/api/play/${token}`);
  assert.equal(info.json.status, 'pending');
  assert.equal(info.json.questionCount, 5);

  let r = await call('POST', `/api/play/${token}/start`);
  const byText = new Map(bank.questions.map((q) => [q.question, q]));
  let expected = 0;
  for (let i = 0; i < 5; i++) {
    const cur = r.json.current;
    assert.equal(cur.position, i);
    assert.equal(cur.answer, undefined, 'la bonne réponse ne doit jamais être envoyée au candidat');
    assert.equal(cur.explanation, undefined);
    const q = byText.get(cur.question);
    const sel = i % 2 === 0 ? q.answer : i === 1 ? [] : ['A', 'B', 'C', 'D'].filter((k) => !q.answer.includes(k)).slice(0, q.multiple ? 2 : 1);
    if (i % 2 === 0) expected++;
    r = await call('POST', `/api/play/${token}/answer`, { position: i, selected: sel });
  }
  assert.equal(r.json.finished, true);
  assert.equal(r.json.result.score, expected);
  assert.equal(r.json.result.maxScore, 5);

  // lien à usage unique : plus de questions après la fin
  const again = await call('POST', `/api/play/${token}/start`);
  assert.equal(again.json.finished, true);

  cookie = saved;
  const d = await call('GET', `/api/admin/sessions/${c.json.id}`);
  assert.equal(d.json.status, 'completed');
  assert.equal(d.json.questions.length, 5);
  assert.equal(d.json.questions.filter((q) => q.correct).length, expected);
  assert.ok(d.json.questions.every((q) => typeof q.timeMs === 'number'));
  assert.ok(d.json.themes.length >= 1);

  const csv = await fetch(base + '/api/admin/export.csv', { headers: { cookie } });
  assert.match(await csv.text(), /Lovelace/);
});

test('rejoue protégé : position obsolète ignorée', async () => {
  const c = await call('POST', '/api/admin/sessions', { quizId: bank.slug, firstName: 'A', lastName: 'B', questionCount: 3 });
  const token = c.json.link.split('/q/')[1];
  await call('POST', `/api/play/${token}/start`);
  await call('POST', `/api/play/${token}/answer`, { position: 0, selected: ['A'] });
  const dup = await call('POST', `/api/play/${token}/answer`, { position: 0, selected: ['B'] });
  assert.equal(dup.json.current.position, 1);
});

test('import Excel au format du modèle', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('QCM');
  ws.addRow(['Titre']);
  ws.addRow(['N°', 'Thème', 'Notion', 'Niveau', 'Question', 'Code ou données', 'Réponse A', 'Réponse B', 'Réponse C', 'Réponse D', 'Bonne(s) réponse(s)', 'Correction']);
  ws.addRow([1, 'SQL', 'x', 'Essentiel', 'Q1 ?', null, 'a', 'b', 'c', 'd', 'B', 'car']);
  ws.addRow([2, 'SQL', 'y', 'Expert', 'Q2 ?', 'SELECT 1', 'a', 'b', 'c', 'd', 'A, C', null]);
  const qs = await parseQuizXlsx(await wb.xlsx.writeBuffer());
  assert.equal(qs.length, 2);
  assert.deepEqual(qs[1].answer, ['A', 'C']);
  assert.equal(qs[1].multiple, true);
  assert.equal(qs[1].code, 'SELECT 1');
});
