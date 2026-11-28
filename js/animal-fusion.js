/* Describe one imaginary animal for Espresso. The silhouette animal supplies
   the body; the guess supplies one clear, recognizable feature. */
(function(){
  const features = {
    butterfly:'large colorful butterfly wings attached to its shoulders',
    cat:'pointed cat ears and long whiskers',
    dog:'floppy dog ears and a wagging dog tail',
    elephant:'a long elephant trunk and large elephant ears',
    duck:'a broad yellow duck bill and webbed feet',
    rabbit:'tall rabbit ears and a round cotton tail',
    horse:'a flowing horse mane and horse tail',
    bird:'feathered bird wings attached to its shoulders',
    chicken:'a red chicken comb and feathered tail',
    fish:'fish fins and a fin-shaped tail',
    frog:'webbed frog feet and round frog eyes',
    fox:'a bushy orange fox tail with a white tip',
    giraffe:'a long giraffe neck and brown giraffe spots',
    lion:'a thick golden lion mane',
    mouse:'round mouse ears and a thin mouse tail',
    turtle:'a domed turtle shell on its back',
    zebra:'bold black-and-white zebra stripes',
    tiger:'orange-and-black tiger stripes',
    pig:'a round pig snout and a curly pig tail',
  };
  function prompt(body, guessed){
    const feature = features[guessed.english] || `the distinctive features of a ${guessed.english} integrated into its body`;
    return `One playful ${body.english} with ${feature}, the ${body.english} body clearly recognizable, full body side view, isolated on a transparent background, no text.`;
  }
  window.AnimalFusion = {prompt};
})();
