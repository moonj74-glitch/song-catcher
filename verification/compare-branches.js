// Compare each branch's detect.js on the same seeded synthetic recordings.
const fs=require('fs'),path=require('path');const {sing}=require('../tests/synth.js');
// Usage: put each branch's song-catcher/detect.js in a folder as <branch with / as _>.detect.js, then
//   node verification/compare-branches.js <folder>
const dir=path.resolve(process.argv[2]||path.join(__dirname,'branches'));
const mel={high:[72,76,79,84,81,79,76,72],low:[45,48,52,55,57,55,52,48],mid:[60,62,64,65,67,69,71,72],sop:[84,86,88,91,93,96]};
function hum(x,sr,a){for(let i=0;i<x.length;i++)x[i]+=a*Math.sin(2*Math.PI*60*i/sr);return x;}
const cases=[];
for(const k of ['high','low','mid','sop']) cases.push({g:'clean',name:k,mel:mel[k],x:()=>sing(mel[k])});
for(const k of ['high','low','mid']) for(const nz of [0.08,0.1]) for(const seed of [11,23]) cases.push({g:'breathy',name:k+' '+nz+' s'+seed,mel:mel[k],x:()=>sing(mel[k],{noise:nz,seed})});
for(const seed of [11,23,31]) cases.push({g:'breathy',name:'sop 0.06 s'+seed,mel:mel.sop,x:()=>sing(mel.sop,{noise:0.06,seed})});
for(const seed of [11,23]) cases.push({g:'breathy48k',name:'high 0.14 s'+seed,mel:mel.high,sr:48000,x:()=>sing(mel.high,{sr:48000,noise:0.14,seed,lead:.6,tail:1.5})});
for(const a of [0.02,0.04]) cases.push({g:'hum',name:'C5-A5 hum '+a,mel:[72,74,76,77,79,81],x:()=>hum(sing([72,74,76,77,79,81],{gap:0.6,lead:1,tail:1}),22050,a)});
for(const a of [0.02]) cases.push({g:'hum',name:'A2-A3 hum '+a,mel:mel.low,x:()=>hum(sing(mel.low,{gap:0.6,lead:1,tail:1}),22050,a)});
(async()=>{
 const res={};
 for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.detect.js')).sort()){
  const SC=require(path.join(dir,f));const b=f.replace('.detect.js','').replace(/_/g,'/');const r=res[b]={};
  for(const c of cases){const out=await SC.analyze(c.x(),c.sr||22050,{sensitivity:0.5});const ms=out.notes.map(n=>n.midi);
   const exact=ms.join()===c.mel.join();const wrong=ms.filter(m=>!c.mel.includes(m)).length;
   const k=SC.chooseOctaveShift(ms);const q=SC.fingerTab(ms.map(m=>m+12*k)).filter(p=>!p).length;
   const g=r[c.g]=r[c.g]||{cases:0,exact:0,wrongNotes:0,q:0};g.cases++;g.exact+=exact;g.wrongNotes+=wrong;g.q+=q;}
  console.log(b.padEnd(46),Object.entries(r).map(([g,v])=>`${g}: ${v.exact}/${v.cases} exact, ${v.wrongNotes} wrong notes, ${v.q} ?`).join(' | '));
 }})();
