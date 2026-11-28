/* Tier-Mix combines the silhouette animal with exactly one guessed subject. */
(function(){
  const objects = [
    ['Toaster','silver toaster','head','chrome toaster face with two knobs'],
    ['Regenschirm','yellow umbrella','crest','yellow umbrella canopy with ribs and no handle','Schirm'],
    ['Fahrrad','red bicycle','wheels','bicycle wheel with silver spokes and a red hub','Rad','Fahrräder','fahrad'],
    ['Auto','red car','wheels','car tire and silver hubcap','Autos'],
    ['Rakete','rocket','tail','red rocket booster with two fins and a silver nozzle','Raketen'],
    ['Pizza','slice of pizza','coat','pizza crust and melted cheese with tomato slices','Pizzas','Pizzen'],
    ['Brot','loaf of bread','coat','golden baked bread crust','Brote','Laib Brot'],
    ['Baguette','baguette','coat','baguette','Baguettes'],
    ['Banane','banana','tail','curved yellow banana with a brown stem','Bananen'],
    ['Schuh','red sneaker','feet','red sneaker with white laces','Schuhe'],
    ['Tasse','blue teacup','head','blue teacup with a large loop handle','Tassen','Teetasse'],
    ['Uhr','alarm clock','head','round clock face with thick hands','Uhren','Wecker'],
    ['Gitarre','acoustic guitar','tail','acoustic guitar neck with strings and tuning pegs','Gitarren'],
  ];
  const objectWords = new Map(objects.flatMap(([name,english,layout,feature,...forms])=>{
    const guess = {name,english,layout,feature,kind:'thing'};
    return [name,...forms].map(form=>[Scoring.norm(form),guess]);
  }));
  const features = {
    butterfly:'large colorful butterfly wings attached to its shoulders',
    bird:'feathered bird wings attached to its shoulders',
    chicken:'a red chicken comb and feathered tail',
    fish:'fish fins and a fin-shaped tail',
    frog:'webbed frog feet and round frog eyes',
    fox:'a bushy orange fox tail with a white tip',
    giraffe:'a long giraffe neck and brown giraffe spots',
    lion:'a lion head with a thick golden mane replacing the original head at the neck',
    mouse:'round mouse ears and a thin mouse tail',
    turtle:'a domed turtle shell on its back',
    zebra:'bold black-and-white zebra stripes',
    tiger:'orange-and-black tiger stripes',
    pig:'a round pig snout and a curly pig tail',
  };

  function guessPhrase(heard){
    return Scoring.norm((heard || '').replace(/’/g,"'"))
      .replace(/^ich (?:glaube|denke|sage) /,'')
      .replace(/^(?:(?:(?:der|die|das) )?[a-z]+ ist|it ?s|it is|the [a-z]+ is|vielleicht) /,'')
      .replace(/^(?:ein|eine|einen|der|die|das|a|an) /,'')
      .replace(/^katz$/,'katze');
  }

  function lookup(phrase){
    return objectWords.get(phrase);
  }

  function prompt(body, guessed){
    const subject = guessed.english.toLowerCase();
    if(subject==='butterfly') return `One playful ${body.english} with ${features.butterfly}, the ${body.english} body clearly recognizable, full body side view, isolated on a transparent background, no text.`;
    const feature = Object.hasOwn(features,subject) ? features[subject] :
      `a large, unmistakable ${subject} head replacing its head, joined directly at the neck`;
    return `One comical ${body.english} with ${feature}. Show one joined creature, full-body side view, flat vector game sprite, isolated on transparent background, no text.`;
  }

  // Attachment boxes are measured on the approved animal sprites, in fractions of
  // their original canvases. The head masks can also isolate a head for animal swaps.
  const heads = {
    cat:{mask:[[.5,0],[.80,0],[.80,.46],[.64,.46],[.51,.36]], x:.63, bottom:.48, width:.34, height:.46},
    dog:{mask:[[.40,0],[.72,0],[.72,.36],[.64,.39],[.45,.30],[.40,.26]], x:.55, bottom:.39, width:.34, height:.37},
    elephant:{mask:[[.57,0],[1,0],[1,.86],[.68,.86],[.65,.46],[.57,.40]], x:.71, bottom:.45, width:.43, height:.38},
    duck:{mask:[[.60,0],[1,0],[1,.22],[.60,.22]], x:.71, bottom:.26, width:.38, height:.24},
    rabbit:{mask:[[.49,0],[1,0],[1,.53],[.80,.53],[.60,.40],[.55,.31],[.49,.30]], x:.74, bottom:.51, width:.43, height:.46},
    horse:{mask:[[0,0],[.24,0],[.30,.10],[.28,.20],[.21,.25],[0,.28]], x:.17, bottom:.26, width:.33, height:.25},
  };
  const anatomy = {
    // Feature anchors use [center x, center y, width, height, rotation].
    cat:{feet:[[.28,.91],[.55,.93],[.64,.91]], coat:[.39,.59,.37,.40,-.62], crest:[.64,.12,.26,.17,0],
      tail:{box:[.17,.80,.32,.24,.45], mask:[[0,.81],[.27,.81],[.26,.92],[.24,1],[0,1]]}},
    dog:{feet:[[.33,.91],[.48,.92],[.62,.91]], coat:[.40,.58,.39,.38,-.72], crest:[.56,.115,.27,.17,0],
      tail:{box:[.20,.70,.36,.27,.35], mask:[[0,.74],[.24,.74],[.285,.81],[.27,.93],[0,.98]]}},
    elephant:{feet:[[.19,.83],[.35,.85],[.48,.87],[.61,.85]], coat:[.36,.46,.46,.39,-.16], crest:[.69,.125,.29,.17,0],
      tail:{box:[.115,.59,.22,.27,.55], mask:[[0,.57],[.15,.57],[.15,.77],[0,.77]]}},
    duck:{feet:[[.40,.91],[.49,.94]], coat:[.42,.56,.54,.32,-.31], crest:[.72,.115,.24,.16,0],
      tail:{box:[.19,.66,.36,.26,-.28], mask:[[0,.72],[.12,.67],[.22,.72],[.12,.83],[0,.88]]}},
    rabbit:{feet:[[.37,.93],[.67,.93]], coat:[.43,.64,.51,.38,-.29], crest:[.66,.17,.31,.24,0],
      tail:{box:[.15,.77,.30,.24,.41], mask:[[0,.75],[.15,.75],[.19,.88],[.14,1],[0,1]]}},
    horse:{feet:[[.30,.93],[.36,.94],[.76,.93],[.85,.93]], coat:[.54,.45,.55,.27,0], crest:[.18,.11,.25,.17,0],
      tail:{box:[.87,.48,.26,.27,.67], mask:[[.86,.25],[1,.23],[1,.82],[.91,.79],[.89,.58],[.86,.43]]}},
  };

  async function loadArt(src){
    const image = new Image();
    image.src = src;
    await image.decode();
    return image;
  }

  function canvasFor(image, maxSize){
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, maxSize / Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width = Math.max(1,Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1,Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image,0,0,canvas.width,canvas.height);
    return canvas;
  }

  function visibleBounds(canvas){
    const {width,height} = canvas;
    const {data} = canvas.getContext('2d').getImageData(0,0,width,height);
    let left = width, right = -1, top = height, bottom = -1;
    for(let y=0;y<height;y++){
      for(let x=0;x<width;x++){
        if(data[(y*width+x)*4+3]<16) continue;
        left = Math.min(left,x);
        right = Math.max(right,x);
        top = Math.min(top,y);
        bottom = Math.max(bottom,y);
      }
    }
    if(right<left) throw new Error('Empty object sprite');
    return {left,top,width:right-left+1,height:bottom-top+1};
  }

  function tracePart(ctx, mask){
    const {width,height} = ctx.canvas;
    ctx.beginPath();
    const [[x,y],...edges] = mask;
    ctx.moveTo(x*width,y*height);
    for(const [x,y] of edges) ctx.lineTo(x*width,y*height);
    ctx.closePath();
  }

  function maskSprite(canvas, mask, keep){
    const ctx = canvas.getContext('2d');
    ctx.globalCompositeOperation = keep ? 'destination-in' : 'destination-out';
    tracePart(ctx,mask);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  async function featureArt(guess, layout, drawSvg, signal){
    if(guess.art){
      const canvas = canvasFor(await loadArt(guess.art),512);
      maskSprite(canvas,heads[guess.english].mask,true);
      return canvas;
    }
    const feature = guess.feature || (layout==='wheels' ? `${guess.english} wheel` : guess.english);
    const description = layout==='wheels' ? `${feature}. One wheel shown face-on, isolated on transparent background, no chassis.` :
      `${feature}. One complete object, flat vector game sprite isolated on transparent background, no text.`;
    const art = await drawFeature(description,drawSvg,signal);
    if(layout==='wheels'){
      const {width,height} = visibleBounds(art);
      if(Math.max(width/height,height/width)>1.4) throw new Error('Expected one circular wheel');
    }
    return art;
  }

  async function drawFeature(description, drawSvg, signal){
    const svg = await drawSvg(description,signal);
    signal.throwIfAborted();
    const svgUrl = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    try { return canvasFor(await loadArt(svgUrl),512); }
    finally { URL.revokeObjectURL(svgUrl); }
  }

  function turnSideways(sprite, bounds, clockwise){
    const canvas = document.createElement('canvas');
    canvas.width = bounds.height;
    canvas.height = bounds.width;
    const ctx = canvas.getContext('2d');
    ctx.translate(clockwise ? canvas.width : 0,clockwise ? 0 : canvas.height);
    ctx.rotate(clockwise ? Math.PI/2 : -Math.PI/2);
    ctx.drawImage(sprite,bounds.left,bounds.top,bounds.width,bounds.height,0,0,bounds.width,bounds.height);
    return canvas;
  }

  function attach(scene, sprite, bounds, box){
    const {width,height} = scene;
    const scale = Math.min(box.width*width/bounds.width,box.height*height/bounds.height);
    const w = bounds.width*scale, h = bounds.height*scale;
    const y = box.bottom === undefined ? box.y*height-h/2 : box.bottom*height-h;
    const ctx = scene.getContext('2d');
    ctx.save();
    if(box.behind) ctx.globalCompositeOperation = 'destination-over';
    ctx.translate(box.x*width,y+h/2);
    ctx.rotate(box.angle || 0);
    ctx.drawImage(sprite,bounds.left,bounds.top,bounds.width,bounds.height,-w/2,-h/2,w,h);
    ctx.restore();
  }

  function applyCoat(scene, sprite, bounds, [x,y,width,height,angle]){
    const w = width*scene.width, h = height*scene.height;
    const ctx = scene.getContext('2d');
    ctx.save();
    ctx.translate(x*scene.width,y*scene.height);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.ellipse(0,0,w/2,h/2,0,0,2*Math.PI);
    ctx.clip();
    // Borrow the object's surface while preserving the animal silhouette.
    ctx.globalCompositeOperation = 'source-atop';
    ctx.drawImage(sprite,bounds.left,bounds.top,bounds.width,bounds.height,-w*.63,-h*.72,w*1.26,h*1.44);
    ctx.restore();
  }

  function replaceFeet(scene, sprite, bounds, feet){
    const {width,height} = scene;
    const ctx = scene.getContext('2d');
    const size = feet.length>=4 ? .10 : .122;
    for(const [x,y] of feet) ctx.clearRect((x-size*.47)*width,(y-.02)*height,size*.94*width,.12*height);
    for(const [x,y] of feet){
      attach(scene,sprite,bounds,{x,y:y+.005,width:size,height:size*width/height});
    }
  }

  async function render(body, guess, drawSvg, signal){
    if(!guess.art && guess.kind!=='thing'){
      return new Blob([await drawSvg(prompt(body,guess),signal)],{type:'image/svg+xml'});
    }
    const layout = guess.art ? 'head' : guess.layout || 'coat';
    const [animal,art] = await Promise.all([loadArt(body.art),featureArt(guess,layout,drawSvg,signal)]);
    signal.throwIfAborted();
    let sprite = art, bounds = visibleBounds(sprite);
    const scene = canvasFor(animal,1024);
    const parts = anatomy[body.english];
    if((layout==='coat' || layout==='tail') && bounds.height>bounds.width*1.16){
      sprite = turnSideways(sprite,bounds,layout==='tail' && body.english!=='horse');
      bounds = {left:0,top:0,width:sprite.width,height:sprite.height};
    }
    if(layout==='head'){
      const head = heads[body.english];
      maskSprite(scene,head.mask,false);
      attach(scene,sprite,bounds,head);
    } else if(layout==='wheels' || layout==='feet'){
      replaceFeet(scene,sprite,bounds,parts.feet);
    } else if(layout==='tail' || layout==='crest'){
      const [x,y,width,height,angle] = layout==='tail' ? parts.tail.box : parts.crest;
      if(layout==='tail') maskSprite(scene,parts.tail.mask,false);
      else scene.getContext('2d').clearRect((x-width*.45)*scene.width,0,width*.9*scene.width,y*scene.height);
      attach(scene,sprite,bounds,{x,y,width,height,angle,behind:layout==='tail'});
    } else {
      applyCoat(scene,sprite,bounds,parts.coat);
    }
    return new Promise((resolve,reject)=>scene.toBlob(blob=>blob ? resolve(blob) : reject(new Error('Could not combine sprites'))));
  }

  window.AnimalFusion = {guessPhrase,lookup,render};
})();
