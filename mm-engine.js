/* ============================================================================
   MELITIA MASTER DSP CORE — reused verbatim from Militiamarie/melitia-master
   (commit 45d0502, index.html). Original, time-domain Web Audio
   processors by Melitia Marie Productions: loudness/true-peak DSP, Ultra
   Limiter, AutoMaster, Studio chain (Clean-Up, Mono Bass, Corrective EQ,
   Dynamic EQ, De-esser, Multiband, Glue), VoxBox (EQ, de-esser, compressor,
   gate, warmth, doubler, plate/hall/room reverb, vintage delay, Pro-Q/Pro-C/
   CLA/SSL/API-style inserts, H-Delay/H-Reverb-style sends) and the Smart
   Master analysis. Not affiliated with FabFilter, Waves or Valhalla DSP.
   Source line ranges: 502, 505, 522, 553-982, 985-1119, 1122-1567, 1721-1877.
   ============================================================================ */
const BW_Q_DB=-3.0103; // from melitia-master index.html line 353
function dbToLin(db){return Math.pow(10,db/20)}
function normalizePeak(buffer,targetPeak){let peak=0;for(let c=0;c<buffer.numberOfChannels;c++){const d=buffer.getChannelData(c);for(let i=0;i<d.length;i++){const a=Math.abs(d[i]);if(a>peak)peak=a}}if(peak<1e-6)return buffer;const scale=Math.min(1,targetPeak/peak);if(scale>=0.999)return buffer;const out=new AudioBuffer({length:buffer.length,numberOfChannels:buffer.numberOfChannels,sampleRate:buffer.sampleRate});for(let c=0;c<buffer.numberOfChannels;c++){const src=buffer.getChannelData(c),dst=out.getChannelData(c);for(let i=0;i<src.length;i++)dst[i]=src[i]*scale}return out}
function bufferToWavBlob(buffer){const numCh=buffer.numberOfChannels,sr=buffer.sampleRate,numFrames=buffer.length;const blockAlign=numCh*2,dataSize=numFrames*blockAlign;const ab=new ArrayBuffer(44+dataSize);const view=new DataView(ab);function writeStr(o,s){for(let i=0;i<s.length;i++)view.setUint8(o+i,s.charCodeAt(i))}writeStr(0,"RIFF");view.setUint32(4,36+dataSize,true);writeStr(8,"WAVE");writeStr(12,"fmt ");view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,numCh,true);view.setUint32(24,sr,true);view.setUint32(28,sr*blockAlign,true);view.setUint16(32,blockAlign,true);view.setUint16(34,16,true);writeStr(36,"data");view.setUint32(40,dataSize,true);let offset=44;const channels=[];for(let c=0;c<numCh;c++)channels.push(buffer.getChannelData(c));for(let i=0;i<numFrames;i++){for(let c=0;c<numCh;c++){let s=Math.max(-1,Math.min(1,channels[c][i]));view.setInt16(offset,s<0?s*0x8000:s*0x7fff,true);offset+=2}}return new Blob([ab],{type:"audio/wav"})}
/* ==========================================================================
   LOUDNESS / TRUE-PEAK DSP (pure JS, no Web Audio dependency)
   One implementation shared by: offline export analysis + limiting (main
   thread), the realtime AudioWorklet processors (stringified into a Blob
   module) and the ScriptProcessor fallback for browsers without worklets.
   - ITU-R BS.1770-4 K-weighting, 400 ms momentary, 3 s short-term,
     gated integrated loudness (abs -70 LUFS, rel -10 LU)
   - EBU Tech 3342 loudness range (abs -70, rel -20 LU, 10th-95th pct)
   - True peak: 4x polyphase windowed-sinc interpolation (estimate)
   - Lookahead true-peak limiter (guaranteed gain envelope, smooth release)
   ========================================================================== */
function MM_DSP_SOURCE(){
  "use strict";
  const PH=4,TAPS=12,FIR=(function(){
    const N=PH*TAPS,c=(N-1)/2,h=new Float64Array(N),fc=0.5/PH;
    for(let n=0;n<N;n++){const t=n-c,x=2*fc*t,s=x===0?1:Math.sin(Math.PI*x)/(Math.PI*x);
      const w=0.42-0.5*Math.cos(2*Math.PI*(n+0.5)/N)+0.08*Math.cos(4*Math.PI*(n+0.5)/N);h[n]=s*w}
    const ph=[];for(let k=0;k<PH;k++){const p=new Float64Array(TAPS);let sum=0;for(let m=0;m<TAPS;m++){p[m]=h[m*PH+k];sum+=p[m]}for(let m=0;m<TAPS;m++)p[m]/=sum;ph.push(p)}
    return ph})();
  const D=TAPS/2; // detector latency in input samples
  // Streaming 4x true-peak detector. push(c,x) per channel per sample; returns
  // max |value| over interpolated points in the interval [n-D, n-D+1].
  class TruePeakDetector{
    constructor(nch){this.nch=nch;this.hist=[];for(let c=0;c<nch;c++)this.hist.push(new Float64Array(TAPS*2));this.pos=0}
    reset(){this.hist.forEach(h=>h.fill(0));this.pos=0}
    // Call once per sample frame with an array of channel values; returns peak (linear).
    frame(xs){
      const p=this.pos;let q=0;
      for(let c=0;c<this.nch;c++){
        const h=this.hist[c];const x=xs[c];h[p]=x;h[p+TAPS]=x; // mirrored ring → contiguous window
        const base=p+TAPS; // h[base-m] = x[n-m]
        let a=Math.abs(h[base-D]),b=Math.abs(h[base-D+1]);if(a>q)q=a;if(b>q)q=b;
        for(let k=0;k<PH;k++){const f=FIR[k];let y=0;for(let m=0;m<TAPS;m++)y+=f[m]*h[base-m];y=Math.abs(y);if(y>q)q=y}
      }
      this.pos=(p+1)%TAPS;return q
    }
  }
  function kCoeffs(sr){
    let f0=1681.974450955533,G=3.999843853973347,Q=0.7071752369554196,K=Math.tan(Math.PI*f0/sr);
    const Vh=Math.pow(10,G/20),Vb=Math.pow(Vh,0.4996667741545416),a0=1+K/Q+K*K;
    const s1={b0:(Vh+Vb*K/Q+K*K)/a0,b1:2*(K*K-Vh)/a0,b2:(Vh-Vb*K/Q+K*K)/a0,a1:2*(K*K-1)/a0,a2:(1-K/Q+K*K)/a0};
    f0=38.13547087602444;Q=0.5003270373238773;K=Math.tan(Math.PI*f0/sr);const d=1+K/Q+K*K;
    const s2={b0:1,b1:-2,b2:1,a1:2*(K*K-1)/d,a2:(1-K/Q+K*K)/d};
    return[s1,s2]
  }
  const ABS_P=Math.pow(10,(-70+0.691)/10);
  const lufs=p=>p>0?-0.691+10*Math.log10(p):-Infinity;
  function channelWeights(nch){
    if(nch===1)return[2]; // mono measured as dual-mono (plays from both speakers)
    if(nch===6)return[1,1,1,0,1.41,1.41];
    const w=[];for(let c=0;c<nch;c++)w.push(c<3?1:1.41);return w
  }
  class LoudnessMeterDSP{
    constructor(sr,nch){this.sr=sr;this.nch=nch;this.w=channelWeights(nch);this.k=kCoeffs(sr);this.sub=Math.max(1,Math.round(sr/10));this.tp=new TruePeakDetector(nch);this.fr=new Float64Array(nch);this.reset()}
    reset(){this.z=[];for(let c=0;c<this.nch;c++)this.z.push(new Float64Array(4));this.acc=0;this.cnt=0;this.ring=new Float64Array(30);this.nSub=0;this.blocks=[];this.st=[];this.mom=-Infinity;this.short=-Infinity;this.tpMax=0;this.spMax=0;this.maxM=-Infinity;this.maxS=-Infinity;this.tp.reset()}
    process(ch,n,off){
      off=off||0;const s1=this.k[0],s2=this.k[1],nch=this.nch,w=this.w,fr=this.fr;
      for(let i=0;i<n;i++){
        let e=0;
        for(let c=0;c<nch;c++){
          const x=ch[c][off+i];fr[c]=x;const ax=x<0?-x:x;if(ax>this.spMax)this.spMax=ax;
          const z=this.z[c];
          // stage 1 (DF2T)
          const y1=s1.b0*x+z[0];z[0]=s1.b1*x-s1.a1*y1+z[1];z[1]=s1.b2*x-s1.a2*y1;
          const y2=y1+z[2];z[2]=-2*y1-s2.a1*y2+z[3];z[3]=y1-s2.a2*y2;
          e+=w[c]*y2*y2;
        }
        const q=this.tp.frame(fr);if(q>this.tpMax)this.tpMax=q;
        this.acc+=e;
        if(++this.cnt===this.sub){this._pushSub(this.acc/this.sub);this.acc=0;this.cnt=0}
      }
    }
    _pushSub(p){
      this.ring[this.nSub%30]=p;this.nSub++;
      if(this.nSub>=4){let s=0;for(let j=1;j<=4;j++)s+=this.ring[(this.nSub-j)%30];const b=s/4;this.blocks.push(b);this.mom=lufs(b);if(this.mom>this.maxM)this.maxM=this.mom}
      if(this.nSub>=30){let s=0;for(let j=0;j<30;j++)s+=this.ring[j];const b=s/30;this.st.push(b);this.short=lufs(b);if(this.short>this.maxS)this.maxS=this.short}
    }
    integrated(){
      let s=0,n=0;const B=this.blocks;for(let i=0;i<B.length;i++)if(B[i]>ABS_P){s+=B[i];n++}
      if(!n)return-Infinity;const rel=s/n*0.1,thr=Math.max(rel,ABS_P);s=0;n=0;
      for(let i=0;i<B.length;i++)if(B[i]>thr){s+=B[i];n++}return n?lufs(s/n):-Infinity
    }
    lra(){
      const S=this.st;let s=0,n=0;for(let i=0;i<S.length;i++)if(S[i]>ABS_P){s+=S[i];n++}
      if(n<2)return 0;const thr=Math.max(ABS_P,s/n*0.01),v=[];for(let i=0;i<S.length;i++)if(S[i]>thr)v.push(lufs(S[i]));
      if(v.length<2)return 0;v.sort((a,b)=>a-b);const pct=q=>v[Math.min(v.length-1,Math.max(0,Math.round(q*(v.length-1))))];return Math.max(0,pct(0.95)-pct(0.10))
    }
    snapshot(){return{M:this.mom,S:this.short,I:this.integrated(),LRA:this.lra(),TP:this.tpMax>0?20*Math.log10(this.tpMax):-Infinity,SP:this.spMax>0?20*Math.log10(this.spMax):-Infinity,maxM:this.maxM,maxS:this.maxS}}
  }
  // Lookahead true-peak limiter. Output is delayed by `latency` samples.
  class TruePeakLimiterDSP{
    constructor(sr,nch,opt){
      opt=opt||{};this.sr=sr;this.nch=nch;this.L=Math.max(8,Math.round((opt.lookaheadMs||5)*sr/1000));
      this.setCeiling(opt.ceilingDb==null?-1:opt.ceilingDb);this.alpha=1-Math.exp(-1/((opt.releaseMs||120)*sr/1000));
      this.latency=D+this.L;this.det=new TruePeakDetector(nch);this.fr=new Float64Array(nch);this.reset()
    }
    setCeiling(db){this.ceil=Math.pow(10,(db-0.1)/20)} // 0.1 dB safety margin
    reset(){
      const L=this.L,cap=L+2;this.dq=new Float64Array(cap);this.di=new Int32Array(cap);this.dh=0;this.dt=0;this.t=0;
      this.r=1;this.box=new Float64Array(L+1);this.boxSum=L+1;this.box.fill(1);this.bi=0;
      this.dl=[];for(let c=0;c<this.nch;c++)this.dl.push(new Float64Array(this.latency+1));this.dpos=0;this.minGain=1;this.det.reset();this.cntRecalc=0
    }
    process(inp,out,n,preGain){
      const g0=preGain==null?1:preGain,nch=this.nch,L=this.L,cap=L+2,lat=this.latency,fr=this.fr;
      for(let i=0;i<n;i++){
        for(let c=0;c<nch;c++){fr[c]=inp[c][i]*g0}
        const q=this.det.frame(fr);
        const greq=q>this.ceil?this.ceil/q:1;
        // sliding window min over last L+1 g_req values (monotonic deque)
        while(this.dt!==this.dh&&this.dq[(this.dt-1+cap)%cap]>=greq)this.dt=(this.dt-1+cap)%cap;
        this.dq[this.dt]=greq;this.di[this.dt]=this.t;this.dt=(this.dt+1)%cap;
        while(this.di[this.dh]<=this.t-L-1)this.dh=(this.dh+1)%cap;
        const m=this.dq[this.dh];
        // instant attack, exponential release
        let r=this.r+(1-this.r)*this.alpha;if(m<r)r=m;this.r=r;
        // box average over L+1 → smooth attack that is guaranteed to reach g_req in time
        this.boxSum+=r-this.box[this.bi];this.box[this.bi]=r;this.bi=(this.bi+1)%(L+1);
        if(++this.cntRecalc>=8192){this.cntRecalc=0;let s=0;for(let j=0;j<=L;j++)s+=this.box[j];this.boxSum=s}
        const g=Math.min(1,this.boxSum/(L+1));if(g<this.minGain)this.minGain=g;
        // audio delay line: total latency = D + L
        const wp=this.dpos,rp=(wp+1)%(lat+1);
        for(let c=0;c<nch;c++){const d=this.dl[c];d[wp]=fr[c];out[c][i]=d[rp]*g}
        this.dpos=rp;this.t++;
      }
    }
  }
  // "Ultra" transparent limiter (L2-style behaviour, original code): 4x true-peak detection,
  // 3 ms lookahead split into two cascaded box smoothers (S-shaped, click-free attack that is
  // still guaranteed to reach the required gain before the peak), program-dependent dual-stage
  // release (fast recovery after isolated transients, slow recovery under sustained limiting = no pumping).
  class UltraLimiterDSP{
    constructor(sr,nch,opt){
      opt=opt||{};this.sr=sr;this.nch=nch;const W=Math.max(16,Math.round((opt.lookaheadMs||3)*sr/1000));this.L1=W>>1;this.L2=W-this.L1;this.W=W;
      this.setCeiling(opt.ceilingDb==null?-1:opt.ceilingDb);const mode=opt.release||"auto",c=ms=>1-Math.exp(-1/(ms*sr/1000));
      this.auto=mode==="auto";this.aFast=c(mode==="fast"?40:mode==="slow"?350:60);this.aRel=c(300);this.sAtt=c(120);this.sRel=c(1500);
      this.latency=D+W;this.det=new TruePeakDetector(nch);this.fr=new Float64Array(nch);this.reset()
    }
    setCeiling(db){this.ceil=Math.pow(10,(db-0.1)/20)} // 0.1 dB safety margin
    reset(){const W=this.W,cap=W+2;this.dq=new Float64Array(cap);this.di=new Int32Array(cap);this.dh=0;this.dt=0;this.t=0;this.r=1;this.s=1;
      this.b1=new Float64Array(this.L1+1).fill(1);this.s1=this.L1+1;this.i1=0;this.b2=new Float64Array(this.L2+1).fill(1);this.s2=this.L2+1;this.i2=0;
      this.dl=[];for(let c=0;c<this.nch;c++)this.dl.push(new Float64Array(this.latency+1));this.dpos=0;this.minGain=1;this.grSum=0;this.grN=0;this.det.reset();this.cnt=0}
    process(inp,out,n,preGain){
      const g0=preGain==null?1:preGain,nch=this.nch,W=this.W,cap=W+2,lat=this.latency,fr=this.fr,L1=this.L1+1,L2=this.L2+1;
      for(let i=0;i<n;i++){
        for(let c=0;c<nch;c++)fr[c]=inp[c][i]*g0;
        const q=this.det.frame(fr),greq=q>this.ceil?this.ceil/q:1;
        while(this.dt!==this.dh&&this.dq[(this.dt-1+cap)%cap]>=greq)this.dt=(this.dt-1+cap)%cap;
        this.dq[this.dt]=greq;this.di[this.dt]=this.t;this.dt=(this.dt+1)%cap;
        while(this.di[this.dh]<=this.t-W-1)this.dh=(this.dh+1)%cap;
        const m=this.dq[this.dh];let r=this.r;
        if(this.auto){const s=this.s;this.s=m<s?s+(m-s)*this.sAtt:s+(m-s)*this.sRel;r=r<this.s?r+(this.s-r)*this.aFast:r+(1-r)*this.aRel}
        else r=r+(1-r)*this.aFast;
        if(m<r)r=m;this.r=r;
        this.s1+=r-this.b1[this.i1];this.b1[this.i1]=r;this.i1=(this.i1+1)%L1;const a1=this.s1/L1;
        this.s2+=a1-this.b2[this.i2];this.b2[this.i2]=a1;this.i2=(this.i2+1)%L2;
        if(++this.cnt>=8192){this.cnt=0;let x=0;for(let j=0;j<L1;j++)x+=this.b1[j];this.s1=x;x=0;for(let j=0;j<L2;j++)x+=this.b2[j];this.s2=x}
        const g=Math.min(1,this.s2/L2);if(g<this.minGain)this.minGain=g;
        const wp=this.dpos,rp=(wp+1)%(lat+1);let lv=0;
        for(let c=0;c<nch;c++){const d=this.dl[c];d[wp]=fr[c];const y=d[rp];out[c][i]=y*g;const a=y<0?-y:y;if(a>lv)lv=a}
        if((this.t&15)===0&&lv>1e-4){this.grSum-=20*Math.log10(g);this.grN++}
        this.dpos=rp;this.t++;
      }
    }
    avgGrDb(){return this.grN?this.grSum/this.grN:0}
  }
  // Realtime loudness auto-master: input meter → slewed gain → TP limiter → output meter.
  class AutoMasterDSP{
    constructor(sr,nch){this.sr=sr;this.nch=nch;this.inM=new LoudnessMeterDSP(sr,nch);this.outM=new LoudnessMeterDSP(sr,nch);this.lim=new TruePeakLimiterDSP(sr,nch,{ceilingDb:-1,lookaheadMs:5,releaseMs:150});this.target=-14;this.enabled=true;this.gainDb=0;this.corr=0;this.tick=0;this.tmp=[];for(let c=0;c<nch;c++)this.tmp.push(new Float64Array(128));this.reset()}
    reset(){this.inM.reset();this.outM.reset();this.lim.reset();this.gainDb=0;this.desired=0;this.corr=0;this.tick=0;this.settled=0}
    // live control messages: {reset,target,enabled,limitOnly,lim:{ultra,ceiling,release}}
    configure(d){d=d||{};if(d.lim){const o=d.lim;this.lim=o.ultra?new UltraLimiterDSP(this.sr,this.nch,{ceilingDb:o.ceiling==null?-1:o.ceiling,release:o.release||"auto",lookaheadMs:3}):new TruePeakLimiterDSP(this.sr,this.nch,{ceilingDb:-1,lookaheadMs:5,releaseMs:150})}
      if(d.limitOnly!=null)this.limitOnly=!!d.limitOnly;if(d.reset)this.reset();if(d.target!=null)this.target=d.target;if(d.enabled!=null)this.enabled=d.enabled}
    process(inp,out,n){
      if(!this.enabled&&!this.limitOnly){for(let c=0;c<this.nch;c++)out[c].set(inp[c].subarray(0,n));return}
      if(this.tmp[0].length<n)this.tmp=this.tmp.map(()=>new Float64Array(n));
      this.inM.process(inp,n);
      this.tick+=n;
      if(this.tick>=this.sr/10){this.tick=0;
        const I=this.inM.integrated(),S=this.inM.short,M=this.inM.mom,ref=isFinite(I)&&this.inM.blocks.length>=30?I:(isFinite(S)?S:M);
        // limiter-loss compensation: compare output vs (input + gain) over the same 3 s window,
        // only once the gain has been steady for 3 s (no integrator wind-up).
        this.settled=Math.abs(this.desired-this.gainDb)<0.3?this.settled+1:0;
        const So=this.outM.short;
        if(this.settled>=30&&isFinite(S)&&isFinite(So)&&S>-60){const loss=S+this.gainDb-So;this.corr+=0.1*(Math.max(0,Math.min(8,loss))-this.corr)}
        if(isFinite(ref)&&ref>-70)this.desired=Math.max(-20,Math.min(20,this.target-ref+this.corr));if(!this.enabled)this.desired=0;
      }
      const maxStep=6/this.sr*n; // ≤ 6 dB/s slew
      const from=this.gainDb,to=from+Math.max(-maxStep,Math.min(maxStep,this.desired-from));this.gainDb=to;
      const g1=Math.pow(10,from/20),g2=Math.pow(10,to/20);
      for(let c=0;c<this.nch;c++){const s=inp[c],d=this.tmp[c];for(let i=0;i<n;i++)d[i]=s[i]*(g1+(g2-g1)*i/n)}
      this.lim.minGain=1;this.lim.process(this.tmp,out,n,1);
      this.outM.process(out,n);
    }
    stats(){return{gainDb:this.gainDb,grDb:-20*Math.log10(Math.max(1e-6,this.lim.minGain)),I:this.outM.integrated()}}
  }
  return{TruePeakDetector,LoudnessMeterDSP,TruePeakLimiterDSP,UltraLimiterDSP,AutoMasterDSP,lufs,TP_LATENCY:D}
}
const MMDSP=MM_DSP_SOURCE();
function chArrays(buffer){const a=[];for(let c=0;c<buffer.numberOfChannels;c++)a.push(buffer.getChannelData(c));return a}
// Exact offline analysis of a rendered buffer.
function analyzeLoudness(buffer){
  const m=new MMDSP.LoudnessMeterDSP(buffer.sampleRate,buffer.numberOfChannels);
  const ch=chArrays(buffer),N=buffer.length,blk=65536;for(let o=0;o<N;o+=blk)m.process(ch,Math.min(blk,N-o),o);
  // flush true-peak detector latency
  const z=[];for(let c=0;c<ch.length;c++)z.push(new Float32Array(MMDSP.TP_LATENCY+1));m.process(z,MMDSP.TP_LATENCY+1);
  const s=m.snapshot();s.history=m.st.map(MMDSP.lufs);return s
}
// Offline LUFS normalisation + true-peak limiting (ceiling dBTP). Iterates so
// the integrated loudness lands on target after limiting.
function autoMasterBuffer(buffer,targetLufs,ceilingDb,limOpt){
  ceilingDb=ceilingDb==null?-1:ceilingDb;
  const sr=buffer.sampleRate,nch=buffer.numberOfChannels,N=buffer.length,src=chArrays(buffer);
  const before=analyzeLoudness(buffer);
  if(!isFinite(before.I))return{buffer,before,after:before,gainDb:0,grDb:0};
  let gainDb=Math.max(-30,Math.min(30,targetLufs-before.I+(limOpt&&limOpt.lossHint||0))),out=null,after=null,gr=0,avgGr=null;
  let prevG=null,prevI=null;
  for(let pass=0;pass<6;pass++){
    const lim=limOpt&&limOpt.ultra?new MMDSP.UltraLimiterDSP(sr,nch,{ceilingDb,lookaheadMs:3,release:limOpt.release||"auto"}):new MMDSP.TruePeakLimiterDSP(sr,nch,{ceilingDb,lookaheadMs:5,releaseMs:120});
    const lat=lim.latency,g=Math.pow(10,gainDb/20);
    out=new AudioBuffer({length:N,numberOfChannels:nch,sampleRate:sr});const dst=chArrays(out);
    const blk=8192,tin=[],tout=[];for(let c=0;c<nch;c++){tin.push(new Float32Array(blk));tout.push(new Float32Array(blk))}
    for(let o=0;o<N+lat;o+=blk){
      const n=Math.min(blk,N+lat-o);
      for(let c=0;c<nch;c++){const s=src[c],t=tin[c];for(let i=0;i<n;i++){const j=o+i;t[i]=j<N?s[j]:0}}
      lim.process(tin,tout,n,g);
      for(let c=0;c<nch;c++){const d=dst[c],t=tout[c];for(let i=0;i<n;i++){const j=o+i-lat;if(j>=0&&j<N)d[j]=t[i]}}
    }
    gr=-20*Math.log10(Math.max(1e-6,lim.minGain));avgGr=lim.avgGrDb?lim.avgGrDb():null;
    after=analyzeLoudness(out);
    if(limOpt&&limOpt.fixedGain)break;
    const err=targetLufs-after.I;if(!isFinite(err)||Math.abs(err)<0.1||gainDb>=30)break;
    // secant step: under heavy limiting loudness grows < 1 dB per dB of gain
    let slope=1;if(prevG!==null&&Math.abs(gainDb-prevG)>1e-3)slope=Math.max(0.15,Math.min(1,(after.I-prevI)/(gainDb-prevG)));
    prevG=gainDb;prevI=after.I;gainDb=Math.min(30,gainDb+err/slope);
  }
  // final true-peak safety trim (should rarely trigger)
  if(after.TP>ceilingDb){const t=Math.pow(10,(ceilingDb-after.TP-0.02)/20);chArrays(out).forEach(d=>{for(let i=0;i<d.length;i++)d[i]*=t});after=analyzeLoudness(out)}
  return{buffer:out,before,after,gainDb,grDb:gr,avgGrDb:avgGr}
}
// Peak-safety only (Ultra Limiter on, Auto-Master off): no loudness change, just the true-peak ceiling.
function limitOnlyBuffer(buffer,ceilingDb,limOpt){const before=analyzeLoudness(buffer);if(!isFinite(before.I))return{buffer,before,after:before,gainDb:0,grDb:0};return autoMasterBuffer(buffer,before.I,ceilingDb,Object.assign({},limOpt,{fixedGain:true}))}

/* ==========================================================================
   TOOLS / CHAIN — (VoxBox) → EQ → Saturation → Space FX → (Immersive) → Mastering preset
   → Loudness Auto-Master (LUFS + true-peak limiter) → Loudness Meter
   Graph builders are context-agnostic (AudioContext + OfflineAudioContext).
   ========================================================================== */
const EQ_DEFAULT_BANDS=[{type:"lowshelf",f:80,g:0,q:0.7},{type:"peaking",f:250,g:0,q:1},{type:"peaking",f:1000,g:0,q:1},{type:"peaking",f:4000,g:0,q:1},{type:"highshelf",f:10000,g:0,q:0.7}];
const tools={
  eq:{on:false,bands:EQ_DEFAULT_BANDS.map(b=>Object.assign({},b)),sel:0},
  sat:{on:false,drive:30,tone:0,mix:100},
  fx:{on:false,mode:"supermassive",mix:25,feedback:70,time:45,mod:40,tone:55},
  am:{on:false,target:-14,ceiling:-1},
  meter:{on:true}
};
function toolsActive(){return tools.eq.on||tools.sat.on||tools.fx.on}
function toolsLabel(){const a=[];if(tools.eq.on)a.push("EQ");if(tools.sat.on)a.push("Sat");if(tools.fx.on)a.push(FX_MODES[tools.fx.mode].label);return a.length?" + "+a.join("/"):""}
const FX_MODES={echo:{label:"Echo"},chorus:{label:"Chorus"},flange:{label:"Flange"},supermassive:{label:"Supermassive"}};
function tClamp(v,a,b){return Math.max(a,Math.min(b,v))}
// ---------- EQ ----------
function buildEqGraph(ctx,input,eq,liveOut){
  let node=input;const nodes=[];
  eq.bands.forEach(b=>{const f=ctx.createBiquadFilter();f.type=b.type;f.frequency.value=tClamp(b.f,20,20000);f.gain.value=tClamp(b.g,-18,18);f.Q.value=eqQParam(b);node.connect(f);node=f;nodes.push(f)});
  if(liveOut)liveOut.eq=nodes;return node
}
// LP/HP Q is in dB in Web Audio; the UI uses linear Q everywhere.
function eqQParam(b){const q=tClamp(b.q,0.1,18);return b.type==="lowpass"||b.type==="highpass"?20*Math.log10(q):q}
function updateLiveEq(nodes,eq){if(!nodes||nodes.length!==eq.bands.length)return false;eq.bands.forEach((b,i)=>{const f=nodes[i];if(f.type!==b.type)f.type=b.type;f.frequency.value=tClamp(b.f,20,20000);f.gain.value=tClamp(b.g,-18,18);f.Q.value=eqQParam(b)});return true}
// ---------- Saturation ----------
const SAT_CURVES={};
function satDriveLin(drive){return Math.pow(10,tClamp(drive,0,100)*0.24/20)} // 0–24 dB
function satCurve(drive){
  const k=Math.round(drive);if(SAT_CURVES[k])return SAT_CURVES[k];
  const D=satDriveLin(k),n=4096,c=new Float32Array(n);
  for(let i=0;i<n;i++){const u=i/(n-1)*2-1;c[i]=Math.tanh(4*u*D)} // input pre-scaled by 1/4 → covers ±4 (≈+12 dBFS)
  return SAT_CURVES[k]=c
}
// RMS-matched makeup for a -12 dBFS reference sine so drive doesn't just make it louder.
function satMakeup(drive){
  const D=satDriveLin(drive),a=0.25;let si=0,so=0;
  for(let i=0;i<512;i++){const x=a*Math.sin(2*Math.PI*i/512);si+=x*x;const y=Math.tanh(D*x);so+=y*y}
  return Math.sqrt(si/Math.max(1e-12,so))
}
function buildSatGraph(ctx,input,s){
  const out=ctx.createGain(),mix=tClamp(s.mix,0,100)/100;
  const dry=ctx.createGain();dry.gain.value=1-mix;input.connect(dry);dry.connect(out);
  const pre=ctx.createGain();pre.gain.value=0.25;
  const ws=ctx.createWaveShaper();ws.curve=satCurve(s.drive);ws.oversample="4x";
  const mk=ctx.createGain();mk.gain.value=satMakeup(s.drive);
  const t=tClamp(s.tone,-100,100)/100;
  const lo=ctx.createBiquadFilter();lo.type="lowshelf";lo.frequency.value=250;lo.gain.value=-t*3;
  const hi=ctx.createBiquadFilter();hi.type="highshelf";hi.frequency.value=2500;hi.gain.value=t*6;
  const wet=ctx.createGain();wet.gain.value=mix;
  input.connect(pre);pre.connect(ws);ws.connect(mk);mk.connect(lo);lo.connect(hi);hi.connect(wet);wet.connect(out);
  return out
}
// ---------- Space FX (delay / chorus / flange / FDN "supermassive") ----------
let FX_SAFE_CURVE=null;
function fxSafeCurve(){ // linear below 0.6, smooth tanh knee above → bounded feedback loop
  if(FX_SAFE_CURVE)return FX_SAFE_CURVE;const n=2048,c=new Float32Array(n);
  for(let i=0;i<n;i++){const x=(i/(n-1)*2-1)*4,a=Math.abs(x);c[i]=Math.sign(x)*(a<0.6?a:0.6+0.4*Math.tanh((a-0.6)/0.4))}
  return FX_SAFE_CURVE=c
}
function fxParams(s){
  const P={mix:tClamp(s.mix,0,100)/100,fb:tClamp(s.feedback,0,100)/100,time:tClamp(s.time,0,100)/100,mod:tClamp(s.mod,0,100)/100,tone:tClamp(s.tone,0,100)/100,mode:FX_MODES[s.mode]?s.mode:"supermassive"};
  P.lp=800*Math.pow(20,P.tone); // 800 Hz – 16 kHz loop damping
  return P
}
const FX_RT_MAX=15; // s — feedback is mapped to a decay time, so tails always die out
function fxEchoGain(P){const t=0.06+P.time*1.14;return{t,g:Math.min(0.9*P.fb,Math.pow(10,-3*t/FX_RT_MAX))}}
function fxReverbRt(P){return 0.4+P.fb*P.fb*(FX_RT_MAX-0.4)}
function fxTailSeconds(s){
  const P=fxParams(s);
  if(P.mode==="chorus")return 0.2;if(P.mode==="flange")return 0.5;
  if(P.mode==="echo"){const e=fxEchoGain(P);return e.g<0.01?e.t+0.2:Math.min(FX_RT_MAX,e.t*60/(-20*Math.log10(e.g)))+0.3}
  return fxReverbRt(P)+0.5
}
function buildFxGraph(ctx,input,s,liveOut){
  const P=fxParams(s);const G=v=>{const g=ctx.createGain();g.gain.value=v;return g};
  const BQ=(t,f,q)=>{const b=ctx.createBiquadFilter();b.type=t;b.frequency.value=f;b.Q.value=q;return b};
  const DL=(t,max)=>{const d=ctx.createDelay(max);d.delayTime.value=t;return d};
  const LFO=(rate,depth,target,phase)=>{const o=ctx.createOscillator();o.type="sine";o.frequency.value=rate;const g=G(depth);o.connect(g);g.connect(target);o.start(phase?ctx.currentTime+phase/rate:0);if(liveOut){(liveOut.osc=liveOut.osc||[]).push(o)}return o};
  const SAFE=()=>{const pre=G(0.25),ws=ctx.createWaveShaper();ws.curve=fxSafeCurve();pre.connect(ws);return{i:pre,o:ws}}; // curve is in signal units over ±4
  const out=G(1);out.channelCount=2;out.channelCountMode="explicit";
  const dry=G(Math.cos(P.mix*Math.PI/2));input.connect(dry);dry.connect(out);
  const inSt=G(1);inSt.channelCount=2;inSt.channelCountMode="explicit";inSt.channelInterpretation="speakers";input.connect(inSt);
  const split=ctx.createChannelSplitter(2);inSt.connect(split);
  const merge=ctx.createChannelMerger(2);
  let wetGain=Math.sin(P.mix*Math.PI/2);
  if(P.mode==="echo"){
    // ping-pong delay, damped feedback loop, optional tape wobble
    const e=fxEchoGain(P),t=e.t,g=e.g,mono=G(0.5);split.connect(mono,0);split.connect(mono,1);
    const dL=DL(t,1.5),dR=DL(t,1.5),lpL=BQ("lowpass",P.lp,BW_Q_DB),lpR=BQ("lowpass",P.lp,BW_Q_DB),fL=G(g),fR=G(g),sL=SAFE(),sR=SAFE();
    mono.connect(dL);dL.connect(lpL);lpL.connect(sL.i);sL.o.connect(fL);fL.connect(dR);dR.connect(lpR);lpR.connect(sR.i);sR.o.connect(fR);fR.connect(dL);
    dL.connect(merge,0,0);dR.connect(merge,0,1);
    if(P.mod>0){LFO(0.5,P.mod*0.002,dL.delayTime);LFO(0.43,P.mod*0.002,dR.delayTime,0.25)}
  }else if(P.mode==="chorus"){
    // 3 modulated voices per side, no feedback
    const base=0.01+P.time*0.025,depth=Math.min(base*0.8,0.0005+P.mod*0.006);
    [0,1].forEach(c=>{[0,1,2].forEach(v=>{const d=DL(base*(1+v*0.23),0.1),g=G(0.45);split.connect(d,c);d.connect(g);g.connect(merge,0,c);LFO(0.27+v*0.31+c*0.07,depth,d.delayTime,v*0.33+c*0.5)})});
  }else if(P.mode==="flange"){
    const base=0.001+P.time*0.005,depth=base*0.9*Math.max(0.1,P.mod),g=Math.min(0.85,P.fb*0.85);
    [0,1].forEach(c=>{const d=DL(base,0.05),f=G(g),s=SAFE(),o=G(0.8);split.connect(d,c);d.connect(o);o.connect(merge,0,c);d.connect(s.i);s.o.connect(f);f.connect(d);LFO(0.12+P.mod*0.3,depth,d.delayTime,c*0.5)});
  }else{
    // "Supermassive": 4-line feedback delay network, Hadamard mixing (orthogonal),
    // damping + low-cut in every loop, per-line LFO pitch drift, soft safety clip.
    const T=0.04+P.time*0.41,rt=fxReverbRt(P),ratios=[1,1.31,1.71,2.13];
    const H=[[1,1,1,1],[1,-1,1,-1],[1,1,-1,-1],[1,-1,-1,1]];
    const pre=DL(0.012+P.time*0.03,0.2);inSt.connect(pre);const ps=ctx.createChannelSplitter(2);pre.connect(ps);
    const lines=ratios.map((r,i)=>{
      const sum=G(1),d=DL(T*r,2.5),lp=BQ("lowpass",P.lp,BW_Q_DB),hp=BQ("highpass",90,BW_Q_DB),s=SAFE();
      const gi=G(Math.pow(10,-3*T*r/rt)); // per-line decay → RT60 = rt (Jot FDN)
      sum.connect(d);d.connect(lp);lp.connect(hp);hp.connect(gi);gi.connect(s.i);
      if(P.mod>0)LFO((0.07+0.06*i)*(0.5+P.mod),Math.min(T*r*0.5,P.mod*0.008),d.delayTime,i*0.37);
      ps.connect(sum,i%2);return{sum,o:s.o}
    });
    lines.forEach((li,i)=>lines.forEach((lj,j)=>{const m=G(H[j][i]*0.5);li.o.connect(m);m.connect(lj.sum)}));
    lines.forEach((li,i)=>{const o=G(i<2?0.7:-0.7);li.o.connect(o);o.connect(merge,0,i%2)});
    const gAvg=Math.pow(10,-3*T*1.5/rt);wetGain*=Math.sqrt(Math.max(0.05,1-gAvg*gAvg))*1.2;
  }
  const wet=G(wetGain);merge.connect(wet);wet.connect(out);
  return out
}
function buildToolsGraph(ctx,input,t,liveOut){
  let node=input;
  if(t.eq.on)node=buildEqGraph(ctx,node,t.eq,liveOut);
  if(t.sat.on)node=buildSatGraph(ctx,node,t.sat);
  if(t.fx.on)node=buildFxGraph(ctx,node,t.fx,liveOut);
  return node
}
// Offline: render EQ/Sat/FX to a stereo buffer (+ FX tail).
async function renderTools(buffer,t){
  const sr=buffer.sampleRate,tail=t.fx.on?Math.round(fxTailSeconds(t.fx)*sr):0,len=buffer.length+tail;
  const off=new OfflineAudioContext(2,len,sr);const src=off.createBufferSource();src.buffer=buffer;
  const o=buildToolsGraph(off,src,t);o.connect(off.destination);src.start(0);
  const r=await off.startRendering();
  let bad=false;for(let c=0;c<2&&!bad;c++){const d=r.getChannelData(c);for(let i=0;i<d.length;i+=97)if(!isFinite(d[i])){bad=true;break}}
  if(bad)throw new Error("Tools render produced invalid samples");
  return r
}
// ---------- Realtime loudness worklets (Blob URL module) ----------
function mmWorkletSource(){
  return "const MMDSP=("+MM_DSP_SOURCE.toString()+")();\n"+
  "class MMMeter extends AudioWorkletProcessor{constructor(){super();this.m=new MMDSP.LoudnessMeterDSP(sampleRate,2);this.n=0;this.port.onmessage=e=>{if(e.data&&e.data.reset)this.m.reset()}}\n"+
  "process(inputs,outputs){const i=inputs[0],o=outputs[0];if(!i||!i.length)return true;const ch=[i[0],i[1]||i[0]],n=i[0].length;this.m.process(ch,n);for(let c=0;c<o.length;c++)o[c].set(ch[Math.min(c,1)]);this.n+=n;if(this.n>=sampleRate/10){this.n=0;this.port.postMessage(this.m.snapshot())}return true}}\n"+
  "registerProcessor('mm-meter',MMMeter);\n"+
  "class MMAuto extends AudioWorkletProcessor{constructor(){super();this.a=new MMDSP.AutoMasterDSP(sampleRate,2);this.n=0;this.port.onmessage=e=>{this.a.configure(e.data||{})}}\n"+
  "process(inputs,outputs){const i=inputs[0],o=outputs[0];if(!i||!i.length)return true;const ch=[i[0],i[1]||i[0]],n=i[0].length;this.a.process(ch,[o[0],o[1]||new Float32Array(n)],n);this.n+=n;if(this.n>=sampleRate/5){this.n=0;this.port.postMessage(this.a.stats())}return true}}\n"+
  "registerProcessor('mm-automaster',MMAuto);\n"+
  "const MMS=("+MM_STUDIO_SOURCE.toString()+")();\n"+
  "class MMStudio extends AudioWorkletProcessor{constructor(o){super();this.d=new MMS.StudioDSP(sampleRate,(o.processorOptions||{}).s||{})}\n"+
  "process(inputs,outputs){const i=inputs[0],o=outputs[0];const n=o[0].length;if(!i||!i.length){for(let c=0;c<o.length;c++)o[c].fill(0);return true}this.d.process([i[0],i[1]||i[0]],[o[0],o[1]||new Float32Array(n)],n,0);return true}}\n"+
  "registerProcessor('mm-studio',MMStudio);\n"+
  "const MMV=("+MM_VOX_SOURCE.toString()+")(MMS);\n"+
  "class MMVox extends AudioWorkletProcessor{constructor(o){super();this.d=new MMV.VoxDSP(sampleRate,(o.processorOptions||{}).v||{});this.n=0}\n"+
  "process(inputs,outputs){const i=inputs[0],o=outputs[0];const n=o[0].length;if(!i||!i.length){for(let c=0;c<o.length;c++)o[c].fill(0);return true}this.d.process([i[0],i[1]||i[0]],[o[0],o[1]||new Float32Array(n)],n,0);this.n+=n;if(this.n>=sampleRate/20){this.n=0;this.port.postMessage(this.d.stats())}return true}}\n"+
  "registerProcessor('mm-vox',MMVox);\n"
}
async function mmLoadWorklets(ctx){
  if(!ctx.audioWorklet||typeof AudioWorkletNode==="undefined")return false;
  const src=mmWorkletSource();
  try{const url=URL.createObjectURL(new Blob([src],{type:"application/javascript"}));await ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);return true}catch(e){}
  try{await ctx.audioWorklet.addModule("data:application/javascript;base64,"+btoa(unescape(encodeURIComponent(src))));return true}catch(e){}
  return false
}
// Wrap a DSP in a node with a uniform {node, port-like API}; ScriptProcessor fallback.
function mmMakeTailNodes(ctx,useWorklet,onMeter,onAuto){
  const opts={numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:"explicit",channelInterpretation:"speakers"};
  if(useWorklet){
    const am=new AudioWorkletNode(ctx,"mm-automaster",opts),me=new AudioWorkletNode(ctx,"mm-meter",opts);
    me.port.onmessage=e=>onMeter(e.data);am.port.onmessage=e=>onAuto(e.data);
    return{am,me,send:(o)=>am.port.postMessage(o),resetMeter:()=>me.port.postMessage({reset:true}),mode:"AudioWorklet"}
  }
  const amD=new MMDSP.AutoMasterDSP(ctx.sampleRate,2),meD=new MMDSP.LoudnessMeterDSP(ctx.sampleRate,2);
  const am=ctx.createScriptProcessor(2048,2,2),me=ctx.createScriptProcessor(2048,2,2);let tick=0;
  am.onaudioprocess=e=>{const ib=e.inputBuffer,ob=e.outputBuffer,n=ib.length;amD.process([ib.getChannelData(0),ib.getChannelData(1)],[ob.getChannelData(0),ob.getChannelData(1)],n);onAuto(amD.stats())};
  me.onaudioprocess=e=>{const ib=e.inputBuffer,ob=e.outputBuffer,n=ib.length,ch=[ib.getChannelData(0),ib.getChannelData(1)];meD.process(ch,n);ob.getChannelData(0).set(ch[0]);ob.getChannelData(1).set(ch[1]);tick+=n;if(tick>=ctx.sampleRate/10){tick=0;onMeter(meD.snapshot())}};
  return{am,me,send:(o)=>amD.configure(o),resetMeter:()=>meD.reset(),mode:"ScriptProcessor"}
}
// Realtime version of renderMaster (preset shelves → compressor → makeup → soft ceiling).
function buildMasterApprox(ctx,input,opts){
  let node=input;
  if(opts.lowDb!==0){const f=ctx.createBiquadFilter();f.type="lowshelf";f.frequency.value=180;f.gain.value=opts.lowDb;node.connect(f);node=f}
  if(opts.highDb!==0){const f=ctx.createBiquadFilter();f.type="highshelf";f.frequency.value=10000;f.gain.value=opts.highDb;node.connect(f);node=f}
  const comp=ctx.createDynamicsCompressor();comp.threshold.value=opts.threshold;comp.knee.value=12;comp.ratio.value=opts.ratio;comp.attack.value=0.02;comp.release.value=0.18;node.connect(comp);
  const g=ctx.createGain();g.gain.value=dbToLin(Math.min(opts.makeupDb,3))*0.25;comp.connect(g);
  const ceil=dbToLin(opts.ceilingDb),ws=ctx.createWaveShaper(),n=2048,c=new Float32Array(n);
  for(let i=0;i<n;i++){const u=(i/(n-1)*2-1)*4;c[i]=ceil*Math.tanh(u/(ceil+1e-6))}
  ws.curve=c;g.connect(ws);return ws
}
/* ==========================================================================
   STUDIO CHAIN DSP (pure JS, time-domain only) — Smart Master processors
   Shared by the offline export (main thread) and the realtime AudioWorklet /
   ScriptProcessor preview. Design rules (to avoid "AI"/shimmer artifacts):
   - no FFT/spectral processing, no gating, no phase vocoder on the audio path
   - only broad min-phase IIR filters (no narrow resonant boosts) and smooth
     gain: every gain-reduction value goes through attack/release + a 2nd
     one-pole stage (C1-continuous, no zipper), applied per sample
   - no nonlinear waveshaping at all (dynamics = smooth gain only)
   ========================================================================== */
function MM_STUDIO_SOURCE(){
  "use strict";
  const TAU=2*Math.PI;
  // RBJ cookbook coefficients (normalised, a0=1). Shelves: q=0.7071 => slope S=1.
  function coefs(type,f,sr,q,gainDb){
    f=Math.max(1,Math.min(f,sr*0.45));q=q||0.7071;
    const w=TAU*f/sr,cs=Math.cos(w),sn=Math.sin(w),al=sn/(2*q),A=Math.pow(10,(gainDb||0)/40);
    let b0,b1,b2,a0,a1,a2;
    switch(type){
      case"lowpass":b0=(1-cs)/2;b1=1-cs;b2=b0;a0=1+al;a1=-2*cs;a2=1-al;break;
      case"highpass":b0=(1+cs)/2;b1=-(1+cs);b2=b0;a0=1+al;a1=-2*cs;a2=1-al;break;
      case"bandpass":b0=al;b1=0;b2=-al;a0=1+al;a1=-2*cs;a2=1-al;break; // 0 dB at centre
      case"notch":b0=1;b1=-2*cs;b2=1;a0=1+al;a1=-2*cs;a2=1-al;break;
      case"allpass":b0=1-al;b1=-2*cs;b2=1+al;a0=1+al;a1=-2*cs;a2=1-al;break;
      case"peaking":b0=1+al*A;b1=-2*cs;b2=1-al*A;a0=1+al/A;a1=-2*cs;a2=1-al/A;break;
      case"lowshelf":{const s=2*Math.sqrt(A)*al;b0=A*((A+1)-(A-1)*cs+s);b1=2*A*((A-1)-(A+1)*cs);b2=A*((A+1)-(A-1)*cs-s);a0=(A+1)+(A-1)*cs+s;a1=-2*((A-1)+(A+1)*cs);a2=(A+1)+(A-1)*cs-s;break}
      case"highshelf":{const s=2*Math.sqrt(A)*al;b0=A*((A+1)+(A-1)*cs+s);b1=-2*A*((A-1)+(A+1)*cs);b2=A*((A+1)+(A-1)*cs-s);a0=(A+1)-(A-1)*cs+s;a1=2*((A-1)-(A+1)*cs);a2=(A+1)-(A-1)*cs-s;break}
      default:b0=1;b1=0;b2=0;a0=1;a1=0;a2=0;
    }
    return{b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:a1/a0,a2:a2/a0}
  }
  // |H(f)| in dB of a coefficient set (for drawing curves)
  function magDb(c,f,sr){const w=TAU*f/sr,c1=Math.cos(w),s1=Math.sin(w),c2=Math.cos(2*w),s2=Math.sin(2*w);
    const nr=c.b0+c.b1*c1+c.b2*c2,ni=-(c.b1*s1+c.b2*s2),dr=1+c.a1*c1+c.a2*c2,di=-(c.a1*s1+c.a2*s2);
    return 10*Math.log10((nr*nr+ni*ni)/Math.max(1e-30,dr*dr+di*di))}
  class Biquad{constructor(c){this.c=c;this.z1=0;this.z2=0}run(x){const c=this.c,y=c.b0*x+this.z1;this.z1=c.b1*x-c.a1*y+this.z2;this.z2=c.b2*x-c.a2*y;return y}}
  const tc=(ms,sr)=>Math.exp(-1/Math.max(1,ms*sr/1000));
  const dB=p=>10*Math.log10(p+1e-20);
  function kneeGr(over,ratio,knee){const s=1-1/ratio;if(over<=-knee/2)return 0;if(over<knee/2){const u=over+knee/2;return s*u*u/(2*knee)}return s*over}
  // Smooth gain-reduction follower (dB): attack/release one-pole + 2nd one-pole => no corners, no zipper.
  class GrSmoother{constructor(sr,att,rel,post){this.a=tc(att,sr);this.r=tc(rel,sr);this.p=tc(post||2,sr);this.g1=0;this.g2=0}
    run(t){this.g1=t+(this.g1-t)*(t>this.g1?this.a:this.r);this.g2=this.g1+(this.g2-this.g1)*this.p;return this.g2}}
  class Stat{constructor(){this.max=0;this.sum=0;this.n=0}add(v){if(v>this.max)this.max=v;this.sum+=v;this.n++}get(){return{max:this.max,avg:this.n?this.sum/this.n:0}}}
  const ACT=1e-7; // -70 dB: below this the detectors don't act or count

  // ---- Clean-Up: DC blocker (3 Hz) + optional 4th-order Butterworth HPF @18 Hz + optional hum notches.
  class CleanUp{
    constructor(sr,p){this.R=1-TAU*3/sr;this.x1=[0,0];this.y1=[0,0];this.f=[[],[]];
      for(let c=0;c<2;c++){if(p.hpf){this.f[c].push(new Biquad(coefs("highpass",18,sr,0.5412)),new Biquad(coefs("highpass",18,sr,1.3066)))}
        const hum=Number(p.hum)||0;if(hum>0)for(let k=1;k<=3;k++)this.f[c].push(new Biquad(coefs("notch",hum*k,sr,25)))}}
    frame(x){for(let c=0;c<2;c++){let v=x[c];const y=v-this.x1[c]+this.R*this.y1[c];this.x1[c]=v;this.y1[c]=y;v=y;const f=this.f[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}}
  }
  // ---- Mono Bass: side channel high-passed with a Linkwitz-Riley 4th-order (LR4) filter => everything below f is mono.
  class MonoBass{
    constructor(sr,p){const f=Math.max(40,Math.min(250,p.freq||120));this.h1=new Biquad(coefs("highpass",f,sr,0.7071));this.h2=new Biquad(coefs("highpass",f,sr,0.7071))}
    frame(x){const m=(x[0]+x[1])*0.5,s=this.h2.run(this.h1.run((x[0]-x[1])*0.5));x[0]=m+s;x[1]=m-s}
  }
  // ---- Corrective EQ: 6 broad bands (low Q, min-phase) — no narrow resonant boosts.
  const CEQ_BANDS=[{t:"lowshelf",f:50,q:0.7071,n:"Sub"},{t:"peaking",f:120,q:0.7,n:"Low"},{t:"peaking",f:350,q:0.7,n:"Low-mid"},{t:"peaking",f:1000,q:0.7,n:"Mid"},{t:"peaking",f:3500,q:0.7,n:"Presence"},{t:"highshelf",f:12000,q:0.7071,n:"Air"}];
  function ceqCoefs(p,sr){const out=[];CEQ_BANDS.forEach((b,i)=>{const g=Math.max(-6,Math.min(6,Number(p["g"+i])||0));if(Math.abs(g)>=0.05)out.push(coefs(b.t,b.f,sr,b.q,g))});return out}
  class CorrEQ{constructor(sr,p){this.f=[[],[]];ceqCoefs(p,sr).forEach(c=>{this.f[0].push(new Biquad(c));this.f[1].push(new Biquad(c))})}
    frame(x){for(let c=0;c<2;c++){let v=x[c];const f=this.f[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}}}
  // ---- Dynamic band (dynamic EQ bell / de-esser): out = x - k*BP(x), k = 1-10^(-gr/20).
  // Detection: band RMS relative to full-band RMS (level-independent). Cut only, capped, smooth.
  class DynBand{
    constructor(sr,p,det,probe){this.bp=[new Biquad(coefs("bandpass",p.f,sr,p.q)),new Biquad(coefs("bandpass",p.f,sr,p.q))];
      this.thr=p.thr;this.max=Math.max(0,p.max||0);this.ratio=p.ratio||3;this.ce=tc(det.rms,sr);this.eb=0;this.ef=0;
      this.sm=new GrSmoother(sr,det.att,det.rel,2);this.stat=new Stat();this.rec=probe?[]:null;this.k=0;this.gr=0}
    frame(x){const bl=this.bp[0].run(x[0]),br=this.bp[1].run(x[1]);
      const pb=(bl*bl+br*br)*0.5,pf=(x[0]*x[0]+x[1]*x[1])*0.5;this.eb=pb+(this.eb-pb)*this.ce;this.ef=pf+(this.ef-pf)*this.ce;
      let t=0;const act=this.ef>ACT;
      if(act){const rel=dB(this.eb)-dB(this.ef);if(this.rec&&((this.k++)&31)===0)this.rec.push(rel);
        if(this.max>0){t=kneeGr(rel-this.thr,this.ratio,4);t=this.max*Math.tanh(t/this.max)}}
      const gr=this.sm.run(t);this.gr=gr;if(act)this.stat.add(gr);
      if(gr>1e-6){const k=1-Math.pow(10,-gr/20);x[0]-=k*bl;x[1]-=k*br}}
  }
  // ---- 3-band compressor, LR4 crossovers, phase-coherent sum (low band gets the 2nd crossover's allpass).
  class Multiband{
    constructor(sr,p,probe){const x1=Math.max(40,Math.min(400,p.x1||120)),x2=Math.max(Math.max(800,x1*3),Math.min(8000,p.x2||2500));
      const LP=f=>new Biquad(coefs("lowpass",f,sr,0.7071)),HP=f=>new Biquad(coefs("highpass",f,sr,0.7071));
      this.ch=[0,1].map(()=>({l1:LP(x1),l2:LP(x1),ap:new Biquad(coefs("allpass",x2,sr,0.7071)),h1:HP(x1),h2:HP(x1),m1:LP(x2),m2:LP(x2),t1:HP(x2),t2:HP(x2)}));
      const T=[[30,300],[15,200],[6,120]];
      this.b=[0,1,2].map(i=>({thr:Number(p["t"+i]),ratio:Math.max(1,Number(p["r"+i])||1),ce:tc(T[i][0]*0.5,sr),e:0,sm:new GrSmoother(sr,T[i][0],T[i][1],3),stat:new Stat(),rec:probe?[]:null,g:1}));
      this.v=[new Float64Array(3),new Float64Array(3)];this.k=0}
    frame(x){const v=this.v;
      for(let c=0;c<2;c++){const f=this.ch[c],s=x[c],h=f.h2.run(f.h1.run(s));v[c][0]=f.ap.run(f.l2.run(f.l1.run(s)));v[c][1]=f.m2.run(f.m1.run(h));v[c][2]=f.t2.run(f.t1.run(h))}
      const rec=((this.k++)&31)===0;
      for(let i=0;i<3;i++){const b=this.b[i],p=(v[0][i]*v[0][i]+v[1][i]*v[1][i])*0.5;b.e=p+(b.e-p)*b.ce;
        let t=0;const act=b.e>ACT;
        if(act){const lv=dB(b.e);if(b.rec&&rec)b.rec.push(lv);if(b.ratio>1.001){t=kneeGr(lv-b.thr,b.ratio,6);t=6*Math.tanh(t/6)}}
        const gr=b.sm.run(t);if(act)b.stat.add(gr);b.g=gr>1e-6?Math.pow(10,-gr/20):1}
      const g0=this.b[0].g,g1=this.b[1].g,g2=this.b[2].g;
      x[0]=v[0][0]*g0+v[0][1]*g1+v[0][2]*g2;x[1]=v[1][0]*g0+v[1][1]*g1+v[1][2]*g2}
  }
  // ---- Glue compressor (SSL-style bus comp): stereo-linked, sidechain HPF 90 Hz, soft knee,
  // slow attack, auto (dual time-constant) release, gain reduction soft-capped at maxGr.
  class Glue{
    constructor(sr,p,probe){this.thr=Number(p.thr);this.ratio=Math.max(1,Number(p.ratio)||2);this.maxGr=Math.max(0.1,Number(p.maxGr)||2);this.mix=Math.max(0,Math.min(1,(p.mix==null?100:p.mix)/100));
      const att=Math.max(0.1,Number(p.attack)||30),rel=Number(p.release)||0;this.auto=!(rel>0);
      this.sc=new Biquad(coefs("highpass",90,sr,0.7071));this.ce=tc(5,sr);this.e=0;
      this.s1=new GrSmoother(sr,att,this.auto?120:rel*1000,3);this.s2=new GrSmoother(sr,400,1500,3);this.stat=new Stat();this.rec=probe?[]:null;this.k=0;this.gr=0}
    frame(x){const s=this.sc.run((x[0]+x[1])*0.5),p=s*s;this.e=p+(this.e-p)*this.ce;
      let t=0;const act=this.e>ACT;
      if(act){const lv=dB(this.e)+3.01;if(this.rec&&((this.k++)&31)===0)this.rec.push(lv);t=kneeGr(lv-this.thr,this.ratio,6)}
      let gr=this.s1.run(t);if(this.auto)gr=Math.max(gr,this.s2.run(t));
      gr=this.maxGr*Math.tanh(gr/this.maxGr);this.gr=gr;if(act)this.stat.add(gr);
      if(gr>1e-6){const g=1-this.mix+this.mix*Math.pow(10,-gr/20);x[0]*=g;x[1]*=g}}
  }
  // ---- The whole studio chain. s = settings object (same shape as the UI state).
  class StudioDSP{
    constructor(sr,s,opt){opt=opt||{};this.sr=sr;const probe=!!opt.probe;this.st=[];this.x=[0,0];this.trace=opt.traceEvery?{every:opt.traceEvery,data:{}}:null;this.ti=0;
      const add=(k,o)=>{this.st.push(o);this[k]=o};
      if(s.clean&&s.clean.on)add("clean",new CleanUp(sr,s.clean));
      if(s.mono&&s.mono.on)add("mono",new MonoBass(sr,s.mono));
      if(s.ceq&&s.ceq.on)add("ceq",new CorrEQ(sr,s.ceq));
      if(s.deq&&s.deq.on){add("mud",new DynBand(sr,{f:s.deq.mudF,q:1.1,thr:s.deq.mudThr,max:s.deq.mudMax,ratio:3},{rms:20,att:20,rel:200},probe));
        add("harsh",new DynBand(sr,{f:s.deq.harshF,q:0.7,thr:s.deq.harshThr,max:s.deq.harshMax,ratio:3},{rms:10,att:8,rel:120},probe))}
      if(s.dess&&s.dess.on)add("dess",new DynBand(sr,{f:s.dess.freq,q:1.0,thr:s.dess.thr,max:s.dess.max,ratio:4},{rms:3,att:1.5,rel:60},probe));
      if(s.mb&&s.mb.on)add("mb",new Multiband(sr,s.mb,probe));
      if(s.glue&&s.glue.on)add("glue",new Glue(sr,s.glue,probe));
    }
    get active(){return this.st.length>0}
    process(inp,out,n,off){off=off||0;const st=this.st,ns=st.length,x=this.x,L=inp[0],R=inp[1]||inp[0],oL=out[0],oR=out[1],tr=this.trace;
      for(let i=0;i<n;i++){x[0]=L[off+i];x[1]=R[off+i];for(let j=0;j<ns;j++)st[j].frame(x);
        if(tr&&(this.ti++%tr.every)===0)this._trace();
        oL[off+i]=x[0];if(oR)oR[off+i]=x[1]}}
    _trace(){const d=this.trace.data,push=(k,v)=>{(d[k]=d[k]||[]).push(v)};
      ["mud","harsh","dess","glue"].forEach(k=>{if(this[k])push(k,this[k].gr)});
      if(this.mb)this.mb.b.forEach((b,i)=>push("mb"+i,-20*Math.log10(b.g)))}
    stats(){const o={};["mud","harsh","dess","glue"].forEach(k=>{if(this[k])o[k]=this[k].stat.get()});if(this.mb)o.mb=this.mb.b.map(b=>b.stat.get());return o}
    probes(){const o={};["mud","harsh","dess","glue"].forEach(k=>{if(this[k]&&this[k].rec)o[k]=this[k].rec});if(this.mb&&this.mb.b[0].rec)o.mb=this.mb.b.map(b=>b.rec);return o}
  }
  return{coefs,magDb,Biquad,StudioDSP,CEQ_BANDS}
}
const MMS=MM_STUDIO_SOURCE();
/* ==========================================================================
   VOXBOX — vocal chain + Valhalla-style space + FabFilter/Waves-style tools
   --------------------------------------------------------------------------
   Processors are original in-browser designs. FabFilter, Waves Audio and
   ValhallaDSP have no web SDKs; this project is not affiliated with or
   endorsed by those companies. Names describe style only. No FFT, no phase
   vocoder, no pitch correction, no shimmer (no pitch-shifted reverb tails).
   Dynamics use the same smooth attack/release + second one-pole stage as
   the studio chain.
   Signal flow (when VoxBox is on): gate → vocal EQ → API EQ → Pro-Q →
   SSL strip → de-esser → vocal comp → Pro-C → CLA → warmth → doubler →
   V-Space reverb/delay → H-Send delay/reverb → (rest of the app chain).
   ========================================================================== */
function MM_VOX_SOURCE(MMS){
  "use strict";
  const coefs=MMS.coefs,Biquad=MMS.Biquad;
  const tc=(ms,sr)=>Math.exp(-1/Math.max(1,ms*sr/1000));
  const dB=p=>10*Math.log10(p+1e-20);
  function kneeGr(over,ratio,knee){const s=1-1/ratio;if(over<=-knee/2)return 0;if(over<knee/2){const u=over+knee/2;return s*u*u/(2*knee)}return s*over}
  class GrSmoother{constructor(sr,att,rel,post){this.a=tc(att,sr);this.r=tc(rel,sr);this.p=tc(post||2,sr);this.g1=0;this.g2=0}
    run(t){this.g1=t+(this.g1-t)*(t>this.g1?this.a:this.r);this.g2=this.g1+(this.g2-this.g1)*this.p;return this.g2}}
  class Stat{constructor(){this.max=0;this.sum=0;this.n=0}add(v){if(v>this.max)this.max=v;this.sum+=v;this.n++}get(){return{max:this.max,avg:this.n?this.sum/this.n:0}}}
  const ACT=1e-7;
  // Downward expander: closes smoothly below threshold, range-capped, never a hard mute.
  class Gate{
    constructor(sr,p){this.thr=Number(p.thr);this.range=Math.max(0,Number(p.range)||12);this.ratio=Math.max(1.01,Number(p.ratio)||2);
      this.sc=new Biquad(coefs("highpass",120,sr,0.7071));this.ce=tc(8,sr);this.e=0;
      this.sm=new GrSmoother(sr,Math.max(0.2,Number(p.attack)||2),Math.max(20,Number(p.release)||80),3);this.stat=new Stat();this.gr=0}
    frame(x){const s=this.sc.run((x[0]+x[1])*0.5),p=s*s;this.e=p+(this.e-p)*this.ce;
      let t=0;const lv=dB(this.e)+3.01,under=this.thr-lv;
      if(this.range>0&&under>-3){const s=this.ratio-1,kn=6;if(under<=-kn/2)t=0;else if(under<kn/2){const u=under+kn/2;t=s*u*u/(2*kn)}else t=s*under;t=this.range*Math.tanh(Math.max(0,t)/this.range)}
      const gr=this.sm.run(t);this.gr=gr;if(this.e>ACT||gr>0.1)this.stat.add(gr);
      if(gr>1e-6){const g=Math.pow(10,-gr/20);x[0]*=g;x[1]*=g}}
  }
  const VEQ_BANDS=[{t:"peaking",f:220,q:0.8,k:"body",n:"Body"},{t:"peaking",f:900,q:1.0,k:"nasal",n:"Nasal"},{t:"peaking",f:4000,q:0.8,k:"presence",n:"Presence"},{t:"highshelf",f:11000,q:0.7071,k:"air",n:"Air"}];
  class VocalEQ{
    constructor(sr,p){this.f=[[],[]];
      const hpf=Math.max(40,Math.min(240,Number(p.hpf)||80));
      for(let c=0;c<2;c++){this.f[c].push(new Biquad(coefs("highpass",hpf,sr,0.7071)));
        VEQ_BANDS.forEach(b=>{const g=Math.max(-8,Math.min(8,Number(p[b.k])||0));if(Math.abs(g)>=0.05)this.f[c].push(new Biquad(coefs(b.t,b.f,sr,b.q,g)))})}
    }
    frame(x){for(let c=0;c<2;c++){let v=x[c];const f=this.f[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}}
  }
  // Split-band de-esser (same structure as the studio DynBand).
  class Dess{
    constructor(sr,p){const f=Math.max(4000,Math.min(10000,p.freq||7000));
      this.bp=[new Biquad(coefs("bandpass",f,sr,1.0)),new Biquad(coefs("bandpass",f,sr,1.0))];
      this.thr=Number(p.thr);this.max=Math.max(0,p.max||0);this.ratio=4;this.ce=tc(3,sr);this.eb=0;this.ef=0;
      this.sm=new GrSmoother(sr,1.5,60,2);this.stat=new Stat();this.gr=0}
    frame(x){const bl=this.bp[0].run(x[0]),br=this.bp[1].run(x[1]);
      const pb=(bl*bl+br*br)*0.5,pf=(x[0]*x[0]+x[1]*x[1])*0.5;this.eb=pb+(this.eb-pb)*this.ce;this.ef=pf+(this.ef-pf)*this.ce;
      let t=0;const act=this.ef>ACT;
      if(act&&this.max>0){t=kneeGr((dB(this.eb)-dB(this.ef))-this.thr,this.ratio,4);t=this.max*Math.tanh(t/this.max)}
      const gr=this.sm.run(t);this.gr=gr;if(act)this.stat.add(gr);
      if(gr>1e-6){const k=1-Math.pow(10,-gr/20);x[0]-=k*bl;x[1]-=k*br}}
  }
  // Vocal compressor: stereo-linked, 120 Hz SC HPF, soft knee, capped GR, makeup + mix.
  class VoxComp{
    constructor(sr,p){this.thr=Number(p.thr);this.ratio=Math.max(1,Number(p.ratio)||3);this.maxGr=Math.max(0.1,Number(p.maxGr)||8);
      this.mix=Math.max(0,Math.min(1,(p.mix==null?100:p.mix)/100));this.makeup=Math.pow(10,Math.max(-6,Math.min(12,Number(p.makeup)||0))/20);
      const att=Math.max(0.2,Number(p.attack)||8),rel=Math.max(20,Number(p.release)||80);
      this.sc=new Biquad(coefs("highpass",120,sr,0.7071));this.ce=tc(5,sr);this.e=0;
      this.sm=new GrSmoother(sr,att,rel,3);this.stat=new Stat();this.gr=0}
    frame(x){const s=this.sc.run((x[0]+x[1])*0.5),p=s*s;this.e=p+(this.e-p)*this.ce;
      let t=0;const act=this.e>ACT;
      if(act)t=kneeGr((dB(this.e)+3.01)-this.thr,this.ratio,6);
      let gr=this.sm.run(t);gr=this.maxGr*Math.tanh(gr/this.maxGr);this.gr=gr;if(act)this.stat.add(gr);
      const cg=gr>1e-6?Math.pow(10,-gr/20):1,g=(1-this.mix+this.mix*cg)*this.makeup;x[0]*=g;x[1]*=g}
  }
  function proqBandOn(b){if(!b||b.on===false)return false;const t=b.type||"peaking";if(t==="highpass"||t==="lowpass"||t==="notch")return true;return Math.abs(Number(b.g)||0)>=0.05}
  class ProQ{
    constructor(sr,p){this.f=[[],[]];const bands=p.bands||[];
      for(let c=0;c<2;c++)bands.forEach(b=>{if(!proqBandOn(b))return;const t=b.type||"peaking",f=Math.max(20,Math.min(20000,Number(b.f)||1000));
        const q=Math.max(0.1,Math.min(18,Number(b.q)||1)),g=Math.max(-18,Math.min(18,Number(b.g)||0));this.f[c].push(new Biquad(coefs(t,f,sr,q,g)))})}
    frame(x){for(let c=0;c<2;c++){let v=x[c];const f=this.f[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}}
  }
  function apiQ(g){return 0.55+0.11*Math.abs(g)}
  class ApiEQ{
    constructor(sr,p){this.f=[[],[]];
      const specs=[["lowshelf",p.lfF||150,p.lfG||0,0.7071],["peaking",p.lmF||400,p.lmG||0,0],["peaking",p.hmF||2500,p.hmG||0,0],["peaking",p.hfF||8000,p.hfG||0,0],["highshelf",p.airF||12000,p.airG||0,0.7071]];
      for(let c=0;c<2;c++)specs.forEach(s=>{const t=s[0],f=Math.max(20,Math.min(20000,Number(s[1])||1000)),g=Math.max(-12,Math.min(12,Number(s[2])||0));if(Math.abs(g)<0.05)return;const q=s[3]||apiQ(g);this.f[c].push(new Biquad(coefs(t,f,sr,q,g)))})}
    frame(x){for(let c=0;c<2;c++){let v=x[c];const f=this.f[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}}
  }
  const PROC_CHAR={clean:{rms:true,auto:false,knee:8},classic:{rms:false,auto:false,knee:4},opto:{rms:true,auto:true,knee:8},vocal:{rms:false,auto:false,knee:6},punch:{rms:false,auto:false,knee:3}};
  class ProC{
    constructor(sr,p){const st=PROC_CHAR[p.style]||PROC_CHAR.vocal;this.thr=Number(p.thr);this.ratio=Math.max(1,Number(p.ratio)||3);this.maxGr=Math.max(0.1,Number(p.maxGr)||10);
      this.mix=Math.max(0,Math.min(1,(p.mix==null?100:p.mix)/100));this.makeup=Math.pow(10,Math.max(-6,Math.min(12,Number(p.makeup)||0))/20);
      const att=Math.max(0.2,Number(p.attack)||8),rel=Math.max(20,Number(p.release)||80);this.knee=Math.max(0,p.knee==null?st.knee:Number(p.knee));
      this.auto=!!st.auto;this.sc=new Biquad(coefs("highpass",100,sr,0.7071));this.ce=tc(st.rms?12:3,sr);this.e=0;
      this.sm=new GrSmoother(sr,att,rel,3);this.s2=this.auto?new GrSmoother(sr,200,900,3):null;this.stat=new Stat();this.gr=0}
    frame(x){const s=this.sc.run((x[0]+x[1])*0.5),pw=s*s;this.e=pw+(this.e-pw)*this.ce;let t=0;const act=this.e>ACT;
      if(act)t=kneeGr((dB(this.e)+3.01)-this.thr,this.ratio,this.knee);
      let gr=this.sm.run(t);if(this.s2)gr=Math.max(gr,this.s2.run(t));gr=this.maxGr*Math.tanh(gr/this.maxGr);this.gr=gr;if(act)this.stat.add(gr);
      const cg=gr>1e-6?Math.pow(10,-gr/20):1,g=(1-this.mix+this.mix*cg)*this.makeup;x[0]*=g;x[1]*=g}
  }
  class ClaComp{
    constructor(sr,p){const fet=p.mode==="fet",peak=Math.max(0,Math.min(1,(Number(p.peak)||0)/100));
      this.thr=-8-peak*22;this.ratio=fet?8:4;this.maxGr=fet?16:12;this.knee=fet?3:8;
      this.mix=Math.max(0,Math.min(1,(p.mix==null?100:p.mix)/100));this.makeup=Math.pow(10,Math.max(0,Math.min(12,(Number(p.gain)||0)/100*12))/20);
      this.sc=new Biquad(coefs("highpass",80,sr,0.7071));this.ce=tc(fet?3:10,sr);this.e=0;
      this.sm=new GrSmoother(sr,fet?0.4:15,fet?70:140,3);this.s2=fet?null:new GrSmoother(sr,220,900,3);this.stat=new Stat();this.gr=0}
    frame(x){const s=this.sc.run((x[0]+x[1])*0.5),pw=s*s;this.e=pw+(this.e-pw)*this.ce;let t=0;const act=this.e>ACT;
      if(act)t=kneeGr((dB(this.e)+3.01)-this.thr,this.ratio,this.knee);
      let gr=this.sm.run(t);if(this.s2)gr=Math.max(gr,this.s2.run(t));gr=this.maxGr*Math.tanh(gr/this.maxGr);this.gr=gr;if(act)this.stat.add(gr);
      const cg=gr>1e-6?Math.pow(10,-gr/20):1,g=(1-this.mix+this.mix*cg)*this.makeup;x[0]*=g;x[1]*=g}
  }
  class SslStrip{
    constructor(sr,p){this.pre=[[],[]];this.eq=[[],[]];
      if(p.hpfOn){const f=Math.max(20,Math.min(400,Number(p.hpf)||80));for(let c=0;c<2;c++)this.pre[c].push(new Biquad(coefs("highpass",f,sr,0.7071)))}
      if(p.lpfOn){const f=Math.max(3000,Math.min(20000,Number(p.lpf)||18000));for(let c=0;c<2;c++)this.pre[c].push(new Biquad(coefs("lowpass",f,sr,0.7071)))}
      const specs=[];
      const lfG=Number(p.lfG)||0;if(Math.abs(lfG)>=0.05)specs.push([p.lfBell?"peaking":"lowshelf",p.lfF||80,p.lfBell?1:0.7071,lfG]);
      const lmfG=Number(p.lmfG)||0;if(Math.abs(lmfG)>=0.05)specs.push(["peaking",p.lmfF||250,Math.max(0.4,Math.min(3,Number(p.lmfQ)||1)),lmfG]);
      const hmfG=Number(p.hmfG)||0;if(Math.abs(hmfG)>=0.05)specs.push(["peaking",p.hmfF||2500,Math.max(0.4,Math.min(3,Number(p.hmfQ)||1)),hmfG]);
      const hfG=Number(p.hfG)||0;if(Math.abs(hfG)>=0.05)specs.push([p.hfBell?"peaking":"highshelf",p.hfF||10000,p.hfBell?1:0.7071,hfG]);
      for(let c=0;c<2;c++)specs.forEach(s=>this.eq[c].push(new Biquad(coefs(s[0],Math.max(20,Math.min(20000,s[1])),sr,s[2],Math.max(-12,Math.min(12,s[3]))))));
      this.comp=p.compOn?new VoxComp(sr,{thr:p.thr,ratio:p.ratio,attack:p.attack,release:p.release,maxGr:p.maxGr||10,mix:p.mix,makeup:p.makeup}):null;
      this.gate=p.gateOn?new Gate(sr,{thr:p.gateThr,range:p.gateRange,attack:p.gateAtt,release:p.gateRel,ratio:2}):null;
      this.stat=this.comp?this.comp.stat:new Stat();this.gr=0}
    frame(x){for(let c=0;c<2;c++){let v=x[c];const f=this.pre[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}
      if(this.comp)this.comp.frame(x);if(this.gate)this.gate.frame(x);
      for(let c=0;c<2;c++){let v=x[c];const f=this.eq[c];for(let j=0;j<f.length;j++)v=f[j].run(v);x[c]=v}
      this.gr=this.comp?this.comp.gr:0}
  }
  class VoxDSP{
    constructor(sr,v){this.st=[];this.x=[0,0];
      const add=(k,o)=>{this.st.push(o);this[k]=o};
      if(v.gate&&v.gate.on)add("gate",new Gate(sr,v.gate));
      if(v.eq&&v.eq.on)add("eq",new VocalEQ(sr,v.eq));
      if(v.api&&v.api.on)add("api",new ApiEQ(sr,v.api));
      if(v.proq&&v.proq.on)add("proq",new ProQ(sr,v.proq));
      if(v.ssl&&v.ssl.on)add("ssl",new SslStrip(sr,v.ssl));
      if(v.dess&&v.dess.on)add("dess",new Dess(sr,v.dess));
      if(v.comp&&v.comp.on)add("comp",new VoxComp(sr,v.comp));
      if(v.proc&&v.proc.on)add("proc",new ProC(sr,v.proc));
      if(v.cla&&v.cla.on)add("cla",new ClaComp(sr,v.cla));
    }
    get active(){return this.st.length>0}
    process(inp,out,n,off){off=off||0;const st=this.st,ns=st.length,x=this.x,L=inp[0],R=inp[1]||inp[0],oL=out[0],oR=out[1];
      for(let i=0;i<n;i++){x[0]=L[off+i];x[1]=R[off+i];for(let j=0;j<ns;j++)st[j].frame(x);oL[off+i]=x[0];if(oR)oR[off+i]=x[1]}}
    stats(){const o={};["gate","dess","comp","proc","cla"].forEach(k=>{if(this[k])o[k]=this[k].stat.get()});
      if(this.ssl){o.ssl=this.ssl.stat.get();if(this.ssl.gate)o.sslGate=this.ssl.gate.stat.get()}
      o.gr={proc:this.proc?this.proc.gr:0,cla:this.cla?this.cla.gr:0,ssl:this.ssl?this.ssl.gr:0};
      return o}
  }
  return{VoxDSP,VEQ_BANDS}
}
const MMV=MM_VOX_SOURCE(MMS);
const VOX_PRESETS={
  Off:{label:"Off",blurb:"Bypassed",hint:"VoxBox is off. The vocal chain is completely bypassed — the master is identical to the rest of the app."},
  Rap:{label:"Rap Lead",blurb:"Tight · present",hint:"Tight high-pass, present mid, firm compression, strong de-ess, light warmth, short plate and a slap. Built for a rap lead in a dense mix.",
    eq:{on:true,hpf:100,body:-1,nasal:-1.5,presence:2.5,air:1},dess:{on:true,freq:7500,thr:-15,max:7},comp:{on:true,thr:-16,ratio:4,attack:5,release:60,maxGr:8,mix:100,makeup:2},
    gate:{on:true,thr:-38,range:14,attack:2,release:70,ratio:2.5},warm:{on:true,drive:15,tone:-15,mix:25},double:{on:true,mix:15,width:70,time:16},
    verb:{on:true,mode:"plate",mix:8,size:28,decay:22,tone:62,pre:12},delay:{on:true,mode:"slap",mix:12,time:18,feedback:10,tone:50,age:15}},
  RnB:{label:"Clean R&B",blurb:"Smooth · silky",hint:"Softer EQ, gentle glue, silk de-ess, warm plate and a little vintage delay. Smooth R&B / sung hooks.",
    eq:{on:true,hpf:80,body:1,nasal:-1,presence:1.5,air:2.5},dess:{on:true,freq:6500,thr:-17,max:5},comp:{on:true,thr:-20,ratio:2.5,attack:12,release:120,maxGr:6,mix:100,makeup:1.5},
    gate:{on:true,thr:-44,range:8,attack:3,release:100,ratio:2},warm:{on:true,drive:25,tone:-30,mix:35},double:{on:true,mix:20,width:80,time:20},
    verb:{on:true,mode:"plate",mix:16,size:48,decay:40,tone:55,pre:18},delay:{on:true,mode:"vintage",mix:8,time:32,feedback:22,tone:40,age:25}},
  Pop:{label:"Autotuned Pop",blurb:"Bright · stacked · no pitch FX",hint:"Bright, tight pop vocal with a wider double and a short ping-pong. No pitch correction and no robot sound — polish only, so it stays clean.",
    eq:{on:true,hpf:90,body:0,nasal:-2,presence:3,air:3},dess:{on:true,freq:8000,thr:-14,max:8},comp:{on:true,thr:-18,ratio:4,attack:6,release:70,maxGr:8,mix:100,makeup:2},
    gate:{on:true,thr:-40,range:10,attack:2,release:80,ratio:2},warm:{on:true,drive:18,tone:-5,mix:20},double:{on:true,mix:30,width:90,time:18},
    verb:{on:true,mode:"plate",mix:10,size:32,decay:28,tone:68,pre:14},delay:{on:true,mode:"pingpong",mix:14,time:28,feedback:20,tone:55,age:10}},
  LoFi:{label:"Lo-Fi",blurb:"Dark · dusty · warm",hint:"Darker top, more warmth, a small room and a worn vintage echo. No shimmer, just colour.",
    eq:{on:true,hpf:160,body:1.5,nasal:0,presence:-1,air:-4},dess:{on:true,freq:6000,thr:-18,max:4},comp:{on:true,thr:-18,ratio:3,attack:10,release:90,maxGr:6,mix:100,makeup:1},
    gate:{on:false,thr:-40,range:10,attack:3,release:90,ratio:2},warm:{on:true,drive:55,tone:-50,mix:70},double:{on:false,mix:10,width:50,time:22},
    verb:{on:true,mode:"room",mix:8,size:22,decay:16,tone:35,pre:8},delay:{on:true,mode:"vintage",mix:15,time:38,feedback:30,tone:28,age:55}},
  Radio:{label:"Radio Ready",blurb:"Forward · mid focus",hint:"Presence-forward EQ, firm compression, short room and a slap — built to cut on small speakers.",
    eq:{on:true,hpf:100,body:-0.5,nasal:-1,presence:3.5,air:1.5},dess:{on:true,freq:6500,thr:-15,max:6},comp:{on:true,thr:-16,ratio:3.5,attack:8,release:80,maxGr:7,mix:100,makeup:2},
    gate:{on:true,thr:-42,range:10,attack:2,release:75,ratio:2},warm:{on:true,drive:20,tone:-15,mix:25},double:{on:true,mix:18,width:75,time:16},
    verb:{on:true,mode:"room",mix:8,size:24,decay:18,tone:58,pre:8},delay:{on:true,mode:"slap",mix:8,time:16,feedback:8,tone:52,age:12}},
  Podcast:{label:"Podcast / Voice",blurb:"Clear · spoken",hint:"Speech-friendly high-pass, a nasal dip, gentle compression, a useful expander and almost no space — for voice-over, podcasts and talking hooks.",
    eq:{on:true,hpf:90,body:0.5,nasal:-2,presence:1.5,air:0.5},dess:{on:true,freq:6500,thr:-16,max:6},comp:{on:true,thr:-20,ratio:3,attack:10,release:100,maxGr:6,mix:100,makeup:2},
    gate:{on:true,thr:-36,range:18,attack:3,release:90,ratio:3},warm:{on:true,drive:12,tone:-20,mix:15},double:{on:false,mix:0,width:50,time:16},
    verb:{on:true,mode:"room",mix:4,size:18,decay:12,tone:48,pre:6},delay:{on:false,mode:"slap",mix:0,time:16,feedback:8,tone:50,age:10}}
};
const VOX_SPACE_PRESETS={
  TightPlate:{label:"Tight Plate",blurb:"Short · bright",verb:{on:true,mode:"plate",mix:15,size:26,decay:24,tone:66,pre:10},delay:{on:false,mode:"slap",mix:0,time:16,feedback:8,tone:50,age:10},hint:"Dense, short plate — classic vocal throw."},
  LushHall:{label:"Lush Hall",blurb:"Big · smooth",verb:{on:true,mode:"hall",mix:22,size:70,decay:62,tone:50,pre:32},delay:{on:false,mode:"vintage",mix:0,time:40,feedback:25,tone:40,age:20},hint:"Longer hall with a smooth, unpitched tail. No shimmer."},
  IntimateRoom:{label:"Intimate Room",blurb:"Close · short",verb:{on:true,mode:"room",mix:12,size:20,decay:16,tone:46,pre:8},delay:{on:false,mode:"slap",mix:0,time:14,feedback:6,tone:50,age:8},hint:"Small room: early reflections, a short tail, stays close."},
  VintageEcho:{label:"Vintage Echo",blurb:"Tape-style delay",verb:{on:false,mode:"room",mix:0,size:20,decay:14,tone:40,pre:8},delay:{on:true,mode:"vintage",mix:18,time:40,feedback:35,tone:35,age:50},hint:"Worn, damped echo with gentle wow — no pitch-shifted repeats."},
  Slapback:{label:"Slapback",blurb:"Short throw",verb:{on:false,mode:"plate",mix:0,size:20,decay:14,tone:50,pre:8},delay:{on:true,mode:"slap",mix:16,time:16,feedback:8,tone:50,age:18},hint:"Classic 80–130 ms slap, almost no feedback."},
  DreamDelay:{label:"Dream Delay",blurb:"Long · dark · no shimmer",verb:{on:true,mode:"hall",mix:10,size:55,decay:48,tone:42,pre:24},delay:{on:true,mode:"vintage",mix:20,time:58,feedback:42,tone:30,age:40},hint:"Long dark delay plus a soft hall. Time-domain only — no octave shimmer."}
};
function defaultProQBands(){return[{on:false,type:"highpass",f:40,g:0,q:0.7071},{on:true,type:"lowshelf",f:80,g:0,q:0.7},{on:true,type:"peaking",f:200,g:0,q:1.1},{on:true,type:"peaking",f:500,g:0,q:1.1},{on:true,type:"peaking",f:1200,g:0,q:1},{on:true,type:"peaking",f:3500,g:0,q:1},{on:true,type:"highshelf",f:10000,g:0,q:0.7},{on:false,type:"lowpass",f:18000,g:0,q:0.7071}]}
const VOX_DEFAULT={on:false,preset:"Off",spacePreset:null,pluginPreset:null,
  eq:{on:false,hpf:80,body:0,nasal:0,presence:0,air:0},
  dess:{on:false,freq:7000,thr:-16,max:6},
  comp:{on:false,thr:-18,ratio:3,attack:8,release:80,maxGr:8,mix:100,makeup:0},
  gate:{on:false,thr:-40,range:12,attack:2,release:80,ratio:2},
  warm:{on:false,drive:20,tone:-20,mix:40},
  double:{on:false,mix:25,width:80,time:18,voices:2},
  verb:{on:false,mode:"plate",mix:12,size:40,decay:35,tone:55,pre:20},
  delay:{on:false,mode:"vintage",mix:10,time:35,feedback:25,tone:45,age:30},
  proq:{on:false,sel:0,bands:defaultProQBands()},
  proc:{on:false,style:"vocal",thr:-18,ratio:3,attack:8,release:80,knee:6,maxGr:10,makeup:0,mix:100},
  cla:{on:false,mode:"opto",peak:40,gain:35,mix:100},
  ssl:{on:false,hpf:80,hpfOn:true,lpf:18000,lpfOn:false,lfF:80,lfG:0,lfBell:false,lmfF:250,lmfG:0,lmfQ:1,hmfF:2500,hmfG:0,hmfQ:1,hfF:10000,hfG:0,hfBell:false,compOn:true,thr:-18,ratio:4,attack:3,release:100,makeup:1,mix:100,maxGr:8,gateOn:false,gateThr:-40,gateRange:12,gateAtt:2,gateRel:80},
  api:{on:false,lfF:150,lfG:0,lmF:400,lmG:0,hmF:2500,hmG:0,hfF:8000,hfG:0,airF:12000,airG:0},
  hsend:{delay:{on:false,mode:"analog",mix:12,time:35,feedback:28,tone:48,lofi:25},verb:{on:false,mode:"chamber",mix:10,size:42,decay:38,tone:52,pre:16}}
};
const vox=JSON.parse(JSON.stringify(VOX_DEFAULT));
function voxSnapshot(){return JSON.parse(JSON.stringify(vox))}
function voxHSendOn(v){v=v||vox;return!!(v.hsend&&(v.hsend.delay.on||v.hsend.verb.on))}
function voxDspActive(v){v=v||vox;return!!(v.eq.on||v.dess.on||v.comp.on||v.gate.on||(v.proq&&v.proq.on)||(v.proc&&v.proc.on)||(v.cla&&v.cla.on)||(v.ssl&&v.ssl.on)||(v.api&&v.api.on))}
function voxFxActive(v){v=v||vox;return!!(v.warm.on||v.double.on||v.verb.on||v.delay.on||voxHSendOn(v))}
function voxActive(v){v=v||vox;return!!(v.on&&(voxDspActive(v)||voxFxActive(v)))}
function voxLabel(){if(!voxActive())return"";const pl=vox.pluginPreset&&VOX_PLUGIN_PRESETS[vox.pluginPreset];if(pl)return" + VoxBox "+pl.label;const p=VOX_PRESETS[vox.preset];return" + VoxBox"+(p&&vox.preset!=="Off"?" "+p.label:"")}
function voxCopyInto(dst,src){Object.keys(src).forEach(k=>{if(k==="label"||k==="blurb"||k==="hint")return;if(Array.isArray(src[k]))dst[k]=src[k].map(x=>x&&typeof x==="object"?Object.assign({},x):x);else if(src[k]&&typeof src[k]==="object"){if(!dst[k]||typeof dst[k]!=="object"||Array.isArray(dst[k]))dst[k]={};voxCopyInto(dst[k],src[k])}else dst[k]=src[k]})}
function voxAssign(dst,src){voxCopyInto(dst,src)}
function voxResetPlugins(){const d=JSON.parse(JSON.stringify(VOX_DEFAULT));["proq","proc","cla","ssl","api","hsend"].forEach(k=>voxCopyInto(vox[k],d[k]));vox.double.voices=2;vox.pluginPreset=null}
function voxResetAll(){const d=JSON.parse(JSON.stringify(VOX_DEFAULT));["eq","dess","comp","gate","warm","double","verb","delay","proq","proc","cla","ssl","api","hsend"].forEach(k=>voxCopyInto(vox[k],d[k]));vox.pluginPreset=null;vox.spacePreset=null}
function applyVoxPreset(key){
  const p=VOX_PRESETS[key];if(!p)return;
  vox.preset=key;vox.spacePreset=null;vox.pluginPreset=null;
  if(key==="Off"){vox.on=false;return}
  voxResetPlugins();vox.on=true;voxAssign(vox,p);
}
const VOX_PLUGIN_PRESETS={
  QVocal:{label:"Pro-Q Vocal",blurb:"Visual EQ · clean",hint:"Original Pro-Q-style visual EQ (not affiliated with FabFilter): high-pass, a little body/nasal cut, presence and air. Other VoxBox cards stay off.",
    proq:{on:true,sel:4,bands:[{on:true,type:"highpass",f:80,g:0,q:0.7071},{on:true,type:"lowshelf",f:120,g:-0.5,q:0.7},{on:true,type:"peaking",f:280,g:-1,q:1.2},{on:true,type:"peaking",f:900,g:-1.5,q:1.4},{on:true,type:"peaking",f:3000,g:2,q:1.1},{on:true,type:"peaking",f:5000,g:0.5,q:1},{on:true,type:"highshelf",f:11000,g:1.5,q:0.7},{on:false,type:"lowpass",f:18000,g:0,q:0.7071}]}},
  CVocal:{label:"Pro-C Vocal",blurb:"Smooth GR",hint:"Original Pro-C-style vocal compressor with a visual gain-reduction meter (not affiliated with FabFilter). Soft knee, 3:1, modest makeup.",
    proc:{on:true,style:"vocal",thr:-18,ratio:3,attack:8,release:90,knee:6,maxGr:8,makeup:2,mix:100}},
  CLALead:{label:"CLA Lead",blurb:"Opto glue",hint:"Original CLA-style opto compressor (not affiliated with Waves). Slower, program-dependent release — glue for a sung or spoken lead.",
    cla:{on:true,mode:"opto",peak:45,gain:40,mix:100}},
  CLAPunch:{label:"CLA Punch",blurb:"FET snap",hint:"Original CLA-style FET compressor (not affiliated with Waves). Faster attack and a higher ratio for a rap or aggressive lead.",
    cla:{on:true,mode:"fet",peak:35,gain:38,mix:100}},
  SSLChannel:{label:"SSL Channel",blurb:"Strip · vocal",hint:"Original SSL-style channel strip (not affiliated with Waves or Solid State Logic): 80 Hz high-pass, a little low-mid cut, presence and air, light bus-style compression.",
    ssl:{on:true,hpf:80,hpfOn:true,lpf:18000,lpfOn:false,lfF:80,lfG:0,lfBell:false,lmfF:250,lmfG:-1,lmfQ:1,hmfF:3000,hmfG:2,hmfQ:1.1,hfF:12000,hfG:1,hfBell:false,compOn:true,thr:-16,ratio:4,attack:3,release:80,makeup:1.5,mix:100,maxGr:8,gateOn:false,gateThr:-40,gateRange:12,gateAtt:2,gateRel:80}},
  APIPresence:{label:"API Presence",blurb:"Proportional Q",hint:"Original API-style EQ (not affiliated with Waves or API): a nasal dip, presence and air with proportional Q — small moves stay broad.",
    api:{on:true,lfF:150,lfG:0,lmF:400,lmG:-1,hmF:2500,hmG:2,hfF:5000,hfG:1,airF:12000,airG:1.5}},
  HDelayThrow:{label:"H-Delay Throw",blurb:"Analog send",hint:"Original H-Delay-style analog send (not affiliated with Waves). A damped, slightly worn throw. No pitch-shifted repeats.",
    hsend:{delay:{on:true,mode:"analog",mix:16,time:32,feedback:28,tone:45,lofi:30},verb:{on:false,mode:"chamber",mix:0,size:40,decay:35,tone:50,pre:16}}},
  HVerbPlate:{label:"H-Verb Plate",blurb:"Send plate",hint:"Original H-Reverb-style plate send (not affiliated with Waves). Dense, unpitched tail — time-domain FDN, no shimmer.",
    hsend:{delay:{on:false,mode:"digital",mix:0,time:30,feedback:20,tone:55,lofi:10},verb:{on:true,mode:"plate",mix:14,size:36,decay:30,tone:60,pre:14}}}
};
const VOX_DOUBLE_PRESETS={Tight:{label:"Tight",blurb:"Close · 2 voice",mix:18,width:60,time:14,voices:2},Wide:{label:"Wide",blurb:"Haas · 2 voice",mix:28,width:95,time:22,voices:2},Quad:{label:"Quad",blurb:"4 voice stack",mix:24,width:90,time:16,voices:4}};
const VOX_PROC_STYLES={clean:{label:"Clean",blurb:"Gentle RMS",style:"clean",thr:-20,ratio:2,attack:12,release:120,knee:8,maxGr:6,makeup:1,mix:100},classic:{label:"Classic",blurb:"Peak · firmer",style:"classic",thr:-18,ratio:4,attack:5,release:80,knee:4,maxGr:8,makeup:2,mix:100},opto:{label:"Opto",blurb:"Slow release",style:"opto",thr:-18,ratio:3,attack:15,release:140,knee:8,maxGr:8,makeup:2,mix:100},vocal:{label:"Vocal",blurb:"Lead default",style:"vocal",thr:-18,ratio:3,attack:8,release:90,knee:6,maxGr:8,makeup:2,mix:100},punch:{label:"Punch",blurb:"Fast attack",style:"punch",thr:-16,ratio:4,attack:1,release:60,knee:3,maxGr:8,makeup:2,mix:100}};
const VOX_HSEND_PRESETS={AnalogThrow:{label:"Analog throw",blurb:"H-Delay style",hint:"Damped analog-style delay send.",delay:{on:true,mode:"analog",mix:16,time:32,feedback:28,tone:45,lofi:30},verb:{on:false,mode:"chamber",mix:0,size:40,decay:35,tone:50,pre:16}},DigitalSlap:{label:"Digital slap",blurb:"Clean delay",hint:"Cleaner digital-style slap / eighth.",delay:{on:true,mode:"digital",mix:14,time:18,feedback:12,tone:70,lofi:8},verb:{on:false,mode:"plate",mix:0,size:30,decay:24,tone:60,pre:12}},PingPong:{label:"Ping-pong",blurb:"Stereo bounce",hint:"Ping-pong send, moderate feedback.",delay:{on:true,mode:"pingpong",mix:15,time:36,feedback:30,tone:55,lofi:15},verb:{on:false,mode:"hall",mix:0,size:50,decay:40,tone:50,pre:20}},MultiTap:{label:"Multi-tap",blurb:"Rhythmic taps",hint:"Three decaying taps, almost no feedback smear.",delay:{on:true,mode:"multi",mix:16,time:28,feedback:18,tone:55,lofi:12},verb:{on:false,mode:"plate",mix:0,size:30,decay:24,tone:55,pre:12}},PlateSend:{label:"Plate send",blurb:"H-Verb style",hint:"Dense plate send, unpitched tail.",delay:{on:false,mode:"analog",mix:0,time:30,feedback:20,tone:50,lofi:15},verb:{on:true,mode:"plate",mix:14,size:36,decay:30,tone:60,pre:14}},ChamberSend:{label:"Chamber send",blurb:"Intimate",hint:"Smaller chamber-style send.",delay:{on:false,mode:"analog",mix:0,time:24,feedback:16,tone:48,lofi:10},verb:{on:true,mode:"chamber",mix:12,size:28,decay:22,tone:48,pre:10}}};
function applyVoxPluginPreset(key){
  const p=VOX_PLUGIN_PRESETS[key];if(!p)return;
  voxResetAll();vox.on=true;vox.preset="Custom";vox.pluginPreset=key;voxAssign(vox,p);
}
function applyVoxDoublePreset(key){const p=VOX_DOUBLE_PRESETS[key];if(!p)return;vox.double.on=true;vox.double.mix=p.mix;vox.double.width=p.width;vox.double.time=p.time;vox.double.voices=p.voices;vox.on=true;vox.pluginPreset=null;if(vox.preset!=="Custom"&&vox.preset!=="Off")vox.preset="Custom"}
function applyVoxProcStyle(key){const p=VOX_PROC_STYLES[key];if(!p)return;vox.proc.on=true;vox.proc.style=p.style;vox.proc.thr=p.thr;vox.proc.ratio=p.ratio;vox.proc.attack=p.attack;vox.proc.release=p.release;vox.proc.knee=p.knee;vox.proc.maxGr=p.maxGr;vox.proc.makeup=p.makeup;vox.proc.mix=p.mix;vox.on=true;vox.pluginPreset=null;if(vox.preset!=="Custom"&&vox.preset!=="Off")vox.preset="Custom"}
function applyVoxHSendPreset(key){const p=VOX_HSEND_PRESETS[key];if(!p)return;vox.on=true;vox.pluginPreset=null;vox.preset="Custom";Object.assign(vox.hsend.delay,p.delay);Object.assign(vox.hsend.verb,p.verb)}

function applyVoxSpacePreset(key){
  const p=VOX_SPACE_PRESETS[key];if(!p)return;
  vox.on=true;vox.spacePreset=key;vox.preset="Custom";
  Object.assign(vox.verb,p.verb);Object.assign(vox.delay,p.delay);
}
// ---- Doubler (Haas, high-passed, tiny time wobble — no pitch shift) ----
function buildVoxDoubleGraph(ctx,input,s,liveOut){
  const mix=tClamp(s.mix,0,100)/100,width=tClamp(s.width,0,100)/100,time=tClamp(s.time,8,30);
  const G=v=>{const g=ctx.createGain();g.gain.value=v;return g};
  const out=G(1);out.channelCount=2;out.channelCountMode="explicit";
  const dry=G(1-mix);input.connect(dry);dry.connect(out);
  if(mix<=0.001)return out;
  const inSt=G(1);inSt.channelCount=2;inSt.channelCountMode="explicit";inSt.channelInterpretation="speakers";input.connect(inSt);
  const hp=ctx.createBiquadFilter();hp.type="highpass";hp.frequency.value=200;hp.Q.value=BW_Q_DB;inSt.connect(hp);
  const split=ctx.createChannelSplitter(2);hp.connect(split);
  const tL=time*0.001,tR=(time+8)*0.001,dL=ctx.createDelay(0.08),dR=ctx.createDelay(0.08);dL.delayTime.value=tL;dR.delayTime.value=tR;
  split.connect(dL,0);split.connect(dR,1);
  const depth=0.00035,lfoL=ctx.createOscillator();lfoL.type="sine";lfoL.frequency.value=0.23;const gL=G(depth);lfoL.connect(gL);gL.connect(dL.delayTime);lfoL.start();
  const lfoR=ctx.createOscillator();lfoR.type="sine";lfoR.frequency.value=0.29;const gR=G(depth);lfoR.connect(gR);gR.connect(dR.delayTime);lfoR.start(ctx.currentTime+0.4);
  if(liveOut){(liveOut.osc=liveOut.osc||[]).push(lfoL,lfoR)}
  const merge=ctx.createChannelMerger(2);
  const wL=G(mix*(0.5+0.5*width)),wR=G(mix*(0.5+0.5*width)),cL=G(mix*(1-width)*0.5),cR=G(mix*(1-width)*0.5);
  dL.connect(wL);dR.connect(wR);dL.connect(cR);dR.connect(cL);
  wL.connect(merge,0,0);cL.connect(merge,0,0);wR.connect(merge,0,1);cR.connect(merge,0,1);
  if((s.voices|0)===4){
    const t2=Math.max(0.006,time*0.001*0.55),t3=Math.min(0.055,(time+5)*0.001),d2=ctx.createDelay(0.08),d3=ctx.createDelay(0.08);d2.delayTime.value=t2;d3.delayTime.value=t3;
    split.connect(d2,0);split.connect(d3,1);
    const lfo2=ctx.createOscillator();lfo2.type="sine";lfo2.frequency.value=0.19;const g2=G(depth);lfo2.connect(g2);g2.connect(d2.delayTime);lfo2.start(ctx.currentTime+0.2);
    const lfo3=ctx.createOscillator();lfo3.type="sine";lfo3.frequency.value=0.31;const g3=G(depth);lfo3.connect(g3);g3.connect(d3.delayTime);lfo3.start(ctx.currentTime+0.55);
    if(liveOut){(liveOut.osc=liveOut.osc||[]).push(lfo2,lfo3)}
    const q=mix*0.55,w2=G(q*(0.5+0.5*width)),w3=G(q*(0.5+0.5*width)),c2=G(q*(1-width)*0.5),c3=G(q*(1-width)*0.5);
    d2.connect(w2);d3.connect(w3);d2.connect(c3);d3.connect(c2);
    w2.connect(merge,0,0);c2.connect(merge,0,0);w3.connect(merge,0,1);c3.connect(merge,0,1);
  }
  merge.connect(out);return out
}
// ---- Valhalla-style reverb: dense FDN plate / hall / room, shimmer-free ----
function voxVerbParams(s){
  const raw=s.mode==="hall"||s.mode==="room"||s.mode==="chamber"?s.mode:"plate";
  const mode=raw==="chamber"?"room":raw;
  const size=tClamp(s.size,0,100)/100,decay=tClamp(s.decay,0,100)/100,tone=tClamp(s.tone,0,100)/100,pre=tClamp(s.pre,0,100)/100,mix=tClamp(s.mix,0,100)/100;
  const rt=mode==="hall"?0.5+decay*3.5:mode==="room"?0.18+decay*0.7:0.3+decay*1.6;
  const T=mode==="hall"?0.03+size*0.10:mode==="room"?0.012+size*0.03:0.018+size*0.055;
  const lp=600*Math.pow(22,tone),hp=mode==="hall"?80:mode==="room"?120:100;
  const pred=0.004+pre*(mode==="hall"?0.06:0.03);
  const ratios=mode==="room"?[0.19,0.23,0.29,0.31,0.37,0.41]:mode==="hall"?[0.61,0.73,0.83,0.97,1.09,1.19,1.31,1.47]:[0.37,0.41,0.43,0.47,0.53,0.59,0.67,0.73];
  let early=mode==="room"?0.7:mode==="hall"?0.35:0.45;
  let mod=mode==="room"?0.002:0.004;
  if(s.flavor==="h"){early=Math.min(0.85,early+0.12);mod*=0.7}
  if(raw==="chamber"){early=Math.min(0.85,early+0.08)}
  return{mode,mix,rt,T,lp,hp,pred,ratios,early,mod}
}
function voxVerbTail(s){if(!s||!s.on)return 0;const P=voxVerbParams(s);return P.pred+P.rt+0.4}
function buildVoxVerbGraph(ctx,input,s,liveOut){
  const P=voxVerbParams(s);const G=v=>{const g=ctx.createGain();g.gain.value=v;return g};
  const BQ=(t,f,q)=>{const b=ctx.createBiquadFilter();b.type=t;b.frequency.value=f;b.Q.value=q;return b};
  const DL=(t,max)=>{const d=ctx.createDelay(max);d.delayTime.value=t;return d};
  const LFO=(rate,depth,target,phase)=>{const o=ctx.createOscillator();o.type="sine";o.frequency.value=rate;const g=G(depth);o.connect(g);g.connect(target);o.start(phase?ctx.currentTime+phase/rate:0);if(liveOut){(liveOut.osc=liveOut.osc||[]).push(o)}return o};
  const SAFE=()=>{const pre=G(0.25),ws=ctx.createWaveShaper();ws.curve=fxSafeCurve();pre.connect(ws);return{i:pre,o:ws}};
  const out=G(1);out.channelCount=2;out.channelCountMode="explicit";
  const dry=G(Math.cos(P.mix*Math.PI/2));input.connect(dry);dry.connect(out);
  if(P.mix<=0.001)return out;
  const inSt=G(1);inSt.channelCount=2;inSt.channelCountMode="explicit";inSt.channelInterpretation="speakers";input.connect(inSt);
  const preD=DL(P.pred,0.12);inSt.connect(preD);
  const split=ctx.createChannelSplitter(2);preD.connect(split);
  const merge=ctx.createChannelMerger(2);
  // Early reflections (shimmer-free, fixed taps).
  const taps=P.mode==="hall"?[[0.019,0.28,0],[0.027,0.22,1],[0.041,0.18,0],[0.053,0.14,1],[0.071,0.1,0]]:P.mode==="room"?[[0.007,0.42,0],[0.011,0.36,1],[0.017,0.28,0],[0.023,0.2,1]]:[[0.009,0.34,0],[0.013,0.28,1],[0.021,0.22,0],[0.029,0.16,1]];
  taps.forEach(([t,g,c])=>{const d=DL(t,0.12),gn=G(g*P.early);split.connect(d,c);d.connect(gn);gn.connect(merge,0,c)});
  // Dense FDN tail (6-line room, 8-line plate/hall, Householder mix). Jot decay, loop damping, slow delay-time chorus — not pitch shift.
  const n=P.ratios.length,hScale=2/n; // Householder I-2/n works for 4, 6 or 8 lines
  const lines=P.ratios.map((r,i)=>{
    const sum=G(1),d=DL(P.T*r,2.2),lp=BQ("lowpass",P.lp,BW_Q_DB),hp=BQ("highpass",P.hp,BW_Q_DB),sclip=SAFE();
    const gi=G(Math.pow(10,-3*P.T*r/P.rt));
    sum.connect(d);d.connect(lp);lp.connect(hp);hp.connect(gi);gi.connect(sclip.i);
    LFO(0.11+0.05*i,Math.min(P.T*r*0.4,P.mod),d.delayTime,i*0.37);
    split.connect(sum,i%2);
    return{sum,o:sclip.o}
  });
  lines.forEach((li,i)=>lines.forEach((lj,j)=>{const m=G((i===j?1:0)-hScale);li.o.connect(m);m.connect(lj.sum)}));
  lines.forEach((li,i)=>{const o=G((i%2?1:-1)*0.55*(1-P.early*0.35));li.o.connect(o);o.connect(merge,0,i%2)});
  const gAvg=Math.pow(10,-3*P.T*1.4/P.rt);
  const wet=G(Math.sin(P.mix*Math.PI/2)*Math.sqrt(Math.max(0.08,1-gAvg*gAvg))*1.15);
  merge.connect(wet);wet.connect(out);return out
}
// ---- Vintage / ping-pong / slap delay (damped, optional wow, always decays) ----
function voxDelayParams(s){
  const mode=s.mode==="pingpong"||s.mode==="slap"?s.mode:"vintage";
  const mix=tClamp(s.mix,0,100)/100,time=tClamp(s.time,0,100)/100,fb=tClamp(s.feedback,0,100)/100,tone=tClamp(s.tone,0,100)/100,age=tClamp(s.age,0,100)/100;
  const t=mode==="slap"?0.06+time*0.08:0.09+time*0.46;
  const lp=(mode==="vintage"?500:700)*Math.pow(18,tone)*(1-age*0.35);
  const wow=mode==="slap"?age*0.0008:age*0.0035;
  const maxRt=mode==="slap"?1.2:6;
  const g=Math.min(0.88,Math.min(0.85*fb+(mode==="vintage"?age*0.05:0),Math.pow(10,-3*t/maxRt)));
  return{mode,mix,t,lp,wow,g,age,maxRt}
}
function voxDelayTail(s){if(!s||!s.on)return 0;const P=voxDelayParams(s);if(P.g<0.01)return P.t+0.2;return Math.min(P.maxRt,P.t*60/Math.max(1,-20*Math.log10(P.g)))+0.3}
function buildVoxDelayGraph(ctx,input,s,liveOut){
  const P=voxDelayParams(s);const G=v=>{const g=ctx.createGain();g.gain.value=v;return g};
  const BQ=(t,f,q)=>{const b=ctx.createBiquadFilter();b.type=t;b.frequency.value=f;b.Q.value=q;return b};
  const DL=(t,max)=>{const d=ctx.createDelay(max);d.delayTime.value=t;return d};
  const LFO=(rate,depth,target,phase)=>{const o=ctx.createOscillator();o.type="sine";o.frequency.value=rate;const g=G(depth);o.connect(g);g.connect(target);o.start(phase?ctx.currentTime+phase/rate:0);if(liveOut){(liveOut.osc=liveOut.osc||[]).push(o)}return o};
  const SAFE=()=>{const pre=G(0.25),ws=ctx.createWaveShaper();ws.curve=fxSafeCurve();pre.connect(ws);return{i:pre,o:ws}};
  const out=G(1);out.channelCount=2;out.channelCountMode="explicit";
  const dry=G(Math.cos(P.mix*Math.PI/2));input.connect(dry);dry.connect(out);
  if(P.mix<=0.001)return out;
  const inSt=G(1);inSt.channelCount=2;inSt.channelCountMode="explicit";inSt.channelInterpretation="speakers";input.connect(inSt);
  const split=ctx.createChannelSplitter(2);inSt.connect(split);
  const merge=ctx.createChannelMerger(2);
  const hp=BQ("highpass",120,BW_Q_DB);
  if(P.mode==="pingpong"){
    const mono=G(0.5);split.connect(mono,0);split.connect(mono,1);mono.connect(hp);
    const dL=DL(P.t,1.5),dR=DL(P.t,1.5),lpL=BQ("lowpass",P.lp,BW_Q_DB),lpR=BQ("lowpass",P.lp,BW_Q_DB),fL=G(P.g),fR=G(P.g),sL=SAFE(),sR=SAFE();
    hp.connect(dL);dL.connect(lpL);lpL.connect(sL.i);sL.o.connect(fL);fL.connect(dR);dR.connect(lpR);lpR.connect(sR.i);sR.o.connect(fR);fR.connect(dL);
    dL.connect(merge,0,0);dR.connect(merge,0,1);
    if(P.wow>0){LFO(0.55,P.wow,dL.delayTime);LFO(0.47,P.wow,dR.delayTime,0.25)}
  }else{
    // Vintage (mono tape-style, slight stereo spread) or slap (same, shorter).
    const mono=G(0.5);split.connect(mono,0);split.connect(mono,1);mono.connect(hp);
    const d=DL(P.t,1.5),lp=BQ("lowpass",P.lp,BW_Q_DB),fb=G(P.g),sc=SAFE();
    hp.connect(d);d.connect(lp);lp.connect(sc.i);sc.o.connect(fb);fb.connect(d);
    const oL=G(1),oR=G(1);d.connect(oL);
    // Tiny opposite delay on one side so it isn't dead-center, still mono-compatible.
    const spr=DL(P.mode==="slap"?0.004:0.007,0.03);d.connect(spr);spr.connect(oR);
    oL.connect(merge,0,0);oR.connect(merge,0,1);
    if(P.wow>0)LFO(0.7+P.age*0.8,P.wow,d.delayTime);
  }
  const wet=G(Math.sin(P.mix*Math.PI/2));merge.connect(wet);wet.connect(out);return out
}
function hDelayMapped(s){const mode=s.mode==="digital"||s.mode==="pingpong"||s.mode==="multi"?s.mode:"analog";
  const lofi=tClamp(s.lofi,0,100);
  return{on:true,mode:mode==="pingpong"?"pingpong":"vintage",mix:s.mix,time:s.time,feedback:s.feedback,tone:mode==="digital"?Math.min(100,(Number(s.tone)||50)+20):s.tone,age:mode==="digital"?Math.min(lofi,15):Math.max(lofi,10)}}
function hDelayTail(s){if(!s||!s.on)return 0;if(s.mode==="multi"){const t=0.09+tClamp(s.time,0,100)/100*0.46;return t*3+0.3}return voxDelayTail(hDelayMapped(s))}
function buildHDelayGraph(ctx,input,s,liveOut){
  if((s.mode||"analog")!=="multi")return buildVoxDelayGraph(ctx,input,hDelayMapped(s),liveOut);
  const mix=tClamp(s.mix,0,100)/100,time=tClamp(s.time,0,100)/100,fb=tClamp(s.feedback,0,100)/100,tone=tClamp(s.tone,0,100)/100;
  const t=0.09+time*0.46,lp=800*Math.pow(16,tone);const G=v=>{const g=ctx.createGain();g.gain.value=v;return g};
  const out=G(1);out.channelCount=2;out.channelCountMode="explicit";
  const dry=G(Math.cos(mix*Math.PI/2));input.connect(dry);dry.connect(out);if(mix<=0.001)return out;
  const inSt=G(1);inSt.channelCount=2;inSt.channelCountMode="explicit";inSt.channelInterpretation="speakers";input.connect(inSt);
  const split=ctx.createChannelSplitter(2);inSt.connect(split);const merge=ctx.createChannelMerger(2);
  const hp=ctx.createBiquadFilter();hp.type="highpass";hp.frequency.value=120;hp.Q.value=BW_Q_DB;const mono=G(0.5);split.connect(mono,0);split.connect(mono,1);mono.connect(hp);
  const taps=[[1,0.7,0],[2,0.45,1],[3,0.25,0]];
  taps.forEach(([k,g,c])=>{const d=ctx.createDelay(2);d.delayTime.value=Math.min(1.8,t*k);const lpN=ctx.createBiquadFilter();lpN.type="lowpass";lpN.frequency.value=lp;lpN.Q.value=BW_Q_DB;const gn=G(g);hp.connect(d);d.connect(lpN);lpN.connect(gn);gn.connect(merge,0,c)});
  if(fb>0.05){const fbD=ctx.createDelay(2);fbD.delayTime.value=Math.min(1.8,t);const fblp=ctx.createBiquadFilter();fblp.type="lowpass";fblp.frequency.value=lp*0.8;fblp.Q.value=BW_Q_DB;const fbg=G(Math.min(0.55,fb*0.5));hp.connect(fbD);fbD.connect(fblp);fblp.connect(fbg);fbg.connect(fbD);fbg.connect(merge,0,1)}
  const wet=G(Math.sin(mix*Math.PI/2));merge.connect(wet);wet.connect(out);return out
}
function hVerbMapped(s){const mode=s.mode==="hall"?"hall":s.mode==="chamber"?"chamber":"plate";return{on:true,mode,mix:s.mix,size:s.size,decay:s.decay,tone:s.tone,pre:s.pre,flavor:"h"}}
function hVerbTail(s){if(!s||!s.on)return 0;return voxVerbTail(hVerbMapped(s))}
function buildHVerbGraph(ctx,input,s,liveOut){return buildVoxVerbGraph(ctx,input,hVerbMapped(s),liveOut)}
function voxTailSeconds(v){v=v||vox;const hd=v.hsend&&v.hsend.delay&&v.hsend.delay.on?hDelayTail(v.hsend.delay):0,hv=v.hsend&&v.hsend.verb&&v.hsend.verb.on?hVerbTail(v.hsend.verb):0;return Math.max(v.verb.on?voxVerbTail(v.verb):0,v.delay.on?voxDelayTail(v.delay):0,v.double.on?0.08:0,hd,hv)}

function mmMakeVoxNode(ctx,useWorklet,v,onStats){
  const opts={numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[2],channelCount:2,channelCountMode:"explicit",channelInterpretation:"speakers"};
  if(useWorklet){const n=new AudioWorkletNode(ctx,"mm-vox",Object.assign({processorOptions:{v}},opts));if(onStats)n.port.onmessage=e=>onStats(e.data);return n}
  const d=new MMV.VoxDSP(ctx.sampleRate,v),sp=ctx.createScriptProcessor(2048,2,2);let tick=0;
  sp.onaudioprocess=e=>{const ib=e.inputBuffer,ob=e.outputBuffer;d.process([ib.getChannelData(0),ib.getChannelData(1)],[ob.getChannelData(0),ob.getChannelData(1)],ib.length,0);if(onStats){tick+=ib.length;if(tick>=ctx.sampleRate/20){tick=0;onStats(d.stats())}}};return sp
}
function buildVoxGraph(ctx,input,v,liveOut,useWorklet){
  let node=input;const head=[];
  if(voxDspActive(v)){const vn=mmMakeVoxNode(ctx,!!useWorklet,v,typeof onVoxLiveStats==="function"?onVoxLiveStats:null);node.connect(vn);node=vn;head.push(vn);if(liveOut)liveOut.vox=vn}
  if(v.warm.on)node=buildSatGraph(ctx,node,v.warm);
  if(v.double.on)node=buildVoxDoubleGraph(ctx,node,v.double,liveOut);
  if(v.verb.on)node=buildVoxVerbGraph(ctx,node,v.verb,liveOut);
  if(v.delay.on)node=buildVoxDelayGraph(ctx,node,v.delay,liveOut);
  if(v.hsend&&v.hsend.delay&&v.hsend.delay.on)node=buildHDelayGraph(ctx,node,v.hsend.delay,liveOut);
  if(v.hsend&&v.hsend.verb&&v.hsend.verb.on)node=buildHVerbGraph(ctx,node,v.hsend.verb,liveOut);
  if(liveOut)liveOut.voxHead=head;
  return node
}
async function renderVoxDsp(buffer,v){
  const sr=buffer.sampleRate,N=buffer.length,L=buffer.getChannelData(0),R=buffer.numberOfChannels>1?buffer.getChannelData(1):L;
  const out=new AudioBuffer({length:N,numberOfChannels:2,sampleRate:sr}),oL=out.getChannelData(0),oR=out.getChannelData(1);
  const d=new MMV.VoxDSP(sr,v),B=1<<18,yieldUI=()=>new Promise(r=>setTimeout(r,0));
  for(let o=0;o<N;o+=B){d.process([L,R],[oL,oR],Math.min(B,N-o),o);await yieldUI()}
  for(let i=0;i<N;i+=101)if(!isFinite(oL[i])||!isFinite(oR[i]))throw new Error("VoxBox produced invalid samples");
  return{buffer:out,stats:d.stats()}
}
async function renderVoxFx(buffer,v){
  const sr=buffer.sampleRate,tail=Math.round(voxTailSeconds(v)*sr),len=buffer.length+tail;
  const off=new OfflineAudioContext(2,len,sr);const src=off.createBufferSource();src.buffer=buffer;
  let node=src;
  if(v.warm.on)node=buildSatGraph(off,node,v.warm);
  if(v.double.on)node=buildVoxDoubleGraph(off,node,v.double);
  if(v.verb.on)node=buildVoxVerbGraph(off,node,v.verb);
  if(v.delay.on)node=buildVoxDelayGraph(off,node,v.delay);
  if(v.hsend&&v.hsend.delay&&v.hsend.delay.on)node=buildHDelayGraph(off,node,v.hsend.delay);
  if(v.hsend&&v.hsend.verb&&v.hsend.verb.on)node=buildHVerbGraph(off,node,v.hsend.verb);
  node.connect(off.destination);src.start(0);
  const r=await off.startRendering();
  let bad=false;for(let c=0;c<2&&!bad;c++){const d=r.getChannelData(c);for(let i=0;i<d.length;i+=97)if(!isFinite(d[i])){bad=true;break}}
  if(bad)throw new Error("VoxBox space produced invalid samples");
  return r
}
async function renderVox(buffer,v){
  let buf=buffer,st=null;
  if(voxDspActive(v)){const r=await renderVoxDsp(buf,v);buf=r.buffer;st=r.stats;if(typeof showVoxStats==="function")showVoxStats(st)}
  if(voxFxActive(v))buf=await renderVoxFx(buf,v);
  return buf
}
const presetStage={on:true};
const studio={
  clean:{on:false,hpf:true,hum:0},
  mono:{on:false,freq:120},
  ceq:{on:false,g0:0,g1:0,g2:0,g3:0,g4:0,g5:0},
  deq:{on:false,mudF:300,mudThr:-6,mudMax:3,harshF:4000,harshThr:-10,harshMax:3},
  dess:{on:false,freq:7000,thr:-16,max:6},
  mb:{on:false,x1:120,x2:2500,t0:-24,r0:1.5,t1:-26,r1:1.5,t2:-32,r2:1.5},
  glue:{on:false,thr:-18,ratio:2,attack:30,release:0,maxGr:2,mix:100},
  lim:{on:false,ceiling:-1,release:"auto"},
  dither:{on:false}
};
const STUDIO_KEYS=["clean","mono","ceq","deq","dess","mb","glue"];
function studioActive(){return STUDIO_KEYS.some(k=>studio[k].on)}
function studioSnapshot(){return JSON.parse(JSON.stringify(studio))}
function studioLabel(){const n={clean:"Clean",mono:"MonoBass",ceq:"CorrEQ",deq:"DynEQ",dess:"De-ess",mb:"MB",glue:"Glue"},a=STUDIO_KEYS.filter(k=>studio[k].on).map(k=>n[k]);return a.length?" + "+a.join("/"):""}
const yieldUI=()=>new Promise(r=>setTimeout(r,0));
// Offline studio render (chunked so the status line can update). Always returns stereo.
async function renderStudio(buffer,s,opt,onProg){
  const sr=buffer.sampleRate,N=buffer.length,L=buffer.getChannelData(0),R=buffer.numberOfChannels>1?buffer.getChannelData(1):L;
  const out=new AudioBuffer({length:N,numberOfChannels:2,sampleRate:sr}),oL=out.getChannelData(0),oR=out.getChannelData(1);
  const d=new MMS.StudioDSP(sr,s,opt),B=1<<18;
  for(let o=0;o<N;o+=B){d.process([L,R],[oL,oR],Math.min(B,N-o),o);if(onProg)onProg(o/N);await yieldUI()}
  for(let i=0;i<N;i+=101)if(!isFinite(oL[i])||!isFinite(oR[i]))throw new Error("Studio chain produced invalid samples");
  return{buffer:out,stats:d.stats(),dsp:d}
}
// TPDF-dithered 16-bit WAV (used when the Dither card is on). Deterministic noise => repeatable exports.
function bufferToWavBlobDither(buffer){
  const numCh=buffer.numberOfChannels,sr=buffer.sampleRate,N=buffer.length,blockAlign=numCh*2,dataSize=N*blockAlign,ab=new ArrayBuffer(44+dataSize),v=new DataView(ab);
  const ws=(o,s)=>{for(let i=0;i<s.length;i++)v.setUint8(o+i,s.charCodeAt(i))};
  ws(0,"RIFF");v.setUint32(4,36+dataSize,true);ws(8,"WAVE");ws(12,"fmt ");v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,numCh,true);v.setUint32(24,sr,true);v.setUint32(28,sr*blockAlign,true);v.setUint16(32,blockAlign,true);v.setUint16(34,16,true);ws(36,"data");v.setUint32(40,dataSize,true);
  let x=0x9e3779b9>>>0;const rnd=()=>{x^=x<<13;x^=x>>>17;x^=x<<5;return(x>>>0)/4294967296};
  const ch=[];for(let c=0;c<numCh;c++)ch.push(buffer.getChannelData(c));let o=44;
  for(let i=0;i<N;i++)for(let c=0;c<numCh;c++){const q=Math.round(ch[c][i]*32767+(rnd()-rnd()));v.setInt16(o,q>32767?32767:q<-32768?-32768:q,true);o+=2}
  return new Blob([ab],{type:"audio/wav"})
}
// ---------- Smart analysis ----------
const SMART_INT={
  Subtle:{target:-14,eq:0.45,eqMax:2,dyn:3,harsh:2,mud:2,dess:4,mbK:1,mbR:1.3,glueK:1.5,glueR:1.5,glueMax:1,grCap:0.8},
  Balanced:{target:-11,eq:0.6,eqMax:3,dyn:2,harsh:3,mud:3,dess:6,mbK:2,mbR:1.6,glueK:3,glueR:2,glueMax:2,grCap:1.5},
  Loud:{target:-9,eq:0.7,eqMax:3,dyn:1.5,harsh:3,mud:3,dess:6,mbK:3,mbR:2,glueK:4.5,glueR:2,glueMax:2,grCap:3}
};
let smartIntensity="Balanced";
function pctl(a,q){if(!a||!a.length)return-Infinity;const s=Float64Array.from(a).sort();return s[Math.min(s.length-1,Math.max(0,Math.round(q*(s.length-1))))]}
// Long tracks: analyse 12 × 5 s excerpts spread over the song (keeps analysis fast on iPad).
function smartExcerpt(buffer){
  const sr=buffer.sampleRate,N=buffer.length,L=buffer.getChannelData(0),R=buffer.numberOfChannels>1?buffer.getChannelData(1):L;
  if(N<=sr*75)return{L,R};const seg=sr*5,k=12,eL=new Float32Array(seg*k),eR=new Float32Array(seg*k);
  for(let j=0;j<k;j++){const st=Math.floor((N-seg)*(j+0.5)/k);eL.set(L.subarray(st,st+seg),j*seg);eR.set(R.subarray(st,st+seg),j*seg)}
  return{L:eL,R:eR}
}
// Reference "modern pop / hip-hop" long-term spectrum: pink noise, +5 dB low shelf @150 Hz,
// 6 dB/oct roll-off above 2.5 kHz, sub roll-off below 30 Hz. Deterministic.
function smartReference(sr){
  const N=Math.round(sr*6),y=new Float32Array(N),ls=new MMS.Biquad(MMS.coefs("lowshelf",150,sr,0.7071,5)),hp=new MMS.Biquad(MMS.coefs("highpass",30,sr,0.7071)),a=1-Math.exp(-2*Math.PI*2500/sr);
  let x=12345,b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0,lp=0,ss=0;
  for(let i=0;i<N;i++){x^=x<<13;x^=x>>>17;x^=x<<5;const w=((x>>>0)/4294967296)*2-1;
    b0=0.99886*b0+w*0.0555179;b1=0.99332*b1+w*0.0750759;b2=0.969*b2+w*0.153852;b3=0.8665*b3+w*0.3104856;b4=0.55*b4+w*0.5329522;b5=-0.7616*b5-w*0.016898;
    const pk=b0+b1+b2+b3+b4+b5+b6+w*0.5362;b6=w*0.115926;lp+=a*(hp.run(ls.run(pk))-lp);y[i]=lp;ss+=lp*lp}
  const g=0.1/Math.sqrt(ss/N);for(let i=0;i<N;i++)y[i]*=g;return y
}
// Gated band energies at the 6 corrective-EQ points (sub LP, 4 broad bandpasses, air HP).
function smartBandProfile(L,R,sr){
  const B=MMS.Biquad,C=MMS.coefs,mk=()=>[[new B(C("lowpass",70,sr)),new B(C("lowpass",70,sr))],[new B(C("bandpass",120,sr,1))],[new B(C("bandpass",350,sr,1))],[new B(C("bandpass",1000,sr,1))],[new B(C("bandpass",3500,sr,1))],[new B(C("highpass",10000,sr)),new B(C("highpass",10000,sr))]];
  const f=mk(),blk=Math.round(sr*0.1),blocks=[];let acc=new Float64Array(7),n=0;
  for(let i=0;i<L.length;i++){const m=(L[i]+R[i])*0.5;acc[6]+=m*m;for(let b=0;b<6;b++){let v=m;const fb=f[b];for(let j=0;j<fb.length;j++)v=fb[j].run(v);acc[b]+=v*v}
    if(++n===blk){blocks.push(acc);acc=new Float64Array(7);n=0}}
  let mx=0;blocks.forEach(b=>{if(b[6]>mx)mx=b[6]});const gate=Math.max(mx*1e-3,blk*1e-6);
  const sum=new Float64Array(7);let k=0;blocks.forEach(b=>{if(b[6]>gate){for(let j=0;j<7;j++)sum[j]+=b[j];k++}});
  return Array.from(sum).slice(0,6).map(v=>10*Math.log10(v/Math.max(1,k*blk)+1e-20))
}
function smartHum(L,R,sr){
  const B=MMS.Biquad,C=MMS.coefs,res={};
  [50,60].forEach(f=>{const fr=[f,2*f].map(h=>({n:new B(C("bandpass",h,sr,30)),w:new B(C("bandpass",h,sr,2)),pn:0,pw:0,hit:0}));
    const blk=Math.round(sr*0.2);let tot=0,cnt=0,act=0;
    for(let i=0;i<L.length;i++){const m=(L[i]+R[i])*0.5;tot+=m*m;fr.forEach(h=>{const a=h.n.run(m),b=h.w.run(m);h.pn+=a*a;h.pw+=b*b});
      if(++cnt===blk){if(tot>blk*1e-9){act++;fr.forEach(h=>{if(h.pw>0&&10*Math.log10(h.pn/h.pw)>-4)h.hit++})}fr.forEach(h=>{h.pn=0;h.pw=0});tot=0;cnt=0}}
    res[f]=act?[fr[0].hit/act,fr[1].hit/act]:[0,0]});
  if(res[60][0]>0.8&&res[60][1]>0.5)return 60;if(res[50][0]>0.8&&res[50][1]>0.5)return 50;return 0
}
async function smartAnalyze(raw,pre){
  const A={},sr=pre.sampleRate;
  // raw-file checks: DC offset + clipping (runs of >= 3 samples at full scale)
  A.dc=0;A.clips=0;for(let c=0;c<raw.numberOfChannels;c++){const d=raw.getChannelData(c);let s=0,run=0;for(let i=0;i<d.length;i++){s+=d[i];if(Math.abs(d[i])>=0.999){if(++run===3)A.clips++}else run=0}A.dc=Math.max(A.dc,Math.abs(s/d.length))}
  await yieldUI();
  const lo=analyzeLoudness(pre);A.I=lo.I;A.TP=lo.TP;A.LRA=lo.LRA;A.PLR=lo.TP-lo.I;
  const pl=pre.getChannelData(0),pr=pre.numberOfChannels>1?pre.getChannelData(1):pl;
  {let ss=0,pk=0;for(let i=0;i<pl.length;i++){const m=(pl[i]+pr[i])*0.5;ss+=m*m;const a=Math.abs(m);if(a>pk)pk=a}A.crest=20*Math.log10(pk/Math.sqrt(ss/pl.length+1e-20)+1e-20)}
  // stereo correlation: full band and < 120 Hz (LR4 low-pass)
  {const B=MMS.Biquad,C=MMS.coefs,fl=[new B(C("lowpass",120,sr)),new B(C("lowpass",120,sr))],fr=[new B(C("lowpass",120,sr)),new B(C("lowpass",120,sr))];let lr=0,ll=0,rr=0,LR=0,LL=0,RR=0,mm=0,sss=0;
    for(let i=0;i<pl.length;i++){const a=pl[i],b=pr[i];LR+=a*b;LL+=a*a;RR+=b*b;const x=fl[1].run(fl[0].run(a)),y=fr[1].run(fr[0].run(b));lr+=x*y;ll+=x*x;rr+=y*y;mm+=(x+y)*(x+y);sss+=(x-y)*(x-y)}
    A.corr=LR/Math.sqrt(LL*RR+1e-30);A.lowCorr=lr/Math.sqrt(ll*rr+1e-30);A.lowSideDb=10*Math.log10((sss+1e-20)/(mm+1e-20));A.stereo=pre.numberOfChannels>1&&LL>0&&Math.abs(LL-LR)>1e-9*LL}
  await yieldUI();
  const ex=smartExcerpt(pre),ref=smartReference(sr);
  const tb=smartBandProfile(ex.L,ex.R,sr),rb=smartBandProfile(ref,ref,sr);
  const mT=(tb[1]+tb[2]+tb[3]+tb[4])/4,mR=(rb[1]+rb[2]+rb[3]+rb[4])/4;A.bandDiff=tb.map((v,i)=>(v-mT)-(rb[i]-mR));
  A.hum=smartHum(ex.L,ex.R,sr);
  await yieldUI();
  // reference detector statistics (same detectors as the processors)
  const probeCfg=(ceq)=>({clean:{on:true,hpf:true,hum:A.hum},mono:{on:false},ceq:ceq||{on:false},deq:{on:true,mudF:300,mudThr:0,mudMax:0,harshF:4000,harshThr:0,harshMax:0},dess:{on:true,freq:7000,thr:0,max:0},mb:{on:true,x1:120,x2:2500,t0:0,r0:1,t1:0,r1:1,t2:0,r2:1},glue:{on:true,thr:0,ratio:1,attack:30,release:0,maxGr:2,mix:100}});
  const runProbe=(L,R,cfg)=>{const d=new MMS.StudioDSP(sr,cfg,{probe:true}),o=[new Float32Array(L.length),new Float32Array(L.length)];d.process([L,R],o,L.length,0);return d.probes()};
  A.refP=runProbe(ref,ref,probeCfg());
  A._probeCfg=probeCfg;A._runProbe=runProbe;A._ex=ex;
  return A
}
function smartDerive(A,intensity){
  const I=SMART_INT[intensity]||SMART_INT.Balanced,found=[],fix=[],s=studioSnapshot(),r1=v=>Math.round(v*10)/10,f1=v=>(v>=0?"+":"")+r1(v).toFixed(1);
  // ---- loudness / dynamics
  found.push("Loudness "+fmtL(A.I)+" LUFS · true peak "+fmtL(A.TP)+" dBTP · PLR "+r1(A.PLR)+" dB · LRA "+r1(A.LRA)+" LU");
  found.push(A.PLR>16?"Very open dynamics (crest "+r1(A.crest)+" dB)":A.PLR<8?"Already dense / heavily limited (crest "+r1(A.crest)+" dB)":"Healthy dynamics (crest "+r1(A.crest)+" dB)");
  // ---- clean-up
  s.clean={on:true,hpf:true,hum:A.hum};
  if(A.dc>0.001){found.push("DC offset "+(20*Math.log10(A.dc)).toFixed(0)+" dBFS");fix.push("Remove DC offset + sub-20 Hz rumble")}else fix.push("Sub-20 Hz clean-up high-pass (inaudible, frees headroom)");
  if(A.hum){found.push(A.hum+" Hz hum detected");fix.push("Narrow notches at "+A.hum+"/"+2*A.hum+"/"+3*A.hum+" Hz (cuts only)")}
  if(A.clips>0){found.push(A.clips+" clipped spot"+(A.clips>1?"s":"")+" in the mix file");fix.push("Clipping can't be undone cleanly — limiter kept gentle so it isn't made worse")}
  // ---- low end / phase
  s.mono={on:true,freq:120};
  if(A.stereo){if(A.lowCorr<0.9||A.lowSideDb>-18){found.push("Bass not mono-safe (low-end correlation "+A.lowCorr.toFixed(2)+", side "+Math.round(A.lowSideDb)+" dB)");fix.push("Mono Bass below 120 Hz (tighter 808/kick, club + phone safe)")}else{found.push("Low end mono-safe ("+A.lowCorr.toFixed(2)+")");fix.push("Mono Bass below 120 Hz (keeps it that way)")}
    if(A.corr<0.2)found.push("Phase warning: stereo correlation "+A.corr.toFixed(2)+" (check mono)")}
  // ---- tonal balance (broad, capped moves)
  const names=["Sub","Low","Low-mid","Mid","Presence","Air"],g=[0,0,0,0,0,0];
  A.bandDiff.forEach((d,i)=>{let v=0;if(Math.abs(d)>1)v=-Math.sign(d)*(Math.abs(d)-1)*I.eq;
    if(i===0&&d<-12)v=0;           // no real sub content: don't boost noise
    if(i===0)v=Math.min(v,2);if(i===2)v=Math.min(v,0); // never boost mud
    if(i===4)v=Math.min(v,1.5);if(i===5)v=Math.min(v,2);
    g[i]=r1(Math.max(-I.eqMax,Math.min(I.eqMax,v)))});
  const tilt=A.bandDiff.map((d,i)=>Math.abs(d)>1.5?names[i]+" "+f1(d)+" dB":null).filter(Boolean);
  found.push(tilt.length?"Tonal balance vs pop/hip-hop reference: "+tilt.join(", "):"Tonal balance close to the pop/hip-hop reference");
  // ---- detectors on the EQ'd signal
  const ceq={on:g.some(v=>Math.abs(v)>=0.1),g0:g[0],g1:g[1],g2:g[2],g3:g[3],g4:g[4],g5:g[5]};
  const P=A._runProbe(A._ex.L,A._ex.R,A._probeCfg(ceq)),R=A.refP;
  const med=a=>pctl(a,0.5);
  // harshness 2–8 kHz
  {const thr=Math.max(med(R.harsh)+I.dyn,pctl(P.harsh,0.85)),hot=pctl(P.harsh,0.95)>thr+0.5,ex=pctl(P.harsh,0.5)-med(R.harsh);
    s.deq.harshF=4000;s.deq.harshThr=r1(thr);s.deq.harshMax=hot?I.harsh:0;
    if(ex>2)found.push("Harsh 2–8 kHz ("+f1(ex)+" dB vs reference)");if(hot)fix.push("Dynamic EQ tames harsh 2–8 kHz moments only (max −"+I.harsh+" dB)")}
  // mud 200–500 Hz
  {const thr=Math.max(med(R.mud)+I.dyn,pctl(P.mud,0.85)),hot=pctl(P.mud,0.95)>thr+0.5,ex=pctl(P.mud,0.5)-med(R.mud);
    s.deq.mudF=300;s.deq.mudThr=r1(thr);s.deq.mudMax=hot?I.mud:0;
    if(ex>2)found.push("Muddy 200–500 Hz ("+f1(ex)+" dB vs reference)");if(hot)fix.push("Dynamic EQ clears 200–500 Hz build-ups only when they happen (max −"+I.mud+" dB)")}
  s.deq.on=s.deq.harshMax>0||s.deq.mudMax>0;
  // sibilance 5–10 kHz
  {const thr=Math.max(med(R.dess)+I.dyn+3,pctl(P.dess,0.9)),hot=pctl(P.dess,0.99)>thr+1;
    s.dess={on:hot,freq:7000,thr:r1(thr),max:hot?I.dess:0};
    if(hot){found.push("Sibilance peaks (5–10 kHz)");fix.push("De-esser on S/T/sh peaks (max −"+I.dess+" dB)")}else found.push("Sibilance under control")}
  if(ceq.on)fix.push("Corrective EQ (broad, ≤ ±"+I.eqMax+" dB): "+names.map((n,i)=>Math.abs(g[i])>=0.1?n+" "+f1(g[i]):null).filter(Boolean).join(", "));
  s.ceq=ceq;
  // multiband + glue: thresholds from this song's own level distribution (small, capped gain reduction)
  s.mb={on:true,x1:120,x2:2500,t0:r1(pctl(P.mb[0],0.9)-I.mbK),r0:I.mbR,t1:r1(pctl(P.mb[1],0.9)-I.mbK),r1:I.mbR,t2:r1(pctl(P.mb[2],0.9)-I.mbK),r2:I.mbR};
  fix.push("3-band compressor, gentle "+I.mbR+":1 (phase-coherent crossovers)");
  s.glue={on:true,thr:r1(pctl(P.glue,0.9)-I.glueK),ratio:I.glueR,attack:30,release:0,maxGr:I.glueMax,mix:100};
  fix.push("Glue Comp (SSL-style): 30 ms attack, auto release, ≤ "+I.glueMax+" dB");
  s.lim={on:true,ceiling:-1,release:"auto"};s.dither={on:true};
  fix.push("Loudness to "+I.target+" LUFS with Ultra Limiter (L2-style), −1 dBTP ceiling, then 16-bit TPDF dither");
  return{s,found,fix,target:I.target,grCap:I.grCap}
}
// ---------- live preview node ----------
const fmtL=v=>isFinite(v)?v.toFixed(1):"–";
