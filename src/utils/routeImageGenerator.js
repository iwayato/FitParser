import { secondsToHHMM, formatDate } from './otherParsers';

const W = 1080;
const H = 1080;
const HEADER_H = 110;
const FOOTER_H = 260;
const MAP_Y = HEADER_H;
const MAP_H = H - HEADER_H - FOOTER_H;
const MAP_PAD = 70;

const ACCENT = '#ff6b35';
const TEXT_PRIMARY = '#ffffff';
const TEXT_MUTED = '#8b949e';
const BG_DARK = '#0d1117';
const BG_LIGHT = '#161b22';
const DIVIDER = '#30363d';

function drawRoundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let truncated = text;
    while (ctx.measureText(truncated + '…').width > maxWidth && truncated.length > 0) {
        truncated = truncated.slice(0, -1);
    }
    return truncated + '…';
}

const TILE_SIZE = 256;
const TILE_URL = 'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png';
const TILE_SUBDOMAINS = ['a', 'b', 'c'];
const MAX_ZOOM = 18;
const TILE_TIMEOUT_MS = 8000;

// Web Mercator projection: lat/lng -> world pixel coordinates at zoom 0
function project(lat, lng) {
    const sin = Math.sin((Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180);
    return {
        x: TILE_SIZE * (lng + 180) / 360,
        y: TILE_SIZE * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
    };
}

function loadTile(z, x, y) {
    const n = 2 ** z;
    const wx = ((x % n) + n) % n;
    if (y < 0 || y >= n) return Promise.resolve(null);
    const s = TILE_SUBDOMAINS[Math.abs(wx + y) % TILE_SUBDOMAINS.length];
    const url = TILE_URL.replace('{s}', s).replace('{z}', z).replace('{x}', wx).replace('{y}', y);
    return new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = setTimeout(() => resolve(null), TILE_TIMEOUT_MS);
        img.onload = () => { clearTimeout(timer); resolve(img); };
        img.onerror = () => { clearTimeout(timer); resolve(null); };
        img.src = url;
    });
}

async function drawMap(ctx, points, mx, my, mw, mh) {
    const projected = points.map(p => project(p.lat, p.lng));
    const xs = projected.map(p => p.x);
    const ys = projected.map(p => p.y);
    const minX = Math.min(...xs), maxX = Math.max(...xs);
    const minY = Math.min(...ys), maxY = Math.max(...ys);

    // Fractional zoom that fits the route inside the map area with padding
    const fitW = Math.max(maxX - minX, 1e-9);
    const fitH = Math.max(maxY - minY, 1e-9);
    const zoomF = Math.min(
        MAX_ZOOM,
        Math.log2(Math.min((mw - MAP_PAD * 2) / fitW, (mh - MAP_PAD * 2) / fitH))
    );
    // Fetch tiles one level above and downscale them, so the image stays sharp
    const tileZoom = Math.max(0, Math.min(MAX_ZOOM, Math.ceil(zoomF)));
    const worldScale = 2 ** zoomF;
    const tileScale = 2 ** (zoomF - tileZoom);
    const drawnTile = TILE_SIZE * tileScale;

    const cx = ((minX + maxX) / 2) * worldScale;
    const cy = ((minY + maxY) / 2) * worldScale;
    const left = cx - mw / 2;
    const top = cy - mh / 2;
    const toCanvas = (p) => ({ x: mx + p.x * worldScale - left, y: my + p.y * worldScale - top });

    ctx.save();
    ctx.beginPath();
    ctx.rect(mx, my, mw, mh);
    ctx.clip();
    ctx.fillStyle = '#e5e3df';
    ctx.fillRect(mx, my, mw, mh);

    // Tiles
    const tx0 = Math.floor(left / drawnTile);
    const tx1 = Math.floor((left + mw) / drawnTile);
    const ty0 = Math.floor(top / drawnTile);
    const ty1 = Math.floor((top + mh) / drawnTile);
    const jobs = [];
    for (let tx = tx0; tx <= tx1; tx++) {
        for (let ty = ty0; ty <= ty1; ty++) {
            jobs.push(loadTile(tileZoom, tx, ty).then(img => ({ img, tx, ty })));
        }
    }
    const tiles = await Promise.all(jobs);
    for (const { img, tx, ty } of tiles) {
        if (!img) continue;
        const dx = mx + tx * drawnTile - left;
        const dy = my + ty * drawnTile - top;
        // +1 avoids hairline seams between scaled tiles
        ctx.drawImage(img, Math.floor(dx), Math.floor(dy), Math.ceil(drawnTile) + 1, Math.ceil(drawnTile) + 1);
    }

    // Route line (matches the Leaflet polyline: blue, weight 5)
    const pts = projected.map(toCanvas);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.strokeStyle = 'blue';
    ctx.globalAlpha = 1;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Start / end markers (green / red, like the detail map)
    const drawDot = (p, color) => {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 12, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
    };
    drawDot(pts[0], 'green');
    drawDot(pts[pts.length - 1], 'red');

    // Attribution (required by OpenStreetMap)
    const attribution = '© OpenStreetMap contributors';
    ctx.font = '16px system-ui, -apple-system, sans-serif';
    const aw = ctx.measureText(attribution).width + 16;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
    ctx.fillRect(mx + mw - aw, my + mh - 26, aw, 26);
    ctx.fillStyle = '#333';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(attribution, mx + mw - 8, my + mh - 13);
    ctx.restore();
}

export async function generateRouteImage(route) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Background
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, BG_DARK);
    bg.addColorStop(1, BG_LIGHT);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const { points, summary, routeName } = route;

    // Header: route name
    ctx.fillStyle = TEXT_PRIMARY;
    ctx.font = 'bold 46px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const nameText = truncateText(ctx, routeName || 'Route', W - 120);
    ctx.fillText(nameText, W / 2, 60);

    // Header: date
    if (summary?.startTime) {
        ctx.fillStyle = TEXT_MUTED;
        ctx.font = '24px system-ui, -apple-system, sans-serif';
        ctx.fillText(formatDate(new Date(summary.startTime.toString())), W / 2, 96);
    }

    // Map drawing (same tiles and styling as the route detail map)
    if (points?.length > 1) {
        await drawMap(ctx, points, 0, MAP_Y, W, MAP_H);
    }

    // Divider
    const divY = H - FOOTER_H;
    ctx.strokeStyle = DIVIDER;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(50, divY);
    ctx.lineTo(W - 50, divY);
    ctx.stroke();

    // Stats
    const row1Stats = [
        { label: 'Distance', value: `${Math.round((summary?.totalDistance ?? 0) * 100) / 100} km` },
        { label: 'Moving Time', value: secondsToHHMM(summary?.totalMovingTime ?? 0) },
        { label: 'Avg Speed', value: `${Math.round((summary?.avgSpeed ?? 0) * 10) / 10} km/h` },
    ];

    const row2Candidates = [];
    if (summary?.totalAscent) row2Candidates.push({ label: 'Ascent', value: `${Math.round(summary.totalAscent)} m` });
    if (summary?.maxSpeed) row2Candidates.push({ label: 'Max Speed', value: `${Math.round(summary.maxSpeed * 10) / 10} km/h` });
    if (summary?.avgHeartRate) row2Candidates.push({ label: 'Avg HR', value: `${Math.round(summary.avgHeartRate)} bpm` });
    const row2Stats = row2Candidates.slice(0, 3);

    const drawStatRow = (stats, y, valueFont, labelFont, valueH) => {
        const colW = W / stats.length;
        stats.forEach((stat, i) => {
            const cx = colW * i + colW / 2;
            ctx.fillStyle = ACCENT;
            ctx.font = valueFont;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(stat.value, cx, y);
            ctx.fillStyle = TEXT_MUTED;
            ctx.font = labelFont;
            ctx.fillText(stat.label, cx, y + valueH);
        });
    };

    const row1Y = divY + 28;
    drawStatRow(row1Stats, row1Y, 'bold 54px system-ui, -apple-system, sans-serif', '24px system-ui, -apple-system, sans-serif', 60);

    if (row2Stats.length > 0) {
        const row2Y = row1Y + 118;
        drawStatRow(row2Stats, row2Y, 'bold 36px system-ui, -apple-system, sans-serif', '20px system-ui, -apple-system, sans-serif', 42);
    }

    // Branding
    ctx.fillStyle = DIVIDER;
    ctx.font = '20px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText('fit parser', W - 30, H - 16);

    return new Promise((resolve) => {
        canvas.toBlob((blob) => resolve(blob), 'image/png');
    });
}

export async function shareRouteImage(route) {
    const blobPromise = generateRouteImage(route);

    if (navigator.clipboard?.write) {
        // Passing the promise (not the blob) keeps the user gesture valid in Safari
        // while the map tiles are still loading
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
        return 'copied';
    }

    const blob = await blobPromise;

    // Fallback: download the image
    const safeName = (route.routeName || 'route').replace(/[^a-z0-9_\-]/gi, '_');
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${safeName}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return 'downloaded';
}
