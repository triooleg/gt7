package com.apexradio.gt7;

import java.io.*;
import java.nio.file.Files;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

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
    void rectangle(Telemetry.Frame frame,int ms) {
        frame.x=.03f*(ms<9600?ms:ms<10000?9600:ms<19600?19600-ms:0);
        frame.z=.03f*(ms<9600?0:ms<10000?ms-9600:ms<19600?400:20000-ms);
    }
    void delayed(int stall,boolean catchUp,boolean bridge) {
        restart();
        for(int i=-12;i<=1200;i++){
            int t=(int)Math.round(i*1000d/60), ms=Math.floorMod(t,20000);
            Telemetry.Frame f=new Telemetry.Frame();
            f.carId=3;f.lap=t<0?1:2+t/20000;f.seq=i;f.lastLapMs=20000;
            f.speedKmh=(float)(2*Math.PI*100*3.6/20);
            double angle=2*Math.PI*ms/20000;
            f.x=(float)(100*Math.cos(angle));f.z=(float)(100*Math.sin(angle));
            f.driving=true;
            f.brake=(ms>=6000 && ms<7400)?1:0;
            f.throttle=ms<5800 || ms>=9600 ? 1 : ms>=8000?.5f:0;
            int delay=t<5450?0:catchUp?Math.max(0,5450+stall-t):stall;
            f.receivedNanos=(1000L+t+(bridge?0:delay))*1_000_000L;
            coach.accept(f,now=1000L+t+delay);
        }
        check(calls.stream().noneMatch(c->c.startsWith("brake:")));
        if(catchUp && stall<=1200){
            check(calls.stream().anyMatch(c->c.startsWith("gas:")));
            check(calls.stream().anyMatch(c->c.startsWith("full:")));
            check(calls.contains("lap:20000@21000"));
        }else check(calls.isEmpty());
    }
    void workerTest() throws InterruptedException {
        restart();
        CountDownLatch entered=new CountDownLatch(1),resume=new CountDownLatch(1),drained=new CountDownLatch(60);
        try(Coach.Worker worker=new Coach.Worker()){
            worker.offer(coach,null,()->{
                entered.countDown();
                try{resume.await();}catch(InterruptedException e){Thread.currentThread().interrupt();}
            });
            check(entered.await(2,TimeUnit.SECONDS));
            for(int i=0;i<60;i++)worker.offer(coach,null,drained::countDown);
            check(drained.getCount()==60);
            resume.countDown();
            check(drained.await(2,TimeUnit.SECONDS));
        }
    }
    void finishTest() {
        restart();
        Telemetry.Frame frame=new Telemetry.Frame();
        frame.driving=true;frame.carId=77;frame.lap=1;
        check(Coach.remaining(frame)==0);
        frame.totalLaps=12;
        check(Coach.remaining(frame)==12);
        frame.lap=13;
        check(Coach.remaining(frame)==0);
        // A straight, then braking, then a return leg. The first measured
        // lap creates the reference before the ten-to-go crossing.
        for(int t=-200;t<240000;t+=20){
            int ms=Math.floorMod(t,20000);
            frame.lap=t<0?1:2+t/20000;
            frame.lastLapMs=20000;
            frame.speedKmh=108;
            rectangle(frame,ms);
            frame.brake=ms>=9600&&ms<10000?1:0;
            frame.throttle=ms<9500||ms>=10300?1:0;
            frame.driving=frame.lap<=frame.totalLaps;
            coach.accept(frame,now=t);
        }
        List<String> summaries=new ArrayList<>();
        for(String call:calls)if(call.startsWith("finish:"))summaries.add(call);
        check(summaries.equals(Arrays.asList("finish:10@24500","finish:5@124500",
                "finish:3@164500","finish:2@184500","finish:1@204500")));
        check(calls.contains("brake:0@29100"));
        restart();
        coach.setLead(2000);
        for(int t=-200;t<11000;t+=20){
            int ms=Math.floorMod(t,20000);
            frame.lap=t<0?1:2;frame.totalLaps=3;frame.driving=true;
            rectangle(frame,ms);
            frame.throttle=1;frame.brake=0;
            coach.accept(frame,now=t);
        }
        check(calls.stream().noneMatch(c->c.startsWith("finish:")));
        check(calls.stream().anyMatch(c->c.startsWith("brake:")));
    }
    void tests() throws InterruptedException {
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
        delayed(581,true,false);
        delayed(581,true,true);
        delayed(581,false,false);
        delayed(1250,true,false);
        workerTest();
        finishTest();
        System.out.println("Coach: pedal timing, persistence, car and track isolation, pause, dropout and finish distance OK");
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
