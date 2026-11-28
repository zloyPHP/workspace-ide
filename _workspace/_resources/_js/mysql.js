// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 1 из 11)
// Описание: Состояние раздела MySQL, подключение и рендер левого сайдбара
// =========================================================================
import { CSRF, ROOT_NAME, apiGet, apiPost, toast, esc } from './api.js?v=21';
import { openModal, closeModal, showConfirm, showAlert } from '../_modals/modals.js?v=21';
import { collapseSidebarOnMobile } from './filemanager.js?v=21';

const FAV_KEY = `ws_mysql_favs_${ROOT_NAME}`;

const dbState = {
    connected: false,
    info: null,           // { host, port, dbname, user, version }
    lastConfig: null,
    subTab: 'structure',  // 'structure' | 'browse' | 'tbl_struct' | 'sql' | 'search' | 'export' | 'import' | 'designer'
    tables: [],
    totalRows: 0,
    totalSize: '0 Б',
    sideFilter: '',
    mainFilter: '',
    selectedTables: new Set(),
    favorites: new Set(),
    activeTable: null,
    browse: {
        page: 1,
        perPage: 50,
        sort: '',
        dir: 'ASC',
        filter: '',
        columns: [],
        pkCols: [],
        rows: [],
        totalRows: 0,
        pages: 1,
    },
    sqlText: 'SELECT * FROM ',
    sqlCm: null,
};

try {
    const savedFavs = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    if (Array.isArray(savedFavs)) {
        dbState.favorites = new Set(savedFavs);
    }
} catch (e) {
    // Игнорируем
}

function saveFavorites() {
    try {
        localStorage.setItem(FAV_KEY, JSON.stringify(Array.from(dbState.favorites)));
    } catch (e) {
        // Игнорируем
    }
}

export async function initMysqlSection() {
    const view = document.getElementById('wsMysqlView');
    if (!view) return;

    view.innerHTML = `<div class="ws-db-auth-wrap"><div style="color:var(--text-muted);">Проверка подключения к MySQL...</div></div>`;
    const res = await apiGet({ api: 'db_status' });

    if (res && res.ok && res.connected) {
        dbState.connected = true;
        dbState.info = res.info;
        await loadTablesAndRender();
    } else {
        dbState.connected = false;
        dbState.lastConfig = res?.config || null;
        renderConnectScreen(res?.reason === 'CONNECT_ERROR' ? res.error : '');
    }
}

async function loadTablesAndRender(keepSubTab = false) {
    const res = await apiGet({ api: 'db_tables' });
    if (!res || !res.ok) {
        if (res?.needAuth) {
            dbState.connected = false;
            renderConnectScreen(res.error || '');
            return;
        }
        toast(res?.error || 'Не удалось получить список таблиц', 'err');
        return;
    }

    dbState.tables = res.tables || [];
    dbState.totalRows = res.totalRows || 0;
    dbState.totalSize = res.totalSize || '0 Б';

    // Сортируем: избранные таблицы сверху
    dbState.tables.sort((a, b) => {
        const fa = dbState.favorites.has(a.name) ? 0 : 1;
        const fb = dbState.favorites.has(b.name) ? 0 : 1;
        if (fa !== fb) return fa - fb;
        return a.name.localeCompare(b.name);
    });

    renderSidebarTables();
    if (!keepSubTab) {
        dbState.subTab = 'structure';
    }
    renderMainMysqlView();
}

export function renderSidebarTables() {
    const sideBox = document.getElementById('panelMysql');
    if (!sideBox) return;

    if (!dbState.connected) {
        sideBox.innerHTML = `
            <div style="padding:14px;color:var(--text-muted);font-size:0.82rem;line-height:1.5;">
                База данных не подключена. Укажите реквизиты доступа в правой рабочей области.
            </div>
        `;
        return;
    }

    const q = dbState.sideFilter.trim().toLowerCase();
    const list = q
        ? dbState.tables.filter(t => t.name.toLowerCase().includes(q))
        : dbState.tables;

    sideBox.innerHTML = `
        <div class="ws-fm-toolbar">
            <input type="text" id="dbSideFilterInput" class="ws-input ws-input-sm" placeholder="Фильтр таблиц..." value="${esc(dbState.sideFilter)}">
            <button type="button" class="ws-tool-btn ws-tool-btn-sq" id="dbSideRefreshBtn" data-tip="Обновить список таблиц"><span class="ws-ico ico-refresh"></span></button>
        </div>
        <div class="ws-db-side-list" id="dbSideList">
            ${list.map(t => `
                <div class="ws-db-side-item ${dbState.activeTable === t.name ? 'active' : ''}" data-db-open-tbl="${esc(t.name)}">
                    <span class="ws-db-side-name">${dbState.favorites.has(t.name) ? '★ ' : ''}${esc(t.name)}</span>
                    <span class="ws-db-side-cnt">${t.rows}</span>
                </div>
            `).join('') || '<div style="padding:12px;color:var(--text-muted);font-size:0.8rem;">Таблицы не найдены</div>'}
        </div>
    `;

    const flt = document.getElementById('dbSideFilterInput');
    if (flt) {
        flt.oninput = () => {
            dbState.sideFilter = flt.value;
            renderSidebarTables();
            const restored = document.getElementById('dbSideFilterInput');
            if (restored) {
                restored.focus();
                restored.setSelectionRange(restored.value.length, restored.value.length);
            }
        };
    }

    const refBtn = document.getElementById('dbSideRefreshBtn');
    if (refBtn) {
        refBtn.onclick = () => loadTablesAndRender(true);
    }

    sideBox.querySelectorAll('[data-db-open-tbl]').forEach(el => {
        el.onclick = () => {
            openTableBrowse(el.dataset.dbOpenTbl);
            collapseSidebarOnMobile();
        };
    });
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 2 из 11)
// Описание: Экран подключения к БД (авторизация + автопоиск конфигов)
// =========================================================================

function renderConnectScreen(errorMsg = '') {
    renderSidebarTables();
    const view = document.getElementById('wsMysqlView');
    if (!view) return;

    const cfg = dbState.lastConfig || { host: 'localhost', port: 3306, dbname: '', user: '' };

    view.innerHTML = `
        <div class="ws-db-auth-wrap">
            <div class="ws-db-auth-card">
                <div class="ws-db-auth-title">
                    <span class="ws-ico ico-db" style="width:20px;height:20px;color:var(--neon-cyan);"></span>
                    <span>Подключение к MySQL</span>
                </div>
                <p class="ws-db-auth-sub">
                    Параметры подключения сохраняются в защищённый профиль IDE (<code>_json/db_config.php</code>), чтобы при следующих входах сразу открывать таблицы.
                </p>

                ${errorMsg ? `<div class="ws-login-err">${esc(errorMsg)}</div>` : ''}

                <div style="margin-bottom:12px;">
                    <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbAutoDetectBtn" style="width:100%;">
                        <span class="ws-ico ico-search"></span><span>Найти конфиг БД в файлах проекта</span>
                    </button>
                </div>
                <div class="ws-db-detected-list" id="dbDetectedBox" hidden></div>

                <form id="dbConnectForm">
                    <div class="ws-db-form-grid">
                        <div class="ws-db-field" style="margin-bottom:0;">
                            <label>Хост MySQL</label>
                            <input type="text" id="dbHostInp" class="ws-input" value="${esc(cfg.host || 'localhost')}" required>
                        </div>
                        <div class="ws-db-field" style="margin-bottom:0;">
                            <label>Порт</label>
                            <input type="number" id="dbPortInp" class="ws-input" value="${esc(cfg.port || 3306)}" required>
                        </div>
                    </div>

                    <div class="ws-db-field" style="margin-top:10px;">
                        <label>Имя базы данных</label>
                        <input type="text" id="dbNameInp" class="ws-input" placeholder="my_database" value="${esc(cfg.dbname || '')}" required>
                    </div>

                    <div class="ws-db-field">
                        <label>Пользователь</label>
                        <input type="text" id="dbUserInp" class="ws-input" placeholder="root" value="${esc(cfg.user || '')}" required>
                    </div>

                    <div class="ws-db-field">
                        <label>Пароль</label>
                        <input type="password" id="dbPassInp" class="ws-input" placeholder="••••••••">
                    </div>

                    <div class="ws-modal-footer" style="margin-top:16px;">
                        ${dbState.connected ? `<button type="button" class="ws-btn ws-btn-ghost" id="dbCancelConnBtn">Назад</button>` : ''}
                        <button type="submit" class="ws-btn ws-btn-primary" id="dbSubmitConnBtn" style="flex:1;">Подключиться и сохранить</button>
                    </div>
                </form>
            </div>
        </div>
    `;

    const cancelBtn = document.getElementById('dbCancelConnBtn');
    if (cancelBtn) {
        cancelBtn.onclick = () => renderMainMysqlView();
    }

    const detectBtn = document.getElementById('dbAutoDetectBtn');
    const detectedBox = document.getElementById('dbDetectedBox');
    detectBtn.onclick = async () => {
        detectBtn.disabled = true;
        const res = await apiGet({ api: 'db_detect' });
        detectBtn.disabled = false;
        const list = res?.configs || [];
        if (!list.length) {
            toast('Конфиги БД в стандартных файлах проекта не найдены', 'err');
            return;
        }
        detectedBox.hidden = false;
        detectedBox.innerHTML = list.map((c, idx) => `
            <div class="ws-db-detected-item" data-pick-cfg="${idx}">
                <div>
                    <strong style="color:var(--neon-cyan);">${esc(c.dbname)}</strong>
                    <div style="font-size:0.74rem;color:var(--text-muted);">${esc(c.source)} • ${esc(c.user)}@${esc(c.host)}</div>
                </div>
                <span class="ws-btn ws-btn-ghost ws-btn-sm">Подставить</span>
            </div>
        `).join('');

        detectedBox.querySelectorAll('[data-pick-cfg]').forEach(el => {
            el.onclick = () => {
                const c = list[Number(el.dataset.pickCfg)];
                if (!c) return;
                document.getElementById('dbHostInp').value = c.host || 'localhost';
                document.getElementById('dbPortInp').value = c.port || 3306;
                document.getElementById('dbNameInp').value = c.dbname || '';
                document.getElementById('dbUserInp').value = c.user || '';
                document.getElementById('dbPassInp').value = c.password || '';
                toast(`Реквизиты подставлены из ${c.source}`, 'ok');
            };
        });
    };

    document.getElementById('dbConnectForm').onsubmit = async (e) => {
        e.preventDefault();
        const btn = document.getElementById('dbSubmitConnBtn');
        btn.disabled = true;
        btn.textContent = 'Подключение...';

        const res = await apiPost('db_connect', {
            host: document.getElementById('dbHostInp').value.trim(),
            port: document.getElementById('dbPortInp').value.trim(),
            dbname: document.getElementById('dbNameInp').value.trim(),
            user: document.getElementById('dbUserInp').value.trim(),
            password: document.getElementById('dbPassInp').value,
        });

        if (!res || !res.ok) {
            btn.disabled = false;
            btn.textContent = 'Подключиться и сохранить';
            toast(res?.error || 'Ошибка подключения к MySQL', 'err', 5000);
            return;
        }

        dbState.connected = true;
        dbState.info = res.info;
        toast(`Подключено к базе ${res.info.dbname}`, 'ok');
        await loadTablesAndRender();
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 3 из 11)
// Описание: Шапка БД и верхняя навигация (Структура/SQL/Поиск/Экспорт/Импорт/Дизайнер)
// =========================================================================

function renderMainMysqlView() {
    const view = document.getElementById('wsMysqlView');
    if (!view) return;
    if (!dbState.connected || !dbState.info) {
        renderConnectScreen();
        return;
    }

    const navTabs = [
        { id: 'structure', label: 'Структура' },
        { id: 'sql',       label: 'SQL' },
        { id: 'search',    label: 'Поиск' },
        { id: 'export',    label: 'Экспорт' },
        { id: 'import',    label: 'Импорт' },
        { id: 'designer',  label: 'Дизайнер' },
    ];

    const info = dbState.info;
    view.innerHTML = `
        <div class="ws-db-header">
            <div class="ws-db-conn-info">
                <span class="ws-db-badge"><span class="ws-ico ico-db"></span> ${esc(info.dbname)}</span>
                <span class="ws-db-meta">${esc(info.user)}@${esc(info.host)}:${esc(info.port)} ${info.version ? '• MySQL ' + esc(info.version) : ''}</span>
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbChangeConnBtn">Сменить БД</button>
            </div>
        </div>

        <nav class="ws-db-nav">
            ${navTabs.map(t => `
                <button type="button" class="ws-db-tab ${dbState.subTab === t.id ? 'active' : ''}" data-db-nav="${t.id}">
                    ${esc(t.label)}
                </button>
            `).join('')}
            ${dbState.activeTable ? `
                <span style="color:var(--border);margin:0 4px;">|</span>
                <button type="button" class="ws-db-tab ${dbState.subTab === 'browse' ? 'active' : ''}" data-db-nav="browse">
                    Обзор: ${esc(dbState.activeTable)}
                </button>
                <button type="button" class="ws-db-tab ${dbState.subTab === 'tbl_struct' ? 'active' : ''}" data-db-nav="tbl_struct">
                    Поля: ${esc(dbState.activeTable)}
                </button>
            ` : ''}
        </nav>

        <div class="ws-db-body" id="wsDbBody"></div>
    `;

    document.getElementById('dbChangeConnBtn').onclick = () => {
        dbState.lastConfig = { ...dbState.info };
        renderConnectScreen();
    };

    view.querySelectorAll('[data-db-nav]').forEach(btn => {
        btn.onclick = () => {
            const target = btn.dataset.dbNav;
            if (target === 'browse' && dbState.activeTable) {
                openTableBrowse(dbState.activeTable);
                return;
            }
            if (target === 'tbl_struct' && dbState.activeTable) {
                openTableStructure(dbState.activeTable);
                return;
            }
            dbState.subTab = target;
            renderMainMysqlView();
        };
    });

    const body = document.getElementById('wsDbBody');
    if (dbState.subTab === 'structure') {
        renderStructureTab(body);
    } else if (dbState.subTab === 'browse') {
        renderBrowseTab(body);
    } else if (dbState.subTab === 'tbl_struct') {
        renderTableStructureTab(body);
    } else if (dbState.subTab === 'sql') {
        renderSqlTab(body);
    } else if (dbState.subTab === 'search') {
        renderSearchTab(body);
    } else if (dbState.subTab === 'export') {
        renderExportTab(body);
    } else if (dbState.subTab === 'import') {
        renderImportTab(body);
    } else if (dbState.subTab === 'designer') {
        renderDesignerTab(body);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 4 из 11)
// Описание: Рендер HTML-таблицы списка таблиц БД и панели массовых операций
// =========================================================================

function renderStructureTab(body) {
    const q = dbState.mainFilter.trim().toLowerCase();
    const list = q
        ? dbState.tables.filter(t => t.name.toLowerCase().includes(q))
        : dbState.tables;

    body.innerHTML = `
        <div class="ws-db-toolbar">
            <div class="ws-db-toolbar-left">
                <input type="text" id="dbMainFilter" class="ws-input ws-input-sm" style="width:220px;" placeholder="Поиск по имени таблицы..." value="${esc(dbState.mainFilter)}">
                <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="dbNewTableBtn">+ Создать таблицу</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbReloadTablesBtn">Обновить</button>
            </div>
            <div class="ws-db-toolbar-right" style="font-size:0.8rem;color:var(--text-muted);">
                Таблиц: <strong style="color:var(--text-main);">${dbState.tables.length}</strong> •
                Строк: <strong style="color:var(--text-main);">${dbState.totalRows}</strong> •
                Размер: <strong style="color:var(--text-main);">${esc(dbState.totalSize)}</strong>
            </div>
        </div>

        <div class="ws-db-table-wrap">
            <table class="ws-db-table">
                <thead>
                    <tr>
                        <th style="width:32px;"><input type="checkbox" id="dbChkAll"></th>
                        <th style="width:28px;"></th>
                        <th>Таблица</th>
                        <th>Действие</th>
                        <th style="text-align:right;">Строки</th>
                        <th>Тип</th>
                        <th>Сравнение</th>
                        <th style="text-align:right;">Размер</th>
                        <th style="text-align:right;">Фрагментировано</th>
                    </tr>
                </thead>
                <tbody>
                    ${list.map(t => {
                        const isFav = dbState.favorites.has(t.name);
                        const isSel = dbState.selectedTables.has(t.name);
                        return `
                        <tr>
                            <td><input type="checkbox" class="db-tbl-chk" value="${esc(t.name)}" ${isSel ? 'checked' : ''}></td>
                            <td><button type="button" class="ws-db-star ${isFav ? 'is-fav' : ''}" data-fav-tbl="${esc(t.name)}" data-tip="Избранное">${isFav ? '★' : '☆'}</button></td>
                            <td><a class="ws-db-tbl-link" data-act-browse="${esc(t.name)}">${esc(t.name)}</a></td>
                            <td>
                                <div class="ws-db-row-acts">
                                    <button type="button" class="ws-db-act-btn" data-act-browse="${esc(t.name)}">Обзор</button>
                                    <button type="button" class="ws-db-act-btn" data-act-struct="${esc(t.name)}">Структура</button>
                                    <button type="button" class="ws-db-act-btn" data-act-search="${esc(t.name)}">Поиск</button>
                                    <button type="button" class="ws-db-act-btn" data-act-insert="${esc(t.name)}">Вставить</button>
                                    <button type="button" class="ws-db-act-btn is-danger" data-act-trunc="${esc(t.name)}">Очистить</button>
                                    <button type="button" class="ws-db-act-btn is-danger" data-act-drop="${esc(t.name)}">Удалить</button>
                                </div>
                            </td>
                            <td class="ws-db-num">${t.rows}</td>
                            <td class="ws-db-mono">${esc(t.engine)}</td>
                            <td class="ws-db-mono">${esc(t.collation)}</td>
                            <td class="ws-db-num">${esc(t.sizeText)}</td>
                            <td class="ws-db-num">
                                ${t.freeBytes > 0
                                    ? `<button type="button" class="ws-db-act-btn" data-act-opt="${esc(t.name)}" data-tip="Оптимизировать таблицу">${esc(t.freeText)}</button>`
                                    : '-'}
                            </td>
                        </tr>
                        `;
                    }).join('') || `<tr><td colspan="9" style="text-align:center;color:var(--text-muted);padding:18px;">Нет таблиц</td></tr>`}
                </tbody>
            </table>
        </div>

        <div class="ws-db-toolbar" id="dbBatchBar" style="${dbState.selectedTables.size === 0 ? 'opacity:0.5;' : ''}">
            <div class="ws-db-toolbar-left">
                <span style="font-size:0.8rem;color:var(--text-muted);">С отмеченными (${dbState.selectedTables.size}):</span>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbBatchExportBtn">Экспортировать</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbBatchOptBtn">Оптимизировать</button>
                <button type="button" class="ws-btn ws-btn-danger ws-btn-sm" id="dbBatchTruncBtn">Очистить (TRUNCATE)</button>
                <button type="button" class="ws-btn ws-btn-danger ws-btn-sm" id="dbBatchDropBtn">Удалить (DROP)</button>
            </div>
        </div>
    `;

    bindStructureTabEvents(body, list);
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 5 из 11)
// Описание: Обработчики кнопок, чекбоксов и массовых операций списка таблиц
// =========================================================================

function bindStructureTabEvents(body, list) {
    const flt = document.getElementById('dbMainFilter');
    flt.oninput = () => {
        dbState.mainFilter = flt.value;
        renderStructureTab(body);
        const inp = document.getElementById('dbMainFilter');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
    };

    document.getElementById('dbReloadTablesBtn').onclick = () => loadTablesAndRender(true);
    document.getElementById('dbNewTableBtn').onclick = () => openCreateTableModal();

    const chkAll = document.getElementById('dbChkAll');
    chkAll.onchange = () => {
        list.forEach(t => {
            if (chkAll.checked) dbState.selectedTables.add(t.name);
            else dbState.selectedTables.delete(t.name);
        });
        renderStructureTab(body);
    };

    body.querySelectorAll('.db-tbl-chk').forEach(c => {
        c.onchange = () => {
            if (c.checked) dbState.selectedTables.add(c.value);
            else dbState.selectedTables.delete(c.value);
            renderStructureTab(body);
        };
    });

    body.querySelectorAll('[data-fav-tbl]').forEach(btn => {
        btn.onclick = () => {
            const name = btn.dataset.favTbl;
            if (dbState.favorites.has(name)) dbState.favorites.delete(name);
            else dbState.favorites.add(name);
            saveFavorites();
            loadTablesAndRender(true);
        };
    });

    body.querySelectorAll('[data-act-browse]').forEach(el => {
        el.onclick = () => openTableBrowse(el.dataset.actBrowse);
    });
    body.querySelectorAll('[data-act-struct]').forEach(el => {
        el.onclick = () => openTableStructure(el.dataset.actStruct);
    });
    body.querySelectorAll('[data-act-search]').forEach(el => {
        el.onclick = () => {
            dbState.activeTable = el.dataset.actSearch;
            dbState.subTab = 'search';
            renderMainMysqlView();
        };
    });
    body.querySelectorAll('[data-act-insert]').forEach(el => {
        el.onclick = () => openInsertRowModal(el.dataset.actInsert);
    });
    body.querySelectorAll('[data-act-opt]').forEach(el => {
        el.onclick = () => runTableAction('optimize', [el.dataset.actOpt]);
    });
    body.querySelectorAll('[data-act-trunc]').forEach(el => {
        el.onclick = async () => {
            const tbl = el.dataset.actTrunc;
            const ok = await showConfirm('Очистить таблицу (TRUNCATE)', `Безвозвратно удалить все записи из таблицы «${tbl}»?`, 'Очистить', true);
            if (ok) runTableAction('truncate', [tbl]);
        };
    });
    body.querySelectorAll('[data-act-drop]').forEach(el => {
        el.onclick = async () => {
            const tbl = el.dataset.actDrop;
            const ok = await showConfirm('Удалить таблицу (DROP)', `Безвозвратно удалить таблицу «${tbl}» вместе со структурой и данными?`, 'Удалить таблицу', true);
            if (ok) runTableAction('drop', [tbl]);
        };
    });

    const getSel = () => Array.from(dbState.selectedTables);
    document.getElementById('dbBatchExportBtn').onclick = () => {
        if (!getSel().length) { toast('Отметьте таблицы галочками', 'err'); return; }
        dbState.subTab = 'export';
        renderMainMysqlView();
    };
    document.getElementById('dbBatchOptBtn').onclick = () => {
        const s = getSel();
        if (!s.length) { toast('Отметьте таблицы галочками', 'err'); return; }
        runTableAction('optimize', s);
    };
    document.getElementById('dbBatchTruncBtn').onclick = async () => {
        const s = getSel();
        if (!s.length) { toast('Отметьте таблицы галочками', 'err'); return; }
        const ok = await showConfirm('Очистить отмеченные таблицы', `Выполнить TRUNCATE для ${s.length} таблиц?`, 'Очистить', true);
        if (ok) runTableAction('truncate', s);
    };
    document.getElementById('dbBatchDropBtn').onclick = async () => {
        const s = getSel();
        if (!s.length) { toast('Отметьте таблицы галочками', 'err'); return; }
        const ok = await showConfirm('Удалить отмеченные таблицы', `Безвозвратно удалить ${s.length} таблиц (DROP TABLE)?`, 'Удалить', true);
        if (ok) {
            await runTableAction('drop', s);
            dbState.selectedTables.clear();
        }
    };
}

async function runTableAction(action, tables) {
    const res = await apiPost('db_table_action', { action, tables: JSON.stringify(tables) });
    if (!res || !res.ok) {
        toast(res?.error || 'Ошибка выполнения операции', 'err');
        return;
    }
    toast(res.message || 'Готово', 'ok');
    if (action === 'drop' && tables.includes(dbState.activeTable)) {
        dbState.activeTable = null;
    }
    await loadTablesAndRender(true);
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 6 из 11)
// Описание: Обзор строк таблицы (пагинация, сортировка, инлайн-редактирование)
// =========================================================================

async function openTableBrowse(table, resetPage = true) {
    dbState.activeTable = table;
    dbState.subTab = 'browse';
    if (resetPage) {
        dbState.browse.page = 1;
        dbState.browse.sort = '';
        dbState.browse.dir = 'ASC';
        dbState.browse.filter = '';
    }
    renderSidebarTables();
    renderMainMysqlView();
}

async function renderBrowseTab(body) {
    const b = dbState.browse;
    body.innerHTML = `<div style="color:var(--text-muted);">Загрузка записей таблицы <strong>${esc(dbState.activeTable)}</strong>...</div>`;

    const res = await apiGet({
        api: 'db_browse',
        table: dbState.activeTable,
        page: b.page,
        perPage: b.perPage,
        sort: b.sort,
        dir: b.dir,
        filter: b.filter,
    });

    if (!res || !res.ok) {
        body.innerHTML = `<div class="ws-login-err">${esc(res?.error || 'Ошибка загрузки данных')}</div>`;
        return;
    }

    b.columns = res.columns || [];
    b.pkCols = res.pkCols || [];
    b.rows = res.rows || [];
    b.totalRows = res.totalRows || 0;
    b.pages = res.pages || 1;
    const colNames = b.columns.map(c => c.Field);

    body.innerHTML = `
        <div class="ws-db-toolbar">
            <div class="ws-db-toolbar-left">
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbBackToTables">← Таблицы</button>
                <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="dbInsertRowBtn">+ Вставить строку</button>
                <input type="text" id="dbBrowseFilter" class="ws-input ws-input-sm" style="width:200px;" placeholder="Фильтр по строкам..." value="${esc(b.filter)}">
            </div>
            <div class="ws-db-toolbar-right" style="font-size:0.79rem;color:var(--text-muted);">
                <span>Стр. <strong>${b.page}</strong> из <strong>${b.pages}</strong> (всего: ${b.totalRows})</span>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbPrevPage" ${b.page <= 1 ? 'disabled' : ''}>←</button>
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbNextPage" ${b.page >= b.pages ? 'disabled' : ''}>→</button>
            </div>
        </div>
        <div style="font-size:0.75rem;color:var(--text-muted);">Подсказка: двойной клик по ячейке — быстрое редактирование (Enter — сохранить, Esc — отмена).</div>

        <div class="ws-db-table-wrap">
            <table class="ws-db-table">
                <thead>
                    <tr>
                        <th style="width:92px;">Действия</th>
                        ${colNames.map(cn => {
                            const arrow = b.sort === cn ? (b.dir === 'ASC' ? ' ↑' : ' ↓') : '';
                            return `<th class="is-sortable" data-sort-col="${esc(cn)}">${esc(cn)}${arrow}</th>`;
                        }).join('')}
                    </tr>
                </thead>
                <tbody>
                    ${b.rows.map((row, rIdx) => `
                        <tr data-row-idx="${rIdx}">
                            <td>
                                <div class="ws-db-row-acts">
                                    <button type="button" class="ws-db-act-btn" data-edit-row="${rIdx}">Правка</button>
                                    <button type="button" class="ws-db-act-btn is-danger" data-del-row="${rIdx}">×</button>
                                </div>
                            </td>
                            ${colNames.map(cn => {
                                const val = row[cn];
                                const isNull = val === null;
                                const disp = isNull ? 'NULL' : String(val);
                                return `<td class="ws-db-cell ${isNull ? 'is-null' : ''}" data-cell-row="${rIdx}" data-cell-col="${esc(cn)}" data-tip="${esc(disp)}">${esc(disp)}</td>`;
                            }).join('')}
                        </tr>
                    `).join('') || `<tr><td colspan="${colNames.length + 1}" style="text-align:center;color:var(--text-muted);padding:18px;">Записей не найдено</td></tr>`}
                </tbody>
            </table>
        </div>
    `;

    bindBrowseTabEvents(body, b, colNames);
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 7 из 11)
// Описание: События обзора строк, инлайн-правка ячеек и структура полей таблицы
// =========================================================================

function bindBrowseTabEvents(body, b, colNames) {
    document.getElementById('dbBackToTables').onclick = () => { dbState.subTab = 'structure'; renderMainMysqlView(); };
    document.getElementById('dbInsertRowBtn').onclick = () => openInsertRowModal(dbState.activeTable);
    document.getElementById('dbPrevPage').onclick = () => { if (b.page > 1) { b.page--; renderBrowseTab(body); } };
    document.getElementById('dbNextPage').onclick = () => { if (b.page < b.pages) { b.page++; renderBrowseTab(body); } };

    const flt = document.getElementById('dbBrowseFilter');
    flt.onkeydown = (e) => {
        if (e.key === 'Enter') {
            b.filter = flt.value;
            b.page = 1;
            renderBrowseTab(body);
        }
    };

    body.querySelectorAll('[data-sort-col]').forEach(th => {
        th.onclick = () => {
            const col = th.dataset.sortCol;
            if (b.sort === col) b.dir = b.dir === 'ASC' ? 'DESC' : 'ASC';
            else { b.sort = col; b.dir = 'ASC'; }
            renderBrowseTab(body);
        };
    });

    const buildRowWhere = (row) => {
        const w = {};
        const keys = b.pkCols.length ? b.pkCols : colNames;
        keys.forEach(k => { w[k] = row[k]; });
        return w;
    };

    // Двойной клик по ячейке — инлайн-редактирование
    body.querySelectorAll('[data-cell-row]').forEach(td => {
        td.ondblclick = () => {
            if (td.querySelector('input')) return;
            const rIdx = Number(td.dataset.cellRow);
            const col = td.dataset.cellCol;
            const row = b.rows[rIdx];
            if (!row) return;
            const oldVal = row[col];

            if (typeof oldVal === 'string' && /^\[BLOB \d+ Б\]$/.test(oldVal)) {
                toast('Бинарное поле (BLOB) нельзя редактировать как текст', 'err');
                return;
            }

            const inp = document.createElement('input');
            inp.className = 'ws-db-inline-input';
            inp.value = oldVal === null ? '' : String(oldVal);
            td.innerHTML = '';
            td.appendChild(inp);
            inp.focus();
            inp.select();

            let isSaving = false;
            const cancel = () => {
                if (!isSaving) renderBrowseTab(body);
            };
            inp.onkeydown = async (e) => {
                if (e.key === 'Escape') { cancel(); return; }
                if (e.key === 'Enter') {
                    e.preventDefault();
                    isSaving = true;
                    inp.disabled = true;
                    const resUpd = await apiPost('db_row_save', {
                        table: dbState.activeTable,
                        mode: 'update',
                        values: JSON.stringify({ [col]: inp.value }),
                        where: JSON.stringify(buildRowWhere(row)),
                    });
                    if (resUpd && resUpd.ok) {
                        toast('Ячейка обновлена', 'ok');
                        renderBrowseTab(body);
                    } else {
                        isSaving = false;
                        toast(resUpd?.error || 'Ошибка обновления', 'err');
                        cancel();
                    }
                }
            };
            inp.onblur = cancel;
        };
    });

    body.querySelectorAll('[data-edit-row]').forEach(btn => {
        btn.onclick = () => {
            const row = b.rows[Number(btn.dataset.editRow)];
            if (row) openEditRowModal(dbState.activeTable, b.columns, row, buildRowWhere(row));
        };
    });

    body.querySelectorAll('[data-del-row]').forEach(btn => {
        btn.onclick = async () => {
            const row = b.rows[Number(btn.dataset.delRow)];
            if (!row) return;
            const ok = await showConfirm('Удалить строку', 'Удалить выбранную запись из таблицы?', 'Удалить', true);
            if (!ok) return;
            const resDel = await apiPost('db_row_delete', {
                table: dbState.activeTable,
                where: JSON.stringify(buildRowWhere(row)),
            });
            if (resDel && resDel.ok) {
                toast('Строка удалена', 'ok');
                renderBrowseTab(body);
                loadTablesAndRender(true);
            } else {
                toast(resDel?.error || 'Ошибка удаления', 'err');
            }
        };
    });
}

async function openTableStructure(table) {
    dbState.activeTable = table;
    dbState.subTab = 'tbl_struct';
    renderSidebarTables();
    renderMainMysqlView();
}

async function renderTableStructureTab(body) {
    body.innerHTML = `<div style="color:var(--text-muted);">Загрузка структуры <strong>${esc(dbState.activeTable)}</strong>...</div>`;
    const res = await apiGet({ api: 'db_structure', table: dbState.activeTable });
    if (!res || !res.ok) {
        body.innerHTML = `<div class="ws-login-err">${esc(res?.error || 'Ошибка')}</div>`;
        return;
    }

    body.innerHTML = `
        <div class="ws-db-toolbar">
            <div class="ws-db-toolbar-left">
                <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="dbStructBack">← Таблицы</button>
                <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="dbStructBrowse">Обзор данных</button>
            </div>
        </div>
        <div class="ws-db-table-wrap">
            <table class="ws-db-table">
                <thead>
                    <tr><th>Поле</th><th>Тип</th><th>Сравнение</th><th>Null</th><th>Ключ</th><th>По умолчанию</th><th>Дополнительно</th></tr>
                </thead>
                <tbody>
                    ${(res.columns || []).map(c => `
                        <tr>
                            <td class="ws-db-mono" style="color:var(--neon-cyan);font-weight:600;">${esc(c.Field)}</td>
                            <td class="ws-db-mono">${esc(c.Type)}</td>
                            <td class="ws-db-mono">${esc(c.Collation || '-')}</td>
                            <td>${esc(c.Null)}</td>
                            <td>${c.Key ? `<span class="ws-er-key">${esc(c.Key)}</span>` : '-'}</td>
                            <td class="ws-db-mono">${c.Default === null ? 'NULL' : esc(c.Default)}</td>
                            <td class="ws-db-mono">${esc(c.Extra || '-')}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
        <div class="ws-db-card">
            <h4>SQL-определение таблицы (SHOW CREATE TABLE)</h4>
            <pre class="ws-db-mono" style="white-space:pre-wrap;color:var(--text-muted);line-height:1.45;">${esc(res.createSql || '')}</pre>
        </div>
    `;

    document.getElementById('dbStructBack').onclick = () => { dbState.subTab = 'structure'; renderMainMysqlView(); };
    document.getElementById('dbStructBrowse').onclick = () => openTableBrowse(dbState.activeTable);
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 8 из 11)
// Описание: Модальные окна вставки/редактирования строки и создания таблицы
// =========================================================================

async function openInsertRowModal(table) {
    const res = await apiGet({ api: 'db_structure', table });
    if (!res || !res.ok) {
        toast(res?.error || 'Не удалось получить поля таблицы', 'err');
        return;
    }
    openEditRowModal(table, res.columns || [], null, null);
}

function openEditRowModal(table, columns, rowObj, whereObj) {
    const isInsert = rowObj === null;
    const fieldsHtml = columns.map(c => {
        const name = c.Field;
        const val = isInsert ? (c.Default ?? '') : (rowObj[name] ?? '');
        const isNull = !isInsert && rowObj[name] === null;
        const isBlobPlaceholder = !isInsert && typeof val === 'string' && /^\[BLOB \d+ Б\]$/.test(val) && /blob|binary/i.test(c.Type || '');
        const isLong = /text|json|blob/i.test(c.Type || '');
        const isDisabled = isNull || isBlobPlaceholder;

        return `
            <div class="ws-db-field">
                <div style="display:flex;justify-content:space-between;align-items:center;">
                    <label><strong>${esc(name)}</strong> <span style="opacity:0.7;">(${esc(c.Type)})</span></label>
                    ${c.Null === 'YES' ? `<label style="font-size:0.74rem;"><input type="checkbox" data-null-for="${esc(name)}" ${isNull ? 'checked' : ''}> NULL</label>` : ''}
                </div>
                ${isLong
                    ? `<textarea class="ws-input ws-db-mono" rows="3" data-row-field="${esc(name)}" ${isBlobPlaceholder ? 'data-blob-locked="1"' : ''} ${isDisabled ? 'disabled' : ''}>${esc(val)}</textarea>`
                    : `<input type="text" class="ws-input ws-db-mono" data-row-field="${esc(name)}" ${isBlobPlaceholder ? 'data-blob-locked="1"' : ''} placeholder="${c.Extra?.includes('auto_increment') && isInsert ? 'AUTO_INCREMENT' : ''}" value="${esc(val)}" ${isDisabled ? 'disabled' : ''}>`
                }
            </div>
        `;
    }).join('');

    openModal(isInsert ? `Вставить строку: ${table}` : `Редактировать строку: ${table}`, `
        <form id="wsDbRowForm">
            ${fieldsHtml}
            <div class="ws-modal-footer">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsDbRowCancel">Отмена</button>
                <button type="submit" class="ws-btn ws-btn-primary">${isInsert ? 'Добавить запись' : 'Сохранить изменения'}</button>
            </div>
        </form>
    `, 'wide');

    document.querySelectorAll('[data-null-for]').forEach(chk => {
        chk.onchange = () => {
            const inp = document.querySelector(`[data-row-field="${CSS.escape(chk.dataset.nullFor)}"]`);
            if (!inp) return;
            if (chk.checked) {
                inp.disabled = true;
            } else if (!inp.dataset.blobLocked) {
                inp.disabled = false;
            }
        };
    });

    document.getElementById('wsDbRowCancel').onclick = () => closeModal(null);
    document.getElementById('wsDbRowForm').onsubmit = async (e) => {
        e.preventDefault();
        const values = {};
        columns.forEach(c => {
            const name = c.Field;
            const nullChk = document.querySelector(`[data-null-for="${CSS.escape(name)}"]`);
            const inp = document.querySelector(`[data-row-field="${CSS.escape(name)}"]`);
            if (nullChk && nullChk.checked) {
                values[name] = null;
            } else if (inp && !inp.dataset.blobLocked) {
                if (isInsert && inp.value === '' && c.Extra?.includes('auto_increment')) return;
                values[name] = inp.value;
            }
        });

        const res = await apiPost('db_row_save', {
            table,
            mode: isInsert ? 'insert' : 'update',
            values: JSON.stringify(values),
            where: JSON.stringify(whereObj || {}),
        });
        if (!res || !res.ok) {
            toast(res?.error || 'Ошибка сохранения', 'err');
            return;
        }
        closeModal(true);
        toast(res.message || 'Сохранено', 'ok');
        await loadTablesAndRender(true);
        if (dbState.subTab === 'browse' && dbState.activeTable === table) {
            renderMainMysqlView();
        }
    };
}

function openCreateTableModal() {
    openModal('Создать новую таблицу', `
        <div class="ws-db-form-grid">
            <div class="ws-db-field" style="margin-bottom:0;">
                <label>Имя таблицы</label>
                <input type="text" id="newTblName" class="ws-input" placeholder="users" required>
            </div>
            <div class="ws-db-field" style="margin-bottom:0;">
                <label>Движок</label>
                <select id="newTblEngine" class="ws-input"><option value="InnoDB">InnoDB</option><option value="MyISAM">MyISAM</option></select>
            </div>
        </div>
        <div id="newTblCols" style="margin-top:12px;display:flex;flex-direction:column;gap:8px;"></div>
        <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="addColRowBtn" style="margin-top:8px;">+ Добавить колонку</button>
        <div class="ws-modal-footer">
            <button type="button" class="ws-btn ws-btn-ghost" id="newTblCancel">Отмена</button>
            <button type="button" class="ws-btn ws-btn-primary" id="newTblSubmit">Создать таблицу</button>
        </div>
    `, 'wide');

    const box = document.getElementById('newTblCols');
    const addRow = (def = {}) => {
        const row = document.createElement('div');
        row.style.cssText = 'display:grid;grid-template-columns:1.2fr 1fr 70px 95px auto auto auto;gap:6px;align-items:center;';
        row.innerHTML = `
            <input type="text" class="ws-input ws-input-sm col-name" placeholder="Имя поля" value="${esc(def.name || '')}">
            <select class="ws-input ws-input-sm col-type">
                ${['INT','BIGINT','TINYINT','VARCHAR','TEXT','DECIMAL','DATETIME','TIMESTAMP','JSON','BOOLEAN'].map(t => `<option ${def.type === t ? 'selected' : ''}>${t}</option>`).join('')}
            </select>
            <input type="text" class="ws-input ws-input-sm col-len" placeholder="Длина" value="${esc(def.len || '')}">
            <select class="ws-input ws-input-sm col-idx">
                <option value="">Без индекса</option>
                <option value="PRIMARY" ${def.idx === 'PRIMARY' ? 'selected' : ''}>PRIMARY</option>
                <option value="UNIQUE">UNIQUE</option>
                <option value="INDEX">INDEX</option>
            </select>
            <label style="font-size:0.74rem;white-space:nowrap;"><input type="checkbox" class="col-null"> NULL</label>
            <label style="font-size:0.74rem;white-space:nowrap;"><input type="checkbox" class="col-ai" ${def.ai ? 'checked' : ''}> A_I</label>
            <button type="button" class="ws-icon-btn col-del">×</button>
        `;
        row.querySelector('.col-del').onclick = () => row.remove();
        box.appendChild(row);
    };

    addRow({ name: 'id', type: 'INT', len: '11', idx: 'PRIMARY', ai: true });
    addRow({ name: 'title', type: 'VARCHAR', len: '255' });

    document.getElementById('addColRowBtn').onclick = () => addRow();
    document.getElementById('newTblCancel').onclick = () => closeModal(null);
    document.getElementById('newTblSubmit').onclick = async () => {
        const name = document.getElementById('newTblName').value.trim();
        const engine = document.getElementById('newTblEngine').value;
        const columns = Array.from(box.children).map(r => ({
            name: r.querySelector('.col-name').value.trim(),
            type: r.querySelector('.col-type').value,
            length: r.querySelector('.col-len').value.trim(),
            index: r.querySelector('.col-idx').value,
            nullable: r.querySelector('.col-null').checked,
            ai: r.querySelector('.col-ai').checked,
        })).filter(c => c.name !== '');

        const res = await apiPost('db_create_table', { name, engine, columns: JSON.stringify(columns) });
        if (!res || !res.ok) {
            toast(res?.error || 'Ошибка создания таблицы', 'err');
            return;
        }
        closeModal(true);
        toast(res.message, 'ok');
        await loadTablesAndRender(true);
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 9 из 11)
// Описание: Вкладка SQL-консоль (CodeMirror, шаблоны, защита опасных запросов)
// =========================================================================

function renderSqlTab(body) {
    const firstTbl = dbState.tables.length > 0 ? dbState.tables[0].name : 'table_name';
    const sampleTbl = dbState.activeTable || firstTbl;
    if (dbState.sqlText === 'SELECT * FROM ') {
        dbState.sqlText = `SELECT * FROM \`${sampleTbl}\` LIMIT 50;`;
    }

    body.innerHTML = `
        <div class="ws-sql-templates">
            <span style="font-size:0.78rem;color:var(--text-muted);">Шаблоны:</span>
            <button type="button" class="ws-db-act-btn" data-sql-tpl="SELECT * FROM \`${esc(sampleTbl)}\` LIMIT 50;">SELECT</button>
            <button type="button" class="ws-db-act-btn" data-sql-tpl="UPDATE \`${esc(sampleTbl)}\` SET col = 'val' WHERE id = 1;">UPDATE</button>
            <button type="button" class="ws-db-act-btn" data-sql-tpl="DELETE FROM \`${esc(sampleTbl)}\` WHERE id = 1;">DELETE</button>
            <button type="button" class="ws-db-act-btn" data-sql-tpl="SHOW TABLES;">SHOW TABLES</button>
        </div>
        <div class="ws-sql-editor-box"><textarea id="wsSqlTextarea">${esc(dbState.sqlText)}</textarea></div>
        <div class="ws-db-toolbar">
            <button type="button" class="ws-btn ws-btn-primary" id="wsRunSqlBtn">Выполнить запрос (Ctrl+Enter)</button>
            <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="wsClearSqlBtn">Очистить</button>
        </div>
        <div id="wsSqlOutput" style="display:flex;flex-direction:column;gap:12px;"></div>
    `;

    const ta = document.getElementById('wsSqlTextarea');
    const cm = window.CodeMirror ? CodeMirror.fromTextArea(ta, {
        mode: 'text/x-sql',
        theme: 'material-darker',
        lineNumbers: true,
        matchBrackets: true,
    }) : null;

    if (cm) {
        cm.on('change', () => { dbState.sqlText = cm.getValue(); });
        cm.setOption('extraKeys', { 'Ctrl-Enter': () => runSqlQuery() });
        setTimeout(() => cm.refresh(), 20);
    } else {
        ta.oninput = () => { dbState.sqlText = ta.value; };
    }

    body.querySelectorAll('[data-sql-tpl]').forEach(btn => {
        btn.onclick = () => {
            dbState.sqlText = btn.dataset.sqlTpl;
            if (cm) cm.setValue(dbState.sqlText);
            else ta.value = dbState.sqlText;
        };
    });

    document.getElementById('wsClearSqlBtn').onclick = () => {
        dbState.sqlText = '';
        if (cm) cm.setValue('');
        else ta.value = '';
    };

    const runSqlQuery = async () => {
        const sql = (cm ? cm.getValue() : ta.value).trim();
        if (!sql) { toast('Введите SQL-запрос', 'err'); return; }

        const dangerRx = /\b(DROP|TRUNCATE)\b|\b(DELETE\s+FROM|UPDATE)\b(?![\s\S]*\bWHERE\b)/i;
        if (dangerRx.test(sql)) {
            const ok = await showConfirm(
                'Потенциально опасный SQL-запрос',
                'Запрос содержит DROP / TRUNCATE или DELETE / UPDATE без условия WHERE. Выполнить?',
                'Выполнить запрос',
                true
            );
            if (!ok) return;
        }

        const outBox = document.getElementById('wsSqlOutput');
        outBox.innerHTML = `<div style="color:var(--text-muted);">Выполнение запроса...</div>`;

        const res = await apiPost('db_sql', { sql });
        if (!res || !res.ok) {
            outBox.innerHTML = `<div class="ws-login-err">${esc(res?.error || 'Ошибка SQL')}</div>`;
            return;
        }

        outBox.innerHTML = (res.results || []).map(r => {
            if (r.type === 'exec') {
                return `<div class="ws-db-card" style="border-color:rgba(16,185,129,0.4);">
                    <strong style="color:var(--success);">Запрос выполнен (${r.timeMs} мс)</strong> • Затронуто строк: <strong>${r.affected}</strong>
                </div>`;
            }
            return `
                <div class="ws-db-card">
                    <div style="font-size:0.8rem;color:var(--text-muted);margin-bottom:8px;">
                        Найдено строк: <strong style="color:var(--text-main);">${r.total}</strong> • Время: ${r.timeMs} мс
                    </div>
                    <div class="ws-db-table-wrap">
                        <table class="ws-db-table">
                            <thead><tr>${r.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
                            <tbody>
                                ${r.rows.map(row => `<tr>${r.columns.map(c => `<td class="ws-db-cell">${row[c] === null ? '<span class="is-null">NULL</span>' : esc(row[c])}</td>`).join('')}</tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `;
        }).join('');

        await loadTablesAndRender(true);
    };

    document.getElementById('wsRunSqlBtn').onclick = runSqlQuery;
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 10 из 11)
// Описание: Вкладки «Поиск» по всей БД и «Экспорт» SQL-дампа (POST + CSRF)
// =========================================================================

function renderSearchTab(body) {
    body.innerHTML = `
        <div class="ws-db-card">
            <h4>Поиск значений в базе данных</h4>
            <div class="ws-db-grid-2">
                <div class="ws-db-field">
                    <label>Искомое значение или подстрока</label>
                    <input type="text" id="dbSearchVal" class="ws-input" placeholder="Введите текст или число...">
                </div>
                <div class="ws-db-field">
                    <label>Тип поиска</label>
                    <select id="dbSearchMode" class="ws-input">
                        <option value="like">Содержит (%LIKE%)</option>
                        <option value="exact">Точное совпадение (=)</option>
                        <option value="regex">Регулярное выражение (REGEXP)</option>
                    </select>
                </div>
            </div>
            <div class="ws-db-field">
                <label>Где искать (оставьте все или выберите нужные таблицы)</label>
                <div style="display:flex;flex-wrap:wrap;gap:8px;max-height:110px;overflow-y:auto;padding:6px;background:var(--bg-main);border:1px solid var(--border);border-radius:8px;">
                    ${dbState.tables.map(t => `
                        <label style="font-size:0.78rem;display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                            <input type="checkbox" class="db-srch-tbl" value="${esc(t.name)}" ${!dbState.activeTable || dbState.activeTable === t.name ? 'checked' : ''}>
                            ${esc(t.name)}
                        </label>
                    `).join('')}
                </div>
            </div>
            <button type="button" class="ws-btn ws-btn-primary" id="dbRunSearchBtn">Найти в БД</button>
        </div>
        <div id="dbSearchResults" style="display:flex;flex-direction:column;gap:12px;"></div>
    `;

    document.getElementById('dbRunSearchBtn').onclick = async () => {
        const query = document.getElementById('dbSearchVal').value.trim();
        const mode = document.getElementById('dbSearchMode').value;
        const tables = Array.from(document.querySelectorAll('.db-srch-tbl:checked')).map(c => c.value);
        if (!query) { toast('Введите строку поиска', 'err'); return; }

        const resBox = document.getElementById('dbSearchResults');
        resBox.innerHTML = `<div style="color:var(--text-muted);">Поиск по таблицам...</div>`;

        const res = await apiPost('db_search', { query, mode, tables: JSON.stringify(tables) });
        if (!res || !res.ok) {
            resBox.innerHTML = `<div class="ws-login-err">${esc(res?.error || 'Ошибка поиска')}</div>`;
            return;
        }

        if (!res.hits || !res.hits.length) {
            resBox.innerHTML = `<div class="ws-db-card" style="color:var(--text-muted);">Совпадений не найдено.</div>`;
            return;
        }

        resBox.innerHTML = `
            <div style="font-size:0.82rem;color:var(--neon-cyan);">Всего совпадений: <strong>${res.totalMatches}</strong></div>
            ${res.hits.map(h => `
                <div class="ws-db-card">
                    <div class="ws-db-toolbar" style="margin-bottom:8px;">
                        <strong>${esc(h.table)}</strong>
                        <span style="font-size:0.78rem;color:var(--text-muted);">Найдено строк: ${h.count}</span>
                    </div>
                    <div class="ws-db-table-wrap">
                        <table class="ws-db-table">
                            <thead><tr>${h.columns.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead>
                            <tbody>
                                ${h.rows.map(r => `<tr>${h.columns.map(c => `<td class="ws-db-cell">${r[c] === null ? '<span class="is-null">NULL</span>' : esc(r[c])}</td>`).join('')}</tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                </div>
            `).join('')}
        `;
    };
}

function renderExportTab(body) {
    const preSel = dbState.selectedTables;
    body.innerHTML = `
        <div class="ws-db-card">
            <h4>Экспорт дампа базы данных (${esc(dbState.info.dbname)})</h4>
            <div class="ws-db-field">
                <label>Выберите таблицы для экспорта</label>
                <div style="display:flex;gap:8px;margin-bottom:6px;">
                    <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="expSelAll">Выделить все</button>
                    <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="expSelNone">Снять выделение</button>
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;max-height:150px;overflow-y:auto;padding:8px;background:var(--bg-main);border:1px solid var(--border);border-radius:8px;">
                    ${dbState.tables.map(t => `
                        <label style="font-size:0.79rem;display:inline-flex;align-items:center;gap:4px;cursor:pointer;">
                            <input type="checkbox" class="db-exp-tbl" value="${esc(t.name)}" ${preSel.size === 0 || preSel.has(t.name) ? 'checked' : ''}>
                            ${esc(t.name)}
                        </label>
                    `).join('')}
                </div>
            </div>
            <label class="ws-check"><input type="checkbox" id="expWithDrop" checked> Добавить DROP TABLE IF EXISTS</label>
            <label class="ws-check"><input type="checkbox" id="expWithData" checked> Экспортировать данные (INSERT INTO)</label>
            <label class="ws-check"><input type="checkbox" id="expGzip"> Сжать в архив .sql.gz</label>
            <button type="button" class="ws-btn ws-btn-primary" id="dbRunExportBtn">Скачать SQL-дамп</button>
        </div>
    `;

    document.getElementById('expSelAll').onclick = () => body.querySelectorAll('.db-exp-tbl').forEach(c => { c.checked = true; });
    document.getElementById('expSelNone').onclick = () => body.querySelectorAll('.db-exp-tbl').forEach(c => { c.checked = false; });

    document.getElementById('dbRunExportBtn').onclick = async () => {
        const tbls = Array.from(body.querySelectorAll('.db-exp-tbl:checked')).map(c => c.value);
        if (!tbls.length) { toast('Выберите хотя бы одну таблицу', 'err'); return; }

        const btn = document.getElementById('dbRunExportBtn');
        btn.disabled = true;
        btn.textContent = 'Формирование дампа...';

        try {
            const fd = new FormData();
            fd.append('tables', tbls.join(','));
            fd.append('drop', document.getElementById('expWithDrop').checked ? '1' : '0');
            fd.append('data', document.getElementById('expWithData').checked ? '1' : '0');
            fd.append('gzip', document.getElementById('expGzip').checked ? '1' : '0');

            const resp = await fetch('?api=db_export', {
                method: 'POST',
                headers: { 'X-CSRF-Token': CSRF },
                cache: 'no-store',
                body: fd,
            });

            const cType = resp.headers.get('Content-Type') || '';
            if (!resp.ok || cType.includes('application/json')) {
                const errData = await resp.json().catch(() => ({}));
                toast(errData.error || 'Ошибка формирования SQL-дампа', 'err');
                return;
            }

            const disp = resp.headers.get('Content-Disposition') || '';
            const match = disp.match(/filename="?([^"]+)"?/i);
            const isGz = document.getElementById('expGzip').checked;
            const fileName = match ? match[1] : `${dbState.info.dbname}_dump.sql${isGz ? '.gz' : ''}`;

            const blob = await resp.blob();
            const blobUrl = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = blobUrl;
            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(blobUrl), 1500);
            toast(`Дамп ${fileName} скачан`, 'ok');
        } catch (e) {
            toast('Ошибка сети при экспорте дампа', 'err');
        } finally {
            btn.disabled = false;
            btn.textContent = 'Скачать SQL-дамп';
        }
    };
}
// =========================================================================
// Файл: /_workspace/_resources/_js/mysql.js (Часть 11 из 11)
// Описание: Вкладки «Импорт» (.sql/.gz/.zip) и «Дизайнер» (ER-схема БД)
// =========================================================================

function renderImportTab(body) {
    body.innerHTML = `
        <div class="ws-db-grid-2">
            <div class="ws-db-card">
                <h4>Импорт SQL-файла с компьютера</h4>
                <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:12px;">Поддерживаются форматы <code>.sql</code>, <code>.sql.gz</code> и <code>.zip</code>.</p>
                <input type="file" id="dbImportFileInp" class="ws-input" accept=".sql,.gz,.zip">
                <button type="button" class="ws-btn ws-btn-primary" id="dbRunFileImportBtn" style="margin-top:12px;">Загрузить и выполнить</button>
            </div>
            <div class="ws-db-card">
                <h4>Импорт дампа из папки проекта</h4>
                <p style="font-size:0.8rem;color:var(--text-muted);margin-bottom:12px;">Укажите относительный путь к <code>.sql</code> или <code>.sql.gz</code> файлу внутри проекта.</p>
                <input type="text" id="dbImportProjInp" class="ws-input" placeholder="dump.sql или backups/db.sql.gz">
                <button type="button" class="ws-btn ws-btn-primary" id="dbRunProjImportBtn" style="margin-top:12px;">Выполнить из проекта</button>
            </div>
        </div>
    `;

    document.getElementById('dbRunFileImportBtn').onclick = async () => {
        const inp = document.getElementById('dbImportFileInp');
        const fileObj = inp.files ? inp.files.item(0) : null;
        if (!fileObj) { toast('Выберите SQL-файл', 'err'); return; }
        const btn = document.getElementById('dbRunFileImportBtn');
        btn.disabled = true;
        btn.textContent = 'Импорт...';

        const fd = new FormData();
        fd.append('sql_file', fileObj);
        const raw = await fetch('?api=db_import', {
            method: 'POST',
            headers: { 'X-CSRF-Token': CSRF },
            body: fd,
        });
        const res = await raw.json();
        btn.disabled = false;
        btn.textContent = 'Загрузить и выполнить';

        if (!res || !res.ok) {
            await showAlert('Ошибка импорта SQL', res?.error || 'Не удалось выполнить дамп', true);
            return;
        }
        toast(res.message, 'ok', 5000);
        await loadTablesAndRender(true);
    };

    document.getElementById('dbRunProjImportBtn').onclick = async () => {
        const path = document.getElementById('dbImportProjInp').value.trim();
        if (!path) { toast('Укажите путь к файлу в проекте', 'err'); return; }
        const res = await apiPost('db_import', { projectFile: path });
        if (!res || !res.ok) {
            await showAlert('Ошибка импорта SQL', res?.error || 'Не удалось выполнить дамп', true);
            return;
        }
        toast(res.message, 'ok', 5000);
        await loadTablesAndRender(true);
    };
}

async function renderDesignerTab(body) {
    body.innerHTML = `<div style="color:var(--text-muted);">Построение ER-схемы базы данных...</div>`;
    const res = await apiGet({ api: 'db_designer' });
    if (!res || !res.ok) {
        body.innerHTML = `<div class="ws-login-err">${esc(res?.error || 'Ошибка')}</div>`;
        return;
    }

    const nodes = res.nodes || [];
    const rels = res.relations || [];

    body.innerHTML = `
        <div class="ws-db-toolbar">
            <span style="font-size:0.81rem;color:var(--text-muted);">
                Таблиц на схеме: <strong>${nodes.length}</strong> • Внешних ключей (FOREIGN KEY): <strong>${rels.length}</strong>
            </span>
        </div>
        ${rels.length ? `
            <div class="ws-db-card" style="padding:10px 14px;">
                <div style="font-size:0.78rem;color:var(--neon-cyan);margin-bottom:4px;font-weight:600;">Связи между таблицами:</div>
                <div style="display:flex;flex-wrap:wrap;gap:8px;font-family:'JetBrains Mono',monospace;font-size:0.75rem;">
                    ${rels.map(r => `<span style="background:var(--bg-bar);padding:3px 8px;border-radius:6px;border:1px solid var(--border);">${esc(r.TABLE_NAME)}.${esc(r.COLUMN_NAME)} → ${esc(r.REFERENCED_TABLE_NAME)}.${esc(r.REFERENCED_COLUMN_NAME)}</span>`).join('')}
                </div>
            </div>
        ` : ''}
        <div class="ws-designer-stage">
            <div class="ws-designer-nodes">
                ${nodes.map(n => `
                    <div class="ws-er-node">
                        <div class="ws-er-head" data-er-open="${esc(n.name)}">${esc(n.name)}</div>
                        <div>
                            ${(n.columns || []).map(c => `
                                <div class="ws-er-col">
                                    <span>${c.key ? `<span class="ws-er-key">${esc(c.key)}</span> ` : ''}${esc(c.name)}</span>
                                    <span class="ws-er-type">${esc(c.type)}</span>
                                </div>
                            `).join('')}
                        </div>
                    </div>
                `).join('')}
            </div>
        </div>
    `;

    body.querySelectorAll('[data-er-open]').forEach(el => {
        el.onclick = () => openTableBrowse(el.dataset.erOpen);
    });
}
