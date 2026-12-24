// Power estimate for rides recorded without a power meter.
//
// Physics model (same idea Strava uses for "estimated power"):
//   P_wheel = v * (m·g·(Crr·cosθ + sinθ) + ½·ρ·CdA·v² + m·a)
//   P_pedal = P_wheel / drivetrain efficiency
// No wind data exists in the file, so air speed = ground speed. That is the main
// source of error on flat terrain; on climbs gravity dominates and the estimate
// is much closer to a real power meter.

const G = 9.80665;
const DRIVETRAIN_EFFICIENCY = 0.97;
const MAX_PLAUSIBLE_WATTS = 2000;
const STOPPED_SPEED_MS = 2 / 3.6;     // below 2 km/h counts as stopped
const SHORT_GAP_S = 5;                // up to here, consecutive points are always riding
const MAX_GAP_S = 30;                 // larger gaps are never riding
const GRADE_HALF_SPAN_M = 15;         // grade is measured over ~30 m of road
const MAX_GRADE = 0.25;

export const DEFAULT_BIKE_WEIGHT_KG = 10;
export const DEFAULT_RIDER_WEIGHT_KG = 75;

// Rolling resistance and drag area by bike type (hoods position, typical tyres).
const TERRAIN = {
    road: { crr: 0.004, cda: 0.36 },
    gravel_cycling: { crr: 0.008, cda: 0.40 },
    cyclocross: { crr: 0.008, cda: 0.40 },
    mountain: { crr: 0.012, cda: 0.45 },
    default: { crr: 0.006, cda: 0.40 },
};

const toSeconds = (ts) => new Date(ts).getTime() / 1000;

// Air density drops with altitude (barometric approximation, ~15 °C).
const airDensity = (altitudeM) => 1.225 * Math.exp(-(altitudeM || 0) / 8434);

const movingAverage = (values, halfWindow) => {
    const out = new Array(values.length);
    for (let i = 0; i < values.length; i++) {
        let sum = 0;
        let count = 0;
        for (let j = Math.max(0, i - halfWindow); j <= Math.min(values.length - 1, i + halfWindow); j++) {
            if (values[j] != null) {
                sum += values[j];
                count++;
            }
        }
        out[i] = count ? sum / count : null;
    }
    return out;
};

/**
 * Whether a route has what the model needs: speed, altitude, distance and time.
 */
export function canEstimatePower(points) {
    if (!points?.length || points.length < 30) return false;
    const usable = points.filter(p =>
        p.speed != null && p.altitude != null && p.distance != null && p.timestamp != null
    ).length;
    return usable / points.length > 0.9;
}

/**
 * Whether the route already has real power from a power meter.
 */
export function hasMeasuredPower(points) {
    return points?.some(p => p.power != null && p.power > 0) ?? false;
}

/**
 * Estimate power for every point of a route.
 * @param {Array} points - Route points (speed km/h, altitude m, distance km)
 * @param {Object} options
 * @param {number} options.riderWeight - kg
 * @param {number} options.bikeWeight - kg
 * @param {string} [options.subSport] - FIT sub_sport, picks Crr and CdA
 * @returns {{ power: number[], chart: number[], avgPower: number, maxPower: number }}
 */
export function estimatePower(points, { riderWeight, bikeWeight, subSport }) {
    const n = points.length;
    const mass = riderWeight + bikeWeight;
    const { crr, cda } = TERRAIN[subSport] ?? TERRAIN.default;

    const t = points.map(p => toSeconds(p.timestamp));
    const dist = points.map(p => (p.distance ?? 0) * 1000);
    const speed = movingAverage(points.map(p => (p.speed != null ? p.speed / 3.6 : null)), 2);
    const altitude = movingAverage(points.map(p => p.altitude), 4);

    // Whether the rider kept moving between points i-1 and i. Devices with smart
    // recording leave gaps of several seconds while riding; in an auto-pause the
    // distance barely changes, so it falls far short of what the speed implies.
    const riding = points.map((p, i) => {
        if (i === 0) return false;
        const dt = t[i] - t[i - 1];
        if (!(dt > 0) || dt > MAX_GAP_S) return false;
        if (dt <= SHORT_GAP_S) return true;
        const expected = (((points[i - 1].speed ?? 0) + (p.speed ?? 0)) / 2 / 3.6) * dt;
        return expected > 0 && dist[i] - dist[i - 1] >= expected / 2;
    });

    const power = new Array(n).fill(0);

    for (let i = 0; i < n; i++) {
        const v = speed[i];
        if (v == null || v < STOPPED_SPEED_MS || points[i].cadence === 0) continue;

        // Grade over a fixed stretch of road, not a fixed number of samples, so
        // altimeter noise doesn't explode into huge grades at low speed.
        let a = i;
        let b = i;
        while (a > 0 && dist[i] - dist[a] < GRADE_HALF_SPAN_M) a--;
        while (b < n - 1 && dist[b] - dist[i] < GRADE_HALF_SPAN_M) b++;
        const run = dist[b] - dist[a];
        let grade = run > 5 && altitude[a] != null && altitude[b] != null
            ? (altitude[b] - altitude[a]) / run
            : 0;
        grade = Math.max(-MAX_GRADE, Math.min(MAX_GRADE, grade));
        const theta = Math.atan(grade);

        // Acceleration, ignored across pauses.
        const prev = Math.max(0, i - 1);
        const next = Math.min(n - 1, i + 1);
        const dt = t[next] - t[prev];
        const accel = dt > 0 && (prev === i || riding[i]) && (next === i || riding[next]) && speed[next] != null && speed[prev] != null
            ? (speed[next] - speed[prev]) / dt
            : 0;

        const gravityAndRolling = mass * G * (crr * Math.cos(theta) + Math.sin(theta));
        const aero = 0.5 * airDensity(points[i].altitude) * cda * v * v;
        const inertia = mass * accel;

        const watts = (v * (gravityAndRolling + aero + inertia)) / DRIVETRAIN_EFFICIENCY;
        power[i] = Math.min(MAX_PLAUSIBLE_WATTS, Math.max(0, watts));
    }

    // Time-weighted average while moving (coasting counts as 0 W, like a power meter;
    // stops and pauses don't count).
    let energy = 0;
    let time = 0;
    for (let i = 1; i < n; i++) {
        const dt = t[i] - t[i - 1];
        if (!riding[i] || speed[i] == null || speed[i] < STOPPED_SPEED_MS) continue;
        energy += power[i] * dt;
        time += dt;
    }

    // 5 s rolling average for the max (like "max 5 s power"), ~10 s for the chart.
    const smoothed = movingAverage(power, 2).map(w => Math.round(w ?? 0));
    const chart = movingAverage(power, 5).map(w => Math.round(w ?? 0));

    return {
        power,
        chart,
        avgPower: time > 0 ? Math.round(energy / time) : 0,
        maxPower: Math.round(Math.max(0, ...smoothed)),
    };
}
