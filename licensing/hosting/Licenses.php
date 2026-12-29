<?php
declare(strict_types=1);

/** Uses the existing Python issuer's SQLite schema, UTC timestamps and binary hashes. */
final class Licenses
{
    private const DAY = 86400;
    private const INSTALL = '/^[a-f0-9]{32}$/D';

    public function __construct(private PDO $db)
    {
        $db->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $db->setAttribute(PDO::ATTR_STRINGIFY_FETCHES, false);
        $db->exec('PRAGMA busy_timeout=5000');
    }

    // SQLite compares TEXT and BLOB differently, even for identical byte sequences.
    private function run(string $sql, array $params = [], array $blobs = []): PDOStatement
    {
        $stmt = $this->db->prepare($sql);
        foreach ($params as $i => $value) {
            $type = match (true) {
                $value === null => PDO::PARAM_NULL,
                in_array($i, $blobs, true) => PDO::PARAM_LOB,
                is_int($value) => PDO::PARAM_INT,
                default => PDO::PARAM_STR,
            };
            $stmt->bindValue($i + 1, $value, $type);
        }
        $stmt->execute();
        return $stmt;
    }

    private function transaction(callable $operation, bool $write = true): mixed
    {
        $this->db->exec($write ? 'BEGIN IMMEDIATE' : 'BEGIN');
        try {
            $result = $operation();
            $this->db->exec('COMMIT');
            return $result;
        } catch (Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        }
    }

    private static function digest(string $value): string
    {
        return hash('sha256', $value, true);
    }

    private static function normalize(mixed $code): string
    {
        if (!is_string($code) || preg_match('/[^\x00-\x7f]/', $code)) {
            return '';
        }
        return strtoupper(preg_replace('/[\x09-\x0d\x1c-\x20-]/', '', $code));
    }

    // First 150 bits, grouped in fives as in Python's b32encode(... )[:30].
    private static function code(string $bytes): string
    {
        $alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
        $bits = '';
        for ($i = 0; $i < 19; $i++) {
            $bits .= sprintf('%08b', ord($bytes[$i]));
        }
        $code = 'AR';
        for ($i = 0; $i < 150; $i += 5) {
            $code .= $alphabet[bindec(substr($bits, $i, 5))];
        }
        return $code;
    }

    private static function validateDays(mixed $days): void
    {
        if (!is_int($days) || $days < 1 || $days > 36500) {
            throw new HttpError(400);
        }
    }

    public function issue(mixed $days, mixed $label = ''): array
    {
        self::validateDays($days);
        if (!is_string($label) || !preg_match('/^(?:[^\p{C}\p{Z}]| ){0,96}$/uD', $label)) {
            throw new HttpError(400);
        }
        $code = self::code(random_bytes(19));
        $this->run('INSERT INTO licenses(code_hash,suffix,label,days,created) VALUES(?,?,?,?,?)',
            [self::digest($code), substr($code, -5), trim($label), $days, time()], [0]);
        return ['id' => (int)$this->db->lastInsertId(),
                'code' => 'AR-' . implode('-', str_split(substr($code, 2), 5))];
    }

    public function page(int $page): array
    {
        $rows = $this->run("SELECT id,suffix,label,days,created,activated,expires_at,revoked,
            CASE WHEN revoked IS NOT NULL THEN 'revoked' WHEN activated IS NULL THEN 'unused'
                 WHEN expires_at <= ? THEN 'expired' ELSE 'active' END AS status
            FROM licenses ORDER BY id DESC LIMIT 51 OFFSET ?", [time(), $page * 50])
            ->fetchAll(PDO::FETCH_ASSOC);
        return ['licenses' => array_slice($rows, 0, 50), 'more' => count($rows) > 50];
    }

    public function revoke(int $license_id): void
    {
        if (!$this->run('UPDATE licenses SET revoked=COALESCE(revoked,?) WHERE id=?',
                        [time(), $license_id])->rowCount()) {
            throw new HttpError(404);
        }
    }

    private function record(int $now, ?int $license_id): void
    {
        $success = (int)($license_id !== null);
        $day = intdiv($now, self::DAY);
        $this->run('INSERT INTO check_seconds VALUES(?,1,?)
            ON CONFLICT(stamp) DO UPDATE SET checks=checks+1,confirmed=confirmed+excluded.confirmed',
            [$now, $success]);
        $this->run('INSERT INTO check_days VALUES(?,1,?)
            ON CONFLICT(day) DO UPDATE SET checks=checks+1,confirmed=confirmed+excluded.confirmed',
            [$day, $success]);
        if ($success) {
            $this->run('INSERT INTO check_seen VALUES(?,?,?)
                ON CONFLICT(day,license_id) DO UPDATE SET seen=excluded.seen', [$day, $license_id, $now]);
        }
        $this->run('DELETE FROM check_seconds WHERE stamp IN
            (SELECT stamp FROM check_seconds WHERE stamp<=? LIMIT 32)', [$now - self::DAY]);
        $this->run('DELETE FROM check_days WHERE day<?', [$day - 6]);
        $this->run('DELETE FROM check_seen WHERE (day,license_id) IN
            (SELECT day,license_id FROM check_seen WHERE day<? LIMIT 32)', [$day - 7]);
    }

    public function stats(): array
    {
        return $this->transaction(function () {
            $now = time();
            $day = intdiv($now, self::DAY);
            $started = $this->run('SELECT started FROM stats_since WHERE id=1')->fetchColumn();
            $active = $this->run('SELECT COUNT(*) FROM licenses WHERE activated IS NOT NULL
                AND revoked IS NULL AND expires_at>?', [$now])->fetchColumn();
            $checks = $this->run('SELECT COALESCE(SUM(checks),0) AS checks24,
                COALESCE(SUM(confirmed),0) AS confirmed24 FROM check_seconds WHERE stamp>? AND stamp<=?',
                [$now - self::DAY, $now])->fetch(PDO::FETCH_ASSOC);
            $devices = $this->run('SELECT COUNT(DISTINCT CASE WHEN seen>? THEN license_id END) AS devices24,
                COUNT(DISTINCT license_id) AS devices7 FROM check_seen WHERE day>=? AND seen>? AND seen<=?',
                [$now - self::DAY, $day - 7, $now - 7 * self::DAY, $now])->fetch(PDO::FETCH_ASSOC);
            $counts = $this->run('SELECT day,checks,confirmed FROM check_days WHERE day>=?', [$day - 6])
                ->fetchAll(PDO::FETCH_UNIQUE | PDO::FETCH_ASSOC);
            $unique = $this->run('SELECT day,COUNT(*) FROM check_seen WHERE day>=? GROUP BY day', [$day - 6])
                ->fetchAll(PDO::FETCH_KEY_PAIR);
            $days = [];
            for ($d = $day - 6; $d <= $day; $d++) {
                $days[] = ['day' => gmdate('Y-m-d', $d * self::DAY),
                           'checks' => $counts[$d]['checks'] ?? 0,
                           'confirmed' => $counts[$d]['confirmed'] ?? 0, 'devices' => $unique[$d] ?? 0];
            }
            return ['ok' => true, 'started' => $started, 'now' => $now, 'active' => $active,
                    'days' => $days] + $devices + $checks;
        }, false);
    }

    public function windows_ping(array $data): ?array
    {
        $keys = ['id', 'version', 'state', 'running', 'expires_at'];
        if (array_diff($keys, array_keys($data)) || array_diff(array_keys($data), $keys, ['installed_at'])) {
            throw new HttpError(400);
        }
        $now = time();
        $expires = $data['expires_at'];
        $state = $data['state'];
        $version = $data['version'];
        $running = $data['running'];
        if (!is_string($data['id']) || !preg_match(self::INSTALL, $data['id'])
            || !is_string($version) || !preg_match('/^[0-9]{1,5}(?:\.[0-9]{1,5}){2}$/D', $version)
            || !in_array($state, ['trial', 'licensed', 'expired', 'unknown'], true)
            || !is_bool($running)
            || ($expires !== null && (!is_int($expires) || $expires < 0 || $expires > 253402300799))) {
            throw new HttpError(400);
        }
        $profile = self::digest($data['id']);
        $installed = $data['installed_at'] ?? null;
        if (!is_int($installed) || $installed <= 0 || $installed > $now + 60) {
            $installed = null;
        }
        $trial = $state === 'trial' && $expires ? min($expires, $now + 30 * self::DAY) : null;
        return $this->transaction(function () use ($profile, $now, $version, $running, $state, $trial, $installed, $expires) {
            $this->run('INSERT INTO windows_installs(profile,first_seen,seen,version,running,state,trial_end,installed_at,last_online)
                VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(profile) DO UPDATE SET
                seen=excluded.seen,version=excluded.version,running=excluded.running,
                state=excluded.state,trial_end=excluded.trial_end,
                installed_at=COALESCE(windows_installs.installed_at,excluded.installed_at),
                last_online=COALESCE(excluded.last_online,windows_installs.last_online)',
                [$profile, $now, $now, $version, (int)$running, $state, $trial, $installed, $running ? $now : null], [0]);
            $grant = $this->run('SELECT l.id,l.expires_at,g.confirmed FROM windows_installs w
                JOIN licenses l ON l.id=w.license_id JOIN windows_grants g
                ON g.license_id=l.id AND g.profile=w.profile
                WHERE w.profile=? AND l.revoked IS NULL AND l.expires_at>?', [$profile, $now], [0])
                ->fetch(PDO::FETCH_ASSOC);
            if ($grant && ($grant['confirmed'] !== $grant['expires_at'] || $state !== 'licensed'
                           || $expires !== $grant['expires_at'])) {
                return ['grant' => $grant['id']];
            }
            return null;
        });
    }

    private static function ticket(array $row): string
    {
        // Preserve Python's serialization of absent values for existing forms.
        $stamp = implode(':', [$row['slot'], $row['license_id'] ?? 'None',
                              $row['expires_at'] ?? 'None', $row['revoked'] ?? 'None']);
        return $row['slot'] . '.' . hash('sha256', $row['profile'] . $stamp);
    }

    private static function ref(string $profile): string
    {
        return strtoupper(substr(hash('sha256', $profile), 0, 10));
    }

    public function grant(mixed $ticket, mixed $days): array
    {
        self::validateDays($days);
        if (!is_string($ticket) || !preg_match('/^([1-9][0-9]{0,17})\.[0-9a-f]{64}$/D', $ticket, $match)) {
            throw new HttpError(400);
        }
        return $this->transaction(function () use ($match, $ticket, $days) {
            $row = $this->run('SELECT w.rowid AS slot,w.profile,w.license_id,l.expires_at,l.revoked
                FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id WHERE w.rowid=?',
                [(int)$match[1]])->fetch(PDO::FETCH_ASSOC);
            if (!$row || !hash_equals(self::ticket($row), $ticket)) {
                throw new HttpError(409);
            }
            $now = time();
            $profile = $row['profile'];
            if ($row['expires_at'] && !$row['revoked'] && $row['expires_at'] > $now) {
                $id = $row['license_id'];
                $expiry = $row['expires_at'] + $days * self::DAY;
                if ($expiry > $now + 36500 * self::DAY) {
                    throw new HttpError(400);
                }
                $this->run('UPDATE licenses SET expires_at=? WHERE id=?', [$expiry, $id]);
            } else {
                $expiry = $now + $days * self::DAY;
                $ref = self::ref($profile);
                $this->run('INSERT INTO licenses(code_hash,suffix,label,days,created,activated,expires_at)
                    VALUES(?,?,?,?,?,?,?)',
                    [random_bytes(32), substr($ref, -5), 'Windows #' . $ref, $days, $now, $now, $expiry], [0]);
                $id = (int)$this->db->lastInsertId();
                $this->run('UPDATE windows_installs SET license_id=? WHERE profile=?', [$id, $profile], [1]);
            }
            $this->run('INSERT INTO windows_grants(license_id,profile) VALUES(?,?)
                ON CONFLICT(license_id) DO UPDATE SET profile=excluded.profile,confirmed=NULL', [$id, $profile], [1]);
            return ['expires_at' => $expiry];
        });
    }

    public function windows_page(int $page): array
    {
        return $this->transaction(function () use ($page) {
            $size = 20;
            $now = time();
            $total = $this->run('SELECT count(*) FROM windows_installs')->fetchColumn();
            $page = min($page, max(0, intdiv($total - 1, $size)));
            $rows = $this->run('SELECT w.rowid AS slot,w.license_id,g.license_id AS assigned,g.confirmed,w.profile,
                    w.first_seen,w.installed_at,w.last_online,w.version,w.running,w.seen,w.state,w.trial_end,l.expires_at,l.revoked
                FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id
                LEFT JOIN windows_grants g ON g.license_id=w.license_id AND g.profile=w.profile
                ORDER BY w.first_seen DESC,w.rowid DESC LIMIT ? OFFSET ?', [$size, $page * $size])
                ->fetchAll(PDO::FETCH_ASSOC);
            $items = [];
            foreach ($rows as $row) {
                $expiry = $row['expires_at'];
                if ($expiry && !$row['revoked'] && $expiry > $now) {
                    $status = 'licensed';
                } elseif ($row['state'] === 'trial' && $row['trial_end'] && !$row['assigned']) {
                    $expiry = $row['trial_end'];
                    $status = $expiry > $now ? 'trial' : 'expired';
                } elseif ($row['revoked'] !== null) {
                    $status = 'revoked';
                    $expiry = null;
                } elseif ($expiry || $row['state'] === 'expired') {
                    $status = 'expired';
                } else {
                    $status = 'unknown';
                }
                $days = $expiry ? max(0, intdiv($expiry - $now + self::DAY - 1, self::DAY))
                                : (in_array($status, ['expired', 'revoked'], true) ? 0 : null);
                $items[] = ['ticket' => self::ticket($row),
                    'pending' => $status === 'licensed' && $row['assigned'] && $row['confirmed'] !== $expiry,
                    'ref' => self::ref($row['profile']), 'installed_at' => $row['installed_at'],
                    'first_seen' => $row['first_seen'], 'last_online' => $row['last_online'], 'version' => $row['version'],
                    'online' => $row['running'] && $row['seen'] > $now - 180,
                    'status' => $status, 'expires_at' => $expiry, 'days' => $days];
            }
            return ['items' => $items, 'page' => $page, 'total' => $total, 'pages' => intdiv($total + $size - 1, $size)];
        }, false);
    }

    public function windows_report(): array
    {
        $now = time();
        return $this->run("SELECT COUNT(*) AS installs,
            COUNT(CASE WHEN w.running=1 AND w.seen>? THEN 1 END) AS online,
            COUNT(CASE WHEN w.state='trial' AND w.trial_end>? AND
                NOT EXISTS(SELECT 1 FROM windows_grants g WHERE g.license_id=w.license_id AND g.profile=w.profile) AND
                (l.id IS NULL OR l.revoked IS NOT NULL OR l.expires_at<=?) THEN 1 END) AS trial,
            COUNT(CASE WHEN l.revoked IS NULL AND l.expires_at>? THEN 1 END) AS licensed,
            COUNT(w.activated) AS activated, COUNT(CASE WHEN w.first_seen>=? THEN 1 END) AS today
            FROM windows_installs w LEFT JOIN licenses l ON l.id=w.license_id",
            [$now - 180, $now, $now, $now, intdiv($now, self::DAY) * self::DAY])->fetch(PDO::FETCH_ASSOC);
    }

    public function check(mixed $code, mixed $device, mixed $installation_id = null): array
    {
        $code = self::normalize($code);
        return $this->transaction(function () use ($code, $device, $installation_id) {
            $now = time();
            $result = function (string $reason, ?int $expiry = null, ?int $confirmed = null) use ($now) {
                $this->record($now, $confirmed);
                return ['valid' => $reason === 'ok', 'reason' => $reason, 'expires_at' => $expiry];
            };
            if (!preg_match('/^AR[A-Z2-7]{30}$/D', $code) || !is_string($device)
                || !preg_match('/^[a-f0-9]{64}$/D', $device)) {
                return $result('invalid');
            }
            $fingerprint = self::digest($device);
            $row = $this->run('SELECT id,days,device_hash,expires_at,revoked FROM licenses WHERE code_hash=?',
                [self::digest($code)], [0])->fetch(PDO::FETCH_ASSOC);
            $profile = is_string($installation_id) && preg_match(self::INSTALL, $installation_id)
                ? self::digest($installation_id) : null;
            if (!$row && $profile !== null) {
                $assigned = $this->run('SELECT l.id,l.days,l.device_hash,l.expires_at,l.revoked
                    FROM windows_grants g JOIN windows_installs w ON w.profile=g.profile AND w.license_id=g.license_id
                    JOIN licenses l ON l.id=g.license_id WHERE g.profile=?', [$profile], [0])->fetch(PDO::FETCH_ASSOC);
                if ($assigned && hash_equals(self::code(self::digest("apex-grant:$installation_id:" . $assigned['id'])), $code)) {
                    $row = $assigned;
                }
            }
            if (!$row) {
                return $result('invalid');
            }
            $id = $row['id'];
            $expiry = $row['expires_at'];
            if ($row['revoked'] !== null) {
                return $result('revoked');
            }
            if ($row['device_hash'] === null) {
                $expiry = $expiry ?: $now + $row['days'] * self::DAY;
                $this->run('UPDATE licenses SET device_hash=?,activated=COALESCE(activated,?),expires_at=? WHERE id=?',
                    [$fingerprint, $now, $expiry, $id], [0]);
            } elseif (!hash_equals($row['device_hash'], $fingerprint)) {
                return $result('bound');
            }
            if ($now >= $expiry) {
                return $result('expired', $expiry);
            }
            if ($profile !== null) {
                $this->run('UPDATE windows_grants SET confirmed=? WHERE license_id=? AND profile=?',
                    [$expiry, $id, $profile], [2]);
                $this->run('UPDATE windows_installs SET license_id=NULL WHERE license_id=? AND profile<>?',
                    [$id, $profile], [1]);
                $this->run('INSERT INTO windows_installs(profile,first_seen,seen,license_id,activated)
                    VALUES(?,?,?,?,?) ON CONFLICT(profile) DO UPDATE SET
                    license_id=excluded.license_id, activated=COALESCE(activated,excluded.activated)',
                    [$profile, $now, 0, $id, $now], [0]);
            }
            return $result('ok', $expiry, $id);
        });
    }
}
