<?php
declare(strict_types=1);

final class HttpError extends RuntimeException {
    public function __construct(int $status) { parent::__construct('', $status); }
}

function database(string $name): PDO {
    $file = __DIR__ . '/' . $name . '.sqlite3';
    if (!is_file($file)) throw new HttpError(503);
    $db = new PDO('sqlite:' . $file, null, null, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_TIMEOUT => 3,
    ]);
    return $db;
}

function body(): array {
    if (strtolower(trim(explode(';', $_SERVER['CONTENT_TYPE'] ?? '')[0])) !== 'application/json')
        throw new HttpError(415);
    $raw = file_get_contents('php://input', false, null, 0, 2048);
    if ($raw === false || strlen($raw) >= 2048) throw new HttpError(413);
    $data = json_decode($raw, true, 64);
    if (!is_array($data) || !str_starts_with(ltrim($raw), '{')) throw new HttpError(400);
    return $data;
}

function reply(?array $data, int $status = 200): void {
    if ($data === null) fail_request(204);
    $text = json_encode($data, JSON_THROW_ON_ERROR);
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    echo $text;
    exit;
}

try {
    require __DIR__ . '/Auth.php';
    require __DIR__ . '/Traffic.php';
    require __DIR__ . '/Licenses.php';
    if (!ADMIN && $path === '/chat') {
        $url = trim((string)file_get_contents(__DIR__ . '/telegram-chat'));
        if (!preg_match('!^https://t\.me/(?:\+[A-Za-z0-9_-]{12,64}|[A-Za-z][A-Za-z0-9_]{4,31})$!D', $url))
            throw new HttpError(503);
        header('Location: ' . $url, true, 302);
        exit;
    }
    if (!ADMIN && $path === '/api/visit') {
        $traffic = database('traffic');
        Auth::limit($traffic, 'visit', 3000);
        (new Traffic($traffic))->visit(body());
        fail_request(204);
    }
    $pdo = database('licenses');
    $licenses = new Licenses($pdo);
    if (!ADMIN) {
        switch ($path) {
            case '/healthz':
                $pdo->query('SELECT 1 FROM admin_account WHERE rowid=1')->fetchColumn() or fail_request(503);
                reply(['ok'=>true, 'service'=>'apex-radio-licensing']);
            case '/v1/stats': reply($licenses->stats());
            case '/v1/windows':
                Auth::limit($pdo, 'windows', 1800);
                reply($licenses->windows_ping(body()));
            case '/v1/check':
                Auth::limit($pdo, 'check', 600);
                $v = body();
                reply($licenses->check($v['code'] ?? null, $v['device'] ?? null, $v['installation_id'] ?? null));
        }
        fail_request(404);
    }
    $auth = new Auth($pdo);
    $auth->authorize($path);
    if (isset($revokeId)) {
        $licenses->revoke($revokeId);
        reply(['ok'=>true]);
    }
    switch ($path) {
        case '/api/login': reply($auth->login(body()));
        case '/api/credentials': reply($auth->credentials(body()));
        case '/api/logout': reply($auth->logout());
        case '/api/analytics':
            $report = (new Traffic(database('traffic')))->report();
            $report['windows'] = $licenses->windows_report();
            reply($report);
        case '/api/windows/grant':
            $v = body();
            reply($licenses->grant($v['ticket'] ?? null, $v['days'] ?? null));
        case '/api/licenses':
            if ($method === 'POST') {
                $v = body();
                reply($licenses->issue($v['days'] ?? null, $v['label'] ?? ''), 201);
            }
            // fall through for listing
        case '/api/windows':
            $page = $_GET['page'] ?? '0';
            if (!is_string($page) || !preg_match('/^[0-9]{1,8}$/D', $page)) fail_request(400);
            reply($path === '/api/licenses' ? $licenses->page((int)$page) : $licenses->windows_page((int)$page));
    }
    fail_request(404);
} catch (HttpError $e) {
    fail_request($e->getCode());
} catch (Throwable $e) {
    error_log('Apex Radio: ' . get_class($e) . ' ' . basename($e->getFile()) . ':' . $e->getLine());
    fail_request(503);
}
