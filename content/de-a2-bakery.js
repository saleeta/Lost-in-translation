/* Lesson content: German A2, Level 1, "Die Bäckerei um die Ecke" (Goethe A2: Einkaufen, Essen & Trinken).
   Everything the learner can answer is authored here, so grading is always reliable.
   Free-text patterns (accept / mistakes) are matched against umlaut-folded lowercase text: ä→ae, ö→oe, ü→ue, ß→ss. */
window.LESSON_DE_A2_BAKERY = (function(){
  const P = 'assets/de-a2-l1/';

  const scene = {
    backdrop: P+'bakery.svg',
    foreground: /counter|door panel|door frame|base panel/i,
    standingLayout: true,
    counter: {x:34, y:60, w:32, h:26},
    surfaces: [{id:'counter', y:60.8, x1:35, x2:65}],   // fallback; measured from the drawing's "counter top" below
    surfaceLabel: /counter top/i,                         // items stand right ON the counter top, against the light wall
    requestSlot: {x:40, y:24, w:20, h:27},
    objectScale: 1.7,   // a bit larger than life so the breads read clearly on the counter
    cast: {
      krueger: {name:'Frau Krüger', set:'assets/cast/baker/', standing:'assets/cast/baker/standing.svg', heightCm:165,
                slot:{x:57,floor:89,w:19,h:48}, onStage:true, anchor:true, aliases:['Frau Krüger','Krüger'],
                bossForm:{svg:'assets/cast/baker/monster.svg', slot:{x:44,floor:89,w:32,h:62}}},
      jonas:   {name:'Jonas', set:'assets/cast/jonas/', memory:true, fixed:true,
                slot:{x:-5,y:24,w:18}, onStage:false, aliases:['Jonas']},
    },
    props: {
      broetchen:   {label:'Brötchen', words:['brötchen'], svg:P+'broetchen.svg', cm:12},
      roggenbrot:  {label:'Roggenbrot', words:['roggenbrot'], svg:P+'roggenbrot.svg', cm:24},
      brezel:      {label:'Brezel', words:['brezel'], svg:P+'brezel.svg', cm:18},
      laugenstange:{label:'Laugenstange', words:['laugenstange'], svg:P+'laugenstange.svg', cm:22},
      kuchen:      {label:'Kuchen', words:['kuchen'], svg:P+'kuchen.svg', cm:14},
      tasche:      {label:'Tasche', words:['tasche'], svg:P+'tasche.svg', cm:38},
    },
  };

  // the "Merken" review: one card per grammar point
  const points = {
    'read-neg':      {title:'Reading a "no"', rule:'„Kuchen esse ich nicht mehr“ = "I don\'t eat cake any more". Watch for nicht / kein / keine in notes and signs.'},
    'numbers':       {title:'Numbers in a list', rule:'vier Brötchen, zwei Brezeln, ein Roggenbrot: the number always comes right before the noun.'},
    'polite-order':  {title:'Ordering politely', rule:'In a shop: „Ich hätte gern …, bitte.“ or „Ich möchte …“. „Gib mir“ is du-form and sounds rude to a stranger.'},
    'akk-neut':      {title:'Akkusativ: das → ein', rule:'das Brot → Ich hätte gern ein Brot. Only der-words change (der → einen); das and die stay ein / eine.'},
    'plural-n':      {title:'Plural with -n', rule:'die Brezel → zwei Brezeln, die Laugenstange → zwei Laugenstangen. Feminine nouns ending in -e/-el/-er usually add -n.'},
    'akk-kein':      {title:'Akkusativ: der → keinen', rule:'der Kaffee → Ich trinke keinen Kaffee. Negate nouns with kein-, not nicht, and der-words become keinen.'},
    'listen-ausverkauft': {title:'ausverkauft', rule:'„Die Brezeln sind ausverkauft“ / „… sind aus“ = they are sold out. „leider“ (unfortunately) is your early warning.'},
    'komparativ':    {title:'Komparativ', rule:'frisch → frischer, billig → billiger, groß → größer. Add -er (short words often get an umlaut).'},
    'lieber':        {title:'gern → lieber → am liebsten', rule:'„Dann nehme ich lieber …“ = "Then I\'d rather have …". gern is irregular: lieber, am liebsten (never „gerner“).'},
    'numbers-price': {title:'Prices', rule:'„sieben Euro achtzig“ = 7,80 €. Euros first, then cents; Germans write a comma, not a point.'},
    'akk-fem':       {title:'Akkusativ: die → eine / keine', rule:'die Tüte → eine Tüte, die Tasche → keine Tasche. Feminine articles don\'t change in the Akkusativ.'},
    'perfekt-sein':  {title:'Perfekt with sein', rule:'Verbs of moving from A to B use sein: ich bin umgezogen, ich bin gekommen, ich bin gefahren.'},
    'perfekt-haben': {title:'Perfekt with haben', rule:'Most verbs, especially with an object, use haben: ich habe Kisten ausgepackt.'},
    'dativ-mit':     {title:'mit + Dativ', rule:'mit always takes the Dativ: die U-Bahn → mit der U-Bahn, das Rad → mit dem Rad.'},
  };

  const quests = [
    { id:'q1', title:'Jonas’ Zettel', goal:'Read the shopping note', skills:['vocab'], steps:[
      { id:'q1s1', type:'note', ask:'Na, Jonas hat Ihnen einen Zettel gegeben? Was sollen Sie NICHT kaufen?', skills:['vocab'], point:'read-neg',
        note:{from:'Jonas', text:'Hey! Kannst du bitte zum Bäcker gehen? Wir brauchen vier Brötchen, zwei Brezeln und ein Roggenbrot. Kuchen esse ich nicht mehr – ich mache jetzt Sport! 💪\nDanke! Jonas'},
        prompt:'Was sollst du NICHT kaufen? (What should you NOT buy?)',
        choices:[{t:'Kuchen', ok:true}, {t:'Brötchen', fb:'Brötchen are on the list: „vier Brötchen“.'}, {t:'Roggenbrot', fb:'„ein Roggenbrot“ is on the list.'}],
        hint:'Look for „nicht“ in the note.' },
      { id:'q1s2', type:'note', ask:'Und wie viele Brezeln brauchen Sie?', skills:['vocab'], point:'numbers',
        prompt:'Wie viele Brezeln brauchst du? (How many pretzels?)',
        choices:[{t:'zwei', ok:true}, {t:'vier', fb:'Vier is the number of Brötchen.'}, {t:'eine', fb:'Read again: „zwei Brezeln“.'}],
        hint:'The number comes right before „Brezeln“.' },
    ]},
    { id:'q2', title:'Bestellen wie ein Profi', goal:'Order everything politely', skills:['speaking','grammar'], steps:[
      { id:'q2s1', type:'choice', skills:['speaking','grammar'], point:'polite-order',
        npc:[{who:'krueger', text:"Guten Morgen! Was darf's sein?"}],
        prompt:'Answer Frau Krüger and order the bread rolls.',
        choices:[
          {t:'Hallo, gib mir vier Brötchen.', fb:'Too direct, and „gib“ is the du-form. In a shop you say Sie: „Ich hätte gern …“.'},
          {t:'Guten Morgen! Ich hätte gern vier Brötchen, bitte.', ok:true},
          {t:'Guten Abend! Ich möchte vier Brötchen kaufen haben.', fb:'It\'s morning, and „kaufen haben“ isn\'t German. Just: „Ich möchte vier Brötchen.“'}],
        say:true, hint:'Polite orders start with „Ich hätte gern …“.' },
      { id:'q2s2', type:'tiles', skills:['grammar'], point:'akk-neut',
        npc:[{who:'krueger', text:'Gerne. Und sonst noch etwas?'}],
        prompt:'Build the sentence: order the rye bread (das Roggenbrot).',
        answer:'Ich hätte gern ein Roggenbrot', extra:['einen','eine'],
        mistakes:[{has:'einen', fb:'das Roggenbrot is neuter: das → ein. Only der-words become „einen“.'},
                  {has:'eine', fb:'„eine“ is for die-words. das Roggenbrot → ein Roggenbrot.'}],
        say:'Ich hätte gern ein Roggenbrot.', hint:'das Brot → ein Brot.' },
      { id:'q2s3', type:'gap', skills:['grammar','vocab'], point:'plural-n',
        npc:[{who:'krueger', text:'Ein Roggenbrot, sehr gern. Noch etwas?'}],
        prompt:'Order the pretzels on Jonas\' list.',
        sentence:'Und zwei ___, bitte.', choices:[{t:'Brezeln', ok:true}, {t:'Brezel', fb:'One Brezel, two Brezeln: the plural adds -n.'}, {t:'Brezels', fb:'German plurals rarely take -s. die Brezel → die Brezeln.'}],
        say:true, hint:'die Brezel → zwei Brezel_' },
      { id:'q2s4', type:'speak', skills:['speaking','grammar'], point:'akk-kein',
        npc:[{who:'krueger', text:'Möchten Sie auch einen Kaffee?'}],
        prompt:'Say no thanks: you don\'t drink coffee. (Say it, or type it.)',
        model:'Nein danke, ich trinke keinen Kaffee.',
        accept:['nein.*keinen kaffee', 'nein danke'],
        mistakes:[{re:'\\bkein kaffee', fb:'der Kaffee → keinen Kaffee. In the Akkusativ, der-words get -en.', point:'akk-kein'},
                  {re:'nicht (einen )?kaffee', fb:'Negate a noun with „kein-“, not „nicht“: „keinen Kaffee“.', point:'akk-kein'},
                  {re:'^ja\\b', fb:'You wanted to say no. Start with „Nein, danke …“.'}],
        hint:'Nein danke, ich trinke k____ Kaffee.' },
    ]},
    { id:'q3', title:'Leider ausverkauft!', goal:'Understand the bad news and choose another item', skills:['listening','grammar'], steps:[
      { id:'q3s1', type:'listen', ask:'Haben Sie mich verstanden? Was ist das Problem?', skills:['listening'], point:'listen-ausverkauft',
        npc:[{who:'krueger', text:'Oh, tut mir leid! Die Brezeln sind leider schon ausverkauft.', hide:true}],
        prompt:'Listen. What is the problem?',
        choices:[{t:'Es gibt keine Brezeln mehr.', ok:true}, {t:'Die Brezeln sind zu teuer.', fb:'She didn\'t mention a price. Listen for „ausverkauft“.'}, {t:'Die Bäckerei macht gleich zu.', fb:'The shop is open. Listen again: „… sind leider schon ausverkauft“.'}],
        hint:'„ausverkauft“ = sold out.' },
      { id:'q3s2', type:'listen', ask:'Und warum sollen Sie die Laugenstangen nehmen?', skills:['listening','grammar'], point:'komparativ',
        npc:[{who:'krueger', text:'Aber ich habe noch Laugenstangen. Die sind heute sogar frischer – ganz warm aus dem Ofen!', hide:true}],
        prompt:'Why should you take the Laugenstangen?',
        choices:[{t:'Sie sind frischer.', ok:true}, {t:'Sie sind billiger.', fb:'billiger = cheaper. She said „frischer“: fresher.'}, {t:'Sie sind größer.', fb:'größer = bigger. She said „frischer“.'}],
        hint:'frisch → frisch_r' },
      { id:'q3s3', type:'gap', ask:'Also? Was nehmen Sie jetzt?', skills:['grammar'], point:'lieber',
        prompt:'Accept the alternative.',
        sentence:'Gut, dann nehme ich ___ zwei Laugenstangen.', choices:[{t:'lieber', ok:true}, {t:'gerner', fb:'gern is irregular: gern → lieber → am liebsten. „gerner“ doesn\'t exist.'}, {t:'am liebsten', fb:'„am liebsten“ means "most of all". Here you need "rather": lieber.'}],
        say:true, hint:'gern → l_____ → am liebsten' },
    ]},
    { id:'q4', title:'Das macht …', goal:'Understand the price and pay the exact amount', skills:['listening','vocab'], steps:[
      { id:'q4s1', type:'listen', ask:'Also, wie viel kostet das?', skills:['listening','vocab'], point:'numbers-price',
        npc:[{who:'krueger', text:'Vier Brötchen, ein Roggenbrot und zwei Laugenstangen. Das macht zusammen sieben Euro achtzig.', hide:true}],
        prompt:'How much is it?',
        choices:[{t:'7,80 €', ok:true}, {t:'8,70 €', fb:'achtzig is 80, siebzig is 70. „sieben Euro achtzig“ = 7,80 €.'}, {t:'17,80 €', fb:'siebzehn would be 17. She said „sieben“.'}, {t:'7,18 €', fb:'achtzehn is 18, achtzig is 80.'}],
        hint:'Euros first, then cents.' },
      { id:'q4s2', type:'pay', ask:'Haben Sie es passend?', skills:['vocab'], point:'numbers-price', amount:7.80,
        prompt:'Pay exactly 7,80 €. Tap coins to put them on the counter.', hint:'5 € + 2 € + 50 ct + 20 ct + 10 ct' },
      { id:'q4s3', type:'choice', skills:['speaking','grammar'], point:'akk-fem',
        npc:[{who:'krueger', text:'Danke schön. Brauchen Sie eine Tüte?'}],
        prompt:'You brought your own bag. Answer her.',
        choices:[{t:'Nein danke, ich habe eine Tasche dabei.', ok:true},
                 {t:'Ja, ich brauche einen Tüte.', fb:'die Tüte → eine Tüte (feminine stays eine). And you have your own bag!', point:'akk-fem'},
                 {t:'Nein, ich habe keinen Tasche.', fb:'die Tasche → keine Tasche. Feminine: keine, not keinen.', point:'akk-fem'}],
        say:true, hint:'die Tasche → eine Tasche' },
    ]},
    { id:'q5', title:'Ein kleiner Plausch', goal:'Small talk about your weekend', skills:['grammar','speaking'], steps:[
      { id:'q5s1', type:'choice', skills:['grammar','speaking'], point:'perfekt-sein',
        npc:[{who:'krueger', text:'Sie sind neu hier, oder? Was haben Sie am Wochenende gemacht?'}],
        prompt:'Tell her you moved to Berlin.',
        choices:[{t:'Ich bin nach Berlin umgezogen.', ok:true},
                 {t:'Ich habe nach Berlin umgezogen.', fb:'umziehen (moving from A to B) takes sein: ich bin umgezogen.'},
                 {t:'Ich umziehe gestern nach Berlin.', fb:'For the past, use the Perfekt: „ich bin … umgezogen“. umziehen is also separable.'}],
        say:true, hint:'Moving from A to B → sein.' },
      { id:'q5s2', type:'gap', skills:['grammar'], point:'perfekt-haben',
        npc:[{who:'krueger', text:'Ach, wie schön! Und, alles schon ausgepackt?'}],
        prompt:'Complete the sentence.',
        sentence:'Am Sonntag ___ ich den ganzen Tag Kisten ausgepackt.', choices:[{t:'habe', ok:true}, {t:'bin', fb:'auspacken has an object (Kisten) and no movement: haben, not sein.'}, {t:'hat', fb:'hat is for er/sie/es. With ich: habe.'}],
        say:true, hint:'auspacken + object → haben' },
      { id:'q5s3', type:'speak', skills:['speaking','grammar'], point:'perfekt-sein',
        npc:[{who:'krueger', text:'Und wie sind Sie heute hierhergekommen?'}],
        prompt:'Say that you came by U-Bahn. (Say it, or type it.)',
        model:'Ich bin mit der U-Bahn gekommen.',
        accept:['bin mit der u ?bahn (gekommen|gefahren)', '^mit der u ?bahn'],
        mistakes:[{re:'habe .*(gekommen|gefahren)', fb:'kommen and fahren take sein: „ich bin … gekommen“.', point:'perfekt-sein'},
                  {re:'mit (die|den|das) u ?bahn', fb:'mit + Dativ: die U-Bahn → mit der U-Bahn.', point:'dativ-mit'}],
        hint:'Ich bin mit d__ U-Bahn gekommen.' },
    ]},
  ];

  const intro = [
    {who:'jonas', text:'Hey! Can you go to the bakery for me? I left you a note.', enter:true},
    {who:'jonas', text:'Frau Krüger is super nice. But she is strict about grammar!', leave:true},
  ];
  const outro = [{who:'krueger', text:'Herzlich willkommen im Kiez! Bis morgen!'}];

  /* ---------- boss: "Frau Krüger und die letzte Brezel" ---------- */
  const boss = {
    title:'Frau Krüger und die letzte Brezel',
    intro:[
      {who:'krueger', text:'Halt! Die letzte Brezel gehört mir!'},
      {who:'jonas', text:'Oh no. I am getting popcorn.', enter:true},
    ],
    powerUp:'Jetzt wird’s heiß!',
    taunts:[
      [
        {text:'Oh nein! Mein Brot weint!', clip:'hit-1.mp3'},
        {text:'Huch! Mein Brot hat gepupst!', clip:'hit-1-bread.mp3'},
      ],
      [
        {text:'Mein Brot kann das besser!', clip:'hit-2.mp3'},
        {text:'Wer hat meinem Toast eine Hose angezogen?!', clip:'hit-2-toast.mp3'},
      ],
      [
        {text:'Jetzt reicht’s! Mein Brot ist sauer!', clip:'hit-3.mp3'},
        {text:'Aua! Meine Brezel beißt mich!', clip:'hit-3-brezel.mp3'},
      ],
    ],
    jonas:['Psst… it is „einen“! I think.', 'I would have just taken cake.', 'You can do this! …Maybe.', 'By the way, I do not do sports any more.'],
    victory:{who:'krueger', text:'Die Grammatik ist knusprig. Die Brezel gehört dir.'},
    defeat:{who:'krueger', text:'Noch nicht ganz. Wir üben kurz, dann versuchen wir es nochmal!'},
    // a skill maps to the phase that trains it; the triggering skill's phase comes first
    phaseForSkill:{grammar:'rush', vocab:'receipt', listening:'ausverkauft', speaking:'receipt'},
    phases:{
      rush:{ title:'The Order Rush', blurb:'She shouts the order at you. Ears open, voice ready - answer before she loses patience!', seconds:25,
        duel:{ prompts:[
          {type:'food', word:'Brezel', food:true},
          {type:'truefalse', sentence:'Das heißt: der Brötchen.', correct:false},
          {type:'repeat', sentence:'Ich hätte gern drei Brötchen.'},
        ]},
        steps:[{ id:'b-rush', type:'tiles', skills:['grammar'], point:'akk-kein',
          npc:[{who:'krueger', text:'Schnell! Drei Brötchen und einen Kaffee. Bestell das! Ich warte nicht ewig!'}],
          prompt:'Build the order: three bread rolls and one coffee (der Kaffee).',
          answer:'Ich hätte gern drei Brötchen und einen Kaffee', extra:['ein','eine','Brötchens'],
          mistakes:[{has:'ein Kaffee', fb:'der Kaffee → einen Kaffee in the Akkusativ.'}, {has:'eine', fb:'„eine“ is for die-words. der Kaffee → einen.'}, {has:'Brötchens', fb:'das Brötchen → die Brötchen: no -s in the plural.'}],
          say:'Ich hätte gern drei Brötchen und einen Kaffee.' },
        { id:'b-rush2', type:'speak', skills:['speaking'], point:'akk-kein',
          npc:[{who:'krueger', text:'Und jetzt laut! Ohne Ähm!'}],
          prompt:'Now say the order out loud, in one go: three rolls and one coffee. (Hesitate, stutter or say „ähm“ and she punches.)',
          model:'Ich hätte gern drei Brötchen und einen Kaffee.',
          accept:['(haette gern|moechte) drei broetchen und einen kaffee'],
          mistakes:[{re:'\\bein kaffee', fb:'der Kaffee → einen Kaffee in the Akkusativ.', point:'akk-kein'},
                    {re:'broetchens', fb:'das Brötchen → drei Brötchen: no -s in the plural.'}] }]},
      ausverkauft:{ title:'Ausverkauft!', blurb:'Listen closely: she speaks, you answer. Every wrong word costs courage.', seconds:30,
        duel:{ prompts:[
          {type:'food', word:'Mohnbrötchen', food:true},
          {type:'truefalse', sentence:'Das heißt: ein Roggenbrot.', correct:true},
          {type:'repeat', sentence:'Dann nehme ich lieber zwei Laugenstangen.'},
        ]},
        steps:[
          { id:'b-aus1', type:'listen', ask:'Na? Was ist ausverkauft?', skills:['listening'], point:'listen-ausverkauft',
            npc:[{who:'krueger', text:'Die Mohnbrötchen sind ausverkauft! Aber Sesambrötchen habe ich noch.', hide:true}],
            prompt:'What is sold out?',
            choices:[{t:'die Mohnbrötchen', ok:true}, {t:'die Sesambrötchen', fb:'Sesambrötchen are still there: „… habe ich noch“.'}, {t:'die Brezeln', fb:'Listen again: Mohnbrötchen.'}] },
          { id:'b-aus2', type:'gap', ask:'Und? Was nehmen Sie stattdessen? Schnell!', skills:['grammar'], point:'lieber', prompt:'Choose the polite alternative.',
            sentence:'Dann nehme ich ___ zwei Sesambrötchen.', choices:[{t:'lieber', ok:true}, {t:'gerner', fb:'gern → lieber → am liebsten.'}, {t:'am liebsten', fb:'Here you need "rather": lieber.'}], say:true }]},
      receipt:{ title:'The Final Receipt', blurb:'The last round: hear it, say it, pay it. No second chances.', seconds:40,
        duel:{ prompts:[
          {type:'food', word:'Kassenbon', food:false},
          {type:'truefalse', sentence:'Das heißt: einen Kaffee.', correct:true},
          {type:'repeat', sentence:'Nein danke, ich brauche keinen Kaffee.'},
        ]},
        steps:[
          { id:'b-rec1', type:'pay', ask:'Zahlen! Genau, nicht mehr und nicht weniger!', skills:['vocab'], point:'numbers-price', amount:13.50,
            npc:[{who:'krueger', text:'Das macht dreizehn Euro fünfzig.', hide:true}],
            prompt:'Listen and pay exactly.' },
          { id:'b-rec2', type:'choice', skills:['speaking','grammar'], point:'akk-kein',
            npc:[{who:'krueger', text:'Und den Kassenbon? Ja oder nein? Ich habe nicht den ganzen Tag Zeit!'}],
            prompt:'You don\'t need the receipt.',
            choices:[{t:'Nein danke, den brauche ich nicht.', ok:true}, {t:'Nein danke, ich brauche kein Kassenbon.', fb:'der Kassenbon → keinen Kassenbon.'}, {t:'Nein, ich nicht brauche.', fb:'The verb comes second: „Ich brauche ihn nicht.“'}],
            say:true }]},
    },
  };

  return {id:'de-a2-l1', language:'Deutsch', level:'A2', title:'Die Bäckerei um die Ecke', next:'Die WG-Besichtigung', scene, points, quests, intro, outro, boss};
})();
