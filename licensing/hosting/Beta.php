<?php
// Compiled into both site entry points. The database and authentication stay private.
final class BetaCampaign {
    public const END = 1803938400; // exclusive, 2027-03-02 00:00 Europe/Kyiv
    public function __construct(private PDO $db) {}
    private function query(string $sql,array $values=[]): PDOStatement {
        $s=$this->db->prepare($sql);
        foreach ($values as $i=>$v) {
            $type=match(true) {
                is_array($v)=>PDO::PARAM_LOB, is_int($v)=>PDO::PARAM_INT,
                $v===null=>PDO::PARAM_NULL, default=>PDO::PARAM_STR
            };
            $s->bindValue($i+1,is_array($v)?$v[0]:$v,$type);
        }
        $s->execute();
        return $s;
    }
    public function handle(string $path,array $data): array {
        $this->db->exec('BEGIN IMMEDIATE');
        try {
            $this->db->exec('CREATE TABLE IF NOT EXISTS beta_installations(
                serial TEXT PRIMARY KEY, fingerprint BLOB NOT NULL UNIQUE, platform TEXT NOT NULL,
                registered INTEGER NOT NULL, trial_end INTEGER NOT NULL, paid INTEGER NOT NULL,
                salt TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS beta_feedback(
                serial TEXT PRIMARY KEY, license_id INTEGER UNIQUE NOT NULL, submitted INTEGER NOT NULL,
                lang TEXT NOT NULL, answers TEXT NOT NULL, expiry INTEGER NOT NULL, gifted INTEGER NOT NULL)');
            $result=match($path){
                '/v1/beta-install'=>$this->register($data,time()),
                '/api/v1/beta'=>$this->submit($data,time()),
                '/api/beta'=>$this->reviews($data['page']??'0'),
                default=>throw new HttpError(404)
            };
            $this->db->exec('COMMIT');
            return $result;
        } catch(Throwable $e) {
            $this->db->exec('ROLLBACK');
            throw $e;
        }
    }
    // A trial gift can be retrieved again only with the original private device value.
    private static function gift(string $fingerprint,string $salt): string {
        $raw=hash_hmac('sha256','beta2027:'.$salt,$fingerprint,true);
        $code='AR';
        for ($i=0;$i<30;$i++) $code.='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'[ord($raw[$i])&31];
        return $code;
    }
    private function register(array $v,int $now): array {
        $id=$v['device']??null;
        $trial=$v['trial_end']??null;
        if (!is_string($id)||!preg_match('/^[0-9a-f]{64}$/D',$id)
            ||!in_array($v['platform']??null,['windows','android','linux'],true)
            ||!is_bool($v['paid']??null)||!is_int($trial)||$trial<0||$trial>$now+30*86400+300)
            throw new HttpError(400);
        $fp=hash('sha256',$id,true);
        $row=$this->query('SELECT * FROM beta_installations WHERE fingerprint=?',[[$fp]])->fetch(PDO::FETCH_ASSOC);
        if (!$row) {
            $serial='AR-'.implode('-',str_split(strtoupper(bin2hex(random_bytes(10))),4));
            $salt=bin2hex(random_bytes(24));
            $this->query('INSERT INTO beta_installations VALUES(?,?,?,?,?,?,?)',
                [$serial,[$fp],$v['platform'],$now,min($trial,$now+2592000),(int)$v['paid'],$salt]);
        } else {
            $serial=$row['serial'];
            $salt=$row['salt'];
            if ($v['paid']) $this->query('UPDATE beta_installations SET paid=1 WHERE serial=?',[$serial]);
        }
        $gift=$this->query('SELECT b.gifted,l.expires_at FROM beta_feedback b JOIN licenses l ON l.id=b.license_id
            WHERE b.serial=? AND l.revoked IS NULL AND l.expires_at>? AND l.device_hash=?',
            [$serial,$now,[$fp]])->fetch(PDO::FETCH_ASSOC);
        return ['serial'=>$serial,'code'=>!$v['paid']&&!empty($gift['gifted'])?self::gift($fp,$salt):null,
                'expires_at'=>$gift['expires_at']??null];
    }
    private function submit(array $v,int $now): array {
        if ($now>=self::END) throw new HttpError(410);
        $serial=$v['serial']??null;
        $a=$v['answers']??null;
        if (!is_string($serial)||!in_array($v['lang']??null,['uk','en'],true)||!is_array($a)
            ||array_keys($a)!==range(0,7)) throw new HttpError(400);
        $serial=strtoupper(trim($serial));
        if (!preg_match('/^AR(?:-[A-F0-9]{4}){5}$/D',$serial)) throw new HttpError(400);
        for ($i=0;$i<7;$i++) if (!is_string($a[$i])||(!preg_match('/^[1-5]$/D',$a[$i]) && !($i===1 && $a[$i]==='6' && ($v['revision']??null)===2))) throw new HttpError(400);
        if (!is_string($a[7])) throw new HttpError(400);
        $a[7]=preg_replace('/^\s+|\s+$/u','',$a[7]);
        if (!preg_match('/^.{150,2000}$/usD',$a[7])) throw new HttpError(400);
        $row=$this->query('SELECT * FROM beta_installations WHERE serial=?',[$serial])->fetch(PDO::FETCH_ASSOC);
        if (!$row) throw new HttpError(404);
        if ($this->query('SELECT 1 FROM beta_feedback WHERE serial=?',[$serial])->fetchColumn()) throw new HttpError(409);
        $fp=$row['fingerprint'];
        $license=$this->query('SELECT id,expires_at,revoked FROM licenses WHERE device_hash=?
            ORDER BY (revoked IS NULL) DESC, expires_at DESC LIMIT 1',[[$fp]])->fetch(PDO::FETCH_ASSOC);
        if ($license) {
            if ($license['revoked']!==null||$license['expires_at']<=$now) throw new HttpError(403);
            $id=$license['id'];
            if ($this->query('SELECT 1 FROM beta_feedback WHERE license_id=?',[$id])->fetchColumn()) throw new HttpError(409);
            $expiry=$license['expires_at']+31536000;
            $this->query('UPDATE licenses SET expires_at=? WHERE id=?',[$expiry,$id]);
        } else {
            if ($row['paid']||$row['trial_end']<=$now) throw new HttpError(403);
            $expiry=$row['trial_end']+31536000;
            $code=self::gift($fp,$row['salt']);
            $this->query('INSERT INTO licenses(code_hash,suffix,label,days,created,device_hash,activated,expires_at)
                VALUES(?,?,?,?,?,?,?,?)',[[hash('sha256',$code,true)],substr($code,-5),'Beta 2027 · '.substr($serial,-4),
                365,$now,[$fp],$now,$expiry]);
            $id=(int)$this->db->lastInsertId();
        }
        $this->query('INSERT INTO beta_feedback VALUES(?,?,?,?,?,?,?)',
            [$serial,$id,$now,$v['lang'],json_encode(($v['revision']??null)===2?[...$a,'v2']:$a,JSON_THROW_ON_ERROR),$expiry,(int)!$license]);
        return ['ok'=>true,'expires_at'=>$expiry];
    }
    private function reviews(mixed $page): array {
        if (!is_string($page)||!preg_match('/^\d{1,7}$/D',$page)) throw new HttpError(400);
        $rows=$this->query('SELECT b.serial,b.submitted,b.lang,b.answers,b.expiry,b.license_id,i.platform
            FROM beta_feedback b JOIN beta_installations i ON b.serial=i.serial
            ORDER BY b.submitted DESC,b.rowid DESC LIMIT 20 OFFSET ?',[(int)$page*20])->fetchAll(PDO::FETCH_ASSOC);
        foreach ($rows as &$r) $r['answers']=json_decode($r['answers'],true);
        return ['total'=>(int)$this->db->query('SELECT count(*) FROM beta_feedback')->fetchColumn(),'rows'=>$rows];
    }
}
