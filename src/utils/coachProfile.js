// Athlete profile for the AI coach, stored in localStorage.

const KEY = 'coachProfile';

export const EMPTY_PROFILE = {
    goal: '',          // free text, e.g. "Gran fondo de 200 km"
    goalDate: '',      // yyyy-mm-dd
    weeklyHours: null, // hours available per week
    trainingDays: '',  // free text, e.g. "mar, jue, sáb, dom"
    maxHeartRate: null,
    ftp: null,
};

const num = (v, min, max) => {
    const n = parseFloat(v);
    return n >= min && n <= max ? n : null;
};

export function sanitizeProfile(p = {}) {
    return {
        goal: String(p.goal || '').trim().slice(0, 200),
        goalDate: /^\d{4}-\d{2}-\d{2}$/.test(p.goalDate || '') ? p.goalDate : '',
        weeklyHours: num(p.weeklyHours, 0.5, 40),
        trainingDays: String(p.trainingDays || '').trim().slice(0, 100),
        maxHeartRate: num(p.maxHeartRate, 120, 230),
        ftp: num(p.ftp, 50, 600),
    };
}

export function loadProfile() {
    try {
        return sanitizeProfile(JSON.parse(localStorage.getItem(KEY)) || {});
    } catch {
        return { ...EMPTY_PROFILE };
    }
}

export function saveProfile(profile) {
    const clean = sanitizeProfile(profile);
    localStorage.setItem(KEY, JSON.stringify(clean));
    return clean;
}

export const isProfileEmpty = (p) => !p.goal && !p.weeklyHours && !p.maxHeartRate && !p.ftp;
