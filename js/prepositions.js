/* A1 · Prepositions ("Wo ist der Hund?")
   A little Wortwelt-style room: the dog really moves under / on / above / behind /
   in front of / next to the table. Learn by hearing + speaking the phrase. */
(function () {
  const cue = name => window.GameAudio?.play(name);
  const micState = on => window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:on}));
  const PREPS = [
    { id: 'unter',  label: 'unter dem Tisch',   dog: { left: '50%', top: '67%', scale: .79, z: 2 } },
    { id: 'auf',    label: 'auf dem Tisch',     dog: { left: '50%', top: '39%', scale: .83, z: 6 } },
    { id: 'ueber',  label: 'über dem Tisch',    dog: { left: '50%', top: '23%', scale: .83, z: 6 } },
    { id: 'vor',    label: 'vor dem Tisch',     dog: { left: '50%', top: '80%', scale: 1.05, z: 8 } },
    { id: 'hinter', label: 'hinter dem Tisch',  dog: { left: '38%', top: '52%', scale: .78, z: 1 } },
    { id: 'neben',  label: 'neben dem Tisch',   dog: { left: '83%', top: '70%', scale: .85, z: 4 } },
  ];
  const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
  const norm = (t) => (window.Scoring ? Scoring.norm(t) : String(t || '').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[.,!?;:"'„“«»–—-]/g, ' ').replace(/\s+/g, ' ').trim());

  async function speak(text, who, mood) {
    window.Dialogue?.log(who, text);
    window.Dialogue?.speaker(who);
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
    async start(modal, back, controls=modal) {
      const scene = `
        <div class="prep-root">
          <div class="prep-top"><button class="prep-back" id="prepBack" type="button">Lessons</button>
            <h2>🐕 Wo ist der Hund?</h2>
            <div class="prep-stars" id="prepStars"></div></div>
          <div class="prep-stage" id="prepStage">
            <div class="prep-wall"></div>
            <div class="prep-floor"></div>
            <div class="prep-table"><div class="prep-table-top"></div><div class="prep-leg l"></div><div class="prep-leg r"></div></div>
            <img class="prep-dog" id="prepDog" src="assets/de-a2-l1/extras/hund.svg" alt="Hund">
          </div>
          <div class="prep-question" id="prepQ" role="status"></div>
          <div class="prep-answers" id="prepA"></div>
        </div>`;
      modal.innerHTML = scene;
      window.Dialogue?.clear();
      const dog = modal.querySelector('#prepDog');
      const stage = modal.querySelector('#prepStage');
      const qEl = modal.querySelector('#prepQ');
      const aEl = modal.querySelector('#prepA');
      const starsEl = modal.querySelector('#prepStars');
      if(controls!==modal) controls.replaceChildren(qEl,aEl);
      const controller = new AbortController();
      const {signal} = controller;
      modal.querySelector('#prepBack').onclick = () => { controller.abort(); Voice.stop(); cue('back'); back(); };

      const moveDog = (p, quick) => {
        stage.dataset.position = p.id;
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
      moveDog(PREPS[5], true);

      const hasMic = window.Listen?.supported() && window.Voice?.canListen();
      const rapid = await new Promise(resolve => {
        const abort = () => resolve(false);
        signal.addEventListener('abort', abort, {once:true});
        const mode = (label, voice) => {
          const button = document.createElement('button');
          button.className = 'prep-btn';
          button.textContent = label;
          button.onclick = () => {
            signal.removeEventListener('abort', abort);
            resolve(voice);
          };
          aEl.append(button);
        };
        mode('Practice', false);
        if(hasMic) mode('Rapid-fire voice', true);
      });
      let autoListen = rapid;

      async function grade(p, heard){
        const answer = norm(heard);
        const tokens = answer.split(' ');
        const positions = PREPS.filter(option => tokens.includes(option.id));
        const said = positions.length === 1 ? positions[0] : null;
        const ok = [p.id, norm(p.label), norm('Der Hund ist ' + p.label)].includes(answer);
        window.Dialogue?.log('you', heard, undefined, {feedback:ok ? {type:'correct'} :
          {type:said === p ? 'minor' : 'major', reason:said === p ? 'Check the phrase.' : 'Look at the dog’s position.', correction:'Der Hund ist ' + p.label + '.'}});
        if(ok){
          cue('correct');
          stars = Math.min(3, stars + 1);
          setStars();
          if(!rapid) await speak('Genau!', 'krueger', 'happy');
          return;
        }
        window.GameHealth?.practiceMistake('wrong', 'Wrong answer');
        if(said && said !== p) moveDog(said, true);
        stage.classList.add('prep-error');
        await delay(730);
        if(signal.aborted) return;
        stage.classList.remove('prep-error');
        moveDog(p, true);
        await speak('Der Hund ist ' + p.label + '.', 'krueger', 'happy');
      }

      const rounds = shuffle(PREPS);
      for (let i = 0; i < rounds.length; i++) {
        if(signal.aborted) return;
        const p = rounds[i];
        qEl.textContent = '';
        aEl.replaceChildren();
        moveDog(p, false);
        await Promise.all([
          speak(rapid ? 'Wo ist der Hund?' : `Der Hund ist ${p.label}.`, 'krueger', 'happy'),
          delay(700),
        ]);
        if(signal.aborted) return;

        if (!rapid && i % 2 === 0) {
          const opts = shuffle([p, ...shuffle(PREPS.filter((x) => x !== p)).slice(0, 2)]);
          window.Dialogue?.narrate('Choose where the dog is.');
          await new Promise(resolve => {
            const abort = () => resolve();
            signal.addEventListener('abort', abort, {once:true});
            opts.forEach((o) => {
              const b = document.createElement('button');
              b.className = 'prep-btn'; b.textContent = o.label;
              b.onclick = async () => {
                aEl.querySelectorAll('button').forEach(button=>{ button.disabled = true; });
                await grade(p, o.label);
                if(signal.aborted) return;
                aEl.replaceChildren();
                signal.removeEventListener('abort', abort);
                resolve();
              };
              aEl.append(b);
            });
          });
        } else {
          if(!rapid) window.Dialogue?.narrate('Say or type where the dog is.');
          const heard = await new Promise(resolve => {
            const form = document.createElement('form');
            form.className = 'prep-entry';
            const mic = document.createElement('button');
            mic.type = 'button';
            mic.textContent = 'Speak';
            mic.hidden = !hasMic;
            const input = document.createElement('input');
            input.placeholder = 'Der Hund ist …';
            input.setAttribute('aria-label','German answer');
            input.lang = 'de';
            const check = document.createElement('button');
            check.textContent = 'Check';
            const done = value => {
              signal.removeEventListener('abort', abort);
              form.remove();
              resolve(value);
            };
            let capture;
            const abort = () => { capture?.abort(); done(''); };
            signal.addEventListener('abort', abort, {once:true});
            form.onsubmit = event => {
              event.preventDefault();
              if(!capture && input.value.trim()) done(input.value.trim());
            };
            mic.onclick = async () => {
              if(capture){
                autoListen = false;
                capture.abort();
                return;
              }
              if(rapid) autoListen = true;
              capture = new AbortController();
              input.disabled = check.disabled = true;
              mic.textContent = 'Stop mic';
              const transcript = await listenFor(capture.signal);
              const stopped = capture.signal.aborted;
              capture = null;
              if(signal.aborted) return;
              if(!stopped && transcript?.trim()) { done(transcript.trim()); return; }
              autoListen = false;
              input.disabled = check.disabled = false;
              mic.textContent = 'Speak';
              qEl.textContent = stopped ? '' : 'Try speaking again or type your answer.';
            };
            form.append(mic,input,check);
            aEl.append(form);
            if(autoListen) void mic.onclick();
          });
          if(signal.aborted) return;
          await grade(p, heard);
          if(rapid) await delay(240);
        }
      }

      if(signal.aborted) return;
      cue('complete');
      qEl.innerHTML = `⭐ ${'★'.repeat(stars)}${'☆'.repeat(3 - stars)} · Der Hund kennt seine Plätze!`;
      aEl.innerHTML = '<button class="prep-btn" id="prepAgain">Nochmal spielen</button>';
      aEl.querySelector('#prepAgain').onclick = () => { cue('select'); window.GameHealth?.resetPractice(); window.PrepLesson.start(modal, back, controls); };
    },
  };
})();
