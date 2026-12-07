// TypeScript port of backend/src/ingestion (OuraParser + processors) for the on-device Android build.
// Reads an Oura data-export ZIP and stores rows in IndexedDB with the same shape the Python API returned.
import { unzipSync } from 'fflate';
import { getDb, putAll } from './db';

type Row = Record<string, string | null>;

const uuid = () =>
    (globalThis.crypto?.randomUUID?.() ??
        'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = (Math.random() * 16) | 0;
            return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
        }));

// ---------------------------------------------------------------------------
// CSV reading (port of IngestionBase._read_csv_robust)
// ---------------------------------------------------------------------------

const stripQuotes = (v: string | null) => (typeof v === 'string' ? v.replace(/^"+|"+$/g, '') : v);

export function readCsvRobust(text: string | undefined, fileName: string): Row[] | null {
    if (text === undefined) return null;
    const lines = text.split(/\r?\n/);
    if (!lines.length || (lines.length === 1 && !lines[0].trim())) return null;

    const header = lines[0].trim().split(';');
    const raw = lines.slice(1);
    const rows: (string | null)[][] = [];

    const lower = fileName.toLowerCase();
    const firstData = raw.find(l => l.trim());
    // Oura files known to have data aligned to the end (missing leading columns).
    if ((lower.includes('dailyactivity.csv') || lower.includes('sleepmodel.csv')) && firstData &&
        header.length > firstData.split(';').length) {
        const offset = header.length - raw[0].split(';').length;
        for (let line of raw) {
            line = line.trim();
            if (!line) continue;
            if (line.startsWith('"') && line.endsWith('"')) line = line.slice(1, -1);
            rows.push([...new Array(offset).fill(null), ...line.split(';')]);
        }
    } else {
        for (let line of raw) {
            line = line.trim();
            if (!line) continue;
            if (line.startsWith('"') && line.endsWith('"')) line = line.slice(1, -1);
            let parts: (string | null)[] = line.split(';');
            if (parts.length === header.length - 1 && header[0] === 'id') parts.unshift(uuid());
            if (parts.length < header.length) parts = parts.concat(new Array(header.length - parts.length).fill(null));
            if (parts.length > header.length) parts = parts.slice(0, header.length);
            rows.push(parts);
        }
    }

    return rows.map(parts => {
        const o: Row = {};
        header.forEach((h, i) => { o[h] = stripQuotes(parts[i] ?? null); });
        return o;
    });
}

// ---------------------------------------------------------------------------
// Value parsing helpers (port of IngestionBase._parse_*)
// ---------------------------------------------------------------------------

const missing = (v: unknown) => v === null || v === undefined || v === '' || (typeof v === 'number' && isNaN(v));

export function parseJsonCol(val: string | null | undefined): any {
    if (missing(val) || val === 'null') return null;
    let s = String(val).replace(/""/g, '"');
    if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);
    try { return JSON.parse(s); } catch { return null; }
}

export function parseFloatVal(val: unknown): number | null {
    if (missing(val)) return null;
    const n = Number(String(val).trim());
    return Number.isNaN(n) ? null : n;
}

export function parseIntVal(val: unknown): number | null {
    const n = parseFloatVal(val);
    return n === null || !Number.isFinite(n) ? null : Math.trunc(n);
}

/** Wall-clock datetime plus the UTC offset it was written with (Python keeps the offset for sequence timestamps). */
interface DT { ms: number; frac: string; offset: string }

const DT_RE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/;

export function parseDT(val: unknown): DT | null {
    if (missing(val)) return null;
    const m = DT_RE.exec(String(val).replace(/"/g, '').trim());
    if (!m) return null;
    const [, y, mo, d, h = '0', mi = '0', s = '0', frac = '', off] = m;
    let offset = '';
    if (off === 'Z') offset = '+00:00';
    else if (off) offset = off.includes(':') ? off : `${off.slice(0, 3)}:${off.slice(3)}`;
    return { ms: Date.UTC(+y, +mo - 1, +d, +h, +mi, +s), frac: frac.slice(0, 6).padEnd(6, '0'), offset };
}

const pad = (n: number, l = 2) => String(n).padStart(l, '0');

function formatWall(ms: number, frac = '000000') {
    const d = new Date(ms);
    const base = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
    return /^0+$/.test(frac) ? base : `${base}.${frac}`;
}

/** Naive ISO string, like SQLAlchemy returned from SQLite (offset dropped, wall clock kept). */
export const naiveIso = (dt: DT | null) => (dt ? formatWall(dt.ms, dt.frac) : null);

/** Aware ISO string, like Python's datetime.isoformat() on a tz-aware value. */
const awareIso = (dt: DT, addSeconds = 0) => formatWall(dt.ms + addSeconds * 1000, dt.frac) + dt.offset;

export function parseDate(val: unknown): string | null {
    const dt = parseDT(val);
    return dt ? formatWall(dt.ms).slice(0, 10) : null;
}

/** Port of _parse_sequence_to_timestamped_list. */
export function parseSequence(val: unknown, start: DT, intervalSeconds: number): any[] | null {
    if (missing(val)) return null;
    let items: any[] | null = null;

    if (typeof val === 'number') val = String(Math.trunc(val));
    if (Array.isArray(val)) items = val;
    else if (typeof val === 'object' && val && 'items' in (val as any)) items = (val as any).items;
    else if (typeof val === 'string') {
        let s = val.trim();
        if (!s) return null;
        s = s.replace(/""/g, '"');
        if (s.startsWith('"') && s.endsWith('"')) s = s.slice(1, -1);

        try {
            const parsed = JSON.parse(s);
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && 'items' in parsed) items = parsed.items;
            else if (Array.isArray(parsed)) items = parsed;
        } catch { /* fall through */ }

        if (items === null && s.trim().startsWith('[')) {
            try {
                // Python-literal lists: single quotes / None / True / False
                const parsed = JSON.parse(s.replace(/'/g, '"').replace(/\bNone\b/g, 'null').replace(/\bTrue\b/g, 'true').replace(/\bFalse\b/g, 'false'));
                if (Array.isArray(parsed)) items = parsed;
            } catch { /* fall through */ }
        }

        if (items === null) {
            const cleaned = s.replace(/["']/g, '');
            if (cleaned.includes(',')) {
                const parts = cleaned.replace(/^\[+|\]+$/g, '').split(',').map(x => x.trim()).filter(Boolean);
                const nums = parts.map(Number);
                if (nums.every(n => !Number.isNaN(n))) items = nums;
            } else {
                // Hypnogram string case: "4422233"
                items = [...cleaned].filter(c => c >= '0' && c <= '9').map(Number);
            }
        }
    }

    if (!items || !items.length) return null;
    return items.map((item, i) => {
        const timestamp = awareIso(start, i * intervalSeconds);
        return item && typeof item === 'object' && !Array.isArray(item)
            ? { ...item, timestamp }
            : { timestamp, value: item };
    });
}

const str = (v: unknown) => (missing(v) ? null : String(v));
const isBlankId = (v: unknown) => missing(v) || String(v).toLowerCase() === 'nan' || String(v).trim() === '';

/** pandas outer merge on 'day' with suffixes ('', '_x'): left-hand columns win on conflicts. */
function mergeOnDay(left: Row[] | null, right: Row[] | null): Row[] | null {
    if (!right?.length) return left;
    if (!left?.length) return right;
    if (!('day' in left[0]) || !('day' in right[0])) return left;
    const byDay = new Map<string, Row[]>();
    for (const r of left) {
        const k = r.day ?? '';
        byDay.set(k, [...(byDay.get(k) ?? []), r]);
    }
    const out: Row[] = left.map(r => ({ ...r }));
    const outByDay = new Map<string, Row[]>();
    out.forEach(r => outByDay.set(r.day ?? '', [...(outByDay.get(r.day ?? '') ?? []), r]));
    for (const r of right) {
        const targets = outByDay.get(r.day ?? '');
        if (targets) {
            for (const t of targets) for (const [k, v] of Object.entries(r)) if (!(k in t)) t[k] = v;
        } else {
            out.push({ ...r });
        }
    }
    return out;
}

const dedupeByDay = (rows: Row[]) => {
    const m = new Map<string, Row>();
    for (const r of rows) m.set(r.day ?? '', r);
    return [...m.values()];
};

// ---------------------------------------------------------------------------
// Processors
// ---------------------------------------------------------------------------

function processSleep(rows: Row[]) {
    const out: any[] = [];
    for (const row of rows) {
        const day = parseDate(row.day);
        if (!day) continue;
        const spo2 = parseJsonCol(row.spo2_percentage);
        out.push({
            id: isBlankId(row.id) ? uuid() : String(row.id),
            day,
            score: parseIntVal(row.score),
            timestamp: null,
            contributors: parseJsonCol(row.contributors),
            optimal_bedtime: parseJsonCol(row.optimal_bedtime),
            recommendation: str(row.recommendation),
            status: str(row.status),
            average_spo2: spo2 && typeof spo2 === 'object' ? parseFloatVal(spo2.average) : null,
            breathing_disturbance_index: parseIntVal(row.breathing_disturbance_index),
        });
    }
    return out;
}

function processSleepSession(rows: Row[]) {
    const out: any[] = [];
    for (const row of rows) {
        if (missing(row.day)) continue;
        let start = parseDT(row.bedtime_start);
        if (!start) {
            const d = parseDate(row.day);
            if (d) start = parseDT(d);
        }
        if (!start) continue;
        const end = parseDT(row.bedtime_end);
        const lba = row.low_battery_alert;
        out.push({
            id: str(row.id) ?? uuid(),
            day: parseDate(row.day),
            start_time: naiveIso(start),
            end_time: naiveIso(end),
            type: str(row.type),
            efficiency: parseIntVal(row.efficiency),
            latency: parseIntVal(row.latency),
            total_sleep_duration: parseIntVal(row.total_sleep_duration),
            deep_sleep_duration: parseIntVal(row.deep_sleep_duration),
            rem_sleep_duration: parseIntVal(row.rem_sleep_duration),
            light_sleep_duration: parseIntVal(row.light_sleep_duration),
            awake_time: parseIntVal(row.awake_time),
            average_heart_rate: parseFloatVal(row.average_heart_rate),
            average_hrv: parseIntVal(row.average_hrv),
            sleep_phase_5_min: parseSequence(row.sleep_phase_5_min, start, 300),
            sleep_phase_30_sec: parseSequence(row.sleep_phase_30_sec, start, 30),
            movement_30_sec: parseSequence(row.movement_30_sec, start, 30),
            hr_data: parseSequence(row.heart_rate, start, 300),
            hrv_data: parseSequence(row.hrv, start, 300),
            readiness: parseJsonCol(row.readiness),
            readiness_score_delta: parseFloatVal(row.readiness_score_delta),
            average_breath: parseFloatVal(row.average_breath),
            bedtime_end: naiveIso(end),
            bedtime_start: naiveIso(start),
            lowest_heart_rate: parseIntVal(row.lowest_heart_rate),
            low_battery_alert: lba ? Boolean(parseIntVal(lba)) : null,
            period: parseIntVal(row.period),
            restless_periods: parseIntVal(row.restless_periods),
            sleep_algorithm_version: str(row.sleep_algorithm_version),
            sleep_score_delta: parseIntVal(row.sleep_score_delta),
            time_in_bed: parseIntVal(row.time_in_bed),
        });
    }
    return out;
}

function processReadiness(rows: Row[]) {
    const out: any[] = [];
    for (const row of dedupeByDay(rows)) {
        const day = parseDate(row.day);
        if (!day) continue;
        out.push({
            id: isBlankId(row.id) ? uuid() : String(row.id),
            day,
            score: parseIntVal(row.score),
            temperature_deviation: parseFloatVal(row.temperature_deviation),
            temperature_trend_deviation: parseFloatVal(row.temperature_trend_deviation),
            contributors: parseJsonCol(row.contributors) ?? {},
            stress_high: parseIntVal(row.stress_high),
            recovery_high: parseIntVal(row.recovery_high),
            day_summary: str(row.day_summary),
        });
    }
    return out;
}

function processResilience(rows: Row[]) {
    const out: any[] = [];
    for (const row of rows) {
        const day = parseDate(row.day);
        if (!day) continue;
        const c = parseJsonCol(row.contributors);
        const f = (k: string) => (c && c[k] !== null && c[k] !== undefined ? Number(c[k]) : null);
        out.push({
            id: str(row.id) ?? uuid(), day, level: str(row.level),
            sleep_recovery: f('sleep_recovery'), daytime_recovery: f('daytime_recovery'), stress: f('stress'),
        });
    }
    return out;
}

function processActivity(rows: Row[]) {
    const out: any[] = [];
    for (const row of dedupeByDay(rows)) {
        let day = parseDate(row.day);
        if (!day && row.timestamp) day = parseDate(row.timestamp);
        if (!day) continue;
        const dayStart = parseDT(day)!; // naive midnight
        out.push({
            id: str(row.id) ?? uuid(),
            day,
            score: parseIntVal(row.score),
            steps: parseIntVal(row.steps),
            total_calories: parseIntVal(row.total_calories),
            active_calories: parseIntVal(row.active_calories),
            average_met: parseFloatVal(row.average_met_minutes),
            equivalent_walking_distance: parseIntVal(row.equivalent_walking_distance),
            contributors: parseJsonCol(row.contributors) ?? {},
            class_5_min: parseSequence(row.class_5_min, dayStart, 300),
            met: parseSequence(row.met, dayStart, 60),
            stress: null,
            high_activity_met_minutes: parseIntVal(row.high_activity_met_minutes),
            high_activity_time: parseIntVal(row.high_activity_time),
            inactivity_alerts: parseIntVal(row.inactivity_alerts),
            low_activity_met_minutes: parseIntVal(row.low_activity_met_minutes),
            low_activity_time: parseIntVal(row.low_activity_time),
            medium_activity_met_minutes: parseIntVal(row.medium_activity_met_minutes),
            medium_activity_time: parseIntVal(row.medium_activity_time),
            meters_to_target: parseIntVal(row.meters_to_target),
            non_wear_time: parseIntVal(row.non_wear_time),
            resting_time: parseIntVal(row.resting_time),
            sedentary_met_minutes: parseIntVal(row.sedentary_met_minutes),
            sedentary_time: parseIntVal(row.sedentary_time),
            target_calories: parseIntVal(row.target_calories),
            target_meters: parseIntVal(row.target_meters),
        });
    }
    return out;
}

/** Daytime stress is merged into the activity rows (creating placeholder rows when needed). */
async function processStress(rows: Row[]) {
    const byDay = new Map<string, any[]>();
    for (const row of rows) {
        const dt = parseDT(row.timestamp);
        if (!dt) continue;
        const day = formatWall(dt.ms).slice(0, 10);
        if (!byDay.has(day)) byDay.set(day, []);
        byDay.get(day)!.push({
            timestamp: awareIso(dt),
            stress: parseIntVal(row.stress_value),
            recovery: parseIntVal(row.recovery_value),
        });
    }
    const db = await getDb();
    const tx = db.transaction('activity', 'readwrite');
    for (const [day, list] of byDay) {
        const existing = await tx.store.get(day);
        await tx.store.put(existing ? { ...existing, stress: list } : { id: uuid(), day, stress: list });
    }
    await tx.done;
}

const processWorkout = (rows: Row[]) => rows.map(row => ({
    id: str(row.id) ?? uuid(),
    day: parseDate(row.day),
    start_time: naiveIso(parseDT(row.start_datetime)),
    end_time: naiveIso(parseDT(row.end_datetime)),
    activity: str(row.activity),
    calories: parseFloatVal(row.calories),
    distance: parseFloatVal(row.distance),
    intensity: str(row.intensity),
    label: str(row.label),
    source: str(row.source),
})).filter(r => r.day);

const processMeditation = (rows: Row[]) => rows.map(row => ({
    id: str(row.id) ?? uuid(),
    day: parseDate(row.day),
    start_time: naiveIso(parseDT(row.start_datetime)),
    end_time: naiveIso(parseDT(row.end_datetime)),
    type: str(row.type),
    mood: str(row.mood),
})).filter(r => r.day);

function processHeartRate(rows: Row[]) {
    const out: any[] = [];
    for (const row of rows) {
        const bpm = parseIntVal(row.bpm);
        const ts = naiveIso(parseDT(row.timestamp));
        if (bpm === null || !ts) continue;
        out.push({ timestamp: ts, bpm, source: row.source || '' });
    }
    return out;
}

function processTemperature(rows: Row[]) {
    const out: any[] = [];
    for (const row of rows) {
        const skin_temp = parseFloatVal(row.skin_temp);
        const ts = naiveIso(parseDT(row.timestamp));
        if (skin_temp === null || !ts) continue;
        out.push({ timestamp: ts, skin_temp });
    }
    return out;
}

const processBattery = (rows: Row[]) => rows.map(row => ({
    timestamp: naiveIso(parseDT(row.timestamp)),
    level: parseIntVal(row.level),
    charging: Boolean(parseIntVal(row.charging)),
    in_charger: Boolean(parseIntVal(row.in_charger)),
})).filter(r => r.timestamp);

const processRingConfig = (rows: Row[]) => rows.map(row => ({
    id: str(row.id) ?? uuid(),
    firmware_version: str(row.firmware_version),
    size: parseIntVal(row.size),
    color: str(row.color),
    hardware_type: str(row.hardware_type),
}));

const processTag = (rows: Row[]) => rows.map(row => ({
    id: str(row.id) ?? uuid(),
    start_time: naiveIso(parseDT(row.start_time)),
    end_time: naiveIso(parseDT(row.end_time)),
    tag_type_code: str(row.tag_type_code),
    comment: str(row.comment),
}));

const processCvAge = (rows: Row[]) => rows.map(row => ({
    id: str(row.id) ?? uuid(),
    day: parseDate(row.day),
    vascular_age: parseIntVal(row.vascular_age),
})).filter(r => r.day);

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export type ProgressFn = (msg: string) => void;

/** Parse an Oura export ZIP and store everything on the device. Returns rows written per table. */
export async function ingestZip(data: ArrayBuffer | Uint8Array, onProgress: ProgressFn = () => {}) {
    const entries = unzipSync(data instanceof Uint8Array ? data : new Uint8Array(data));
    const names = Object.keys(entries).filter(n => !n.endsWith('/'));

    // Find the folder holding the CSVs (exports may be nested).
    const marker = names.find(n => /(^|\/)(dailysleep|dailyactivity)\.csv$/.test(n));
    if (!marker) throw new Error('No Oura CSV files found in the ZIP archive');
    const dir = marker.slice(0, marker.lastIndexOf('/') + 1);

    const decoder = new TextDecoder('utf-8');
    const file = (name: string) => {
        const e = entries[dir + name];
        return e ? decoder.decode(e) : undefined;
    };
    const read = (name: string) => readCsvRobust(file(name), name);

    const counts: Record<string, number> = {};
    const save = async (store: Parameters<typeof putAll>[0], rows: any[]) => {
        if (!rows.length) return;
        onProgress(`Saving ${rows.length} ${store} records...`);
        await putAll(store, rows);
        counts[store] = (counts[store] ?? 0) + rows.length;
    };

    // 1. Sleep: dailysleep + sleeptime + dailyspo2
    const sleep = mergeOnDay(mergeOnDay(read('dailysleep.csv'), read('sleeptime.csv')), read('dailyspo2.csv'));
    if (sleep?.length) await save('sleep', processSleep(sleep));

    // 2. Readiness: dailyreadiness + dailystress
    const readiness = read('dailyreadiness.csv');
    const dstress = read('dailystress.csv');
    if (readiness?.length) await save('readiness', processReadiness(mergeOnDay(readiness, dstress)!));
    else if (dstress?.length) await save('readiness', processReadiness(dstress));

    // 3. Activity, resilience, daytime stress
    const act = read('dailyactivity.csv');
    if (act?.length) await save('activity', processActivity(act));
    const res = read('dailyresilience.csv');
    if (res?.length) await save('resilience', processResilience(res));
    const dayStress = read('daytimestress.csv');
    if (dayStress?.length) {
        onProgress('Merging daytime stress...');
        await processStress(dayStress);
    }

    // 4. File-based processors
    const fileMap: [string, Parameters<typeof putAll>[0], (r: Row[]) => any[]][] = [
        ['sleepmodel.csv', 'sleep_session', processSleepSession],
        ['workout.csv', 'workout', processWorkout],
        ['session.csv', 'meditation', processMeditation],
        ['heartrate.csv', 'heart_rate', processHeartRate],
        ['temperature.csv', 'temperature', processTemperature],
        ['ringconfiguration.csv', 'ring_configuration', processRingConfig],
        ['enhancedtag.csv', 'tag', processTag],
        ['dailycardiovascularage.csv', 'cardiovascular_age', processCvAge],
        ['ringbatterylevel.csv', 'ring_battery', processBattery],
    ];
    for (const [name, store, fn] of fileMap) {
        const rows = read(name);
        if (rows?.length) {
            onProgress(`Processing ${name}...`);
            await save(store, fn(rows));
        }
    }
    return counts;
}
