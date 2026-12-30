package com.apexradio.gt7;

import java.io.*;
import java.net.*;
import java.security.*;
import java.util.zip.*;

/** One selected model in private no-backup storage. Only our fixed URL + digest pairs are accepted. */
final class SpeechModel {
    private final File root;
    private final String name,hash;
    interface Observer {
        void check() throws InterruptedIOException;
        void progress(int percent);
    }
    SpeechModel(File root,String language){
        this.root=root;
        switch(language){
            case "uk":
                name="vosk-model-small-uk-v3-nano";
                hash="d6b50be0a2d20f891720f3a83c98290bb2d396fd666142dbf716e8ad302f8233";break;
            case "ru":
                name="vosk-model-small-ru-0.22";
                hash="961d5ff98a17f4aa6de69864d0aa71fa5bac682301d2b5d17a3f24c5c99a46d4";break;
            case "en":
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
    private void download(File dest,Observer observer)throws IOException{
        HttpURLConnection c=(HttpURLConnection)new URL("https://alphacephei.com/vosk/models/"+name+".zip").openConnection();
        c.setInstanceFollowRedirects(false);
        c.setConnectTimeout(9000);c.setReadTimeout(7000);
        c.setRequestProperty("Accept-Encoding","identity");
        try{
            observer.progress(0);
            if(c.getResponseCode()!=200)throw new IOException();
            long size=c.getContentLengthLong(),received=0;
            if(size>100_000_000L)throw new IOException();
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(dest)){
                byte[] buf=new byte[65536];
                int percent=0;
                for(int n;(n=in.read(buf))!=-1;){
                    observer.check();
                    received+=n;
                    if(received>100_000_000L)throw new IOException();
                    out.write(buf,0,n);
                    int next=size>0?(int)(received*100/size):0;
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
        long remaining=300_000_000L;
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
        observer.check();
        mkdir(root);
        File next=new File(root,"stage");
        File zip=new File(root,name+".zip"),dest=directory();
        remove(next);
        if(dest.isDirectory())return dest;
        if(root.getUsableSpace()<320_000_000L)throw new IOException();
        try{
            if(!zip.isFile()){
                File part=new File(root,"model.part");
                try{
                    download(part,observer);
                    if(!part.renameTo(zip))throw new IOException();
                }finally{remove(part);}
            }
            verify(zip,observer);
            observer.progress(100);
            unpack(zip,next,observer);
            observer.check();
            if(!next.renameTo(dest))throw new IOException();
        }finally{
            remove(zip);remove(next);
        }
        File[] files=root.listFiles();
        if(files!=null)for(File other:files)if(!dest.equals(other))remove(other);
        return dest;
    }
}
