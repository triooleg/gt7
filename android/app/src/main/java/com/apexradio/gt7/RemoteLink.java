package com.apexradio.gt7;

import java.io.IOException;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Only accept a single encodeURIComponent(location.origin) value with an explicit port.
 * Never trim, decode twice or inherit the manual entry form's defaults. */
final class RemoteLink {
    private static final Pattern LINK=Pattern.compile(
        "apexradio://remote[?]url=(https?)%3[Aa]%2[Ff]%2[Ff]([0-9.]{7,15})%3[Aa]([1-9][0-9]{0,4})");

    static String parse(String raw){
        if(raw==null||raw.length()>100)return null;
        Matcher match=LINK.matcher(raw);
        if(!match.matches()||Integer.parseInt(match.group(3))>65535)return null;
        try{Telemetry.privateAddress(match.group(2));}
        catch(IOException e){return null;}
        return match.group(1)+"://"+match.group(2)+":"+match.group(3);
    }
}
