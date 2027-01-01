<?php
const ADMIN = __ADMIN__;
umask(0077);
ini_set('display_errors','0');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');
header('X-Frame-Options: DENY');
header('Referrer-Policy: no-referrer');
function fail_request($code) {
    http_response_code($code);
    exit;
}
function language() {
    foreach ([$_GET['lang'] ?? null, $_COOKIE['apex_lang'] ?? null] as $choice) {
        if (in_array($choice,['uk','en'],true)) return $choice;
    }
    if (ADMIN) return 'uk';
    $best=0;
    $lang='en';
    foreach (explode(',',strtolower($_SERVER['HTTP_ACCEPT_LANGUAGE'] ?? '')) as $item) {
        if (!preg_match('/^([a-z]{1,8})(?:-[a-z0-9]{1,8})*(?:\s*;\s*q=(0(?:\.\d*)?|1(?:\.0*)?))?$/D',trim($item),$matches)) continue;
        $q=(float)($matches[2] ?? 1);
        if ($q>$best) {
            $best=$q;
            $lang=in_array($matches[1],['uk','ru'],true)?'uk':'en';
        }
    }
    return $lang;
}
$path=explode('?',$_SERVER['REQUEST_URI'],2)[0];
$method=$_SERVER['REQUEST_METHOD'];
$isPage=in_array($path,__HTML_PATHS__,true);
if (ADMIN || !$isPage || ($path==='/beta' && time()>=BetaCampaign::END)) {
    header('X-Robots-Tag: noindex');
}
$routes=['/'=>'GET','/beta'=>'GET','/v1/beta-install'=>'POST','/api/v1/beta'=>'POST','/discord'=>'GET','/chat'=>'GET','/healthz'=>'GET','/v1/stats'=>'GET','/v1/check'=>'POST','/v1/windows'=>'POST','/api/visit'=>'POST'];
if (ADMIN) {
    $routes=['/'=>'GET','/api/beta'=>'GET','/api/login'=>'POST','/api/logout'=>'POST','/api/credentials'=>'POST',
        '/api/licenses'=>($method==='POST'?'POST':'GET'),'/api/windows'=>'GET',
        '/api/windows/grant'=>'POST','/api/analytics'=>'GET'];
    if (preg_match('~^/api/licenses/([0-9]{1,18})/revoke$~D',$path,$match)) {
        $routes[$path]='POST';
        $revokeId=(int)$match[1];
    }
}
if ($isPage) $routes[$path]='GET';
if (!isset($routes[$path])) fail_request(404);
if (($method==='HEAD'?'GET':$method)!==$routes[$path]) fail_request(405);
if ($isPage) {
    $pages=__PAGES__;
    $lang=language();
    $html=gzdecode(base64_decode($pages[$path.$lang]));
    if (($_GET['lang'] ?? null)===$lang) {
        setcookie('apex_lang',$lang,['expires'=>time()+31536000,'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax']);
    } elseif (!ADMIN && in_array($path,['/','/discord','/beta'],true) && $lang==='en') {
        $html=str_replace(['href="/discord?lang=en','href="/?lang=en'],['href="/discord','href="/'],$html);
    }
    if (time()>=BetaCampaign::END) $html=str_replace('data-end="2027-03-01T22:00:00Z"','data-end="1970-01-01T00:00:00Z"',$html);
    $nonce=strtr(base64_encode(random_bytes(24)),'+/','-_');
    $img=$path==='/discord'?' https://support.discord.com':'';
    $ga=!ADMIN && $path!=='/beta';
    $collect=$ga?' https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com':'';
    $img.=$collect;
    header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; style-src 'nonce-$nonce'; connect-src 'self'$collect; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; img-src 'self'$img; media-src 'self'");
    header("Content-Language: $lang");
    header('Vary: Cookie, Accept-Language');
    header('Content-Type: text/html; charset=utf-8');
    echo str_replace('__NONCE__',$nonce,$html);
    exit;
}
if (in_array($path,['/api/beta','/v1/beta-install','/api/v1/beta'],true)) {
    final class HttpError extends RuntimeException {
        public function __construct(int $status) { parent::__construct('', $status); }
    }
    try {
        $private=dirname(__DIR__,2).'/apex-private/';
        require $private.'Auth.php';
        if (!is_file($private.'licenses.sqlite3')) fail_request(503);
        $db=new PDO('sqlite:'.$private.'licenses.sqlite3',null,null,[
            PDO::ATTR_TIMEOUT=>5,PDO::ATTR_ERRMODE=>PDO::ERRMODE_EXCEPTION
        ]);
        if (ADMIN) {
            (new Auth($db))->authorize($path);
            $data=$_GET;
        } else {
            Auth::limit($db,$path,$path==='/v1/beta-install'?120:20);
            if (strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE']??'')[0]))!=='application/json') fail_request(415);
            $raw=file_get_contents('php://input',false,null,0,32769);
            if ($raw===false||strlen($raw)>32768) fail_request(413);
            $data=json_decode($raw,true,8);
            if (!is_array($data)) fail_request(400);
        }
        $result=(new BetaCampaign($db))->handle($path,$data);
        header('Content-Type: application/json; charset=utf-8');
        echo json_encode($result,JSON_THROW_ON_ERROR);
        exit;
    } catch(HttpError $e) {fail_request($e->getCode());}
    catch(Throwable $e) {fail_request(503);}
}
require dirname(__DIR__, 2).'/apex-private/api.php';
__BETA__
