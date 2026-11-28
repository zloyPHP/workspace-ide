// =========================================================================
// Файл: /_workspace/_resources/_js/filemanager.js (Часть 1 из 4)
// Описание: Навигация, режим выбора с чекбоксами и нижняя панель batch
// =========================================================================
import { state, ROOT_NAME, apiGet, apiPost, toast, esc, getFileIconClass, saveSessionState } from './api.js?v=21';
import { cm, openFile, activateTab, renderTabs, syncOpenTab } from './editor.js?v=21';
import {
    showAlert,
    showConfirm,
    showPrompt,
    openObjectMenu,
    openPropertiesModal,
    openEncodingModal,
    openPackModal,
    openUnpackModal,
    openCopyMoveModal,
    openBatchMoveModal,
    openChmodModal,
} from '../_modals/modals.js?v=21';

export function collapseSidebarOnMobile() {
    if (window.innerWidth <= 768) {
        const sb = document.getElementById('wsSidebar');
        if (sb) sb.classList.add('is-collapsed');
    }
}

export function isArchiveFile(item) {
    if (!item || item.isDir) return false;
    const n = String(item.name || '').toLowerCase();
    return n.endsWith('.zip') || n.endsWith('.tar') || n.endsWith('.tar.gz') || n.endsWith('.tgz');
}

export function syncSelectionModeUI() {
    document.body.classList.toggle('ws-select-mode', Boolean(state.selectionMode));
    const fmBtn   = document.getElementById('fmSelectModeBtn');
    const gridBtn = document.getElementById('gridSelectModeBtn');
    if (fmBtn) fmBtn.classList.toggle('is-active', Boolean(state.selectionMode));
    if (gridBtn) gridBtn.classList.toggle('is-active', Boolean(state.selectionMode));
}

export function setSelectionMode(enabled) {
    state.selectionMode = Boolean(enabled);
    if (!state.selectionMode) {
        state.selected.clear();
    }
    syncSelectionModeUI();
    renderFileList();
    renderGridTiles();
    updateBatchBar();
}

export function toggleSelectionMode() {
    setSelectionMode(!state.selectionMode);
}

export function updateBatchBar() {
    const bar = document.getElementById('wsBatchBar');
    const cntEl = document.getElementById('wsBatchCount');
    const selAllBtn = document.getElementById('wsBatchSelectAllBtn');
    if (!bar) return;

    const count = state.selected.size;
    if (!state.selectionMode && count === 0) {
        bar.hidden = true;
        return;
    }

    bar.hidden = false;
    if (cntEl) cntEl.textContent = `Выбрано: ${count}`;
    if (selAllBtn) {
        const allSelected = state.items.length > 0 && state.items.every(it => state.selected.has(it.path));
        selAllBtn.textContent = allSelected ? 'Снять все' : 'Выделить всё';
    }
    const moveBtn = document.getElementById('wsBatchMoveBtn');
    const delBtn  = document.getElementById('wsBatchDeleteBtn');
    if (moveBtn) moveBtn.disabled = count === 0;
    if (delBtn)  delBtn.disabled = count === 0;
}

export function toggleItemSelection(relPath, checked = null) {
    if (!relPath) return;
    const shouldSelect = checked !== null ? Boolean(checked) : !state.selected.has(relPath);
    if (shouldSelect) {
        state.selected.add(relPath);
    } else {
        state.selected.delete(relPath);
    }
    renderFileList();
    renderGridTiles();
    updateBatchBar();
}

export function selectAllInCurrentDir() {
    if (!state.items.length) return;
    const allSelected = state.items.every(it => state.selected.has(it.path));
    if (allSelected) {
        state.selected.clear();
    } else {
        state.items.forEach(it => state.selected.add(it.path));
    }
    renderFileList();
    renderGridTiles();
    updateBatchBar();
}

export function clearSelection() {
    setSelectionMode(false);
}

export async function loadDir(relPath = '') {
    let data = await apiGet({ api: 'list', path: relPath });
    if (!data.ok && relPath !== '') {
        data = await apiGet({ api: 'list', path: '' });
    }
    if (!data.ok) {
        toast(data.error || 'Ошибка загрузки папки', 'err');
        return;
    }
    state.curDir = data.path;
    state.items = data.items || [];
    state.selected.clear();
    state.selectionMode = false;
    syncSelectionModeUI();
    saveSessionState();

    renderBreadcrumbs();
    renderFileList();
    renderGridTiles();
    updateBatchBar();

    if (state.viewMode === 'grid' && !state.activePath) {
        const sbPath = document.getElementById('sbPath');
        if (sbPath) sbPath.textContent = `Проводник: /${state.curDir}`;
    }
}

function buildBreadcrumbsHtml() {
    const parts = state.curDir ? state.curDir.split('/') : [];
    let html = `<span class="ws-crumb" data-nav="">${esc(ROOT_NAME)}</span>`;
    let acc = '';
    parts.forEach(p => {
        acc += (acc ? '/' : '') + p;
        html += ` <span>/</span> <span class="ws-crumb" data-nav="${esc(acc)}">${esc(p)}</span>`;
    });
    return html;
}

export function renderBreadcrumbs() {
    const html = buildBreadcrumbsHtml();
    const fmBox = document.getElementById('fmBreadcrumbs');
    const gridBox = document.getElementById('gridBreadcrumbs');
    if (fmBox) fmBox.innerHTML = html;
    if (gridBox) gridBox.innerHTML = html;
}

export function renderFileList() {
    const list = document.getElementById('fmList');
    if (!list) return;
    let html = '';

    if (state.curDir !== '') {
        const up = state.curDir.split('/').slice(0, -1).join('/');
        html += `<div class="ws-fm-item" data-open-dir="${esc(up)}">
            <div class="ws-fm-left">
                <span class="ws-ico ico-folder-up"></span>
                <span class="ws-fm-name">.. (назад)</span>
            </div>
        </div>`;
    }

    state.items.forEach((item, idx) => {
        const icoCls = getFileIconClass(item);
        const isActive = !item.isDir && item.path === state.activePath ? 'is-active' : '';
        const isSel = state.selected.has(item.path);
        const openAttr = item.isDir
            ? `data-open-dir="${esc(item.path)}"`
            : (isArchiveFile(item) ? `data-unpack-file="${esc(item.path)}"` : `data-open-file="${esc(item.path)}"`);

        html += `
        <div class="ws-fm-item ${isActive} ${isSel ? 'is-selected' : ''}" data-item-idx="${idx}">
            <input type="checkbox" class="ws-item-chk" data-select-path="${esc(item.path)}" ${isSel ? 'checked' : ''} data-tip="Выделить">
            <div class="ws-fm-left" ${openAttr}>
                <span class="ws-ico ${icoCls}"></span>
                <span class="ws-fm-name" data-tip="${esc(item.name)}">${esc(item.name)}</span>
            </div>
            <div class="ws-fm-right">
                <span class="ws-perm-tag">${esc(item.perms)}</span>
                <button type="button" class="ws-menu-trigger" data-item-menu="${idx}" data-tip="Действия и свойства">
                    <span class="ws-ico ico-dots"></span>
                </button>
            </div>
        </div>`;
    });

    list.innerHTML = html || '<div style="padding:16px;color:#64748b;text-align:center;">Папка пуста</div>';
}
// =========================================================================
// Файл: /_workspace/_resources/_js/filemanager.js (Часть 2 из 4)
// Описание: Отрисовка плиток Проводника с миниатюрами, чекбоксами и меню
// =========================================================================
export function renderGridTiles() {
    const box = document.getElementById('wsGridCards');
    if (!box) return;
    let html = '';

    if (state.curDir !== '') {
        const up = state.curDir.split('/').slice(0, -1).join('/');
        html += `
        <div class="ws-tile" data-open-dir="${esc(up)}">
            <div class="ws-tile-thumb">
                <span class="ws-ico ico-folder-up"></span>
            </div>
            <div class="ws-tile-name">.. (назад)</div>
            <div class="ws-tile-sub">Уровень выше</div>
        </div>`;
    }

    state.items.forEach((item, idx) => {
        const icoCls = getFileIconClass(item);
        const isSel = state.selected.has(item.path);
        let thumbInner = `<span class="ws-ico ${icoCls}"></span>`;
        if (!item.isDir && item.mediaKind === 'image') {
            thumbInner = `<img src="?api=media&path=${encodeURIComponent(item.path)}" alt="${esc(item.name)}" loading="lazy">`;
        }
        const extBadge = (!item.isDir && item.ext) ? `<span class="ws-tile-ext">${esc(item.ext)}</span>` : '';
        const openAttr = item.isDir
            ? `data-open-dir="${esc(item.path)}"`
            : (isArchiveFile(item) ? `data-unpack-file="${esc(item.path)}"` : `data-open-file="${esc(item.path)}"`);

        html += `
        <div class="ws-tile ${isSel ? 'is-selected' : ''}" ${openAttr} data-item-idx="${idx}">
            <input type="checkbox" class="ws-item-chk ws-tile-chk" data-select-path="${esc(item.path)}" ${isSel ? 'checked' : ''} data-tip="Выделить">
            <button type="button" class="ws-tile-menu-btn" data-item-menu="${idx}" data-tip="Действия и свойства">
                <span class="ws-ico ico-dots"></span>
            </button>
            <div class="ws-tile-thumb">
                ${thumbInner}
                ${extBadge}
            </div>
            <div class="ws-tile-name" data-tip="${esc(item.name)}">${esc(item.name)}</div>
            <div class="ws-tile-sub">${item.isDir ? 'Папка' : esc(item.size)} • ${esc(item.perms)}</div>
        </div>`;
    });

    box.innerHTML = html || '<div style="grid-column:1/-1;padding:30px;color:#64748b;text-align:center;">В этой папке пока пусто</div>';
}
// =========================================================================
// Файл: /_workspace/_resources/_js/filemanager.js (Часть 3 из 4)
// Описание: Действия меню файла/папки (архивация, распаковка, валидатор и др.)
// =========================================================================
export function triggerItemMenu(item) {
    openObjectMenu(item, {
        openDir: (it) => loadDir(it.path),
        openFile: (it) => {
            openFile(it.path, 0, it);
            collapseSidebarOnMobile();
        },
        pack: (it) => {
            openPackModal(it.path, it.name, () => loadDir(state.curDir));
        },
        unpack: (it) => {
            openUnpackModal(it.path, it.name, () => loadDir(state.curDir));
        },
        validatePhp: async (it) => {
            const res = await apiGet({ api: 'validate_php', path: it.path });
            if (!res.ok) {
                toast(res.error || 'Ошибка проверки', 'err');
                return;
            }
            if (res.valid) {
                await showAlert(`PHP валидатор: ${it.name}`, res.message, false);
            } else {
                await showAlert(`Ошибка синтаксиса: ${it.name}`, res.message, true);
            }
        },
        encoding: (it) => {
            openEncodingModal(it, async (updatedPath) => {
                await syncOpenTab(updatedPath);
                loadDir(state.curDir);
            });
        },
        copy: (it) => {
            openCopyMoveModal(it, 'copy', () => loadDir(state.curDir));
        },
        rename: async (it) => {
            const newName = await showPrompt(
                `Переименовать: ${it.name}`,
                'Введите новое имя',
                it.name,
                'Переименовать',
                !it.isDir
            );
            if (!newName || newName === it.name) return;
            const res = await apiPost('rename', { path: it.path, newName });
            if (!res.ok) {
                toast(res.error || 'Ошибка переименования', 'err');
                return;
            }
            toast('Успешно переименовано', 'ok');
            loadDir(state.curDir);

            const openTab = state.tabs.find(t => t.path === it.path);
            if (openTab) {
                openTab.path = res.newPath;
                openTab.name = res.newName;
                if (state.activePath === it.path) {
                    state.activePath = res.newPath;
                    document.getElementById('sbPath').textContent = res.newPath;
                }
                renderTabs();
            }
        },
        move: (it) => {
            openCopyMoveModal(it, 'move', (res) => {
                loadDir(state.curDir);
                const openTab = state.tabs.find(t => t.path === it.path);
                if (openTab && res.newPath) {
                    openTab.path = res.newPath;
                    openTab.name = res.newName || openTab.name;
                    if (state.activePath === it.path) {
                        state.activePath = res.newPath;
                        document.getElementById('sbPath').textContent = res.newPath;
                    }
                    renderTabs();
                }
            });
        },
        chmod: (it) => {
            openChmodModal(it, () => loadDir(state.curDir));
        },
        props: (it) => {
            openPropertiesModal(it.path);
        },
        clear: async (it) => {
            const msg = it.isDir
                ? `Удалить ВСЁ содержимое папки «${it.name}»? Сама папка останется.`
                : `Очистить содержимое файла «${it.name}» до 0 байт? (Перед очисткой будет создан бэкап)`;
            const ok = await showConfirm('Подтверждение очистки', msg, 'Очистить', true);
            if (!ok) return;
            const res = await apiPost('clear', { path: it.path });
            if (!res.ok) {
                toast(res.error || 'Ошибка очистки', 'err');
                return;
            }
            toast(res.message || 'Очищено', 'ok');
            loadDir(state.curDir);
            const openTab = state.tabs.find(t => t.path === it.path);
            if (openTab) {
                openTab.content = '';
                openTab.savedContent = '';
                if (state.activePath === it.path) cm.setValue('');
                renderTabs();
            }
        },
        delete: async (it) => {
            const ok = await showConfirm(
                'Удаление объекта',
                `Вы действительно хотите удалить «${it.name}»?${it.isDir ? '\nВсе вложенные файлы и подпапки будут удалены безвозвратно!' : '\n(Для файла будет создана резервная копия)'}`,
                'Удалить',
                true
            );
            if (!ok) return;
            const res = await apiPost('delete', { path: it.path });
            if (!res.ok) {
                toast(res.error || 'Ошибка удаления', 'err');
                return;
            }
            toast('Удалено', 'ok');
            loadDir(state.curDir);
            const idx = state.tabs.findIndex(t => t.path === it.path);
            if (idx !== -1) {
                state.tabs.splice(idx, 1);
                if (state.activePath === it.path) activateTab(null);
                else renderTabs();
            }
        },
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_js/filemanager.js (Часть 4 из 4)
// Описание: Создание объектов и массовые операции (move_batch / delete_batch)
// =========================================================================
export async function createNewFile() {
    const name = await showPrompt('Новый файл', 'Имя файла (например: helper.php или style.css)', '', 'Создать');
    if (!name) return;
    const res = await apiPost('create', { parent: state.curDir, name, type: 'file' });
    if (!res.ok) {
        toast(res.error || 'Ошибка создания файла', 'err');
        return;
    }
    toast(`Создан файл: ${name}`, 'ok');
    await loadDir(state.curDir);
    await openFile(res.path);
    collapseSidebarOnMobile();
}

export async function createNewDir() {
    const name = await showPrompt('Новая папка', 'Введите имя папки', '', 'Создать');
    if (!name) return;
    const res = await apiPost('create', { parent: state.curDir, name, type: 'dir' });
    if (!res.ok) {
        toast(res.error || 'Ошибка создания папки', 'err');
        return;
    }
    toast(`Создана папка: ${name}`, 'ok');
    await loadDir(state.curDir);
}

export async function batchMoveSelected() {
    const paths = Array.from(state.selected);
    if (!paths.length) return;

    openBatchMoveModal(paths, state.curDir, async (res) => {
        if (Array.isArray(res.moved)) {
            res.moved.forEach(m => {
                const openTab = state.tabs.find(t => t.path === m.oldPath);
                if (openTab) {
                    openTab.path = m.newPath;
                    openTab.name = m.newName || openTab.name;
                    if (state.activePath === m.oldPath) {
                        state.activePath = m.newPath;
                        document.getElementById('sbPath').textContent = m.newPath;
                    }
                }
            });
            renderTabs();
        }
        await loadDir(state.curDir);
    });
}

export async function batchDeleteSelected() {
    const paths = Array.from(state.selected);
    if (!paths.length) return;

    const ok = await showConfirm(
        'Массовое удаление',
        `Удалить выбранные объекты (${paths.length} шт.)?\nВсе вложенные папки будут удалены безвозвратно. Для файлов будут созданы резервные копии.`,
        `Удалить (${paths.length})`,
        true
    );
    if (!ok) return;

    const res = await apiPost('delete_batch', { paths: JSON.stringify(paths) });
    if (!res.ok) {
        toast(res.error || 'Ошибка массового удаления', 'err');
        return;
    }

    toast(`Удалено объектов: ${res.deletedCnt}`, 'ok');
    if (Array.isArray(res.errors) && res.errors.length) {
        await showAlert('Часть объектов не удалена', res.errors.join('\n'), true);
    }

    if (Array.isArray(res.deleted)) {
        res.deleted.forEach(delPath => {
            const idx = state.tabs.findIndex(t => t.path === delPath || t.path.startsWith(delPath + '/'));
            if (idx !== -1) {
                const wasActive = state.tabs[idx].path === state.activePath;
                state.tabs.splice(idx, 1);
                if (wasActive) activateTab(null);
            }
        });
        renderTabs();
    }

    await loadDir(state.curDir);
}
