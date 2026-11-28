<?php
// =========================================================================
// Файл: /_workspace/index.php (Часть 1 из 6)
// Описание: Front Controller — конфигурация, директории и защита доступа
// =========================================================================

// 1. РЕЗЕРВНЫЙ ПАРОЛЬ И СЕКРЕТНЫЙ КЛЮЧ ПОДПИСИ СЕССИЙ
// Пароль задаётся в браузере при первом входе (если оставить WORKSPACE_PASSWORD пустым).
// Если оставить WORKSPACE_SECRET_DEFAULT по умолчанию — уникальный ключ сгенерируется автоматически при первом запуске.
define('WORKSPACE_PASSWORD',       '');
define('WORKSPACE_SECRET_DEFAULT', 'CHANGE_ME_TO_YOUR_OWN_64_HEX_SECRET_KEY_BEFORE_PRODUCTION_USE');
define('COOKIE_TTL_DAYS',          30);

define('PROJECT_ROOT', realpath(dirname(__DIR__)) ?: dirname(__DIR__));
define('SELF_DIR',     realpath(__DIR__) ?: __DIR__);
define('BACKUP_DIR',   SELF_DIR . DIRECTORY_SEPARATOR . '_backups');
define('RES_DIR',      SELF_DIR . DIRECTORY_SEPARATOR . '_resources');
define('PHP_DIR',      RES_DIR . DIRECTORY_SEPARATOR . '_php');
define('JSON_DIR',     RES_DIR . DIRECTORY_SEPARATOR . '_json');
define('RATE_FILE',    JSON_DIR . DIRECTORY_SEPARATOR . '.auth_rate.php');
define('SALT_FILE',    JSON_DIR . DIRECTORY_SEPARATOR . '.session_salt.php');
define('PASS_FILE',    JSON_DIR . DIRECTORY_SEPARATOR . '.master_pass.php');
define('SECRET_FILE',  JSON_DIR . DIRECTORY_SEPARATOR . '.app_secret.php');

// Блокируем stream wrapper phar:// для защиты от PHAR Deserialization (RCE)
if (function_exists('stream_get_wrappers') && in_array('phar', stream_get_wrappers(), true)) {
    @stream_wrapper_unregister('phar');
}

@set_time_limit(180);
@ini_set('memory_limit', '512M');

header('X-Frame-Options: DENY');
header('X-Content-Type-Options: nosniff');
header('Referrer-Policy: same-origin');
header('Permissions-Policy: geolocation=(), microphone=(), camera=()');
header("Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; frame-src 'self' blob:; connect-src 'self' blob:; base-uri 'self'; form-action 'self'; frame-ancestors 'none'");

$denyHtaccess = "<IfModule mod_authz_core.c>\n    Require all denied\n</IfModule>\n<IfModule !mod_authz_core.c>\n    Order allow,deny\n    Deny from all\n</IfModule>\n";

foreach (array(BACKUP_DIR, RES_DIR, PHP_DIR, JSON_DIR) as $dir) {
    if (!is_dir($dir)) {
        @mkdir($dir, 0750, true);
    }
    $stubIndex = $dir . DIRECTORY_SEPARATOR . 'index.php';
    if (is_dir($dir) && !is_file($stubIndex)) {
        @file_put_contents($stubIndex, "<?php http_response_code(403); exit('Forbidden');\n");
    }
}

foreach (array(BACKUP_DIR, PHP_DIR, JSON_DIR) as $lockedDir) {
    $subHt = $lockedDir . DIRECTORY_SEPARATOR . '.htaccess';
    if (is_dir($lockedDir) && !is_file($subHt)) {
        @file_put_contents($subHt, $denyHtaccess);
    }
}

if (!is_file(SELF_DIR . '/.htaccess')) {
    $ht = "<IfModule mod_authz_core.c>\n"
        . "    <FilesMatch \"^\\.\">\n        Require all denied\n    </FilesMatch>\n"
        . "</IfModule>\n"
        . "<IfModule !mod_authz_core.c>\n"
        . "    <FilesMatch \"^\\.\">\n        Order allow,deny\n        Deny from all\n    </FilesMatch>\n"
        . "</IfModule>\n"
        . "RedirectMatch 403 ^.*/_backups/.*$\n"
        . "RedirectMatch 403 ^.*/_resources/_php/.*$\n"
        . "RedirectMatch 403 ^.*/_resources/_json/.*$\n";
    @file_put_contents(SELF_DIR . '/.htaccess', $ht);
}

// Инициализация уникального секретного ключа приложения
$wsResolvedSecret = WORKSPACE_SECRET_DEFAULT;
if ($wsResolvedSecret === 'CHANGE_ME_TO_YOUR_OWN_64_HEX_SECRET_KEY_BEFORE_PRODUCTION_USE' || strlen($wsResolvedSecret) < 32) {
    $secGuard = "<?php exit; ?>\n";
    if (is_file(SECRET_FILE) && !is_link(SECRET_FILE)) {
        $secRaw = @file_get_contents(SECRET_FILE);
        if ($secRaw !== false && strncmp($secRaw, $secGuard, strlen($secGuard)) === 0) {
            $wsResolvedSecret = trim(substr($secRaw, strlen($secGuard)));
        }
    }
    if ($wsResolvedSecret === 'CHANGE_ME_TO_YOUR_OWN_64_HEX_SECRET_KEY_BEFORE_PRODUCTION_USE' || strlen($wsResolvedSecret) < 32) {
        try {
            $wsResolvedSecret = bin2hex(random_bytes(32));
        } catch (Throwable $e) {
            $wsResolvedSecret = hash('sha256', uniqid((string)mt_rand(), true) . microtime(true) . __FILE__);
        }
        if (@file_put_contents(SECRET_FILE, $secGuard . $wsResolvedSecret . "\n", LOCK_EX) !== false) {
            @chmod(SECRET_FILE, 0600);
        }
    }
}
define('WORKSPACE_SECRET', $wsResolvedSecret);
// =========================================================================
// Файл: /_workspace/index.php (Часть 2 из 6)
// Описание: Криптография паролей, соль сессий и управление токенами входа
// =========================================================================

$isHttps = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off')
    || (isset($_SERVER['SERVER_PORT']) && (int)$_SERVER['SERVER_PORT'] === 443)
    || (isset($_SERVER['HTTP_X_FORWARDED_PROTO']) && strtolower((string)$_SERVER['HTTP_X_FORWARDED_PROTO']) === 'https')
    || (isset($_SERVER['HTTP_CF_VISITOR']) && strpos((string)$_SERVER['HTTP_CF_VISITOR'], '"https"') !== false);

$wsCookiePath = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '/')), '/') . '/';

function ws_validate_password_strength($pwd)
{
    $pwd = (string)$pwd;
    if (strlen($pwd) < 8) {
        return 'Пароль слишком короткий: требуется минимум 8 символов.';
    }
    if (strlen($pwd) > 128) {
        return 'Пароль слишком длинный (максимум 128 символов).';
    }
    $lower = strtolower($pwd);
    $blacklist = array(
        '11111111', '12345678', '123456789', '1234567890',
        '1q2w3e4r', '1q2w3e4r5t', 'qwerty123', 'qwertyui',
        'password', 'password1', 'admin123', 'changeme',
    );
    if (in_array($lower, $blacklist, true)) {
        return 'Этот пароль находится в списке слабых и запрещённых паролей. Придумайте или сгенерируйте другой.';
    }
    if (count(array_unique(str_split($pwd))) < 4) {
        return 'Пароль слишком однообразный (используйте минимум 4 разных символа).';
    }
    return null;
}

function ws_load_stored_hash()
{
    if (!is_file(PASS_FILE) || is_link(PASS_FILE)) {
        return '';
    }
    $raw = @file_get_contents(PASS_FILE);
    $guard = "<?php exit; ?>\n";
    if ($raw !== false && strncmp($raw, $guard, strlen($guard)) === 0) {
        $hash = trim(substr($raw, strlen($guard)));
        if (strlen($hash) >= 40) {
            return $hash;
        }
    }
    return '';
}

function ws_save_stored_hash($plainPassword)
{
    $hash = password_hash((string)$plainPassword, PASSWORD_DEFAULT);
    if (!$hash) {
        return false;
    }
    $payload = "<?php exit; ?>\n" . $hash . "\n";
    if (@file_put_contents(PASS_FILE, $payload, LOCK_EX) !== false) {
        @chmod(PASS_FILE, 0600);
        return true;
    }
    return false;
}

function ws_get_auth_mode()
{
    $storedHash = ws_load_stored_hash();
    if ($storedHash !== '') {
        return array('mode' => 'hash', 'secret' => $storedHash);
    }
    $constPwd = (string)WORKSPACE_PASSWORD;
    if ($constPwd !== '' && ws_validate_password_strength($constPwd) === null) {
        return array('mode' => 'const', 'secret' => $constPwd);
    }
    return array('mode' => 'setup', 'secret' => '');
}

function ws_verify_master_password($candidate)
{
    $auth = ws_get_auth_mode();
    if ($auth['mode'] === 'hash') {
        return password_verify((string)$candidate, $auth['secret']);
    }
    if ($auth['mode'] === 'const') {
        return hash_equals($auth['secret'], (string)$candidate);
    }
    return false;
}

function ws_get_session_salt($rotate = false)
{
    $guard = "<?php exit; ?>\n";
    if (!$rotate && is_file(SALT_FILE) && !is_link(SALT_FILE)) {
        $raw = @file_get_contents(SALT_FILE);
        if ($raw !== false && strncmp($raw, $guard, strlen($guard)) === 0) {
            $salt = trim(substr($raw, strlen($guard)));
            if (strlen($salt) >= 32) {
                return $salt;
            }
        }
    }

    try {
        $newSalt = bin2hex(random_bytes(32));
    } catch (Throwable $e) {
        $newSalt = hash('sha256', uniqid((string)mt_rand(), true) . microtime(true) . WORKSPACE_SECRET);
    }

    if (@file_put_contents(SALT_FILE, $guard . $newSalt . "\n", LOCK_EX) !== false) {
        @chmod(SALT_FILE, 0600);
        return $newSalt;
    }

    return 'fallback_static_salt';
}

function ws_pass_fingerprint()
{
    $auth = ws_get_auth_mode();
    return hash('sha256', $auth['secret'] . '|' . WORKSPACE_SECRET . '|' . ws_get_session_salt(false));
}

function ws_make_token($expires)
{
    $payload = $expires . '|' . ws_pass_fingerprint();
    $sig     = hash_hmac('sha256', $payload, WORKSPACE_SECRET);
    return $expires . '.' . $sig;
}

function ws_parse_auth_expiry()
{
    $auth = ws_get_auth_mode();
    if ($auth['mode'] === 'setup') {
        return 0;
    }
    $raw = isset($_COOKIE['WS_AUTH_TOKEN']) ? (string)$_COOKIE['WS_AUTH_TOKEN'] : '';
    if ($raw === '' || strpos($raw, '.') === false) {
        return 0;
    }
    $expStr = strstr($raw, '.', true);
    if (!ctype_digit((string)$expStr)) {
        return 0;
    }
    $exp = (int)$expStr;
    if ($exp < time()) {
        return 0;
    }
    return hash_equals(ws_make_token($exp), $raw) ? $exp : 0;
}

function ws_check_auth()
{
    return ws_parse_auth_expiry() > 0;
}

function ws_set_auth_cookie($isHttps, $cookiePath)
{
    $exp   = time() + (COOKIE_TTL_DAYS * 86400);
    $token = ws_make_token($exp);
    if (PHP_VERSION_ID >= 70300) {
        setcookie('WS_AUTH_TOKEN', $token, array(
            'expires'  => $exp,
            'path'     => $cookiePath,
            'secure'   => $isHttps,
            'httponly' => true,
            'samesite' => 'Strict',
        ));
    } else {
        setcookie('WS_AUTH_TOKEN', $token, $exp, $cookiePath, '', $isHttps, true);
    }
    $_COOKIE['WS_AUTH_TOKEN'] = $token;
}

function ws_csrf_token()
{
    return hash_hmac('sha256', 'csrf|' . ws_pass_fingerprint(), WORKSPACE_SECRET);
}

function ws_safe_redirect_self()
{
    $uriPath = (string)strtok((string)($_SERVER['REQUEST_URI'] ?? '/'), '?');
    $safeUri = '/' . ltrim($uriPath, '/');
    header('Location: ' . $safeUri);
    exit;
}
// =========================================================================
// Файл: /_workspace/index.php (Часть 3 из 6)
// Описание: Атомарный Rate-Limit, первичная настройка, логин и роутер API
// =========================================================================

function ws_rate_limit_attempt($passwordCandidate)
{
    $ip  = isset($_SERVER['REMOTE_ADDR']) ? (string)$_SERVER['REMOTE_ADDR'] : '0.0.0.0';
    $now = time();
    $fp  = @fopen(RATE_FILE, 'c+');
    if (!$fp) {
        $ok = ws_verify_master_password($passwordCandidate);
        if (!$ok) {
            sleep(2);
            return array(false, 'Неверный мастер-пароль доступа.');
        }
        return array(true, null);
    }

    flock($fp, LOCK_EX);
    $raw = stream_get_contents($fp);
    if ($raw !== false && strncmp($raw, '<?php', 5) === 0) {
        $nlPos = strpos($raw, "\n");
        $raw   = $nlPos !== false ? substr($raw, $nlPos + 1) : '';
    }
    $store  = $raw ? (@json_decode($raw, true) ?: array()) : array();
    $ips    = isset($store['ips']) && is_array($store['ips']) ? $store['ips'] : array();
    $global = isset($store['global']) && is_array($store['global']) ? $store['global'] : array('fails' => 0, 'last' => $now);

    if (($now - (int)($global['last'] ?? 0)) > 600) {
        $global = array('fails' => 0, 'last' => $now);
    }

    foreach ($ips as $k => $v) {
        if (!isset($v['last']) || ($now - (int)$v['last']) > 600) {
            unset($ips[$k]);
        }
    }

    $blockedErr = null;
    if (isset($ips[$ip]) && (int)$ips[$ip]['fails'] >= 5) {
        $wait = 600 - ($now - (int)$ips[$ip]['last']);
        if ($wait > 0) {
            $blockedErr = "Слишком много попыток. Повторите через {$wait} сек.";
        }
    } elseif ((int)$global['fails'] >= 30) {
        $wait = 600 - ($now - (int)$global['last']);
        if ($wait > 0) {
            $blockedErr = "Вход временно заблокирован из-за превышения лимита попыток. Повторите через {$wait} сек.";
        }
    }

    if ($blockedErr !== null) {
        flock($fp, LOCK_UN);
        fclose($fp);
        return array(false, $blockedErr);
    }

    $isValid = ws_verify_master_password($passwordCandidate);
    if ($isValid) {
        unset($ips[$ip]);
    } else {
        $prev     = isset($ips[$ip]) ? $ips[$ip] : array('fails' => 0, 'last' => $now);
        $ips[$ip] = array('fails' => (int)$prev['fails'] + 1, 'last' => $now);
        $global   = array('fails' => (int)$global['fails'] + 1, 'last' => $now);
        if (count($ips) > 500) {
            $ips = array_slice($ips, -500, null, true);
        }
    }

    $payload = "<?php exit; ?>\n" . json_encode(array('ips' => $ips, 'global' => $global));
    ftruncate($fp, 0);
    rewind($fp);
    fwrite($fp, $payload);
    fflush($fp);
    flock($fp, LOCK_UN);
    fclose($fp);
    @chmod(RATE_FILE, 0600);

    if (!$isValid) {
        sleep(2);
        return array(false, 'Неверный мастер-пароль доступа.');
    }

    return array(true, null);
}

$loginError = '';
$authState  = ws_get_auth_mode();
$isFirstRun = ($authState['mode'] === 'setup');
$weakConst  = ((string)WORKSPACE_PASSWORD !== '' && ws_validate_password_strength((string)WORKSPACE_PASSWORD) !== null);

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['ws_logout'])) {
    $csrf = isset($_POST['csrf']) ? (string)$_POST['csrf'] : '';
    if (hash_equals(ws_csrf_token(), $csrf)) {
        ws_get_session_salt(true);
        setcookie('WS_AUTH_TOKEN', '', time() - 3600, $wsCookiePath);
        setcookie('WS_AUTH_TOKEN', '', time() - 3600, '/');
        ws_safe_redirect_self();
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['ws_setup_password'])) {
    if (!$isFirstRun) {
        $loginError = 'Мастер-пароль уже установлен. Для сброса удалите файл /_workspace/_resources/_json/.master_pass.php по FTP/SSH.';
    } else {
        $newPwd  = (string)($_POST['ws_setup_password'] ?? '');
        $confPwd = (string)($_POST['ws_setup_password_confirm'] ?? '');
        $strErr  = ws_validate_password_strength($newPwd);
        if ($strErr !== null) {
            $loginError = $strErr;
        } elseif (!hash_equals($newPwd, $confPwd)) {
            $loginError = 'Введённые пароли не совпадают.';
        } elseif (!ws_save_stored_hash($newPwd)) {
            $loginError = 'Не удалось сохранить пароль в _resources/_json/.master_pass.php. Проверьте права на запись в папку.';
        } else {
            ws_get_session_salt(true);
            ws_set_auth_cookie($isHttps, $wsCookiePath);
            ws_safe_redirect_self();
        }
    }
}

if ($_SERVER['REQUEST_METHOD'] === 'POST' && isset($_POST['ws_login_password'])) {
    if ($isFirstRun) {
        $loginError = 'Сначала задайте мастер-пароль для первого входа.';
    } else {
        list($loginOk, $authErr) = ws_rate_limit_attempt((string)$_POST['ws_login_password']);
        if ($loginOk) {
            ws_set_auth_cookie($isHttps, $wsCookiePath);
            ws_safe_redirect_self();
        } else {
            $loginError = (string)$authErr;
        }
    }
}

$authExp  = $isFirstRun ? 0 : ws_parse_auth_expiry();
$isAuthed = $authExp > 0;
if ($isAuthed && !isset($_GET['api']) && ($authExp - time()) < (15 * 86400)) {
    ws_set_auth_cookie($isHttps, $wsCookiePath);
}

// Роутинг API-запросов в модули _resources/_php/
if ($isAuthed && isset($_GET['api'])) {
    define('WS_ENTRY', true);
    require_once PHP_DIR . DIRECTORY_SEPARATOR . 'helpers.php';

    $fetchSite = isset($_SERVER['HTTP_SEC_FETCH_SITE']) ? strtolower((string)$_SERVER['HTTP_SEC_FETCH_SITE']) : '';
    if ($fetchSite === 'cross-site') {
        ws_json(array('ok' => false, 'error' => 'Кросс-сайтовый запрос заблокирован политикой безопасности.'), 403);
    }

    $api = (string)$_GET['api'];
    $getOnly = array(
        'download', 'media', 'list', 'dirs_tree', 'read', 'props', 'validate_php', 'backups', 'read_backup',
        'db_status', 'db_detect', 'db_tables', 'db_browse', 'db_structure', 'db_designer'
    );

    if (!in_array($api, $getOnly, true)) {
        if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
            ws_json(array('ok' => false, 'error' => 'Метод требует POST-запрос.'), 405);
        }
        $csrf = isset($_SERVER['HTTP_X_CSRF_TOKEN']) ? $_SERVER['HTTP_X_CSRF_TOKEN'] : (isset($_POST['csrf']) ? $_POST['csrf'] : '');
        if (!hash_equals(ws_csrf_token(), (string)$csrf)) {
            ws_json(array('ok' => false, 'error' => 'Ошибка CSRF-токена. Обновите страницу.'), 403);
        }
    }

    if (ws_starts_with($api, 'db_')) {
        require_once PHP_DIR . DIRECTORY_SEPARATOR . 'api_mysql.php';
    } elseif (in_array($api, array('pack', 'unpack'), true)) {
        require_once PHP_DIR . DIRECTORY_SEPARATOR . 'api_archive.php';
    } elseif (in_array($api, array('search', 'replace_all', 'backups', 'read_backup', 'restore_backup', 'delete_backup', 'clear_backups'), true)) {
        require_once PHP_DIR . DIRECTORY_SEPARATOR . 'api_search.php';
    } else {
        require_once PHP_DIR . DIRECTORY_SEPARATOR . 'api_files.php';
    }
    ws_json(array('ok' => false, 'error' => 'Неизвестный метод API'), 400);
}
?>
<!-- ======================================================================= -->
<!-- Файл: /_workspace/index.php (Часть 4 из 6)                              -->
<!-- Описание: HTML-шапка, экран первичной установки пароля и форма входа    -->
<!-- ======================================================================= -->
<!DOCTYPE html>
<html lang="ru">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="robots" content="noindex, nofollow">
    <title>Workspace IDE — <?= htmlspecialchars(basename(PROJECT_ROOT)) ?></title>
    <link rel="icon" type="image/svg+xml" href="_resources/_elements/favicon.svg?v=21">
    <link rel="shortcut icon" type="image/svg+xml" href="_resources/_elements/favicon.svg?v=21">
    <link rel="stylesheet" href="_resources/_css/workspace.css?v=21">
    <link rel="stylesheet" href="_resources/_css/mysql.css?v=21">
    <link rel="stylesheet" href="_resources/_css/icons.css?v=21">
    <link rel="stylesheet" href="_resources/_modals/modals.css?v=21">
    <link rel="stylesheet" href="_resources/_codemirror/codemirror.css?v=21">
    <link rel="stylesheet" href="_resources/_codemirror/material-darker.css?v=21">
</head>
<body>
<?php if (!$isAuthed): ?>
    <div class="ws-login-screen">
        <?php if ($isFirstRun): ?>
            <form method="post" class="ws-login-card" id="wsSetupForm" data-project="<?= htmlspecialchars(basename(PROJECT_ROOT)) ?>" style="max-width:440px;">
                <div class="ws-login-logo"><span class="ws-ico ico-bolt" style="width:22px;height:22px;color:#38bdf8;"></span> Workspace IDE</div>
                <p class="ws-login-sub">Первичная настройка • Проект: <strong><?= htmlspecialchars(basename(PROJECT_ROOT)) ?></strong></p>

                <div style="background:rgba(56,189,248,0.08);border:1px solid rgba(56,189,248,0.28);border-radius:10px;padding:10px 12px;margin-bottom:12px;font-size:0.8rem;color:#cbd5e1;line-height:1.45;">
                    <strong style="color:#38bdf8;display:block;margin-bottom:4px;">Требования безопасности:</strong>
                    В систему встроена автоматическая защита от слабых и словарных паролей. Задайте надёжный мастер-пароль (<strong>минимум 8 символов</strong>, не менее 4 уникальных знаков). Он будет сохранён в виде криптостойкого хеша.
                </div>

                <?php if ($weakConst): ?>
                    <div class="ws-login-err">Внимание: в <code>index.php</code> указан слабый пароль <code>WORKSPACE_PASSWORD</code> — он проигнорирован системой защиты. Задайте новый пароль ниже.</div>
                <?php endif; ?>

                <?php if ($loginError !== ''): ?>
                    <div class="ws-login-err"><?= htmlspecialchars($loginError) ?></div>
                <?php endif; ?>

                <div style="display:flex;gap:6px;margin-bottom:8px;">
                    <input type="text" name="ws_setup_password" id="wsSetupPwd" class="ws-input" placeholder="Придумайте или сгенерируйте пароль..." autocomplete="new-password" required autofocus>
                    <button type="button" class="ws-btn ws-btn-ghost" id="wsGenPwdBtn" title="Сгенерировать надёжный пароль" style="white-space:nowrap;">Сгенерировать</button>
                </div>

                <input type="text" name="ws_setup_password_confirm" id="wsSetupPwdConf" class="ws-input" placeholder="Повторите мастер-пароль..." autocomplete="new-password" required style="margin-bottom:8px;">

                <div id="wsPwdHint" style="font-size:0.76rem;color:#94a3b8;margin-bottom:10px;">Минимум 8 символов (рекомендуются буквы разных регистров, цифры и спецсимволы).</div>

                <button type="button" class="ws-btn ws-btn-ghost" id="wsDownloadCardBtn" style="width:100%;margin-bottom:8px;border-color:rgba(56,189,248,0.35);color:#38bdf8;" disabled>
                    Скачать PNG-карточку с паролем
                </button>

                <button type="submit" class="ws-btn ws-btn-primary" id="wsSetupSubmitBtn" style="width:100%;" disabled>Сохранить пароль и войти</button>
            </form>
            <script type="module" src="_resources/_js/setup.js?v=21"></script>
        <?php else: ?>
            <form method="post" class="ws-login-card">
                <div class="ws-login-logo"><span class="ws-ico ico-bolt" style="width:22px;height:22px;color:#38bdf8;"></span> Workspace IDE</div>
                <p class="ws-login-sub">Проект: <strong><?= htmlspecialchars(basename(PROJECT_ROOT)) ?></strong></p>
                <p style="font-size:0.78rem;color:#94a3b8;margin:-4px 0 12px;line-height:1.4;">
                    Защита активна: используется проверка сложности пароля, криптографическое хеширование и блокировка перебора.
                </p>
                <?php if ($loginError !== ''): ?>
                    <div class="ws-login-err"><?= htmlspecialchars($loginError) ?></div>
                <?php endif; ?>
                <input type="password" name="ws_login_password" class="ws-input" placeholder="Введите мастер-пароль..." required autofocus>
                <button type="submit" class="ws-btn ws-btn-primary" style="width:100%;margin-top:12px;">Войти (сессия 30 дней)</button>
            </form>
        <?php endif; ?>
    </div>
<?php else: ?>
<!-- ======================================================================= -->
<!-- Файл: /_workspace/index.php (Часть 5 из 6)                              -->
<!-- Описание: Верхняя шапка IDE и левый сайдбар (MySQL / Файлы / Поиск)     -->
<!-- ======================================================================= -->
    <div class="ws-app" id="wsApp" data-csrf="<?= htmlspecialchars(ws_csrf_token()) ?>" data-root="<?= htmlspecialchars(basename(PROJECT_ROOT)) ?>">
        <header class="ws-topbar">
            <div class="ws-brand">
                <button type="button" class="ws-icon-btn" id="wsToggleSidebar" title="Скрыть/показать левую панель"><span class="ws-ico ico-menu"></span></button>
                <span class="ws-brand-title"><span class="ws-ico ico-bolt" style="color:#38bdf8;"></span> Workspace</span>
                <span class="ws-root-badge"><?= htmlspecialchars(basename(PROJECT_ROOT)) ?></span>

                <div class="ws-view-switch" role="group" aria-label="Режим отображения">
                    <button type="button" class="ws-view-btn active" data-view-mode="ide" title="Режим редактора кода (вкладки)">
                        <span class="ws-ico ico-code"></span><span>Редактор</span>
                    </button>
                    <button type="button" class="ws-view-btn" data-view-mode="grid" title="Режим проводника (плитки и медиа)">
                        <span class="ws-ico ico-grid"></span><span>Проводник</span>
                    </button>
                </div>
            </div>

            <div class="ws-top-actions">
                <button type="button" class="ws-icon-btn" id="wsFileFindBtn" disabled title="Поиск и замена в открытом файле (Ctrl+F)"><span class="ws-ico ico-search"></span></button>
                <button type="button" class="ws-btn ws-btn-ghost" id="wsBackupsBtn" title="Резервные копии файлов"><span class="ws-ico ico-history"></span><span>Бэкапы</span></button>
                <button type="button" class="ws-btn ws-btn-primary" id="wsSaveBtn" disabled title="Сохранить активный файл (Ctrl+S)"><span class="ws-ico ico-save"></span><span>Сохранить</span></button>
                <form method="post" id="wsLogoutForm" style="display:inline;">
                    <input type="hidden" name="csrf" value="<?= htmlspecialchars(ws_csrf_token()) ?>">
                    <button type="submit" name="ws_logout" value="1" class="ws-btn ws-btn-ghost" title="Выйти из IDE"><span class="ws-ico ico-logout"></span></button>
                </form>
            </div>
        </header>

        <div class="ws-main">
            <aside class="ws-sidebar" id="wsSidebar">
                <div class="ws-side-tabs">
                    <button type="button" class="ws-side-tab" data-side-tab="mysql"><span class="ws-ico ico-db"></span> MySQL</button>
                    <button type="button" class="ws-side-tab active" data-side-tab="files"><span class="ws-ico ico-folder"></span> Файлы</button>
                    <button type="button" class="ws-side-tab" data-side-tab="search"><span class="ws-ico ico-search"></span> Поиск</button>
                </div>

                <div class="ws-side-panel" id="panelMysql"></div>

                <div class="ws-side-panel active" id="panelFiles">
                    <div class="ws-fm-toolbar">
                        <button type="button" class="ws-tool-btn ws-tool-btn-sq" id="fmNewFile" title="Создать новый файл"><span class="ws-ico ico-file-plus"></span></button>
                        <button type="button" class="ws-tool-btn ws-tool-btn-sq" id="fmNewDir" title="Создать новую папку"><span class="ws-ico ico-folder-plus"></span></button>
                        <button type="button" class="ws-tool-btn" id="fmUploadBtn" title="Загрузить файлы с устройства"><span class="ws-ico ico-upload"></span> Загрузить</button>
                        <button type="button" class="ws-tool-btn" id="fmImportBtn" title="Импорт по ссылке URL или папки с ПК"><span class="ws-ico ico-import"></span> Импорт</button>
                        <button type="button" class="ws-tool-btn ws-tool-btn-sq" id="fmSelectModeBtn" title="Режим выбора файлов и папок"><span class="ws-ico ico-check-square"></span></button>
                        <button type="button" class="ws-tool-btn ws-tool-btn-sq" id="fmRefreshBtn" title="Обновить список"><span class="ws-ico ico-refresh"></span></button>
                        <input type="file" id="fmUploadInput" multiple hidden>
                    </div>
                    <div class="ws-breadcrumbs" id="fmBreadcrumbs"></div>
                    <div class="ws-fm-list" id="fmList"></div>
                </div>

                <div class="ws-side-panel" id="panelSearch">
                    <div class="ws-search-box">
                        <input type="text" id="gsQuery" class="ws-input" placeholder="Найти код или текст...">
                        <input type="text" id="gsReplace" class="ws-input" placeholder="Заменить на..." style="margin-top:6px;">
                        <div class="ws-search-opts">
                            <input type="text" id="gsExt" class="ws-input ws-input-sm" placeholder="Расширения (php,js,css)">
                            <input type="text" id="gsDir" class="ws-input ws-input-sm" placeholder="Папка (пусто = корень)">
                        </div>
                        <label class="ws-check"><input type="checkbox" id="gsCase"> Учитывать регистр</label>
                        <div class="ws-search-btns">
                            <button type="button" class="ws-btn ws-btn-primary" id="gsSearchBtn" style="flex:1;" title="Запустить глобальный поиск"><span class="ws-ico ico-search"></span> Найти</button>
                            <button type="button" class="ws-btn ws-btn-danger" id="gsReplaceAllBtn" disabled title="Заменить во всех отмеченных файлах">Заменить</button>
                            <button type="button" class="ws-btn ws-btn-ghost ws-btn-sq" id="gsResetBtn" title="Сбросить поиск и очистить поля"><span class="ws-ico ico-reset"></span></button>
                        </div>
                    </div>
                    <div class="ws-search-stat" id="gsStat"></div>
                    <div class="ws-search-results" id="gsResults"></div>
                </div>

                <div style="margin-top:auto;padding:8px 12px;border-top:1px solid rgba(148,163,184,0.14);display:flex;align-items:center;justify-content:space-between;font-size:0.75rem;color:#64748b;flex-shrink:0;">
                    <span>Author</span>
                    <a href="https://t.me/SecProbe" target="_blank" rel="noopener noreferrer" title="Открыть Telegram автора @SecProbe" style="color:#38bdf8;text-decoration:none;font-weight:600;display:inline-flex;align-items:center;gap:4px;">
                        <span class="ws-ico ico-bolt" style="width:13px;height:13px;"></span>
                        <span>@SecProbe</span>
                    </a>
                </div>
            </aside>
<!-- ======================================================================= -->
<!-- Файл: /_workspace/index.php (Часть 6 из 6)                              -->
<!-- Описание: Главная рабочая область (IDE / Проводник / MySQL) и скрипты   -->
<!-- ======================================================================= -->
            <section class="ws-workspace" id="wsWorkspace">
                <!-- Рабочая область раздела MySQL -->
                <div class="ws-mysql-view" id="wsMysqlView" hidden></div>

                <!-- Панель вкладок (для режима IDE) -->
                <div class="ws-tabs-bar" id="wsTabsBar"></div>

                <!-- Шапка редактора в режиме Проводника (когда файл открыт поверх плиток) -->
                <div class="ws-grid-editor-bar" id="wsGridEditorBar" hidden>
                    <div class="ws-grid-ed-info">
                        <span class="ws-ico ico-code" style="color:var(--neon-cyan);"></span>
                        <span id="wsGridEdTitle">file.php</span>
                        <span class="ws-grid-ed-dirty" id="wsGridEdDirty" hidden>• не сохранено</span>
                    </div>
                    <button type="button" class="ws-btn ws-btn-ghost" id="wsGridCloseEditorBtn" title="Закрыть редактор и вернуться к плиткам">
                        <span class="ws-ico ico-close"></span><span>Закрыть редактор</span>
                    </button>
                </div>

                <!-- Сетка плиток (для режима Проводника) -->
                <div class="ws-grid-view" id="wsGridView" hidden>
                    <div class="ws-grid-header">
                        <div class="ws-grid-crumbs" id="gridBreadcrumbs"></div>
                        <div class="ws-grid-actions">
                            <button type="button" class="ws-btn ws-btn-ghost" id="gridSelectModeBtn" title="Режим выбора объектов"><span class="ws-ico ico-check-square"></span><span>Выбрать</span></button>
                            <button type="button" class="ws-btn ws-btn-ghost" id="gridPackCurBtn" title="Запаковать текущую папку в архив"><span class="ws-ico ico-archive"></span><span>Запаковать папку</span></button>
                            <button type="button" class="ws-btn ws-btn-ghost" id="gridNewFileBtn" title="Создать файл"><span class="ws-ico ico-file-plus"></span><span>Файл</span></button>
                            <button type="button" class="ws-btn ws-btn-ghost" id="gridNewDirBtn" title="Создать папку"><span class="ws-ico ico-folder-plus"></span><span>Папка</span></button>
                            <button type="button" class="ws-btn ws-btn-ghost" id="gridImportBtn" title="Импорт по URL или папки с ПК"><span class="ws-ico ico-import"></span><span>Импорт</span></button>
                            <button type="button" class="ws-btn ws-btn-primary" id="gridUploadBtn" title="Загрузить файлы"><span class="ws-ico ico-upload"></span><span>Загрузить</span></button>
                        </div>
                    </div>
                    <div class="ws-grid-cards" id="wsGridCards"></div>
                </div>

                <!-- Контейнер редактора CodeMirror -->
                <div class="ws-editor-wrap" id="wsEditorWrap">
                    <div class="ws-empty-state" id="wsEmptyState">
                        <div class="ws-empty-hero"><span class="ws-ico ico-bolt"></span></div>
                        <div>Выберите файл слева для редактирования или переключитесь в режим «Проводник»</div>
                        <div style="font-size:0.8rem;color:#64748b;margin-top:6px;">Горячие клавиши: Ctrl+S (сохранить), Ctrl+F (поиск по файлу), Esc (закрыть окно)</div>
                    </div>
                    <textarea id="wsCodeArea" style="display:none;"></textarea>
                </div>

                <footer class="ws-statusbar" id="wsStatusbar">
                    <span id="sbPath">Готов к работе</span>
                    <span id="sbMeta"></span>
                </footer>
            </section>
        </div>
    </div>

    <!-- Плавающая панель массовых операций при выделении объектов -->
    <div class="ws-batch-bar" id="wsBatchBar" hidden>
        <div class="ws-batch-info">
            <span class="ws-batch-count" id="wsBatchCount">Выбрано: 0</span>
            <button type="button" class="ws-btn ws-btn-ghost ws-btn-sm" id="wsBatchSelectAllBtn" title="Выделить все элементы в текущей папке">Выделить всё</button>
        </div>
        <div class="ws-batch-actions">
            <button type="button" class="ws-btn ws-btn-primary ws-btn-sm" id="wsBatchMoveBtn"><span class="ws-ico ico-folder-move"></span><span>Переместить</span></button>
            <button type="button" class="ws-btn ws-btn-danger ws-btn-sm" id="wsBatchDeleteBtn"><span class="ws-ico ico-trash"></span><span>Удалить</span></button>
            <button type="button" class="ws-icon-btn" id="wsBatchClearBtn" title="Снять выделение и выйти из режима выбора"><span class="ws-ico ico-close"></span></button>
        </div>
    </div>

    <!-- Универсальное модальное окно -->
    <div class="ws-modal-backdrop" id="wsModal" hidden>
        <div class="ws-modal-card" id="wsModalCard">
            <div class="ws-modal-head">
                <strong id="wsModalTitle">Окно</strong>
                <button type="button" class="ws-icon-btn" id="wsModalClose" title="Закрыть (Esc)"><span class="ws-ico ico-close"></span></button>
            </div>
            <div class="ws-modal-body" id="wsModalBody"></div>
        </div>
    </div>

    <!-- Плавающее перетаскиемое окно поиска/замены по открытому файлу -->
    <div class="ws-find-float" id="wsFindFloat" hidden>
        <div class="ws-find-head" id="wsFindDragHandle">
            <span class="ws-find-title"><span class="ws-ico ico-search" style="color:var(--neon-cyan);"></span> Поиск по файлу</span>
            <div class="ws-find-head-acts">
                <span class="ws-find-count" id="wsFindCount">0 / 0</span>
                <span class="ws-ico ico-move" style="opacity:0.6;" title="Перетащить окно"></span>
                <button type="button" class="ws-icon-btn" id="wsFindCloseBtn" title="Закрыть (Esc)"><span class="ws-ico ico-close"></span></button>
            </div>
        </div>
        <div class="ws-find-body">
            <div class="ws-find-row">
                <label>Поиск</label>
                <input type="text" id="wsFindInput" class="ws-input ws-input-sm" placeholder="Что найти...">
            </div>
            <div class="ws-find-row">
                <label>Замена</label>
                <input type="text" id="wsReplaceInput" class="ws-input ws-input-sm" placeholder="На что заменить...">
            </div>
            <div class="ws-find-checks">
                <label class="ws-check"><input type="checkbox" id="wsFindCase"> Учитывать регистр</label>
                <label class="ws-check"><input type="checkbox" id="wsFindRegex"> Регулярное выражение</label>
            </div>
            <div class="ws-find-btns">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsFindPrevBtn" title="Предыдущее совпадение">↑ Назад</button>
                <button type="button" class="ws-btn ws-btn-primary" id="wsFindNextBtn" title="Следующее совпадение">↓ Найти далее</button>
            </div>
            <div class="ws-find-btns" style="margin-top:6px;">
                <button type="button" class="ws-btn ws-btn-ghost" id="wsReplaceOneBtn">Заменить</button>
                <button type="button" class="ws-btn ws-btn-danger" id="wsReplaceAllInFileBtn">Заменить всё</button>
            </div>
        </div>
        <div class="ws-find-status" id="wsFindStatus" hidden></div>
    </div>

    <div class="ws-toast-box" id="wsToastBox"></div>
    <div class="ws-tooltip" id="wsTooltip" role="tooltip"></div>

    <script src="_resources/_codemirror/codemirror.js?v=21"></script>
    <script src="_resources/_codemirror/xml.js?v=21"></script>
    <script src="_resources/_codemirror/javascript.js?v=21"></script>
    <script src="_resources/_codemirror/css.js?v=21"></script>
    <script src="_resources/_codemirror/htmlmixed.js?v=21"></script>
    <script src="_resources/_codemirror/clike.js?v=21"></script>
    <script src="_resources/_codemirror/php.js?v=21"></script>
    <script src="_resources/_codemirror/sql.js?v=21"></script>
    <script src="_resources/_codemirror/matchbrackets.js?v=21"></script>
    <script src="_resources/_codemirror/closebrackets.js?v=21"></script>
    <script src="_resources/_codemirror/searchcursor.js?v=21"></script>
    <script type="module" src="_resources/_js/app.js?v=21"></script>
<?php endif; ?>
</body>
</html>