<?php
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 1 из 6)
// Описание: Подключение к MySQL (PDO), хранение профиля и автопоиск конфигов
// =========================================================================

if (!defined('WS_ENTRY')) {
    http_response_code(403);
    exit('Direct access forbidden');
}

define('DB_CONFIG_FILE', JSON_DIR . DIRECTORY_SEPARATOR . 'db_config.php');
define('DB_LEGACY_CONFIG_FILE', JSON_DIR . DIRECTORY_SEPARATOR . 'db_config.json');

function ws_db_load_config()
{
    $raw = false;
    $needMigrate = false;

    if (is_file(DB_CONFIG_FILE) && !is_link(DB_CONFIG_FILE)) {
        $raw = @file_get_contents(DB_CONFIG_FILE);
        $guard = "<?php exit; ?>\n";
        if ($raw !== false && strncmp($raw, $guard, strlen($guard)) === 0) {
            $raw = substr($raw, strlen($guard));
        }
    } elseif (is_file(DB_LEGACY_CONFIG_FILE) && !is_link(DB_LEGACY_CONFIG_FILE)) {
        $raw = @file_get_contents(DB_LEGACY_CONFIG_FILE);
        $needMigrate = true;
    }

    if ($raw === false || $raw === '') {
        return null;
    }

    $cfg = @json_decode($raw, true);
    if (!is_array($cfg) || empty($cfg['dbname']) || empty($cfg['user'])) {
        return null;
    }

    $normalized = [
        'host'     => isset($cfg['host']) && $cfg['host'] !== '' ? (string)$cfg['host'] : 'localhost',
        'port'     => isset($cfg['port']) && (int)$cfg['port'] > 0 ? (int)$cfg['port'] : 3306,
        'dbname'   => (string)$cfg['dbname'],
        'user'     => (string)$cfg['user'],
        'password' => isset($cfg['password']) ? (string)$cfg['password'] : '',
        'charset'  => isset($cfg['charset']) && $cfg['charset'] !== '' ? (string)$cfg['charset'] : 'utf8mb4',
    ];

    if ($needMigrate && ws_db_save_config($normalized)) {
        @unlink(DB_LEGACY_CONFIG_FILE);
    }

    return $normalized;
}

function ws_db_save_config($cfg)
{
    $data = [
        'host'     => trim((string)($cfg['host'] ?? 'localhost')) ?: 'localhost',
        'port'     => (int)($cfg['port'] ?? 3306) ?: 3306,
        'dbname'   => trim((string)($cfg['dbname'] ?? '')),
        'user'     => trim((string)($cfg['user'] ?? '')),
        'password' => (string)($cfg['password'] ?? ''),
        'charset'  => 'utf8mb4',
    ];
    $payload = "<?php exit; ?>\n" . json_encode($data, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT);
    $ok = @file_put_contents(DB_CONFIG_FILE, $payload, LOCK_EX) !== false;
    if ($ok) {
        @chmod(DB_CONFIG_FILE, 0600);
        if (is_file(DB_LEGACY_CONFIG_FILE)) {
            @unlink(DB_LEGACY_CONFIG_FILE);
        }
    }
    return $ok;
}

function ws_db_connect_pdo($cfg = null)
{
    if (!class_exists('PDO') || !in_array('mysql', PDO::getAvailableDrivers(), true)) {
        return [null, 'Драйвер PHP PDO MySQL не установлен на сервере.'];
    }
    if ($cfg === null) {
        $cfg = ws_db_load_config();
    }
    if (!$cfg) {
        return [null, 'NO_CONFIG'];
    }
    $dsn = sprintf(
        'mysql:host=%s;port=%d;dbname=%s;charset=%s',
        $cfg['host'],
        (int)$cfg['port'],
        $cfg['dbname'],
        $cfg['charset'] ?? 'utf8mb4'
    );
    $options = [
        PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES   => false,
        PDO::ATTR_TIMEOUT            => 6,
    ];
    if (defined('PDO::MYSQL_ATTR_LOCAL_INFILE')) {
        $options[PDO::MYSQL_ATTR_LOCAL_INFILE] = false;
    }

    try {
        $pdo = new PDO($dsn, $cfg['user'], $cfg['password'], $options);
        return [$pdo, null];
    } catch (Throwable $e) {
        return [null, 'Ошибка подключения к MySQL: ' . $e->getMessage()];
    }
}

function ws_db_ident($name)
{
    $name = (string)$name;
    if ($name === '' || strpos($name, "\0") !== false) {
        return null;
    }
    return '`' . str_replace('`', '``', $name) . '`';
}

function ws_db_detect_project_configs()
{
    $found = [];
    $candidates = [
        '.env',
        'wp-config.php',
        'config.php',
        'db.php',
        'database.php',
        'configuration.php',
        'config/database.php',
        'config/db.php',
        'includes/config.php',
        'inc/config.php',
        'app/config.php',
        'system/config.php',
    ];

    foreach ($candidates as $rel) {
        $abs = PROJECT_ROOT . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $rel);
        if (!is_file($abs) || is_link($abs) || ws_is_self_workspace($abs) || filesize($abs) > 512 * 1024) {
            continue;
        }
        $txt = @file_get_contents($abs);
        if ($txt === false || $txt === '') {
            continue;
        }

        // 1. Формат .env (DB_HOST, DB_DATABASE, DB_USERNAME, DB_PASSWORD)
        if (basename($rel) === '.env') {
            $env = [];
            foreach (explode("\n", $txt) as $line) {
                $line = trim($line);
                if ($line === '' || $line[0] === '#' || strpos($line, '=') === false) {
                    continue;
                }
                list($k, $v) = explode('=', $line, 2);
                $env[trim($k)] = trim(trim($v), "\"'");
            }
            if (!empty($env['DB_DATABASE']) || !empty($env['DB_NAME'])) {
                $found[] = [
                    'source'   => $rel,
                    'host'     => $env['DB_HOST'] ?? 'localhost',
                    'port'     => (int)($env['DB_PORT'] ?? 3306) ?: 3306,
                    'dbname'   => $env['DB_DATABASE'] ?? ($env['DB_NAME'] ?? ''),
                    'user'     => $env['DB_USERNAME'] ?? ($env['DB_USER'] ?? ''),
                    'password' => $env['DB_PASSWORD'] ?? ($env['DB_PASS'] ?? ''),
                ];
            }
            continue;
        }

        // 2. Формат define('DB_NAME', '...') (WordPress и аналоги)
        if (preg_match("/define\s*\(\s*['\"]DB_NAME['\"]\s*,\s*['\"]([^'\"]+)['\"]/i", $txt, $mDb)) {
            preg_match("/define\s*\(\s*['\"]DB_USER['\"]\s*,\s*['\"]([^'\"]*)['\"]/i", $txt, $mUser);
            preg_match("/define\s*\(\s*['\"]DB_PASSWORD['\"]\s*,\s*['\"]([^'\"]*)['\"]/i", $txt, $mPass);
            preg_match("/define\s*\(\s*['\"]DB_HOST['\"]\s*,\s*['\"]([^'\"]*)['\"]/i", $txt, $mHost);
            $hostRaw = $mHost[1] ?? 'localhost';
            $port = 3306;
            if (strpos($hostRaw, ':') !== false) {
                list($hostRaw, $pStr) = explode(':', $hostRaw, 2);
                if ((int)$pStr > 0) $port = (int)$pStr;
            }
            $found[] = [
                'source'   => $rel,
                'host'     => $hostRaw ?: 'localhost',
                'port'     => $port,
                'dbname'   => $mDb[1],
                'user'     => $mUser[1] ?? '',
                'password' => $mPass[1] ?? '',
            ];
            continue;
        }

        // 3. Общие PHP-конфиги ($db_name / 'dbname' / 'database')
        if (preg_match("/['\"](?:dbname|database|db_name)['\"]\s*=>\s*['\"]([^'\"]+)['\"]/i", $txt, $mDb)) {
            preg_match("/['\"](?:username|user|db_user)['\"]\s*=>\s*['\"]([^'\"]*)['\"]/i", $txt, $mUser);
            preg_match("/['\"](?:password|pass|db_pass|db_password)['\"]\s*=>\s*['\"]([^'\"]*)['\"]/i", $txt, $mPass);
            preg_match("/['\"](?:host|hostname|db_host)['\"]\s*=>\s*['\"]([^'\"]*)['\"]/i", $txt, $mHost);
            $found[] = [
                'source'   => $rel,
                'host'     => ($mHost[1] ?? '') ?: 'localhost',
                'port'     => 3306,
                'dbname'   => $mDb[1],
                'user'     => $mUser[1] ?? '',
                'password' => $mPass[1] ?? '',
            ];
        }
    }

    return $found;
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 2 из 6)
// Описание: Маршруты подключения, автопоиска конфига и сводки таблиц БД
// =========================================================================

if ($api === 'db_status') {
    $cfg = ws_db_load_config();
    if (!$cfg) {
        ws_json(['ok' => true, 'connected' => false, 'reason' => 'NO_CONFIG']);
    }
    list($pdo, $err) = ws_db_connect_pdo($cfg);
    if (!$pdo) {
        ws_json([
            'ok'        => true,
            'connected' => false,
            'reason'    => 'CONNECT_ERROR',
            'error'     => $err,
            'config'    => [
                'host'   => $cfg['host'],
                'port'   => $cfg['port'],
                'dbname' => $cfg['dbname'],
                'user'   => $cfg['user'],
            ],
        ]);
    }
    $ver = '';
    try {
        $ver = (string)$pdo->query('SELECT VERSION()')->fetchColumn();
    } catch (Throwable $e) {
    }
    ws_json([
        'ok'        => true,
        'connected' => true,
        'info'      => [
            'host'    => $cfg['host'],
            'port'    => $cfg['port'],
            'dbname'  => $cfg['dbname'],
            'user'    => $cfg['user'],
            'version' => $ver,
        ],
    ]);
}

if ($api === 'db_detect') {
    $configs = ws_db_detect_project_configs();
    ws_json(['ok' => true, 'configs' => $configs]);
}

if ($api === 'db_connect') {
    $cfg = [
        'host'     => trim((string)($_POST['host'] ?? 'localhost')) ?: 'localhost',
        'port'     => (int)($_POST['port'] ?? 3306) ?: 3306,
        'dbname'   => trim((string)($_POST['dbname'] ?? '')),
        'user'     => trim((string)($_POST['user'] ?? '')),
        'password' => (string)($_POST['password'] ?? ''),
        'charset'  => 'utf8mb4',
    ];
    if ($cfg['dbname'] === '' || $cfg['user'] === '') {
        ws_json(['ok' => false, 'error' => 'Укажите имя базы данных и пользователя.']);
    }
    list($pdo, $err) = ws_db_connect_pdo($cfg);
    if (!$pdo) {
        ws_json(['ok' => false, 'error' => $err]);
    }
    ws_db_save_config($cfg);
    $ver = (string)$pdo->query('SELECT VERSION()')->fetchColumn();
    ws_json([
        'ok'   => true,
        'info' => [
            'host'    => $cfg['host'],
            'port'    => $cfg['port'],
            'dbname'  => $cfg['dbname'],
            'user'    => $cfg['user'],
            'version' => $ver,
        ],
    ]);
}

if ($api === 'db_disconnect') {
    if (is_file(DB_CONFIG_FILE)) {
        @unlink(DB_CONFIG_FILE);
    }
    if (is_file(DB_LEGACY_CONFIG_FILE)) {
        @unlink(DB_LEGACY_CONFIG_FILE);
    }
    ws_json(['ok' => true]);
}

// Для всех остальных db_* методов требуется активное подключение
list($pdo, $dbErr) = ws_db_connect_pdo();
if (!$pdo) {
    ws_json(['ok' => false, 'needAuth' => true, 'error' => $dbErr === 'NO_CONFIG' ? 'База данных не подключена' : $dbErr]);
}
$dbCfg = ws_db_load_config();

if ($api === 'db_tables') {
    try {
        $stmt = $pdo->query('SHOW TABLE STATUS');
        $rawList = $stmt->fetchAll();
        $tables = [];
        $totalRows = 0;
        $totalBytes = 0;

        foreach ($rawList as $r) {
            $name = (string)($r['Name'] ?? '');
            if ($name === '') {
                continue;
            }
            $rows = (int)($r['Rows'] ?? 0);
            // Для InnoDB при малых таблицах получаем точный COUNT(*) если Rows == 0
            if ($rows === 0 && strtoupper((string)($r['Engine'] ?? '')) === 'INNODB') {
                $ident = ws_db_ident($name);
                if ($ident) {
                    try {
                        $rows = (int)$pdo->query("SELECT COUNT(*) FROM {$ident}")->fetchColumn();
                    } catch (Throwable $e) {
                    }
                }
            }
            $dataLen  = (int)($r['Data_length'] ?? 0);
            $idxLen   = (int)($r['Index_length'] ?? 0);
            $dataFree = (int)($r['Data_free'] ?? 0);
            $sizeBytes = $dataLen + $idxLen;

            $totalRows  += $rows;
            $totalBytes += $sizeBytes;

            $tables[] = [
                'name'       => $name,
                'rows'       => $rows,
                'engine'     => (string)($r['Engine'] ?? '-'),
                'collation'  => (string)($r['Collation'] ?? '-'),
                'sizeBytes'  => $sizeBytes,
                'sizeText'   => ws_format_size($sizeBytes),
                'freeBytes'  => $dataFree,
                'freeText'   => $dataFree > 0 ? ws_format_size($dataFree) : '-',
                'comment'    => (string)($r['Comment'] ?? ''),
                'autoInc'    => $r['Auto_increment'] ?? null,
            ];
        }

        ws_json([
            'ok'         => true,
            'tables'     => $tables,
            'totalRows'  => $totalRows,
            'totalSize'  => ws_format_size($totalBytes),
            'tablesCnt'  => count($tables),
        ]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка чтения списка таблиц: ' . $e->getMessage()]);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 3 из 6)
// Описание: Обзор строк таблицы (пагинация, сортировка, поиск), структура и DDL
// =========================================================================

if ($api === 'db_browse') {
    $table  = (string)($_GET['table'] ?? '');
    $ident  = ws_db_ident($table);
    if (!$ident) {
        ws_json(['ok' => false, 'error' => 'Некорректное имя таблицы']);
    }

    $page    = max(1, (int)($_GET['page'] ?? 1));
    $perPage = min(200, max(10, (int)($_GET['perPage'] ?? 50)));
    $sortCol = (string)($_GET['sort'] ?? '');
    $sortDir = strtoupper((string)($_GET['dir'] ?? 'ASC')) === 'DESC' ? 'DESC' : 'ASC';
    $filter  = trim((string)($_GET['filter'] ?? ''));

    try {
        $colsStmt = $pdo->query("SHOW FULL COLUMNS FROM {$ident}");
        $columns  = $colsStmt->fetchAll();
        $colNames = array_column($columns, 'Field');

        $pkCols = [];
        foreach ($columns as $c) {
            if (($c['Key'] ?? '') === 'PRI') {
                $pkCols[] = $c['Field'];
            }
        }

        $whereSql = '';
        $params   = [];
        if ($filter !== '' && !empty($colNames)) {
            $likes = [];
            foreach ($colNames as $idx => $cn) {
                $cIdent = ws_db_ident($cn);
                $pKey = ":flt_{$idx}";
                $likes[] = "CAST({$cIdent} AS CHAR) LIKE {$pKey}";
                $params[$pKey] = '%' . $filter . '%';
            }
            $whereSql = ' WHERE ' . implode(' OR ', $likes);
        }

        $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM {$ident}{$whereSql}");
        $cntStmt->execute($params);
        $totalRows = (int)$cntStmt->fetchColumn();

        $orderSql = '';
        if ($sortCol !== '' && in_array($sortCol, $colNames, true)) {
            $orderSql = ' ORDER BY ' . ws_db_ident($sortCol) . ' ' . $sortDir;
        } elseif (!empty($pkCols)) {
            $firstPk = reset($pkCols);
            $orderSql = ' ORDER BY ' . ws_db_ident($firstPk) . ' ASC';
        }

        $offset = ($page - 1) * $perPage;
        $dataStmt = $pdo->prepare("SELECT * FROM {$ident}{$whereSql}{$orderSql} LIMIT {$perPage} OFFSET {$offset}");
        $dataStmt->execute($params);
        $rows = $dataStmt->fetchAll();

        // Определяем бинарные значения для корректной передачи в JSON
        foreach ($rows as &$row) {
            foreach ($row as $k => $v) {
                if ($v !== null && !preg_match('//u', (string)$v)) {
                    $row[$k] = '[BLOB ' . strlen((string)$v) . ' Б]';
                }
            }
        }
        unset($row);

        ws_json([
            'ok'        => true,
            'table'     => $table,
            'columns'   => $columns,
            'pkCols'    => $pkCols,
            'rows'      => $rows,
            'totalRows' => $totalRows,
            'page'      => $page,
            'perPage'   => $perPage,
            'pages'     => max(1, (int)ceil($totalRows / $perPage)),
        ]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка чтения данных: ' . $e->getMessage()]);
    }
}

if ($api === 'db_structure') {
    $table = (string)($_GET['table'] ?? '');
    $ident = ws_db_ident($table);
    if (!$ident) {
        ws_json(['ok' => false, 'error' => 'Некорректное имя таблицы']);
    }
    try {
        $columns = $pdo->query("SHOW FULL COLUMNS FROM {$ident}")->fetchAll();
        $indexes = $pdo->query("SHOW INDEX FROM {$ident}")->fetchAll();
        $createRow = $pdo->query("SHOW CREATE TABLE {$ident}")->fetch();
        $createSql = '';
        if (is_array($createRow)) {
            $vals = array_values($createRow);
            $createSql = (string)(isset($vals[1]) ? $vals[1] : '');
        }
        ws_json([
            'ok'        => true,
            'table'     => $table,
            'columns'   => $columns,
            'indexes'   => $indexes,
            'createSql' => $createSql,
        ]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка чтения структуры: ' . $e->getMessage()]);
    }
}

if ($api === 'db_table_action') {
    $action = (string)($_POST['action'] ?? '');
    $rawTables = $_POST['tables'] ?? [];
    if (is_string($rawTables)) {
        $decoded = json_decode($rawTables, true);
        $tables = is_array($decoded) ? $decoded : [$rawTables];
    } else {
        $tables = is_array($rawTables) ? $rawTables : [];
    }

    if (empty($tables)) {
        ws_json(['ok' => false, 'error' => 'Не выбраны таблицы']);
    }

    $allowed = ['truncate', 'drop', 'optimize'];
    if (!in_array($action, $allowed, true)) {
        ws_json(['ok' => false, 'error' => 'Неизвестное действие над таблицей']);
    }

    try {
        $done = 0;
        foreach ($tables as $t) {
            $ident = ws_db_ident($t);
            if (!$ident) {
                continue;
            }
            if ($action === 'truncate') {
                $pdo->exec("TRUNCATE TABLE {$ident}");
            } elseif ($action === 'drop') {
                $pdo->exec("DROP TABLE {$ident}");
            } elseif ($action === 'optimize') {
                $pdo->exec("OPTIMIZE TABLE {$ident}");
            }
            $done++;
        }
        $labels = [
            'truncate' => 'Очищено таблиц',
            'drop'     => 'Удалено таблиц',
            'optimize' => 'Оптимизировано таблиц',
        ];
        ws_json(['ok' => true, 'message' => $labels[$action] . ': ' . $done]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка операции: ' . $e->getMessage()]);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 4 из 6)
// Описание: CRUD строк (вставка, инлайн/полное обновление, удаление) и CREATE TABLE
// =========================================================================

if ($api === 'db_row_save') {
    $table = (string)($_POST['table'] ?? '');
    $mode  = (string)($_POST['mode'] ?? 'insert'); // 'insert' | 'update'
    $ident = ws_db_ident($table);
    if (!$ident) {
        ws_json(['ok' => false, 'error' => 'Некорректное имя таблицы']);
    }

    $values = json_decode((string)($_POST['values'] ?? '{}'), true);
    $where  = json_decode((string)($_POST['where'] ?? '{}'), true);
    if (!is_array($values) || empty($values)) {
        ws_json(['ok' => false, 'error' => 'Нет данных для сохранения']);
    }

    try {
        $colsStmt  = $pdo->query("SHOW FULL COLUMNS FROM {$ident}");
        $colsMeta  = $colsStmt->fetchAll();
        $validCols = array_column($colsMeta, 'Field');
        $colTypes  = [];
        foreach ($colsMeta as $cm) {
            $colTypes[$cm['Field']] = strtolower((string)($cm['Type'] ?? ''));
        }

        if ($mode === 'insert') {
            $fields = [];
            $holders = [];
            $params = [];
            $i = 0;
            foreach ($values as $col => $val) {
                if (!in_array($col, $validCols, true)) {
                    continue;
                }
                $fields[] = ws_db_ident($col);
                $p = ":v_{$i}";
                $holders[] = $p;
                $params[$p] = $val;
                $i++;
            }
            if (empty($fields)) {
                ws_json(['ok' => false, 'error' => 'Нет корректных колонок для вставки']);
            }
            $sql = "INSERT INTO {$ident} (" . implode(', ', $fields) . ") VALUES (" . implode(', ', $holders) . ")";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);
            ws_json(['ok' => true, 'message' => 'Запись добавлена (ID: ' . $pdo->lastInsertId() . ')']);
        } else {
            if (!is_array($where) || empty($where)) {
                ws_json(['ok' => false, 'error' => 'Отсутствует условие WHERE для безопасного обновления']);
            }
            $sets = [];
            $params = [];
            $i = 0;
            foreach ($values as $col => $val) {
                if (!in_array($col, $validCols, true)) {
                    continue;
                }
                // Не перезаписываем реальные бинарные данные заглушкой предпросмотра [BLOB X Б]
                $cType = $colTypes[$col] ?? '';
                if (is_string($val) && preg_match('/^\[BLOB \d+ Б\]$/u', $val) && (strpos($cType, 'blob') !== false || strpos($cType, 'binary') !== false)) {
                    continue;
                }
                $p = ":s_{$i}";
                $sets[] = ws_db_ident($col) . " = {$p}";
                $params[$p] = $val;
                $i++;
            }
            $conds = [];
            $whereParams = [];
            $j = 0;
            foreach ($where as $col => $val) {
                if (!in_array($col, $validCols, true)) {
                    continue;
                }
                if (is_string($val) && preg_match('/^\[BLOB \d+ Б\]$/u', $val)) {
                    ws_json(['ok' => false, 'error' => 'Невозможно однозначно обновить строку с BLOB-полем без PRIMARY KEY.']);
                }
                $cIdent = ws_db_ident($col);
                if ($val === null) {
                    $conds[] = "{$cIdent} IS NULL";
                } else {
                    $p = ":w_{$j}";
                    $conds[] = "{$cIdent} = {$p}";
                    $params[$p] = $val;
                    $whereParams[$p] = $val;
                    $j++;
                }
            }
            if (empty($sets)) {
                ws_json(['ok' => false, 'error' => 'Нет изменяемых полей для сохранения']);
            }
            if (empty($conds)) {
                ws_json(['ok' => false, 'error' => 'Недостаточно параметров WHERE для обновления']);
            }
            $whereClause = implode(' AND ', $conds);
            $sql = "UPDATE {$ident} SET " . implode(', ', $sets) . " WHERE {$whereClause} LIMIT 1";
            $stmt = $pdo->prepare($sql);
            $stmt->execute($params);

            if ($stmt->rowCount() === 0) {
                $chkStmt = $pdo->prepare("SELECT 1 FROM {$ident} WHERE {$whereClause} LIMIT 1");
                $chkStmt->execute($whereParams);
                if (!$chkStmt->fetchColumn()) {
                    ws_json(['ok' => false, 'error' => 'Целевая строка не найдена (возможно, она была изменена или удалена).']);
                }
            }

            ws_json(['ok' => true, 'message' => 'Запись обновлена']);
        }
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка SQL: ' . $e->getMessage()]);
    }
}

if ($api === 'db_row_delete') {
    $table = (string)($_POST['table'] ?? '');
    $ident = ws_db_ident($table);
    $where = json_decode((string)($_POST['where'] ?? '{}'), true);
    if (!$ident || !is_array($where) || empty($where)) {
        ws_json(['ok' => false, 'error' => 'Некорректные параметры удаления строки']);
    }

    try {
        $colsStmt = $pdo->query("SHOW FULL COLUMNS FROM {$ident}");
        $validCols = array_column($colsStmt->fetchAll(), 'Field');
        $conds = [];
        $params = [];
        $j = 0;
        foreach ($where as $col => $val) {
            if (!in_array($col, $validCols, true)) {
                continue;
            }
            if (is_string($val) && preg_match('/^\[BLOB \d+ Б\]$/u', $val)) {
                ws_json(['ok' => false, 'error' => 'Невозможно безопасно удалить строку с BLOB-полем без PRIMARY KEY.']);
            }
            $cIdent = ws_db_ident($col);
            if ($val === null) {
                $conds[] = "{$cIdent} IS NULL";
            } else {
                $p = ":w_{$j}";
                $conds[] = "{$cIdent} = {$p}";
                $params[$p] = $val;
                $j++;
            }
        }
        if (empty($conds)) {
            ws_json(['ok' => false, 'error' => 'Не заданы условия удаления']);
        }
        $sql = "DELETE FROM {$ident} WHERE " . implode(' AND ', $conds) . " LIMIT 1";
        $stmt = $pdo->prepare($sql);
        $stmt->execute($params);
        if ($stmt->rowCount() === 0) {
            ws_json(['ok' => false, 'error' => 'Строка не найдена или уже была удалена.']);
        }
        ws_json(['ok' => true, 'message' => 'Строка удалена']);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка удаления: ' . $e->getMessage()]);
    }
}

if ($api === 'db_create_table') {
    $name   = trim((string)($_POST['name'] ?? ''));
    $engine = strtoupper(trim((string)($_POST['engine'] ?? 'InnoDB')));
    $cols   = json_decode((string)($_POST['columns'] ?? '[]'), true);

    $tIdent = ws_db_ident($name);
    if (!$tIdent || !is_array($cols) || empty($cols)) {
        ws_json(['ok' => false, 'error' => 'Укажите имя таблицы и хотя бы одну колонку']);
    }
    if (!in_array($engine, ['INNODB', 'MYISAM'], true)) {
        $engine = 'INNODB';
    }

    $allowedTypes = ['INT', 'BIGINT', 'TINYINT', 'VARCHAR', 'TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'DECIMAL', 'FLOAT', 'DATE', 'DATETIME', 'TIMESTAMP', 'JSON', 'BOOLEAN'];
    $defs = [];
    $pkList = [];
    $uniqueList = [];
    $indexList = [];

    foreach ($cols as $c) {
        $cName = trim((string)($c['name'] ?? ''));
        $cIdent = ws_db_ident($cName);
        if (!$cIdent) {
            continue;
        }
        $type = strtoupper(trim((string)($c['type'] ?? 'VARCHAR')));
        if (!in_array($type, $allowedTypes, true)) {
            $type = 'VARCHAR';
        }
        $len = trim((string)($c['length'] ?? ''));
        if ($len === '' && $type === 'VARCHAR') {
            $len = '255';
        }
        $typeSql = $type;
        if ($len !== '' && preg_match('/^\d+(?:,\d+)?$/', $len) && !in_array($type, ['TEXT', 'MEDIUMTEXT', 'LONGTEXT', 'DATE', 'DATETIME', 'TIMESTAMP', 'JSON', 'BOOLEAN'], true)) {
            $typeSql .= "({$len})";
        }
        $nullSql = !empty($c['nullable']) ? 'NULL' : 'NOT NULL';
        $aiSql   = !empty($c['ai']) ? 'AUTO_INCREMENT' : '';
        $defVal  = (string)($c['default'] ?? '');
        $defSql  = '';
        if ($aiSql === '' && $defVal !== '') {
            if (strtoupper($defVal) === 'CURRENT_TIMESTAMP' || strtoupper($defVal) === 'NULL') {
                $defSql = 'DEFAULT ' . strtoupper($defVal);
            } else {
                $defSql = 'DEFAULT ' . $pdo->quote($defVal);
            }
        }
        $defs[] = trim("{$cIdent} {$typeSql} {$nullSql} {$defSql} {$aiSql}");

        $idx = strtoupper(trim((string)($c['index'] ?? '')));
        if ($idx === 'PRIMARY' || !empty($c['ai'])) {
            $pkList[] = $cIdent;
        } elseif ($idx === 'UNIQUE') {
            $uniqueList[] = $cIdent;
        } elseif ($idx === 'INDEX') {
            $indexList[] = $cIdent;
        }
    }

    if (empty($defs)) {
        ws_json(['ok' => false, 'error' => 'Не задано ни одной корректной колонки']);
    }
    if (!empty($pkList)) {
        $defs[] = 'PRIMARY KEY (' . implode(', ', array_unique($pkList)) . ')';
    }
    foreach ($uniqueList as $u) {
        $defs[] = "UNIQUE KEY ({$u})";
    }
    foreach ($indexList as $ix) {
        $defs[] = "KEY ({$ix})";
    }

    $sql = "CREATE TABLE {$tIdent} (\n  " . implode(",\n  ", $defs) . "\n) ENGINE={$engine} DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci";
    try {
        $pdo->exec($sql);
        ws_json(['ok' => true, 'message' => "Таблица «{$name}» создана"]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка создания таблицы: ' . $e->getMessage()]);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 5 из 6)
// Описание: SQL-консоль (разбиение запросов) и глобальный поиск по всей БД
// =========================================================================

function ws_db_split_sql($sql)
{
    $queries = [];
    $buf = '';
    $len = strlen($sql);
    $inSingle = false;
    $inDouble = false;
    $inBacktick = false;
    $inLineComment = false;
    $inBlockComment = false;

    for ($i = 0; $i < $len; $i++) {
        $ch = $sql[$i];
        $next = ($i + 1 < $len) ? $sql[$i + 1] : '';

        if ($inLineComment) {
            if ($ch === "\n") {
                $inLineComment = false;
            }
            continue;
        }
        if ($inBlockComment) {
            if ($ch === '*' && $next === '/') {
                $inBlockComment = false;
                $i++;
            }
            continue;
        }

        if (!$inSingle && !$inDouble && !$inBacktick) {
            if (($ch === '-' && $next === '-' && ($i + 2 >= $len || ctype_space($sql[$i + 2]))) || $ch === '#') {
                $inLineComment = true;
                continue;
            }
            if ($ch === '/' && $next === '*') {
                $inBlockComment = true;
                $i++;
                continue;
            }
        }

        if ($ch === '\\' && ($inSingle || $inDouble) && $i + 1 < $len) {
            $buf .= $ch . $next;
            $i++;
            continue;
        }

        if ($ch === "'" && !$inDouble && !$inBacktick) {
            $inSingle = !$inSingle;
        } elseif ($ch === '"' && !$inSingle && !$inBacktick) {
            $inDouble = !$inDouble;
        } elseif ($ch === '`' && !$inSingle && !$inDouble) {
            $inBacktick = !$inBacktick;
        }

        if ($ch === ';' && !$inSingle && !$inDouble && !$inBacktick) {
            $trimmed = trim($buf);
            if ($trimmed !== '') {
                $queries[] = $trimmed;
            }
            $buf = '';
            continue;
        }

        $buf .= $ch;
    }

    $trimmed = trim($buf);
    if ($trimmed !== '') {
        $queries[] = $trimmed;
    }
    return $queries;
}

if ($api === 'db_sql') {
    $rawSql = trim((string)($_POST['sql'] ?? ''));
    if ($rawSql === '') {
        ws_json(['ok' => false, 'error' => 'Введите SQL-запрос']);
    }
    $queries = ws_db_split_sql($rawSql);
    if (empty($queries)) {
        ws_json(['ok' => false, 'error' => 'Запрос пуст после удаления комментариев']);
    }

    $t0 = microtime(true);
    $results = [];

    try {
        foreach ($queries as $q) {
            $qStart = microtime(true);
            $stmt = $pdo->query($q);
            $elapsed = round((microtime(true) - $qStart) * 1000, 2);
            $colCount = $stmt->columnCount();

            if ($colCount > 0) {
                $rows = $stmt->fetchAll();
                $cols = [];
                for ($c = 0; $c < $colCount; $c++) {
                    $meta = $stmt->getColumnMeta($c);
                    $cols[] = $meta['name'] ?? ('col_' . $c);
                }
                foreach ($rows as &$r) {
                    foreach ($r as $k => $v) {
                        if ($v !== null && !preg_match('//u', (string)$v)) {
                            $r[$k] = '[BLOB ' . strlen((string)$v) . ' Б]';
                        }
                    }
                }
                unset($r);

                $results[] = [
                    'type'     => 'select',
                    'query'    => $q,
                    'columns'  => $cols,
                    'rows'     => array_slice($rows, 0, 500),
                    'total'    => count($rows),
                    'affected' => count($rows),
                    'timeMs'   => $elapsed,
                ];
            } else {
                $results[] = [
                    'type'     => 'exec',
                    'query'    => $q,
                    'affected' => $stmt->rowCount(),
                    'timeMs'   => $elapsed,
                ];
            }
        }
        $totalMs = round((microtime(true) - $t0) * 1000, 2);
        ws_json(['ok' => true, 'results' => $results, 'totalMs' => $totalMs]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => $e->getMessage(), 'partial' => $results]);
    }
}

if ($api === 'db_search') {
    $query = trim((string)($_POST['query'] ?? ''));
    $mode  = (string)($_POST['mode'] ?? 'like'); // 'like' | 'exact' | 'regex'
    $selectedTables = json_decode((string)($_POST['tables'] ?? '[]'), true);

    if ($query === '') {
        ws_json(['ok' => false, 'error' => 'Введите строку для поиска по базе данных']);
    }

    try {
        $allTables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $targets = (is_array($selectedTables) && !empty($selectedTables))
            ? array_values(array_intersect($allTables, $selectedTables))
            : $allTables;

        $hits = [];
        $totalMatches = 0;

        foreach ($targets as $tbl) {
            $tIdent = ws_db_ident($tbl);
            if (!$tIdent) {
                continue;
            }
            $cols = $pdo->query("SHOW COLUMNS FROM {$tIdent}")->fetchAll(PDO::FETCH_COLUMN);
            if (empty($cols)) {
                continue;
            }

            $conds = [];
            $params = [];
            foreach ($cols as $idx => $c) {
                $cIdent = ws_db_ident($c);
                $p = ":q_{$idx}";
                if ($mode === 'exact') {
                    $conds[] = "CAST({$cIdent} AS CHAR) = {$p}";
                    $params[$p] = $query;
                } elseif ($mode === 'regex') {
                    $conds[] = "CAST({$cIdent} AS CHAR) REGEXP {$p}";
                    $params[$p] = $query;
                } else {
                    $conds[] = "CAST({$cIdent} AS CHAR) LIKE {$p}";
                    $params[$p] = '%' . $query . '%';
                }
            }

            $whereSql = implode(' OR ', $conds);
            $cntStmt = $pdo->prepare("SELECT COUNT(*) FROM {$tIdent} WHERE {$whereSql}");
            $cntStmt->execute($params);
            $cnt = (int)$cntStmt->fetchColumn();

            if ($cnt > 0) {
                $totalMatches += $cnt;
                $sampleStmt = $pdo->prepare("SELECT * FROM {$tIdent} WHERE {$whereSql} LIMIT 15");
                $sampleStmt->execute($params);
                $sampleRows = $sampleStmt->fetchAll();
                foreach ($sampleRows as &$sr) {
                    foreach ($sr as $k => $v) {
                        if ($v !== null && !preg_match('//u', (string)$v)) {
                            $sr[$k] = '[BLOB]';
                        }
                    }
                }
                unset($sr);

                $hits[] = [
                    'table'   => $tbl,
                    'count'   => $cnt,
                    'columns' => $cols,
                    'rows'    => $sampleRows,
                ];
            }
        }

        ws_json(['ok' => true, 'hits' => $hits, 'totalMatches' => $totalMatches]);
    } catch (Throwable $e) {
        $msg = $e->getMessage();
        if ($mode === 'regex' && stripos($msg, 'regular expression') !== false) {
            ws_json(['ok' => false, 'error' => 'Некорректное регулярное выражение: ' . $msg]);
        }
        ws_json(['ok' => false, 'error' => 'Ошибка поиска по БД: ' . $msg]);
    }
}
// =========================================================================
// Файл: /_workspace/_resources/_php/api_mysql.php (Часть 6 из 6)
// Описание: Экспорт SQL-дампа (POST + CSRF), импорт (.sql/.gz/.zip) и ER-схема
// =========================================================================

if ($api === 'db_export') {
    $rawTables = (string)($_POST['tables'] ?? '');
    $withDrop  = (string)($_POST['drop'] ?? '1') === '1';
    $withData  = (string)($_POST['data'] ?? '1') === '1';
    $gzip      = (string)($_POST['gzip'] ?? '0') === '1' && function_exists('gzencode');

    try {
        $allTables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $selected = $rawTables !== ''
            ? array_values(array_intersect($allTables, explode(',', $rawTables)))
            : $allTables;

        $safeDbComment = str_replace(["\r", "\n", "\0"], '', (string)$dbCfg['dbname']);
        $out = "-- Workspace IDE MySQL Dump\n";
        $out .= "-- Database: `{$safeDbComment}`\n";
        $out .= "-- Generated: " . date('Y-m-d H:i:s') . "\n\n";
        $out .= "SET NAMES utf8mb4;\nSET FOREIGN_KEY_CHECKS = 0;\n\n";

        foreach ($selected as $tbl) {
            $tIdent = ws_db_ident($tbl);
            if (!$tIdent) {
                continue;
            }
            $safeTblComment = str_replace(["\r", "\n", "\0"], '', (string)$tbl);
            $out .= "-- --------------------------------------------------------\n";
            $out .= "-- Структура таблицы `{$safeTblComment}`\n";
            $out .= "-- --------------------------------------------------------\n\n";
            if ($withDrop) {
                $out .= "DROP TABLE IF EXISTS {$tIdent};\n";
            }
            $createRow = $pdo->query("SHOW CREATE TABLE {$tIdent}")->fetch();
            $vals = array_values($createRow ?: []);
            if (!empty($vals[1])) {
                $out .= $vals[1] . ";\n\n";
            }

            if ($withData) {
                $rowsStmt = $pdo->query("SELECT * FROM {$tIdent}");
                $batch = [];
                $colHeader = '';
                while ($row = $rowsStmt->fetch(PDO::FETCH_ASSOC)) {
                    if ($colHeader === '') {
                        $cIdents = array_map('ws_db_ident', array_keys($row));
                        $colHeader = "INSERT INTO {$tIdent} (" . implode(', ', $cIdents) . ") VALUES\n";
                    }
                    $valsSql = [];
                    foreach ($row as $v) {
                        if ($v === null) {
                            $valsSql[] = 'NULL';
                        } elseif (is_int($v) || is_float($v)) {
                            $valsSql[] = (string)$v;
                        } else {
                            $valsSql[] = $pdo->quote((string)$v);
                        }
                    }
                    $batch[] = '(' . implode(', ', $valsSql) . ')';
                    if (count($batch) >= 100) {
                        $out .= $colHeader . implode(",\n", $batch) . ";\n";
                        $batch = [];
                    }
                }
                if (!empty($batch)) {
                    $out .= $colHeader . implode(",\n", $batch) . ";\n";
                }
                $out .= "\n";
            }
        }

        $out .= "SET FOREIGN_KEY_CHECKS = 1;\n";

        if (ob_get_level()) {
            ob_clean();
        }
        $safeDb = preg_replace('/[^a-zA-Z0-9._-]/', '_', $dbCfg['dbname']);
        $fname = $safeDb . '_' . date('Y-m-d_H-i') . '.sql' . ($gzip ? '.gz' : '');

        if ($gzip) {
            $payload = gzencode($out, 6);
            header('Content-Type: application/gzip');
        } else {
            $payload = $out;
            header('Content-Type: application/sql; charset=utf-8');
        }
        header('X-Content-Type-Options: nosniff');
        header('Content-Disposition: attachment; filename="' . $fname . '"');
        header('Content-Length: ' . strlen($payload));
        echo $payload;
        exit;
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка экспорта: ' . $e->getMessage()], 500);
    }
}

if ($api === 'db_import') {
    $sqlContent = '';
    $projFile = trim((string)($_POST['projectFile'] ?? ''));
    $maxSqlBytes = 64 * 1024 * 1024; // Лимит 64 МБ на распакованный дамп

    if ($projFile !== '') {
        $abs = ws_resolve_path($projFile, true);
        if (!$abs || !is_file($abs) || is_link($abs) || ws_is_system_protected($abs)) {
            ws_json(['ok' => false, 'error' => 'Файл дампа в проекте не найден или защищён']);
        }
        if ((int)@filesize($abs) > $maxSqlBytes) {
            ws_json(['ok' => false, 'error' => 'Размер файла дампа превышает 64 МБ']);
        }
        $raw = @file_get_contents($abs);
        if (substr($abs, -3) === '.gz' && function_exists('gzdecode')) {
            $dec = @gzdecode($raw);
            if ($dec === false || strlen($dec) > $maxSqlBytes) {
                ws_json(['ok' => false, 'error' => 'Ошибка распаковки GZIP или превышен лимит 64 МБ']);
            }
            $sqlContent = (string)$dec;
        } else {
            $sqlContent = (string)$raw;
        }
    } elseif (!empty($_FILES['sql_file']['tmp_name']) && is_uploaded_file($_FILES['sql_file']['tmp_name'])) {
        $origName = strtolower((string)($_FILES['sql_file']['name'] ?? ''));
        if ((int)($_FILES['sql_file']['size'] ?? 0) > $maxSqlBytes) {
            ws_json(['ok' => false, 'error' => 'Размер загружаемого файла превышает 64 МБ']);
        }
        $raw = @file_get_contents($_FILES['sql_file']['tmp_name']);
        if (substr($origName, -3) === '.gz' && function_exists('gzdecode')) {
            $dec = @gzdecode($raw);
            if ($dec === false || strlen($dec) > $maxSqlBytes) {
                ws_json(['ok' => false, 'error' => 'Ошибка распаковки GZIP или превышен лимит 64 МБ']);
            }
            $sqlContent = (string)$dec;
        } elseif (substr($origName, -4) === '.zip' && class_exists('ZipArchive')) {
            $zip = new ZipArchive();
            if ($zip->open($_FILES['sql_file']['tmp_name']) === true) {
                for ($i = 0; $i < $zip->numFiles; $i++) {
                    $stat = $zip->statIndex($i);
                    $entryName = $stat['name'] ?? '';
                    if (strtolower(pathinfo($entryName, PATHINFO_EXTENSION)) === 'sql') {
                        if (($stat['size'] ?? 0) > $maxSqlBytes) {
                            $zip->close();
                            ws_json(['ok' => false, 'error' => 'Размер SQL внутри архива превышает 64 МБ (защита от Zip Bomb)']);
                        }
                        $sqlContent = (string)$zip->getFromIndex($i);
                        break;
                    }
                }
                $zip->close();
            }
        } else {
            $sqlContent = (string)$raw;
        }
    } else {
        ws_json(['ok' => false, 'error' => 'Выберите SQL-файл для импорта']);
    }

    if (trim($sqlContent) === '') {
        ws_json(['ok' => false, 'error' => 'Файл пуст или не удалось распаковать SQL-содержимое']);
    }

    $queries = ws_db_split_sql($sqlContent);
    if (empty($queries)) {
        ws_json(['ok' => false, 'error' => 'В файле не найдено исполняемых SQL-инструкций']);
    }

    $executed = 0;
    try {
        foreach ($queries as $q) {
            $pdo->exec($q);
            $executed++;
        }
        ws_json(['ok' => true, 'message' => "Импорт завершён. Выполнено запросов: {$executed}"]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => "Ошибка на запросе #" . ($executed + 1) . ": " . $e->getMessage()]);
    }
}

if ($api === 'db_designer') {
    try {
        $tables = $pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $nodes = [];
        foreach ($tables as $tbl) {
            $tIdent = ws_db_ident($tbl);
            if (!$tIdent) {
                continue;
            }
            $cols = $pdo->query("SHOW COLUMNS FROM {$tIdent}")->fetchAll();
            $nodes[] = [
                'name'    => $tbl,
                'columns' => array_map(function ($c) {
                    return [
                        'name' => $c['Field'],
                        'type' => $c['Type'],
                        'key'  => $c['Key'],
                    ];
                }, $cols),
            ];
        }

        $fkStmt = $pdo->prepare("
            SELECT TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
            FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
            WHERE TABLE_SCHEMA = :db AND REFERENCED_TABLE_NAME IS NOT NULL
        ");
        $fkStmt->execute([':db' => $dbCfg['dbname']]);
        $relations = $fkStmt->fetchAll();

        ws_json(['ok' => true, 'nodes' => $nodes, 'relations' => $relations]);
    } catch (Throwable $e) {
        ws_json(['ok' => false, 'error' => 'Ошибка построения схемы: ' . $e->getMessage()]);
    }
}
