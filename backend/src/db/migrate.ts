import fs from 'fs';
import path from 'path';
import mysql from 'mysql2/promise';
import { env } from '../config/env';
import { logger } from '../utils/logger';

/** Create the database if needed and apply sql/schema.sql (all statements are IF NOT EXISTS). */
export async function runMigrations(): Promise<void> {
  const admin = await mysql.createConnection({
    host: env.DB_HOST,
    port: env.DB_PORT,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    allowPublicKeyRetrieval: true,
    multipleStatements: true,
  });
  try {
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.query(`USE \`${env.DB_NAME}\``);
    const sql = fs.readFileSync(path.resolve(__dirname, '../../sql/schema.sql'), 'utf8');
    await admin.query(sql);
    logger.info('Database schema is up to date', { database: env.DB_NAME });
  } finally {
    await admin.end();
  }
}

if (require.main === module) {
  runMigrations()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}
