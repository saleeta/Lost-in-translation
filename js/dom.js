/* Safe DOM building. Raw HTML strings are never written into the page.
     html`<b>${name}</b>`  → every ${value} is HTML-escaped; nest html`` results to compose markup
     setHTML(el, html`…`)  → replaces el's children (only accepts html`` results)
     text(el, 'plain')     → plain text
   Markup is parsed in an inert document (scripts never run there) and then imported. */
(function(root){
  class SafeHTML { constructor(s){ this.s = s; } toString(){ return this.s; } }
  const MAP = {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'};
  const esc = v => String(v).replace(/[&<>"'`]/g, c=>MAP[c]);
  const val = v => v instanceof SafeHTML ? v.s : Array.isArray(v) ? v.map(val).join('') : (v==null || v===false) ? '' : esc(v);
  function html(strings, ...values){
    let s = strings[0];
    values.forEach((v,i)=>{ s += val(v) + strings[i+1]; });
    return new SafeHTML(s);
  }
  function fragment(safe){
    if(!(safe instanceof SafeHTML)) throw new TypeError('SafeDOM: build markup with html`…`');
    const doc = new DOMParser().parseFromString('<!doctype html><body>' + safe.s, 'text/html');
    doc.querySelectorAll('script,iframe,object,embed').forEach(n=>n.remove());
    doc.querySelectorAll('*').forEach(n=>[...n.attributes].forEach(a=>{
      if(/^on/i.test(a.name) || /^\s*javascript:/i.test(a.value)) n.removeAttribute(a.name);
    }));
    const f = document.createDocumentFragment();
    [...doc.body.childNodes].forEach(n=>f.append(document.importNode(n, true)));
    return f;
  }
  function setHTML(el, safe){ el.replaceChildren(fragment(safe)); return el; }
  function text(el, s){ el.textContent = s==null ? '' : String(s); return el; }
  // el('div','cls', 'plain text')  or  el('div','cls', html`<b>markup</b>`)
  function el(tag, cls, content){
    const e = document.createElement(tag); if(cls) e.className = cls;
    if(content instanceof SafeHTML) setHTML(e, content); else if(content!=null) e.textContent = String(content);
    return e;
  }
  root.SafeDOM = { html, setHTML, text, el, esc, SafeHTML };
})(window);
