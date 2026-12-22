import nodemailer from 'nodemailer';

let transport;
const fmt = (ms) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
};

/** Prévient le(s) manager(s) JEMS à la fin d'un challenge. Sans configuration SMTP : simple log. */
export async function notifyCompletion(config, s, quiz, base) {
  const pct = s.max_score ? Math.round((100 * s.score) / s.max_score) : 0;
  const summary = `${s.first_name} ${s.last_name} a terminé « ${quiz.name} » : ${s.score}/${s.max_score} (${pct} %) en ${fmt(s.finished_at - s.started_at)}${s.status === 'timeout' ? ' (temps écoulé)' : ''}.`;
  console.log('[challenge terminé]', summary);
  if (!config.smtp.host || !config.notifyTo) return;
  transport ||= nodemailer.createTransport({
    host: config.smtp.host,
    port: config.smtp.port,
    secure: config.smtp.port === 465,
    auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
  });
  const link = base ? `${base}/admin#/session/${s.id}` : '';
  await transport.sendMail({
    from: config.smtp.from,
    to: config.notifyTo,
    subject: `[Coding Game] ${s.first_name} ${s.last_name} — ${s.score}/${s.max_score} (${pct} %)`,
    text: `${summary}\n\nDétail des réponses : ${link}`,
  });
}
