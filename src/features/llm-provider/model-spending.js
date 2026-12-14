// The ledger belongs to one ST account on this origin. Never store messages,
// models, or connection details. Dates are UTC, amounts integer nano-USD.
let settingsOf = () => ({});
let accountOf = () => '';

export function configureSpending(settings, account) {
    settingsOf = settings;
    accountOf = account;
}

const SCALE = 1e9;
const refused = reason => Object.assign(new Error(`Model spending limit: ${reason}. No call sent.`), { kind: 'budget' });

function ledgerKey() {
    const handle = accountOf();
    if (!handle) throw refused('account unavailable');
    return 'vecttauri:spending:v1:' + handle;
}

function readLedger(key, date) {
    const raw = globalThis.localStorage.getItem(key);
    const month = date.slice(0, 7);
    const data = raw === null ? { month, days: {} } : JSON.parse(raw);
    if (!/^\d{4}-\d{2}$/.test(data.month) || !data.days || typeof data.days !== 'object' || Array.isArray(data.days)) {
        throw refused('invalid ledger');
    }
    if (data.month > month) throw refused('check the device date');
    if (data.month < month) return { month, days: {} };
    for (const [day, entry] of Object.entries(data.days)) {
        if (!day.startsWith(month + '-') || !Number.isSafeInteger(entry.amount) || entry.amount < 0 ||
            !Number.isSafeInteger(entry.unknown) || entry.unknown < 0) throw refused('invalid ledger entry');
    }
    return data;
}

const today = () => new Date().toISOString().slice(0, 10);
const monthTotal = ledger => Object.values(ledger.days).reduce((sum, day) => sum + day.amount, 0);

export function spendingSummary() {
    try {
        const date = today();
        const ledger = readLedger(ledgerKey(), date);
        return {
            dayUsd: (ledger.days[date]?.amount ?? 0) / SCALE,
            monthUsd: monthTotal(ledger) / SCALE,
            unknownCalls: Object.values(ledger.days).reduce((sum, day) => sum + day.unknown, 0),
        };
    } catch {
        return null;
    }
}

function units(value) {
    const amount = Math.round(Number(value ?? 0) * SCALE);
    if (!Number.isSafeInteger(amount) || amount < 0 || (Number(value) && !amount)) throw refused('invalid USD amount');
    return amount;
}

// Hold the Web Lock only during read/modify/write, never across network I/O.
// A crash or missing price leaves the reservation in place.
async function reserve(daily, monthly, amount, signal) {
    if (!amount) throw refused('set a positive USD reserve per call');
    try {
        const key = ledgerKey();
        const locks = globalThis.navigator?.locks;
        if (!locks) throw refused('Web Locks unavailable');
        const date = await locks.request(key, signal ? { signal } : {}, () => {
            const day = today();
            const ledger = readLedger(key, day);
            const entry = ledger.days[day] ??= { amount: 0, unknown: 0 };
            if (daily && entry.amount + amount > daily) throw refused('daily budget insufficient');
            if (monthly && monthTotal(ledger) + amount > monthly) throw refused('monthly budget insufficient');
            entry.amount += amount;
            entry.unknown++;
            globalThis.localStorage.setItem(key, JSON.stringify(ledger));
            return day;
        });
        let closed = false;
        return async cost => {
            if (closed) return;
            closed = true;
            if (!Number.isFinite(cost) || cost < 0) return;
            try {
                await locks.request(key, {}, () => {
                    const ledger = readLedger(key, today());
                    const entry = ledger.days[date];
                    if (!entry?.unknown) return;
                    entry.amount += Math.ceil(cost * SCALE) - amount;
                    entry.unknown--;
                    globalThis.localStorage.setItem(key, JSON.stringify(ledger));
                });
            } catch {
                // Storage failed after dispatch. Preserve the reserve and never retry a paid call.
            }
        };
    } catch (error) {
        signal?.throwIfAborted();
        if (error?.kind === 'budget') throw error;
        throw refused('local spending ledger unavailable');
    }
}

export function reserveModelCall(signal) {
    const settings = settingsOf();
    const daily = units(settings.llm_daily_limit_usd);
    const monthly = units(settings.llm_monthly_limit_usd);
    if (!daily && !monthly) return null;
    return reserve(daily, monthly, units(settings.llm_call_reserve_usd), signal);
}
