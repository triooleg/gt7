<?php
declare(strict_types=1);

/** Keep Python's UTC buckets and exact binary visitor hashes across the move. */
final class Traffic
{
    private PDO $db;

    public function __construct(PDO $db)
    {
        $this->db = $db;
        $db->exec('CREATE TABLE IF NOT EXISTS daily(
            day INTEGER PRIMARY KEY, visitors INTEGER, home INTEGER, discord INTEGER,
            uk INTEGER, en INTEGER, downloads INTEGER, telegram INTEGER)');
        $db->exec('CREATE TABLE IF NOT EXISTS seen(day INTEGER, browser BLOB PRIMARY KEY)');
        $db->exec('CREATE INDEX IF NOT EXISTS seen_day ON seen(day)');
        $db->exec('CREATE TABLE IF NOT EXISTS active_browsers(
            browser BLOB PRIMARY KEY, touched REAL NOT NULL, page TEXT NOT NULL)');
        $db->exec('CREATE INDEX IF NOT EXISTS active_by_time ON active_browsers(touched)');
    }

    private function prune(int $day, float $now): void
    {
        $this->db->prepare('DELETE FROM seen WHERE day<?')->execute([$day]);
        $this->db->prepare('DELETE FROM daily WHERE day<?')->execute([$day - 6]);
        $this->db->prepare('DELETE FROM active_browsers WHERE touched<=?')->execute([$now - 60]);
    }

    public function visit(array $value): void
    {
        if (($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin') !== 'same-origin') {
            throw new HttpError(403);
        }
        $browser = $value['id'] ?? null;
        $page = $value['page'] ?? null;
        $lang = $value['lang'] ?? null;
        $event = $value['event'] ?? null;
        if (count($value) !== 4 || !is_string($browser) || !preg_match('/^[0-9a-f]{32}$/D', $browser)
            || !in_array($page, ['/', '/discord'], true) || !in_array($lang, ['uk', 'en'], true)
            || !in_array($event, ['view', 'pulse', 'download', 'telegram', 'leave'], true)) {
            throw new HttpError(400);
        }
        $this->db->exec('BEGIN IMMEDIATE');
        try {
            $now = microtime(true);
            $day = intdiv((int)$now, 86400);
            $this->prune($day, $now);
            $key = hash('sha256', $day . ':' . $browser, true);
            $remove = $this->db->prepare('DELETE FROM active_browsers WHERE browser=?');
            $remove->bindValue(1, $key, PDO::PARAM_LOB);
            $remove->execute();
            if ($event !== 'leave') {
                if ($event !== 'pulse' || $remove->rowCount() === 0) {
                    $this->record($day, $key, $page, $lang, $event);
                }
                $insert = $this->db->prepare('INSERT INTO active_browsers VALUES (?,?,?)');
                $insert->bindValue(1, $key, PDO::PARAM_LOB);
                $insert->bindValue(2, (string)$now);
                $insert->bindValue(3, $page);
                $insert->execute();
                $this->db->exec('DELETE FROM active_browsers WHERE rowid IN (
                    SELECT rowid FROM active_browsers ORDER BY touched DESC LIMIT -1 OFFSET 5000)');
            }
            $this->db->exec('COMMIT');
        } catch (Throwable $error) {
            $this->db->exec('ROLLBACK');
            throw $error;
        }
    }

    private function record(int $day, string $key, string $page, string $lang, string $event): void
    {
        $seen = $this->db->prepare('INSERT OR IGNORE INTO seen VALUES (?,?)');
        $seen->bindValue(1, $day, PDO::PARAM_INT);
        $seen->bindValue(2, $key, PDO::PARAM_LOB);
        $seen->execute();
        $view = $event === 'view';
        $this->db->prepare('INSERT INTO daily VALUES(?,?,?,?,?,?,?,?)
            ON CONFLICT(day) DO UPDATE SET visitors=visitors+excluded.visitors,
            home=home+excluded.home, discord=discord+excluded.discord,
            uk=uk+excluded.uk, en=en+excluded.en, downloads=downloads+excluded.downloads,
            telegram=telegram+excluded.telegram')->execute([
                $day, $seen->rowCount(), (int)($view && $page === '/'), (int)($view && $page === '/discord'),
                (int)($view && $lang === 'uk'), (int)($view && $lang === 'en'),
                (int)($event === 'download'), (int)($event === 'telegram')
            ]);
    }

    public function report(): array
    {
        $this->db->exec('BEGIN IMMEDIATE');
        try {
            $now = microtime(true);
            $day = intdiv((int)$now, 86400);
            $this->prune($day, $now);
            $days = [];
            for ($i = $day - 6; $i <= $day; $i++) {
                $days[$i] = ['day'=>$i, 'visitors'=>0, 'home'=>0, 'discord'=>0,
                    'uk'=>0, 'en'=>0, 'downloads'=>0, 'telegram'=>0];
            }
            foreach ($this->db->query('SELECT * FROM daily', PDO::FETCH_ASSOC) as $row) {
                if (isset($days[$row['day']])) {
                    $days[$row['day']] = array_map('intval', $row);
                }
            }
            $counts = $this->db->query("SELECT count(*) AS online, sum(page='/') AS home
                FROM active_browsers")->fetch(PDO::FETCH_ASSOC);
            $this->db->exec('COMMIT');
        } catch (Throwable $error) {
            $this->db->exec('ROLLBACK');
            throw $error;
        }
        $online = (int)$counts['online'];
        $home = (int)$counts['home'];
        return ['online'=>$online, 'home'=>$home, 'discord'=>$online - $home, 'days'=>array_values($days)];
    }
}
