import { formatNumber, formatRecordValue } from './wrappedStats';

const W = 1080;
const H = 1920;
const FONT = 'system-ui, -apple-system, sans-serif';

const ACCENT = '#ff6b35';
const ACCENT_2 = '#ec4899';
const TEXT_PRIMARY = '#ffffff';
const TEXT_MUTED = '#a1a1aa';
const DIVIDER = 'rgba(255, 255, 255, 0.12)';

/**
 * Draws all tracks overlaid inside the given box. Overlapping segments add up
 * ('lighter' compositing), so frequently ridden roads glow brighter.
 * @param {CanvasRenderingContext2D} ctx
 * @param {Array<Array<[number, number]>>} tracks - [lat, lng] pairs per route
 * @param {{x: number, y: number, w: number, h: number, pad?: number, lineWidth?: number, color?: string, from?: number, to?: number}} box
 *   from/to select a slice of tracks to draw (the projection still fits all of them), used to animate the drawing.
 */
export function drawTracks(ctx, tracks, { x, y, w, h, pad = 20, lineWidth = 2, color = ACCENT, from = 0, to = tracks?.length }) {
    if (!tracks?.length) return;

    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const track of tracks) {
        for (const [lat, lng] of track) {
            if (lat < minLat) minLat = lat;
            if (lat > maxLat) maxLat = lat;
            if (lng < minLng) minLng = lng;
            if (lng > maxLng) maxLng = lng;
        }
    }

    // Correct longitude for latitude distortion
    const cosLat = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
    const latRange = maxLat - minLat || 0.001;
    const lngRange = (maxLng - minLng) * cosLat || 0.001;
    const drawW = w - pad * 2;
    const drawH = h - pad * 2;
    const scale = Math.min(drawW / lngRange, drawH / latRange);
    const ox = x + pad + (drawW - lngRange * scale) / 2;
    const oy = y + pad + (drawH - latRange * scale) / 2;
    const toX = (lng) => ox + (lng - minLng) * cosLat * scale;
    const toY = (lat) => oy + (maxLat - lat) * scale;

    // Fewer tracks → more opaque lines; many tracks → faint lines that build up where they overlap
    const alpha = Math.min(0.9, Math.max(0.18, 2.2 / Math.sqrt(tracks.length)));

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = lineWidth;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.shadowColor = color;
    ctx.shadowBlur = lineWidth * 4;
    for (const track of tracks.slice(from, to)) {
        ctx.beginPath();
        ctx.moveTo(toX(track[0][1]), toY(track[0][0]));
        for (let i = 1; i < track.length; i++) {
            ctx.lineTo(toX(track[i][1]), toY(track[i][0]));
        }
        ctx.stroke();
    }
    ctx.restore();
}

function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function buildHighlights(wrapped) {
    const { patterns, records } = wrapped;
    const highlights = [];
    if (patterns.topMonth) {
        highlights.push({ label: 'Top month', value: `${patterns.topMonth.name} · ${formatNumber(patterns.topMonth.distance)} km` });
    }
    highlights.push({ label: 'Favorite day', value: patterns.favoriteWeekday.name });
    for (const key of ['longest', 'topSpeed']) {
        const record = records.find((r) => r.key === key);
        if (record) highlights.push({ label: record.label, value: formatRecordValue(record) });
    }
    highlights.push({ label: 'Longest streak', value: `${patterns.weeklyStreak} week${patterns.weeklyStreak === 1 ? '' : 's'} in a row` });
    return highlights.slice(0, 5);
}

/**
 * Renders the year summary as a 1080x1920 (9:16) story image.
 * @param {Object} wrapped - Result of computeWrapped()
 * @returns {Promise<Blob>}
 */
export async function generateWrappedImage(wrapped) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#2b0f4c');
    bg.addColorStop(0.45, '#140b26');
    bg.addColorStop(1, '#0d1117');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Title
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#c4b5fd';
    ctx.font = `600 40px ${FONT}`;
    ctx.letterSpacing = '12px';
    ctx.fillText(`MY ${wrapped.year}`, W / 2, 150);
    ctx.letterSpacing = '0px';

    const titleGrad = ctx.createLinearGradient(200, 0, W - 200, 0);
    titleGrad.addColorStop(0, ACCENT);
    titleGrad.addColorStop(1, ACCENT_2);
    ctx.fillStyle = titleGrad;
    ctx.font = `900 132px ${FONT}`;
    ctx.fillText('WRAPPED', W / 2, 280);

    // Map of every route
    const map = { x: 60, y: 330, w: W - 120, h: 680 };
    drawRoundRect(ctx, map.x, map.y, map.w, map.h, 36);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.fill();
    drawTracks(ctx, wrapped.map.tracks, { ...map, pad: 50, lineWidth: 3 });
    if (wrapped.map.hidden > 0) {
        ctx.fillStyle = TEXT_MUTED;
        ctx.font = `26px ${FONT}`;
        ctx.fillText(`+${wrapped.map.hidden} ride${wrapped.map.hidden === 1 ? '' : 's'} in other areas`, W / 2, map.y + map.h + 44);
    }

    // Totals (2x2 grid)
    const { totals } = wrapped;
    const lastStat = totals.calories > 0
        ? { value: formatNumber(totals.calories), label: 'kcal burned' }
        : { value: formatNumber(wrapped.activeDays), label: 'active days' };
    const stats = [
        { value: formatNumber(totals.rides), label: totals.rides === 1 ? 'ride' : 'rides' },
        { value: formatNumber(totals.distance), label: 'kilometers' },
        { value: formatNumber(totals.movingTime / 3600), label: 'hours moving' },
        lastStat,
    ];
    stats.forEach((stat, i) => {
        const cx = i % 2 === 0 ? W / 4 + 20 : (W * 3) / 4 - 20;
        const top = 1100 + Math.floor(i / 2) * 190;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = TEXT_PRIMARY;
        ctx.font = `800 96px ${FONT}`;
        ctx.fillText(stat.value, cx, top);
        ctx.fillStyle = TEXT_MUTED;
        ctx.font = `30px ${FONT}`;
        ctx.fillText(stat.label, cx, top + 108);
    });

    // Divider
    ctx.strokeStyle = DIVIDER;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(90, 1490);
    ctx.lineTo(W - 90, 1490);
    ctx.stroke();

    // Highlights
    buildHighlights(wrapped).forEach((item, i) => {
        const y = 1535 + i * 64;
        ctx.textBaseline = 'top';
        ctx.textAlign = 'left';
        ctx.fillStyle = TEXT_MUTED;
        ctx.font = `30px ${FONT}`;
        ctx.fillText(item.label, 90, y);
        ctx.textAlign = 'right';
        ctx.fillStyle = TEXT_PRIMARY;
        ctx.font = `700 32px ${FONT}`;
        ctx.fillText(item.value, W - 90, y);
    });

    // Branding
    ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.font = `24px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('fit parser', W - 40, H - 30);

    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
}

/**
 * Opens the native share sheet on touch devices (handy for posting as a story),
 * otherwise downloads the image.
 * @param {File} file - PNG file to share
 * @returns {Promise<'shared' | 'cancelled' | 'downloaded'>}
 */
export async function shareWrappedImage(file) {
    const isTouchDevice = window.matchMedia?.('(pointer: coarse)').matches;
    if (isTouchDevice && navigator.canShare?.({ files: [file] })) {
        try {
            await navigator.share({ files: [file] });
            return 'shared';
        } catch (error) {
            if (error?.name === 'AbortError') return 'cancelled';
            // Any other failure (e.g. lost user activation): fall back to download
        }
    }

    const url = URL.createObjectURL(file);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return 'downloaded';
}
