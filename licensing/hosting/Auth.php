<?php
declare(strict_types=1);

/** Sessions and counters shared by Apache PHP workers. No bootstrap password on the host. */
final class Auth
{
    private PDO $db;

    public function __construct(PDO $db)
    {
        $this->db = $db;
        $db->exec('CREATE TABLE IF NOT EXISTS admin_sessions (
            token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
    }

    public static function limit(PDO $db, string $bucket, int $count): void
    {
        $db->exec('CREATE TABLE IF NOT EXISTS rate_limits (
            bucket TEXT, minute INTEGER, peer TEXT, attempts INTEGER,
            PRIMARY KEY (bucket, minute, peer))');
        $minute = intdiv(time(), 60);
        // Never trust X-Forwarded-For or store raw IP addresses.
        $peer = hash('sha256', $minute . ':' . ($_SERVER['REMOTE_ADDR'] ?? ''));
        $db->exec('BEGIN IMMEDIATE');
        try {
            $db->prepare('DELETE FROM rate_limits WHERE bucket=? AND minute<?')
                ->execute([$bucket, $minute]);
            $lookup = $db->prepare('SELECT attempts FROM rate_limits WHERE bucket=? AND minute=? AND peer=?');
            $lookup->execute([$bucket, $minute, $peer]);
            if ($lookup->fetchColumn() === false) {
                $size = $db->prepare('SELECT count(*) FROM rate_limits WHERE bucket=? AND minute=?');
                $size->execute([$bucket, $minute]);
                if ((int)$size->fetchColumn() >= 4096) {
                    $peer = 'overflow';
                }
            }
            $increment = $db->prepare('INSERT INTO rate_limits VALUES(?,?,?,1)
                ON CONFLICT(bucket, minute, peer) DO UPDATE SET attempts=attempts+1 WHERE attempts < ?');
            $increment->execute([$bucket, $minute, $peer, $count]);
            $allowed = $increment->rowCount() === 1;
            $db->exec('COMMIT');
        } catch (Throwable $error) {
            $db->exec('ROLLBACK');
            throw $error;
        }
        if (!$allowed) {
            header('Retry-After: 60');
            throw new HttpError(429);
        }
    }

    private static function sessionKey(): string
    {
        $header = $_SERVER['HTTP_AUTHORIZATION'] ?? $_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '';
        if (!preg_match('/^Bearer ([a-zA-Z0-9_-]{43})$/D', $header, $m)) {
            throw new HttpError(401);
        }
        return hash('sha256', $m[1]);
    }

    private function requireSession(): void
    {
        $query = $this->db->prepare('SELECT expires FROM admin_sessions WHERE token_hash=?');
        $query->execute([self::sessionKey()]);
        if ((int)$query->fetchColumn() <= time()) {
            throw new HttpError(401);
        }
    }

    public function authorize(string $path): void
    {
        if (!in_array($_SERVER['REQUEST_METHOD'], ['GET', 'HEAD'], true)
            && ($_SERVER['HTTP_ORIGIN'] ?? '') !== 'https://' . $_SERVER['HTTP_HOST']) {
            throw new HttpError(403);
        }
        if (!in_array($path, ['/', '/api/login'], true)) {
            $this->requireSession();
        }
    }

    private function account(): array
    {
        $row = $this->db->query('SELECT username,salt,pwd_hash FROM admin_account WHERE id=1')
            ->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            throw new HttpError(503);
        }
        return $row;
    }

    private static function derive(string $password, string $salt): string
    {
        return hash_pbkdf2('sha256', $password, $salt, 600000, 32, true);
    }

    private static function verify(array $row, mixed $password): bool
    {
        return is_string($password) && preg_match('/^.{1,256}$/uD', $password)
            && !preg_match('/(?! )[\p{C}\p{Z}]/u', $password)
            && hash_equals($row['pwd_hash'], self::derive($password, $row['salt']));
    }

    public function login(array $value): array
    {
        self::limit($this->db, 'login', 8);
        $row = $this->account();
        if (!self::verify($row, $value['password'] ?? null) || ($value['username'] ?? null) !== $row['username']) {
            throw new HttpError(401);
        }
        $token = rtrim(strtr(base64_encode(random_bytes(32)), '+/', '-_'), '=');
        $this->db->exec('BEGIN IMMEDIATE');
        try {
            // A parallel credential change must invalidate even a login in progress.
            if ($this->account() !== $row) {
                throw new HttpError(401);
            }
            $now = time();
            $this->db->prepare('DELETE FROM admin_sessions WHERE expires<=?')->execute([$now]);
            $this->db->exec('DELETE FROM admin_sessions WHERE rowid IN (
                SELECT rowid FROM admin_sessions ORDER BY rowid DESC LIMIT -1 OFFSET 15)');
            $this->db->prepare('INSERT INTO admin_sessions VALUES(?,?)')
                ->execute([hash('sha256', $token), $now + 1800]);
            $this->db->exec('COMMIT');
        } catch (Throwable $error) {
            $this->db->exec('ROLLBACK');
            throw $error;
        }
        return ['token' => $token];
    }

    public function credentials(array $value): array
    {
        self::limit($this->db, 'login', 8);
        $username = $value['username'] ?? null;
        $password = array_key_exists('new_password', $value) ? $value['new_password'] : '';
        if (!is_string($username) || !preg_match('/^[A-Za-z0-9._-]{3,48}$/D', $username)
            || !is_string($password) || ($password !== '' && (
                !preg_match('/^.{12,256}$/uD', $password) || trim($password) === ''
                || preg_match('/(?! )[\p{C}\p{Z}]/u', $password)))) {
            throw new HttpError(400);
        }
        $this->requireSession();
        $row = $this->account();
        if (!self::verify($row, $value['current_password'] ?? null)) {
            throw new HttpError(403);
        }
        $salt = $password === '' ? $row['salt'] : random_bytes(16);
        $hash = $password === '' ? $row['pwd_hash'] : self::derive($password, $salt);
        $this->db->exec('BEGIN IMMEDIATE');
        try {
            $this->requireSession();
            if ($this->account() !== $row) {
                throw new HttpError(401);
            }
            $stmt = $this->db->prepare('UPDATE admin_account SET username=?,salt=?,pwd_hash=? WHERE id=1');
            $stmt->bindValue(1, $username);
            $stmt->bindValue(2, $salt, PDO::PARAM_LOB);
            $stmt->bindValue(3, $hash, PDO::PARAM_LOB);
            $stmt->execute();
            $this->db->exec('DELETE FROM admin_sessions');
            $this->db->exec('COMMIT');
        } catch (Throwable $error) {
            $this->db->exec('ROLLBACK');
            throw $error;
        }
        return ['ok' => true];
    }

    public function logout(): array
    {
        $this->db->prepare('DELETE FROM admin_sessions WHERE token_hash=?')->execute([self::sessionKey()]);
        return ['ok' => true];
    }
}
