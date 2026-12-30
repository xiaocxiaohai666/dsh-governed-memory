import fs from 'node:fs';
import path from 'node:path';
const deny={reason:'Memory governance: protected memory/config access requires the mediated memory/admin workflow.'};
const ambiguous={reason:'Memory governance: structured filesystem target could not be safely resolved.'};
const isContained=(parent,child)=>{const rel=path.relative(parent.toLowerCase(),child.toLowerCase());return rel===''||rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel);};
function targetOf(raw,cwd,userHome){
  if(typeof raw!=='string'||raw.trim()===''||raw.includes('\0'))throw Error('missing target');
  raw=raw.trim();
  // Windows device namespace, UNC and drive-relative aliases are not interpreted as local files.
  if(raw.startsWith('\\\\')||raw.startsWith('//')||/^[a-zA-Z]:[^/\\]/.test(raw))throw Error('ambiguous device or drive path');
  if(raw==='~'||raw.startsWith('~/')||raw.startsWith('~\\')){
    if(typeof userHome!=='string'||!path.isAbsolute(userHome))throw Error('home path unknown');
    raw=path.join(userHome,raw.slice(2));
  }else if(raw.startsWith('~'))throw Error('ambiguous home');
  if(!path.isAbsolute(raw)&&(!cwd||!path.isAbsolute(cwd)))throw Error('cwd unknown');
  const extraColon=raw.replace(/^[a-zA-Z]:/,'');
  if(extraColon.includes(':')||/[<>|"*?]/.test(raw))throw Error('ambiguous Windows target');
  if(raw.split(/[\\/]/).some(part=>part!=='.'&&part!=='..'&&/[ .]$/.test(part)))throw Error('ambiguous trailing dot/space');
  const absolute=path.resolve(cwd||path.parse(raw).root,raw);
  // Resolve every existing ancestor, including junctions, and append the missing suffix.
  const root=path.parse(absolute).root;
  if(!root||root.startsWith('\\\\'))throw Error('nonlocal target');
  let cur=absolute,tail=[];
  for(;;){
    try{fs.lstatSync(cur);}catch(e){
      if(e.code!=='ENOENT')throw e;
      if(cur===root)throw e;
      const parent=path.dirname(cur);tail.push(path.basename(cur));cur=parent;continue;
    }
    const real=fs.realpathSync.native(cur); // broken symlink/reparse: deny, never treat as absent
    return {lexical:absolute,canonical:path.resolve(real,...tail.reverse())};
  }
}
function patchPaths(input){
  if(typeof input!=='string'||input.length>2*1024*1024)throw Error('malformed patch');
  const lines=input.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n').split('\n'),paths=[];
  if(lines[0].trim()!=='*** Begin Patch'||!lines.some(l=>l.trim()==='*** End Patch'))throw Error('malformed patch');
  for(const line of lines){
    // Body lines begin with space,+,-; exact marker headers start ***, also inspect
    // unindented leading markers in case host accepts surrounding whitespace.
    if(!line.startsWith('***'))continue;
    const m=/^\*\*\* (?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line);
    if(m){paths.push(m[1]);continue;}
    if(!['*** Begin Patch','*** End Patch','*** End of File'].includes(line.trim()))throw Error('unknown patch marker');
  }
  if(paths.length===0)throw Error('missing patch paths');
  return paths;
}
export function createPathGuard({protectedWritePaths,protectedReadPaths=[],workingDirectory,userHome}){
  if(!Array.isArray(protectedWritePaths)||typeof workingDirectory!=='function')throw Error('invalid guard config');
  const pin=p=>{if(!path.isAbsolute(p))throw Error('protected path must be absolute');return targetOf(p,null,userHome);};
  const write=protectedWritePaths.map(pin),read=protectedReadPaths.map(pin);
  function overlaps(target,root){
    return [target.lexical,target.canonical].some(t=>[root.lexical,root.canonical].some(r=>isContained(r,t)||isContained(t,r)));
  }
  // Conservative shell mitigation: deny literal protected memory/config paths
  // in shell commands. This is a speed bump, not a sandbox; encoded paths can
  // evade it and Host-level confinement is required for hard isolation.
  function shellHit(cmd){
    const norm=cmd.replace(/\\/g,'/').toLowerCase();
    for(const root of [...write,...read]){
      const lit=root.lexical.replace(/\\/g,'/').toLowerCase().replace(/\/$/,'');
      if(norm.includes(lit))return true;
    }
    return false;
  }
  return exec=>{
    const name=exec?.name,a=exec?.arguments;
    let paths=[],policy;
    try{
      if(name==='write'||name==='edit'){paths=[a?.file_path];policy=write;}
      else if(name==='apply_patch'){paths=patchPaths(a?.input);policy=write;}
      else if(name==='str_replace_editor'){
        if(a?.command==='view')policy=read;
        else if(['create','str_replace','insert'].includes(a?.command))policy=write;
        else return ambiguous;
        paths=[a?.path];
      }else if(name==='read'||name==='read_image'){paths=[a?.file_path];policy=read;}
      else if(name==='grep'||name==='glob'){paths=[a?.path??'.'];policy=read;}
      else if(['win_bash','bash','sh','pwsh','powershell','shell'].includes(name)){
        const cmd=typeof a?.command==='string'?a.command:'';
        if(cmd&&shellHit(cmd))return deny;
        return undefined;
      }else return undefined;
      if(policy.length===0)return undefined;
      const cwd=workingDirectory(exec.agent);
      for(const raw of paths){const target=targetOf(raw,cwd,userHome);if(policy.some(r=>overlaps(target,r)))return deny;}
      return undefined;
    }catch{return ambiguous;}
  };
}
