import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { openDb, seedQuizzes } from './db.js';
import { createApp } from './app.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

const config = {
  port: Number(env.PORT || 3000),
  dbFile: env.DB_FILE || path.join(root, 'var', 'coding-game.db'),
  adminUser: env.ADMIN_USER || 'admin',
  adminPassword: env.ADMIN_PASSWORD || '',
  sessionSecret: env.SESSION_SECRET || '',
  publicUrl: env.PUBLIC_URL || '',
  // derrière nginx + docker : 'loopback,uniquelocal' pour lire la vraie IP client
  trustProxy: env.TRUST_PROXY || 'loopback',
  version: env.APP_VERSION || pkg.version,
  notifyTo: env.NOTIFY_TO || '',
  smtp: {
    host: env.SMTP_HOST || '',
    port: Number(env.SMTP_PORT || 587),
    user: env.SMTP_USER || '',
    pass: env.SMTP_PASS || '',
    from: env.SMTP_FROM || 'coding-game@jems-group.com',
  },
};

if (!config.adminPassword) console.warn('⚠️  ADMIN_PASSWORD non défini : la connexion administrateur est désactivée.');

const db = openDb(config.dbFile);
seedQuizzes(db, path.join(root, 'data', 'quizzes'));
createApp(db, config).listen(config.port, () =>
  console.log(`JEMS Coding Game v${config.version} — http://localhost:${config.port}`)
);
