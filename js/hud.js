/* Jonas' shopping note as a live checklist on the scene.
   It ticks off what is actually on the counter (lesson flow or live talk), so the learner always sees
   what Jonas asked for and what is still missing. */
(function(){
  const LIST = [
    {id:'broetchen',  label:'Brötchen',   need:4, match:/broetchen|brötchen/},
    {id:'brezel',     label:'Brezeln',    need:2, match:/brezel/},
    {id:'roggenbrot', label:'Roggenbrot', need:1, match:/roggenbrot/},
  ];
  const AVOID = {id:'kuchen', label:'Kuchen', match:/kuchen/};
  let last = '';

  function counts(){
    const c = {};
    const sm = document.getElementById('stage')?.sprachweltController?.stageManager;
    Object.entries(sm?.items || {}).forEach(([id, it])=>{
      if(!it || it.status === 'off' || it.status === 'reject' || it.status === 'offer') return;
      const key = id.toLowerCase();
      [...LIST, AVOID].forEach(l=>{ if(l.match.test(key)) c[l.id] = Math.max(c[l.id] || 0, it.count || 1); });
    });
    const live = window.LiveTalk?.served || {};
    Object.entries(live).forEach(([k, n])=>{ c[k] = Math.max(c[k] || 0, n); });
    return c;
  }
  function render(){
    const ul = document.getElementById('jonasList'); if(!ul) return;
    const c = counts();
    const sig = JSON.stringify(c); if(sig === last) return; last = sig;
    ul.replaceChildren();
    LIST.forEach(it=>{
      const got = c[it.id] || 0, done = got >= it.need;
      const li = document.createElement('li'); li.className = done ? 'done' : got ? 'part' : '';
      const box = document.createElement('span'); box.className = 'box'; box.textContent = done ? '✓' : '';
      const txt = document.createElement('span'); txt.textContent = `${it.need} ${it.label}` + (got && !done ? `  (${got}/${it.need})` : '');
      li.append(box, txt); ul.append(li);
      if(done && !li.dataset.was) li.classList.add('tick');
    });
    const k = document.createElement('li'); k.className = 'avoid' + (c.kuchen ? ' broken' : '');
    k.textContent = c.kuchen ? '✕ Kuchen?! (Jonas macht Sport!)' : 'kein Kuchen!';
    ul.append(k);
  }
  setInterval(render, 600);
  document.addEventListener('DOMContentLoaded', render);
})();
