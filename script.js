/* =====================================================
   نقشه نقاط من - MapLibre + Neshan
   ===================================================== */

const NESHAN_MAP_KEY = "web.b0ac3ec6611a436c95c5d05d7bca09aa";
const NESHAN_SERVICE_KEY = "service.0e6da8c2c7a349b69a267b6385799e2d";
// اطمینان از دسترسی به شیء صحیح MapLibre
const maplibregl = window.maplibregl.default || window.maplibregl;

/* استایل‌های MapLibre نشان */
const MAP_STYLES = {
    'neshan-light': 'https://static.neshan.org/sdk/maplibre/styles/light.json',
    'neshan-dark': 'https://static.neshan.org/sdk/maplibre/styles/dark.json',
    'neshan-pastel': 'https://static.neshan.org/sdk/maplibre/styles/pastel.json'
};

/* وضعیت برنامه */
let map;
let points = [];
let markers = {};          // id -> maplibregl.Marker
let selectedPointId = null;
let hoveredMarkerId = null;
let db = null;
let currentLayerKey = 'neshan-light';
let topoLayerId = 'topo-overlay'; // شناسه لایه توپوگرافی روی نقشه

/* ---------- ابزارهای کمکی ---------- */
function $(id) { return document.getElementById(id); }

function showToast(msg, duration = 3000) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.add('hidden'), duration);
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatCoords(lat, lng) {
    return `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}`;
}

/* ---------- IndexedDB ---------- */
function openDB() {
    return new Promise((resolve, reject) => {
        const req = indexedDB.open('MapPointsDB', 1);
        req.onupgradeneeded = (e) => {
            const database = e.target.result;
            if (!database.objectStoreNames.contains('points')) {
                database.createObjectStore('points', { keyPath: 'id' });
            }
        };
        req.onsuccess = (e) => { db = e.target.result; resolve(db); };
        req.onerror = (e) => reject(e.target.error);
    });
}

function dbGetAll() {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('points', 'readonly');
        const req = tx.objectStore('points').getAll();
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
}

function dbPut(point) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('points', 'readwrite');
        tx.objectStore('points').put(point);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

function dbDelete(id) {
    return new Promise((resolve, reject) => {
        const tx = db.transaction('points', 'readwrite');
        tx.objectStore('points').delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
    });
}

/* ---------- ارتفاع ---------- */
async function fetchElevation(lat, lng) {
    try {
        const res = await fetch(`https://api.open-elevation.com/api/v1/lookup?locations=${lat},${lng}`);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.results && data.results[0]) return Math.round(data.results[0].elevation);
        return null;
    } catch (err) { console.warn('Elevation error:', err); return null; }
}

/* ---------- آدرس معکوس ---------- */
async function reverseGeocode(lat, lng) {
    try {
        const res = await fetch(`https://api.neshan.org/v5/reverse?lat=${lat}&lng=${lng}`,
            { headers: { 'Api-Key': NESHAN_SERVICE_KEY } });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        return data.formatted_address || data.address || null;
    } catch (err) { console.warn('Reverse geocode error:', err); return null; }
}

/* ---------- ساخت آیکن مارکر ---------- */
function makeMarkerElement(color, isHover = false) {
    const size = isHover ? 40 : 30;
    const el = document.createElement('div');
    el.className = 'custom-marker-icon' + (isHover ? ' marker-hover' : '');
    el.innerHTML = `
        <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24">
            <path fill="${color}" stroke="#fff" stroke-width="1.2"
                d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7z"/>
            <circle cx="12" cy="9" r="2.5" fill="#fff"/>
        </svg>`;
    return el;
}

/* ---------- ساخت Tooltip ---------- */
function makeTooltipHtml(point) {
    const lines = (point.description || '').split('\n');
    const coordLine = formatCoords(point.lat, point.lng);
    const rest = lines.filter(l => l.trim() !== '' && !l.trim().startsWith(coordLine.split(',')[0]))
        .slice(0, 4).join('\n');
    return `<div style="direction:ltr;text-align:left;font-family:monospace;font-size:11px;background:#f0f0f0;padding:2px 5px;border-radius:3px;margin-bottom:4px;">${escapeHtml(coordLine)}</div>` +
           (rest ? `<div style="white-space:pre-wrap;">${escapeHtml(rest)}</div>` : '');
}

/* ---------- ساخت Popup ---------- */
function makePopupHtml(point) {
    const coordLine = formatCoords(point.lat, point.lng);
    const desc = (point.description || '').split('\n')
        .filter(l => l.trim() !== '' && !l.trim().startsWith(coordLine.split(',')[0]))
        .join('\n');
    return `
        <div class="popup-title" style="font-weight:700;font-size:13px;margin-bottom:4px;">${escapeHtml(point.name || 'بدون نام')}</div>
        <div class="popup-coords" style="direction:ltr;text-align:left;font-family:monospace;background:#f0f0f0;padding:3px 6px;border-radius:3px;margin-bottom:6px;font-size:11px;">${escapeHtml(coordLine)}</div>
        ${point.elevation != null ? `<div style="font-size:11px;color:#555;margin-bottom:4px;">ارتفاع: ${point.elevation} متر</div>` : ''}
        ${desc ? `<div class="popup-desc" style="white-space:pre-wrap;margin-bottom:8px;line-height:1.5;">${escapeHtml(desc)}</div>` : ''}
        <div class="popup-actions" style="display:flex;gap:6px;margin-top:6px;">
            <button onclick="copyPointInfo('${point.id}')" style="flex:1;padding:5px;font-size:11px;border:none;border-radius:4px;background:#3399ff;color:#fff;cursor:pointer;font-family:inherit;">کپی</button>
            <button onclick="editPointById('${point.id}')" style="flex:1;padding:5px;font-size:11px;border:none;border-radius:4px;background:#ffa500;color:#fff;cursor:pointer;font-family:inherit;">ویرایش</button>
            <button onclick="deletePointById('${point.id}')" style="flex:1;padding:5px;font-size:11px;border:none;border-radius:4px;background:#e74c3c;color:#fff;cursor:pointer;font-family:inherit;">حذف</button>
        </div>
    `;
}

/* ---------- کپی / ویرایش / حذف (global) ---------- */
window.copyPointInfo = async function (id) {
    const p = points.find(x => x.id === id);
    if (!p) return;
    const coordLine = formatCoords(p.lat, p.lng);
    const text = `${p.name || ''}\n${coordLine}${p.elevation != null ? `\nارتفاع: ${p.elevation} متر` : ''}\n${p.description || ''}`;
    try {
        await navigator.clipboard.writeText(text);
        showToast('اطلاعات نقطه کپی شد ✅');
    } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text; document.body.appendChild(ta); ta.select();
        document.execCommand('copy'); document.body.removeChild(ta);
        showToast('اطلاعات نقطه کپی شد ✅');
    }
};

window.editPointById = function (id) {
    const p = points.find(x => x.id === id);
    if (p) openEditForm(p);
};

window.deletePointById = async function (id) {
    if (!confirm('این نقطه حذف شود؟')) return;
    await removePoint(id);
    showToast('نقطه حذف شد');
};

/* ---------- جعبه اطلاعات ---------- */
function showInfoBox(point) {
    const box = $('infoBox');
    const content = $('infoBoxContent');
    const coordLine = formatCoords(point.lat, point.lng);
    const lines = (point.description || '').split('\n')
        .filter(l => l.trim() !== '' && !l.trim().startsWith(coordLine.split(',')[0]));
    let html = `<div class="popup-title">${escapeHtml(point.name || 'بدون نام')}</div>`;
    html += `<div class="popup-coords">${escapeHtml(coordLine)}</div>`;
    if (point.elevation != null) html += `<div style="font-size:11px;color:#555;">ارتفاع: ${point.elevation} متر</div>`;
    if (lines.length) html += `<div class="popup-desc" style="margin-top:6px;">${escapeHtml(lines.join('\n'))}</div>`;
    content.innerHTML = html;
    box.classList.remove('hidden');
    $('infoBoxTitle').textContent = point.name || 'اطلاعات نقطه';
    $('copyInfoBtn').onclick = () => window.copyPointInfo(point.id);
}
function hideInfoBox() { $('infoBox').classList.add('hidden'); }

/* ---------- فرم ویرایش ---------- */
function openEditForm(point = null) {
    $('editFormModal').classList.remove('hidden');
    if (point) {
        $('editFormTitle').textContent = 'ویرایش نقطه';
        $('pointId').value = point.id;
        $('pointLat').value = point.lat;
        $('pointLng').value = point.lng;
        $('pointName').value = point.name || '';
        $('pointDesc').value = point.description || '';
        $('pointColor').value = point.color || '#ff0000';
    } else {
        $('editFormTitle').textContent = 'افزودن نقطه جدید';
        $('pointId').value = '';
        $('pointLat').value = ''; $('pointLng').value = '';
        $('pointName').value = ''; $('pointDesc').value = '';
        $('pointColor').value = '#ff0000';
    }
}
function closeEditForm() { $('editFormModal').classList.add('hidden'); }

async function savePointFromForm(e) {
    e.preventDefault();
    const id = $('pointId').value || ('p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
    const lat = parseFloat($('pointLat').value);
    const lng = parseFloat($('pointLng').value);
    if (isNaN(lat) || isNaN(lng)) { showToast('مختصات نامعتبر'); return; }
    const name = $('pointName').value.trim() || 'بدون نام';
    const color = $('pointColor').value;
    let desc = $('pointDesc').value;
    const coordLine = formatCoords(lat, lng);
    const restLines = desc.split('\n').filter(l => l.trim() !== '' && !l.trim().startsWith(lat.toFixed(6).slice(0, 5)));
    desc = coordLine + (restLines.length ? '\n' + restLines.join('\n') : '');

    const existing = points.find(p => p.id === id);
    const point = { id, lat, lng, name, description: desc, color, elevation: existing ? existing.elevation : null };
    await dbPut(point);
    if (existing) Object.assign(existing, point);
    else points.push(point);

    renderMarker(point);
    renderPointsList();
    closeEditForm();
    showToast('نقطه ذخیره شد ✅');

    if (point.elevation == null) {
        const elev = await fetchElevation(lat, lng);
        if (elev != null) {
            point.elevation = elev;
            await dbPut(point);
            renderMarker(point);
            if (selectedPointId === id) showInfoBox(point);
        }
    }
}

async function removePoint(id) {
    await dbDelete(id);
    points = points.filter(p => p.id !== id);
    if (markers[id]) { markers[id].remove(); delete markers[id]; }
    if (selectedPointId === id) { selectedPointId = null; hideInfoBox(); }
    renderPointsList();
}

/* ---------- رندر مارکر MapLibre ---------- */
function renderMarker(point) {
    if (markers[point.id]) markers[point.id].remove();

    const el = makeMarkerElement(point.color || '#ff0000', false);

    // Tooltip با hover
        el.addEventListener('mouseenter', () => {
        hoveredMarkerId = point.id;
        el.innerHTML = makeMarkerElement(point.color || '#ff0000', true).innerHTML;
        el.classList.add('marker-hover');
        const tip = new maplibregl.Popup({
            closeButton: false, closeOnClick: false, offset: 25,
            className: 'custom-tooltip-popup'
        }).setLngLat([point.lng, point.lat]).setHTML(makeTooltipHtml(point)).addTo(map);
        el._tooltip = tip;
    });
    el.addEventListener('mouseleave', () => {
        hoveredMarkerId = null;
        el.innerHTML = makeMarkerElement(point.color || '#ff0000', false).innerHTML;
        el.classList.remove('marker-hover');
        if (el._tooltip) { el._tooltip.remove(); el._tooltip = null; }
    });

    // ابتدا شیء صحیح maplibregl را دریافت کنید
	const maplibre = window.maplibregl.default || window.maplibregl;

	const popup = new maplibregl.Popup({ offset: 30, maxWidth: '300px' })
        .setHTML(makePopupHtml(point));

    const marker = new maplibregl.Marker({ element: el, anchor: 'bottom' })
        .setLngLat([point.lng, point.lat])
        .setPopup(popup)
        .addTo(map);

    marker.getElement().addEventListener('click', () => {
        selectedPointId = point.id;
        showInfoBox(point);
        highlightListItem(point.id);
    });

    markers[point.id] = marker;
}

/* ---------- لیست نقاط ---------- */
function renderPointsList(filter = '') {
    const list = $('pointsList');
    list.innerHTML = '';
    const q = filter.trim().toLowerCase();
    const filtered = points.filter(p => {
        if (!q) return true;
        return (p.name || '').toLowerCase().includes(q) ||
               (p.description || '').toLowerCase().includes(q) ||
               String(p.lat).includes(q) || String(p.lng).includes(q);
    });
    if (!filtered.length) {
        list.innerHTML = '<div style="text-align:center;color:#999;font-size:12px;padding:20px;">نقطه‌ای یافت نشد</div>';
        return;
    }
    filtered.forEach(p => {
        const item = document.createElement('div');
        item.className = 'point-item' + (selectedPointId === p.id ? ' selected' : '');
        item.dataset.id = p.id;
        item.innerHTML = `
            <span class="point-color-dot" style="background:${p.color || '#ff0000'}"></span>
            <div class="point-info">
                <div class="point-name">${escapeHtml(p.name || 'بدون نام')}</div>
                <div class="point-coords">${formatCoords(p.lat, p.lng)}</div>
            </div>
            <div class="point-actions">
                <button title="ویرایش" data-action="edit">✏️</button>
                <button title="حذف" data-action="delete">🗑️</button>
            </div>
        `;
        item.addEventListener('click', (e) => {
            if (e.target.dataset.action === 'edit') { openEditForm(p); return; }
            if (e.target.dataset.action === 'delete') { window.deletePointById(p.id); return; }
            selectedPointId = p.id;
            map.flyTo({ center: [p.lng, p.lat], zoom: Math.max(map.getZoom(), 14) });
            showInfoBox(p);
            highlightListItem(p.id);
            if (markers[p.id]) markers[p.id].togglePopup();
        });
        list.appendChild(item);
    });
}

function highlightListItem(id) {
    document.querySelectorAll('.point-item').forEach(el => {
        el.classList.toggle('selected', el.dataset.id === id);
    });
}

/* ---------- کلیک روی نقشه ---------- */
async function onMapClick(e) {
    const lat = e.lngLat.lat;
    const lng = e.lngLat.lng;
    openEditForm();
    $('pointLat').value = lat.toFixed(6);
    $('pointLng').value = lng.toFixed(6);
    $('pointDesc').value = formatCoords(lat, lng);
    $('pointName').value = 'نقطه جدید';

    showToast('در حال دریافت ارتفاع...', 1500);
    const elev = await fetchElevation(lat, lng);
    if (elev != null) {
        showToast(`ارتفاع: ${elev} متر`, 2500);
        $('editFormModal').dataset.elevation = elev;
    } else {
        showToast('ارتفاع دریافت نشد (اتصال را بررسی کنید)', 2500);
    }
    const addr = await reverseGeocode(lat, lng);
    if (addr) $('pointDesc').value = formatCoords(lat, lng) + '\n' + addr;
}

/* ---------- تغییر لایه ---------- */
function setLayer(key) {
    // حذف لایه توپوگرافی قبلی اگر وجود دارد
    if (map.getLayer(topoLayerId)) {
        map.removeLayer(topoLayerId);
        if (map.getSource(topoLayerId)) map.removeSource(topoLayerId);
    }

    currentLayerKey = key;

    if (key === 'topo') {
        // اضافه کردن لایه توپوگرافی روی نقشه
        if (!map.getSource(topoLayerId)) {
            map.addSource(topoLayerId, {
                type: 'raster',
                tiles: ['https://a.tile.opentopomap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '© OpenTopoMap'
            });
        }
        // اضافه کردن لایه رستر (اگر قبلاً حذف شده)
        if (!map.getLayer(topoLayerId)) {
            // پیدا کردن اولین لایه برچسب برای قرار دادن توپوگرافی زیر آن
            const layers = map.getStyle().layers;
            let firstSymbolId;
            for (const l of layers) {
                if (l.type === 'symbol') { firstSymbolId = l.id; break; }
            }
            map.addLayer({
                id: topoLayerId,
                type: 'raster',
                source: topoLayerId,
                paint: { 'raster-opacity': 1 }
            }, firstSymbolId);
        }
        showToast('لایه توپوگرافی فعال شد', 2000);
        return;
    }

    if (key === 'offline') {
        showToast('لایه آفلاین در نسخه فعلی غیرفعال است.', 3000);
        return;
    }

    // تغییر استایل MapLibre نشان
    if (MAP_STYLES[key]) {
        map.setStyle(MAP_STYLES[key]);
        // پس از تغییر استایل، لایه توپوگرافی حذف می‌شود (چون استایل جدید است)
        map.once('styledata', () => {
            // اطمینان از اینکه مارکرها هنوز هستند
            Object.values(markers).forEach(m => { if (!m._map) m.addTo(map); });
        });
    }
}

/* ---------- اکسل ---------- */
function importExcel(file) {
    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const data = new Uint8Array(e.target.result);
            const wb = XLSX.read(data, { type: 'array' });
            const ws = wb.Sheets[wb.SheetNames[0]];
            const rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
            let added = 0;
            for (const row of rows) {
                const lat = parseFloat(row.lat ?? row.Lat ?? row.عرض);
                const lng = parseFloat(row.lng ?? row.Lng ?? row.lon ?? row.طول);
                if (isNaN(lat) || isNaN(lng)) continue;
                const name = (row.name ?? row.Name ?? row.نام ?? 'بدون نام').toString();
                const color = (row.color ?? row.Color ?? row.رنگ ?? '#ff0000').toString();
                let desc = (row.description ?? row.Description ?? row.توضیحات ?? '').toString();
                const coordLine = formatCoords(lat, lng);
                if (!desc.startsWith(coordLine)) desc = coordLine + (desc ? '\n' + desc : '');
                const id = 'p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
                const point = { id, lat, lng, name, description: desc, color, elevation: null };
                await dbPut(point); points.push(point); renderMarker(point); added++;
            }
            renderPointsList();
            showToast(`${added} نقطه از اکسل اضافه شد ✅`, 3500);
        } catch (err) { console.error(err); showToast('خطا در خواندن فایل اکسل'); }
    };
    reader.readAsArrayBuffer(file);
}

function exportExcel() {
    if (!points.length) { showToast('نقطه‌ای برای خروجی نیست'); return; }
    const data = points.map(p => ({
        lat: p.lat, lng: p.lng, name: p.name,
        description: (p.description || '').replace(/\n/g, ' | '),
        color: p.color, elevation: p.elevation != null ? p.elevation : ''
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Points');
    XLSX.writeFile(wb, 'points.xlsx');
    showToast('فایل اکسل ذخیره شد ✅');
}

function exportCsv() {
    if (!points.length) { showToast('نقطه‌ای برای خروجی نیست'); return; }
    const header = 'lat,lng,name,description,color,elevation\n';
    const rows = points.map(p => {
        const desc = `"${(p.description || '').replace(/"/g, '""').replace(/\n/g, ' | ')}"`;
        return `${p.lat},${p.lng},"${(p.name || '').replace(/"/g, '""')}",${desc},${p.color},${p.elevation ?? ''}`;
    }).join('\n');
    const blob = new Blob(['\ufeff' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'points.csv'; a.click();
    showToast('فایل CSV ذخیره شد ✅');
}

function backupJson() {
    if (!points.length) { showToast('نقطه‌ای برای بکاپ نیست'); return; }
    const blob = new Blob([JSON.stringify(points, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'points-backup.json'; a.click();
    showToast('بکاپ JSON ذخیره شد ✅');
}

function restoreJson(file) {
    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const arr = JSON.parse(e.target.result);
            if (!Array.isArray(arr)) throw new Error('فرمت نامعتبر');
            let added = 0;
            for (const p of arr) {
                if (typeof p.lat !== 'number' || typeof p.lng !== 'number') continue;
                const id = p.id || ('p_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
                const point = { id, lat: p.lat, lng: p.lng, name: p.name || 'بدون نام',
                    description: p.description || '', color: p.color || '#ff0000', elevation: p.elevation ?? null };
                await dbPut(point);
                if (!points.find(x => x.id === id)) { points.push(point); renderMarker(point); }
                added++;
            }
            renderPointsList();
            showToast(`${added} نقطه بازیابی شد ✅`, 3500);
        } catch (err) { console.error(err); showToast('خطا در بازیابی JSON'); }
    };
    reader.readAsText(file);
}

function downloadSample() {
    const data = [
        { lat: 35.6892, lng: 51.3890, name: 'نقطه اول', description: 'خط اول توضیح | خط دوم توضیح', color: '#ff0000' },
        { lat: 35.7000, lng: 51.4000, name: 'نقطه دوم', description: 'توضیحات نمونه', color: '#00aa00' }
    ];
    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sample');
    XLSX.writeFile(wb, 'sample-points.xlsx');
    showToast('نمونه اکسل دانلود شد ✅');
}

/* ---------- نقاط نمونه ---------- */


/* ---------- رویدادها ---------- */
function bindUI() {
    $('togglePanelBtn').addEventListener('click', () => $('sidePanel').classList.toggle('hidden'));
    $('closePanelBtn').addEventListener('click', () => $('sidePanel').classList.add('hidden'));
    $('infoBoxClose').addEventListener('click', hideInfoBox);
    $('layerSelect').addEventListener('change', (e) => setLayer(e.target.value));
    $('searchInput').addEventListener('input', (e) => renderPointsList(e.target.value));
    $('exportExcelBtn').addEventListener('click', exportExcel);
    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('importExcelBtn').addEventListener('click', () => $('importExcelInput').click());
    $('importExcelInput').addEventListener('change', (e) => { if (e.target.files[0]) importExcel(e.target.files[0]); e.target.value = ''; });
    $('backupJsonBtn').addEventListener('click', backupJson);
    $('restoreJsonBtn').addEventListener('click', () => $('restoreJsonInput').click());
    $('restoreJsonInput').addEventListener('change', (e) => { if (e.target.files[0]) restoreJson(e.target.files[0]); e.target.value = ''; });
    $('downloadSampleBtn').addEventListener('click', downloadSample);
    $('pointForm').addEventListener('submit', savePointFromForm);
    $('editFormClose').addEventListener('click', closeEditForm);
    $('editFormCancel').addEventListener('click', closeEditForm);
    $('editFormModal').addEventListener('click', (e) => { if (e.target.id === 'editFormModal') closeEditForm(); });
}

/* ---------- راه‌اندازی ---------- */
async function init() {
    await openDB();

        map = new maplibregl.Map({
        container: 'map',
        style: MAP_STYLES['neshan-light'],
        center: [51.3890, 35.6892], // [lng, lat]
        zoom: 10,
        apiKey: NESHAN_MAP_KEY
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-left');

    map.on('load', async () => {
        // بارگذاری نقاط
        points = await dbGetAll();
        points.forEach(renderMarker);
        renderPointsList();
        showToast('نقشه آماده است ✅', 2000);
    });

    map.on('click', onMapClick);

    bindUI();
}

document.addEventListener('DOMContentLoaded', init);