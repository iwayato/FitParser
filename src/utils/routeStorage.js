// IndexedDB Storage for Bike Routes
// No dependencies needed - uses native browser IndexedDB API

const DB_NAME = 'BikeRoutesDB';
const DB_VERSION = 2;
const STORE_NAME = 'routes';

// Summary fields a re-uploaded file may add to a stored route (device settings
// the parser didn't extract before). Never fields the user can edit.
const ENRICHABLE_FIELDS = ['deviceMaxHeartRate', 'deviceThresholdHeartRate', 'deviceRestingHeartRate', 'deviceFtp'];

// Stable identity for a route, used to dedupe during sync and import. startTime
// alone can be missing or (rarely) collide, so pair it with the rounded distance.
// Routes edited by the user keep their original identity in `originalSummary`,
// so corrections don't cause duplicates.
export function routeKey(route) {
    const summary = route?.originalSummary ?? route?.summary;
    const st = summary?.startTime;
    const ts = st ? new Date(st).toISOString() : '';
    const meters = Math.round((summary?.totalDistance || 0) * 1000);
    return `${ts}|${meters}`;
}

// The only text fields of a route record; every other value is a number or a date
const STRING_FIELDS = new Set(['sport', 'subSport']);
const isValidDate = (v) => (typeof v === 'string' || typeof v === 'number' || v instanceof Date) && !isNaN(new Date(v).getTime());

// A route is a set of flat records (summary, points, laps): keep only numbers,
// dates and the known text fields. Anything else (objects, arrays, text where a
// number goes) would be rendered or computed on and could break the app on
// every load once stored.
function flatRecord(obj) {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const out = {};
    for (const [key, v] of Object.entries(obj)) {
        if (key === '__proto__') continue;
        if (/time$|^timestamp$/i.test(key) && !(typeof v === 'number')) {
            if (isValidDate(v)) out[key] = v;
        }
        else if (typeof v === 'number') { if (Number.isFinite(v)) out[key] = v; }
        else if (typeof v === 'string') { if (STRING_FIELDS.has(key) && v.length <= 100) out[key] = v; }
    }
    return out;
}

/**
 * Validate a route that comes from outside the app (backup file or another
 * device) and keep only the fields the app knows, with the expected types.
 * @returns {Object|null} The clean route, or null if it is not a usable route
 */
export function sanitizeRoute(route) {
    const summary = flatRecord(route?.summary);
    if (!summary || !isValidDate(summary.startTime)) return null;
    const clean = {
        routeName: typeof route.routeName === 'string' && route.routeName.trim()
            ? route.routeName.slice(0, 200)
            : 'Untitled Route',
        summary,
        points: (Array.isArray(route.points) ? route.points : [])
            .map(flatRecord)
            .filter(p => p && Number.isFinite(p.lat) && Number.isFinite(p.lng)),
    };
    if (Array.isArray(route.laps)) clean.laps = route.laps.map(flatRecord).filter(Boolean);
    const original = flatRecord(route.originalSummary);
    if (original && isValidDate(original.startTime)) clean.originalSummary = original;
    return clean;
}

class RouteStorage {
    constructor() {
        this.db = null;
    }

    /**
     * Initialize the database
     * @returns {Promise<IDBDatabase>}
     */
    async init() {
        return new Promise((resolve, reject) => {
            const request = indexedDB.open(DB_NAME, DB_VERSION);

            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                this.db = request.result;
                resolve(this.db);
            };

            request.onupgradeneeded = (event) => {
                const db = event.target.result;

                // Create object store if it doesn't exist
                if (!db.objectStoreNames.contains(STORE_NAME)) {
                    db.createObjectStore(STORE_NAME, {
                        keyPath: 'id',
                        autoIncrement: true
                    });
                    return;
                }

                // v2: drop the raw parser output older routes still carry.
                // Nothing reads it and it made up more than half of the database.
                if (event.oldVersion < 2) {
                    const store = event.target.transaction.objectStore(STORE_NAME);
                    store.openCursor().onsuccess = (e) => {
                        const cursor = e.target.result;
                        if (!cursor) return;
                        if ('rawData' in cursor.value) {
                            const { rawData: _rawData, ...route } = cursor.value;
                            cursor.update(route);
                        }
                        cursor.continue();
                    };
                }
            };
        });
    }

    /**
     * Save a route to the database
     * @param {Object} routeData - Parsed FIT data from parseFitFile()
     * @param {string} fileName - Original file name
     * @returns {Promise<number>} ID of saved route
     */
    async saveRoute(routeData, fileName = 'Untitled Route') {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            // rawData may still arrive from old JSON exports or from devices that
            // have not migrated yet; it is never stored
            const { rawData: _rawData, ...route } = routeData;
            const request = store.add({ routeName: fileName, ...route });
            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Save a parsed FIT route unless it is already stored. When it is, device
     * settings the stored copy lacks (added to the parser later) are filled in,
     * so re-uploading a file enriches it without duplicating it or touching
     * the user's edits.
     * @param {Object} routeData - Parsed FIT data from parseFitFile()
     * @param {string} fileName - Name for a new route
     * @param {Map<string, Object>} [index] - routeKey → stored route, to avoid re-reading per file
     * @returns {Promise<'added' | 'updated' | 'skipped'>}
     */
    async saveRouteIfNew(routeData, fileName, index) {
        const known = index ?? await this.routeIndex();
        const key = routeKey(routeData);
        const existing = known.get(key);

        if (!existing) {
            const id = await this.saveRoute(routeData, fileName);
            known.set(key, { ...routeData, id });
            return 'added';
        }

        const missing = Object.fromEntries(
            ENRICHABLE_FIELDS
                .filter(f => routeData.summary?.[f] !== undefined && existing.summary?.[f] === undefined)
                .map(f => [f, routeData.summary[f]])
        );
        if (!Object.keys(missing).length) return 'skipped';
        await this.updateRoute(existing.id, { summary: missing });
        existing.summary = { ...existing.summary, ...missing };
        return 'updated';
    }

    /** routeKey → stored route, for batch saves with saveRouteIfNew. */
    async routeIndex() {
        return new Map((await this.getAllRoutes()).map(r => [routeKey(r), r]));
    }

    /**
     * Get all routes
     * @returns {Promise<Array>} Array of all routes
     */
    async getAllRoutes() {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.getAll();

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Delete a route
     * @param {number} id - Route ID
     * @returns {Promise<void>}
     */
    async deleteRoute(id) {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.delete(id);

            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Get a specific route by ID
     * @param {number} id - Route ID
     * @returns {Promise<Object>} Route data
     */
    async getRouteById(id) {
        if (!this.db) await this.init();

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readonly');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.get(id);

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Update a route's name and/or summary fields
     * @param {number} id - Route ID
     * @param {Object} changes - { routeName?, summary? }; a summary value of null removes the field
     * @returns {Promise<void>}
     */
    async updateRoute(id, { routeName, summary = {} } = {}) {
        if (!this.db) await this.init();

        const route = await this.getRouteById(id);
        if (!route) throw new Error('Route not found');

        // Remember the original identity before the first edit, so sync still
        // recognizes the route after its date or distance are corrected
        if (!route.originalSummary && ('startTime' in summary || 'totalDistance' in summary)) {
            route.originalSummary = {
                startTime: route.summary?.startTime,
                totalDistance: route.summary?.totalDistance,
            };
        }

        if (routeName !== undefined) route.routeName = routeName;

        const nextSummary = { ...route.summary };
        for (const [key, value] of Object.entries(summary)) {
            if (value === null) delete nextSummary[key];
            else nextSummary[key] = value;
        }
        route.summary = nextSummary;

        return new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            const request = store.put(route);

            request.onsuccess = () => resolve();
            request.onerror = () => reject(request.error);
        });
    }

    /**
     * Download every route as a JSON backup (compact: indentation would add ~40% to a file of tens of MB).
     */
    async exportAllRoutes() {
        const routes = await this.getAllRoutes();
        const blob = new Blob([JSON.stringify(routes)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `bike-routes-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        // Revoking right away can cancel the download in Safari and Firefox
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }

    /**
     * Import routes from a JSON backup, skipping the ones already stored.
     * @param {File} file - JSON file made by exportAllRoutes
     * @returns {Promise<number>} Number of routes imported
     */
    async importRoutes(file) {
        let routes;
        try {
            routes = JSON.parse(await file.text());
        }
        catch {
            throw new Error('The file is not valid JSON.');
        }
        if (!Array.isArray(routes)) throw new Error('This is not a routes backup (expected a list of routes).');
        // Only known fields with the right types are kept (no id: IndexedDB
        // generates new ones; no rawData: raw parser output is never stored)
        const valid = routes.map(sanitizeRoute).filter(Boolean);
        if (routes.length && !valid.length) throw new Error('No routes found in the file.');

        // Skip routes already stored (or repeated in the file), so re-importing
        // a backup over an existing database doesn't duplicate everything
        const existing = new Set((await this.getAllRoutes()).map(routeKey));
        const fresh = [];
        for (const route of valid) {
            const key = routeKey(route);
            if (existing.has(key)) continue;
            existing.add(key);
            fresh.push(route);
        }
        if (!fresh.length) return 0;

        // One transaction for the whole batch: all or nothing, and much faster than one per route
        if (!this.db) await this.init();
        await new Promise((resolve, reject) => {
            const transaction = this.db.transaction([STORE_NAME], 'readwrite');
            const store = transaction.objectStore(STORE_NAME);
            fresh.forEach(r => store.add(r));
            transaction.oncomplete = () => resolve();
            transaction.onerror = () => reject(transaction.error);
            transaction.onabort = () => reject(transaction.error ?? new Error('Import aborted'));
        });
        return fresh.length;
    }
}

// Create singleton instance
const routeStorage = new RouteStorage();

export default routeStorage;
