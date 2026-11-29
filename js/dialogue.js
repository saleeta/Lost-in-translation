/* The dialogue dock is shared by every lesson and never moves with a scene. */
(function(){
  const log = document.getElementById('chatlog');
  const status = document.getElementById('dlgStatus');
  const dock = document.getElementById('dialogue');
  const latest = document.getElementById('dialogueLatest');
  if(!dock || !log) return;
  const speakers = {krueger:'Frau Krüger', jonas:'Jonas', you:'You', narrator:'Narrator'};
  const streams = new Map();
  let speaking = '', recording = false;
  const historyOpen = ()=>document.body.classList.contains('show-chat');
  const atBottom = ()=>log.scrollHeight - log.clientHeight - log.scrollTop < 20;
  const updateLatest = ()=>{ if(latest) latest.hidden = !historyOpen() || atBottom(); };

  function row(who, text, {name, hidden = false, pending = false, english = '', lang} = {}){
    const line = document.createElement('div');
    line.className = 'chat-line' + (who==='you' ? ' you' : '');
    line.dataset.who = who;
    line.dataset.pending = String(pending);
    if(pending) line.setAttribute('aria-live','off');
    const label = document.createElement('b');
    label.className = 'line-speaker';
    label.textContent = name || speakers[who] || who;
    const words = document.createElement('span');
    words.className = 'line-words';
    words.textContent = text;
    if(lang || who==='narrator') words.lang = lang || 'en';
    const action = document.createElement('button');
    action.type = 'button';
    action.className = 'line-inspect';
    action.textContent = 'English';
    action.setAttribute('aria-expanded','false');
    action.setAttribute('aria-controls','dialogueDetail');
    action.hidden = hidden || pending || !!english;
    if(english) line.dataset.english = english;
    if(hidden) line.dataset.hidden = 'true';
    line.append(label, words, action);
    return line;
  }

  function append(line){
    const follow = !historyOpen() || atBottom();
    log.append(line);
    while(log.children.length > 80){
      const first = log.firstElementChild;
      for(const [key, candidate] of streams) if(candidate===first) streams.delete(key);
      first.remove();
    }
    if(follow) log.scrollTop = log.scrollHeight;
    updateLatest();
    return line;
  }

  function feedback(line, detail){
    if(!line || !detail?.type) return;
    line.dataset.severity = detail.type;
    line.dataset.reason = detail.reason || '';
    if(detail.correction) line.dataset.correction = detail.correction;
    const follow = !historyOpen() || atBottom();
    line.querySelector('.line-feedback')?.remove();
    if(detail.type==='correct' || (!detail.reason && !detail.correction)) return;
    const note = document.createElement('p');
    note.className = 'line-feedback';
    const label = document.createElement('strong');
    label.textContent = detail.type==='minor' ? 'Small correction' : 'Try this';
    note.append(label, document.createTextNode(detail.reason || detail.correction));
    if(detail.reason && detail.correction){
      const suggestion = document.createElement('span');
      suggestion.lang = 'de';
      suggestion.textContent = detail.correction;
      note.append(suggestion);
    }
    line.append(note);
    if(follow) log.scrollTop = log.scrollHeight;
  }

  function finish(key){
    const line = streams.get(key);
    if(!line) return;
    streams.delete(key);
    line.dataset.pending = 'false';
    line.removeAttribute('aria-live');
    const action = line.querySelector('.line-inspect');
    action.hidden = line.dataset.hidden==='true';
  }

  function setStatus(text, who=''){
    status.textContent = text || '';
    status.dataset.who = who;
  }

  window.Dialogue = {
    log(who, text, name, opts={}){
      if(!String(text || '').trim()) return null;
      const line = row(who, text, {name, ...opts});
      feedback(line, opts.feedback);
      return append(line);
    },
    narrate(text){ return this.log('narrator', text, undefined, {english:text}); },
    stream(who, key, text){
      let line = streams.get(key);
      if(!line?.isConnected){
        line = append(row(who, text, {pending:true}));
        line.classList.add('live');
        line.dataset.live = key;
        streams.set(key, line);
      } else {
        const follow = !historyOpen() || atBottom();
        line.querySelector('.line-words').textContent = text;
        if(follow) log.scrollTop = log.scrollHeight;
        updateLatest();
      }
      return line;
    },
    finish,
    speaker(who){ speaking = who; },
    feedback,
    setStatus,
    clear(){
      log.replaceChildren();
      streams.clear();
      speaking = '';
      document.body.classList.remove('show-chat');
      document.getElementById('transcriptBtn')?.setAttribute('aria-expanded','false');
      setStatus('');
      updateLatest();
    },
    draft(text){
      let line = log.querySelector('.live-caption');
      if(!line){ line = append(row('you', text, {pending:true})); line.classList.add('live-caption'); }
      line.querySelector('.line-words').textContent = text;
      if(!historyOpen()) log.scrollTop = log.scrollHeight;
      return line;
    },
  };
  log.addEventListener('scroll',updateLatest);
  latest?.addEventListener('click',()=>{
    log.scrollTop = log.scrollHeight;
    document.getElementById('transcriptBtn')?.focus({preventScroll:true});
    updateLatest();
  });
  window.addEventListener('sprachwelt-speaking', event=>{
    if(event.detail) setStatus((speakers[speaking] || speakers.krueger) + ' is speaking', speaking);
    else setStatus(recording ? 'Listening' : '', recording ? 'you' : '');
  });
  window.addEventListener('sprachwelt-mic', event=>{
    recording = !!event.detail;
    setStatus(recording ? 'Listening' : '', recording ? 'you' : '');
  });
})();

