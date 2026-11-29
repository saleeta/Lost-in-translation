/* Shared A0 voice round. Prepared Espresso art supplies the silhouettes.
   The selected lesson determines how wrong guesses are drawn. */
(function(){
  const {html, setHTML} = SafeDOM;
  const cue = name => window.GameAudio?.play(name);
  const shop = 'assets/de-a2-l1/extras/';
  const a0 = 'assets/de-a0-animals/';
  const animals = [
    {name:'Katze', article:'eine', english:'cat', art:shop+'katze.svg', forms:['katzen']},
    {name:'Hund', article:'ein', english:'dog', art:shop+'hund.svg', forms:['hunde','hunden']},
    {name:'Elefant', article:'ein', english:'elephant', art:shop+'elefant.svg', forms:['elefanten']},
    {name:'Ente', article:'eine', english:'duck', art:a0+'ente.svg', forms:['enten']},
    {name:'Kaninchen', article:'ein', english:'rabbit', art:a0+'kaninchen.svg', forms:['hase','hasen']},
    {name:'Pferd', article:'ein', english:'horse', art:a0+'pferd.svg', forms:['pferde','pferden']},
  ];
  const otherAnimals = [
    ['Affe','monkey','affen'], ['Bär','bear','bären'], ['Fisch','fish','fische'],
    ['Frosch','frog','frösche'], ['Fuchs','fox','füchse'], ['Giraffe','giraffe','giraffen'],
    ['Huhn','chicken','hühner','hahn'], ['Igel','hedgehog'], ['Kuh','cow','kühe'],
    ['Löwe','lion','löwen'], ['Maus','mouse','mäuse'], ['Pinguin','penguin','pinguine'],
    ['Schaf','sheep','schafe'], ['Schlange','snake','schlangen'], ['Schwein','pig','schweine'],
    ['Schildkröte','turtle','schildkröten'], ['Schmetterling','butterfly','schmetterlinge','schmetterlingen','shmetterling','smetterling'], ['Tiger','tiger'], ['Vogel','bird','vögel'],
    ['Wolf','wolf','wölfe'], ['Zebra','zebra','zebras'], ['Ziege','goat','ziegen'],
  ].map(([name,english,...forms])=>({name,english,forms}));
  const words = new Map([...animals,...otherAnimals].flatMap(animal=>
    [animal.name,...animal.forms].map(form=>[Scoring.norm(form),animal])));
  const delay = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const question = 'Was ist das für ein Tier?';

  function lookup(heard){
    const text = Scoring.norm(heard);
    if(/\b(?:kein|keine|keinen|nicht)\b/.test(text)) return null;
    const names = new Set(text.split(' ').map(word=>words.get(word)).filter(Boolean));
    return names.size===1 ? [...names][0] : null;
  }

  async function identify(heard, wav, fusion){
    const phrase = fusion ? AnimalFusion.guessPhrase(heard) : '';
    if(fusion && /\b(?:kein|keine|keinen|nicht|und|oder|plus|mit|and|or|with)\b/.test(phrase)) return null;
    const known = fusion ? words.get(phrase) || AnimalFusion.lookup(phrase) : lookup(heard);
    if(known) return known;
    if(!window.Agents?.understand || (!heard && !wav)) return null;
    const result = await Agents.understand({
      heard, wav, budget:5000, step:{ask:question},
      place:fusion ? 'German A0 guessing game. Return the animal or concrete object guessed, without an article. In “Der Hund ist ein Fahrrad”, return only Fahrrad. List multiple guesses separately. Ignore negated guesses and abstract ideas. The English field for an animal is “animal: name”. For a thing use “thing-LAYOUT: name | feature”. Suggest one defining feature of that thing that could become a real body part on a fantasy creature, never a whole vehicle or accessory. Use one layout: wheels for one wheel, feet for a sole or shoe, tail for a long or curved part, coat for a distinctive surface pattern or material, crest for a fan or peak, head for a distinctive face. Examples: “thing-wheels: bicycle | silver spoked bicycle wheel”; “thing-coat: pineapple | golden pineapple rind with diamond scales”. Use short English noun phrases.' :
        'German A0 animal guessing game. Only real animals are plausible. Identify the German animal actually named. If more than one animal is named, list them separately.',
    });
    if(!result || result.objects?.length!==1 || (result.language!=='de' && !(fusion && result.language==='mixed'))) return null;
    const [answer] = result.objects;
    const tagged = fusion && /^(animal|thing)(?:-(wheels|feet|tail|coat|crest|head))?:\s*([^|]+?)(?:\s*\|\s*(.+))?$/i.exec(answer.english || '');
    const english = tagged ? tagged[3].trim() : answer.english;
    if(!answer.plausible || !/^[\p{L}][\p{L} -]{0,38}$/u.test(answer.german || '') ||
       !/^[a-z][a-z -]{0,48}$/i.test(english || '')) return null;
    if(!fusion) return lookup(answer.german) || {name:answer.german,english};
    const noun = AnimalFusion.guessPhrase(answer.german);
    return words.get(noun) || AnimalFusion.lookup(noun) || {
      name:answer.german,english,kind:tagged ? tagged[1].toLowerCase() : 'thing',layout:tagged?.[2]?.toLowerCase(),
      feature:/^[a-z][a-z -]{0,69}$/i.test(tagged?.[4] || '') ? tagged[4] : undefined,
    };
  }

  async function drawSvg(prompt, signal){
    const response = await fetch('/api/draw',{
      method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({prompt}), signal,
    });
    if(!response.ok) throw new Error('Drawing unavailable');
    const {svg} = await response.json();
    if(typeof svg!=='string' || svg.length>1_500_000 || !/^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg)) {
      throw new Error('Invalid drawing');
    }
    return svg;
  }

  function start(modal, onExit, {fusion=false, controls=modal}={}){
    const rounds = fusion ? [animals[1], animals[0], ...animals.slice(2)] : animals;
    modal.classList.add('animal-modal');
    modal.classList.toggle('animal-fusion',fusion);
    setHTML(modal, html`
      <header class="animal-header">
        <div><p class="animal-level">Deutsch · A0</p><h1>${fusion ? 'Tier-Mix' : 'Welches Tier ist das?'}</h1></div>
        <button type="button" data-exit>Lessons</button>
      </header>
      <div class="animal-body">
        <p class="animal-progress" data-progress></p>
        <div class="animal-stage">
          <img class="animal-shadow" data-animal alt="Mystery animal silhouette">
          ${fusion ? html`<img class="animal-hybrid" data-hybrid alt="" hidden>` : ''}
          <figure class="animal-reject" data-reject hidden>
            <div class="animal-reject-art" data-art aria-hidden="true"></div>
            <span class="animal-cross" aria-hidden="true">×</span>
            <figcaption data-caption></figcaption>
          </figure>
        </div>
        ${fusion ? html`<p class="animal-fusion-caption" data-fusion-caption hidden></p>` : ''}
        <p class="animal-prompt" lang="de" data-prompt></p>
        <p class="animal-status" role="status" data-status></p>
        <form class="animal-answer">
          <button type="button" class="primary" data-mic>Use microphone</button>
          ${fusion ? html`<button type="button" data-skip hidden>Skip drawing</button>` : ''}
          <label class="animal-type">Type a guess <input name="guess" maxlength="80" autocomplete="off" placeholder="${fusion ? 'Ein Tier oder eine Sache…' : 'Ein Tier…'}" lang="de"></label>
          <button type="submit" data-send>Check</button>
        </form>
      </div>`);

    window.Dialogue?.clear();
    const pick = key=>modal.querySelector(`[data-${key}]`);
    const progress = pick('progress'), image = pick('animal'), prompt = pick('prompt');
    const status = pick('status'), mic = pick('mic'), send = pick('send');
    const reject = pick('reject'), art = pick('art'), caption = pick('caption');
    const hybrid = pick('hybrid'), mixCaption = pick('fusion-caption'), skip = pick('skip');
    const form = modal.querySelector('form'), input = form.elements.guess;
    prompt.hidden = true;
    if(controls!==modal) controls.replaceChildren(status, form);
    const available = Listen.supported() && Voice.canListen();
    let index = 0, active = true, busy = false, auto = false, asking = false;
    let recording = null, arming = false, voiceTurn = 0;
    let pendingDraw = null, objectUrl = null;
    let dismissFusion = null;

    function sync(){
      mic.disabled = !available || busy || asking || arming;
      mic.textContent = recording ? 'Stop listening' : auto ? 'Listen again' : 'Use microphone';
      mic.setAttribute('aria-pressed',String(!!recording));
      input.disabled = send.disabled = busy || asking;
    }

    function say(text){
      prompt.textContent = text;
      window.Dialogue?.log('krueger', text);
      window.Dialogue?.speaker('krueger');
      return Voice.enabled() ? Voice.speak(text,'krueger').catch(()=>{}) : Promise.resolve();
    }

    function clearDrawing(){
      pendingDraw?.abort();
      pendingDraw = null;
      dismissFusion?.();
      dismissFusion = null;
      if(fusion){
        image.hidden = false;
        hybrid.hidden = mixCaption.hidden = skip.hidden = true;
        hybrid.removeAttribute('src');
      }
      if(objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = null;
      art.replaceChildren();
      reject.hidden = true;
    }

    function stopListening(){
      voiceTurn++;
      arming = false;
      const old = recording;
      recording = null;
      old?.cancel();
      window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:false}));
    }

    function leave(){
      active = false;
      stopListening();
      clearDrawing();
      Voice.stop();
      cue('back');
      modal.classList.remove('animal-modal','animal-fusion');
      onExit();
    }
    pick('exit').onclick = leave;

    function drawWrong(animal){
      clearDrawing();
      const controller = new AbortController();
      pendingDraw = controller;
      reject.hidden = false;
      art.textContent = 'Drawing…';
      caption.textContent = animal.name;
      const style = 'one complete animal, isolated on a transparent background, clear recognizable side profile, flat warm vector game sprite, no ground, no shadows, no text';
      drawSvg(`a single ${animal.english}, ${style}`,controller.signal)
        .then(svg=>{
          if(!active || pendingDraw!==controller) return;
          objectUrl = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
          const rendered = new Image();
          rendered.alt = '';
          rendered.onload = ()=>{ if(active && pendingDraw===controller){ art.replaceChildren(rendered); cue('reveal'); } };
          rendered.onerror = ()=>{ if(active && pendingDraw===controller) art.textContent = 'Drawing unavailable'; };
          rendered.src = objectUrl;
        }).catch(()=>{
          if(active && pendingDraw===controller && !controller.signal.aborted) art.textContent = 'Drawing unavailable';
        });
    }

    async function showFusion(target, guess){
      clearDrawing();
      const controller = new AbortController();
      pendingDraw = controller;
      const dismissed = new Promise(resolve=>{ dismissFusion = resolve; });
      skip.hidden = false;
      skip.textContent = 'Skip drawing';
      skip.onclick = ()=>dismissFusion?.();
      status.textContent = 'Mixing the shadow with your guess…';
      const introduction = say('Falsch! Das wird ein lustiger Mix.');
      const timeout = setTimeout(()=>controller.abort(),60_000);
      const drawing = AnimalFusion.render(target,guess,drawSvg,controller.signal)
        .then(async blob=>{
          if(!active || pendingDraw!==controller || controller.signal.aborted) return false;
          objectUrl = URL.createObjectURL(blob);
          hybrid.alt = `${target.name} and ${guess.name} hybrid`;
          hybrid.src = objectUrl;
          await hybrid.decode();
          return true;
        }).catch(()=>false).finally(()=>clearTimeout(timeout));
      const ready = await Promise.race([drawing,dismissed]);
      if(!active || pendingDraw!==controller) return;
      if(ready){
        image.hidden = true;
        hybrid.hidden = false;
        cue('reveal');
        mixCaption.textContent = `${target.name} × ${guess.name}`;
        mixCaption.hidden = false;
        skip.textContent = 'Try the shadow again';
        status.textContent = 'The original shadow will return for another guess.';
        await Promise.race([delay(4800),dismissed]);
      } else if(ready===false){
        cue('retry');
        status.textContent = 'Espresso couldn’t finish that mix. Try the original shadow again.';
        await Promise.race([delay(1800),dismissed]);
      }
      if(!active || pendingDraw!==controller) return;
      clearDrawing();
      await introduction;
      if(active) await say(question);
    }

    async function startListening(){
      if(!active || busy || asking || recording || arming || !available || !auto) return;
      const turn = ++voiceTurn;
      arming = true;
      sync();
      window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:true}));
      try {
        const session = await Listen.turn({
          gradium:Voice.mode()==='gradium',
        });
        if(!active || turn!==voiceTurn){ session.cancel(); return; }
        arming = false;
        recording = session;
        sync();
        const result = await session.done;
        if(!active || turn!==voiceTurn) return;
        recording = null;
        if(result.status==='speech'){
          await guess(result.transcript,result.wav);
        } else {
          auto = false;
          status.textContent = 'Tap the microphone to try again, or type a guess.';
          sync();
        }
      } catch {
        if(!active || turn!==voiceTurn) return;
        auto = false;
        status.textContent = 'Microphone unavailable. You can type your guess.';
      } finally {
        if(turn===voiceTurn){
          arming = false;
          recording = null;
          sync();
          window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:false}));
        }
      }
    }

    async function showRound(){
      clearDrawing();
      asking = true;
      progress.textContent = `${index+1} / ${rounds.length}`;
      image.src = rounds[index].art;
      image.classList.remove('revealed');
      image.alt = 'Mystery animal silhouette';
      input.value = '';
      status.textContent = fusion ? 'Guess in German. Things can make funny mixes, too.' :
        available ? 'Say the animal in German, or type your guess.' : 'Type the animal in German.';
      sync();
      await say(question);
      if(!active) return;
      asking = false;
      sync();
      if(auto) void startListening();
    }

    async function guess(heard, wav=null){
      if(!active || busy || asking) return;
      stopListening();
      window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:false}));
      busy = true;
      sync();
      status.textContent = 'Checking your guess…';
      const answer = await identify(heard,wav,fusion).catch(()=>null);
      if(!active) return;
      const target = rounds[index];
      if(heard) window.Dialogue?.log('you', heard, undefined, {feedback:answer?.name===target.name
        ? {type:'correct'} : {type:'minor', reason:answer ? 'Try the original shadow again.' : 'Give one guess in German.'}});
      if(answer?.name===target.name){
        cue('correct');
        clearDrawing();
        image.classList.add('revealed');
        image.alt = target.name;
        status.textContent = '';
        await Promise.all([say(`Richtig! Das ist ${target.article} ${target.name}.`), delay(1250)]);
        if(!active) return;
        index++;
        busy = false;
        if(index===rounds.length){ finish(); return; }
        await showRound();
        return;
      }
      if(heard || answer) window.GameHealth?.practiceMistake('wrong', 'Wrong animal');
      if(answer && fusion){
        await showFusion(target,answer);
        if(active) status.textContent = 'Try the same silhouette again.';
      } else if(answer){
        drawWrong(answer);
        status.textContent = 'Try the same silhouette again.';
        await say('Nein, versuch es noch einmal.');
      } else {
        cue('retry');
        status.textContent = fusion ? 'Give one animal or thing in German.' : 'Say or type one animal in German.';
        await say(fusion ? 'Sag ein Tier oder eine Sache.' : 'Sag ein Tier auf Deutsch.');
      }
      if(!active) return;
      input.value = '';
      busy = false;
      sync();
      if(auto) void startListening();
      else input.focus();
    }

    function finish(){
      clearDrawing();
      stopListening();
      cue('complete');
      setHTML(controls,html`<p class="animal-status">You identified all ${rounds.length} animals.</p>
        <div class="row"><button type="button" class="primary" data-replay>Play again</button><button type="button" data-exit>Lessons</button></div>`);
      const replay = controls.querySelector('[data-replay]');
      replay.onclick = ()=>{ cue('select'); active=false; window.GameHealth?.resetPractice(); start(modal,onExit,{fusion,controls}); };
      controls.querySelector('[data-exit]').onclick = leave;
      replay.focus();
      void say('Gut gemacht!');
    }

    mic.onclick = ()=>{
      if(recording){
        auto = false;
        stopListening();
        window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:false}));
        status.textContent = 'Microphone off. You can still type a guess.';
        sync();
        return;
      }
      auto = true;
      void startListening();
    };
    form.onsubmit = event=>{
      event.preventDefault();
      const heard = input.value.trim();
      if(heard) void guess(heard);
    };
    pick('exit').focus();
    void showRound();
  }

  window.AnimalLesson = {start};
})();
