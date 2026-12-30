package com.apexradio.gt7;

import java.util.Arrays;
import java.util.Base64;

/** A short isolated call sign, not speaker identification. Only a downsampled
 * contour of relative band powers can leave the native decoder. */
final class CallPattern {
    private static final int SIZE=320, BANDS=9, LIMIT=170;
    private static final int[] HZ={180,300,460,660,920,1260,1700,2250,3000,4000};
    private static final double[] COEFF=new double[BANDS*3], WINDOW=new double[SIZE];
    static {
        for(int b=0;b<BANDS;b++)for(int j=0;j<3;j++){
            double freq=HZ[b]+(j+.5)*(HZ[b+1]-HZ[b])/3;
            COEFF[3*b+j]=2*Math.cos(2*Math.PI*freq/16000);
        }
        for(int i=0;i<SIZE;i++)WINDOW[i]=.5-.5*Math.cos(2*Math.PI*i/(SIZE-1));
    }
    private final double[] block=new double[SIZE], energy=new double[LIMIT];
    private final double[][] bands=new double[LIMIT][BANDS];
    private int length,count;
    private boolean overflow;

    void reset(){
        Arrays.fill(block,0);
        for(int i=0;i<count;i++)Arrays.fill(bands[i],0);
        length=count=0;overflow=false;
    }

    void push(short[] frame,int n){
        if(overflow)return;
        for(int i=0;i<n;i++){
            block[length++]=frame[i];
            if(length<SIZE)continue;
            length=0;
            if(count==LIMIT){overflow=true;Arrays.fill(block,0);return;}
            double power=0;
            for(int j=0;j<SIZE;j++){
                power+=block[j]*block[j];
                block[j]*=WINDOW[j];
            }
            power/=SIZE;
            if(power<1600&&count==0)continue;
            energy[count]=power;
            double[] row=bands[count++];
            if(power<1600)continue;
            for(int k=0;k<COEFF.length;k++){
                double c=COEFF[k],x=0,y=0;
                for(double value:block){
                    double z=value+c*x-y;
                    y=x;x=z;
                }
                row[k/3]+=x*x+y*y-c*x*y;
            }
            for(int k=0;k<BANDS;k++)row[k]=Math.log1p(row[k]/(power*SIZE)*100);
        }
        if(length==0)Arrays.fill(block,0);
    }

    String finish(){
        try{
            double peak=0;
            for(int i=0;i<count;i++)peak=Math.max(peak,energy[i]);
            if(overflow||peak<8100)return "";
            double gate=Math.max(3600,peak*.008);
            int a=0,b=count;
            while(a<b&&energy[a]<gate)a++;
            while(b>a&&energy[b-1]<gate)b--;
            if(b-a<10||b-a>85)return "";
            byte[] result=new byte[16*BANDS];
            double movement=0;
            for(int t=0;t<16;t++){
                int start=a+t*(b-a)/16,end=Math.max(start+1,a+(t+1)*(b-a)/16);
                for(int k=0;k<BANDS;k++){
                    double total=0;
                    for(int i=start;i<end;i++)total+=bands[i][k];
                    int v=(int)Math.min(255,Math.round(24*total/(end-start)));
                    result[t*BANDS+k]=(byte)v;
                    if(t>0)movement+=Math.abs(v-(result[(t-1)*BANDS+k]&255));
                }
            }
            return movement<800?"":Base64.getEncoder().encodeToString(result);
        }finally{reset();}
    }
}
