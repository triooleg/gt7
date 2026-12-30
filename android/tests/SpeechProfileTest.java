package com.apexradio.gt7;

import java.io.*;
import java.net.*;
import java.nio.file.Files;
import java.util.concurrent.atomic.AtomicInteger;

/** JVM test. Optional arguments: folder with official base archives, then Ukrainian small ZIP. */
public final class SpeechProfileTest {
    static void check(boolean ok){if(!ok)throw new AssertionError();}
    static final long MB=SpeechProfile.MIB;

    static void decision(File root)throws Exception{
        SpeechProfile p=new SpeechProfile();
        p.abi=p.arm64=p.wide=true;p.cores=8;
        p.available=3200*MB;p.threshold=128*MB;p.total=11000*MB;
        p.disk=900*MB;p.benchMs=9;p.bytes=100;
        SpeechModel larger=new SpeechModel(root,"uk",true);
        p.evaluate(true);
        check("premium".equals(p.tier)&&"ok".equals(p.reason));
        check(p.preferSmall(larger,true)&&!p.preferSmall(larger,false));
        p.disk=500*MB;check(!p.preferSmall(larger,true));p.disk=900*MB;
        p.arm64=false;check(!p.preferSmall(larger,true));p.arm64=true;
        p.installed=true;check(!p.preferSmall(larger,true));p.installed=false;
        p.total=5500*MB;p.evaluate(true);
        check("standard".equals(p.tier)&&!p.preferSmall(larger,true));
        p.total=3200*MB;p.evaluate(true);check("lite".equals(p.tier));
        p.busy=true;p.evaluate(true);check("busy".equals(p.reason));p.busy=false;
        p.abi=false;p.evaluate(true);check("abi".equals(p.reason));p.abi=true;
        p.thermal=3;p.evaluate(true);check("hot".equals(p.reason));p.thermal=0;
        p.low=true;p.evaluate(true);check("memory".equals(p.reason));p.low=false;
        p.benchMs=201;p.evaluate(true);check("slow".equals(p.reason));p.benchMs=5;
        p.evaluate(false);check("wifi".equals(p.reason));
        p.disk=100*MB;p.evaluate(true);check("space".equals(p.reason));
        p.installed=true;p.bytes=0;p.evaluate(false);check("ok".equals(p.reason));
        p.small=true;p.available=800*MB;p.evaluate(true);check("memory".equals(p.reason));
        AtomicInteger calls=new AtomicInteger();
        check(SpeechProfile.benchmark(()->calls.incrementAndGet()>=3)==0);
        check(SpeechProfile.benchmark(()->false)>0);
    }

    static class Offline implements SpeechModel.Observer{
        public void check()throws InterruptedIOException{}
        public void progress(int percent){}
        public HttpURLConnection open(URL url){throw new AssertionError("network");}
    }

    static void archive(File root,File source,String lang,boolean small)throws Exception{
        SpeechModel model=new SpeechModel(root,lang,small);
        check(model.remaining()==source.length());
        String filename=small?"vosk-model-small-uk-v3-small.zip":source.getName();
        File zip=new File(root,filename);
        File part=new File(root,filename.replace(".zip",".part"));
        Files.write(zip.toPath(),new byte[]{1,2,3});
        try{model.prepare(new Offline());throw new AssertionError("corrupt archive");}
        catch(IOException expected){check(!zip.exists());}
        // A cancelled first attempt must preserve only a resumable partial archive.
        Offline download=new Offline(){
            private boolean cancel=true;
            @Override public void check()throws InterruptedIOException{
                if(cancel&&part.length()>0){cancel=false;throw new InterruptedIOException();}
            }
            @Override public HttpURLConnection open(URL url){
                SpeechProfileTest.check(url.getPath().endsWith("/"+filename));
                return new HttpURLConnection(url){
                    final long offset=part.length();
                    @Override public void connect(){}
                    @Override public void disconnect(){}
                    @Override public boolean usingProxy(){return false;}
                    @Override public int getResponseCode(){
                        if(offset==0)return 200;
                        SpeechProfileTest.check(("bytes="+offset+"-").equals(getRequestProperty("Range")));
                        return 206;
                    }
                    @Override public String getHeaderField(String k){
                        return "bytes "+offset+"-"+(source.length()-1)+"/"+source.length();
                    }
                    @Override public long getContentLengthLong(){return source.length()-offset;}
                    @Override public InputStream getInputStream()throws IOException{
                        FileInputStream in=new FileInputStream(source);
                        in.getChannel().position(offset);return in;
                    }
                };
            }
        };
        try{model.prepare(download);throw new AssertionError("cancel");}
        catch(InterruptedIOException expected){check(part.length()>0&&model.remaining()==source.length()-part.length());}
        File installed=model.prepare(download);
        check(!part.exists()&&model.installed()&&model.remaining()==0);
        if(small){
            model.rejected();check(!installed.exists()&&model.failedProbe());
            check(new SpeechModel(root,"uk").installed());
        }else{
            model.accepted();model.rejected();
            check(model.prepare(new Offline()).equals(installed));
        }
        System.out.println("Digest, cancellation, resume and "+(small?"rollback":"offline reuse")+" OK "+filename);
    }

    public static void main(String[] args)throws Exception{
        File root=Files.createTempDirectory("profile-check-").toFile();
        try{
            decision(root);
            System.out.println("Device tiers and admission guards OK");
            if(args.length>0)for(String lang:new String[]{"ru","en","uk"}){
                File[] zips=new File(args[0]).listFiles(f->f.getName().startsWith("vosk-model-small-"+lang)
                    &&f.getName().endsWith(".zip")&&!f.getName().endsWith("v3-small.zip"));
                check(zips!=null&&zips.length==1);
                archive(root,zips[0],lang,false);
            }
            if(args.length>1)archive(root,new File(args[1]),"uk",true);
            if(args.length>0)for(String lang:new String[]{"ru","en","uk"})check(new SpeechModel(root,lang).installed());
        }finally{SpeechModel.remove(root);}
    }
}
