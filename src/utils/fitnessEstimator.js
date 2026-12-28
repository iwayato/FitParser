import { canEstimatePower, DEFAULT_BIKE_WEIGHT_KG, DEFAULT_RIDER_WEIGHT_KG, estimatePower } from './powerEstimator';

// Max HR and FTP estimated from the uploaded rides. Both are read from the best
// efforts recorded so far, so they can only be as high as the hardest ride: they
// get closer to the real values as harder rides are uploaded.

const DAY_MS = 86400000;
const MAX_GAP_S = 30;          // longer gaps between points are pauses
const PEAK_HOLD_S = 5;         // a peak must be held this long: one-sample spikes are sensor noise
const FTP_WINDOW_DAYS = 90;    // fitness changes: older efforts don't describe the current FTP
// Share of the best average power that corresponds to FTP (Coggan / Allen)
const FTP_EFFORTS = [{ minutes: 20, factor: 0.95 }, { minutes: 60, factor: 1 }];
const NEAR_MAX_HR = 0.87;      // average HR of an effort close to threshold, as fraction of max HR
export const MIN_RIDES_FOR_OBSERVED_FTP = 10; // rides with power before trusting the best one without HR evidence
const MAX_DEVICE_EXCESS = 10;  // bpm over the device's max HR that a single ride can prove

const secondsOf = (p) => new Date(p.timestamp).getTime() / 1000;
const startOf = (r) => new Date(r.summary.startTime);

const peakCache = new WeakMap();

/** Highest HR held for PEAK_HOLD_S in the points; null without HR points. */
function sustainedPeak(points) {
    if (!points?.length) return null;
    if (peakCache.has(points)) return peakCache.get(points);
    const t = points.map(secondsOf);
    let best = 0;
    for (let i = 0; i < points.length; i++) {
        let low = points[i].heartRate;
        for (let j = i + 1; low > best && j < points.length; j++) {
            if (!points[j].heartRate || t[j] - t[j - 1] > MAX_GAP_S) break;
            low = Math.min(low, points[j].heartRate);
            if (t[j] - t[i] >= PEAK_HOLD_S) {
                best = Math.max(best, low);
                break;
            }
        }
    }
    const peak = best || null;
    peakCache.set(points, peak);
    return peak;
}

/** Peak HR of a ride. The summary caps it, so a max HR corrected by hand is respected. */
function ridePeak({ points, summary }) {
    const recorded = summary.maxHeartRate > 0 ? summary.maxHeartRate : null;
    const peak = sustainedPeak(points);
    return peak && recorded ? Math.min(peak, recorded) : recorded;
}

/**
 * Max HR estimated as the highest one held in any ride.
 * @param {Array} routes
 * @param {number|null} deviceMax - max HR configured on the device
 * @returns {{ value, date, rides, beatsDevice } | null}
 */
export function estimateMaxHr(routes, deviceMax = null) {
    const peaks = routes
        .map(r => ({ value: ridePeak(r), date: startOf(r) }))
        .filter(p => p.value)
        .sort((a, b) => b.value - a.value);
    if (!peaks.length) return null;
    const { value, date } = peaks[0];
    // The real max can't be lower than a recorded one. A big difference in a
    // single ride may be a sensor error, so it needs a second ride above the setting.
    const beatsDevice = Boolean(deviceMax) && value > deviceMax && (value - deviceMax <= MAX_DEVICE_EXCESS || peaks[1]?.value > deviceMax);
    return { value, date, rides: peaks.length, beatsDevice };
}

/** Best average of `values` over `seconds` of elapsed time (pauses count as 0), with the average HR of that stretch. */
function bestEffort(points, values, seconds) {
    const n = points.length;
    const t = points.map(secondsOf);
    const work = new Float64Array(n), beats = new Float64Array(n), hrTime = new Float64Array(n);
    for (let i = 1; i < n; i++) {
        const dt = t[i] - t[i - 1];
        const riding = dt > 0 && dt <= MAX_GAP_S;
        const hr = riding ? points[i].heartRate || 0 : 0;
        work[i] = work[i - 1] + (riding ? (values[i] || 0) * dt : 0);
        beats[i] = beats[i - 1] + hr * dt;
        hrTime[i] = hrTime[i - 1] + (hr ? dt : 0);
    }
    let best = null;
    for (let i = 0, j = 1; j < n; j++) {
        while (i + 1 < j && t[j] - t[i + 1] >= seconds) i++;
        const span = t[j] - t[i];
        if (span < seconds) continue;
        const watts = (work[j] - work[i]) / span;
        if (!best || watts > best.watts) {
            const withHr = hrTime[j] - hrTime[i];
            best = { watts, hr: withHr >= seconds / 2 ? (beats[j] - beats[i]) / withHr : null };
        }
    }
    return best;
}

const effortCache = new WeakMap();

/** The ride's effort that points to the highest FTP: { ftp, minutes, hr, measured }, or null without power or altitude. */
function rideFtp({ points, summary }, weights) {
    if (!points?.length) return null;
    const key = `${weights.rider}/${weights.bike}`;
    const cached = effortCache.get(points);
    if (cached?.key === key) return cached.effort;

    const measured = points.filter(p => p.power > 0).length > points.length * 0.5;
    let values = null;
    if (measured) values = points.map(p => p.power);
    // Without altimetry every climb would look like slow flat riding
    else if (summary.totalAscent > 0 && canEstimatePower(points)) {
        values = estimatePower(points, { riderWeight: weights.rider, bikeWeight: weights.bike, subSport: summary.subSport }).power;
    }
    let effort = null;
    for (const { minutes, factor } of values ? FTP_EFFORTS : []) {
        const e = bestEffort(points, values, minutes * 60);
        if (e?.watts > 0 && (!effort || e.watts * factor > effort.ftp)) {
            effort = { ftp: e.watts * factor, minutes, hr: e.hr, measured };
        }
    }
    effortCache.set(points, { key, effort });
    return effort;
}

/**
 * FTP estimated from the best 20 or 60 min of the last 90 days: with the power
 * meter if there is one, else with power estimated from speed, grade and weight.
 * @param {Array} routes - newest first
 * @param {Object} o - { hrMax: trusted max HR or null, weights: { riderWeight, bikeWeight }, now }
 * @returns {{ value, wkg, minutes, date, hrPct, nearMax, measured, reliable, rides, riderWeight, weightKnown } | null}
 *   nearMax: whether HR shows an effort close to threshold (null when unknown);
 *   if it isn't, the real FTP is probably higher
 *   reliable: good enough to turn watts into intensity
 */
export function estimateFtp(routes, { hrMax = null, weights = {}, now = new Date() } = {}) {
    const knownWeight = weights.riderWeight ?? routes.find(r => r.summary.riderWeight > 0)?.summary.riderWeight;
    const rider = knownWeight ?? DEFAULT_RIDER_WEIGHT_KG;
    const bike = weights.bikeWeight ?? DEFAULT_BIKE_WEIGHT_KG;
    let efforts = routes
        .filter(r => now - startOf(r) < FTP_WINDOW_DAYS * DAY_MS)
        .map(r => ({ date: startOf(r), effort: rideFtp(r, { rider, bike }) }))
        .filter(e => e.effort);
    const measured = efforts.some(e => e.effort.measured);
    if (measured) efforts = efforts.filter(e => e.effort.measured);
    if (!efforts.length) return null;

    const { date, effort } = efforts.reduce((a, b) => (b.effort.ftp > a.effort.ftp ? b : a));
    const hrPct = hrMax && effort.hr ? effort.hr / hrMax : null;
    const nearMax = hrPct === null ? null : hrPct >= NEAR_MAX_HR;
    return {
        // Estimated power isn't precise to the watt
        value: measured ? Math.round(effort.ftp) : Math.round(effort.ftp / 5) * 5,
        wkg: Math.round((effort.ftp / rider) * 10) / 10,
        minutes: effort.minutes,
        date,
        hrPct,
        nearMax,
        measured,
        reliable: measured && (nearMax === true || efforts.length >= MIN_RIDES_FOR_OBSERVED_FTP),
        rides: efforts.length,
        riderWeight: rider,
        weightKnown: knownWeight != null,
    };
}
