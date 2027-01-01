package com.apexradio.gt7;

import java.time.Instant;
import java.time.ZoneId;
import java.time.ZonedDateTime;

public final class BetaInstallTest {
    static void require(boolean value) {
        if (!value) throw new AssertionError();
    }
    public static void main(String[] args) {
        String number = "AR-1111-2222-3333-4444-ABCD";
        String key = "AR" + new String(new char[30]).replace('\0', 'A');
        require(BetaInstall.serialValid(number));
        require(!BetaInstall.serialValid(key));
        require(!BetaInstall.serialValid(null));
        require(!BetaInstall.serialValid(number + "X"));
        require(!BetaInstall.serialValid(number.replace('1', 'Z')));
        require(BetaInstall.trialUntil(true, 100, 50) == 0);
        require(BetaInstall.trialUntil(false, 100, 100) == 0);
        require(BetaInstall.trialUntil(false, 100, 50) == 100);
        require(BetaInstall.needsCheck(false, 100, 200, 50, key));
        require(!BetaInstall.needsCheck(false, 100, 200, 50, number));
        require(!BetaInstall.needsCheck(false, 100, 200, 50, null));
        require(!BetaInstall.needsCheck(false, 100, 100, 50, key));
        require(!BetaInstall.needsCheck(false, 100, 200, 200, key));
        require(BetaInstall.needsCheck(true, 100, 200, 50, null));
        require(!BetaInstall.needsCheck(true, 100, 100, 50, null));
        require(!BetaInstall.needsCheck(true, 100, Long.MAX_VALUE, 50, null));
        require(BetaInstall.SURVEY_CLOSE == ZonedDateTime.of(2027,3,2,0,0,0,0,
                ZoneId.of("Europe/Kyiv")).toEpochSecond());
        require(BetaInstall.POLL_END == Instant.parse("2027-04-02T00:00:00Z").getEpochSecond());
        System.out.println("BetaInstall OK");
    }
}
