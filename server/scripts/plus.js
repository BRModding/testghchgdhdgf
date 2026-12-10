// Give or remove Plus for a user:  node scripts/plus.js <username> [on|off]
'use strict';
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const [name, mode = 'on'] = process.argv.slice(2);
if (!name) { console.error('usage: node scripts/plus.js <username> [on|off]'); process.exit(1); }
const dir = path.resolve(process.env.DATA_DIR || path.join(__dirname, '..', 'data'));
const db = new DatabaseSync(path.join(dir, 'bands.db'));
const r = db.prepare('UPDATE users SET premium = ? WHERE username = ?').run(mode === 'off' ? 0 : 1, name);
console.log(r.changes ? `${name}: Plus ${mode === 'off' ? 'removed' : 'granted'}` : `No user named ${name}`);
