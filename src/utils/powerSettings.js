// Rider and bike weight used to estimate power, stored in localStorage. Edited in
// the route detail and also used by the coach to estimate FTP.

const KEY = 'powerEstimateSettings';

/** { riderWeight?, bikeWeight? } in kg; a missing one means the default applies. */
export function loadPowerSettings() {
    try {
        return JSON.parse(localStorage.getItem(KEY)) ?? {};
    } catch {
        return {};
    }
}

export function savePowerSettings(settings) {
    localStorage.setItem(KEY, JSON.stringify(settings));
}
