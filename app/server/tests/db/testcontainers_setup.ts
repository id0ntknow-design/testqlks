import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import pg from 'pg';

const { Pool } = pg;

export type PgPool = pg.Pool;
export type PgPoolClient = pg.PoolClient;

export interface DbTestEnvironment {
  container: StartedPostgreSqlContainer;
  migratorPool: PgPool;
  appRwPool: PgPool;
  reportingRoPool: PgPool;
  teardown: () => Promise<void>;
}

const DB_NAME = 'hotel_ota';
const MIGRATOR_USER = 'db_migrator';
const MIGRATOR_PASSWORD = 'migrator_secret_2026';
const APP_RW_USER = 'app_rw';
const APP_RW_PASSWORD = 'app_rw_secret_2026';
const REPORTING_RO_USER = 'reporting_ro';
const REPORTING_RO_PASSWORD = 'reporting_ro_secret_2026';

function getDatabaseInitDir(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../../../database/init');
}

async function applyInitScripts(migratorPool: PgPool): Promise<void> {
  const initDir = getDatabaseInitDir();
  const entries = await fs.readdir(initDir);
  const sqlFiles = entries.filter((name) => name.endsWith('.sql')).sort((a, b) => a.localeCompare(b));

  if (sqlFiles.length === 0) {
    throw new Error(`No SQL init scripts found in ${initDir}`);
  }

  const client = await migratorPool.connect();
  try {
    for (const fileName of sqlFiles) {
      const fullPath = path.join(initDir, fileName);
      const sql = await fs.readFile(fullPath, 'utf8');
      try {
        await client.query(sql);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Failed executing ${fileName}: ${message}`, { cause: err });
      }
    }
  } finally {
    client.release();
  }
}

function createRolePool(host: string, port: number, user: string, password: string): PgPool {
  return new Pool({
    host,
    port,
    database: DB_NAME,
    user,
    password,
    max: 5,
  });
}

export async function startPostgresTestEnvironment(): Promise<DbTestEnvironment> {
  const container = await new PostgreSqlContainer('postgres:18-alpine')
    .withDatabase(DB_NAME)
    .withUsername(MIGRATOR_USER)
    .withPassword(MIGRATOR_PASSWORD)
    .withEnvironment({
      TZ: 'Asia/Ho_Chi_Minh',
      PGTZ: 'Asia/Ho_Chi_Minh',
    })
    .start();

  const host = container.getHost();
  const port = container.getPort();

  const migratorPool = createRolePool(host, port, MIGRATOR_USER, MIGRATOR_PASSWORD);
  let appRwPool: PgPool | undefined;
  let reportingRoPool: PgPool | undefined;

  try {
    await applyInitScripts(migratorPool);

    appRwPool = createRolePool(host, port, APP_RW_USER, APP_RW_PASSWORD);
    reportingRoPool = createRolePool(host, port, REPORTING_RO_USER, REPORTING_RO_PASSWORD);

    // Sanity check connectivity for both application and reporting roles
    await appRwPool.query('SELECT 1');
    await reportingRoPool.query('SELECT 1');

    const teardown = async (): Promise<void> => {
      await Promise.all([
        appRwPool?.end(),
        reportingRoPool?.end(),
        migratorPool.end(),
      ]);
      await container.stop();
    };

    return {
      container,
      migratorPool,
      appRwPool,
      reportingRoPool,
      teardown,
    };
  } catch (err) {
    await Promise.allSettled([
      appRwPool?.end(),
      reportingRoPool?.end(),
      migratorPool.end(),
      container.stop(),
    ]);
    throw err;
  }
}
