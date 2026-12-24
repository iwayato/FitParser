import { fmtNumber, fmtMeasured, fmtClock, fmtDateTime } from "./format";

// Table columns. `hideBelow` drops less important ones on narrower screens;
// they are still in the route detail. `decimals` is for the Excel export (0 by default).
export const COLUMNS = [
    { key: "routeName", label: "Route", align: "start", value: (r) => r.routeName?.toLowerCase() ?? "" },
    { key: "startTime", label: "Date", align: "start", value: (r) => new Date(r.summary.startTime).getTime(), render: (r) => fmtDateTime(r.summary.startTime) },
    { key: "totalDistance", label: "Distance", unit: "km", decimals: 1, render: (r) => fmtNumber(r.summary.totalDistance, 1) },
    { key: "totalMovingTime", label: "Moving", sortLabel: "Moving time", unit: "h:mm", render: (r) => fmtClock(r.summary.totalMovingTime) },
    { key: "avgSpeed", label: "Avg speed", unit: "km/h", decimals: 1, render: (r) => fmtMeasured(r.summary.avgSpeed, 1) },
    { key: "totalAscent", label: "Ascent", unit: "m", render: (r) => fmtMeasured(r.summary.totalAscent) },
    { key: "avgHeartRate", label: "Avg HR", unit: "bpm", render: (r) => fmtMeasured(r.summary.avgHeartRate) },
    { key: "maxSpeed", label: "Max speed", unit: "km/h", decimals: 1, hideBelow: "lg", render: (r) => fmtMeasured(r.summary.maxSpeed, 1) },
    { key: "totalCalories", label: "Calories", unit: "kcal", hideBelow: "lg", render: (r) => fmtMeasured(r.summary.totalCalories) },
    { key: "totalTime", label: "Elapsed", sortLabel: "Elapsed time", unit: "h:mm", hideBelow: "xl", render: (r) => fmtClock(r.summary.totalTime) },
];

/** Sort value of a route for a column; null when missing (always sorted last). */
export function sortValue(route, key) {
    const col = COLUMNS.find(c => c.key === key);
    if (col?.value) return col.value(route);
    const v = route.summary[key];
    return v > 0 ? v : null; // devices store 0 for unmeasured fields
}
