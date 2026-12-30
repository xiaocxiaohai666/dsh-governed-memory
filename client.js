window.__ModuleLoader__.load({id:'dsh-governed-memory',factory:(require)=>{
  const React=require('react'),h=React.createElement;
  const {useEffect,useState,useRef}=React;
  const base='/api/governed-memory/owner-ui/';
  const NS='governedMemoryApproval',PANEL_ID='governed-memory-approval';
  const CSS='.dsh-gm-panel{max-width:760px;padding:16px 20px;color:var(--dsw-alias-text-primary,currentColor);font:inherit}.dsh-gm-panel h2{margin:0 0 6px;font-size:18px;font-weight:600}.dsh-gm-hint{margin:0 0 14px;font-size:12px;opacity:.68}.dsh-gm-btn{border:0;background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.12));color:inherit;cursor:pointer;border-radius:6px;font:inherit;font-size:12px;padding:4px 9px;line-height:1.4}.dsh-gm-btn:hover{background:var(--dsw-alias-bg-layer-3,rgba(127,127,127,.2))}.dsh-gm-btn:focus-visible{outline:2px solid var(--dsw-alias-text-primary,#7acbdc);outline-offset:2px}.dsh-gm-btn.approve{font-weight:600;background:var(--dsw-alias-bg-layer-3,rgba(35,148,165,.19))}.dsh-gm-btn[disabled]{cursor:not-allowed;opacity:.5}.dsh-gm-count{display:inline-block;border-radius:99px;background:var(--dsw-alias-bg-layer-3,rgba(35,148,165,.2));padding:0 5px;font-size:11px;color:inherit;font-variant-numeric:tabular-nums}.dsh-gm-item{padding:12px 0;border-bottom:1px solid var(--dsw-alias-bg-layer-3,rgba(127,127,127,.15))}.dsh-gm-item:last-child{border-bottom:0}';
  let styleUsers=0,styleNode=null;
  function useStyles(){useEffect(()=>{if(++styleUsers===1){styleNode=document.createElement('style');styleNode.textContent=CSS;document.head.appendChild(styleNode);}return()=>{if(--styleUsers===0){styleNode?.remove();styleNode=null;}};},[]);}
  async function post(op,payload={}){
    const r=await fetch(base+op,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
    if(!r.ok){let info={};try{info=await r.json();}catch{}const e=new Error(info.error||(r.status===404?'本地审批入口未启用。':'审批状态已变化，请刷新后重试。'));e.status=r.status;e.code=info.code;throw e;}
    return r.json();
  }
  // One shared status poll for all mounted views (sidebar badge + panel).
  const statusStore={status:null,error:'',subs:new Set(),timer:null};
  const notify=()=>{for(const fn of statusStore.subs)fn();};
  async function pollStatus(){
    try{const s=await post('status');statusStore.status=s;statusStore.error='';}
    catch(e){statusStore.status=null;statusStore.error=e.message||'审批入口不可用';}
    notify();
  }
  function useStatus(){
    const [,tick]=useState(0);
    useEffect(()=>{
      const cb=()=>tick(n=>n+1);statusStore.subs.add(cb);
      if(statusStore.subs.size===1){pollStatus();statusStore.timer=setInterval(pollStatus,6000);}
      return()=>{statusStore.subs.delete(cb);if(statusStore.subs.size===0){clearInterval(statusStore.timer);statusStore.timer=null;}};
    },[]);
    return {status:statusStore.status,error:statusStore.error,reload:pollStatus};
  }
  function BadgeIcon({size=18,active=false}){
    return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.6,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,focusable:'false','data-active':active?'true':'false'},
      h('path',{d:'M5 4h14a1 1 0 0 1 1 1v14l-8-4-8 4V5a1 1 0 0 1 1-1z'}),h('path',{d:'m8 9 2.5 2.5L16 6.5'}));
  }
  function Review({reload}){
    const [items,setItems]=useState([]),[pending,setPending]=useState(0),[refreshing,setRefreshing]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[loaded,setLoaded]=useState(false);
    const active=useRef(false),inFlight=useRef(false);
    async function refresh(){if(inFlight.current)return;inFlight.current=true;setRefreshing(true);try{const r=await post('review');if(active.current){setItems(r.items);setPending(r.pending);setLoaded(true);setMessage('');}}catch(e){if(active.current)setMessage(e.message);}finally{inFlight.current=false;if(active.current)setRefreshing(false);}}
    useEffect(()=>{active.current=true;refresh();const t=setInterval(refresh,20000);return()=>{active.current=false;clearInterval(t);};},[]);
    async function decide(item,action){
      if(busy)return;
      setBusy(true);
      try{
        const r=await post('decision',{id:item.id,digest:item.digest,ticket:item.ticket,action});
        if(active.current){
          setItems(old=>old.filter(x=>x.id!==r.id));setPending(n=>Math.max(0,n-1));
          const text=r.status==='approved'?(r.projection==='conflict-existing-page'?'已批准；正式记忆页与账本不一致，未覆盖，需人工核对。':r.projection==='pending-admin-repair'?'已批准；正式记忆页生成失败，需检查投影目录。':'已批准并记录。'):'已拒绝并记录。';
          setMessage(text+(r.projectionDetail?'（'+r.projectionDetail+'）':''));
        }
        reload();
      }catch(e){if(active.current)setMessage(e.code==='ledger-locked'?e.message:e.message+' 可点刷新重新审阅。');}
      finally{if(active.current)setBusy(false);}
    }
    return h('div',null,
      h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'center',gap:8}},
        h('span',{style:{fontSize:12,opacity:.7}},loaded?'待审核 '+pending+' 项':'读取待审核项…'),
        h('button',{type:'button',className:'dsh-gm-btn',disabled:refreshing||busy,onClick:refresh},'刷新')),
      h('div',{role:'status','aria-live':'polite',style:{fontSize:12,opacity:.84,margin:'5px 0'}},message),
      items.length===0&&loaded?h('p',{style:{fontSize:12,opacity:.75}},pending?'请刷新下一批。':'没有待审候选。'):null,
      items.map(item=>h('article',{key:item.id,className:'dsh-gm-item'},
        h('div',{style:{display:'flex',justifyContent:'space-between',alignItems:'baseline',gap:8}},
          h('strong',{style:{overflowWrap:'anywhere'}},item.title),
          h('small',{style:{opacity:.65}},item.scope)),
        h('p',{style:{fontSize:13,whiteSpace:'pre-wrap',overflowWrap:'anywhere',margin:'8px 0'}},item.body),
        item.sources.length?h('small',{style:{display:'block',opacity:.62,whiteSpace:'pre-wrap',overflowWrap:'anywhere'}},'来源：'+item.sources.join(' · ')):null,
        h('small',{title:item.digest,style:{display:'block',opacity:.55,fontFamily:'monospace',fontSize:10,overflowWrap:'anywhere'}},'摘要 '+item.digest),
        h('div',{style:{display:'flex',justifyContent:'flex-end',gap:6,marginTop:8}},
          h('button',{type:'button',className:'dsh-gm-btn',disabled:busy,onClick:()=>decide(item,'reject'),'aria-label':'拒绝 '+item.title},'拒绝'),
          h('button',{type:'button',className:'dsh-gm-btn approve',disabled:busy,onClick:()=>decide(item,'approve'),'aria-label':'批准 '+item.title},'批准写入')))),
      pending>items.length?h('p',{style:{fontSize:11,opacity:.6}},'本次最多显示 20 项，其余请刷新后继续。'):null,
      h('p',{style:{margin:'10px 0 0',fontSize:11,opacity:.58}},'本地审批页 · 无需密码或身份验证；点开即可决定哪些候选进入长期记忆。'));
  }
  function PendingCount(){
    useStyles();const {status}=useStatus();
    return status?.pending>0?h('span',{className:'dsh-gm-count','aria-hidden':true},status.pending):null;
  }
  function Panel(){
    useStyles();const props=useStatus();
    return h('section',{className:'dsh-gm-panel','aria-label':'记忆审批'},
      h('h2',null,'记忆审批'),
      h('p',{className:'dsh-gm-hint'},'在此核对候选正文与来源，点批准或拒绝来决定哪些进入长期记忆；不需要密码，也不改变会话权限。'),
      props.error?h('p',{role:'alert',style:{fontSize:12,opacity:.85}},props.error):h(Review,props));
  }
  function apply(ctx){
    ctx.effect(()=>ctx.locale.register(NS,{zh:{'panel.label':'记忆审批'},en:{'panel.label':'Memory approval'}}),'governed-memory:locale');
    const t=ctx.locale.bind(NS);
    ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:PANEL_ID},Panel));
    ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:PANEL_ID,order:35,locale:NS,label:()=>{try{return t('panel.label');}catch{return '记忆审批';}}},BadgeIcon));
    ctx.slots.inject('sidebar.panellist.trailing',()=>ctx.slots.register({name:'sidebar.panellist.trailing',id:PANEL_ID,order:35},PendingCount));
  }
  return {apply,inject:['slots','locale']};
}});
