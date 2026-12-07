// On-device storage for the Android build (replaces the Python backend's SQLite database).
// Uses IndexedDB, which is persistent inside the Android WebView.
import { openDB, type IDBPDatabase } from 'idb';

export const DAILY_STORES = ['sleep', 'activity', 'readiness', 'resilience', 'cardiovascular_age'] as const;
export const SESSION_STORES = ['sleep_session', 'workout', 'meditation'] as const;
export const SERIES_STORES = ['heart_rate', 'temperature', 'ring_battery'] as const;
export const OTHER_STORES = ['ring_configuration', 'tag'] as const;
export const KV_STORE = 'kv';

export type StoreName =
    | typeof DAILY_STORES[number]
    | typeof SESSION_STORES[number]
    | typeof SERIES_STORES[number]
    | typeof OTHER_STORES[number];

let dbPromise: Promise<IDBPDatabase> | null = null;

export function getDb(): Promise<IDBPDatabase> {
    if (!dbPromise) {
        dbPromise = openDB('cracked-oura', 1, {
            upgrade(db) {
                // Daily summaries: one row per day (upserted on day, like the backend).
                for (const s of DAILY_STORES) db.createObjectStore(s, { keyPath: 'day' });
                // Sessions: keyed by id, looked up by day.
                for (const s of SESSION_STORES) {
                    const store = db.createObjectStore(s, { keyPath: 'id' });
                    store.createIndex('day', 'day');
                }
                // Time series: keyed by naive ISO timestamp (sorts lexically = chronologically).
                for (const s of SERIES_STORES) db.createObjectStore(s, { keyPath: 'timestamp' });
                db.createObjectStore('ring_configuration', { keyPath: 'id' });
                const tag = db.createObjectStore('tag', { keyPath: 'id' });
                tag.createIndex('start_time', 'start_time');
                db.createObjectStore(KV_STORE);
            },
        });
    }
    return dbPromise;
}

/** Insert-or-replace a batch of rows in a single transaction. */
export async function putAll(store: StoreName, rows: any[]) {
    if (!rows.length) return;
    const db = await getDb();
    const CHUNK = 5000;
    for (let i = 0; i < rows.length; i += CHUNK) {
        const tx = db.transaction(store, 'readwrite');
        for (const r of rows.slice(i, i + CHUNK)) tx.store.put(r);
        await tx.done;
    }
}

export async function kvGet<T = any>(key: string): Promise<T | undefined> {
    return (await getDb()).get(KV_STORE, key);
}

export async function kvSet(key: string, value: any) {
    await (await getDb()).put(KV_STORE, value, key);
}
