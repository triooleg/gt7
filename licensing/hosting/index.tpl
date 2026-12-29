<?php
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
if (!isset($routes[$path])) fail_request(404);
if (($method==='HEAD'?'GET':$method)!==$routes[$path]) fail_request(405);
if ($path==='/' || $path==='/discord') {
    $pages=__PAGES__;
    $lang=language();
    $html=gzdecode(base64_decode($pages[$path.$lang]));
    if (($_GET['lang'] ?? null)===$lang) {
        setcookie('apex_lang',$lang,['expires'=>time()+31536000,'path'=>'/','secure'=>true,'httponly'=>true,'samesite'=>'Lax']);
    } elseif ($lang==='en') {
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
if ($path==='/api/visit' && ($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin')!=='same-origin') fail_request(403);
$options=[
    CURLOPT_RETURNTRANSFER=>true, CURLOPT_FOLLOWLOCATION=>false,
    CURLOPT_SSL_VERIFYHOST=>2, CURLOPT_SSL_VERIFYPEER=>true,
    CURLOPT_CONNECTTIMEOUT=>3, CURLOPT_TIMEOUT=>6,
    CURLOPT_HTTPHEADER=>['Content-Type: application/json','Accept-Language: '.language(),'Expect:']
];
if ($method==='POST') {
    if (strtolower(trim(explode(';',$_SERVER['CONTENT_TYPE'] ?? '')[0]))!=='application/json') fail_request(415);
    $body=file_get_contents('php://input',false,null,0,2048);
    if ($body===false || strlen($body)>=2048) fail_request(413);
    $options[CURLOPT_POST]=true;
    $options[CURLOPT_POSTFIELDS]=$body;
}
$ch=curl_init('https://admin-ap-radio.yoleotard.com/relay'.$path);
curl_setopt_array($ch,$options);
$result=curl_exec($ch);
$status=curl_getinfo($ch,CURLINFO_HTTP_CODE);
if ($result===false) fail_request(502);
if ($path==='/chat' && $status===302) {
    $target=curl_getinfo($ch,CURLINFO_REDIRECT_URL);
    if (!preg_match('!^https://t\.me/(?:\+[A-Za-z0-9_-]{12,64}|[A-Za-z][A-Za-z0-9_]{4,31})$!D',$target)) fail_request(502);
    header('Location: '.$target,true,302);
    exit;
}
if ($status>=400 && $status<=599) fail_request($status);
if ($status===204) fail_request(204);
if ($status!==200 || $path==='/chat' || !is_object(json_decode($result))) fail_request(502);
header('Content-Type: application/json; charset=utf-8');
echo $result;
