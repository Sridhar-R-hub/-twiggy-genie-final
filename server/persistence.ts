import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Pool, type PoolClient } from 'pg';
import { store } from './store.ts';

type State = ReturnType<typeof store.exportState>;
type Key = keyof State;
const tables = [
  ['users', 'twiggy_users', 'user_id'],
  ['carts', 'twiggy_carts', 'user_id'],
  ['confirmations', 'twiggy_confirmations', 'confirmation_id'],
  ['orders', 'twiggy_orders', 'order_id'],
  ['groupOrders', 'twiggy_groups', 'share_code'],
  ['proofLedger', 'twiggy_proofs', 'receipt_id'],
  ['firewallLog', 'twiggy_firewall', 'source_id'],
] as const;
const url = process.env.DATABASE_URL?.trim();
const pool = url ? new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000 }) : null;
export const storageMode = pool ? 'postgres' : 'memory';
const LOCK = 761393401; // Transaction-scoped, cross-process writer lock.
let queue = Promise.resolve();

export async function initializePersistence() {
  if (!pool) {
    if (process.env.NODE_ENV === 'production') throw new Error('DATABASE_URL is required in production');
    return;
  }
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    await c.query('SELECT pg_advisory_xact_lock($1)', [LOCK]);
    await c.query(fs.readFileSync(path.resolve('migrations/001_commerce.sql'), 'utf8'));
    await c.query('COMMIT');
  } catch (e) { await c.query('ROLLBACK'); throw e; }
  finally { c.release(); }
}
export async function storageHealthy() {
  if (pool) await pool.query('SELECT 1');
  return true;
}
export async function closePersistence() { await pool?.end(); }

function rowId(key: Key, field: string, value: Record<string, unknown>) {
  return key === 'firewallLog' ? `${value.source_type}:${value.source_id}` : String(value[field]);
}
function rows(state: State, key: Key, field: string) {
  return new Map((state[key] as unknown as Record<string,unknown>[]).map(v => [rowId(key,field,v), JSON.stringify(v)]));
}
async function load(c: PoolClient): Promise<State> {
  const query = 'SELECT ' + tables.map(([key, table]) =>
    `COALESCE((SELECT jsonb_agg(data) FROM ${table}), '[]'::jsonb) AS "${key}"`).join(', ');
  const result = (await c.query(query)).rows[0] as State;
  result.firewallLog.sort((a,b) => b.neutralized_at.localeCompare(a.neutralized_at));
  return result;
}
async function flush(c: PoolClient, before: State, after: State) {
  // Upsert parents first. Only changed entities are written; no wholesale table replacement.
  for (const [key, table, field] of tables) {
    const prev = rows(before,key,field), next = rows(after,key,field);
    const changed = [...next].filter(([id,json]) => prev.get(id) !== json).map(([id,json]) => ({id,data:JSON.parse(json)}));
    if (changed.length) await c.query(
      `INSERT INTO ${table}(id,data) SELECT id,data FROM jsonb_to_recordset($1::jsonb) AS r(id text,data jsonb)
        ON CONFLICT(id) DO UPDATE SET data=excluded.data`, [JSON.stringify(changed)]);
  }
  for (const [key, table, field] of [...tables].reverse()) {
    const prev=rows(before,key,field), next=rows(after,key,field);
    const removed=[...prev.keys()].filter(id=>!next.has(id));
    if (removed.length) await c.query(`DELETE FROM ${table} WHERE id=ANY($1::text[])`,[removed]);
  }
}

/**
 * Run one synchronous domain operation atomically. In Postgres, refresh state under a
 * transaction-scoped advisory lock, apply changes, commit before responding.
 * No LLM/network wait occurs inside the lock. A global lock is deliberately simple
 * for a small hackathon catalog; per-user aggregates are the future scaling path.
 */
export function withState<T>(work: () => T): Promise<T> {
  const job = queue.then(async () => {
    if (!pool) {
      const before=structuredClone(store.exportState());
      try { return structuredClone(work()); }
      catch(e) { store.importState(before); throw e; }
    }
    const c=await pool.connect();
    let before: State | undefined;
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock($1)',[LOCK]);
      before=await load(c);
      store.importState(structuredClone(before));
      const value=structuredClone(work());
      await flush(c,before,store.exportState());
      await c.query('COMMIT');
      return value;
    } catch(e) {
      await c.query('ROLLBACK').catch(()=>{});
      if(before) store.importState(before);
      throw e;
    } finally { c.release(); }
  });
  queue=job.then(()=>{},()=>{});
  return job;
}
