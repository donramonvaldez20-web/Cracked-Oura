// In-app replacement for the Python FastAPI backend, used by the Android build.
// Mirrors the JSON shapes of backend/src/api/routes.py so the UI needs no changes.
import { getDb, kvGet, kvSet, type StoreName } from './db';
import { ingestZip } from './ingest';
import schema from './schema.json';
import defaultDashboard from './defaultDashboard.json';

const UNAVAILABLE = 'Not available in the Android app. Import your Oura export ZIP manually instead.';

const DOMAINS: Record<string, StoreName> = {
    sleep: 'sleep', activity: 'activity', readiness: 'readiness', resilience: 'resilience',
    cardiovascular_age: 'cardiovascular_age', sleep_session: 'sleep_session', workout: 'workout',
    meditation: 'meditation', ring_battery: 'ring_battery', heart_rate: 'heart_rate',
    temperature: 'temperature', ring_configuration: 'ring_configuration', tag: 'tag',
};
const SERIES = new Set(['heart_rate', 'temperature', 'ring_battery']);

/** Keep only the fields the API schemas exposed (drops internal ids where the backend did). */
const pick = (row: any, drop: string[] = ['id']) => {
    if (!row) return null;
    const o = { ...row };
    for (const k of drop) delete o[k];
    return o;
};

const dayRange = (day: string) => IDBKeyRange.bound(`${day}T00:00:00`, `${day}T23:59:59.999999`);

function extractJson(value: any, keyPath: string) {
    // json_extract(col, '$.a.b'): walk the object; arrays accept numeric keys.
    let v = value;
    for (const k of keyPath.split('.')) {
        if (v === null || v === undefined || typeof v !== 'object') return null;
        v = v[k];
    }
    return v === undefined ? null : v;
}

export const localApi = {
    // --- Settings & automation (no Playwright/Oura login on Android) ---
    getSettings: async () => (await kvGet('settings')) ?? { daily_sync_time: '09:00', email: '' },
    saveSettings: async (settings: { daily_sync_time: string; email?: string }) => {
        const cur = await localApi.getSettings();
        await kvSet('settings', { ...cur, daily_sync_time: settings.daily_sync_time, ...(settings.email !== undefined ? { email: settings.email } : {}) });
        return { message: 'Settings saved' };
    },
    clearSession: async () => ({ message: 'Session cleared' }),
    startLogin: async (_email: string): Promise<any> => { throw new Error(UNAVAILABLE); },
    submitOtp: async (_otp: string): Promise<any> => { throw new Error(UNAVAILABLE); },
    requestExport: async (): Promise<any> => { throw new Error(UNAVAILABLE); },
    checkStatus: async () => ({ status: 'idle' as const, message: UNAVAILABLE }),
    downloadExport: async (): Promise<any> => { throw new Error(UNAVAILABLE); },

    uploadZip: async (file: File, onProgress?: (msg: string) => void) => {
        const counts = await ingestZip(await file.arrayBuffer(), onProgress);
        const total = Object.values(counts).reduce((a, b) => a + b, 0);
        return { message: `Ingestion successful (${total} records)`, counts };
    },

    // --- Dashboard data ---
    getDailyData: async (date: string, includeDetails = false) => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid date format. Use YYYY-MM-DD');
        const db = await getDb();
        const [sleep, activity, readiness, resilience, cv, sessions, workouts, meditation, battery] = await Promise.all([
            db.get('sleep', date), db.get('activity', date), db.get('readiness', date), db.get('resilience', date),
            db.get('cardiovascular_age', date),
            db.getAllFromIndex('sleep_session', 'day', date), db.getAllFromIndex('workout', 'day', date),
            db.getAllFromIndex('meditation', 'day', date), db.getAll('ring_battery', dayRange(date)),
        ]);
        const res: any = {
            date,
            sleep: pick(sleep),
            activity: pick(activity),
            readiness: pick(readiness),
            resilience: pick(resilience),
            cardiovascular_age: pick(cv),
            sleep_sessions: sessions,
            workouts,
            meditation,
            ring_battery: battery,
        };
        if (includeDetails) {
            res.heart_rate = await db.getAll('heart_rate', dayRange(date));
            res.temperature = await db.getAll('temperature', dayRange(date));
        } else {
            res.heart_rate = null;
            res.temperature = null;
        }
        return res;
    },

    getQuery: async (path: string, startDate?: string, endDate?: string) => {
        const parts = path.split('.');
        if (parts.length < 2) throw new Error("Invalid path format. Use 'domain.field' or 'domain.field.key'");
        const domain = parts[0].toLowerCase();
        const field = parts[1].toLowerCase();
        const jsonKey = parts.length > 2 ? parts.slice(2).join('.') : null;
        const store = DOMAINS[domain];
        if (!store) throw new Error(`Unknown domain: ${domain}`);
        if (!(schema as any)[domain].some((f: any) => f.name === field)) throw new Error(`Unknown field: ${field} in ${domain}`);

        const db = await getDb();
        let rows: any[];
        let dateKey: string;
        if (SERIES.has(domain)) {
            dateKey = 'timestamp';
            const lo = startDate ? `${startDate}T00:00:00` : undefined;
            const hi = endDate ? `${endDate}T23:59:59.999999` : undefined;
            const range = lo && hi ? IDBKeyRange.bound(lo, hi) : lo ? IDBKeyRange.lowerBound(lo) : hi ? IDBKeyRange.upperBound(hi) : undefined;
            rows = await db.getAll(store, range);
        } else if (domain === 'ring_configuration') {
            return [];
        } else {
            dateKey = domain === 'tag' ? 'start_time' : 'day';
            rows = await db.getAll(store);
            rows = rows.filter(r => r[dateKey] && (!startDate || r[dateKey] >= startDate) && (!endDate || r[dateKey].slice(0, 10) <= endDate));
            if (domain === 'sleep_session') {
                rows = rows.filter(r => r.type === 'long_sleep' || r.type === 'sleep');
                // order by day, type desc  (long_sleep after sleep)
                rows.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.type < b.type ? 1 : a.type > b.type ? -1 : 0));
            } else {
                rows.sort((a, b) => (a[dateKey] < b[dateKey] ? -1 : a[dateKey] > b[dateKey] ? 1 : 0));
            }
        }
        return rows.map(r => {
            const raw = r[field] ?? null;
            return { date: r[dateKey], value: jsonKey ? extractJson(raw, jsonKey) : raw };
        });
    },

    getSchema: async () => schema,

    getTrends: async (metric: string, startDate: string, endDate: string) => localApi.getQuery(metric, startDate, endDate),

    // --- Layout (seeded with the repo's bundled dashboard on first run) ---
    getLayout: async () => (await kvGet('dashboard')) ?? defaultDashboard,
    saveLayout: async (layout: any) => {
        // Like the backend, the saved config is replaced by the fields sent.
        const next: any = {};
        for (const k of ['dashboards', 'activeDashboardId', 'layout', 'widgets']) if (layout[k] != null) next[k] = layout[k];
        await kvSet('dashboard', next);
        return { message: 'Dashboard saved' };
    },

    // --- Chat (needs Ollama/LangChain on a computer) ---
    sendChatMessage: async (_message: string, _history: any[], _context?: any): Promise<any> => {
        throw new Error('AI chat is not available in the Android app.');
    },
};
