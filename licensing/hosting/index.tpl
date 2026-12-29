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
$routes=['/'=>'GET','/discord'=>'GET','/chat'=>'GET','/healthz'=>'GET','/v1/stats'=>'GET','/v1/check'=>'POST','/v1/windows'=>'POST','/api/visit'=>'POST'];
if (ADMIN) {
    $routes=['/'=>'GET','/api/login'=>'POST','/api/logout'=>'POST','/api/credentials'=>'POST',
        '/api/licenses'=>($method==='POST'?'POST':'GET'),'/api/windows'=>'GET',
        '/api/windows/grant'=>'POST','/api/analytics'=>'GET'];
    if (preg_match('~^/api/licenses/([0-9]{1,18})/revoke$~D',$path,$match)) {
        $routes[$path]='POST';
        $revokeId=(int)$match[1];
    }
}
if (!isset($routes[$path])) fail_request(404);
if (($method==='HEAD'?'GET':$method)!==$routes[$path]) fail_request(405);
if ($path==='/' || $path==='/discord') {
    $pages=__PAGES__;
    $lang=language();
    $html=gzdecode(base64_decode($pages[$path.$lang]));
    if (($_GET['lang'] ?? null)===$lang) {
        setcookie('apex_lang',$lang,['expires'=>time()+31536000,'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax']);
    } elseif (!ADMIN && $lang==='en') {
        $html=str_replace(['href="/discord?lang=en','href="/?lang=en'],['href="/discord','href="/'],$html);
    }
    $nonce=strtr(base64_encode(random_bytes(24)),'+/','-_');
    $img=$path==='/discord'?' https://support.discord.com':'';
    header("Content-Security-Policy: default-src 'none'; script-src 'nonce-$nonce'; style-src 'nonce-$nonce'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; img-src 'self'$img; media-src 'self'");
    header("Content-Language: $lang");
    header('Vary: Cookie, Accept-Language');
    header('Content-Type: text/html; charset=utf-8');
    echo str_replace('__NONCE__',$nonce,$html);
    exit;
}
require dirname(__DIR__, 2).'/apex-private/api.php';
