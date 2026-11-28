// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 1 из 11)
// Описание: Универсальные модальные диалоги (замена alert/confirm/prompt)
// =========================================================================
import { apiGet, apiPost, apiUploadFileXHR, toast, esc, detectMode } from '../_js/api.js?v=21';

function isSafeSameOriginUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return true;
    return trimmed.startsWith(window.location.origin + '/');
}

const backdrop = document.getElementById('wsModal');
const cardEl   = document.getElementById('wsModalCard');
const titleEl  = document.getElementById('wsModalTitle');
const bodyEl   = document.getElementById('wsModalBody');
const closeBtn = document.getElementById('wsModalClose');

let activeCloseResolver = null;

export function closeModal(result = null) {
    if (!backdrop) return;
    backdrop.hidden = true;
    cardEl.classList.remove('is-wide', 'is-compact');
    bodyEl.innerHTML = '';
    if (activeCloseResolver) {
        const res = activeCloseResolver;
        activeCloseResolver = null;
        res(result);
    }
}

export function openModal(title, html, size = '') {
    closeModal(null);
    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    if (size === 'wide') cardEl.classList.add('is-wide');
    if (size === 'compact') cardEl.classList.add('is-compact');
    backdrop.hidden = false;
}

if (closeBtn) closeBtn.onclick = () => closeModal(null);
if (backdrop) {
    backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(null);
    });
}
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && backdrop && !backdrop.hidden) {
        closeModal(null);
    }
});

export function showAlert(title, message, isError = false) {
    return new Promise((resolve) => {
        openModal(title, `
            <p class="ws-modal-text" style="${isError ? 'color:#fda4af;' : ''}">${esc(message).replace(/\n/g, '<br>')}</p>
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-primary" id="wsDlgOk">Понятно</button>
            </div>
        `, 'compact');
        activeCloseResolver = () => resolve(true);
        const ok = document.getElementById('wsDlgOk');
        ok.focus();
        ok.onclick = () => closeModal(true);
    });
}

export function showConfirm(title, message, okLabel = 'Подтвердить', isDanger = false) {
    return new Promise((resolve) => {
        openModal(title, `
            <p class="ws-modal-text">${esc(message).replace(/\n/g, '<br>')}</p>
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsDlgCancel">Отмена</button>
                <button type="button" class="ws-btn ${isDanger ? 'ws-btn-danger' : 'ws-btn-primary'}" id="wsDlgConfirm">${esc(okLabel)}</button>
            </div>
        `, 'compact');
        activeCloseResolver = (val) => resolve(Boolean(val));
        document.getElementById('wsDlgCancel').onclick = () => closeModal(false);
        const ok = document.getElementById('wsDlgConfirm');
        ok.focus();
        ok.onclick = () => closeModal(true);
    });
}

export function showPrompt(title, label, defaultValue = '', okLabel = 'Сохранить', selectBeforeExt = false) {
    return new Promise((resolve) => {
        openModal(title, `
            <label class="ws-modal-label">${esc(label)}</label>
            <input type="text" id="wsDlgInput" class="ws-input" value="${esc(defaultValue)}">
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsDlgCancel">Отмена</button>
                <button type="button" class="ws-btn ws-btn-primary" id="wsDlgSubmit">${esc(okLabel)}</button>
            </div>
        `, 'compact');
        activeCloseResolver = (val) => resolve(val);
        const inp = document.getElementById('wsDlgInput');
        inp.focus();
        if (selectBeforeExt && defaultValue.includes('.')) {
            inp.setSelectionRange(0, defaultValue.lastIndexOf('.'));
        } else {
            inp.select();
        }
        const submit = () => {
            const v = inp.value.trim();
            closeModal(v !== '' ? v : null);
        };
        document.getElementById('wsDlgCancel').onclick = () => closeModal(null);
        document.getElementById('wsDlgSubmit').onclick = submit;
        inp.onkeydown = (e) => {
            if (e.key === 'Enter') { e.preventDefault(); submit(); }
        };
    });
}

export function showUnsavedDialog(fileName) {
    return new Promise((resolve) => {
        openModal('Несохранённые изменения', `
            <p class="ws-modal-text">В файле <strong>${esc(fileName)}</strong> есть несохранённые изменения. Как поступить перед закрытием?</p>
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsUnsavedCancel">Отмена</button>
                <button type="button" class="ws-btn ws-btn-danger" id="wsUnsavedDiscard">Закрыть без сохранения</button>
                <button type="button" class="ws-btn ws-btn-primary" id="wsUnsavedSave">Сохранить и закрыть</button>
            </div>
        `);
        activeCloseResolver = (val) => resolve(val || 'cancel');
        document.getElementById('wsUnsavedCancel').onclick = () => closeModal('cancel');
        document.getElementById('wsUnsavedDiscard').onclick = () => closeModal('discard');
        const saveBtn = document.getElementById('wsUnsavedSave');
        saveBtn.focus();
        saveBtn.onclick = () => closeModal('save');
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 2 из 11)
// Описание: Контекстное меню действий над файлом или папкой (вкл. архивы)
// =========================================================================
export function openObjectMenu(item, callbacks) {
    const isDir = Boolean(item.isDir);
    const isPhp = !isDir && item.ext === 'php';
    const isCode = !isDir && item.mediaKind === 'code';
    const lowerName = String(item.name || '').toLowerCase();
    const isUnpackable = !isDir && (
        lowerName.endsWith('.zip') ||
        lowerName.endsWith('.tar') ||
        lowerName.endsWith('.tar.gz') ||
        lowerName.endsWith('.tgz')
    );

    let html = `<div class="ws-action-menu">`;

    if (isDir) {
        html += `<button type="button" class="ws-action-item" data-mact="openDir"><span class="ws-ico ico-folder"></span>Открыть папку</button>`;
        html += `<button type="button" class="ws-action-item" data-mact="pack"><span class="ws-ico ico-archive"></span>Запаковать в архив (ZIP / TAR)</button>`;
    } else {
        if (isUnpackable) {
            html += `<button type="button" class="ws-action-item" data-mact="unpack"><span class="ws-ico ico-archive"></span>Распаковать архив</button>`;
        }
        html += `<button type="button" class="ws-action-item" data-mact="openFile"><span class="ws-ico ico-code"></span>${isCode ? 'Просмотр / редактирование кода' : 'Открыть предпросмотр'}</button>`;
        if (isSafeSameOriginUrl(item.publicUrl)) {
            html += `<a href="${esc(item.publicUrl)}" target="_blank" rel="noopener noreferrer" class="ws-action-item"><span class="ws-ico ico-external"></span>Просмотреть на сайте</a>`;
        }
        html += `<a href="?api=download&path=${encodeURIComponent(item.path)}" class="ws-action-item"><span class="ws-ico ico-download"></span>Скачать файл</a>`;
        if (isPhp) {
            html += `<button type="button" class="ws-action-item" data-mact="validatePhp"><span class="ws-ico ico-check-circle"></span>PHP валидатор</button>`;
        }
        if (isCode) {
            html += `<button type="button" class="ws-action-item" data-mact="encoding"><span class="ws-ico ico-encoding"></span>Кодировка файла</button>`;
        }
    }

    html += `<div class="ws-action-sep"></div>`;
    html += `<button type="button" class="ws-action-item" data-mact="copy"><span class="ws-ico ico-copy"></span>Копировать ${isDir ? 'папку' : 'файл'}</button>`;
    html += `<button type="button" class="ws-action-item" data-mact="rename"><span class="ws-ico ico-edit"></span>Переименовать</button>`;
    html += `<button type="button" class="ws-action-item" data-mact="move"><span class="ws-ico ico-folder-move"></span>Переместить</button>`;
    html += `<button type="button" class="ws-action-item" data-mact="chmod"><span class="ws-ico ico-shield"></span>Права доступа (${esc(item.perms)})</button>`;
    html += `<button type="button" class="ws-action-item" data-mact="props"><span class="ws-ico ico-info"></span>Свойства</button>`;

    html += `<div class="ws-action-sep"></div>`;
    html += `<button type="button" class="ws-action-item is-danger" data-mact="clear"><span class="ws-ico ico-clear"></span>${isDir ? 'Очистить содержимое папки' : 'Очистить файл (до 0 Б)'}</button>`;
    html += `<button type="button" class="ws-action-item is-danger" data-mact="delete"><span class="ws-ico ico-trash"></span>Удалить ${isDir ? 'папку' : 'файл'}</button>`;
    html += `</div>`;

    openModal(`Меню: ${item.name}`, html, 'compact');

    bodyEl.querySelectorAll('[data-mact]').forEach(btn => {
        btn.onclick = () => {
            const act = btn.dataset.mact;
            closeModal(null);
            if (callbacks[act]) callbacks[act](item);
        };
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 3 из 11)
// Описание: Просмотр свойств объекта и смена кодировки файла
// =========================================================================
export async function openPropertiesModal(relPath) {
    const data = await apiGet({ api: 'props', path: relPath });
    if (!data.ok) { toast(data.error || 'Не удалось получить свойства', 'err'); return; }
    const p = data.props;
    const rows = [
        ['Имя', p.name],
        ['Относительный путь', '/' + (p.relPath || '')],
        ['Полный путь на сервере', p.absPath],
        p.publicUrl ? ['URL на сайте', p.publicUrl] : null,
        ['Размер', p.sizeText],
        ['Права доступа', p.perms],
        ['Владелец (UID)', p.owner],
        ['Изменён', p.mtime],
        ['Создан / метаданные', p.ctime],
        p.mime ? ['MIME-тип', p.mime] : null,
        p.encoding ? ['Кодировка', p.encoding] : null,
        p.lines !== undefined ? ['Количество строк', String(p.lines)] : null,
        p.md5 ? ['MD5-хэш', p.md5] : null,
    ].filter(Boolean);

    const tableHtml = `<table class="ws-props-table">` +
        rows.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('') +
        `</table>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsCopyAbsBtn">Копировать путь</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsPropsCloseBtn">Закрыть</button>
        </div>`;

    openModal(`Свойства: ${p.name}`, tableHtml);
    document.getElementById('wsCopyAbsBtn').onclick = () => {
        navigator.clipboard?.writeText(p.absPath);
        toast('Путь скопирован в буфер обмена', 'ok');
    };
    document.getElementById('wsPropsCloseBtn').onclick = () => closeModal(null);
}

export async function openEncodingModal(item, onUpdated) {
    const info = await apiPost('encoding', { path: item.path, mode: 'info' });
    if (!info.ok) { toast(info.error || 'Ошибка', 'err'); return; }

    openModal(`Кодировка файла: ${item.name}`, `
        <p class="ws-modal-text">Текущая кодировка: <strong style="color:var(--neon-cyan);">${esc(info.encoding)}</strong></p>
        <div class="ws-radio-cards">
            <label class="ws-radio-card"><input type="radio" name="wsEncMode" value="utf8" checked><strong>UTF-8</strong><span>Без BOM (стандарт)</span></label>
            <label class="ws-radio-card"><input type="radio" name="wsEncMode" value="utf8_bom"><strong>UTF-8 BOM</strong><span>С сигнатурой</span></label>
            <label class="ws-radio-card"><input type="radio" name="wsEncMode" value="cp1251"><strong>Windows-1251</strong><span>Кириллица ANSI</span></label>
        </div>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsEncCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsEncApply">Перекодировать</button>
        </div>
    `);
    document.getElementById('wsEncCancel').onclick = () => closeModal(null);
    document.getElementById('wsEncApply').onclick = async () => {
        const mode = document.querySelector('input[name="wsEncMode"]:checked')?.value || 'utf8';
        const res = await apiPost('encoding', { path: item.path, mode });
        if (res.ok) {
            toast(res.message, 'ok');
            closeModal(true);
            if (onUpdated) onUpdated(item.path);
        } else {
            toast(res.error || 'Ошибка смены кодировки', 'err');
        }
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 4 из 11)
// Описание: Окно мультизагрузки (файлы и вложенные папки) с прогресс-барами
// =========================================================================
export async function openUploadModal(dirPath, fileList, onDone, preserveRelativePaths = false) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    const controller = new AbortController();
    const listHtml = files.map((f, idx) => {
        const displayName = (preserveRelativePaths && f.webkitRelativePath) ? f.webkitRelativePath : f.name;
        return `
        <div class="ws-upload-item" id="wsUpRow_${idx}">
            <div class="ws-upload-top">
                <span class="ws-upload-name" title="${esc(displayName)}">${esc(displayName)}</span>
                <span class="ws-upload-pct" id="wsUpPct_${idx}">Ожидание...</span>
            </div>
            <div class="ws-upload-track">
                <div class="ws-upload-fill" id="wsUpBar_${idx}"></div>
            </div>
        </div>
        `;
    }).join('');

    openModal(`Загрузка файлов (${files.length}) в /${dirPath || ''}`, `
        <div class="ws-upload-list">${listHtml}</div>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-danger" id="wsUpCancelBtn">Отменить загрузку</button>
        </div>
    `);

    activeCloseResolver = () => controller.abort();
    const cancelBtn = document.getElementById('wsUpCancelBtn');
    if (cancelBtn) {
        cancelBtn.onclick = () => {
            controller.abort();
            closeModal(null);
            toast('Загрузка отменена', 'err');
        };
    }

    let uploadedCnt = 0;
    const failedNames = [];

    for (let i = 0; i < files.length; i++) {
        if (controller.signal.aborted) break;
        const rowEl = document.getElementById(`wsUpRow_${i}`);
        const pctEl = document.getElementById(`wsUpPct_${i}`);
        const barEl = document.getElementById(`wsUpBar_${i}`);
        const relSubPath = (preserveRelativePaths && files[i].webkitRelativePath) ? files[i].webkitRelativePath : '';

        if (pctEl) pctEl.textContent = '0%';
        const res = await apiUploadFileXHR(dirPath, files[i], (pct) => {
            if (pctEl) pctEl.textContent = `${pct}%`;
            if (barEl) barEl.style.width = `${pct}%`;
        }, controller.signal, relSubPath);

        if (controller.signal.aborted) break;

        if (res.ok) {
            uploadedCnt++;
            if (rowEl) rowEl.classList.add('is-done');
            if (pctEl) pctEl.textContent = '100% ✓';
            if (barEl) barEl.style.width = '100%';
        } else {
            failedNames.push(`${files[i].name} (${res.error || 'ошибка'})`);
            if (rowEl) rowEl.classList.add('is-err');
            if (pctEl) pctEl.textContent = res.error || 'Ошибка';
        }
    }

    if (controller.signal.aborted) {
        if (uploadedCnt > 0 && onDone) await onDone();
        return;
    }

    if (uploadedCnt > 0 && onDone) {
        await onDone();
    }

    if (failedNames.length === 0) {
        toast(`Успешно загружено файлов: ${uploadedCnt}`, 'ok');
        setTimeout(() => closeModal(true), 420);
    } else {
        if (uploadedCnt > 0) {
            toast(`Загружено: ${uploadedCnt}, ошибок: ${failedNames.length}`, 'err', 5500);
        } else {
            toast(`Ошибка загрузки: ${failedNames.join(', ')}`, 'err', 5500);
        }
        if (cancelBtn) {
            cancelBtn.className = 'ws-btn ws-btn-primary';
            cancelBtn.textContent = 'Закрыть';
            cancelBtn.onclick = () => closeModal(false);
        }
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 5 из 11)
// Описание: Окно импорта (вкладки «По ссылке URL» и «Папку с ПК»)
// =========================================================================
export function openImportModal(dirPath, onDone) {
    openModal(`Импорт в /${dirPath || ''}`, `
        <div class="ws-modal-tabs" role="tablist">
            <button type="button" class="ws-modal-tab active" data-imp-tab="url">
                <span class="ws-ico ico-import"></span><span>По ссылке URL</span>
            </button>
            <button type="button" class="ws-modal-tab" data-imp-tab="folder">
                <span class="ws-ico ico-folder-plus"></span><span>Папку с ПК</span>
            </button>
        </div>

        <div class="ws-modal-tab-pane active" id="wsImpPaneUrl">
            <label class="ws-modal-label">Прямая ссылка на файл (http:// или https://)</label>
            <input type="url" id="wsImpUrlInput" class="ws-input" placeholder="https://example.com" autofocus>
            <label class="ws-modal-label" style="margin-top:10px;">Имя файла на сервере (необязательно)</label>
            <input type="text" id="wsImpNameInput" class="ws-input" placeholder="Оставьте пустым для автоопределения из URL">
            <p class="ws-modal-text" style="font-size:0.79rem;color:#94a3b8;margin-top:10px;margin-bottom:0;">
                Сервер скачает файл напрямую по ссылке. Если файл с таким именем уже есть, будет создан бэкап.
            </p>
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsImpUrlCancel">Отмена</button>
                <button type="button" class="ws-btn ws-btn-primary" id="wsImpUrlRun">Скачать на сервер</button>
            </div>
        </div>

        <div class="ws-modal-tab-pane" id="wsImpPaneFolder">
            <label class="ws-folder-pick-box" for="wsImpFolderInput">
                <span class="ws-ico ico-folder-plus"></span>
                <strong style="color:#fff;font-size:0.88rem;">Нажмите, чтобы выбрать папку на компьютере</strong>
                <span style="font-size:0.78rem;color:var(--text-muted);">Все вложенные файлы и структура подпапок будут сохранены</span>
            </label>
            <input type="file" id="wsImpFolderInput" webkitdirectory directory multiple hidden>
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsImpFolderCancel">Отмена</button>
            </div>
        </div>
    `);

    const urlInput    = document.getElementById('wsImpUrlInput');
    const nameInput   = document.getElementById('wsImpNameInput');
    const runUrlBtn   = document.getElementById('wsImpUrlRun');
    const folderInput = document.getElementById('wsImpFolderInput');

    bodyEl.querySelectorAll('[data-imp-tab]').forEach(tabBtn => {
        tabBtn.onclick = () => {
            const target = tabBtn.dataset.impTab;
            bodyEl.querySelectorAll('[data-imp-tab]').forEach(b => b.classList.toggle('active', b === tabBtn));
            document.getElementById('wsImpPaneUrl').classList.toggle('active', target === 'url');
            document.getElementById('wsImpPaneFolder').classList.toggle('active', target === 'folder');
            if (target === 'url' && urlInput) urlInput.focus();
        };
    });

    document.getElementById('wsImpUrlCancel').onclick = () => closeModal(null);
    document.getElementById('wsImpFolderCancel').onclick = () => closeModal(null);

    const submitUrlImport = async () => {
        const url = urlInput.value.trim();
        if (!url) {
            toast('Введите ссылку для импорта', 'err');
            urlInput.focus();
            return;
        }
        runUrlBtn.disabled = true;
        runUrlBtn.textContent = 'Загрузка на сервер...';
        const res = await apiPost('import_url', {
            path: dirPath,
            url,
            name: nameInput.value.trim(),
        });
        if (!res.ok) {
            runUrlBtn.disabled = false;
            runUrlBtn.textContent = 'Скачать на сервер';
            toast(res.error || 'Ошибка импорта по URL', 'err', 5000);
            return;
        }
        closeModal(true);
        toast(res.message || 'Файл импортирован', 'ok', 4500);
        if (onDone) await onDone();
    };

    runUrlBtn.onclick = submitUrlImport;
    urlInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            submitUrlImport();
        }
    };

    folderInput.onchange = (e) => {
        const files = e.target.files;
        if (!files || !files.length) return;
        closeModal(null);
        openUploadModal(dirPath, files, onDone, true);
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 6 из 11)
// Описание: Архивация папок (ZIP/TAR) и распаковка архивов (Zip-Slip guard)
// =========================================================================
export function openPackModal(relPath, folderName, onDone) {
    const defName = (folderName || 'project').replace(/[^a-zA-Z0-9._-]/g, '_');
    openModal(`Запаковать папку: ${folderName || 'Корень проекта'}`, `
        <label class="ws-modal-label">Формат архива</label>
        <div class="ws-radio-cards">
            <label class="ws-radio-card"><input type="radio" name="wsArcFmt" value="zip" checked><strong>.ZIP</strong><span>Сжатие Deflate Lv.9</span></label>
            <label class="ws-radio-card"><input type="radio" name="wsArcFmt" value="tar.gz"><strong>.TAR.GZ</strong><span>Gzip для Linux</span></label>
            <label class="ws-radio-card"><input type="radio" name="wsArcFmt" value="tar"><strong>.TAR</strong><span>Без сжатия (быстро)</span></label>
        </div>
        <label class="ws-modal-label">Имя архива (без расширения)</label>
        <input type="text" id="wsArcName" class="ws-input" value="${esc(defName)}">
        <label class="ws-check" style="margin-top:10px;"><input type="checkbox" id="wsArcExcl" checked> Исключить node_modules, vendor и .git</label>
        <label class="ws-check"><input type="checkbox" id="wsArcDl" checked> Сразу скачать готовый архив</label>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsArcCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsArcRun">Запаковать</button>
        </div>
    `);
    document.getElementById('wsArcCancel').onclick = () => closeModal(null);
    document.getElementById('wsArcRun').onclick = async () => {
        const btn = document.getElementById('wsArcRun');
        btn.disabled = true;
        btn.textContent = 'Упаковка...';
        const fmt = document.querySelector('input[name="wsArcFmt"]:checked')?.value || 'zip';
        const res = await apiPost('pack', {
            path: relPath,
            format: fmt,
            name: document.getElementById('wsArcName').value,
            excludeHeavy: document.getElementById('wsArcExcl').checked ? '1' : '0',
        });
        if (!res.ok) {
            btn.disabled = false;
            btn.textContent = 'Запаковать';
            toast(res.error || 'Ошибка архивации', 'err');
            return;
        }
        const autoDl = document.getElementById('wsArcDl').checked;
        closeModal(true);
        toast(res.message, 'ok', 5000);
        if (onDone) onDone();
        if (autoDl && res.path) {
            window.location.href = `?api=download&path=${encodeURIComponent(res.path)}`;
        }
    };
}

export function openUnpackModal(relPath, archiveName, onDone) {
    const cleanFolder = String(archiveName || 'archive').replace(/\.(zip|tar\.gz|tgz|tar)$/i, '');
    openModal(`Распаковать архив: ${archiveName}`, `
        <label class="ws-modal-label">Куда извлечь файлы?</label>
        <div class="ws-radio-cards" style="grid-template-columns: 1fr 1fr;">
            <label class="ws-radio-card">
                <input type="radio" name="wsUnpackMode" value="here" checked>
                <strong>В текущую папку</strong>
                <span>Рядом с архивом</span>
            </label>
            <label class="ws-radio-card">
                <input type="radio" name="wsUnpackMode" value="folder">
                <strong>В новую папку</strong>
                <span>/${esc(cleanFolder)}/</span>
            </label>
        </div>
        <p class="ws-modal-text" style="font-size:0.8rem;color:#94a3b8;margin-bottom:0;">
            Если при распаковке встретятся существующие файлы, для них автоматически будут созданы резервные копии.
        </p>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsUnpackCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsUnpackRun">Распаковать</button>
        </div>
    `);
    document.getElementById('wsUnpackCancel').onclick = () => closeModal(null);
    document.getElementById('wsUnpackRun').onclick = async () => {
        const btn = document.getElementById('wsUnpackRun');
        btn.disabled = true;
        btn.textContent = 'Распаковка...';
        const mode = document.querySelector('input[name="wsUnpackMode"]:checked')?.value || 'here';
        const res = await apiPost('unpack', { path: relPath, mode });
        if (!res.ok) {
            btn.disabled = false;
            btn.textContent = 'Распаковать';
            toast(res.error || 'Ошибка распаковки', 'err');
            return;
        }
        closeModal(true);
        toast(res.message || 'Архив распакован', 'ok', 4500);
        if (onDone) onDone();
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 7 из 11)
// Описание: Копирование, одиночное и массовое перемещение, права chmod
// =========================================================================
export async function openCopyMoveModal(item, mode, onDone) {
    const tree = await apiGet({ api: 'dirs_tree' });
    if (!tree.ok) { toast('Не удалось загрузить дерево папок', 'err'); return; }
    const curParent = item.path.includes('/') ? item.path.split('/').slice(0, -1).join('/') : '';
    const opts = (tree.dirs || []).map(d =>
        `<option value="${esc(d)}" ${d === curParent ? 'selected' : ''}>/${esc(d || '(Корень проекта)')}</option>`
    ).join('');

    const isCopy = mode === 'copy';
    const defName = isCopy ? `copy_${item.name}` : item.name;

    openModal(isCopy ? `Копировать: ${item.name}` : `Переместить: ${item.name}`, `
        <label class="ws-modal-label">Целевая папка</label>
        <select id="wsCmDir" class="ws-input">${opts}</select>
        ${isCopy ? `<label class="ws-modal-label" style="margin-top:10px;">Имя копии</label>
        <input type="text" id="wsCmName" class="ws-input" value="${esc(defName)}">` : ''}
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsCmCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsCmRun">${isCopy ? 'Копировать' : 'Переместить'}</button>
        </div>
    `);
    document.getElementById('wsCmCancel').onclick = () => closeModal(null);
    document.getElementById('wsCmRun').onclick = async () => {
        const destDir = document.getElementById('wsCmDir').value;
        const payload = isCopy
            ? { path: item.path, destDir, newName: document.getElementById('wsCmName').value }
            : { path: item.path, destDir };
        const res = await apiPost(isCopy ? 'copy' : 'move', payload);
        if (res.ok) {
            toast(res.message || 'Готово', 'ok');
            closeModal(true);
            if (onDone) onDone(res);
        } else {
            toast(res.error || 'Ошибка операции', 'err');
        }
    };
}

export async function openBatchMoveModal(paths, curDir, onDone) {
    const tree = await apiGet({ api: 'dirs_tree' });
    if (!tree.ok) { toast('Не удалось загрузить дерево папок', 'err'); return; }
    const opts = (tree.dirs || []).map(d =>
        `<option value="${esc(d)}" ${d === curDir ? 'selected' : ''}>/${esc(d || '(Корень проекта)')}</option>`
    ).join('');

    openModal(`Переместить выбранные (${paths.length} шт.)`, `
        <label class="ws-modal-label">Целевая папка назначения</label>
        <select id="wsBatchDir" class="ws-input">${opts}</select>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsBatchCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="wsBatchRun">Переместить (${paths.length})</button>
        </div>
    `);
    document.getElementById('wsBatchCancel').onclick = () => closeModal(null);
    document.getElementById('wsBatchRun').onclick = async () => {
        const destDir = document.getElementById('wsBatchDir').value;
        const res = await apiPost('move_batch', {
            paths: JSON.stringify(paths),
            destDir,
        });
        if (!res.ok) {
            toast(res.error || 'Ошибка массового перемещения', 'err');
            return;
        }
        closeModal(true);
        toast(`Перемещено объектов: ${res.movedCnt}`, 'ok');
        if (Array.isArray(res.errors) && res.errors.length) {
            await showAlert('Часть объектов не перемещена', res.errors.join('\n'), true);
        }
        if (onDone) onDone(res);
    };
}

export function openChmodModal(item, onDone) {
    const num = parseInt(item.perms.slice(-3), 8) || (item.isDir ? 0o755 : 0o644);
    const bit = (mask) => (num & mask) ? 'checked' : '';
    openModal(`Права доступа (chmod): ${item.name}`, `
        <div class="ws-chmod-grid">
            <div class="ws-chmod-col"><strong>Владелец</strong>
                <label><input type="checkbox" data-bit="256" ${bit(0o400)}> Чтение (4)</label>
                <label><input type="checkbox" data-bit="128" ${bit(0o200)}> Запись (2)</label>
                <label><input type="checkbox" data-bit="64"  ${bit(0o100)}> Выполнение (1)</label>
            </div>
            <div class="ws-chmod-col"><strong>Группа</strong>
                <label><input type="checkbox" data-bit="32" ${bit(0o040)}> Чтение (4)</label>
                <label><input type="checkbox" data-bit="16" ${bit(0o020)}> Запись (2)</label>
                <label><input type="checkbox" data-bit="8"  ${bit(0o010)}> Выполнение (1)</label>
            </div>
            <div class="ws-chmod-col"><strong>Остальные</strong>
                <label><input type="checkbox" data-bit="4" ${bit(0o004)}> Чтение (4)</label>
                <label><input type="checkbox" data-bit="2" ${bit(0o002)}> Запись (2)</label>
                <label><input type="checkbox" data-bit="1" ${bit(0o001)}> Выполнение (1)</label>
            </div>
        </div>
        <input type="text" id="chmodValInput" class="ws-input" value="0${num.toString(8).padStart(3, '0')}" maxlength="4">
        ${item.isDir ? `<label class="ws-check"><input type="checkbox" id="chmodRecChk"> Применить рекурсивно ко всем вложенным файлам и папкам</label>` : ''}
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="chmodCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="chmodApply">Применить</button>
        </div>
    `);
    const valInp = document.getElementById('chmodValInput');
    bodyEl.querySelectorAll('[data-bit]').forEach(chk => {
        chk.onchange = () => {
            let sum = 0;
            bodyEl.querySelectorAll('[data-bit]:checked').forEach(c => sum += Number(c.dataset.bit));
            valInp.value = '0' + sum.toString(8).padStart(3, '0');
        };
    });
    document.getElementById('chmodCancel').onclick = () => closeModal(null);
    document.getElementById('chmodApply').onclick = async () => {
        const rec = document.getElementById('chmodRecChk')?.checked ? '1' : '0';
        const res = await apiPost('chmod', { path: item.path, mode: valInp.value, recursive: rec });
        if (res.ok) {
            toast(res.message || 'Права обновлены', 'ok');
            closeModal(true);
            if (onDone) onDone();
        } else {
            toast(res.error || 'Ошибка chmod', 'err');
        }
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 8 из 11)
// Описание: Предпросмотр кода или изображения резервной копии и откат
// =========================================================================
async function openBackupPreviewModal(id, onRestored) {
    const data = await apiGet({ api: 'read_backup', id });
    if (!data.ok) {
        toast(data.error || 'Не удалось загрузить копию', 'err');
        return;
    }

    const validDataUrl = (typeof data.dataUrl === 'string' && /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=]+$/i.test(data.dataUrl))
        ? data.dataUrl
        : '';
    const isImg = data.mediaKind === 'image' && validDataUrl !== '';
    const isBinary = Boolean(data.isBinary);

    let viewerHtml = '';
    if (isImg) {
        viewerHtml = `<div class="ws-media-stage"><img src="${esc(validDataUrl)}" alt="${esc(data.name)}"></div>`;
    } else if (isBinary) {
        viewerHtml = `<div class="ws-media-stage"><p class="ws-modal-text" style="margin:0;">Бинарный или крупный файл (${esc(data.encoding)}). Текстовый предпросмотр недоступен, но вы можете откатить его.</p></div>`;
    } else {
        viewerHtml = `<div class="ws-bak-viewer"><textarea id="wsBakCodeArea"></textarea></div>`;
    }

    openModal(`Бэкап: ${data.name} (${data.time})`, `
        ${viewerHtml}
        <div class="ws-media-meta">Размер: ${esc(data.size)} • Тип/Кодировка: ${esc(data.encoding)}</div>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="wsBakBackBtn">← К списку</button>
            ${!isBinary ? `<button type="button" class="ws-btn ws-btn-ghost" id="wsBakCopyBtn">Копировать код</button>` : ''}
            <button type="button" class="ws-btn ws-btn-primary" id="wsBakRestoreHereBtn">Откатить файл</button>
        </div>
    `, 'wide');

    if (!isBinary) {
        const ta = document.getElementById('wsBakCodeArea');
        const previewCm = CodeMirror.fromTextArea(ta, {
            value: data.content,
            mode: detectMode(data.ext),
            theme: 'material-darker',
            lineNumbers: true,
            readOnly: true,
        });
        previewCm.setValue(data.content);
        setTimeout(() => previewCm.refresh(), 30);

        const copyBtn = document.getElementById('wsBakCopyBtn');
        if (copyBtn) {
            copyBtn.onclick = () => {
                navigator.clipboard?.writeText(data.content);
                toast('Код бэкапа скопирован в буфер обмена', 'ok');
            };
        }
    }

    document.getElementById('wsBakBackBtn').onclick = () => openBackupsModal(onRestored);
    document.getElementById('wsBakRestoreHereBtn').onclick = async () => {
        const ok = await showConfirm('Откат файла', `Восстановить «${data.name}» из этой копии? Текущая версия также будет сохранена в бэкап.`, 'Восстановить');
        if (!ok) {
            openBackupPreviewModal(id, onRestored);
            return;
        }
        const res = await apiPost('restore_backup', { id });
        if (res.ok) {
            toast(`Восстановлено: ${res.path}`, 'ok');
            closeModal(true);
            if (onRestored) await onRestored(res.path);
        } else {
            toast(res.error || 'Ошибка восстановления', 'err');
        }
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 9 из 11)
// Описание: Список резервных копий с удалением, очисткой и откатом
// =========================================================================
export async function openBackupsModal(onRestored) {
    const data = await apiGet({ api: 'backups' });
    if (!data.ok) return;
    const list = data.backups || [];

    const toolbarHtml = list.length ? `
        <div class="ws-bak-toolbar">
            <span style="font-size:0.8rem;color:var(--text-muted);">Всего копий: <strong style="color:#fff;">${list.length}</strong> (до 80 последних)</span>
            <button type="button" class="ws-btn ws-btn-danger ws-btn-sm" id="wsBakClearAllBtn">Очистить все</button>
        </div>
    ` : '';

    const rows = list.map(b => {
        const viewLabel = b.mediaKind === 'image' ? 'Фото' : (b.mediaKind === 'code' ? 'Код' : 'Инфо');
        return `
        <div class="ws-bak-row" data-bak-row="${esc(b.id)}">
            <div style="min-width:0;">
                <div class="ws-bak-name">${esc(b.name)}</div>
                <div style="color:#64748b;font-size:0.74rem;">${esc(b.time)} • ${esc(b.size)}</div>
            </div>
            <div class="ws-bak-acts">
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" data-view-bak="${esc(b.id)}">${viewLabel}</button>
                <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" data-restore-bak="${esc(b.id)}">Откатить</button>
                <button type="button" class="ws-icon-btn" data-del-bak="${esc(b.id)}" data-tip="Удалить эту копию"><span class="ws-ico ico-trash" style="color:var(--danger);"></span></button>
            </div>
        </div>
        `;
    }).join('') || '<p style="color:#94a3b8;">Резервных копий пока нет.</p>';

    openModal('Резервные копии файлов', toolbarHtml + `<div id="wsBakListBox">${rows}</div>`, 'wide');

    const clearAllBtn = document.getElementById('wsBakClearAllBtn');
    if (clearAllBtn) {
        let confirmStep = false;
        clearAllBtn.onclick = async () => {
            if (!confirmStep) {
                confirmStep = true;
                clearAllBtn.textContent = 'Точно удалить все?';
                setTimeout(() => {
                    if (clearAllBtn) {
                        confirmStep = false;
                        clearAllBtn.textContent = 'Очистить все';
                    }
                }, 3500);
                return;
            }
            const res = await apiPost('clear_backups', {});
            if (res.ok) {
                toast(`Удалено копий: ${res.deletedCnt}`, 'ok');
                openBackupsModal(onRestored);
            } else {
                toast(res.error || 'Ошибка очистки бэкапов', 'err');
            }
        };
    }

    bodyEl.querySelectorAll('[data-view-bak]').forEach(btn => {
        btn.onclick = () => openBackupPreviewModal(btn.dataset.viewBak, onRestored);
    });

    bodyEl.querySelectorAll('[data-del-bak]').forEach(btn => {
        btn.onclick = async () => {
            const id = btn.dataset.delBak;
            const res = await apiPost('delete_backup', { id });
            if (res.ok) {
                const row = bodyEl.querySelector(`[data-bak-row="${CSS.escape(id)}"]`);
                if (row) row.remove();
                toast('Резервная копия удалена', 'ok');
                if (!bodyEl.querySelector('.ws-bak-row')) {
                    openBackupsModal(onRestored);
                }
            } else {
                toast(res.error || 'Ошибка удаления копии', 'err');
            }
        };
    });

    bodyEl.querySelectorAll('[data-restore-bak]').forEach(btn => {
        btn.onclick = async () => {
            const id = btn.dataset.restoreBak;
            const ok = await showConfirm('Откат файла', 'Восстановить файл из этой резервной копии? Текущая версия также будет сохранена в бэкап.', 'Восстановить');
            if (!ok) {
                openBackupsModal(onRestored);
                return;
            }
            const res = await apiPost('restore_backup', { id });
            if (res.ok) {
                toast(`Восстановлено: ${res.path}`, 'ok');
                closeModal(true);
                if (onRestored) await onRestored(res.path);
            } else {
                toast(res.error || 'Ошибка восстановления', 'err');
            }
        };
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 10 из 11)
// Описание: Просмотрщик изображений, аудио, видео и PDF в модальном окне
// =========================================================================
export function openMediaModal(item) {
    const src = `?api=media&path=${encodeURIComponent(item.path)}`;
    const dl  = `?api=download&path=${encodeURIComponent(item.path)}`;
    let viewerHtml = '';

    if (item.mediaKind === 'image') {
        viewerHtml = `<img src="${src}" alt="${esc(item.name)}" id="wsPreviewImg">`;
    } else if (item.mediaKind === 'video') {
        viewerHtml = `<video src="${src}" controls autoplay playsinline></video>`;
    } else if (item.mediaKind === 'audio') {
        viewerHtml = `<audio src="${src}" controls autoplay></audio>`;
    } else if (item.mediaKind === 'pdf') {
        viewerHtml = `<iframe src="${src}" referrerpolicy="no-referrer"></iframe>`;
    } else {
        viewerHtml = `<p class="ws-modal-text">Предпросмотр для формата <strong>.${esc(item.ext)}</strong> недоступен. Вы можете скачать файл на устройство.</p>`;
    }

    openModal(item.name, `
        <div class="ws-media-stage">${viewerHtml}</div>
        <div class="ws-media-meta" id="wsMediaMeta">Путь: /${esc(item.path)} • Размер: ${esc(item.size || '-')}</div>
        <div class="ws-modal-footer">
            ${isSafeSameOriginUrl(item.publicUrl) ? `<a href="${esc(item.publicUrl)}" target="_blank" rel="noopener noreferrer" class="ws-btn ws-btn-ghost">Открыть на сайте</a>` : ''}
            <a href="${dl}" class="ws-btn ws-btn-primary">Скачать</a>
            <button type="button" class="ws-btn ws-btn-ghost" id="wsMediaCloseBtn">Закрыть</button>
        </div>
    `, 'wide');

    const img = document.getElementById('wsPreviewImg');
    if (img) {
        img.onload = () => {
            const meta = document.getElementById('wsMediaMeta');
            if (meta) meta.textContent += ` • Разрешение: ${img.naturalWidth}×${img.naturalHeight} px`;
        };
    }
    document.getElementById('wsMediaCloseBtn').onclick = () => closeModal(null);
}
// =========================================================================
// Файл: /_workspace/_resources/_modals/modals.js (Часть 11 из 11)
// Описание: Перетаскиваемое окно поиска/замены (по центру) с полным выделением
// =========================================================================
export function initInFileSearch(cm) {
    const box        = document.getElementById('wsFindFloat');
    const handle     = document.getElementById('wsFindDragHandle');
    const closeBtn   = document.getElementById('wsFindCloseBtn');
    const qInput     = document.getElementById('wsFindInput');
    const rInput     = document.getElementById('wsReplaceInput');
    const caseChk    = document.getElementById('wsFindCase');
    const regexChk   = document.getElementById('wsFindRegex');
    const countBadge = document.getElementById('wsFindCount');
    const statusEl   = document.getElementById('wsFindStatus');

    let matches     = [];
    let curIdx      = -1;
    let marks       = [];
    let activeMark  = null;
    let statusTimer = null;

    const showStatus = (msg) => {
        if (!statusEl) return;
        statusEl.textContent = msg;
        statusEl.hidden = false;
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => {
            statusEl.hidden = true;
        }, 3500);
    };

    const clearMarks = () => {
        marks.forEach(m => m.clear());
        marks = [];
        if (activeMark) {
            activeMark.clear();
            activeMark = null;
        }
    };

    const buildMatcher = () => {
        const raw = qInput.value;
        if (!raw || raw.length > 200) return null;
        try {
            if (regexChk.checked) {
                return new RegExp(raw, caseChk.checked ? 'g' : 'gi');
            }
            const escaped = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            return new RegExp(escaped, caseChk.checked ? 'g' : 'gi');
        } catch (e) {
            return null;
        }
    };

    const highlightCurrent = () => {
        if (activeMark) {
            activeMark.clear();
            activeMark = null;
        }
        if (curIdx < 0 || !matches[curIdx]) {
            countBadge.textContent = `0 / ${matches.length}`;
            return;
        }
        const hit = matches[curIdx];
        const doc = cm.getDoc();
        activeMark = doc.markText(hit.from, hit.to, { className: 'ws-find-active-hit' });
        cm.setSelection(hit.from, hit.to);
        cm.scrollIntoView({ from: hit.from, to: hit.to }, 140);
        countBadge.textContent = `${curIdx + 1} / ${matches.length}`;
    };

    const scanMatches = (jumpToFirst = false) => {
        clearMarks();
        matches = [];
        const rx = buildMatcher();
        if (!rx) {
            curIdx = -1;
            countBadge.textContent = '0 / 0';
            return;
        }
        const doc = cm.getDoc();
        const text = doc.getValue();
        const tStart = performance.now();
        let timedOut = false;
        let m;

        while ((m = rx.exec(text)) !== null) {
            if ((performance.now() - tStart) > 250) {
                timedOut = true;
                break;
            }
            const matchedStr = m.at(0);
            if (!matchedStr || matchedStr.length === 0) {
                if (m.index >= text.length) break;
                rx.lastIndex++;
                continue;
            }
            const from = doc.posFromIndex(m.index);
            const to   = doc.posFromIndex(m.index + matchedStr.length);
            matches.push({ from, to });
            marks.push(doc.markText(from, to, { className: 'ws-find-hit' }));
            if (matches.length >= 2500) break;
        }

        if (timedOut) {
            showStatus('Поиск прерван по таймауту (слишком сложное выражение).');
        }

        if (!matches.length) {
            curIdx = -1;
            countBadge.textContent = '0 / 0';
            return;
        }
        if (jumpToFirst || curIdx < 0 || curIdx >= matches.length) {
            curIdx = 0;
        }
        highlightCurrent();
    };

    const stepMatch = (dir) => {
        if (!matches.length) { scanMatches(true); return; }
        curIdx = (curIdx + dir + matches.length) % matches.length;
        highlightCurrent();
    };

    qInput.oninput = () => scanMatches(true);
    caseChk.onchange = () => scanMatches(true);
    regexChk.onchange = () => scanMatches(true);

    qInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            stepMatch(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
            hideBox();
        }
    };

    document.getElementById('wsFindNextBtn').onclick = () => stepMatch(1);
    document.getElementById('wsFindPrevBtn').onclick = () => stepMatch(-1);

    document.getElementById('wsReplaceOneBtn').onclick = () => {
        if (curIdx < 0 || !matches[curIdx]) return;
        const hit = matches[curIdx];
        cm.getDoc().replaceRange(rInput.value, hit.from, hit.to);
        scanMatches(false);
        showStatus('1 вхождение заменено.');
    };

    document.getElementById('wsReplaceAllInFileBtn').onclick = () => {
        const rx = buildMatcher();
        if (!rx) return;
        const doc = cm.getDoc();
        const text = doc.getValue();
        let replacedCnt = 0;
        const updated = text.replace(rx, (...args) => {
            replacedCnt++;
            const matchStr = args.at(0);
            return rInput.value.replace(/\$\$|\$&/g, (tok) => (tok === '$$' ? '$' : matchStr));
        });
        if (replacedCnt > 0) {
            doc.setValue(updated);
            scanMatches(false);
            showStatus(`${replacedCnt} вхождений заменено.`);
        } else {
            showStatus('Совпадений не найдено.');
        }
    };

    const showBox = (prefill = '') => {
        box.style.left = '50%';
        box.style.top = '50%';
        box.style.right = 'auto';
        box.style.transform = 'translate(-50%, -50%)';
        box.hidden = false;
        if (statusEl) statusEl.hidden = true;
        if (prefill) qInput.value = prefill;
        qInput.focus();
        qInput.select();
        scanMatches(true);
    };

    const hideBox = () => {
        box.hidden = true;
        if (statusEl) statusEl.hidden = true;
        clearMarks();
        cm.focus();
    };

    closeBtn.onclick = hideBox;

    // Перетаскивание окна за шапку (мышь + тачскрин)
    let dragging = false, offX = 0, offY = 0;
    handle.addEventListener('pointerdown', (e) => {
        if (e.target.closest('button')) return;
        dragging = true;
        const rect = box.getBoundingClientRect();
        box.style.transform = 'none';
        box.style.left = `${rect.left}px`;
        box.style.top = `${rect.top}px`;
        box.style.right = 'auto';
        offX = e.clientX - rect.left;
        offY = e.clientY - rect.top;
        handle.setPointerCapture(e.pointerId);
    });
    handle.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const maxX = window.innerWidth - box.offsetWidth - 8;
        const maxY = window.innerHeight - box.offsetHeight - 8;
        const nx = Math.max(8, Math.min(maxX, e.clientX - offX));
        const ny = Math.max(52, Math.min(maxY, e.clientY - offY));
        box.style.left = `${nx}px`;
        box.style.top = `${ny}px`;
    });
    handle.addEventListener('pointerup', () => { dragging = false; });

    return { showBox, hideBox, refresh: () => { if (!box.hidden) scanMatches(false); } };
}