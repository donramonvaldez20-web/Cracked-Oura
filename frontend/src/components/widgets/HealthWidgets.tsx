// Purpose-built health widgets: readable summaries of the daily data (scores, contributors,
// sleep stages, daytime heart rate, stress, workouts and key stats).
import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

export const SCORE_COLORS = { sleep: '#8AB4F8', readiness: '#4ade80', activity: '#f87171' } as const;

const LABELS: Record<string, string> = {
    // sleep
    total_sleep: 'Total sleep', efficiency: 'Efficiency', restfulness: 'Restfulness', rem_sleep: 'REM sleep',
    deep_sleep: 'Deep sleep', latency: 'Latency', timing: 'Timing',
    // readiness
    resting_heart_rate: 'Resting heart rate', hrv_balance: 'HRV balance', body_temperature: 'Body temperature',
    recovery_index: 'Recovery index', sleep_balance: 'Sleep balance', previous_night: 'Previous night',
    previous_day_activity: 'Previous day activity', activity_balance: 'Activity balance', sleep_regularity: 'Sleep regularity',
    // activity
    stay_active: 'Stay active', move_every_hour: 'Move every hour', meet_daily_targets: 'Meet daily targets',
    training_frequency: 'Training frequency', training_volume: 'Training volume', recovery_time: 'Recovery time',
};

export const prettyLabel = (key: string) =>
    LABELS[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

/** Score bands used for contributor status. */
export function scoreStatus(v: number | null | undefined) {
    if (v === null || v === undefined) return { label: '—', color: '#71717a' };
    if (v >= 85) return { label: 'Optimal', color: '#4ade80' };
    if (v >= 70) return { label: 'Good', color: '#8AB4F8' };
    if (v >= 60) return { label: 'Fair', color: '#facc15' };
    return { label: 'Pay attention', color: '#f87171' };
}

const hm = (seconds?: number | null) => {
    if (seconds === null || seconds === undefined) return '—';
    const m = Math.round(seconds / 60);
    return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
const mins = (seconds?: number | null) => (seconds === null || seconds === undefined ? '—' : `${Math.round(seconds / 60)} min`);
/** "2026-12-06T23:55:00(+02:00)" -> "23:55" (wall-clock time as recorded by the ring). */
const clock = (ts?: string | null) => (ts && ts.length >= 16 ? ts.slice(11, 16) : '—');
const minuteOfDay = (ts: string) => +ts.slice(11, 13) * 60 + +ts.slice(14, 16);
const num = (v: any, digits = 0) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(digits) : '—');

const Empty = ({ children = 'No data for this day' }: { children?: React.ReactNode }) => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{children}</div>
);

// ---------------------------------------------------------------------------
// Score rings (Sleep / Readiness / Activity side by side)
// ---------------------------------------------------------------------------

function Ring({ value, color, label, size = 88 }: { value?: number | null; color: string; label: string; size?: number }) {
    const r = size / 2 - 7;
    const c = 2 * Math.PI * r;
    const pct = Math.max(0, Math.min(100, value ?? 0)) / 100;
    return (
        <div className="flex flex-col items-center gap-1.5">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label} ${value ?? 'no data'}`}>
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" className="text-secondary" strokeWidth={7} />
                <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={7} strokeLinecap="round"
                    strokeDasharray={`${c * pct} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
                <text x="50%" y="50%" dominantBaseline="central" textAnchor="middle" className="fill-foreground"
                    style={{ fontSize: size * 0.3, fontWeight: 700 }}>{value ?? '—'}</text>
            </svg>
            <span className="text-xs font-medium text-muted-foreground">{label}</span>
        </div>
    );
}

export function ScoresRow({ data }: { data: any }) {
    return (
        <div className="flex h-full items-center justify-around">
            <Ring label="Readiness" value={data?.readiness?.score} color={SCORE_COLORS.readiness} />
            <Ring label="Sleep" value={data?.sleep?.score} color={SCORE_COLORS.sleep} />
            <Ring label="Activity" value={data?.activity?.score} color={SCORE_COLORS.activity} />
        </div>
    );
}

// ---------------------------------------------------------------------------
// Contributors: labeled bars with a status word
// ---------------------------------------------------------------------------

export function ContributorsList({ contributors, color }: { contributors: Record<string, number> | null | undefined; color?: string }) {
    const entries = Object.entries(contributors ?? {}).filter(([, v]) => typeof v === 'number');
    if (!entries.length) return <Empty />;
    return (
        <div className="flex h-full flex-col justify-center gap-3 overflow-auto">
            {entries.map(([key, value]) => {
                const st = scoreStatus(value);
                return (
                    <div key={key} className="space-y-1">
                        <div className="flex items-baseline justify-between text-sm">
                            <span>{prettyLabel(key)}</span>
                            <span className="text-xs font-medium" style={{ color: st.color }}>{st.label}</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-secondary">
                            <div className="h-1.5 rounded-full" style={{ width: `${Math.min(100, value)}%`, background: color ?? st.color }} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Key stats tiles
// ---------------------------------------------------------------------------

type Tile = { label: string; value: string; hint?: string };

function Tiles({ tiles, header }: { tiles: Tile[]; header?: React.ReactNode }) {
    return (
        <div className="flex h-full flex-col gap-3 overflow-auto">
            {header}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {tiles.map(t => (
                    <div key={t.label} className="rounded-lg bg-secondary/40 px-3 py-2">
                        <div className="text-[11px] uppercase tracking-wide text-muted-foreground">{t.label}</div>
                        <div className="text-lg font-semibold leading-tight">{t.value}</div>
                        {t.hint && <div className="text-[11px] text-muted-foreground">{t.hint}</div>}
                    </div>
                ))}
            </div>
        </div>
    );
}

export function StatsTiles({ data, preset }: { data: any; preset: string }) {
    const s = data?.sleep_session;
    const sleep = data?.sleep;
    const r = data?.readiness;
    const a = data?.activity;
    const res = Array.isArray(data?.resilience) ? data.resilience[0] : data?.resilience;

    if (preset === 'sleep') {
        if (!s && !sleep) return <Empty />;
        return <Tiles tiles={[
            { label: 'Total sleep', value: hm(s?.total_sleep_duration) },
            { label: 'Time in bed', value: hm(s?.time_in_bed), hint: s ? `${clock(s.bedtime_start)} – ${clock(s.bedtime_end)}` : undefined },
            { label: 'Efficiency', value: s?.efficiency != null ? `${s.efficiency}%` : '—' },
            { label: 'Latency', value: mins(s?.latency) },
            { label: 'Lowest heart rate', value: s?.lowest_heart_rate != null ? `${s.lowest_heart_rate} bpm` : '—' },
            { label: 'Average HRV', value: s?.average_hrv != null ? `${s.average_hrv} ms` : '—' },
            { label: 'Breathing rate', value: s?.average_breath != null ? `${num(s.average_breath, 1)} /min` : '—' },
            { label: 'Blood oxygen', value: sleep?.average_spo2 != null ? `${num(sleep.average_spo2, 1)}%` : '—' },
            { label: 'Breathing disturbance', value: sleep?.breathing_disturbance_index != null ? String(sleep.breathing_disturbance_index) : '—' },
        ]} />;
    }

    if (preset === 'readiness') {
        if (!r && !s) return <Empty />;
        const t = r?.temperature_deviation;
        return <Tiles tiles={[
            { label: 'Resting heart rate', value: s?.lowest_heart_rate != null ? `${s.lowest_heart_rate} bpm` : '—' },
            { label: 'HRV', value: s?.average_hrv != null ? `${s.average_hrv} ms` : '—' },
            { label: 'Body temperature', value: typeof t === 'number' ? `${t >= 0 ? '+' : ''}${t.toFixed(1)} °C` : '—', hint: 'vs. your baseline' },
            { label: 'Stressed', value: mins(r?.stress_high) },
            { label: 'Restored', value: mins(r?.recovery_high) },
            { label: 'Day', value: r?.day_summary ? prettyLabel(r.day_summary) : '—' },
            { label: 'Resilience', value: res?.level ? prettyLabel(res.level) : '—' },
        ]} />;
    }

    if (preset === 'activity') {
        if (!a) return <Empty />;
        const goal = a.target_calories;
        const pct = goal ? Math.min(100, Math.round(((a.active_calories ?? 0) / goal) * 100)) : null;
        return <Tiles
            header={goal ? (
                <div className="space-y-1">
                    <div className="flex justify-between text-sm">
                        <span>Activity goal</span>
                        <span className="text-muted-foreground">{a.active_calories ?? 0} / {goal} kcal</span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-secondary">
                        <div className="h-2 rounded-full" style={{ width: `${pct}%`, background: SCORE_COLORS.activity }} />
                    </div>
                </div>
            ) : undefined}
            tiles={[
                { label: 'Steps', value: a.steps != null ? a.steps.toLocaleString() : '—' },
                { label: 'Total burn', value: a.total_calories != null ? `${a.total_calories} kcal` : '—' },
                { label: 'Walking distance', value: a.equivalent_walking_distance != null ? `${(a.equivalent_walking_distance / 1000).toFixed(1)} km` : '—' },
                { label: 'High activity', value: mins(a.high_activity_time) },
                { label: 'Medium activity', value: mins(a.medium_activity_time) },
                { label: 'Low activity', value: hm(a.low_activity_time) },
                { label: 'Inactive time', value: hm(a.sedentary_time) },
                { label: 'Inactivity alerts', value: a.inactivity_alerts != null ? String(a.inactivity_alerts) : '—' },
            ]} />;
    }

    // "today": a compact mix
    return <Tiles tiles={[
        { label: 'Total sleep', value: hm(s?.total_sleep_duration) },
        { label: 'Resting heart rate', value: s?.lowest_heart_rate != null ? `${s.lowest_heart_rate} bpm` : '—' },
        { label: 'HRV', value: s?.average_hrv != null ? `${s.average_hrv} ms` : '—' },
        { label: 'Body temperature', value: typeof r?.temperature_deviation === 'number' ? `${r.temperature_deviation >= 0 ? '+' : ''}${r.temperature_deviation.toFixed(1)} °C` : '—' },
        { label: 'Steps', value: a?.steps != null ? a.steps.toLocaleString() : '—' },
        { label: 'Active burn', value: a?.active_calories != null ? `${a.active_calories} kcal` : '—' },
    ]} />;
}

// ---------------------------------------------------------------------------
// Sleep stages (hypnogram + breakdown)
// ---------------------------------------------------------------------------

const STAGES = [
    { code: 4, key: 'awake_time', label: 'Awake', color: '#fbbf24' },
    { code: 3, key: 'rem_sleep_duration', label: 'REM', color: '#a78bfa' },
    { code: 2, key: 'light_sleep_duration', label: 'Light', color: '#60a5fa' },
    { code: 1, key: 'deep_sleep_duration', label: 'Deep', color: '#4f46e5' },
];

export function SleepStages({ session }: { session: any }) {
    const phases: number[] = useMemo(
        () => (session?.sleep_phase_5_min ?? []).map((p: any) => Number(p.value)).filter((v: number) => v >= 1 && v <= 4),
        [session],
    );
    if (!session) return <Empty>No sleep recorded for this night</Empty>;

    const W = 600, ROW = 22, H = ROW * 4;
    const total = STAGES.reduce((sum, st) => sum + (session[st.key] ?? 0), 0) || 1;

    return (
        <div className="flex h-full flex-col gap-3">
            {phases.length > 0 ? (
                <div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" preserveAspectRatio="none" role="img" aria-label="Sleep stages over the night">
                        {STAGES.map((st, row) => (
                            <line key={st.code} x1={0} x2={W} y1={row * ROW + ROW / 2} y2={row * ROW + ROW / 2} stroke="currentColor" className="text-border" strokeDasharray="2 4" />
                        ))}
                        {phases.map((code, i) => {
                            const row = STAGES.findIndex(s => s.code === code);
                            const w = W / phases.length;
                            return <rect key={i} x={i * w} y={row * ROW + 3} width={w + 0.5} height={ROW - 6} rx={2} fill={STAGES[row].color} />;
                        })}
                    </svg>
                    <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                        <span>{clock(session.bedtime_start)}</span>
                        <span>{clock(session.bedtime_end)}</span>
                    </div>
                </div>
            ) : (
                <div className="text-xs text-muted-foreground">No stage timeline in this export.</div>
            )}
            <div className="space-y-2">
                {STAGES.map(st => {
                    const sec = session[st.key];
                    const pct = sec != null ? Math.round((sec / total) * 100) : null;
                    return (
                        <div key={st.code} className="flex items-center gap-3 text-sm">
                            <span className="h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: st.color }} />
                            <span className="w-14">{st.label}</span>
                            <div className="h-1.5 flex-1 rounded-full bg-secondary">
                                <div className="h-1.5 rounded-full" style={{ width: `${pct ?? 0}%`, background: st.color }} />
                            </div>
                            <span className="w-16 text-right tabular-nums">{hm(sec)}</span>
                            <span className="w-9 text-right text-xs text-muted-foreground tabular-nums">{pct != null ? `${pct}%` : ''}</span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Simple day line chart (0:00 – 24:00)
// ---------------------------------------------------------------------------

function DayLine({ points, color, unit }: { points: { m: number; v: number }[]; color: string; unit: string }) {
    const W = 600, H = 140, P = 4;
    const vs = points.map(p => p.v);
    const lo = Math.min(...vs), hi = Math.max(...vs);
    const span = Math.max(1, hi - lo);
    const x = (m: number) => (m / 1440) * W;
    const y = (v: number) => P + (1 - (v - lo) / span) * (H - 2 * P);
    // Break the line where readings are more than 30 min apart.
    const segments: string[] = [];
    let cur = '';
    points.forEach((p, i) => {
        const gap = i > 0 && p.m - points[i - 1].m > 30;
        cur += `${!cur || gap ? 'M' : 'L'}${x(p.m).toFixed(1)},${y(p.v).toFixed(1)} `;
        if (gap) { segments.push(cur); cur = `M${x(p.m).toFixed(1)},${y(p.v).toFixed(1)} `; }
    });
    segments.push(cur);
    return (
        <div>
            <svg viewBox={`0 0 ${W} ${H}`} className="h-32 w-full" preserveAspectRatio="none" role="img" aria-label="Values across the day">
                {[6, 12, 18].map(h => <line key={h} x1={x(h * 60)} x2={x(h * 60)} y1={0} y2={H} stroke="currentColor" className="text-border" strokeDasharray="2 4" />)}
                <path d={segments.join(' ')} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
            </svg>
            <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
            </div>
            <div className="sr-only">{`Range ${lo}–${hi} ${unit}`}</div>
        </div>
    );
}

export function DayHeartRate({ date }: { date?: string }) {
    const [hr, setHr] = useState<any[] | null>(null);
    useEffect(() => {
        if (!date) return;
        let alive = true;
        api.getDailyData(date, true).then(d => alive && setHr(d.heart_rate ?? [])).catch(() => alive && setHr([]));
        return () => { alive = false; };
    }, [date]);

    if (hr === null) return <Empty>Loading…</Empty>;
    if (!hr.length) return <Empty>No heart rate readings for this day</Empty>;
    const points = hr.map(r => ({ m: minuteOfDay(r.timestamp), v: r.bpm }));
    const bpms = points.map(p => p.v);
    const avg = Math.round(bpms.reduce((a, b) => a + b, 0) / bpms.length);
    return (
        <div className="flex h-full flex-col gap-2">
            <div className="flex gap-6 text-sm">
                <div><span className="text-muted-foreground">Low </span><b>{Math.min(...bpms)}</b></div>
                <div><span className="text-muted-foreground">Avg </span><b>{avg}</b></div>
                <div><span className="text-muted-foreground">High </span><b>{Math.max(...bpms)}</b> <span className="text-xs text-muted-foreground">bpm</span></div>
            </div>
            <DayLine points={points} color="#f87171" unit="bpm" />
        </div>
    );
}

// ---------------------------------------------------------------------------
// Daytime stress
// ---------------------------------------------------------------------------

export function StressDay({ data }: { data: any }) {
    const list: any[] = data?.activity?.stress ?? [];
    const r = data?.readiness;
    const W = 600, H = 100;
    return (
        <div className="flex h-full flex-col gap-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
                <div><span className="text-muted-foreground">Stressed </span><b>{mins(r?.stress_high)}</b></div>
                <div><span className="text-muted-foreground">Restored </span><b>{mins(r?.recovery_high)}</b></div>
                {r?.day_summary && <div><span className="text-muted-foreground">Day </span><b>{prettyLabel(r.day_summary)}</b></div>}
            </div>
            {list.length ? (
                <div>
                    <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full" preserveAspectRatio="none" role="img" aria-label="Stress and recovery across the day">
                        <line x1={0} x2={W} y1={H / 2} y2={H / 2} stroke="currentColor" className="text-border" />
                        {list.map((p, i) => {
                            const x = (minuteOfDay(p.timestamp) / 1440) * W;
                            const w = (15 / 1440) * W - 1;
                            const s = Math.min(100, p.stress ?? 0) / 100 * (H / 2 - 2);
                            const rc = Math.min(100, p.recovery ?? 0) / 100 * (H / 2 - 2);
                            return (
                                <g key={i}>
                                    <rect x={x} y={H / 2 - s} width={w} height={s} fill="#fb923c" />
                                    <rect x={x} y={H / 2} width={w} height={rc} fill="#2dd4bf" />
                                </g>
                            );
                        })}
                    </svg>
                    <div className="mt-1 flex justify-between text-[11px] text-muted-foreground">
                        <span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span>
                    </div>
                    <div className="mt-1 flex gap-4 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#fb923c]" />Stress</span>
                        <span className="flex items-center gap-1"><span className="h-2 w-2 rounded-sm bg-[#2dd4bf]" />Recovery</span>
                    </div>
                </div>
            ) : <Empty>No daytime stress readings for this day</Empty>}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Workouts & sessions
// ---------------------------------------------------------------------------

const durationBetween = (a?: string | null, b?: string | null) => {
    if (!a || !b) return null;
    const d = (Date.parse(b.slice(0, 19)) - Date.parse(a.slice(0, 19))) / 1000;
    return Number.isFinite(d) && d > 0 ? d : null;
};

export function WorkoutsList({ data }: { data: any }) {
    const items = [
        ...(data?.workouts ?? []).map((w: any) => ({ ...w, kind: 'workout' })),
        ...(data?.meditation ?? []).map((m: any) => ({ ...m, kind: 'session', activity: m.type })),
    ].sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? ''));
    if (!items.length) return <Empty>No workouts or sessions this day</Empty>;
    return (
        <div className="flex h-full flex-col divide-y overflow-auto">
            {items.map((w, i) => {
                const dur = durationBetween(w.start_time, w.end_time);
                const details = [
                    dur ? mins(dur) : null,
                    w.calories ? `${Math.round(w.calories)} kcal` : null,
                    w.distance ? `${(w.distance / 1000).toFixed(1)} km` : null,
                    w.intensity ? prettyLabel(w.intensity) : null,
                    w.mood ? `Mood: ${prettyLabel(w.mood)}` : null,
                ].filter(Boolean).join(' · ');
                return (
                    <div key={w.id ?? i} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                            <div className="truncate text-sm font-medium">{prettyLabel(w.label || w.activity || w.kind)}</div>
                            <div className="truncate text-xs text-muted-foreground">{details}</div>
                        </div>
                        <div className={cn('shrink-0 text-xs text-muted-foreground tabular-nums')}>{clock(w.start_time)}–{clock(w.end_time)}</div>
                    </div>
                );
            })}
        </div>
    );
}
