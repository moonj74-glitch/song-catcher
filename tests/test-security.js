// Pure Node checks: synthetic backup data and an in-memory store; no browser or personal files.
const assert=require('assert'),fs=require('fs'),vm=require('vm'),crypto=require('crypto'),zlib=require('zlib');
const SC=require('../song-catcher/detect.js'),L=require('../song-catcher/songs.js');
let count=0;
function check(name,fn){fn();count++;console.log('PASS  '+name);}
async function asyncCheck(name,fn){await fn();count++;console.log('PASS  '+name);}
function zip(entries){
  const locals=[],centrals=[];let offset=0;
  for(const [name,text,declared] of entries){
    const nameBytes=Buffer.from(name),raw=Buffer.from(text),compressed=zlib.deflateRawSync(raw);
    const h=Buffer.alloc(30);h.writeUInt32LE(0x04034b50);h.writeUInt16LE(8,8);h.writeUInt32LE(SC.crc32(raw),14);h.writeUInt32LE(compressed.length,18);h.writeUInt32LE(declared ?? raw.length,22);h.writeUInt16LE(nameBytes.length,26);
    locals.push(h,nameBytes,compressed);
    const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(8,10);c.writeUInt32LE(SC.crc32(raw),16);c.writeUInt32LE(compressed.length,20);c.writeUInt32LE(declared ?? raw.length,24);c.writeUInt16LE(nameBytes.length,28);c.writeUInt32LE(offset,42);centrals.push(c,nameBytes);offset+=h.length+nameBytes.length+compressed.length;
  }
  const dir=Buffer.concat(centrals),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...locals,dir,end]);
}
function harness(){
  const element={style:{},hidden:true,addEventListener(){},getContext(){return{};}};
  const ctx={SC,TextEncoder,TextDecoder,Blob,File,Uint8Array,ArrayBuffer,DataView,Math,Date,console,structuredClone,setTimeout,clearTimeout,requestAnimationFrame(){},devicePixelRatio:1,matchMedia:()=>({matches:false}),navigator:{},location:{protocol:'http:'},atob,btoa,document:{readyState:'loading',querySelector:()=>element,addEventListener(){}}};
  ctx.window={SongLib:L,SC,addEventListener(){}};
  const source=fs.readFileSync(require.resolve('../song-catcher/app.js'),'utf8').replace("if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();",'window.backupTest={readCatcherFile,restoreLibraryParts,contentKey,unb64,storedAudio,packIdea,catcherFile,newIdea,itemPart};');
  vm.runInNewContext(source,ctx);
  const tables=new Map();
  const table=(s)=>{if(!tables.has(s))tables.set(s,new Map());return tables.get(s);};
  Object.assign(ctx.window.SCCore.store,{get:async(s,k)=>structuredClone(table(s).get(k)),all:async(s)=>structuredClone([...table(s).values()]),put:async(s,v,k)=>table(s).set(k ?? v.id,structuredClone(v)),del:async(s,k)=>table(s).delete(k)});
  return {...ctx.window.backupTest,store:ctx.window.SCCore.store};
}
const backup=(extra)=>new File([JSON.stringify({format:'song-catcher',version:2,items:[],songs:[],setlists:[],files:[],...extra})],'synthetic.json');
(async()=>{
  for(const n of [0,1,3,55,56,63,64,65,127,128,1000,65536])check('SHA-256 matches Node crypto at '+n+' bytes',()=>{
    const b=crypto.randomBytes(n);assert.equal(SC.sha256(b),crypto.createHash('sha256').update(b).digest('hex'));
  });
  const a=Buffer.from('3cbc28b6df9c0044','hex'),b=Buffer.from('d3c0d98ccb555c5c','hex');
  check('Known same-length CRC collision has distinct strong fingerprints',()=>{assert.equal(SC.crc32(a),SC.crc32(b));assert.notEqual(SC.sha256(a),SC.sha256(b));});
  const h=harness();
  await asyncCheck('A colliding recording cannot pass stored-audio verification',async()=>{
    await h.store.put('audio',{buf:a.buffer.slice(a.byteOffset,a.byteOffset+a.length)},'collision');
    assert.equal((await h.storedAudio('collision',SC.crc32(b),b.length,SC.sha256(b))).state,'different');
  });
  check('Song and setlist identities use SHA-256 and cover content changes',()=>{
    const s=L.newSong({title:'Synthetic',draft:'Original'}), k=L.songKey(s);s.draft='Changed';assert.notEqual(k,L.songKey(s));assert.match(k,/-sha256-[a-f0-9]{64}$/);
    const set=L.newSetlist({name:'Synthetic'}),sk=L.setlistKey(set);set.name='Changed';assert.notEqual(sk,L.setlistKey(set));
  });
  await asyncCheck('Conflicting attachment restore preserves old bytes and remaps imported song',async()=>{
    const old={id:'shared-file',name:'original.txt',mime:'text/plain',buf:a.buffer.slice(a.byteOffset,a.byteOffset+a.length),size:a.length,crc:SC.crc32(a)};
    await h.store.put('files',old);
    const s=L.newSong({id:'synthetic-song',title:'Synthetic',attachmentIds:[old.id],performAttachmentIds:[old.id]});
    const file=backup({songs:[s],files:[{meta:{...old,buf:undefined,name:'incoming.txt'},data:b.toString('base64'),crc:SC.crc32(b)}]});
    const parsed=await h.readCatcherFile(file);assert(!parsed.error);const restored=await h.restoreLibraryParts(parsed,{});assert.equal(restored.failed.length,0);
    assert.deepEqual(new Uint8Array((await h.store.get('files',old.id)).buf),new Uint8Array(a));
    const saved=await h.store.get('songs',s.id);assert.notEqual(saved.attachmentIds[0],old.id);assert.equal(saved.performAttachmentIds[0],saved.attachmentIds[0]);
    assert.deepEqual(new Uint8Array((await h.store.get('files',saved.attachmentIds[0])).buf),new Uint8Array(b));
    await h.restoreLibraryParts(await h.readCatcherFile(file),{});assert.equal((await h.store.all('files')).length,2);
  });
  check('Excessive JSON elements and nesting stop during layout scanning',()=>{
    assert.throws(()=>new L.JsonLayout().feed(new TextEncoder().encode('{"items":['+'0,'.repeat(L.LIMITS.elements)+'0]}')),/too many/);
    assert.throws(()=>new L.JsonLayout().feed(new TextEncoder().encode('{"a":'+'['.repeat(70)+'0'+']'.repeat(70)+'}')),/too deep/);
  });
  check('Oversized binary is rejected before base64 decoding',()=>{assert.throws(()=>h.unb64('A'.repeat(Math.ceil(L.LIMITS.binaryBytes/3)*4+1)),/128 MB/);});
  await asyncCheck('Generated four-minute pitch line and edited notes survive export and restore validation',async()=>{
    const wav=SC.encodeWav(new Int16Array(16000),16000);
    const idea=h.newIdea({id:'four-minute-analysis',title:'Synthetic long analysis',line:{t0:0.04,hop:0.01161,m:Array(20668).fill(60)},notes:[{id:'edited',start:1,end:2,midi:64,manual:true}]});
    await h.store.put('audio',{buf:wav,name:'synthetic.wav',mime:'audio/wav'},idea.id);
    const packed=await h.packIdea(idea);
    const file=h.catcherFile({kind:'idea',version:1},{items:[packed.part]});
    const read=await h.readCatcherFile(file);
    assert(!read.error); assert(read.items[0].ok,read.items[0].why);
    assert.equal(read.items[0].inc.line.m.length,20668);assert.equal(read.items[0].inc.notes[0].midi,64);
    assert.deepEqual(new Uint8Array(await read.items[0].audio.load()),new Uint8Array(wav));
  });
  await asyncCheck('Twelve-minute 48-kHz WAV remains restorable above the old 64-MB boundary',async()=>{
    const wav=SC.encodeWav(new Int16Array(12*60*48000),48000);
    const idea=h.newIdea({id:'twelve-minute',title:'Synthetic twelve-minute take',duration:720});
    await h.store.put('audio',{buf:wav,name:'synthetic.wav',mime:'audio/wav'},idea.id);
    const packed=await h.packIdea(idea);
    const file=h.catcherFile({kind:'idea',version:1},{items:[packed.part]});
    const read=await h.readCatcherFile(file);
    assert(!read.error);assert(read.items[0].ok,read.items[0].why);assert.equal(read.items[0].audio.size,wav.byteLength);
    assert.equal(SC.sha256(new Uint8Array(await read.items[0].audio.load())),SC.sha256(new Uint8Array(wav)));
  });
  check('Old oversized recordings cannot silently produce unrestorable backups',()=>{
    const idea=h.newIdea({title:'Oversized existing take'}),buf={byteLength:L.LIMITS.binaryBytes+1};
    assert.throws(()=>h.itemPart(idea,{name:'original.wav'},buf),e=>e.recovery.buf===buf && /No backup was downloaded/.test(e.message));
    assert.throws(()=>L.boundedIdea({...idea,line:{t0:0,hop:0.01,m:[{nested:true}]}}),/pitch line/);
    assert.throws(()=>L.boundedIdea({...idea,line:{t0:0,hop:0.01,m:Array(200001).fill(60)}}),/pitch line/);
  });
  await asyncCheck('Oversized backup rejects before reading file data',async()=>{
    const r=await h.readCatcherFile({size:L.LIMITS.fileBytes+1,slice(){throw Error('must not read');}});assert.match(r.error,/1 GB/);
  });
  await asyncCheck('Malformed prepared snapshot is rejected before restore',async()=>{
    const r=await h.readCatcherFile(backup({setlists:[L.newSetlist({snapshot:{}})]}));assert.equal(r.setlists[0].ok,false);assert.match(r.setlists[0].why,/performance/);
    assert.equal(L.validSnapshot({}),false);assert.doesNotThrow(()=>L.setlistDuration(L.newSetlist({snapshot:{},items:[{id:'one',songId:'missing'}]}),{}));
  });
  check('Long song text and quadratic comparisons are bounded',()=>{
    assert.throws(()=>L.boundedRecord({draft:'x'.repeat(L.LIMITS.textChars+1)}),/too long/);
    assert.throws(()=>L.diffLines('a\n'.repeat(2000),'b\n'.repeat(2000)),/too long/);
  });
  check('Spoofed PDF and HTML are never classified as active previews',()=>{
    const html=Buffer.from('<html><form action="https://example.invalid">fake</form></html>');
    assert.equal(L.previewType({name:'chart.pdf',mime:'text/html',buf:html}),'text/plain');
    assert.equal(L.previewType({name:'chart.pdf',mime:'application/pdf',buf:html}),'application/octet-stream');
    assert.equal(L.previewType({name:'chart.svg',mime:'image/svg+xml',buf:Buffer.from('<svg/>')}),'application/octet-stream');
    assert.equal(L.previewType({name:'chart.pdf',mime:'text/html',buf:Buffer.from('%PDF-1.7\n')}),'application/pdf');
  });
  await asyncCheck('Declared ZIP expansion bomb is rejected',async()=>{
    await assert.rejects(L.readZip(zip([['xl/workbook.xml','x'.repeat(10000),100000000]])),/safe import/);
  });
  await asyncCheck('ZIP streaming rejects expansion despite false small metadata',async()=>{
    const z=await L.readZip(zip([['xl/workbook.xml','x'.repeat(3000000),100]]));await assert.rejects(z.read('xl/workbook.xml'),/safe import/);
  });
  const wb='<workbook><sheets><sheet name="Synthetic" r:id="rId1"/></sheets></workbook>';
  for(const ref of ['XFE1','AAAAAAAA1','A1048577'])await asyncCheck('Invalid Excel coordinate '+ref+' rejects without dense allocation',async()=>{
    await assert.rejects(L.readXlsx(zip([['xl/workbook.xml',wb],['xl/worksheets/sheet1.xml','<worksheet><sheetData><row r="1"><c r="'+ref+'"><v>1</v></c></row></sheetData></worksheet>']])),/cell|row/);
  });
  await asyncCheck('Audio analysis rejects excessive duration and honors cancellation',async()=>{
    await assert.rejects(SC.analyze({length:60000001},44100),/supported/);
    await assert.rejects(SC.analyze(new Float32Array(16000),16000,{shouldCancel:()=>true}),/cancelled/);
    let probes=0;await assert.rejects(SC.measure(new Float32Array(160000),16000,{shouldCancel:()=>++probes>2}),/cancelled/);
  });
  check('Dense pitch sequence stays bounded and returns all notes',()=>{
    const notes=Array.from({length:10000},(_,i)=>({start:i/100,end:(i+1)/100,raw:60.1}));const start=performance.now();
    assert.equal(SC.localTuning(notes).length,notes.length);assert(performance.now()-start<5000);
  });
  console.log(count+' security checks: ALL PASSED');
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
