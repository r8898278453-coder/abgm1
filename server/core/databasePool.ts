import mysql from 'mysql2/promise';

/** Canonical application pool lifecycle; db.ts retains compatibility exports. */
let pool: mysql.Pool | null = null;
let isMySqlAvailable = false;
let poolInitPromise: Promise<mysql.Pool | null> | null = null;
let lastFailureTime = 0;
let hasLoggedFailure = false;
const RETRY_COOLDOWN_MS = 60000;

export function isProductionDatabaseMode(): boolean {
  return process.env.NODE_ENV === 'production' || (process.env.IS_PRODUCTION === 'true' && process.env.NODE_ENV !== 'development' && process.env.NODE_ENV !== 'test');
}

export function assertNotProductionFallback(operation: string): void {
  if (isProductionDatabaseMode()) {
    const prodErr: any = new Error(`DATABASE_UNAVAILABLE: Database is unreachable in production mode for operation: ${operation}. In-memory fallback is strictly disabled.`);
    prodErr.code = 'DATABASE_UNAVAILABLE';
    prodErr.status = 503;
    throw prodErr;
  }
}

export function handleDbError(context: string, err: any): never | void {
  const isProd = isProductionDatabaseMode();
  if (isProd) {
    const errMsg = String(err?.message || '');
    const isConnErr =
      err?.code === 'ECONNREFUSED' ||
      err?.code === 'ETIMEDOUT' ||
      err?.code === 'ENOTFOUND' ||
      err?.code === 'PROTOCOL_CONNECTION_LOST' ||
      err?.code === 'DATABASE_UNAVAILABLE' ||
      errMsg.includes('ECONNREFUSED') ||
      errMsg.includes('DATABASE_UNAVAILABLE') ||
      errMsg.includes('connect ECONNREFUSED');

    if (isConnErr) {
      isMySqlAvailable = false;
      if (pool) {
        pool.end().catch(() => {});
        pool = null;
      }
      lastFailureTime = Date.now();
      const prodErr: any = new Error(`DATABASE_UNAVAILABLE: Connection to database failed in production mode (${err?.message || context})`);
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }

    const prodErr: any = new Error(`DATABASE_OPERATION_FAILED: ${context} failed (${err?.message || 'Database operation error'})`);
    prodErr.code = err?.code || 'DATABASE_OPERATION_FAILED';
    prodErr.status = 500;
    throw prodErr;
  }

  if (isMySqlAvailable) {
    console.warn(`[${context}] MySQL error:`, err?.message);
  }
}

export function getDbStatus(): { connected: boolean; provider: 'mysql' | 'in-memory'; configured: boolean } {
  return {
    connected: isMySqlAvailable,
    provider: isMySqlAvailable ? 'mysql' : 'in-memory',
    configured: Boolean(process.env.DB_HOST && process.env.DB_NAME && process.env.DB_USER),
  };
}


let lastConnectionCode:string|undefined;
export function databaseConnectionDiagnostic(){return lastConnectionCode;}
export async function getDbPool(): Promise<mysql.Pool | null> {
  if (pool && isMySqlAvailable) return pool;

  const host = process.env.DB_HOST;
  const user = process.env.DB_USER;
  const password = process.env.DB_PASSWORD;
  const database = process.env.DB_NAME;
  const port = Number(process.env.DB_PORT) || 3306;

  if (!host || !database || !user) {
    if (isProductionDatabaseMode()) {
      const prodErr: any = new Error('DATABASE_UNAVAILABLE: MySQL connection parameters (DB_HOST, DB_NAME, DB_USER) are missing in production mode.');
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }
    return null;
  }

  // If connection recently failed, do not hammer unreachable host on every query
  const now = Date.now();
  if (!isMySqlAvailable && lastFailureTime > 0 && now - lastFailureTime < RETRY_COOLDOWN_MS) {
    if (isProductionDatabaseMode()) {
      const prodErr: any = new Error('DATABASE_UNAVAILABLE: MySQL database is currently unreachable in production mode.');
      prodErr.code = 'DATABASE_UNAVAILABLE';
      prodErr.status = 503;
      throw prodErr;
    }
    return null;
  }

  // If a connection attempt is already in flight, await the same single promise
  if (poolInitPromise) {
    return poolInitPromise;
  }

  poolInitPromise = (async () => {
    let candidatePool: mysql.Pool | null = null;
    try {
      candidatePool = mysql.createPool({
        host,
        user,
        password: password || '',
        database,
        port,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        connectTimeout: 3000,
      });

      // Verify connection before assigning to global pool
      const connection = await candidatePool.getConnection();
      connection.release();

      pool = candidatePool;
      isMySqlAvailable = true;lastConnectionCode=undefined;
      lastFailureTime = 0;
      hasLoggedFailure = false;
      console.log('[Database] Connected to the configured MySQL endpoint');

      return pool;
    } catch (err: any) {
      lastConnectionCode=new Set(['ECONNREFUSED','ETIMEDOUT','ENOTFOUND','EHOSTUNREACH','ENETUNREACH','ER_ACCESS_DENIED_ERROR','ER_BAD_DB_ERROR','ER_NOT_SUPPORTED_AUTH_MODE']).has(err?.code)?err.code:undefined;
      if (!hasLoggedFailure) {
        const code=/^[A-Z0-9_]+$/.test(err?.code||'')?err.code:'CONNECTION_UNAVAILABLE';
        console.warn(`[Database] Connection unavailable (${code}). ${isProductionDatabaseMode()?'Production requests remain blocked.':'Development memory mode only.'}`);
        hasLoggedFailure = true;
      }
      if (candidatePool) {
        candidatePool.end().catch(() => {});
      }
      pool = null;
      isMySqlAvailable = false;
      lastFailureTime = Date.now();
      if (isProductionDatabaseMode()) {
        const prodErr: any = new Error('DATABASE_UNAVAILABLE: Could not connect to configured database in production mode');
        prodErr.code = 'DATABASE_UNAVAILABLE';
        prodErr.status = 503;
        throw prodErr;
      }
      return null;
    } finally {
      poolInitPromise = null;
    }
  })();

  return poolInitPromise;
}

