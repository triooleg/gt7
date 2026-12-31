package com.apexradio.gt7;

import java.io.*;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** One instance per receiver. Only the serial worker accesses reference files. */
public final class Coach {
    public interface Listener { void onCue(String key, int value); }
    private static final int FORMAT = 0x41524331, LIMIT = 36000;
    private final File dir;
    private final Listener listener;
    private volatile int lead = 550;
    private volatile boolean ready;
    private int car, lap;
    private long last, start;
    private int seq;
    private long sampleNs, burstNs;
    private boolean fresh;
    private Telemetry.Frame source;
    private float x, z;
    private boolean announced;
    private boolean finishCalled;
    private int nextFinishCheck;
    private List<Point> trace;
    private final List<Reference> candidates = new ArrayList<>();

    public Coach(File dir, Listener listener) {
        this.dir = new File(dir, "coach");
        this.listener = listener;
    }

    public String state() { return ready ? "ready" : "learning"; }
    Telemetry.Frame source() { return source; }
    long sampleNanos() { return sampleNs; }
    public void setLead(int ms) { lead = Math.max(0, Math.min(2000, ms)); }

    // Never let reference reads, atomic saves or a slow TTS callback block UDP.
    // Sequence continuity is rechecked after any overflow.
    static final class Worker implements AutoCloseable {
        private final ThreadPoolExecutor queue = new ThreadPoolExecutor(1,1,0,TimeUnit.SECONDS,
                new ArrayBlockingQueue<Runnable>(180),new ThreadPoolExecutor.DiscardOldestPolicy());
        void offer(Coach coach, Telemetry.Frame f, Runnable updated) {
            queue.execute(()->{
                coach.accept(f,System.nanoTime()/1_000_000L);
                updated.run();
            });
        }
        public void close() { queue.shutdownNow(); }
    }

    private static float distance(float x, float z) {
        return (float)Math.sqrt(x*x + z*z);
    }

    private static final class Point {
        final float x, z, speed, brake, gas, s;
        final int ms;
        Point(float x, float z, float speed, float brake, float gas, int ms, Point prev) {
            this.x=x; this.z=z; this.speed=speed; this.brake=brake; this.gas=gas; this.ms=ms;
            s = prev==null ? 0 : prev.s + distance(x-prev.x,z-prev.z);
        }
        boolean active(String key) {
            if ("brake".equals(key)) return brake > .10f;
            return brake < .15f && gas >= ("gas".equals(key) ? .10f : .95f);
        }
    }

    private static final class Mark {
        final Point p;
        final String key;
        Mark(Point p, String key) { this.p=p; this.key=key; }
    }

    private static final class Reference {
        final File file;
        final int time;
        final List<Point> points;
        final List<Mark> marks = new ArrayList<>();
        int index, next;
        float position;
        Reference(File file, int time, List<Point> points) {
            this.file=file; this.time=time; this.points=points;
            // Require sustained pedal engagement. Do not turn brief downshift blips
            // or a direct jump to full throttle into two overlapping commands.
            String expected="brake";
            int previous=-1000;
            for(int i=1;i<points.size();i++) {
                Point p=points.get(i);
                Point before=points.get(i-1);
                String key=p.active("brake") && !before.active("brake") ? "brake" : expected;
                if (p.ms-previous<350 || !p.active(key) || before.active(key)) continue;
                int hold="brake".equals(key)?100:"gas".equals(key)?150:350;
                int j=i;
                while (j<points.size() && points.get(j).active(key) && points.get(j).ms-p.ms<hold) j++;
                if (j==points.size() || !points.get(j).active(key)) continue;
                marks.add(new Mark(p,key));
                previous=p.ms;
                expected="brake".equals(key)?"gas":"gas".equals(key)?"full":"brake";
                if ("full".equals(expected) && p.gas>=.95f) expected="brake";
            }
        }

        // Project onto a short forward window to avoid matching the opposite side of a hairpin.
        boolean follow(float x, float z) {
            float best=Float.MAX_VALUE, projected=position;
            int match=index;
            for(int i=Math.max(0,index-3);i+1<points.size();i++) {
                Point a=points.get(i), b=points.get(i+1);
                if(a.s-position>55)break;
                float dx=b.x-a.x, dz=b.z-a.z;
                float u=Math.max(0,Math.min(1,((x-a.x)*dx+(z-a.z)*dz)/Math.max(.001f,dx*dx+dz*dz)));
                float error=distance(x-a.x-u*dx,z-a.z-u*dz);
                if(error<best) {best=error; match=i; projected=a.s+u*(b.s-a.s);}
            }
            if(best>18)return false;
            index=match;
            position=Math.max(position,projected);
            return true;
        }

        String cue(Telemetry.Frame f, int lead) {
            if(f.speedKmh<15)return null;
            while(next<marks.size()) {
                Mark m=marks.get(next);
                float remaining=m.p.s-position;
                if(remaining < -1) {next++;continue;}
                // Scale the anticipation distance with current speed and reference deceleration.
                float eta=remaining*7200f/(f.speedKmh+m.p.speed);
                if(eta>lead+20)return null;
                boolean brake="brake".equals(m.key), gas="gas".equals(m.key);
                if(!brake && next+1<marks.size() && "brake".equals(marks.get(next+1).key)
                        && marks.get(next+1).p.ms-m.p.ms<800) {next++;continue;}
                if(!brake && (f.brake>.35f || (!gas && (f.brake>.05f || f.throttle<.10f))))return null;
                next++;
                if(brake?f.brake>.1f:f.throttle>=(gas?.1f:.95f))continue;
                return m.key;
            }
            return null;
        }

        // Only use the basic (no panel) TTS on a verified straight. Check both
        // speed and reference time, since the driver may be faster this lap.
        boolean clearStraight(Telemetry.Frame f, int lead) {
            if(f.speedKmh<80 || f.throttle<.92f || f.brake>.02f || index<10)return false;
            Point p=points.get(index), prev=points.get(index-10);
            float dx=p.x-prev.x,dz=p.z-prev.z,base=distance(dx,dz);
            if(base<5)return false;
            int horizon=lead+3900;
            float required=horizon*f.speedKmh/3600f;
            int from=index;
            while(from>0 && p.ms-points.get(from).ms<1500)from--;
            if(p.ms-points.get(from).ms<1500)return false;
            for(int i=from;i<points.size();i++){
                Point sample=points.get(i);
                if(sample.brake>.02f || sample.gas<.90f)return false;
                float sx=sample.x-p.x, sz=sample.z-p.z;
                if(Math.abs(sx*dz-sz*dx)>base*4 || i>index && sx*dx+sz*dz<0)return false;
                if(sample.s-position>=required && sample.ms-p.ms>=horizon)return true;
            }
            return false;
        }
    }

    static int remaining(Telemetry.Frame f) {
        if(f==null || (!f.driving&&!f.paused) || f.lap<1 || f.totalLaps<f.lap)return 0;
        return f.totalLaps-f.lap+1;
    }

    private void clearLap() {
        trace=null; ready=false; candidates.clear();
    }

    private void announce(String key,int value) {
        if(fresh)listener.onCue(key,value);
    }

    public void accept(Telemetry.Frame f, long nowMs) {
        if(f==null || f.paused || !f.driving || f.carId<=0 || f.lap<1 ||
                !(f.speedKmh>=0 && f.speedKmh<=1500 && Math.abs(f.x)<1000000 && Math.abs(f.z)<1000000
                && f.brake>=0 && f.brake<=1 && f.throttle>=0 && f.throttle<=1)) {
            clearLap(); lap=0; burstNs=0; return;
        }
        source=f;
        long received=f.receivedNanos==0?nowMs*1_000_000L:f.receivedNanos;
        int steps=f.seq-seq; // Unsigned rollover is intentional.
        seq=f.seq;
        boolean sameStream=car==f.carId && lap>0 && f.lap>=lap;
        boolean sequenced=f.receivedNanos!=0 && steps>=1 && steps<=13;
        long stamp=received;
        if(sameStream && sequenced && received>sampleNs && received-sampleNs<=1_200_000_000L)
            stamp=Math.min(received,sampleNs+Math.round(steps*1_000_000_000d/59.94));
        if(received-stamp<=40_000_000L)burstNs=0;
        else if(burstNs==0)burstNs=received;
        else if(received-burstNs>100_000_000L){
            // A real source stall does not deliver a catch-up burst.
            stamp=received;
            burstNs=0;
        }
        sampleNs=stamp;
        fresh=nowMs*1_000_000L-stamp<=180_000_000L;
        nowMs=stamp/1_000_000L;
        long elapsed=nowMs-last;
        boolean continuity=f.receivedNanos==0 ? f.gap>=0 && f.gap<=12 : sequenced;
        boolean continuous=sameStream && continuity && elapsed>=0 && elapsed<=500 &&
                distance(x-f.x,z-f.z)<15+elapsed*(f.speedKmh+60)/3600f;
        boolean crossing=continuous && f.lap==lap+1;
        if(!continuous || (lap!=f.lap && !crossing)) {
            clearLap();
            if(car!=f.carId || f.lap<lap)announced=false;
        }
        last=nowMs; x=f.x; z=f.z; car=f.carId; lap=f.lap;
        if(crossing) {
            boolean completed=finish(f.lastLapMs, nowMs-start);
            clearLap();
            start=nowMs;
            trace=new ArrayList<>();
            finishCalled=false;
            nextFinishCheck=4500;
            load();
            if(!completed && candidates.isEmpty() && !announced && fresh) {
                announce("learn",0);
                announced=true;
            }
        }
        if(trace==null)return;
        if(f.speedKmh<3 || trace.size()>=LIMIT || nowMs-start>1800000) {clearLap();return;}
        Point prev=trace.isEmpty()?null:trace.get(trace.size()-1);
        int ms=(int)(nowMs-start);
        if(prev==null || ms-prev.ms>=40)trace.add(new Point(x,z,f.speedKmh,f.brake,f.throttle,ms,prev));
        Iterator<Reference> it=candidates.iterator();
        while(it.hasNext())if(!it.next().follow(x,z))it.remove();
        ready=candidates.size()==1 && candidates.get(0).position>=100;
        if(ready) {
            Reference ref=candidates.get(0);
            // Consume expired markers silently, otherwise the first fresh packet repeats them late.
            String cue=ref.cue(f,lead);
            if(cue!=null)announce(cue,0);
            else if(fresh && !finishCalled && ms>=nextFinishCheck){
                nextFinishCheck=ms+250;
                int left=remaining(f);
                if((left==10 || left==5 || left==3 || left==2 || left==1)
                        && ref.clearStraight(f,lead)){
                    finishCalled=true;
                    announce("finish",left);
                }
            }
        }
    }

    private boolean finish(int ms,long elapsed) {
        if(trace==null || ms<10000 || Math.abs(ms-elapsed)>Math.max(750,ms/100) || trace.size()<100)return false;
        Point first=trace.get(0), end=trace.get(trace.size()-1);
        if(end.s<250 || distance(x-first.x,z-first.z)>24)return false;
        Reference old=null;
        for(Reference r:candidates) {
            float length=r.points.get(r.points.size()-1).s;
            if(Math.abs(length-end.s)<length*.05f && r.position>length*.97f && (old==null || old.time>r.time))old=r;
        }
        boolean best=old==null || ms<old.time;
        announce(best?"best":"lap",ms);
        if(best)save(ms, old);
        return true;
    }

    private void load() {
        File[] files=dir.listFiles();
        if(files==null)return;
        for(File file:files) {
            if(!file.getName().startsWith(car+"-") || !file.getName().endsWith(".lap"))continue;
            try(DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(file)))) {
                if(in.readInt()!=FORMAT || in.readInt()!=car)continue;
                int duration=in.readInt(), n=in.readInt();
                if(n<100 || n>LIMIT || duration<10000 || duration>1801000)continue;
                List<Point> points=new ArrayList<>();
                Point p=null;
                for(int i=0;i<n;i++) {
                    p=new Point(in.readFloat(),in.readFloat(),in.readFloat(),in.readFloat(),in.readFloat(),in.readInt(),p);
                    if(i==0 && distance(x-p.x,z-p.z)>24)break;
                    points.add(p);
                }
                if(points.size()==n)candidates.add(new Reference(file,duration,points));
            }catch(IOException ignored) { /* Drop incomplete profiles. */ }
        }
    }

    private void save(int ms, Reference old) {
        if(!dir.isDirectory() && !dir.mkdirs())return;
        File temp=null;
        try {
            temp=File.createTempFile(car+"-p",".tmp",dir);
            try(DataOutputStream out=new DataOutputStream(new BufferedOutputStream(new FileOutputStream(temp)))) {
                out.writeInt(FORMAT);out.writeInt(car);out.writeInt(ms);out.writeInt(trace.size());
                for(Point p:trace) {
                    out.writeFloat(p.x);out.writeFloat(p.z);out.writeFloat(p.speed);
                    out.writeFloat(p.brake);out.writeFloat(p.gas);out.writeInt(p.ms);
                }
            }
            File target=old==null?new File(dir,temp.getName()+".lap"):old.file;
            // Files share a directory. Keep the previous reference intact on an interrupted save.
            Files.move(temp.toPath(),target.toPath(),StandardCopyOption.ATOMIC_MOVE,StandardCopyOption.REPLACE_EXISTING);
        }catch(IOException ignored) {if(temp!=null)temp.delete();}
    }
}
