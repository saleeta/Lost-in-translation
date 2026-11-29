/* Rig: animates espresso-generated characters using their labeled parts.
   espresso puts every part in <g data-component-id> with a comment naming it ("eye", "eyebrow", "mouth", "hair"...).
   We find those parts and drive them with the Web Animations API.

   const ch = await Rig.mount(containerEl, 'assets/lab/neutral.svg');
   ch.react('wrong');  ch.talk(1200);  ch.say('Wie bitte?');  ch.swap('assets/lab/confused.svg');

   A Rive character can replace this later: anything with idle()/talk()/react()/say() works with the game. */
(function(){
  const HEAD  = /\b(hair|face|ears?|eyes?|eyebrows?|brows?|mouth|lips?|nose|nostrils?|cheeks?|headscarf|scarf|hat|cap|beard|mustache|glasses|chin|forehead|pupils?|iris|eyelids?|teeth|tongue)\b/i;
  const EYE   = /\b(eyes?|pupils?|iris|eyelids?)\b/i;
  const BROW  = /brow/i;
  const MOUTH = /\b(mouth|lips?|teeth|tongue)\b/i;
  const ARM   = /\b(arms?|forearms?|hands?|fingers?|thumbs?)\b/i;
  // expression features only: eyes/brows/mouth. Nose, cheeks etc. stay with the base body,
  // so composed faces never get a "pasted on" look from different line work.
  const FACE_DETAIL = /\b(eyes?|pupils?|iris|eyelids?|eyebrows?|brows?|mouth|lips?|teeth|tongue)\b/i;
  const svgCache = {};

  async function fetchSvg(url){
    if(!svgCache[url]) svgCache[url] = fetch(url, {cache:'no-cache'}).then(r=>{ if(!r.ok) throw new Error(url+' '+r.status); return r.text(); });
    return svgCache[url];
  }
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const TAGS = new Set('svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop text tspan title desc'.split(' '));
  const TEXT = new Set(['text','tspan','title','desc']);
  const GRADIENT = new Set(['linearGradient','radialGradient']);
  const NUMERIC = new Set('viewBox x y x1 x2 y1 y2 cx cy r rx ry fx fy fr dx dy width height offset opacity fill-opacity stroke-opacity stop-opacity stroke-width stroke-dasharray stroke-dashoffset stroke-miterlimit points font-size'.split(' '));
  const ENUMS = {
    'fill-rule': /^(?:nonzero|evenodd)$/,
    'stroke-linecap': /^(?:butt|round|square)$/,
    'stroke-linejoin': /^(?:miter|round|bevel)$/,
    'gradientUnits': /^(?:userSpaceOnUse|objectBoundingBox)$/,
    'spreadMethod': /^(?:pad|reflect|repeat)$/,
    'text-anchor': /^(?:start|middle|end)$/,
    'preserveAspectRatio': /^(?:none|x(?:Min|Mid|Max)Y(?:Min|Mid|Max)(?: (?:meet|slice))?)$/,
  };
  const ID = /^[a-zA-Z_][\w.-]{0,127}$/;
  const COLOR = /^(?:#[\da-f]{3,8}|[a-z]{1,24}|(?:rgba?|hsla?)\([\d.%\s+,\/-]+\))$/i;
  const PAINT = /^url\(\s*#([a-zA-Z_][\w.-]{0,127})\s*\)$/;
  const TRANSFORM = /^(?:\s*(?:matrix|translate|scale|rotate|skewX|skewY)\([\d.eE+,\s-]+\)\s*,?)+$/;

  function drawingAttribute(name, value, tag){
    if(NUMERIC.has(name)) return /^[\d.eE+,%\s-]+$/.test(value);
    if(name==='d') return /^[MmZzLlHhVvCcSsQqTtAa\d.,eE+\s-]+$/.test(value);
    if(name==='transform' || name==='gradientTransform') return value.length<=512 && TRANSFORM.test(value);
    if(name==='data-component-id') return tag==='g' && /^[\w.-]{1,128}$/.test(value);
    return Object.hasOwn(ENUMS, name) && ENUMS[name].test(value);
  }

  let uid = 0;
  function parse(raw){
    if(typeof raw!=='string' || /<!\s*(?:DOCTYPE|ENTITY)/i.test(raw)) throw new Error('Invalid SVG');
    const doc = new DOMParser().parseFromString(raw, 'image/svg+xml');
    const root = doc.documentElement;
    if(root.namespaceURI!==SVG_NS || root.localName!=='svg' || doc.getElementsByTagName('parsererror').length)
      throw new Error('Malformed SVG');

    // Create fresh nodes. Styles, foreign namespaces, events and external references are never imported.
    const prefix = 'rig-' + (++uid) + '-';
    const ids = new Map(), references = [];
    function copy(source, depth=0){
      if(depth > 48) throw new Error('SVG is nested too deeply');
      if(source.namespaceURI!==SVG_NS || !TAGS.has(source.localName)) return null;
      const tag = source.localName, target = document.createElementNS(SVG_NS, tag);
      const id = source.getAttribute('id');
      if(GRADIENT.has(tag) && id && ID.test(id) && !ids.has(id)){
        ids.set(id, prefix + ids.size);
        target.setAttribute('id', ids.get(id));
      }
      for(const attr of source.attributes){
        if(attr.namespaceURI) continue;
        const {name, value} = attr;
        if(source===root && (name==='width' || name==='height')) continue;
        if(name==='fill' || name==='stroke' || name==='stop-color'){
          if(COLOR.test(value)) target.setAttribute(name, value);
          else if(name!=='stop-color'){
            const match = PAINT.exec(value);
            if(match) references.push([target, name, match[1]]);
          }
        } else if(drawingAttribute(name, value, tag)) target.setAttribute(name, value);
      }
      if(target.hasAttribute('data-component-id')){
        const comment = doc.createTreeWalker(source, NodeFilter.SHOW_COMMENT).nextNode();
        if(comment) target.setAttribute('data-label', comment.nodeValue.trim().slice(0,160));
      }
      for(const child of source.childNodes){
        if(child.nodeType===Node.ELEMENT_NODE){
          const safe = copy(child, depth+1);
          if(safe) target.append(safe);
        } else if(child.nodeType===Node.TEXT_NODE && TEXT.has(tag)){
          target.append(document.createTextNode(child.textContent));
        }
      }
      return target;
    }
    const svg = copy(root);
    for(const [node, name, id] of references){
      if(ids.has(id)) node.setAttribute(name, 'url(#' + ids.get(id) + ')');
    }
    return svg;
  }

  // wrap a part's children so a feature animation (blink, frown) can stack on top of the head animation
  function inner(g){
    if(g._inner) return g._inner;
    const w = document.createElementNS('http://www.w3.org/2000/svg','g');
    while(g.firstChild) w.appendChild(g.firstChild);
    g.appendChild(w);
    w.style.transformBox = 'fill-box'; w.style.transformOrigin = 'center';
    return g._inner = w;
  }
  function union(els){
    let x1=Infinity,y1=Infinity,x2=-Infinity,y2=-Infinity;
    els.forEach(e=>{ try{ const b=e.getBBox(); if(!b.width&&!b.height) return; x1=Math.min(x1,b.x); y1=Math.min(y1,b.y); x2=Math.max(x2,b.x+b.width); y2=Math.max(y2,b.y+b.height);}catch(_){} });
    return isFinite(x1) ? {x:x1,y:y1,w:x2-x1,h:y2-y1,cx:(x1+x2)/2} : null;
  }

  /* ---------- underlay: espresso leaves hairline gaps between shapes. On a plain background you never see them,
     over a busy scene the background shows through. We copy every shape into a solid layer underneath,
     expanded by a few units, so the character is fully opaque. The head copy moves with the head. ---------- */
  function addUnderlay(svg, width=4){
    const comps = [...svg.querySelectorAll('g[data-component-id]')]; if(!comps.length) return;
    const parent = comps[0].parentNode;
    const tones = comps.flatMap(c=>[...c.querySelectorAll('[fill]')].map(n=>n.getAttribute('fill')))
      .filter(f=>/^#[0-9a-f]{6}$/i.test(f) && f.toLowerCase()!=='#000000').map(hex2hsl).sort((a,b)=>a[2]-b[2]);
    const t = tones[Math.floor(tones.length*.15)] || [0,0,.2];
    const color = hsl2hex(t[0], t[1], Math.min(t[2], .3));   // a dark tone taken from the drawing itself
    const mk = kind => { const g = document.createElementNS('http://www.w3.org/2000/svg','g');
      g.setAttribute('data-underlay', kind); g.setAttribute('fill', color); g.setAttribute('stroke', color);
      g.setAttribute('stroke-width', width); g.setAttribute('stroke-linejoin', 'round'); return g; };
    const head = mk('head'), body = mk('body');
    comps.forEach(c=>{
      if(c.closest('[data-expression-layer]')) return;
      const into = HEAD.test(c.dataset.label||'') ? head : body;
      c.querySelectorAll('path,polygon,rect,circle,ellipse').forEach(p=>{
        const q = p.cloneNode(false); q.removeAttribute('fill'); q.removeAttribute('stroke'); q.removeAttribute('id');
        q.setAttribute('fill-rule','nonzero'); into.append(q);
      });
    });
    parent.insertBefore(head, parent.firstChild);
    parent.insertBefore(body, head);
  }

  function buildRig(svg){
    const parts = [...svg.querySelectorAll('g[data-label]')];
    const by = re => parts.filter(g=>re.test(g.dataset.label));
    const head = by(HEAD), face = by(/\bface\b/i);
    const headUnder = svg.querySelector('g[data-underlay=head]');
    if(headUnder) head.push(headUnder);
    const box = union(face.length ? face : head);
    const r = {head, eyes:[], brows:[], mouth:[], arms:by(ARM), ok: !!box && head.length>0};
    if(r.ok){
      const px = box.cx, py = face.length ? box.y+box.h : box.y+box.h*.9;   // pivot at the chin/neck
      head.forEach(g=>{ g.style.transformBox='view-box'; g.style.transformOrigin=`${px}px ${py}px`; });
      r.eyes  = by(EYE).map(inner);
      r.mouth = by(MOUTH).map(inner);
      r.brows = by(BROW).map(g=>{ const i=inner(g); const b=union([g]); i._side = b && b.cx < px ? -1 : 1; return i; });
      r.arms.forEach(g=>{ g.style.transformBox='fill-box'; g.style.transformOrigin='50% 100%'; });
    }
    r.counts = {head:head.length, eyes:r.eyes.length, brows:r.brows.length, mouth:r.mouth.length, arms:r.arms.length};
    return r;
  }

  const A = (els, frames, opt) => els.forEach(e=>e.animate(frames, Object.assign({duration:700, easing:'ease-in-out'}, opt)));

  // Keep the neutral body, hair, clothing, and face silhouette in every state.
  // Espresso's alternate drawings contribute facial details only, so a smile
  // cannot also change the apron, anatomy, or character silhouette.
  function composeFace(base, expression, requireAlignment=false){
    const details = [...expression.querySelectorAll('g[data-label]')].filter(g=>FACE_DETAIL.test(g.dataset.label||''));
    if(!details.length) return base;
    const aligned = expression.querySelector('g[data-face-alignment]');
    if(requireAlignment && !aligned) return base;
    base.querySelectorAll('g[data-label]').forEach(g=>{ if(FACE_DETAIL.test(g.dataset.label||'')) g.remove(); });
    const layer = document.createElementNS('http://www.w3.org/2000/svg','g');
    layer.setAttribute('data-expression-layer','');
    if(aligned) layer.setAttribute('transform',aligned.getAttribute('transform'));
    details.forEach(g=>layer.append(g.cloneNode(true)));
    base.append(layer);
    return base;
  }

  async function mount(container, url, opts={}){
    container.classList.add('rig');
    const body = document.createElement('div'); body.className='rig-body';
    const breathe = document.createElement('div'); breathe.className='rig-breathe';
    body.append(breathe); container.append(body);
    const bubble = document.createElement('div'); bubble.className='rig-bubble'; container.append(bubble);
    let rig = null, blinkT = null, talkAnims = [], fightAnims = [], bubbleT = null;
    const neutralUrl = url;
    let neutralFrame;

    async function load(u, fade, full){
      let svg = parse(await fetchSvg(u));
      if(opts.modularFace && u!==neutralUrl && !full){
        if(opts.transform) await opts.transform(svg);
        const base = parse(await fetchSvg(neutralUrl));
        svg = composeFace(base, svg, !!opts.neutralFeatures);
      } else if(u===neutralUrl && opts.neutralFeatures){
        const features = parse(await fetchSvg(opts.neutralFeatures));
        if(opts.transform) await opts.transform(features);
        svg = composeFace(svg, features, true);
      } else if(opts.transform && !(opts.standing && full)) await opts.transform(svg);
      if(opts.underlay !== false) addUnderlay(svg);
      // every drawing is stacked absolutely; the newest fades in ON TOP of the fully opaque previous one
      // (never see-through), then ALL older drawings are removed, even if swaps overlapped
      const olds = [...breathe.children].filter(n=>n.tagName.toLowerCase()==='svg');
      svg.style.position='absolute'; svg.style.inset='0';
      breathe.append(svg);
      if(opts.standing){
        const b = full || !neutralFrame ? svg.getBBox() : neutralFrame;
        if(b.width > 0 && b.height > 0){
          svg.setAttribute('viewBox',`${b.x-6} ${b.y-6} ${b.width+12} ${b.height+12}`);
          svg.setAttribute('preserveAspectRatio','xMidYMax meet');
          if(!full) neutralFrame = b;
        }
      }
      let transition;
      if(olds.length && fade){
        const duration = matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : typeof fade==='number' ? fade : 160;
        const animation = svg.animate([{opacity:0},{opacity:1}],{duration});
        transition = animation.finished.catch(()=>{}).then(()=>olds.forEach(o=>o.remove()));
        if(typeof fade==='number') olds.forEach(o=>o.animate([{opacity:1},{opacity:0}],{duration,fill:'forwards'}));
      } else olds.forEach(o=>o.remove());
      await new Promise(r=>requestAnimationFrame(r));
      rig = buildRig(svg);
      api.url = u; api.rig = rig;
      if(typeof fade==='number') await transition;
      return rig;
    }
    function blinkLoop(){
      clearTimeout(blinkT);
      blinkT = setTimeout(()=>{ api.blink(); blinkLoop(); }, 2200 + Math.random()*3000);
    }
    const api = {
      el: container, url, rig: null,
      async swap(u, fade=true, full=false){ if(u===api.url) return; await load(u, fade, full); },
      blink(){ if(rig?.eyes.length) A(rig.eyes, [{transform:'scaleY(1)'},{transform:'scaleY(.08)'},{transform:'scaleY(1)'}], {duration:170}); },
      nod(){
        if(rig?.ok) A(rig.head, [{transform:'none'},{transform:'translateY(9px) rotate(-2deg)'},{transform:'none'},{transform:'translateY(7px) rotate(-1deg)'},{transform:'none'}], {duration:800});
        else api.bounce();
      },
      shake(){
        if(rig?.ok) A(rig.head, [{transform:'none'},{transform:'rotate(-4deg)'},{transform:'rotate(3.5deg)'},{transform:'rotate(-2.5deg)'},{transform:'rotate(1.5deg)'},{transform:'none'}], {duration:750});
        else body.animate([{transform:'none'},{transform:'translateX(-12px)'},{transform:'translateX(10px)'},{transform:'translateX(-6px)'},{transform:'none'}],{duration:500});
      },
      frown(){
        if(!rig) return;
        rig.brows.forEach(b=>b.animate([{transform:'none'},{transform:`translateY(4px) rotate(${-b._side*14}deg)`,offset:.2},{transform:`translateY(4px) rotate(${-b._side*14}deg)`,offset:.8},{transform:'none'}],{duration:1600}));
        A(rig.mouth, [{transform:'none'},{transform:'scale(.8,.45)',offset:.2},{transform:'scale(.8,.45)',offset:.8},{transform:'none'}], {duration:1600});
      },
      happy(){
        if(rig){
          A(rig.brows, [{transform:'none'},{transform:'translateY(-7px)',offset:.2},{transform:'translateY(-7px)',offset:.8},{transform:'none'}], {duration:1400});
          A(rig.mouth, [{transform:'none'},{transform:'scale(1.25,1.5)',offset:.2},{transform:'scale(1.25,1.5)',offset:.8},{transform:'none'}], {duration:1400});
        }
        api.bounce();
      },
      surprised(){
        if(rig){
          A(rig.brows, [{transform:'none'},{transform:'translateY(-12px)',offset:.15},{transform:'translateY(-12px)',offset:.8},{transform:'none'}], {duration:1500});
          A(rig.eyes, [{transform:'none'},{transform:'scale(1.3)',offset:.15},{transform:'scale(1.3)',offset:.8},{transform:'none'}], {duration:1500});
          A(rig.mouth, [{transform:'none'},{transform:'scale(1.1,2.1)',offset:.15},{transform:'scale(1.1,2.1)',offset:.8},{transform:'none'}], {duration:1500});
        }
        body.animate([{transform:'none'},{transform:'translateY(-14px) scale(1.02)',offset:.15},{transform:'none'}],{duration:600});
      },
      sad(){
        if(rig?.ok){
          rig.brows.forEach(b=>b.animate([{transform:'none'},{transform:`rotate(${b._side*12}deg)`,offset:.25},{transform:`rotate(${b._side*12}deg)`,offset:.8},{transform:'none'}],{duration:1800}));
          A(rig.mouth, [{transform:'none'},{transform:'scale(.85,.55)',offset:.25},{transform:'scale(.85,.55)',offset:.8},{transform:'none'}], {duration:1800});
          A(rig.head, [{transform:'none'},{transform:'translateY(8px) rotate(4deg)',offset:.25},{transform:'translateY(8px) rotate(4deg)',offset:.8},{transform:'none'}], {duration:1800});
        }
        body.animate([{transform:'none',filter:'none'},{transform:'translateY(6px)',filter:'saturate(.5)',offset:.25},{transform:'translateY(6px)',filter:'saturate(.5)',offset:.8},{transform:'none',filter:'none'}],{duration:1800});
      },
      wave(){
        if(rig?.arms.length) A(rig.arms, [{transform:'none'},{transform:'rotate(-10deg)'},{transform:'rotate(8deg)'},{transform:'rotate(-8deg)'},{transform:'rotate(6deg)'},{transform:'none'}], {duration:1100});
        else api.bounce();
      },
      bounce(){ body.animate([{transform:'none'},{transform:'translateY(-18px)'},{transform:'none'},{transform:'translateY(-7px)'},{transform:'none'}],{duration:650,easing:'ease-out'}); },
      talk(ms=1500){
        api.stopTalk();
        if(rig?.mouth.length) talkAnims = rig.mouth.map(m=>m.animate([{transform:'scaleY(1)'},{transform:'scaleY(1.7)'},{transform:'scaleY(.7)'},{transform:'scaleY(1.4)'},{transform:'scaleY(1)'}],{duration:420,iterations:Infinity}));
        if(rig?.ok) talkAnims.push(...rig.head.map(h=>h.animate([{transform:'none'},{transform:'rotate(1.5deg)'},{transform:'rotate(-1deg)'},{transform:'none'}],{duration:1300,iterations:Infinity})));
        else if(!rig?.ok) talkAnims.push(body.animate([{transform:'translateY(0)'},{transform:'translateY(-4px)'},{transform:'translateY(0)'}],{duration:420,iterations:Infinity}));   // sprite mode: talking bounce
        if(ms) setTimeout(api.stopTalk, ms);
      },
      stopTalk(){ talkAnims.forEach(a=>a.cancel()); talkAnims = []; },
      // street-fighter idle for the boss form: rock foot to foot, fists up and ready
      fightIdle(){
        api.stopFightIdle();
        fightAnims.push(body.animate([{transform:'translateX(-2.6%) rotate(-1.2deg)'},{transform:'translateX(2.6%) rotate(1.2deg)'}],{duration:900,direction:'alternate',iterations:Infinity,easing:'ease-in-out'}));
        if(rig?.arms.length) rig.arms.forEach((a,i)=>fightAnims.push(a.animate([{transform:'none'},{transform:`rotate(${i%2 ? -26 : 26}deg)`,offset:.3},{transform:`rotate(${i%2 ? -20 : 20}deg)`,offset:.7},{transform:'none'}],{duration:1600,iterations:Infinity})));
      },
      stopFightIdle(){ fightAnims.forEach(a=>a.cancel()); fightAnims = []; },
      say(text, kind='', ms=2200){
        bubble.textContent = text; bubble.className = 'rig-bubble show ' + kind;
        clearTimeout(bubbleT); bubbleT = setTimeout(()=>bubble.className='rig-bubble', ms);
      },
      hush(){ clearTimeout(bubbleT); bubble.className = 'rig-bubble'; },
      // the two reactions the game uses
      react(kind){
        if(kind==='correct'){ api.nod(); api.happy(); }
        else if(kind==='wrong'){ api.shake(); api.frown(); }
        else if(api[kind]) api[kind]();
      },
      destroy(){ clearTimeout(blinkT); api.stopTalk(); container.replaceChildren(); },
    };
    await load(url);
    if(opts.blink !== false) blinkLoop();
    return api;
  }

  /* ---------- palette lock: keep a character's colors identical across expression drawings ---------- */
  const SKIP_LOCK = /\b(mouth|lips?|teeth|tongue|eyes?|pupils?|iris|eyelids?|brows?|eyebrows?)\b/i;
  const hex2hsl = h=>{ let r=parseInt(h.slice(1,3),16)/255,g=parseInt(h.slice(3,5),16)/255,b=parseInt(h.slice(5,7),16)/255;
    const mx=Math.max(r,g,b),mn=Math.min(r,g,b),l=(mx+mn)/2; let s=0,hh=0;
    if(mx!==mn){ const d=mx-mn; s=l>.5?d/(2-mx-mn):d/(mx+mn); hh = mx===r?(g-b)/d+(g<b?6:0) : mx===g?(b-r)/d+2 : (r-g)/d+4; hh/=6; }
    return [hh,s,l]; };
  const hsl2hex = (h,s,l)=>{ const f=n=>{ const k=(n+h*12)%12, a=s*Math.min(l,1-l); const c=l-a*Math.max(-1,Math.min(k-3,9-k,1)); return Math.round(c*255).toString(16).padStart(2,'0'); }; return '#'+f(0)+f(8)+f(4); };
  const baseLabel = l => l.toLowerCase().replace(/\b(left|right|upper|lower|front|back)\b/g,'').trim();
  function fills(g){ return [...g.querySelectorAll('[fill]')].map(n=>n.getAttribute('fill')).filter(f=>/^#[0-9a-f]{6}$/i.test(f)); }
  // label -> {h,s,l} of the lightest main tone in the reference drawing
  // only single-tone parts are safe to lock (multi-color parts like an apron would get flattened)
  const LOCK_DEFAULT = /^(hair|beard|mustache)$/i;
  function palette(svg, only=LOCK_DEFAULT){
    const out = {};
    svg.querySelectorAll('g[data-label]').forEach(g=>{
      const k = baseLabel(g.dataset.label); if(SKIP_LOCK.test(k) || !only.test(k)) return;
      const fs = fills(g).filter(f=>f.toLowerCase()!=='#000000'); if(!fs.length) return;
      (out[k] = out[k] || []).push(...fs.map(hex2hsl));
    });
    Object.keys(out).forEach(k=>{ const a=out[k].sort((x,y)=>y[2]-x[2]); out[k] = a[Math.floor(a.length/2)]; });
    return out;
  }
  function lockPalette(svg, ref){
    // gather every node per label across ALL groups, so the label's own median tone is measured the same way as the reference
    const byLabel = {};
    svg.querySelectorAll('g[data-label]').forEach(g=>{
      const k = baseLabel(g.dataset.label); if(!ref[k]) return;
      g.querySelectorAll('[fill]').forEach(n=>{ const f=n.getAttribute('fill'); if(/^#[0-9a-f]{6}$/i.test(f) && f.toLowerCase()!=='#000000') (byLabel[k]=byLabel[k]||[]).push(n); });
    });
    Object.entries(byLabel).forEach(([k,nodes])=>{
      const target = ref[k];
      const hs = nodes.map(n=>hex2hsl(n.getAttribute('fill')));
      const own = [...hs].sort((x,y)=>y[2]-x[2])[Math.floor(hs.length/2)];
      nodes.forEach((n,i)=>{ const dl = hs[i][2]-own[2]; n.setAttribute('fill', hsl2hex(target[0], target[1], Math.max(0,Math.min(1,target[2]+dl)))); });
    });
  }
  /* ---------- face alignment: scale/shift a drawing so its face sits exactly where the reference face is ---------- */
  function measureFace(svg){
    const tmp = document.createElement('div');
    tmp.style.cssText = 'position:absolute;left:-9999px;top:0;width:1024px;height:688px;visibility:hidden';
    document.body.append(tmp); tmp.append(svg);
    // anchors, most reliable first: ear-to-ear span (the "face" part sometimes includes the neck), eye span, face width
    const parts = [...svg.querySelectorAll('g[data-label]')];
    const pick = re => parts.filter(g=>re.test(g.dataset.label));
    const anchors = {};
    const ears = pick(/\bears?\b/i), eyes = pick(/\beyes?\b/i), face = pick(/\bface\b/i);
    const a = (name, els, min) => { if(els.length >= min){ const b = union(els); if(b && b.w > 20) anchors[name] = {cx:b.cx, cy:b.y+b.h/2, w:b.w}; } };
    a('ear', ears, 2); a('eye', eyes, 2); a('face', face, 1);
    svg.remove(); tmp.remove();
    return anchors;
  }
  function alignFace(svg, ref, standing=false){
    if(!ref) return;
    const mine = measureFace(svg);
    const anchors = standing ? ['face','ear','eye'] : ['ear','eye','face'];
    const k = anchors.find(k=>ref[k] && mine[k]); if(!k) return;
    const R = ref[k], M = mine[k], s = R.w / M.w;
    if(s < (standing ? .07 : .5) || s > (standing ? 4 : 2)) return;
    if(!standing && Math.abs(s-1)<.02 && Math.abs(M.cx-R.cx)<4 && Math.abs(M.cy-R.cy)<4) return;
    const g = document.createElementNS('http://www.w3.org/2000/svg','g');
    while(svg.firstChild) g.appendChild(svg.firstChild);
    g.setAttribute('data-face-alignment','');
    g.setAttribute('transform', `translate(${R.cx - M.cx*s} ${R.cy - M.cy*s}) scale(${s})`);
    svg.appendChild(g);
  }
  async function faceFrom(url){ return measureFace(parse(await fetchSvg(url))); }
  // everything a character needs to look identical across its expression set
  async function consistency(neutralUrl, standing=false){
    const [ref, face] = await Promise.all([paletteFrom(neutralUrl), faceFrom(neutralUrl)]);
    return svg => { lockPalette(svg, ref); alignFace(svg, face, standing); };
  }

  async function paletteFrom(url, only){ return palette(parse(await fetchSvg(url)), only); }

  window.Rig = { mount, fetchSvg, parse, palette, lockPalette, paletteFrom, alignFace, faceFrom, consistency, addUnderlay, composeFace };
})();
