import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';
const inv=(ok,msg)=>{if(!ok)throw Error(msg);};
function ensurePlainDir(target){
  const full=path.resolve(target),root=path.parse(full).root;
  inv(path.isAbsolute(target)&&!root.startsWith('\\\\'),'projection root must be local');
  let cur=root;
  for(const x of full.slice(root.length).split(path.sep).filter(Boolean)){
    cur=path.join(cur,x);
    if(!fs.existsSync(cur))fs.mkdirSync(cur,{mode:0o700});
    const st=fs.lstatSync(cur);
    inv(st.isDirectory()&&!st.isSymbolicLink()&&fs.realpathSync.native(cur).toLowerCase()===cur.toLowerCase(),'projection junction denied');
  }
  return full;
}
function safeIndex(root){
  const base=ensurePlainDir(root),p=path.join(base,'index.md');
  let text='';
  if(fs.existsSync(p)){
    const st=fs.lstatSync(p);
    if(!(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1))throw Object.assign(new Error('index file unsafe'),{code:'PROJECTION_CONFLICT'});
    text=fs.readFileSync(p,'utf8');
  }else text='# 记忆索引\n\n';
  return {p,text};
}
export function syncIndex(root,entries){
  const {p,text:initial}=safeIndex(root);
  let text=initial,added=0;
  for(const e of entries){
    if(!e||e.scope!=='global'||!/^[0-9a-f]{32}$/.test(e.id)||!(e.approvedSequence>0))continue;
    const target='user/governed-'+e.id+'.md';
    if(text.includes(']('+target+')'))continue;
    const label=String(e.title||'').replace(/[\[\]]/g,'').slice(0,60);
    const summary=Array.from(e.title||'').slice(0,48).join('');
    text=text.replace(/\s*$/,'\n')+'- ['+label+']('+target+') — '+summary+' `salience:2`\n';
    added++;
  }
  if(added>0)fs.writeFileSync(p,text,'utf8');
  return {added};
}
export function projectGlobalPage(root,entry){
 inv(entry&&entry.scope==='global'&&/^[0-9a-f]{32}$/.test(entry.id)&&entry.approvedSequence>0&&typeof entry.approvedAt==='string','only newly approved global entry can project');
 const dir=ensurePlainDir(path.join(root,'user')),name='governed-'+entry.id+'.md',p=path.join(dir,name);
 const day=new Date(entry.approvedAt).toISOString().slice(0,10);
 const yaml=v=>JSON.stringify(v);const summary=Array.from(entry.title).slice(0,48).join('');
 const content='---\ntitle: '+yaml(entry.title)+'\ndate: '+day+'\ntype: user\nsalience: 2\nlast_access: '+day+'\ntags: ["governed"]\nsources: ["governed:'+entry.id+'"]\nsummary: '+yaml(summary)+'\n---\n\n'+entry.body+'\n';
 const digest=crypto.createHash('sha256').update(content).digest('hex');
 if(fs.existsSync(p)){const st=fs.lstatSync(p);if(!(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&fs.readFileSync(p,'utf8')===content))throw Object.assign(new Error('existing global page differs; manual review required'),{code:'PROJECTION_CONFLICT'});}
 else {const fd=fs.openSync(p,'wx',0o600);try{fs.writeFileSync(fd,content,'utf8');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}}
 const index=syncIndex(root,[entry]);
 return {status:'projected',sha256:digest,indexAdded:index.added};
}
