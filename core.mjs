import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ZERO='0'.repeat(64), JOURNAL='events.jsonl', LOCK='writer.lock', LOCK_STALE_MS=120000;
const idOk=/^[a-z][a-z0-9_-]{0,63}$/, digestOk=/^[0-9a-f]{64}$/;
const stable=v=>{
  if(v===null||typeof v!=='object')return JSON.stringify(v);
  if(Array.isArray(v))return '['+v.map(stable).join(',')+']';
  return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}';
};
const sha=v=>crypto.createHash('sha256').update(typeof v==='string'?v:stable(v)).digest('hex');
const normalized=s=>s.normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
const invariant=(ok,msg)=>{if(!ok)throw new Error(msg);};
const scopeOk=s=>s==='global'||typeof s==='string'&&s.startsWith('project:')&&idOk.test(s.slice(8));
const plain=x=>x&&typeof x==='object'&&Object.getPrototypeOf(x)===Object.prototype;
function exact(o,keys){invariant(plain(o)&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|'),'schema: unexpected/missing field');}
function token(s,label){invariant(typeof s==='string'&&idOk.test(s),'invalid '+label);return s;}
function validText(s,label,max){invariant(typeof s==='string'&&s.trim().length>0&&s.length<=max&&!/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(s),'invalid '+label);return s.trim();}
function assertPlainPath(p,allowMissing=false){
  const full=path.resolve(p),root=path.parse(full).root;
  invariant(root&&!root.startsWith('\\\\'),'nonlocal path');
  let cur=root;
  for(const part of full.slice(root.length).split(path.sep).filter(Boolean)){
    cur=path.join(cur,part);
    let st;
    try{st=fs.lstatSync(cur);}catch(e){if(allowMissing&&e.code==='ENOENT'&&cur===full)return full;throw e;}
    invariant(!st.isSymbolicLink(),'symlink/junction denied');
    invariant(path.resolve(fs.realpathSync.native(cur)).toLowerCase()===path.resolve(cur).toLowerCase(),'reparse or alias denied');
  }
  return full;
}
export function proposalDigest(payload){return sha(payload);}
export function makeDecision({storeId,proposalId,proposalSha256,nonce,action}){
  invariant(digestOk.test(storeId)&&digestOk.test(proposalSha256)&&/^[0-9a-f]{32}$/.test(nonce)&&/^[0-9a-f]{32}$/.test(proposalId),'invalid decision binding');
  invariant(['approve','reject'].includes(action),'invalid decision');
  return {schema:1,storeId,proposalId,proposalSha256,nonce,action};
}
export function createGovernance({directory,resolveIdentity,ownerLocalCapability}){
  const root=assertPlainPath(directory);
  invariant(fs.statSync(root).isDirectory(),'governance root not directory');
  invariant(typeof resolveIdentity==='function','missing trusted resolver');
  invariant(typeof ownerLocalCapability==='symbol','missing private UI-service capability');
  const storeId=sha('local-approval-page\n'+root.toLowerCase());
  const journal=path.join(root,JOURNAL),lock=path.join(root,LOCK);
  const checkedFile=(name,missing=false)=>{
    assertPlainPath(root);assertPlainPath(name,missing);
    if(fs.existsSync(name)){const st=fs.lstatSync(name);invariant(st.isFile()&&st.nlink===1,'unsafe file (not single-link regular)');return st;}
    return null;
  };
  function who(handle){
    const identity=resolveIdentity(handle);
    invariant(plain(identity),'identity unresolved');
    const {role,workspace,actorId}=identity;
    invariant(['root','child','owner'].includes(role),'unknown role');
    token(actorId,'actor');
    invariant(scopeOk(workspace)&&workspace!=='global','workspace unresolved');
    return {role,workspace,actorId};
  }
  let journalCache=null;
  function readJournal(){
    checkedFile(journal,true);
    if(!fs.existsSync(journal)){journalCache=null;return {last:ZERO,seq:0,proposals:new Map(),approved:[],localClicks:new Set()};}
    const st=fs.statSync(journal);
    invariant(st.size<=32*1024*1024,'journal exceeds review limit');
    if(journalCache&&journalCache.mtimeMs===st.mtimeMs&&journalCache.size===st.size)return journalCache.state;
    const content=fs.readFileSync(journal,'utf8');
    invariant(content===''||content.endsWith('\n'),'incomplete journal tail');
    let last=ZERO,seq=0;
    const proposals=new Map(),approved=[],localClicks=new Set();
    for(const line of content.split('\n').slice(0,-1)){
      let e;try{e=JSON.parse(line);}catch{throw new Error('invalid journal JSON');}
      exact(e,['seq','previous','storeId','createdAt','kind','payload','hash']);
      const {hash,...record}=e;
      invariant(seq+1===record.seq&&record.previous===last&&record.storeId===storeId&&sha(record)===hash,'journal hash/sequence invalid');
      invariant(typeof record.createdAt==='string'&&Number.isFinite(Date.parse(record.createdAt))&&new Date(record.createdAt).toISOString()===record.createdAt,'invalid journal timestamp');
      seq++;last=hash;
      if(e.kind==='propose'){
        exact(e.payload,['id','nonce','actorId','scope','title','body','sources','fingerprint']);
        const p=e.payload;
        invariant(/^[0-9a-f]{32}$/.test(p.id)&&/^[0-9a-f]{32}$/.test(p.nonce)&&scopeOk(p.scope)&&!proposals.has(p.id),'invalid/replayed proposal');
        token(p.actorId,'actor');
        validText(p.title,'title',100);validText(p.body,'body',6000);
        invariant(Array.isArray(p.sources)&&p.sources.length<=8,'source list invalid');
        p.sources.forEach(v=>validText(v,'source',200));
        invariant(p.fingerprint===sha(normalized(p.body)),'fingerprint mismatch');
        invariant(![...proposals.values()].some(q=>q.status!=='rejected'&&q.payload.scope===p.scope&&q.payload.fingerprint===p.fingerprint),'duplicate proposal in journal');
        proposals.set(p.id,{payload:p,status:'pending',digest:proposalDigest(p)});
      }else if(e.kind==='owner_local_click_decide'){
        exact(e.payload,['decision','receipt']);
        const {decision,receipt}=e.payload;
        const expected=makeDecision(decision);exact(decision,Object.keys(expected));
        invariant(stable(decision)===stable(expected)&&decision.storeId===storeId,'local decision binding invalid');
        exact(receipt,['method','ticketSha256']);
        invariant(receipt.method==='local-approval-page'&&digestOk.test(receipt.ticketSha256)&&!localClicks.has(receipt.ticketSha256),'local receipt invalid/replayed');
        const q=proposals.get(decision.proposalId);
        invariant(q&&q.status==='pending'&&q.digest===decision.proposalSha256&&q.payload.nonce===decision.nonce,'local decision stale or replayed');
        localClicks.add(receipt.ticketSha256);q.status=decision.action==='approve'?'approved':'rejected';
        if(q.status==='approved')approved.push({...q.payload,approvedSequence:seq,approvedAt:e.createdAt});
      }else throw new Error('unknown event kind');
    }
    const state={last,seq,proposals,approved,localClicks};
    journalCache={mtimeMs:st.mtimeMs,size:st.size,state};
    return state;
  }
  function write(kind,payload,s){
    checkedFile(journal,true);
    const record={seq:s.seq+1,previous:s.last,storeId,createdAt:new Date().toISOString(),kind,payload};
    const bytes=Buffer.from(stable({...record,hash:sha(record)})+'\n','utf8');
    const fd=fs.openSync(journal,existsSync(journal)?'a':'ax',0o600);
    try{
      invariant(fs.fstatSync(fd).isFile()&&fs.fstatSync(fd).nlink===1,'journal handle unsafe');
      invariant(fs.writeSync(fd,bytes)===bytes.length,'short journal write');
      fs.fsyncSync(fd);
    }finally{fs.closeSync(fd);}
    journalCache=null;
    return record;
  }
  function existsSync(p){return fs.existsSync(p);}
  function txn(work){
    checkedFile(lock,true);
    let fd;
    try{fd=fs.openSync(lock,'wx',0o600);}
    catch(e){
      if(e.code!=='EEXIST')throw e;
      let st=null;try{st=checkedFile(lock);}catch{throw new Error('writer locked; manual integrity review needed');}
      if(!st||Date.now()-st.mtimeMs<=LOCK_STALE_MS)throw new Error('writer locked; manual integrity review needed');
      readJournal();
      try{fs.unlinkSync(lock);fd=fs.openSync(lock,'wx',0o600);}catch{throw new Error('writer locked; manual integrity review needed');}
    }
    try{fs.writeFileSync(fd,JSON.stringify({pid:process.pid,at:new Date().toISOString()})+'\n','utf8');fs.fsyncSync(fd);}catch{}
    try{return work(readJournal());}finally{fs.closeSync(fd);checkedFile(lock);fs.unlinkSync(lock);}
  }
  function propose(handle,input){
    const me=who(handle);
    invariant(me.role==='root','root proposal only; child/owner agent writes denied');
    exact(input,['scope','title','body','sources']);
    invariant(input.scope==='global'||input.scope===me.workspace,'cross-workspace proposal denied');
    invariant(Array.isArray(input.sources)&&input.sources.length<=8,'source list invalid');
    const p={id:crypto.randomBytes(16).toString('hex'),nonce:crypto.randomBytes(16).toString('hex'),actorId:me.actorId,scope:input.scope,title:validText(input.title,'title',100),body:validText(input.body,'body',6000),sources:input.sources.map(v=>validText(v,'source',200)),fingerprint:sha(normalized(input.body))};
    return txn(s=>{
      invariant(![...s.proposals.values()].some(q=>q.status!=='rejected'&&q.payload.scope===p.scope&&q.payload.fingerprint===p.fingerprint),'duplicate proposal');
      write('propose',p,s);
      return Object.freeze({proposalId:p.id,digest:proposalDigest(p),status:'pending'});
    });
  }
  function ownerReview(){return [...readJournal().proposals.values()].filter(q=>q.status==='pending').map(q=>({payload:structuredClone(q.payload),decision:makeDecision({storeId,proposalId:q.payload.id,proposalSha256:q.digest,nonce:q.payload.nonce,action:'approve'})}));}
  function ownerLocalClickDecide(capability,decision,ticketSha256){
    invariant(capability===ownerLocalCapability,'local approval page service unavailable');
    const expected=makeDecision(decision);exact(decision,Object.keys(expected));
    invariant(stable(decision)===stable(expected)&&decision.storeId===storeId&&digestOk.test(ticketSha256),'local decision binding invalid');
    return txn(s=>{
      const q=s.proposals.get(decision.proposalId);
      invariant(q&&q.status==='pending'&&q.digest===decision.proposalSha256&&q.payload.nonce===decision.nonce&&!s.localClicks.has(ticketSha256),'local decision stale or replayed');
      const receipt={method:'local-approval-page',ticketSha256};
      const record=write('owner_local_click_decide',{decision,receipt},s);
      return {proposalId:q.payload.id,status:decision.action==='approve'?'approved':'rejected',payload:{...structuredClone(q.payload),approvedSequence:record.seq,approvedAt:record.createdAt}};
    });
  }
  function read(handle){
    const me=who(handle),s=readJournal();
    return s.approved.filter(p=>p.scope==='global'||p.scope===me.workspace).map(p=>({id:p.id,scope:p.scope,title:p.title,body:p.body,sources:[...p.sources],approvedSequence:p.approvedSequence,approvedAt:p.approvedAt}));
  }
  function approvedGlobal(){return readJournal().approved.filter(p=>p.scope==='global');}
  return Object.freeze({propose,ownerReview,ownerLocalClickDecide,read,approvedGlobal,verify:()=>{const s=readJournal();return {seq:s.seq,last:s.last,pending:[...s.proposals.values()].filter(q=>q.status==='pending').length,approved:s.approved.length};}});
}
