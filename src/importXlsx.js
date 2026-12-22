import ExcelJS from 'exceljs';

const cellText = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map((t) => t.text).join('');
    if (v.text !== undefined) return String(v.text);
    if (v.result !== undefined) return String(v.result);
  }
  return String(v);
};

const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z]/g, '');

/**
 * Lit un fichier Excel au format du modèle "QCM corrigé" :
 * N° | Thème | Notion | Niveau | Question | Code ou données | Réponse A..D | Bonne(s) réponse(s) | Correction
 * La ligne d'en-tête est détectée automatiquement (première ligne contenant "Question").
 */
export async function parseQuizXlsx(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.worksheets[0];
  if (!ws) throw new Error('Classeur vide');

  let headerRow = null;
  let cols = {};
  ws.eachRow((row, n) => {
    if (headerRow) return;
    const map = {};
    row.eachCell((c, i) => (map[norm(cellText(c.value))] = i));
    if (map.question) {
      headerRow = n;
      cols = map;
    }
  });
  if (!headerRow) throw new Error('En-tête introuvable : une colonne "Question" est attendue');

  const find = (...keys) => {
    for (const k of keys) for (const [name, i] of Object.entries(cols)) if (name.startsWith(k)) return i;
    return null;
  };
  const c = {
    id: cols.n ?? cols.no ?? cols.numero ?? null,
    theme: find('theme'),
    notion: find('notion'),
    level: find('niveau'),
    question: find('question'),
    code: find('code'),
    options: ['reponsea', 'reponseb', 'reponsec', 'reponsed', 'reponsee', 'reponsef'].map((k) => find(k)).filter(Boolean),
    answer: find('bonne'),
    explanation: find('correction', 'explication'),
  };
  if (!c.answer || c.options.length < 2) throw new Error('Colonnes "Réponse A/B…" et "Bonne(s) réponse(s)" attendues');

  const questions = [];
  for (let n = headerRow + 1; n <= ws.rowCount; n++) {
    const row = ws.getRow(n);
    const get = (i) => (i ? cellText(row.getCell(i).value).trim() : '');
    const question = get(c.question);
    const answerRaw = get(c.answer);
    if (!question || !/^[A-F](\s*,\s*[A-F])*$/i.test(answerRaw)) continue; // ignore lignes vides / en-têtes répétés
    const options = c.options.map(get).filter(Boolean);
    const answer = answerRaw.toUpperCase().split(',').map((s) => s.trim());
    questions.push({
      id: Number(get(c.id)) || questions.length + 1,
      theme: get(c.theme) || 'Général',
      notion: get(c.notion) || null,
      level: get(c.level) || null,
      question,
      code: get(c.code) || null,
      options,
      answer,
      multiple: answer.length > 1,
      explanation: get(c.explanation) || null,
    });
  }
  if (!questions.length) throw new Error('Aucune question valide trouvée');
  const ids = new Set(questions.map((q) => q.id));
  if (ids.size !== questions.length) questions.forEach((q, i) => (q.id = i + 1));
  return questions;
}
