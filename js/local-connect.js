(async function(){
  const status = document.getElementById('status');
  const token = location.hash.slice(1);
  history.replaceState(null, '', location.pathname);
  if(!token) return;
  try {
    const response = await fetch('/connect', {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({token}),
    });
    if(!response.ok) throw new Error('Invalid session');
    location.replace('/game.html');
  } catch {
    status.textContent = 'This link could not connect. Open the current link printed by the server.';
  }
})();
