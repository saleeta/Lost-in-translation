/* Inspect a finished turn without changing the pacing of the scene. */
(function(){
  const log = document.getElementById('chatlog');
  const detail = document.getElementById('dialogueDetail');
  if(!log || !detail) return;

  const cache = new Map();
  let active = null, pinned = false, timer;
  const rowFor = target => target.closest('.chat-line[data-pending="false"]:not([data-hidden])');
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    node.className = className;
    node.textContent = text;
    return node;
  };

  function translate(text, learner){
    const speaker = learner ? 'learner' : 'character';
    const key = speaker + '|' + text;
    if(!cache.has(key)){
      if(cache.size >= 80) cache.delete(cache.keys().next().value);
      const request = fetch('/api/translate', {
        method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({text, speaker}),
        signal:AbortSignal.timeout(8000),
      }).then(async response=>{
        const data = await response.json();
        if(!response.ok || !data.english) throw new Error('Translation unavailable');
        return data;
      }).catch(error=>{ if(cache.get(key)===request) cache.delete(key); throw error; });
      cache.set(key, request);
    }
    return cache.get(key);
  }

  function close(){
    clearTimeout(timer);
    active?.querySelector('.line-inspect')?.setAttribute('aria-expanded','false');
    active = null;
    pinned = false;
    detail.hidden = true;
  }

  async function open(line, pin=false){
    clearTimeout(timer);
    if(!line?.isConnected || (pinned && !pin)) return;
    active?.querySelector('.line-inspect')?.setAttribute('aria-expanded','false');
    active = line;
    pinned = pin;
    line.querySelector('.line-inspect')?.setAttribute('aria-expanded','true');
    detail.hidden = false;
    detail.replaceChildren();
    detail.dataset.severity = line.dataset.severity || '';
    const text = line.querySelector('.line-words')?.textContent.trim();
    if(text?.length > 90 && line.dataset.who!=='narrator') detail.append(el('p','detail-original',text));
    const englishLine = el('p','detail-english',line.dataset.english || 'Loading English…');
    detail.append(englishLine);
    const correction = el('p','detail-correction',line.dataset.correction || '');
    correction.hidden = !correction.textContent;
    correction.lang = 'de';
    detail.append(correction);
    if(line.dataset.english) return;

    if(!text){ englishLine.textContent = 'English is unavailable for this line.'; return; }
    try {
      const translated = await translate(text, line.dataset.who==='you');
      if(active!==line || !englishLine.isConnected) return;
      englishLine.textContent = translated.english;
      if(!line.dataset.correction && line.dataset.severity!=='correct' && translated.wrong && translated.corrected && line.dataset.who==='you'){
        correction.textContent = translated.corrected;
        correction.hidden = false;
      }
    } catch {
      if(active===line) englishLine.textContent = 'English is unavailable for this line.';
    }
  }

  const scheduleClose = ()=>{ if(!pinned) timer = setTimeout(close,160); };
  log.addEventListener('pointerover', event=>{
    const line = rowFor(event.target);
    if(event.pointerType==='touch' || !line || line.contains(event.relatedTarget) || pinned) return;
    clearTimeout(timer);
    timer = setTimeout(()=>open(line),150);
  });
  log.addEventListener('pointerout', event=>{
    const line = rowFor(event.target);
    if(line && !line.contains(event.relatedTarget)) { clearTimeout(timer); scheduleClose(); }
  });
  log.addEventListener('focusin', event=>{
    const line = rowFor(event.target);
    if(event.target.matches('.line-inspect') && line && !pinned) open(line);
  });
  log.addEventListener('focusout', event=>{ if(!detail.contains(event.relatedTarget)) scheduleClose(); });
  log.addEventListener('click', event=>{
    const line = rowFor(event.target);
    if(line && event.target.matches('.line-inspect')){
      if(pinned && active===line) close();
      else open(line,true);
    }
  });
  detail.addEventListener('pointerenter',()=>clearTimeout(timer));
  detail.addEventListener('pointerleave',scheduleClose);
  document.addEventListener('keydown',event=>{ if(event.key==='Escape') close(); });
  document.addEventListener('pointerdown',event=>{
    if(active && !active.contains(event.target) && !detail.contains(event.target)) close();
  });
  new MutationObserver(changes=>{
    if(active && !active.isConnected) close();
    else if(active && changes.some(change=>change.type==='attributes' && change.target===active)) open(active,pinned);
  }).observe(log,{childList:true,subtree:true,attributes:true,attributeFilter:['data-pending','data-english','data-severity','data-reason','data-correction']});
})();

