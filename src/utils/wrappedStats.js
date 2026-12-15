import { startOfISOWeek, differenceInCalendarISOWeeks, format } from 'date-fns';
import { secondsToHHMM } from './otherParsers';

const EARTH_CIRCUMFERENCE_KM = 40075;
const EVEREST_HEIGHT_M = 8849;
const KCAL_PER_PIZZA_SLICE = 285;
// Rides shorter than this are ignored for the "fastest ride" record (GPS noise on short rides)
const MIN_DISTANCE_FOR_SPEED_RECORD_KM = 5;
// Routes whose center is farther than this from the most common riding area are left out of the map
const MAP_AREA_RADIUS_KM = 60;
const MAX_POINTS_PER_TRACK = 400;

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIME_OF_DAY = [
    { key: 'morning', label: 'Morning rider', phrase: 'in the morning', emoji: '🌅', test: (h) => h >= 5 && h < 12 },
    { key: 'afternoon', label: 'Afternoon rider', phrase: 'in the afternoon', emoji: '☀️', test: (h) => h >= 12 && h < 17 },
    { key: 'evening', label: 'Evening rider', phrase: 'in the evening', emoji: '🌇', test: (h) => h >= 17 && h < 21 },
    { key: 'night', label: 'Night owl', phrase: 'at night', emoji: '🌙', test: (h) => h >= 21 || h < 5 },
];

const startDateOf = (route) => new Date(route.summary?.startTime);

export function formatNumber(value, decimals = 0) {
    return Number(value || 0).toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
    });
}

export function formatRouteDate(route) {
    return format(startDateOf(route), 'MMM d');
}

export function formatRecordValue(record) {
    if (record.isDuration) return `${secondsToHHMM(record.best.value)} h`;
    return `${formatNumber(record.best.value, record.decimals)} ${record.unit}`;
}

export function getAvailableYears(routes) {
    const years = new Set(
        routes
            .map((r) => startDateOf(r).getFullYear())
            .filter((y) => !Number.isNaN(y))
    );
    return [...years].sort((a, b) => b - a);
}

function totalsOf(routes) {
    return routes.reduce(
        (acc, r) => ({
            rides: acc.rides + 1,
            distance: acc.distance + (r.summary.totalDistance || 0),
            movingTime: acc.movingTime + (r.summary.totalMovingTime || 0),
            calories: acc.calories + (r.summary.totalCalories || 0),
            ascent: acc.ascent + (r.summary.totalAscent || 0),
        }),
        { rides: 0, distance: 0, movingTime: 0, calories: 0, ascent: 0 }
    );
}

function maxBy(routes, getValue) {
    let best = null;
    let bestValue = 0;
    for (const route of routes) {
        const value = getValue(route) || 0;
        if (value > bestValue) {
            best = route;
            bestValue = value;
        }
    }
    return best ? { route: best, value: bestValue } : null;
}

function pctChange(current, previous) {
    return previous > 0 ? ((current - previous) / previous) * 100 : null;
}

function longestWeeklyStreak(dates) {
    const weeks = [...new Set(dates.map((d) => startOfISOWeek(d).getTime()))].sort((a, b) => a - b);
    let best = weeks.length > 0 ? 1 : 0;
    let current = best;
    for (let i = 1; i < weeks.length; i++) {
        if (differenceInCalendarISOWeeks(weeks[i], weeks[i - 1]) === 1) {
            current++;
            best = Math.max(best, current);
        } else {
            current = 1;
        }
    }
    return best;
}

function buildRecords(routes) {
    const speedCandidates = routes.filter((r) => (r.summary.totalDistance || 0) >= MIN_DISTANCE_FOR_SPEED_RECORD_KM);
    const records = [
        { key: 'longest', label: 'Longest ride', unit: 'km', decimals: 1, best: maxBy(routes, (r) => r.summary.totalDistance) },
        { key: 'fastest', label: 'Fastest ride (avg)', unit: 'km/h', decimals: 1, best: maxBy(speedCandidates.length ? speedCandidates : routes, (r) => r.summary.avgSpeed) },
        { key: 'topSpeed', label: 'Top speed', unit: 'km/h', decimals: 1, best: maxBy(routes, (r) => r.summary.maxSpeed) },
        { key: 'duration', label: 'Most time in the saddle', best: maxBy(routes, (r) => r.summary.totalMovingTime), isDuration: true },
        { key: 'climb', label: 'Biggest climb', unit: 'm', decimals: 0, best: maxBy(routes, (r) => r.summary.totalAscent) },
    ];
    return records.filter((r) => r.best);
}

function buildPatterns(routes, dates) {
    const monthly = MONTH_NAMES.map((name) => ({ name, short: name.slice(0, 3), distance: 0, rides: 0 }));
    const weekdayCounts = Array(7).fill(0);
    const timeOfDayCounts = Object.fromEntries(TIME_OF_DAY.map((t) => [t.key, 0]));

    routes.forEach((route, i) => {
        const d = dates[i];
        monthly[d.getMonth()].distance += route.summary.totalDistance || 0;
        monthly[d.getMonth()].rides += 1;
        weekdayCounts[d.getDay()] += 1;
        const bucket = TIME_OF_DAY.find((t) => t.test(d.getHours()));
        timeOfDayCounts[bucket.key] += 1;
    });

    const topMonth = monthly.reduce((best, m) => (m.distance > best.distance ? m : best), monthly[0]);
    const favoriteWeekdayIdx = weekdayCounts.indexOf(Math.max(...weekdayCounts));
    const topTimeOfDay = TIME_OF_DAY.reduce((best, t) => (timeOfDayCounts[t.key] > timeOfDayCounts[best.key] ? t : best), TIME_OF_DAY[0]);

    return {
        monthly,
        topMonth: topMonth.distance > 0 ? topMonth : null,
        favoriteWeekday: { name: WEEKDAY_NAMES[favoriteWeekdayIdx], rides: weekdayCounts[favoriteWeekdayIdx] },
        timeOfDay: {
            label: topTimeOfDay.label,
            phrase: topTimeOfDay.phrase,
            emoji: topTimeOfDay.emoji,
            rides: timeOfDayCounts[topTimeOfDay.key],
            share: routes.length ? (timeOfDayCounts[topTimeOfDay.key] / routes.length) * 100 : 0,
        },
        weeklyStreak: longestWeeklyStreak(dates),
    };
}

function buildComparison(allRoutes, year, totals, now) {
    const isCurrentYear = year === now.getFullYear();
    const prevStart = new Date(year - 1, 0, 1);
    // For the year in progress, compare against the same period of the previous year
    const prevEnd = isCurrentYear
        ? new Date(year - 1, now.getMonth(), now.getDate(), now.getHours(), now.getMinutes())
        : new Date(year, 0, 1);

    const prevRoutes = allRoutes.filter((r) => {
        const d = startDateOf(r);
        return d >= prevStart && d < prevEnd;
    });
    if (prevRoutes.length === 0) return null;

    const prev = totalsOf(prevRoutes);
    return {
        prevYear: year - 1,
        samePeriod: isCurrentYear,
        metrics: [
            { key: 'distance', label: 'Distance', unit: 'km', decimals: 0, current: totals.distance, previous: prev.distance, pct: pctChange(totals.distance, prev.distance) },
            { key: 'rides', label: 'Rides', unit: '', decimals: 0, current: totals.rides, previous: prev.rides, pct: pctChange(totals.rides, prev.rides) },
            { key: 'movingTime', label: 'Moving time', unit: 'h', decimals: 0, current: totals.movingTime / 3600, previous: prev.movingTime / 3600, pct: pctChange(totals.movingTime, prev.movingTime) },
        ],
    };
}

function haversineKm([lat1, lng1], [lat2, lng2]) {
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function downsample(points, max) {
    if (points.length <= max) return points;
    const step = Math.ceil(points.length / max);
    const result = points.filter((_, i) => i % step === 0);
    result.push(points[points.length - 1]);
    return result;
}

/**
 * Picks the routes ridden in the most common area, so a single trip abroad
 * does not shrink every other route to a dot on the map.
 */
function buildMapTracks(routes) {
    const candidates = routes
        .filter((r) => r.points?.length > 1)
        .map((r) => ({
            route: r,
            center: [
                r.points.reduce((s, p) => s + p.lat, 0) / r.points.length,
                r.points.reduce((s, p) => s + p.lng, 0) / r.points.length,
            ],
        }));
    if (candidates.length === 0) return { tracks: [], hidden: 0 };

    let anchor = candidates[0].center;
    let bestNeighbours = -1;
    for (const c of candidates) {
        const neighbours = candidates.filter((o) => haversineKm(c.center, o.center) <= MAP_AREA_RADIUS_KM).length;
        if (neighbours > bestNeighbours) {
            bestNeighbours = neighbours;
            anchor = c.center;
        }
    }

    const selected = candidates.filter((c) => haversineKm(c.center, anchor) <= MAP_AREA_RADIUS_KM);
    return {
        tracks: selected.map((c) => downsample(c.route.points, MAX_POINTS_PER_TRACK).map((p) => [p.lat, p.lng])),
        hidden: candidates.length - selected.length,
    };
}

/**
 * Builds every stat shown in the Wrapped for the given year.
 * @param {Array} allRoutes - All stored routes
 * @param {number} year - Year to summarize
 * @param {Date} now - Reference date, used to compare the year in progress against the same period of last year
 */
export function computeWrapped(allRoutes, year, now = new Date()) {
    const routes = allRoutes
        .filter((r) => startDateOf(r).getFullYear() === year)
        .sort((a, b) => startDateOf(a) - startDateOf(b));
    if (routes.length === 0) return null;

    const dates = routes.map(startDateOf);
    const totals = totalsOf(routes);
    const activeDays = new Set(dates.map((d) => format(d, 'yyyy-MM-dd'))).size;

    return {
        year,
        totals,
        activeDays,
        avgDistance: totals.distance / totals.rides,
        equivalences: {
            earthPct: (totals.distance / EARTH_CIRCUMFERENCE_KM) * 100,
            everests: totals.ascent / EVEREST_HEIGHT_M,
            pizzaSlices: Math.round(totals.calories / KCAL_PER_PIZZA_SLICE),
            days: totals.movingTime / 86400,
        },
        records: buildRecords(routes),
        patterns: buildPatterns(routes, dates),
        comparison: buildComparison(allRoutes, year, totals, now),
        map: buildMapTracks(routes),
    };
}
