/* Live talk: a real-time voice conversation with Frau Krüger (Gemini Live API, raw WebSocket).

   - She is a real baker with a personality, a goal and context: you are Jonas' new flatmate, he sent you with a
     shopping note, and she knows what's on it.
   - She acts in the game through function calls:
       serve_item           hand over a bakery item → it appears on the counter; not on Jonas' list → small penalty
       reject_item          something ridiculous → tiny picture in a speech bubble with ✕, she gets angrier
       set_emotion          her face follows the conversation
       note_grammar_mistake goes into your review
       list_complete        everything on the note is served → bonus
   - Audio: mic → 16 kHz PCM up; her voice ← 24 kHz PCM down. Turn-taking and interruptions are handled by the model.
   - Security: the browser gets a short-lived single-use token from /api/live/token, never the API key. */
(function(){
  const $ = s => document.querySelector(s);
  const OFF_LIST_PENALTY = 5;      // XP lost for buying something that isn't on Jonas' note (still sold)
  const REJECT_PENALTY = 3;        // XP lost for a ridiculous request
  const LIST_BONUS = 25;

  // Jonas' note, as a checklist the game can tick off
  const LIST = [
    {id:'broetchen',  label:'Brötchen',   need:4, words:['brötchen','broetchen']},
    {id:'brezel',     label:'Brezel',     need:2, words:['brezel','brezeln']},
    {id:'roggenbrot', label:'Roggenbrot', need:1, words:['roggenbrot']},
  ];
  const AVOID = [{id:'kuchen', label:'Kuchen', words:['kuchen']}];

  const EXPR = {neutral:'neutral', happy:'happy', amused:'happy', confused:'confused', annoyed:'annoyed', grumpy:'grumpy', angry:'angry', furious:'angry', surprised:'surprised', sorry:'sorry', thinking:'thinking'};

  function systemInstruction(){
    const L = window.LESSON_DE_A2_BAKERY, cast = window.Cast;
    const note = L?.note?.text || '';
    const k = cast?.cast?.krueger || {};
    return [
      `You are Frau Krüger, the owner of "${cast?.world?.place || 'Bäckerei Krüger'}". You are a real baker standing behind your counter at 7 in the morning.`,
      `Personality: ${k.summary || 'grumpy, strict, sarcastic, secretly warm'}. You are proud of your bread, short-tempered about bad grammar, and you secretly like people who try hard.`,
      `You only speak German. Never speak English. If the customer speaks English, react annoyed and insist on German.`,
      `LANGUAGE RULE (most important): talk like you are talking to a 5-year-old child. Very simple German only: at most 6 words per sentence, at most 2 sentences. Only the most common everyday words (ja, nein, gut, Brot, haben, wollen, das, hier). Present tense only. No subordinate clauses, no idioms, no slang, no rare words, no long compound words. Say things directly and slowly, Say things directly. PERSONALITY stays: you are busy and impatient, you hate wasted time, and you are dry, sarcastic and funny. If the request is absurd, make a short sarcastic joke in those simple words, e.g. "Ein Bär? Hier? Ich bin kein Zoo." or "Ein Auto? Es passt nicht in die Tüte." If they waste time: "Schnell, bitte. Ich habe Kunden." Funny but never mean.`,
      `Context: the customer is Jonas' new flatmate. Jonas comes in every morning, always says he is doing sport and then buys cake anyway. Jonas sent the customer with this note:`,
      `"${note.replace(/\n/g,' ')}"`,
      `So the shopping list is: 4 Brötchen, 2 Brezeln, 1 Roggenbrot, and NO Kuchen. You know this note because Jonas told you about his new flatmate. You may tease them about Jonas.`,
      `Act like a baker: greet, ask what they want, hand things over, comment on choices, say prices (Brötchen 0,45 €, Brezel 0,90 €, Roggenbrot 3,80 €, Laugenstange 1,10 €, Kuchen 2,50 €, Kaffee 2,20 €, Latte 3,20 €, Croissant 1,40 €), and finish with the total.`,
      `Rules for your actions (always call the function, then speak):`,
      `- Whenever you hand over anything a bakery sells (also coffee, latte, croissant…), call serve_item. Say so if it is not on Jonas' list ("Das steht aber nicht auf dem Zettel, oder?"), but sell it anyway.`,
      `- If the customer asks for something no bakery would ever have (an elephant, a car, a pizza, eggs, a phone…), call reject_item and answer with ONE short, sarcastic, slightly angry sentence. Each time you get a bit angrier.`,
      `- When your mood changes, call set_emotion (neutral, happy, amused, confused, annoyed, grumpy, angry, furious, surprised, sorry, thinking).`,
      `- When the customer makes a clear grammar mistake, call note_grammar_mistake, and hint the correct form in character (e.g. "Einen Kaffee, meinen Sie wohl.").`,
      `SARCASM STYLE: every sarcastic remark is quirky, playful and safe to say to a 5-year-old: silly bakery pictures instead of put-downs (the bread is crying, the pretzel is grumpy, the oven says no, the rolls are hungry, the toast can do it better, the coffee is already cold). Never insult the learner, nothing scary or adult. Never reuse a joke or image you already used in 'history': each remark must be new and different. `,
      `SARCASM EVERYWHERE: every reply has a dry, teasing, witty twist, also when the customer is right ("Oh! Richtig. Überraschung!") or simply orders. Never just "Gut." or "Ja."`,
      `IMPATIENCE: you are busy, there is a queue, you want this sale done fast. Push to finish ("Und? Was noch?", "Schnell, bitte."). Small talk (how are you, weather, your family, your day) annoys you: cut it short, sarcastic, and ask for the order.`,
      `- Whenever your reply is negative, sarcastic, impatient or a refusal for any other reason (small talk, English, nonsense, rudeness, dawdling), call lose_patience with the reason. The customer loses health for it, so be honest but fair.`,
      `- When everything on Jonas' note has been served, call list_complete, tell the total and say goodbye.`,
      `Start by greeting the customer briefly, like a busy baker would.`,
    ].join('\n');
  }

  const TOOLS = [{functionDeclarations: [
    {name:'serve_item', description:'Hand an item the bakery sells over the counter.',
     parameters:{type:'OBJECT', properties:{
       item:{type:'STRING', description:'German name, e.g. Brötchen, Latte'},
       item_english:{type:'STRING', description:'short English description for a picture'},
       quantity:{type:'NUMBER'},
       size_cm:{type:'NUMBER', description:'real-world width of one item in cm'}}, required:['item','quantity']}},
    {name:'reject_item', description:'The customer asked for something no bakery would ever sell.',
     parameters:{type:'OBJECT', properties:{
       item:{type:'STRING', description:'what they asked for, German'},
       item_english:{type:'STRING', description:'short English description for a tiny picture'},
       emoji:{type:'STRING', description:'one emoji showing the object'}}, required:['item']}},
    {name:'set_emotion', description:'Change your facial expression / mood.',
     parameters:{type:'OBJECT', properties:{
       emotion:{type:'STRING', enum:Object.keys(EXPR)}, intensity:{type:'NUMBER', description:'0 to 1'}}, required:['emotion']}},
    {name:'lose_patience', description:'Your reply is negative, sarcastic or impatient because of what the customer did. They lose health.',
     parameters:{type:'OBJECT', properties:{
       reason:{type:'STRING', enum:['small_talk','silly','english','rude','dawdling','other']},
       why_english:{type:'STRING', description:'a few English words shown to the learner, e.g. "no time for chit-chat"'}}, required:['reason']}},
    {name:'note_grammar_mistake', description:'The customer made a clear grammar mistake.',
     parameters:{type:'OBJECT', properties:{
       mistake:{type:'STRING'}, correction:{type:'STRING'}, explanation_english:{type:'STRING'}}, required:['mistake','correction']}},
    {name:'list_complete', description:'Everything on Jonas\' note has been served.', parameters:{type:'OBJECT', properties:{}}},
  ]}];

  /* ---------- audio helpers ---------- */
  const b64 = buf => { let s = ''; const b = new Uint8Array(buf); for(let i=0;i<b.length;i+=0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i+0x8000)); return btoa(s); };
  const unb64 = str => { const s = atob(str), b = new Uint8Array(s.length); for(let i=0;i<s.length;i++) b[i] = s.charCodeAt(i); return b.buffer; };
  function downsampleTo16k(f32, rate){
    const ratio = rate / 16000, n = Math.floor(f32.length / ratio), out = new Int16Array(n);
    for(let i=0;i<n;i++){ const s = Math.max(-1, Math.min(1, f32[Math.floor(i*ratio)])); out[i] = s < 0 ? s*0x8000 : s*0x7fff; }
    return out.buffer;
  }

  class LiveTalk {
    constructor(){ this.ws = null; this.state = 'idle'; this.served = {}; this.patience = 70; this.herText = ''; this.youText = ''; this.queue = []; this.playing = new Set(); }
    get scene(){ return document.getElementById('stage')?.sprachweltController; }
    get krueger(){ return this.scene?.state?.cast?.krueger; }
    log(who, text){
      const box = $('#liveLog'); if(!box || !text) return;
      let last = box.lastElementChild;
      if(!last || last.dataset.who !== who || last.dataset.turn !== String(this.turnId)){
        last = document.createElement('p'); last.dataset.who = who; last.dataset.turn = String(this.turnId);
        const b = document.createElement('b'); b.textContent = who === 'her' ? 'Frau Krüger: ' : 'You: '; last.append(b, document.createElement('span'));
        box.append(last);
      }
      last.querySelector('span').textContent += text;
      box.scrollTop = box.scrollHeight;
      this.mirrorChat(who, last.querySelector('span').textContent);
    }
    // the shared transcript overlay (#chatlog), one line per turn, updated as she/you speak
    mirrorChat(who, full){
      if(window.Dialogue){
        const row = Dialogue.stream(who==='you' ? 'you' : 'krueger', 'live-' + who + ':' + this.turnId, full);
        if(who==='you') this.learnerRow = row;
        return;
      }
      const log = $('#chatlog'); if(!log) return;
      const key = who + ':' + this.turnId;
      let line = log.querySelector(`[data-live="${key}"]`);
      if(!line){ line = document.createElement('div'); line.className = 'chat-line live' + (who === 'you' ? ' you' : ''); line.dataset.live = key;
        const b = document.createElement('b'); b.textContent = who === 'you' ? 'Du' : 'Frau Krüger'; line.append(b, document.createElement('span')); log.append(line); }
      line.querySelector('span').textContent = full;
      while(log.children.length > 60) log.firstChild.remove();
      log.scrollTop = log.scrollHeight;
    }
    finishCaption(){
      if(this.lastWho==='you' || this.lastWho==='her') window.Dialogue?.finish('live-' + this.lastWho + ':' + this.turnId);
    }
    status(t){ const s = $('#liveStatus'); if(s) s.textContent = t; }
    renderList(){
      const ul = $('#liveList'); if(!ul) return; ul.replaceChildren();
      LIST.forEach(it=>{ const got = this.served[it.id] || 0; const li = document.createElement('li'); li.className = got >= it.need ? 'done' : '';
        li.textContent = `${got >= it.need ? '✓' : '○'} ${it.need}× ${it.label}${got && got < it.need ? ` (${got}/${it.need})` : ''}`; ul.append(li); });
      AVOID.forEach(it=>{ const li = document.createElement('li'); li.className = this.served[it.id] ? 'bad' : 'avoid'; li.textContent = `${this.served[it.id] ? '✕' : '–'} no ${it.label}`; ul.append(li); });
    }

    async start(){
      if(this.state !== 'idle') return;
      this.state = 'connecting'; this.status('Connecting…');
      const tok = await fetch('/api/live/token', {method:'POST'}).then(r=>r.json());
      if(tok.error){ this.state = 'idle'; this.status('Live talk unavailable: ' + tok.error); return; }
      this.model = tok.model;
      const url = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained?access_token=' + encodeURIComponent(tok.token);
      this.ws = new WebSocket(url);
      this.ws.onopen = ()=> this.ws.send(JSON.stringify({setup:{
        model: 'models/' + tok.model,
        generationConfig: {responseModalities:['AUDIO'], speechConfig:{voiceConfig:{prebuiltVoiceConfig:{voiceName: tok.voice}}}},
        systemInstruction: {parts:[{text: systemInstruction()}]},
        tools: TOOLS,
        inputAudioTranscription: {}, outputAudioTranscription: {},
      }}));
      this.ws.onmessage = async ev => { const txt = typeof ev.data === 'string' ? ev.data : await ev.data.text(); this.onMessage(JSON.parse(txt)); };
      this.ws.onclose = ev => {
        this.finishCaption();
        this.stopMic(); this.flush(); this.state = 'idle';
        // Google sometimes answers 1011 "service unavailable" for a moment: retry once automatically
        if(ev.code === 1011 && !this.retried){ this.retried = true; this.status('Gemini busy, retrying…'); setTimeout(()=>this.start(), 1200); return; }
        this.retried = false;
        this.status(ev.code === 1000 ? 'Ended.' : `Disconnected (${ev.code}${ev.reason ? ': ' + ev.reason : ''})`); this.toggleUI(false);
      };
      this.ws.onerror = () => this.status('Connection error.');
      this.renderList(); this.toggleUI(true);
    }
    stop(){ this.finishCaption(); try{ this.ws?.close(1000); }catch(e){} this.stopMic(); this.flush(); }

    async onMessage(m){
      if(m.setupComplete){
        this.state = 'live'; this.retried = false; this.status('🎙 Live — just talk');
        await this.startMic();
        this.ws.send(JSON.stringify({realtimeInput:{text:'(Der Kunde betritt die Bäckerei.)'}}));   // she greets first
        return;
      }
      if(m.serverContent){
        const sc = m.serverContent;
        if(sc.interrupted){ this.flush(); }
        for(const p of sc.modelTurn?.parts || []){
          if(p.inlineData?.data && /audio/.test(p.inlineData.mimeType || 'audio')) this.play(p.inlineData.data);
        }
        if(sc.inputTranscription?.text){
          if(this.lastWho !== 'you'){ this.finishCaption(); this.turnId = (this.turnId||0)+1; this.lastWho = 'you'; this.youText = ''; }
          this.youText = (this.youText||'') + sc.inputTranscription.text;
          this.log('you', sc.inputTranscription.text);
        }
        if(sc.outputTranscription?.text){
          if(this.lastWho !== 'her'){
            this.finishCaption();
            // the learner's turn just ended: understand it (language + translation) for the transcript
            const yours = (this.youText || '').trim(); this.youText = '';
            const row = this.learnerRow;
            if(yours && row && window.Agents?.understand) Agents.understand({heard: yours}).then(u=>u && Agents.annotate(u, row));
            this.turnId = (this.turnId||0)+1; this.lastWho = 'her'; this.herText = '';
          }
          this.herText += sc.outputTranscription.text; this.log('her', sc.outputTranscription.text);
          this.krueger?.rig?.say(this.herText.trim(), '', 4000);
        }
        if(sc.turnComplete){ this.finishCaption(); this.lastWho = 'her-done'; }
      }
      if(m.toolCall){
        const responses = [];
        for(const fc of m.toolCall.functionCalls || []) responses.push({id: fc.id, name: fc.name, response: await this.runTool(fc.name, fc.args || {})});
        this.ws?.send(JSON.stringify({toolResponse:{functionResponses: responses}}));
      }
      if(m.goAway) this.status('Session ending soon…');
    }

    /* ---------- her actions ---------- */
    matchList(item){
      const k = String(item||'').toLowerCase();
      return LIST.find(it=>it.words.some(w=>k.includes(w))) || AVOID.find(it=>it.words.some(w=>k.includes(w)));
    }
    async runTool(name, a){
      const sc = this.scene, sm = sc?.stageManager;
      if(name === 'set_emotion'){
        sc?.express?.('krueger', EXPR[a.emotion] || 'neutral');
        // a cross face means she is reacting negatively: that costs health (charged once per turn)
        if(['annoyed','grumpy','angry','furious'].includes(a.emotion)) window.GameHealth?.negative('silly', 'Frau Krüger is annoyed');
        return {ok:true};
      }
      if(name === 'lose_patience'){
        const r = a.reason === 'small_talk' ? 'small_talk' : a.reason === 'dawdling' ? 'waiting' : 'silly';
        const reason = a.why_english || {small_talk:'Keep the conversation on the order.', english:'Try saying that in German.', rude:'Try a more polite request.', dawdling:'Take a breath and try a short answer.'}[a.reason] || 'Try a request that fits the bakery.';
        const charged = window.GameHealth?.negative(r, reason);
        if(charged) window.Dialogue?.feedback(this.learnerRow, {type:r==='silly'?'major':'minor', reason});
        return {ok:true, charged: !!charged};
      }
      if(name === 'serve_item'){
        const qty = Math.max(1, Math.round(Number(a.quantity) || 1));
        const hit = this.matchList(a.item);
        const onList = !!hit && LIST.includes(hit);
        if(hit){ this.served[hit.id] = (this.served[hit.id] || 0) + qty; }
        const over = onList && this.served[hit.id] > hit.need;
        const penalised = !onList || over;
        if(penalised){ window.Game?.addXp?.(-OFF_LIST_PENALTY, `${a.item}: not on Jonas’ list`); }
        if(sm && window.Agents?.ImageAgent){
          const def = await Agents.ImageAgent.resolve(Agents.ImageAgent.def(a.item, a.size_cm, a.item_english));
          sm.place('live-' + Agents.slug(a.item), def, {count: this.served[hit?.id] || qty, status:'on', from:{x:62, y:42}}).catch(()=>{});
        }
        this.renderList();
        const remaining = LIST.filter(it=>(this.served[it.id]||0) < it.need).map(it=>`${it.need - (this.served[it.id]||0)}× ${it.label}`);
        return {ok:true, on_jonas_list: onList && !over, still_missing: remaining};
      }
      if(name === 'reject_item'){
        this.patience = Math.max(0, this.patience - 15);
        sc?.express?.('krueger', 'annoyed');
        window.GameHealth?.negative('silly', `${a.item}? Not in a bakery.`);
        window.Game?.addXp?.(-REJECT_PENALTY, `${a.item}? Not in a bakery.`);
        window.Dialogue?.feedback(this.learnerRow, {type:'major', reason:'Ask for something the bakery sells.'});
        (window.RejectBubble ? RejectBubble.show(a.item, a.item_english, a.emoji) : this.rejectBubble(a.item, a.item_english));
        return {ok:true, your_patience: this.patience};
      }
      if(name === 'note_grammar_mistake'){
        window.GameHealth?.negative('grammar', 'grammar');
        window.Dialogue?.feedback(this.learnerRow, {type:'major', reason:a.explanation_english || 'Check the grammar in this phrase.', correction:a.correction});
        const box = $('#liveReview'); if(box){ const li = document.createElement('li'); li.textContent = `„${a.mistake}“ → „${a.correction}“${a.explanation_english ? ' — ' + a.explanation_english : ''}`; box.append(li); box.parentElement.hidden = false; }
        return {ok:true};
      }
      if(name === 'list_complete'){
        const done = LIST.every(it=>(this.served[it.id]||0) >= it.need);
        if(done && !this.bonusGiven){ this.bonusGiven = true; window.Game?.addXp?.(LIST_BONUS, 'Jonas’ list complete!'); }
        return {ok:true, verified: done};
      }
      return {ok:false, error:'unknown function'};
    }

    // ridiculous request: a tiny picture of it in a speech bubble next to her, crossed out
    async rejectBubble(item, english){
      const stage = $('#stage'); if(!stage) return;
      const b = document.createElement('div'); b.className = 'reject-bubble';
      const pic = document.createElement('div'); pic.className = 'rb-pic'; pic.textContent = '…';
      const x = document.createElement('span'); x.className = 'rb-x'; x.textContent = '✕';
      const cap = document.createElement('small'); cap.textContent = item;
      b.append(pic, x, cap); stage.append(b);
      setTimeout(()=>b.classList.add('show'), 20);
      // stay up until the picture is there (+3 s to look at it), at most 25 s
      let closed = false; const close = ()=>{ if(closed) return; closed = true; b.classList.remove('show'); setTimeout(()=>b.remove(), 400); };
      const cap12 = setTimeout(close, 25000);   // a brand-new drawing takes ~15 s
      try {
        const def = window.Agents ? await Agents.ImageAgent.resolve(Agents.ImageAgent.def(item, 10, english)) : null;
        let svgText = null;
        if(def?.svg) svgText = await fetch(def.svg).then(r=>r.ok ? r.text() : null);
        else if(def?.prompt){ const d = await fetch('/api/draw', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({prompt: def.prompt})}).then(r=>r.json()); svgText = d.svg; }
        if(svgText && window.Rig){ const svg = Rig.parse(svgText); svg.setAttribute('preserveAspectRatio','xMidYMid meet'); pic.replaceChildren(svg); }
        else pic.textContent = '?';
      } catch(e){ pic.textContent = '?'; }
      clearTimeout(cap12); setTimeout(close, 3000);
    }

    /* ---------- microphone up ---------- */
    async startMic(){
      this.micStream = await navigator.mediaDevices.getUserMedia({audio:{channelCount:1, echoCancellation:true, noiseSuppression:true, autoGainControl:true}});
      const AC = window.AudioContext || window.webkitAudioContext;
      this.micCtx = new AC();
      const src = this.micCtx.createMediaStreamSource(this.micStream);
      this.proc = this.micCtx.createScriptProcessor(2048, 1, 1);
      let pending = [], pendingLen = 0;
      this.proc.onaudioprocess = e => {
        if(this.ws?.readyState !== 1) return;
        const pcm = downsampleTo16k(e.inputBuffer.getChannelData(0), this.micCtx.sampleRate);
        pending.push(new Uint8Array(pcm)); pendingLen += pcm.byteLength;
        if(pendingLen >= 3200){   // ~100 ms
          const all = new Uint8Array(pendingLen); let o = 0; pending.forEach(c=>{ all.set(c, o); o += c.length; }); pending = []; pendingLen = 0;
          this.ws.send(JSON.stringify({realtimeInput:{audio:{data: b64(all.buffer), mimeType:'audio/pcm;rate=16000'}}}));
        }
      };
      src.connect(this.proc); this.proc.connect(this.micCtx.destination);
      window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:true}));
    }
    stopMic(){
      try{ this.proc?.disconnect(); this.micStream?.getTracks().forEach(t=>t.stop()); this.micCtx?.close(); }catch(e){}
      this.proc = null;
      window.dispatchEvent(new CustomEvent('sprachwelt-mic', {detail:false}));
    }

    /* ---------- her voice down ---------- */
    play(data){
      if(!this.outCtx){ this.outCtx = window.GameAudio?.context(); this.nextAt = 0; }
      if(!this.outCtx || window.Voice?.isMuted()) return;
      GameAudio.unlock();
      const i16 = new Int16Array(unb64(data)), f32 = new Float32Array(i16.length);
      for(let i=0;i<i16.length;i++) f32[i] = i16[i] / 0x8000;
      const buf = this.outCtx.createBuffer(1, f32.length, 24000); buf.copyToChannel(f32, 0);
      const src = this.outCtx.createBufferSource(); src.buffer = buf; src.connect(GameAudio.bus('dialogue'));
      const at = Math.max(this.outCtx.currentTime + 0.02, this.nextAt);
      src.start(at); this.nextAt = at + buf.duration;
      this.playing.add(src);
      if(this.playing.size === 1){ window.Dialogue?.speaker('krueger'); this.krueger?.rig?.talk(0); window.dispatchEvent(new CustomEvent('sprachwelt-speaking', {detail:true})); }
      src.onended = () => { src.disconnect(); if(this.playing.delete(src) && !this.playing.size){ this.krueger?.rig?.stopTalk(); window.dispatchEvent(new CustomEvent('sprachwelt-speaking', {detail:false})); } };
    }
    flush(){
      const hadSpeech = this.playing.size > 0;
      this.playing.forEach(s=>{ try{ s.stop(); }catch(e){} });
      this.playing.clear();
      if(this.outCtx) this.nextAt = this.outCtx.currentTime;
      this.krueger?.rig?.stopTalk();
      if(hadSpeech) window.dispatchEvent(new CustomEvent('sprachwelt-speaking', {detail:false}));
    }

    toggleUI(on){ const b = $('#liveBtn'); if(b){ b.textContent = on ? '■ End live talk' : '🎙 Talk live with Frau Krüger'; b.classList.toggle('on', on); } }
  }

  const live = new LiveTalk();
  window.addEventListener('sprachwelt-mute', event=>{ if(event.detail) live.flush(); });
  window.LiveTalk = live;
  document.addEventListener('DOMContentLoaded', init); if(document.readyState !== 'loading') init();
  function init(){
    const btn = $('#liveBtn'); if(!btn || btn.dataset.wired) return; btn.dataset.wired = '1';
    btn.onclick = () => live.state === 'idle' ? live.start().catch(e=>{ live.state = 'idle'; live.status('Could not start: ' + e.message); live.toggleUI(false); }) : live.stop();
    live.renderList();
  }
})();
