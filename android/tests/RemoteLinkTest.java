package com.apexradio.gt7;

public final class RemoteLinkTest {
    private static void check(String raw,String expected){
        String url=RemoteLink.parse(raw);
        if(expected==null?url!=null:!expected.equals(url))throw new AssertionError("Remote origin mismatch");
    }
    public static void main(String[] args){
        String prefix="apexradio://remote?url=";
        String http="http%3A%2F%2F",address="192.168.1.10%3A8787";
        String link=prefix+http+address;
        check(link,"http://192.168.1.10:8787");
        check(prefix+"https%3a%2f%2f10.0.0.1%3a443","https://10.0.0.1:443");
        check(prefix+http+"172.31.0.1%3A65535","http://172.31.0.1:65535");
        check(prefix+http+"172.16.0.1%3A80","http://172.16.0.1:80");
        for(String value:new String[]{null,"",prefix,link+"#pin",link+"&pin=123456",link+"/",
                link+"%2F",link+"%3Fpin%3D1",link+"&url="+http+address,link+"\n"," "+link,
                link.replace("remote?","remote/?"),link.replace("remote?","remote:12?"),
                prefix+"http://192.168.1.10:8787",prefix+address,prefix+http+"user%3Apass%40"+address,
                prefix+http+"192.168.1.10",prefix+http+"localhost%3A80",prefix+http+"192.168.1.10%253A80",
                link.replace("http","file"),link.replace("http","HTTP"),link.replace("url=","URL=")})check(value,null);
        for(String host:new String[]{"127.0.0.1","172.32.0.1","172.15.255.255","8.8.8.8","192.168.01.2",
                "169.254.1.2","10.0.0.256","192.168.0.","10.0.1","3232235777","0.0.0.0"})
            check(prefix+http+host+"%3A8787",null);
        for(String port:new String[]{"","0","00080","65536","999999","-1","443%00"})check(link.replace("8787",port),null);
        System.out.println("Strict private remote links OK");
    }
}
