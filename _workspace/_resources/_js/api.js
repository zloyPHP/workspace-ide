// =========================================================================
// Файл: /_workspace/_resources/_js/api.js (Часть 1 из 3)
// Описание: Состояние приложения, localStorage, черновики и XHR-загрузка
// =========================================================================
const appEl = document.getElementById('wsApp');

export const CSRF = appEl ? (appEl.dataset.csrf || '') : '';
export const ROOT_NAME = appEl ? (appEl.dataset.root || 'root') : 'root';
const STORAGE_KEY = `ws_ide_state_${ROOT_NAME}`;
const DRAFTS_KEY  = `ws_ide_drafts_${ROOT_NAME}`;

export const state = {
    curDir: '',
    items: [],              // Текущий список объектов в открытой папке
    selectionMode: false,   // Режим отображения чекбоксов мультивыбора
    selected: new Set(),    // Выделенные пути для массовых операций
    tabs: [],               // Открытые вкладки: { path, name, ext, content, savedContent, perms, size, cmMode }
    activePath: null,
    viewMode: 'ide',        // 'ide' | 'grid'
    searchHits: [],
};

export function saveSessionState() {
    try {
        const payload = {
            curDir: state.curDir,
            viewMode: state.viewMode,
            activePath: state.activePath,
            tabPaths: state.tabs.map(t => t.path),
        };
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (e) {
        // Игнорируем ограничения приватного режима
    }
}

export function loadSessionState() {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        const data = JSON.parse(raw);
        return (data && typeof data === 'object') ? data : null;
    } catch (e) {
        return null;
    }
}

// Защита от потери несохранённого кода при сбое памяти или перезагрузке браузера
export function saveDraft(relPath, content) {
    try {
        if (!relPath || typeof content !== 'string' || content.length > 1500000) return;
        const raw = localStorage.getItem(DRAFTS_KEY);
        const drafts = raw ? (JSON.parse(raw) || {}) : {};
        drafts[relPath] = { content, ts: Date.now() };
        const keys = Object.keys(drafts);
        if (keys.length > 15) {
            keys.sort((a, b) => (drafts[a].ts || 0) - (drafts[b].ts || 0));
            delete drafts[keys[0]];
        }
        localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
    } catch (e) {
        // Игнорируем переполнение квоты localStorage
    }
}

export function loadDraft(relPath) {
    try {
        const raw = localStorage.getItem(DRAFTS_KEY);
        if (!raw) return null;
        const drafts = JSON.parse(raw);
        if (drafts && drafts[relPath] && typeof drafts[relPath].content === 'string') {
            return drafts[relPath].content;
        }
        return null;
    } catch (e) {
        return null;
    }
}

export function removeDraft(relPath) {
    try {
        const raw = localStorage.getItem(DRAFTS_KEY);
        if (!raw) return;
        const drafts = JSON.parse(raw);
        if (drafts && relPath in drafts) {
            delete drafts[relPath];
            localStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
        }
    } catch (e) {
        // Игнорируем
    }
}

export function esc(s) {
    return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export async function apiGet(params) {
    const queryObj = { ...params, _t: Date.now() };
    const qs = new URLSearchParams(queryObj).toString();
    const res = await fetch(`?${qs}`, { cache: 'no-store' });
    return res.json();
}

export async function apiPost(apiName, bodyObj) {
    const fd = new FormData();
    Object.entries(bodyObj).forEach(([k, v]) => fd.append(k, String(v)));
    const res = await fetch(`?api=${encodeURIComponent(apiName)}`, {
        method: 'POST',
        headers: { 'X-CSRF-Token': CSRF },
        cache: 'no-store',
        body: fd,
    });
    return res.json();
}

export function apiUploadFileXHR(dirPath, file, onPercent = null, signal = null, relSubPath = '') {
    return new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        const fd = new FormData();
        fd.append('path', dirPath);
        fd.append('files[]', file);
        if (relSubPath) {
            fd.append('relPaths[]', relSubPath);
        }

        xhr.open('POST', '?api=upload', true);
        xhr.setRequestHeader('X-CSRF-Token', CSRF);

        if (signal) {
            if (signal.aborted) {
                resolve({ ok: false, aborted: true, error: 'Отменено' });
                return;
            }
            signal.addEventListener('abort', () => xhr.abort(), { once: true });
        }

        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable && onPercent) {
                const pct = Math.min(99, Math.round((e.loaded / e.total) * 100));
                onPercent(pct);
            }
        };

        xhr.onload = () => {
            try {
                const data = JSON.parse(xhr.responseText);
                if (data && data.ok) {
                    if (onPercent) onPercent(100);
                    resolve({ ok: true });
                } else {
                    resolve({ ok: false, error: data?.error || 'Ошибка загрузки' });
                }
            } catch (e) {
                resolve({ ok: false, error: 'Некорректный ответ сервера' });
            }
        };

        xhr.onerror = () => resolve({ ok: false, error: 'Сбой сети при загрузке' });
        xhr.onabort = () => resolve({ ok: false, aborted: true, error: 'Отменено' });

        xhr.send(fd);
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_js/api.js (Часть 2 из 3)
// Описание: Интерактивные уведомления с полосой прогресса и паузой
// =========================================================================
export function toast(msg, type = 'ok', duration = 4000) {
    const box = document.getElementById('wsToastBox');
    if (!box) return;

    const el = document.createElement('div');
    el.className = `ws-toast ${type}`;
    el.innerHTML = `
        <span class="ws-toast-msg">${esc(msg)}</span>
        <button type="button" class="ws-toast-close" data-tip="Закрыть"><span class="ws-ico ico-close"></span></button>
        <div class="ws-toast-bar"></div>
    `;
    box.appendChild(el);

    const bar = el.querySelector('.ws-toast-bar');
    const closeBtn = el.querySelector('.ws-toast-close');

    let remaining = duration;
    let startTime = 0;
    let timerId = null;
    let closed = false;

    const removeToast = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timerId);
        el.style.transition = 'opacity 0.16s ease, transform 0.16s ease';
        el.style.opacity = '0';
        el.style.transform = 'translateY(-6px)';
        setTimeout(() => el.remove(), 170);
    };

    const startTimer = () => {
        startTime = performance.now();
        bar.style.transition = 'none';
        bar.style.transform = `scaleX(${remaining / duration})`;
        bar.getBoundingClientRect();
        bar.style.transition = `transform ${remaining}ms linear`;
        bar.style.transform = 'scaleX(0)';
        timerId = setTimeout(removeToast, remaining);
    };

    const pauseTimer = () => {
        clearTimeout(timerId);
        const elapsed = performance.now() - startTime;
        remaining = Math.max(0, remaining - elapsed);
        bar.style.transition = 'none';
        bar.style.transform = `scaleX(${remaining / duration})`;
    };

    el.addEventListener('mouseenter', pauseTimer);
    el.addEventListener('mouseleave', () => {
        if (!closed && remaining > 0) startTimer();
    });
    closeBtn.addEventListener('click', removeToast);

    startTimer();
}
// =========================================================================
// Файл: /_workspace/_resources/_js/api.js (Часть 3 из 3)
// Описание: Определение синтаксиса CodeMirror и CSS-классов SVG-иконок
// =========================================================================
export function detectMode(ext) {
    const map = {
        php: 'application/x-httpd-php',
        phtml: 'application/x-httpd-php',
        js: 'javascript',
        mjs: 'javascript',
        ts: 'javascript',
        json: 'application/json',
        css: 'css',
        scss: 'css',
        less: 'css',
        html: 'htmlmixed',
        htm: 'htmlmixed',
        xml: 'xml',
        svg: 'xml',
        sql: 'text/x-sql',
    };
    return map[String(ext || '').toLowerCase()] || 'text/plain';
}

export function getFileIconClass(item) {
    if (item.isDir) return 'ico-folder';
    const ext = String(item.ext || '').toLowerCase();
    const map = {
        php: 'ico-file-php',
        phtml: 'ico-file-php',
        js: 'ico-file-js',
        mjs: 'ico-file-js',
        ts: 'ico-file-js',
        css: 'ico-file-css',
        scss: 'ico-file-css',
        less: 'ico-file-css',
        html: 'ico-file-html',
        htm: 'ico-file-html',
        xml: 'ico-file-html',
        json: 'ico-file-json',
        png: 'ico-file-img',
        jpg: 'ico-file-img',
        jpeg: 'ico-file-img',
        gif: 'ico-file-img',
        webp: 'ico-file-img',
        svg: 'ico-file-img',
        ico: 'ico-file-img',
        bmp: 'ico-file-img',
        mp3: 'ico-file-audio',
        wav: 'ico-file-audio',
        ogg: 'ico-file-audio',
        flac: 'ico-file-audio',
        aac: 'ico-file-audio',
        m4a: 'ico-file-audio',
        mp4: 'ico-file-video',
        webm: 'ico-file-video',
        mov: 'ico-file-video',
        avi: 'ico-file-video',
        mkv: 'ico-file-video',
        pdf: 'ico-file-pdf',
        zip: 'ico-archive',
        rar: 'ico-archive',
        '7z': 'ico-archive',
        tar: 'ico-archive',
        gz: 'ico-archive',
    };
    return map[ext] || 'ico-file';
}
