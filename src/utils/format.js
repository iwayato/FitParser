import { format } from 'date-fns';

// Shared display formatting, so numbers look the same across the app.

const numberFormats = new Map();
const numberFormat = (decimals) => {
    if (!numberFormats.has(decimals)) {
        numberFormats.set(decimals, new Intl.NumberFormat(undefined, {
            minimumFractionDigits: decimals,
            maximumFractionDigits: decimals,
        }));
    }
    return numberFormats.get(decimals);
};

/** Locale number with fixed decimals and thousands separators; "–" when missing. */
export function fmtNumber(value, decimals = 0) {
    if (value === undefined || value === null || Number.isNaN(value)) return '–';
    return numberFormat(decimals).format(value);
}

/** Same as fmtNumber but "–" for zero too (fields devices leave at 0 when unmeasured). */
export const fmtMeasured = (value, decimals = 0) => (value > 0 ? fmtNumber(value, decimals) : '–');

/** Seconds as "7:19" (hours:minutes). */
export function fmtClock(seconds) {
    if (!(seconds >= 0)) return '–';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    return `${h}:${String(m).padStart(2, '0')}`;
}

/** Seconds as { hours, minutes } for "221 h 19 min" style stats. */
export function splitDuration(seconds) {
    const total = Math.max(0, Math.round((seconds || 0) / 60));
    return { hours: Math.floor(total / 60), minutes: total % 60 };
}

export const fmtDate = (date) => format(new Date(date), 'dd/MM/yyyy');
export const fmtDateTime = (date) => format(new Date(date), 'dd/MM/yyyy HH:mm');
export const fmtLongDate = (date) => format(new Date(date), 'EEEE d MMMM yyyy, HH:mm');
