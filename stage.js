/* Stage Manager: decides WHERE every object goes, HOW BIG it is, and HOW it moves.
   The Director decides *what* happens ("4 Brötchen enter, handed over by Frau Krüger");
   the Stage Manager turns that into a placement that never covers faces, speech bubbles or other objects.

   - Real-world sizing: every object has a size in cm. Characters' faces (~18 cm) are the ruler,
     so a 12 cm bread roll is always in proportion to the person selling it.
   - Tight crop: espresso draws objects with lots of empty canvas, so each drawing is cropped to its content first.
   - Surfaces: objects rest ON something (a counter top), never float.
   - Protected areas: faces (measured live from the characters), speech-bubble zones and other objects.
     Every free spot along the surface is scored; the cheapest wins. If nothing fits, the object shrinks a little
     (up to 30%) before it is allowed to touch anything.
   - Motion: objects come from whoever hands them over and go back to them (declined) or fade (sold out).
     Re-placements slide; nothing ever pops. */
(function(){
  const wait = ms => new Promise(r=>setTimeout(r, ms));
  const area = r => Math.max(0,r.w)*Math.max(0,r.h);
  const overlap = (a,b) => area({w:Math.min(a.x+a.w,b.x+b.w)-Math.max(a.x,b.x), h:Math.min(a.y+a.h,b.y+b.h)-Math.max(a.y,b.y)});

  function create(stage, cfg){
    const layer = document.createElement('div'); layer.className='stg-layer'; stage.append(layer);
    const debug = document.createElement('div'); debug.className='stg-debug'; stage.append(debug);
    const items = {};     // id -> {el, rect, count, status, meta}
    const meta = {};      // id -> {label, svg, cm, aspect, raw}
    const S = () => stage.getBoundingClientRect();
    const toPct = (r, s=S()) => ({x:(r.left-s.left)/s.width*100, y:(r.top-s.top)/s.height*100, w:r.width/s.width*100, h:r.height/s.height*100});

    /* ---------- assets: load + crop to content ---------- */
    async function load(id, def){
      if(meta[id]) return meta[id];
      const m = meta[id] = {label:def.label||id, cm:def.cm||20, ready:null};
      m.ready = (async ()=>{
        let raw;
        if(def.svg) raw = await Rig.fetchSvg(def.svg);
        else {   // a brand-new object the director discovered: draw it live with espresso
          const r = await fetch('/api/draw',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({prompt:def.prompt})});
          const d = await r.json(); if(d.error) throw new Error(d.error); raw = d.svg;
        }
        const svg = Rig.parse(raw); Rig.addUnderlay(svg, 3);
        const tmp = document.createElement('div'); tmp.style.cssText='position:absolute;left:-9999px;top:0;width:1024px;height:1024px;visibility:hidden';
        document.body.append(tmp); tmp.append(svg);
        let b; try{ b = svg.getBBox(); }catch(e){ b = null; }
        svg.remove(); tmp.remove();
        if(b && b.width > 4 && b.height > 4){
          const p = Math.max(b.width,b.height)*.04;
          svg.setAttribute('viewBox', `${b.x-p} ${b.y-p} ${b.width+2*p} ${b.height+2*p}`);
          m.aspect = (b.width+2*p)/(b.height+2*p);
        } else m.aspect = 1024/688;
        m.svg = svg;
        return m;
      })();
      return m;
    }

    /* ---------- geometry ---------- */
    // the surface objects rest on; may be measured live from the backdrop drawing
    function surface(){ const list = typeof cfg.surfaces==='function' ? cfg.surfaces() : cfg.surfaces; return list[0]; }
    function ruler(){
      // stage-% width of 1 cm, measured from the people on stage (ear to ear ≈ 15 cm)
      const faces = (cfg.faces?.() || []).filter(f=>f.cmW);
      const w = faces.length ? faces.reduce((a,f)=>a+f.cmW,0)/faces.length : 9;
      return w / 15 * (cfg.objectScale ?? .75);   // slightly smaller than life, as in picture books, so counters don't overflow
    }
    function footprint(m, count, scale=1){
      const s = S();
      const one = m.cm * ruler() * scale;                      // width of one item, % of stage width
      const n = Math.min(count||1, 3);                          // draw up to 3 copies, a badge shows the rest
      const w = one * (1 + .55*(n-1));
      const h = one * (s.width/s.height) / m.aspect;            // height in % of stage height
      return {w, h, one, n};
    }
    function protectedAreas(exceptId){
      const out = [];
      (cfg.faces?.()||[]).forEach(f=>out.push({...f, kind:'face', cost:60}));
      (cfg.zones||[]).forEach(z=>out.push({x:z.rect[0],y:z.rect[1],w:z.rect[2],h:z.rect[3], kind:z.id, cost:z.cost||40}));
      Object.entries(items).forEach(([id,it])=>{ if(id!==exceptId && it.status!=='off') out.push({...it.rect, kind:'object:'+id, cost:12}); });
      return out;
    }
    function findSpot(id, m, count, prefX){
      const surf = surface();
      let best = null;
      for(const scale of [1, .9, .8, .7, .6, .5]){
        const fp = footprint(m, count, scale);
        for(let x = surf.x1 + fp.w/2; x <= surf.x2 - fp.w/2; x += .5){
          const r = {x:x-fp.w/2, y:surf.y-fp.h, w:fp.w, h:fp.h};
          let cost = 0, hits = [];
          for(const p of protectedAreas(id)){ const o = overlap(r,p); if(o>0){ cost += o*p.cost; hits.push(p.kind); } }
          cost += Math.abs(x-prefX)*.08 + (1-scale)*30;
          if(!best || cost < best.cost) best = {rect:r, cost, hits, scale, fp, x};
        }
        if(best && !best.hits.length) break;    // clean spot at this size: stop shrinking
      }
      return best;
    }

    /* ---------- rendering ---------- */
    function render(it, m){
      const fp = it.fp;
      it.el.replaceChildren();
      for(let i=0;i<fp.n;i++){
        const c = m.svg.cloneNode(true);
        c.style.cssText = `position:absolute;bottom:0;left:${(i*.55*fp.one)/fp.w*100}%;width:${fp.one/fp.w*100}%;height:auto`;
        it.el.append(c);
      }
      const badge = document.createElement('span'); badge.className='stg-badge';
      badge.textContent = it.status==='offer' ? '?' : (it.count>1 ? '×'+it.count : '');
      it.el.append(badge);
      Object.assign(it.el.style, {left:it.rect.x+'%', top:it.rect.y+'%', width:it.rect.w+'%', height:it.rect.h+'%'});
      it.el.className = 'stg-item ' + it.status;
    }

    /* ---------- public actions (each returns a log entry explaining the decision) ---------- */
    async function place(id, def, {count=1, status='on', from=null}={}){
      const m = await load(id, def);
      let it = items[id];
      const isNew = !it || it.status==='off';
      if(!it){ it = items[id] = {el:document.createElement('div'), count:0, status:'off'}; layer.append(it.el); }
      if(isNew){
        it.el.className='stg-item loading';
        const wait = document.createElement('span'); wait.className = 'stg-wait'; wait.textContent = m.label + '…';   // label may come from user text: text only
        it.el.replaceChildren(wait);
        const fp0 = footprint({cm:m.cm, aspect:1}, count);
        const surf = surface();
        Object.assign(it.el.style,{left:(from?.x ?? 50)-fp0.w/2+'%', top:surf.y-fp0.h+'%', width:fp0.w+'%', height:fp0.h+'%'});
      }
      try{ await m.ready; } catch(e){ it.el.remove(); delete items[id]; return {icon:'⚠️', text:`${m.label}: couldn't be drawn`, why:e.message}; }
      it.count = count || it.count || 1; it.status = status;
      const prefX = it.rect && !isNew ? it.rect.x + it.rect.w/2 : (from?.x ?? 50);
      const spot = findSpot(id, m, it.count, prefX);
      const prev = it.rect && !isNew ? {...it.rect} : null;
      it.rect = spot.rect; it.fp = spot.fp;
      render(it, m);
      if(isNew && from){
        // glide in from the giver's hands
        const dx = (from.x - (spot.rect.x+spot.rect.w/2)) / 100 * S().width, dy = (from.y - spot.rect.y) / 100 * S().height;
        it.el.animate([{transform:`translate(${dx}px,${dy}px) scale(.35)`, opacity:0},{transform:'translate(0,0) scale(1)', opacity:1}], {duration:650, easing:'cubic-bezier(.3,.9,.3,1.15)'});
      } else if(isNew){
        it.el.animate([{transform:'translateY(20%) scale(.6)', opacity:0},{transform:'none', opacity:1}], {duration:450, easing:'ease-out'});
      }
      const where = `${Math.round(spot.x)}% across the ${surface().id}`;
      const size = `${m.cm} cm${spot.scale<1?` (shrunk to ${Math.round(spot.scale*100)}% to fit)`:''}`;
      const avoided = protectedAreas(id).filter(p=>p.kind==='face'||p.kind.startsWith('object')).length;
      return {icon:'📐', text:`${m.label}${it.count>1?' ×'+it.count:''} → ${where}, ${size}`,
              why: spot.hits.length ? `touches ${[...new Set(spot.hits)].join(', ')}: no clean spot left` : (prev ? 'resized in place' : `clear of ${avoided} faces/objects${from?', handed over':''}`)};
    }
    async function remove(id, {to=null, why=''}={}){
      const it = items[id]; if(!it || it.status==='off') return null;
      it.status = 'off';
      const label = meta[id]?.label || id;
      let anim;
      if(to){
        const dx = (to.x - (it.rect.x+it.rect.w/2)) / 100 * S().width, dy = (to.y - it.rect.y) / 100 * S().height;
        anim = it.el.animate([{transform:'none', opacity:1},{transform:`translate(${dx}px,${dy}px) scale(.3)`, opacity:0}], {duration:600, easing:'ease-in', fill:'forwards'});
      } else {
        anim = it.el.animate([{transform:'none', opacity:1, filter:'none'},{transform:'translateY(15%) scale(.7)', opacity:0, filter:'grayscale(1)'}], {duration:500, easing:'ease-in', fill:'forwards'});
      }
      anim.onfinish = ()=>{ if(it.status==='off'){ it.el.replaceChildren(); it.el.className='stg-item off'; anim.cancel(); } };
      return {icon:'📐', text:`${label} leaves ${to?'back to whoever offered it':'(fades out)'}`, why};
    }
    function showDebug(on){
      debug.replaceChildren(); if(!on) return;
      protectedAreas(null).forEach(p=>{ const d=document.createElement('div'); d.className='stg-zone '+(p.kind==='face'?'face':p.kind.startsWith('object')?'obj':'zone');
        Object.assign(d.style,{left:p.x+'%',top:p.y+'%',width:p.w+'%',height:p.h+'%'}); d.title=p.kind; debug.append(d); });
      const s = surface(); const l=document.createElement('div'); l.className='stg-surface'; Object.assign(l.style,{left:s.x1+'%',width:(s.x2-s.x1)+'%',top:s.y+'%'}); debug.append(l);
    }
    function reset(){ Object.values(items).forEach(it=>{ it.el.getAnimations().forEach(a=>a.cancel()); it.el.replaceChildren(); it.el.className='stg-item off'; it.status='off'; it.rect=null; }); }

    return {place, remove, reset, showDebug, items, toPct, preload: (id,def)=>load(id,def)};
  }

  window.StageManager = { create };
})();
