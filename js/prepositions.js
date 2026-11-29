/* A1 · Prepositions ("Wo ist der Hund?")
   A little Wortwelt-style room: the dog really moves under / on / above / behind /
   in front of / next to the table. Learn by hearing + speaking the phrase. */
(function () {
  const cue = name => window.GameAudio?.play(name);
  const micState = on => window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:on}));
  const PREPS = [
    { id: 'unter',  label: 'unter dem Tisch',   dog: { left: '50%', top: '72%', scale: .78, z: 2 } },
    { id: 'auf',    label: 'auf dem Tisch',     dog: { left: '50%', top: '46%', scale: .72, z: 6 } },
    { id: 'ueber',  label: 'über dem Tisch',    dog: { left: '50%', top: '28%', scale: .78, z: 6 } },
    { id: 'vor',    label: 'vor dem Tisch',     dog: { left: '50%', top: '91%', scale: .95, z: 8 } },
    { id: 'hinter', label: 'hinter dem Tisch',  dog: { left: '50%', top: '54%', scale: .68, z: 1 } },
    { id: 'neben',  label: 'neben dem Tisch',   dog: { left: '68%', top: '92%', scale: .85, z: 4 } },
  ];
  const norm = (t) => (window.Scoring ? Scoring.norm(t) : String(t || '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[.,!?;:"'„“«»–—-]/g, ' ').replace(/\s+/g, ' ').trim());

  async function speak(text, who, mood) {
    if (window.Voice) { try { await Voice.speak(text, who, { mood }); return; } catch (e) {} }
    await new Promise((r) => setTimeout(r, Math.max(900, text.length * 50)));
  }

  async function listenFor(signal) {
    if (!(window.Listen && Listen.supported())) return null;
    micState(true);
    let timeout, cancel;
    try {
      const rec = await Listen.turn({gradium:window.Voice?.mode() === 'gradium'});
      if(signal.aborted){ rec.cancel(); return null; }
      cancel = () => rec.cancel();
      signal.addEventListener('abort', cancel, {once:true});
      const res = await Promise.race([rec.done, new Promise(r=>{ timeout = setTimeout(()=>r(null), 6000); })]);
      if (!res) { rec.cancel(); return null; }
      return res.transcript || '';
    } catch (e) { return null; }
    finally {
      clearTimeout(timeout);
      if(cancel) signal.removeEventListener('abort', cancel);
      micState(false);
    }
  }

  function shuffle(a) { return [...a].sort(() => Math.random() - .5); }

  window.PrepLesson = {
    async start(modal, back) {
      const scene = `
        <div class="prep-root">
          <div class="prep-top"><span class="prep-back" id="prepBack">← Lessons</span>
            <h2>🐕 Wo ist der Hund?</h2>
            <div class="prep-stars" id="prepStars"></div></div>
          <div class="prep-stage" id="prepStage">
            <div class="prep-wall"></div>
            <div class="prep-floor"></div>
            <div class="prep-table"><div class="prep-table-top"></div><div class="prep-leg l"></div><div class="prep-leg r"></div></div>
            <img class="prep-dog" id="prepDog" src="assets/de-a2-l1/extras/hund.svg" alt="Hund">
          </div>
          <div class="prep-say" id="prepSay"></div>
          <div class="prep-question" id="prepQ"></div>
          <div class="prep-answers" id="prepA"></div>
        </div>`;
      modal.innerHTML = scene;
      const dog = modal.querySelector('#prepDog');
      const sayEl = modal.querySelector('#prepSay');
      const qEl = modal.querySelector('#prepQ');
      const aEl = modal.querySelector('#prepA');
      const starsEl = modal.querySelector('#prepStars');
      const controller = new AbortController();
      const {signal} = controller;
      modal.querySelector('#prepBack').onclick = () => { controller.abort(); Voice.stop(); cue('back'); back(); };

      const moveDog = (p, quick) => {
        dog.style.left = p.dog.left;
        dog.style.top = p.dog.top;
        dog.style.transform = `translate(-50%,-50%) scale(${p.dog.scale})`;
        dog.style.zIndex = p.dog.z;
        dog.style.transition = quick ? 'left .18s, top .18s, transform .18s' : 'left .7s cubic-bezier(.3,1.4,.4,1), top .7s cubic-bezier(.3,1.4,.4,1), transform .7s';
        if (!quick) { cue('move'); dog.classList.add('hop'); setTimeout(() => dog.classList.remove('hop'), 750); }
      };

      let stars = 0;
      const setStars = () => { starsEl.innerHTML = [0, 1, 2].map((i) => `<span class="${i < stars ? '' : 'dim'}">★</span>`).join(''); };
      setStars();

      const rounds = shuffle(PREPS);
      for (let i = 0; i < rounds.length; i++) {
        if(signal.aborted) return;
        const p = rounds[i];
        // 1) hear it: the dog moves as Frau Krüger says the phrase
        qEl.textContent = '';
        aEl.replaceChildren();
        sayEl.textContent = `🔊 ${p.label}`;
        moveDog(p, false);
        await speak(`Der Hund ist ${p.label}.`, 'krueger', 'happy');
        await new Promise((r) => setTimeout(r, 500));
        if(signal.aborted) return;

        if (i % 2 === 0) {
          // 2) choose round
          const opts = shuffle([p, ...shuffle(PREPS.filter((x) => x !== p)).slice(0, 2)]);
          qEl.textContent = 'Wo ist der Hund?';
          await new Promise(resolve => {
            const abort = () => resolve();
            signal.addEventListener('abort', abort, {once:true});
            opts.forEach((o) => {
              const b = document.createElement('button');
              b.className = 'prep-btn'; b.textContent = o.label;
              b.onclick = async () => {
                aEl.querySelectorAll('button').forEach(button=>{ button.disabled = true; });
                cue(o.id===p.id ? 'correct' : 'incorrect');
                if (o.id === p.id) { stars = Math.min(3, stars + 1); setStars(); await speak('Super!', 'krueger', 'happy'); }
                else { await speak('Nochmal!', 'krueger', 'boss'); }
                if(signal.aborted) return;
                qEl.textContent = o.id === p.id ? '✓ Richtig!' : '✗ ' + o.label;
                aEl.replaceChildren();
                await new Promise((r) => setTimeout(r, 900));
                signal.removeEventListener('abort', abort);
                resolve();
              };
              aEl.append(b);
            });
          });
        } else {
          // 3) speak round: say the phrase and the dog moves
          qEl.textContent = 'Sag: „Der Hund ist ' + p.label + '.“';
          const heard = await listenFor(signal);
          if(signal.aborted) return;
          const t = norm(heard || '');
          const ok = t.includes(norm(p.label.split(' ')[0])) && t.includes('tisch');
          cue(ok ? 'correct' : heard ? 'incorrect' : 'retry');
          if (ok) { stars = Math.min(3, stars + 1); setStars(); moveDog(p, false); await speak('Genau!', 'krueger', 'happy'); }
          else { await speak('Nochmal! Der Hund ist ' + p.label + '.', 'krueger', 'boss'); }
          qEl.textContent = ok ? `✓ „${heard || p.label}“` : '✗ ' + p.label;
          await new Promise((r) => setTimeout(r, 1000));
        }
      }

      if(signal.aborted) return;
      cue('complete');
      sayEl.textContent = '';
      qEl.innerHTML = `⭐ ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} · Der Hund kennt seine Plätze!`;
      aEl.innerHTML = '<button class="prep-btn" id="prepAgain">Nochmal spielen</button>';
      modal.querySelector('#prepAgain').onclick = () => { cue('select'); window.PrepLesson.start(modal, back); };
    },
  };
})();
