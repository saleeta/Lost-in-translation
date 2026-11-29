/* Isolated Scene Director stage manager. Generated art never controls its own layout. */
(function () {
  const NS='http://www.w3.org/2000/svg';
  const hit=(a,b)=>Math.max(0,Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x))*Math.max(0,Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y));
  const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
  function create(stage,cfg) {
    const template=window.SceneTemplates?.active||{};
    const layer=document.createElement('div'),debug=document.createElement('div'),tray=document.createElement('div');
    layer.className='stg-layer'; debug.className='stg-debug'; tray.className='safe-tray'; tray.setAttribute('aria-live','polite');
    stage.append(layer,debug); stage.after(tray); tray.hidden=true;
    const items={},meta={}; let epoch=0,queued=false,debugOn=false;
    const bounds=()=>stage.getBoundingClientRect();
    const toPct=(r,s=bounds())=>({x:(r.left-s.left)/s.width*100,y:(r.top-s.top)/s.height*100,w:r.width/s.width*100,h:r.height/s.height*100});
    const surface=()=>{const x=typeof cfg.surfaces==='function'?cfg.surfaces():cfg.surfaces;return x[0];};
    function placeholder(){
      const svg=document.createElementNS(NS,'svg');svg.setAttribute('viewBox','0 0 100 80');
      const rect=document.createElementNS(NS,'rect'); for(const [k,v] of Object.entries({x:10,y:20,width:80,height:55,rx:12,fill:'#e9b87e',stroke:'#704c35','stroke-width':4}))rect.setAttribute(k,v);
      const path=document.createElementNS(NS,'path');for(const [k,v] of Object.entries({d:'M34 21 Q34 3 50 3 Q66 3 66 21',fill:'none',stroke:'#704c35','stroke-width':5}))path.setAttribute(k,v);
      svg.append(rect,path);return svg;
    }
    function clean(raw){
      if(typeof raw!=='string'||raw.length>1500000||!/<svg\b/i.test(raw))throw Error('Invalid SVG');
      const svg=Rig.parse(raw);if(svg.localName!=='svg'||svg.querySelector('parsererror')||svg.querySelectorAll('*').length>12000)throw Error('Malformed SVG');
      svg.querySelectorAll('script,foreignObject,image,feImage,iframe,object,embed,a,style,animate,animateMotion,animateTransform,set').forEach(n=>n.remove());
      [svg,...svg.querySelectorAll('*')].forEach(n=>{for(const a of [...n.attributes]){
        if(/^on/i.test(a.name)||/^(href|xlink:href)$/i.test(a.name)&&!a.value.startsWith('#')||unsafeCssRefs(a.value))n.removeAttribute(a.name);
      }});return svg;
    }
    // True when a value could cause a non-local resource fetch: every url(...) must be a same-document fragment.
    function unsafeCssRefs(value){
      const v=String(value).replace(/\/\*[\s\S]*?\*\//g,'');
      if(/\\/.test(v)&&/\(/.test(v))return true; // CSS escapes (e.g. u\72l(...)) can disguise a function name
      if(/@import|image-set\s*\(|(^|[^-\w])src\s*\(|\bcross-fade\s*\(/i.test(v))return true;
      const all=v.match(/url\s*\(/gi)||[];if(!all.length)return false;
      const local=v.match(/url\s*\(\s*#[-\w]+\s*\)/gi)||[];
      return all.length!==local.length;
    }
    async function load(id,def){
      if(meta[id])return meta[id];
      const m=meta[id]={label:def.label||id,cm:clamp(Number(def.cm)||20,4,50),aspect:1};
      m.ready=(async()=>{try{
        let raw;
        if(def.svg)raw=await Rig.fetchSvg(def.svg);
        else{const prompt=[def.prompt,template.artPrompt].filter(Boolean).join(', ');
          const r=await fetch('/api/draw',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt})});
          if(!r.ok)throw Error('Drawing service unavailable');const data=await r.json();if(data.error)throw Error(data.error);raw=data.svg;}
        const svg=clean(raw),mount=document.createElement('div');mount.style.cssText='position:absolute;left:-9999px;top:0;width:1024px;height:1024px;visibility:hidden';
        document.body.append(mount);mount.append(svg);let b;try{b=svg.getBBox();}finally{svg.remove();mount.remove();}
        if(!b||!Number.isFinite(b.width)||!Number.isFinite(b.height)||b.width<4||b.height<4||b.width/b.height<.15||b.width/b.height>6)throw Error('Unusable drawing bounds');
        const p=Math.max(b.width,b.height)*.04;svg.setAttribute('viewBox',`${b.x-p} ${b.y-p} ${b.width+2*p} ${b.height+2*p}`);
        m.aspect=(b.width+2*p)/(b.height+2*p);Rig.addUnderlay(svg,3);m.svg=svg;
      }catch(e){m.svg=placeholder();m.aspect=1.25;m.fallback=true;m.error=e.message;}return m;})();return m;
    }
    function footprint(m,scale){
      const faces=(cfg.faces?.()||[]).filter(f=>Number.isFinite(f.cmW)&&f.cmW>0),face=faces.length?faces.reduce((n,f)=>n+f.cmW,0)/faces.length:9;
      const unit=cfg.unitsPerCm?.() ?? face/15;
      const width=m.cm*unit*(cfg.objectScale??template.objectScale??.75)*scale;
      return {w:width,h:width*bounds().width/bounds().height/m.aspect};
    }
    function protectedAreas(except){
      const out=[];(cfg.faces?.()||[]).forEach(f=>out.push({...f,kind:'face'}));
      (cfg.zones||[]).forEach(z=>out.push({x:z.rect[0],y:z.rect[1],w:z.rect[2],h:z.rect[3],kind:z.id}));
      stage.querySelectorAll('.rig-bubble.show,.dir-you.show').forEach(el=>{const r=el.getBoundingClientRect();if(r.width&&r.height)out.push({...toPct(r),kind:'dialogue'});});
      Object.entries(items).forEach(([id,it])=>{if(id!==except&&it.status!=='off'&&!it.overflow&&it.rect)out.push({...it.rect,kind:'object:'+id});});return out;
    }
    function findSpot(id,m,pref){
      const s=surface(),b=bounds();if(!s||!b.width||!b.height)return null;
      const blocked=protectedAreas(id);
      for(const scale of [1,.9,.8,.7]){const fp=footprint(m,scale);if(!Number.isFinite(fp.w)||!Number.isFinite(fp.h)||fp.w>s.x2-s.x1)continue;
        let best=null;for(let x=s.x1+fp.w/2;x<=s.x2-fp.w/2;x+=.5){const rect={x:x-fp.w/2,y:s.y-fp.h,w:fp.w,h:fp.h};
          if(rect.x<0||rect.y<0||rect.x+rect.w>100||rect.y+rect.h>100||blocked.some(p=>hit(rect,p)>.001))continue;
          const cost=Math.abs(x-pref)+(1-scale)*30;if(!best||cost<best.cost)best={rect,fp,scale,x,cost};}
        if(best)return best;}return null;
    }
    function render(it,m){
      const svg=m.svg.cloneNode(true);
      svg.style.cssText='position:absolute;bottom:0;left:0;width:100%;height:100%';
      it.el.replaceChildren(svg);
      const badge=document.createElement('span');badge.className='stg-badge';badge.textContent=it.status==='offer'?'?':it.count>1?'×'+it.count:'';it.el.append(badge);
      Object.assign(it.el.style,{left:it.rect.x+'%',top:it.rect.y+'%',width:it.rect.w+'%',height:it.rect.h+'%'});it.el.className='stg-item '+it.status;
    }
    function renderTray(){tray.replaceChildren();const extra=Object.entries(items).filter(([,it])=>it.status!=='off'&&it.overflow);tray.hidden=!extra.length;if(!extra.length)return;
      const title=document.createElement('strong');title.textContent='Packed for later';tray.append(title);
      extra.forEach(([id,it])=>{const chip=document.createElement('span');chip.className='safe-tray-item';const svg=meta[id].svg.cloneNode(true);svg.setAttribute('aria-hidden','true');chip.append(svg,document.createTextNode(`${meta[id].label}${it.count>1?' ×'+it.count:''}`));tray.append(chip);});}
    function layout(id,pref){const it=items[id],m=meta[id],old=it.previous||it.rect;
      const request=it.status==='reject' && cfg.requestSlot;
      const spot=request ? {rect:request, x:request.x+request.w/2, scale:1} : findSpot(id,m,pref);
      it.previous=null;
      if(!spot){it.overflow=true;it.rect=null;it.el.className='stg-item off';renderTray();return null;}
      it.overflow=false;it.rect=spot.rect;render(it,m);renderTray();
      if(old&&(Math.abs(old.x-spot.rect.x)>1||Math.abs(old.y-spot.rect.y)>1)&&it.el.animate)
        it.el.animate([{opacity:0,transform:'scale(.9)'},{opacity:1,transform:'scale(1)'}],{duration:250,easing:'ease-out'});
      return spot;}
    async function place(id,def,{count=1,status='on',from=null}={}){
      const token=epoch,m=await load(id,def);if(token!==epoch)return null;
      let it=items[id],fresh=!it||it.status==='off';
      if(!it){it=items[id]={el:document.createElement('div'),status:'off',count:0};layer.append(it.el);}
      if(fresh){it.el.className='stg-item loading';const wait=document.createElement('span');wait.className='stg-wait';wait.textContent=m.label+'…';it.el.replaceChildren(wait);}
      await m.ready;if(token!==epoch)return null;it.count=clamp(Number(count)||it.count||1,1,99);it.status=status;
      const pref=it.rect&&!fresh?it.rect.x+it.rect.w/2:from?.x??50,spot=layout(id,pref);
      if(!spot)return {icon:'📦',text:`${m.label} moved to the overflow tray`,why:'No clear counter spot; important areas stay visible'};
      if(fresh&&it.el.animate){
        // Animate inside the already-cleared destination; a hand-to-counter path could cross a face.
        it.el.animate([{transform:'scale(.6)',opacity:0},{transform:'scale(1)',opacity:1}],{duration:450,easing:'ease-out'});}
      return {icon:m.fallback?'⚠️':'📐',text:`${m.label}${it.count>1?' ×'+it.count:''} → ${status==='reject' && cfg.requestSlot ? 'request card' : surface().id}`,
        why:m.fallback?'Prepared placeholder: '+m.error:`${m.cm} cm at ${Math.round(spot.scale*100)}%; protected areas clear`};
    }
    async function remove(id,{to=null,why=''}={}){const it=items[id];if(!it||it.status==='off')return null;
      it.status='off';it.overflow=false;renderTray();const label=meta[id]?.label||id,rect=it.rect;it.rect=null;
      if(rect&&it.el.animate){
        const a=it.el.animate([{transform:'scale(1)',opacity:1},{transform:'scale(.6)',opacity:0}],{duration:400,easing:'ease-in'});
        await a.finished.catch(()=>{});
      }
      if(it.status==='off')it.el.className='stg-item off';
      scheduleReflow();return {icon:'📐',text:`${label} leaves ${to?'back to the speaker':'the counter'}`,why};}
    function reflow(){queued=false;const active=Object.entries(items).filter(([,it])=>it.status!=='off');
      active.forEach(([,it])=>{it.previous=it.rect;it.overflow=true;it.rect=null;it.el.className='stg-item off';});active.forEach(([id])=>layout(id,50));if(debugOn)showDebug(true);}
    function scheduleReflow(){if(!queued){queued=true;requestAnimationFrame(reflow);}}
    function showDebug(on){debugOn=on;debug.replaceChildren();if(!on)return;protectedAreas(null).forEach(p=>{const d=document.createElement('div');d.className='stg-zone '+(p.kind==='face'?'face':p.kind.startsWith('object:')?'obj':'zone');
      Object.assign(d.style,{left:p.x+'%',top:p.y+'%',width:p.w+'%',height:p.h+'%'});d.title=p.kind;debug.append(d);});const s=surface(),line=document.createElement('div');line.className='stg-surface';
      Object.assign(line.style,{left:s.x1+'%',width:s.x2-s.x1+'%',top:s.y+'%'});debug.append(line);}
    function reset(){epoch++;Object.values(items).forEach(it=>{it.el.getAnimations().forEach(a=>a.cancel());it.el.replaceChildren();it.el.className='stg-item off';it.status='off';it.rect=null;it.overflow=false;});renderTray();if(debugOn)showDebug(true);}
    // boss arena: everything on the counter physically slides away before the 1-vs-1 fight
    async function clear(){
      epoch++;
      const visible=Object.values(items).filter(it=>it.status!=='off');
      await Promise.all(visible.map(async it=>{
        const dir=(it.rect?.x??50)<50?-1:1;
        it.el.getAnimations().forEach(a=>a.cancel());
        if(!it.overflow && !matchMedia('(prefers-reduced-motion: reduce)').matches){
          const slide=it.el.animate([{transform:'none',opacity:1},{transform:`translateX(${dir*55}%) scale(.6)`,opacity:0}],{duration:450,easing:'ease-in',fill:'forwards'});
          await slide.finished.catch(()=>{});
          slide.cancel();
        }
        it.el.className='stg-item off';it.status='off';it.rect=null;it.overflow=false;
      }));
      renderTray();if(debugOn)showDebug(true);
    }
    if('ResizeObserver'in window)new ResizeObserver(scheduleReflow).observe(stage);window.addEventListener('resize',scheduleReflow);
    new MutationObserver(records=>{
      if(records.some(r=>r.target.closest?.('.dir-cast,.dir-you')||r.target.classList?.contains('dir-cast')))scheduleReflow();
    }).observe(stage,{subtree:true,attributes:true,attributeFilter:['class'],childList:true});
    return {place,remove,reset,clear,showDebug,items,toPct,preload:(id,def)=>load(id,def),reflow};
  }
  window.StageManager={create};
})();
