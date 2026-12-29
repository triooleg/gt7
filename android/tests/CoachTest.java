package com.apexradio.gt7;

import java.io.*;
import java.nio.file.Files;
import java.util.*;

/** JVM test. The optional --replay mode consumes a local test stream, never a bundled lap. */
public class CoachTest {
    final File root;
    final List<String> calls=new ArrayList<>();
    long now;
    Coach coach;
    CoachTest(File dir) {
        root=dir;
        restart();
    }
    void restart() {
        calls.clear();
        coach=new Coach(root,(key,value)->calls.add(key+":"+value+"@"+now));
        coach.setLead(500);
    }
    void check(boolean ok) { if(!ok)throw new AssertionError(calls); }
    // 20 second circle with a braking zone and progressive gas.
    void run(int car,int offset,int from,int through,int pause) {
        for(int t=from;t<=through;t+=20) {
            int ms=Math.floorMod(t,20000);
            Telemetry.Frame f=new Telemetry.Frame();
            f.carId=car;f.lap=t<0?1:2+t/20000;
            f.lastLapMs=t==40000?19800:20000;f.speedKmh=(float)(2*Math.PI*100*3.6/20);
            double angle=2*Math.PI*ms/20000;
            f.x=offset+(float)(100*Math.cos(angle));
            f.z=(float)(100*Math.sin(angle));
            f.driving=true;f.paused=t==pause;
            f.brake=(ms>=6000 && ms<7400)?1:0;
            f.throttle=ms<5800 || ms>=9600 ? 1 : ms>=8000?.5f:0;
            coach.accept(f,now=t);
        }
    }
    void tests() {
        run(3,0,-500,19980,-1);
        check(calls.equals(Arrays.asList("learn:0@0")));
        run(3,0,20000,32000,-1);
        check(coach.state().equals("ready"));
        check(calls.equals(Arrays.asList("learn:0@0","best:20000@20000","brake:0@25480","gas:0@27480","full:0@29080")));
        run(3,0,32020,40000,-1);
        check(calls.contains("best:19800@40000"));
        restart();
        run(3,0,-200,11000,-1);
        check(calls.size()==3 && calls.get(0).startsWith("brake"));
        run(3,0,11020,40000,-1);
        check(calls.contains("lap:20000@20000"));
        check(calls.contains("lap:19800@40000"));
        restart();
        run(4,0,-200,10000,-1);
        check(calls.size()==1 && coach.state().equals("learning"));
        restart();
        run(3,500,-200,10000,-1);
        check(calls.size()==1 && coach.state().equals("learning"));
        restart();
        run(3,0,-200,11000,5000);
        check(calls.isEmpty() && coach.state().equals("learning"));
        restart();
        run(3,0,-200,4000,-1);
        run(3,0,5200,11000,-1);
        check(calls.isEmpty());
        restart();
        run(3,0,-200,4000,-1);
        coach.accept(null,4010);
        run(3,0,4020,11000,-1);
        check(calls.isEmpty());
        System.out.println("Coach: pedal timing, persistence, car and track isolation, pause and dropout OK");
    }
    void replay() throws IOException {
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in));
        for(String line;(line=in.readLine())!=null;) {
            String[] values=line.split(",");
            Telemetry.Frame f=new Telemetry.Frame();
            f.driving=true;
            now=Long.parseLong(values[0]);f.lap=Integer.parseInt(values[1]);f.carId=Integer.parseInt(values[2]);
            f.lastLapMs=Integer.parseInt(values[3]);f.x=Float.parseFloat(values[4]);f.z=Float.parseFloat(values[5]);
            f.speedKmh=Float.parseFloat(values[6]);f.brake=Float.parseFloat(values[7]);f.throttle=Float.parseFloat(values[8]);
            coach.accept(f,now);
        }
        System.out.println(calls);
        for(String key:new String[]{"brake","gas","full","best"})
            check(calls.stream().anyMatch(c->c.startsWith(key+":")));
    }
    public static void main(String[] args) throws Exception {
        File dir=Files.createTempDirectory("apex-coach").toFile();
        try {
            CoachTest t=new CoachTest(dir);
            if(args.length==1 && "--replay".equals(args[0]))t.replay();
            else t.tests();
        } finally {
            File sub=new File(dir,"coach");
            File[] files=sub.listFiles();
            if(files!=null) for(File file:files)filesafe(file);
            filesafe(sub);filesafe(dir);
        }
    }
    private static void filesafe(File file) { if(file.exists()&&!file.delete())throw new AssertionError("Cleanup failed"); }
}
