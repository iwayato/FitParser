// FIT File Parser - Browser Compatible
// Install: npm install fit-file-parser

import FitParser from 'fit-file-parser';

/**
 * Parse a FIT file and extract structured data
 * @param {File} file - The FIT file from an input element
 * @returns {Promise<Object>} Parsed activity data
 */
export async function parseFitFile(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();

        reader.onload = (e) => {
            try {
                const arrayBuffer = e.target.result;
                const fitParser = new FitParser({
                    force: true,
                    speedUnit: 'km/h',
                    lengthUnit: 'km',
                    temperatureUnit: 'celsius',
                    elapsedRecordField: true,
                    mode: 'both'
                });

                fitParser.parse(arrayBuffer, (error, data) => {
                    if (error) {
                        reject(error);
                    } else {
                        resolve(structureFitData(data));
                    }
                });
            } catch (error) {
                reject(error);
            }
        };

        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsArrayBuffer(file);
    });
}

// fit-file-parser converts every length field with `lengthUnit`, so altitude and
// ascent/descent come back in km. The app works with them in meters.
const KM_TO_M = 1000;

const pick = (...values) => values.find(v => v !== undefined && v !== null);

// Physiology settings from the device are uint fields: invalid values come back
// as 0 or the type's max (255/65535), so only plausible ranges are kept
const inRange = (min, max) => (v) => (typeof v === 'number' && v >= min && v <= max ? v : undefined);
const validMaxHr = inRange(120, 230);
const validRestingHr = inRange(30, 110);
const validFtp = inRange(50, 600);

/**
 * Heart rate and power settings the athlete configured on the device (Garmin
 * and others write them as zones_target and user_profile). They are far more
 * reliable than the highest HR recorded in a few rides.
 */
function deviceSettings(data) {
    const zones = data.zones_target || {};
    const user = data.user_profile || {};
    return {
        deviceMaxHeartRate: pick(
            validMaxHr(zones.max_heart_rate),
            validMaxHr(user.default_max_biking_heart_rate),
            validMaxHr(user.default_max_heart_rate),
        ),
        deviceThresholdHeartRate: validMaxHr(zones.threshold_heart_rate),
        deviceRestingHeartRate: validRestingHr(user.resting_heart_rate),
        deviceFtp: validFtp(zones.functional_threshold_power),
    };
}

/** Drop undefined fields so they don't clutter storage. */
const compact = (obj) => Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined));
const toMeters = (km) => (km === undefined || km === null ? undefined : Math.round(km * KM_TO_M * 10) / 10);

/**
 * Structure the raw FIT data into a more usable format.
 * Handles basic devices (speed/altitude) as well as Garmin and other newer
 * devices, which report enhanced_speed/enhanced_altitude instead.
 * @param {Object} data - Raw data from fit-file-parser
 * @returns {Object} Structured activity data
 */
export function structureFitData(data) {
    const records = data.records || [];
    const session = data.sessions?.[0] || {};
    const activity = data.activity || {};

    const points = records
        .filter(r => r.position_lat && r.position_long)
        .map(r => ({
            lat: r.position_lat,
            lng: r.position_long,
            timestamp: r.timestamp,
            altitude: toMeters(pick(r.enhanced_altitude, r.altitude)),
            heartRate: r.heart_rate,
            cadence: r.cadence,
            speed: pick(r.enhanced_speed, r.speed),
            power: r.power,
            temperature: r.temperature,
            distance: r.distance
        }));

    const summary = {
        sport: session.sport || activity.sport || 'unknown',
        subSport: session.sub_sport,
        startTime: session.start_time || activity.timestamp,
        totalDistance: session.total_distance || 0,
        totalTime: session.total_elapsed_time || 0,
        totalMovingTime: session.total_timer_time || 0,
        avgSpeed: pick(session.enhanced_avg_speed, session.avg_speed) || 0,
        maxSpeed: pick(session.enhanced_max_speed, session.max_speed) || 0,
        avgHeartRate: session.avg_heart_rate,
        maxHeartRate: session.max_heart_rate,
        avgCadence: session.avg_cadence,
        maxCadence: session.max_cadence,
        avgPower: session.avg_power,
        maxPower: session.max_power,
        totalCalories: session.total_calories,
        totalAscent: toMeters(session.total_ascent),
        totalDescent: toMeters(session.total_descent),
        avgTemperature: session.avg_temperature,
        maxTemperature: session.max_temperature,
        aerobicTrainingEffect: session.total_training_effect,
        anaerobicTrainingEffect: session.total_anaerobic_effect,
        // Rider weight from the device's user profile (kg), used to estimate power
        riderWeight: data.user_profile?.weight,
        ...compact(deviceSettings(data)),
    };

    const laps = (data.laps || []).map(lap => ({
        startTime: lap.start_time,
        totalDistance: lap.total_distance,
        totalTime: lap.total_elapsed_time,
        totalMovingTime: lap.total_timer_time,
        avgSpeed: pick(lap.enhanced_avg_speed, lap.avg_speed),
        maxSpeed: pick(lap.enhanced_max_speed, lap.max_speed),
        avgHeartRate: lap.avg_heart_rate,
        maxHeartRate: lap.max_heart_rate,
        avgCadence: lap.avg_cadence,
        avgPower: lap.avg_power,
        totalAscent: toMeters(lap.total_ascent),
        totalDescent: toMeters(lap.total_descent)
    }));

    // The raw parser output is intentionally not kept: nothing reads it, and on
    // Garmin files it is several times larger than the route itself, which bloats
    // IndexedDB, JSON export and device sync.
    return { summary, points, laps };
}

/**
 * Build per-point series for the route detail charts, evenly downsampled so
 * long rides stay fast to render. Each entry keeps `index`, the position of
 * the sample in `points`, so a chart hover can be mapped back to the map.
 * @param {Array} points - Route points
 * @param {number} maxSamples - Upper bound on returned samples
 * @returns {Array<{index, distance, altitude, heartRate, cadence, speed, power}>}
 */
export function getChartSeries(points, maxSamples = 600) {
    if (!points?.length) return [];
    const step = Math.max(1, Math.ceil(points.length / maxSamples));
    const series = [];
    for (let i = 0; i < points.length; i += step) {
        const p = points[i];
        series.push({
            index: i,
            distance: p.distance != null ? Math.round(p.distance * 100) / 100 : undefined,
            altitude: p.altitude != null ? Math.round(p.altitude) : undefined,
            heartRate: p.heartRate,
            cadence: p.cadence,
            speed: p.speed != null ? Math.round(p.speed * 10) / 10 : undefined,
            power: p.power
        });
    }
    return series;
}
