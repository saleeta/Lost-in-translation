/* Analytics (browser side): game events → server → ClickHouse, and the "Learning stats" panel that reads them back.
   Events are batched and sent every few seconds; nothing here ever blocks or breaks the game.
   Event kinds: turn (every answer: verdict, what you said / meant, language heard, mispronounced words),
                loss (health lost: mistake type, cost, HP left), boss (started / won / lost).
   Agent calls (latency, success) are logged by the server itself. */
(function(){
  const session = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2)).slice(0, 36);
  let queue = [], timer = null;
  const lessonInfo = ()=>{ const L = window.LESSON_DE_A2_BAKERY || {}; return {lesson: L.id || '', language: L.language || '', level: L.level || ''}; };

  function send(keepalive=false){
    timer = null;
    if(!queue.length) return;
    const events = queue.splice(0, 200);
    fetch('/api/events', {method:'POST', headers:{'Content-Type':'application/json'}, keepalive,
      body: JSON.stringify({session, ...lessonInfo(), events})}).catch(()=>{});
  }
  function track(ev){
    queue.push(ev);
    if(queue.length >= 50) send(); else if(!timer) timer = setTimeout(send, 3000);
  }
  addEventListener('pagehide', ()=>send(true));

  const clip = (s, n=200)=>String(s||'').slice(0, n);
  const Analytics = {
    session,
    turn({verdict, said, meant, detectedLang, mispronounced=[], reason, hp}){
      track({kind:'turn', verdict:clip(verdict, 30), said:clip(said), meant:clip(meant), detected_lang:clip(detectedLang, 8),
             mispronounced: mispronounced.map(w=>clip(w, 40)), mistake:clip(reason, 30), hp: hp ?? 0});
    },
    loss({mistake, cost, hp, label}){ track({kind:'loss', mistake:clip(mistake, 30), cost:cost|0, hp:hp|0, detail:clip(label, 120)}); },
    boss(result, hp){ track({kind:'boss', verdict:result, hp:hp|0}); },

    /* ---- the stats panel ---- */
    async showStats(){
      document.querySelector('#statsPanel')?.remove();
      const panel = document.createElement('div');
      panel.id = 'statsPanel'; panel.className = 'stats-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Learning stats');
      panel.innerHTML = '<div class="sp-card"><button class="sp-close" aria-label="Close">✕</button><h2>📊 Learning stats</h2><p class="sp-sub">Loading from ClickHouse…</p></div>';
      document.body.append(panel);
      panel.querySelector('.sp-close').onclick = ()=>panel.remove();
      panel.onclick = (e)=>{ if(e.target === panel) panel.remove(); };
      send();
      let d;
      try { d = await fetch('/api/stats').then(r=>r.json()); } catch(e){ d = {error: 'server unreachable'}; }
      const card = panel.querySelector('.sp-card');
      const esc = (s)=>String(s ?? '').replace(/[&<>"]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
      if(d.analytics === 'off'){ card.querySelector('.sp-sub').textContent = 'Analytics is off. Set CLICKHOUSE_URL in .env to record your progress.'; return; }
      if(d.error){ card.querySelector('.sp-sub').textContent = 'ClickHouse is not reachable right now (' + d.error + ').'; return; }
      const LABEL = {grammar:'Grammar', wrong:'Wrong word', pronunciation:'Pronunciation', umm:'Stuck in „ähm“', waiting:'Made her wait', smalltalk:'Small talk', small_talk:'Small talk', silly:'Silly request'};
      const rows = (list, f)=> list && list.length ? list.map(f).join('') : '<li class="sp-empty">Nothing yet. Go talk to Frau Krüger!</li>';
      const turns = (d.turns||[]).reduce((n, r)=>n + +r.n, 0), correct = +(d.turns||[]).find(r=>r.verdict==='correct')?.n || 0;
      const won = +(d.bosses||[]).find(r=>r.result==='won')?.n || 0, lost = +(d.bosses||[]).find(r=>r.result==='lost')?.n || 0;
      card.innerHTML = `<button class="sp-close" aria-label="Close">✕</button><h2>📊 Learning stats</h2>
        <p class="sp-sub">Straight from ClickHouse: every turn you've taken, every agent call.</p>
        <div class="sp-tiles">
          <div><b>${turns}</b><small>answers</small></div>
          <div><b>${turns ? Math.round(correct / turns * 100) : 0}%</b><small>correct</small></div>
          <div><b>${+(d.english_slips?.[0]?.n || 0)}</b><small>English slips</small></div>
          <div><b>${won}/${won + lost}</b><small>bosses beaten</small></div>
        </div>
        <div class="sp-cols">
          <section><h3>Where your health went</h3><ol>${rows(d.mistakes, r=>`<li><span>${esc(LABEL[r.mistake] || r.mistake)}</span><b>−${esc(r.hp_lost)} HP</b><small>${esc(r.n)}×</small></li>`)}</ol></section>
          <section><h3>Words to practise saying</h3><ol>${rows(d.mispronounced, r=>`<li><span>„${esc(r.word)}“</span><small>${esc(r.n)}×</small></li>`)}</ol></section>
        </div>
        <section><h3>Agent speed (last 24 h)</h3><table class="sp-agents"><tr><th>Agent</th><th>Calls</th><th>p50</th><th>p95</th><th>OK</th></tr>
          ${(d.agents||[]).map(r=>`<tr><td>${esc(r.agent)}</td><td>${esc(r.calls)}</td><td>${esc(r.p50_ms)} ms</td><td>${esc(r.p95_ms)} ms</td><td>${esc(r.success_pct)}%</td></tr>`).join('') || '<tr><td colspan="5" class="sp-empty">No agent calls yet.</td></tr>'}</table></section>`;
      card.querySelector('.sp-close').onclick = ()=>panel.remove();
    },
  };
  window.Analytics = Analytics;
})();
