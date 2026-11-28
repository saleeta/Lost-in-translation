/* Shared "no" bubble: something the place would never have pops up as a tiny picture in a speech bubble with a red ✕.
   The picture comes from prepared art if we have it, otherwise espresso draws it live (from the English description
   the understanding agent produced, e.g. "Bär" → "a bear"). Used by the lesson flow and by live talk. */
(function(){
  async function show(item, english, emoji){
    const stage = document.getElementById('stage'); if(!stage || !item) return;
    const b = document.createElement('div'); b.className = 'reject-bubble';
    const pic = document.createElement('div'); pic.className = 'rb-pic' + (emoji ? ' emoji' : ''); pic.textContent = emoji || '…';   // instant: emoji now, drawing when espresso is done
    const x = document.createElement('span'); x.className = 'rb-x'; x.textContent = '✕';
    const cap = document.createElement('small'); cap.textContent = item;
    b.append(pic, x, cap); stage.append(b);
    setTimeout(()=>b.classList.add('show'), 20);
    let closed = false; const close = ()=>{ if(closed) return; closed = true; b.classList.remove('show'); setTimeout(()=>b.remove(), 400); };
    const cap25 = setTimeout(close, emoji ? 8000 : 25000);   // with an emoji there is something to see at once; a brand-new drawing takes ~15 s
    try {
      const IA = window.Agents?.ImageAgent;
      const def = IA ? await IA.resolve(IA.def(item, 10, english)) : null;
      let svgText = null;
      if(def?.svg) svgText = await fetch(def.svg).then(r=>r.ok ? r.text() : null);
      else if(def?.prompt){ const d = await fetch('/api/draw', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({prompt: def.prompt})}).then(r=>r.json()); svgText = d.svg; }
      if(svgText && window.Rig){ const svg = Rig.parse(svgText); svg.setAttribute('preserveAspectRatio','xMidYMid meet'); pic.classList.remove('emoji'); pic.replaceChildren(svg); }
      else if(!emoji) pic.textContent = '?';
    } catch(e){ if(!emoji) pic.textContent = '?'; }
    clearTimeout(cap25); setTimeout(close, 3000);
  }
  window.RejectBubble = { show };
})();
