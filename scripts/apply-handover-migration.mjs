import 'dotenv/config';
import mysql from 'mysql2/promise';

if (!process.env.DATABASE_URL) throw Error('DATABASE_URL required');
const db = await mysql.createConnection({ uri: process.env.DATABASE_URL, ssl: { minVersion: 'TLSv1.2', rejectUnauthorized: true } });
try {
  const fields = [
    { name: 'custodyOfficerName', type: 'varchar(255)', definition: "varchar(255) NOT NULL DEFAULT ''" },
    { name: 'handoverSequence', type: 'int', definition: 'int NOT NULL DEFAULT 0' },
    { name: 'handoverYear', type: 'varchar(4)', definition: 'varchar(4)' },
  ];
  for (const field of fields) {
    const [columns] = await db.query('SELECT COLUMN_TYPE columnType,IS_NULLABLE nullable FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?', ['app_settings', field.name]);
    if (!columns.length) await db.query(`ALTER TABLE app_settings ADD COLUMN \`${field.name}\` ${field.definition}`);
    else if (columns[0].columnType !== field.type && !(field.type === 'int' && /^int(?:\(11\))?$/.test(columns[0].columnType))) throw Error('Unexpected schema for ' + field.name);
  }
  console.log('Handover settings and numbering schema ready; existing business records preserved.');
} finally { await db.end(); }
