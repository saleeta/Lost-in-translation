/* Optional bakery exploration. This is the only live Espresso path in the game.
   All NPC words, emotions, and reactions here are authored for German A2. */
(function(){
  'use strict';
  const lesson=window.LESSON_DE_A2_BAKERY;
  const form=document.getElementById('requestForm');
  if(!form||!lesson||lesson.level!=='A2')return;
  const input=document.getElementById('requestItem');
  const cue=name=>window.GameAudio?.play(name);
  const micState=on=>window.dispatchEvent(new CustomEvent('sprachwelt-mic',{detail:on}));
  const status=document.getElementById('requestStatus');
  const mic=document.getElementById('requestMic');
  const ask=form.querySelector('button[type=submit]');
  const approved={
    krueger:{
      available:{expression:'happy',line:'Ja, das haben wir. Sonst noch etwas?'},
      unavailable:{expression:'confused',line:'Nein! So etwas verkaufen wir hier nicht. Mein Ofen ist kein Zauberer!'},
      cat:{expression:'confused',line:'Eine Katze? Nein! Hier gibt es nur Brot.'}
    },
    jonas:{
      available:{expression:'happy',line:'Super! Jetzt habe ich Hunger.'},
      unavailable:{expression:'surprised',line:'Das ist eine Bäckerei. Ich wollte nur Frühstück!'}
    }
  };
  let busy=false,arming=false,recorder=null;
  const normalize=text=>text.trim().replace(/^(?:ein|eine|einen|der|die|das|a|an)\s+/i,'').trim();
  const slug=text=>text.toLocaleLowerCase('de').normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/ß/g,'ss').replace(/[^a-z]+/g,'-').replace(/^-|-$/g,'');
  const knownItem=name=>Object.entries(lesson.scene.props).find(([,p])=>[p.label,...p.words].some(w=>w.toLocaleLowerCase('de')===name.toLocaleLowerCase('de')));
  const available=()=>!document.getElementById('overlay')?.classList.contains('show')&&!document.body.classList.contains('boss-mode');

  form.addEventListener('submit',async event=>{
    event.preventDefault();
    if(busy||arming||recorder)return;
    if(!available()){status.textContent='Finish the current screen, then ask Frau Krüger.';return;}
    const name=normalize(input.value);
    if(!/^[\p{L}][\p{L} -]{0,31}$/u.test(name)){cue('retry');status.textContent='Enter one item name, up to 32 letters.';return;}
    const scene=document.getElementById('stage')?.sprachweltController;
    if(!scene){status.textContent='The bakery is still loading.';return;}
    busy=true;ask.disabled=true;mic.disabled=true;
    cue('select');
    status.textContent='Frau Krüger is thinking…';
    try{
      if(window.Agents){
        // the scene agent (Gemini) judges whether the request makes sense in a bakery; the picture loads in parallel
        const r=await (Agents.requestViaAgent||Agents.handleRequest)(scene,name,{who:'krueger'});
        if(r.stale)return;
        cue(r.verdict.valid?'correct':'retry');
        status.textContent=(r.verdict.valid?'✓ Makes sense here. ':'✕ Doesn\'t fit the bakery. ')+(r.verdict.reason||'')+(r.verdict.source&&r.verdict.source!=='agent'?' (offline rules)':'');
      } else {
        const known=knownItem(name);
        const castLine=window.Cast?Cast.line('krueger',known?'available':'offMenu',{item:name}):null;
        await scene.line({speaker:'you',text:`Haben Sie „${name}“?`});
        await scene.line({speaker:'krueger',text:castLine?castLine.text:approved.krueger.unavailable.line,cues:{expr:{krueger:castLine?castLine.expr:'confused'}}});
        cue(known?'correct':'retry');
      }
      input.value='';
    }catch(error){cue('retry');status.textContent='The request could not be shown. Try again.';}
    finally{busy=false;ask.disabled=false;mic.disabled=!window.Voice?.canListen?.();}
  });

  mic.disabled=!window.Voice?.canListen?.();
  setTimeout(()=>{if(!busy)mic.disabled=!window.Voice?.canListen?.();},1800);
  mic.addEventListener('click',async()=>{
    if(busy||arming)return;
    if(recorder){
      const current=recorder;recorder=null;mic.textContent='🎤';
      try{input.value=normalize(await current.stop());status.textContent=input.value?'Press Ask to request it.':'I did not hear an item.';}
      catch(error){status.textContent='Speech input failed. Type the item instead.';}
      finally{micState(false);}
      return;
    }
    if(!available())return;
    arming=true;micState(true);
    try{recorder=await Voice.listen();mic.textContent='■';status.textContent='Listening for an item name…';}
    catch(error){micState(false);cue('retry');status.textContent='Speech input is unavailable. Type the item instead.';}
    finally{arming=false;}
  });
})();
