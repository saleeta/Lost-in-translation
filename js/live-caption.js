/* Interim speech updates one row. Final turns are added by the mode that owns the mic. */
(function(){
  const log = document.getElementById('chatlog');
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if(!log) return;
  let line, own, timeout, recording = false;
  const isLive = ()=>window.LiveTalk?.state==='live';

  function show(text){
    if(isLive() || !recording) return;
    clearTimeout(timeout);
    line = window.Dialogue?.draft(text);
    line?.classList.toggle('empty', !text);
  }
  function remove(){
    line?.remove();
    line = null;
  }
  window.addEventListener('sprachwelt-interim', event=>show(event.detail));
  window.addEventListener('sprachwelt-mic', event=>{
    if(recording===!!event.detail) return;
    recording = !!event.detail;
    if(recording){
      if(isLive()) return;
      show('');
      if(!Recognition || window.Voice?.mode?.()!=='gradium') return;
      try {
        const recognizer = own = new Recognition();
        recognizer.lang = 'de-DE';
        recognizer.continuous = true;
        recognizer.interimResults = true;
        recognizer.onresult = event=>{
          if(own===recognizer) show([...event.results].map(result=>result[0].transcript).join(' '));
        };
        recognizer.onend = ()=>{ if(own===recognizer) own = null; };
        recognizer.start();
      } catch { own = null; }
    } else {
      try { own?.stop(); } catch {}
      own = null;
      if(line?.classList.contains('empty')) remove();
      else timeout = setTimeout(remove, 6000);
    }
  });
  new MutationObserver(changes=>{
    if(line && changes.some(change=>[...change.addedNodes].some(node=>node!==line && node.classList?.contains('chat-line')))){
      clearTimeout(timeout);
      remove();
    }
  }).observe(log,{childList:true});
})();

