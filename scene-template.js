/* Scene contract: stable art, protected zones, and bounded live props.
   Each later lesson can export the same fields with its own backdrop and surface. */
(function(){
  const bakery=Object.freeze({
    id:'de-a2-bakery',
    artPrompt:'single object only, flat vector illustration, warm bakery palette, clean dark outline, front three-quarter view, isolated on a plain background, no people, no lettering',
    objectScale:.75,
    surfaceLabel:/counter top/i,
    surfaces:[{id:'counter',y:54,x1:4,x2:96}],
    zones:[
      {id:'character dialogue',rect:[0,0,100,19]},
      {id:'learner dialogue',rect:[0,77,62,23]}
    ],
    overflow:'tray',
    minimumScale:.7
  });
  window.SceneTemplates={bakery,active:bakery};
})();
