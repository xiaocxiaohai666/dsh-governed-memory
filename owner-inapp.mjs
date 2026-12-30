// Local memory approval page. Deliberately no identity, cookie, passkey, or
// origin authorization: opening this page is enough to decide which candidates
// enter long-term memory. Proposal digest, single-use review tickets, and
// duplicate-decision guards protect the append-only ledger.
import crypto from 'node:crypto';
import { projectGlobalPage, syncIndex } from './global-projection.mjs';

const ROOT='/api/governed-memory/owner-ui';
export const INAPP_OWNER_ROUTES=Object.freeze(['status','review','decision'].map(s=>ROOT+'/'+s));
const ttl=120000,maxTickets=512,maxReview=20,statusCacheMs=1000;
const token=()=>crypto.randomBytes(32).toString('hex');
const sha=s=>crypto.createHash('sha256').update(s,'utf8').digest('hex');
const need=(x,msg)=>{if(!x)throw Error(msg)};
const exact=(o,keys)=>{need(o&&Object.getPrototypeOf(o)===Object.prototype&&Object.keys(o).sort().join('|')===keys.slice().sort().join('|'),'invalid request fields');};
const h=(req,name)=>typeof req.headers?.[name]==='string'?req.headers[name]:undefined;
function requestShape(req){
  need(req.method==='POST','POST required');
  need(h(req,'content-type')?.split(';')[0].trim().toLowerCase()==='application/json','JSON required');
}
async function body(req){
  const limit=8192;
  const len=h(req,'content-length');
  if(len!==undefined)need(/^\d+$/.test(len)&&Number(len)<=limit,'request too large');
  let n=0,parts=[];
  for await(const value of req){let b=Buffer.isBuffer(value)?value:Buffer.from(value);n+=b.length;need(n<=limit,'request too large');parts.push(b);}
  return JSON.parse(Buffer.concat(parts).toString('utf8')||'{}');
}
const send=(res,status,o)=>{if(!res.headersSent&&!res.destroyed){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});res.end(JSON.stringify(o));}};
export function createInAppOwnerService({gov,capability,projectionRoot}){
  need(typeof capability==='symbol','missing private UI-service capability');
  let closed=false;const tickets=new Map();
  let cache={at:0,pending:0};
  const refreshPending=()=>{cache={at:Date.now(),pending:gov.ownerReview().length};return cache.pending;};
  const pendingCount=()=>Date.now()-cache.at>statusCacheMs?refreshPending():cache.pending;
  const cleanup=()=>{const t=Date.now();for(const [k,v] of tickets)if(v.expires<t)tickets.delete(k);};
  async function handle(which,req,res){
    try{need(!closed,'service unavailable');requestShape(req);}catch{send(res,403,{error:'本地审批入口不可用',code:'unavailable'});return;}
    try{
      const b=await body(req);
      need(!closed&&!req.aborted,'approval page closed');
      if(which==='status'){
        exact(b,[]);send(res,200,{mode:'local-approval-page',pending:pendingCount()});
      } else if(which==='review'){
        exact(b,[]);
        cleanup();
        const pending=refreshPending();
        const rows=gov.ownerReview().slice(0,maxReview);
        let indexRepair='skipped';
        if(projectionRoot){try{indexRepair=syncIndex(projectionRoot,gov.approvedGlobal()).added>0?'updated':'ok';}catch{indexRepair='failed';}}
        // Never clear all tickets: other open approval pages keep their valid
        // tickets. Evict only the oldest tickets when the cap is reached.
        if(tickets.size+rows.length>maxTickets){
          const oldest=[...tickets.entries()].sort((a,b)=>a[1].expires-b[1].expires);
          for(const [k] of oldest.slice(0,tickets.size+rows.length-maxTickets))tickets.delete(k);
        }
        const items=rows.map(({payload,decision})=>{
          const key=token();tickets.set(key,{decision,expires:Date.now()+ttl});
          return {id:payload.id,title:payload.title,body:payload.body,scope:payload.scope,sources:payload.sources,digest:decision.proposalSha256,ticket:key};
        });
        send(res,200,{mode:'local-approval-page',items,pending,indexRepair,reviewExpiresMs:ttl,notice:'点开本地审批页即可决定候选是否进入长期记忆；无密码、无身份验证。'});
      } else if(which==='decision'){
        exact(b,['ticket','id','digest','action']);
        need(typeof b.ticket==='string'&&/^[0-9a-f]{64}$/.test(b.ticket)&&typeof b.id==='string'&&/^[0-9a-f]{32}$/.test(b.id)&&typeof b.digest==='string'&&/^[0-9a-f]{64}$/.test(b.digest)&&['approve','reject'].includes(b.action),'invalid decision');
        cleanup();
        const f=tickets.get(b.ticket);
        need(f&&f.expires>=Date.now(),'review expired; refresh and retry');
        tickets.delete(b.ticket);
        need(f.decision.proposalId===b.id&&f.decision.proposalSha256===b.digest,'proposal changed');
        const decision={...f.decision,action:b.action};
        const result=gov.ownerLocalClickDecide(capability,decision,sha(b.ticket));
        cache.at=0;
        let projection='not-needed',projectionDetail='';
        if(result.status==='approved'&&result.payload.scope==='global'&&projectionRoot){
          try{const out=projectGlobalPage(projectionRoot,result.payload);projection='updated';projectionDetail=out.indexAdded>0?'已同步上游记忆索引。':'';}
          catch(err){
            projection=err?.code==='PROJECTION_CONFLICT'||/PROJECTION_CONFLICT/.test(String(err?.message||''))?'conflict-existing-page':'pending-admin-repair';
            projectionDetail=projection==='conflict-existing-page'?'正式记忆页与账本不一致，未覆盖，需人工核对':'正式记忆页生成失败，需检查投影目录';
          }
        }
        send(res,200,{id:result.proposalId,status:result.status,projection,projectionDetail:projectionDetail||undefined});
      } else send(res,404,{error:'未知操作',code:'unknown'});
    }catch(e){
      const msg=e instanceof Error?e.message:'';
      if(/writer locked/i.test(msg)){send(res,503,{error:'治理账本写入锁未释放，请检查 writer.lock 或稍后重试',code:'ledger-locked'});return;}
      // Do not echo content, credentials, file paths, decision data or tickets.
      send(res,409,{error:'待审项已变化或请求无效，请刷新审阅后重试',code:'stale-review'});
    }
  }
  return Object.freeze({handle,close(){closed=true;tickets.clear();}});
}
export function registerInAppOwnerRoutes(webServer,service){
  const ds=[];
  try{
    for(const which of ['status','review','decision']){
      const dispose=webServer.register({kind:'exact',path:ROOT+'/'+which,auth:'anonymous',handler(req,res){return service.handle(which,req,res);}});
      need(typeof dispose==='function','DSH route lifecycle unavailable');ds.push(dispose);
    }
    return ()=>{for(const d of ds.splice(0).reverse())d();};
  }catch(error){for(const d of ds.reverse())d();throw error;}
}
