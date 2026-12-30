package com.apexradio.gt7;

import java.io.*;
import java.net.*;
import java.security.*;
import java.util.zip.*;

/** Selected models in private no-backup storage. Only our fixed URL + digest pairs are accepted. */
final class SpeechModel {
    static final long SPACE=320_000_000L;
    private final File root;
    final String lang;
    final long size;
    final boolean small;
    private final String name,hash;
    interface Observer {
        void check() throws InterruptedIOException;
        void progress(int percent);
        default HttpURLConnection open(URL url)throws IOException{return (HttpURLConnection)url.openConnection();}
    }
    SpeechModel(File root,String language){this(root,language,false);}
    SpeechModel(File root,String language,boolean small){
        this.small=small;
        this.root=root;lang=language;
        if(small){
            if(!"uk".equals(lang))throw new IllegalArgumentException();
            name="vosk-model-small-uk-v3-small";
            size=143914407L;
            hash="ee05b6a8c796c53c61cd1c821d38e897e5bd67b4d691d8797ec8f9e5100d4247";
            return;
        }
        switch(language){
            case "uk":size=77622640L;
                name="vosk-model-small-uk-v3-nano";
                hash="d6b50be0a2d20f891720f3a83c98290bb2d396fd666142dbf716e8ad302f8233";break;
            case "ru":size=46236750L;
                name="vosk-model-small-ru-0.22";
                hash="961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4";break;
            case "en":size=41205931L;
                name="vosk-model-small-en-us-0.15";
                hash="30f26242c4eb449f948e42cb302dd7a686cb29a3423a8367f99ff41780942498";break;
            default:throw new IllegalArgumentException();
        }
    }
    static void remove(File file)throws IOException{
        File[] children=file.listFiles();
        if(children!=null)for(File child:children)remove(child);
        if(file.exists()&&!file.delete())throw new IOException();
    }
    private static void mkdir(File dir)throws IOException{
        if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
    }
    private File directory(){return new File(root,name+"-"+hash.substring(0,12));}
    private File archive(){return new File(root,name+".zip");}
    private File partial(){return new File(root,name+".part");}
    private File pending(){return new File(directory(),".pending");}
    long space(){return small?680_000_000L:SPACE;}
    private File failed(){return new File(root,name+".failed");}
    boolean failedProbe(){return failed().isFile();}
    boolean installed(){return new File(directory(),"am/final.mdl").isFile();}
    long remaining(){
        if(installed()||archive().length()==size)return 0;
        long n=partial().length();
        return n<=size?size-n:size;
    }
    private void download(File dest,Observer observer)throws IOException{
        long offset=dest.length();
        if(offset>size){remove(dest);offset=0;}
        if(offset==size)return;
        observer.check();
        HttpURLConnection c=observer.open(new URL("https://alphacephei.com/vosk/models/"+name+".zip"));
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(9000);c.setReadTimeout(7000);
        c.setRequestProperty("Accept-Encoding","identity");
        if(offset>0)c.setRequestProperty("Range","bytes="+offset+"-");
        try{
            int status=c.getResponseCode();
            if(status==200)offset=0;
            else if(status!=206||offset==0||!("bytes "+offset+"-"+(size-1)+"/"+size).equals(c.getHeaderField("Content-Range")))
                throw new IOException();
            if(c.getContentLengthLong()>=0&&c.getContentLengthLong()!=size-offset)throw new IOException();
            long received=offset;
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(dest,offset>0)){
                byte[] buf=new byte[65536];
                int percent=(int)(100*received/size);
                observer.progress(percent);
                while(received<size){
                    observer.check();
                    int n=in.read(buf,0,(int)Math.min(buf.length,size-received));
                    if(n<0)throw new EOFException();
                    received+=n;
                    out.write(buf,0,n);
                    int next=(int)(received*100/size);
                    if(next>=percent+2){observer.progress(next);percent=next;}
                }
            }
        }finally{c.disconnect();}
    }
    private void verify(File zip,Observer observer)throws IOException,NoSuchAlgorithmException{
        MessageDigest digest=MessageDigest.getInstance("SHA-256");
        byte[] buf=new byte[65536];
        try(InputStream in=new FileInputStream(zip)){
            for(int n;(n=in.read(buf))!=-1;){observer.check();digest.update(buf,0,n);}
        }
        byte[] bytes=digest.digest();
        for(int i=0;i<bytes.length;i++)
            if((bytes[i]&255)!=Integer.parseInt(hash.substring(i*2,i*2+2),16))throw new IOException();
    }
    private void unpack(File zip,File next,Observer observer)throws IOException{
        String base=next.getCanonicalPath()+File.separator;
        byte[] buf=new byte[65536];
        long remaining=small?500_000_000L:300_000_000L;
        try(ZipInputStream in=new ZipInputStream(new BufferedInputStream(new FileInputStream(zip)))){
            for(ZipEntry e;(e=in.getNextEntry())!=null;){
                if(!e.getName().startsWith(name+"/"))throw new IOException();
                if(e.isDirectory())continue;
                File dest=new File(next,e.getName().substring(name.length()+1));
                if(!dest.getCanonicalPath().startsWith(base))throw new IOException();
                mkdir(dest.getParentFile());
                try(OutputStream out=new FileOutputStream(dest)){
                    for(int n;(n=in.read(buf))!=-1;){
                        observer.check();
                        if((remaining-=n)<0)throw new IOException();
                        out.write(buf,0,n);
                    }
                }
            }
        }
        if(!new File(next,"am/final.mdl").isFile())throw new IOException();
    }
    File install(Observer observer)throws IOException,NoSuchAlgorithmException{
        File folder=prepare(observer);
        accepted();
        return folder;
    }
    File prepare(Observer observer)throws IOException,NoSuchAlgorithmException{
        observer.check();
        mkdir(root);
        File next=new File(root,"stage");
        File zip=archive(),dest=directory();
        remove(next);
        if(installed())return dest;
        if(root.getUsableSpace()<space())throw new IOException();
        if(!zip.isFile()){
            File part=partial();
            download(part,observer);
            if(!part.renameTo(zip))throw new IOException();
        }
        try{
            try{verify(zip,observer);}
            catch(InterruptedIOException pause){throw pause;}
            catch(IOException damaged){remove(zip);throw damaged;}
            observer.progress(100);
            unpack(zip,next,observer);
            observer.check();
            if(!new File(next,".pending").createNewFile())throw new IOException();
            if(dest.exists())remove(dest);
            if(!next.renameTo(dest))throw new IOException();
            remove(zip);
            return dest;
        }finally{remove(next);}
    }
    // A verified download is provisional until the decoder successfully warms up.
    void accepted()throws IOException{
        if(!installed()||!pending().isFile())return;
        remove(pending());
    }
    void rejected()throws IOException{
        if(small)failed().createNewFile();
        if(pending().isFile())remove(directory());
    }
}
