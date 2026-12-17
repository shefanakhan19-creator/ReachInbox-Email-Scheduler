import mysql, { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { env } from './env';

// Connection pool. Every query in the code base passes values through `?` placeholders.
export const pool: Pool = mysql.createPool({
  host: env.DB_HOST,
  port: env.DB_PORT,
  user: env.DB_USER,
  password: env.DB_PASSWORD,
  database: env.DB_NAME,
  allowPublicKeyRetrieval: true,
  waitForConnections: true,
  connectionLimit: 20,
  charset: 'utf8mb4',
  timezone: 'Z', // all DATETIME values are UTC
});

type Queryable = Pool | PoolConnection;

/** Run a SELECT and return typed rows. */
export async function rows<T>(sql: string, params: unknown[] = [], conn?: Queryable): Promise<T[]> {
  const [result] = await (conn ?? pool).query<(T & RowDataPacket)[]>(sql, params);
  return result as T[];
}

/** Run INSERT/UPDATE/DELETE and return the result header (insertId, affectedRows...). */
export async function exec(sql: string, params: unknown[] = [], conn?: Queryable): Promise<ResultSetHeader> {
  const [result] = await (conn ?? pool).query<ResultSetHeader>(sql, params);
  return result;
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const out = await fn(conn);
    await conn.commit();
    return out;
  } catch (err) {
    await conn.rollback().catch(() => undefined);
    throw err;
  } finally {
    conn.release();
  }
}
