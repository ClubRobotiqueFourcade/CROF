(function(){
  var URI = "assets/crof-robot.svg?v=logo7";
  function run(){
    var t = document.getElementById("crof-logo-style");
    if(!t){ t = document.createElement("style"); t.id = "crof-logo-style"; document.head.appendChild(t); }
    t.textContent = '.sidebar::after{background:url("'+URI+'") center bottom / 150px auto no-repeat !important;height:200px !important;opacity:1 !important;filter:drop-shadow(0 8px 16px rgba(0,0,0,.5)) !important;content:"" !important;display:block !important;}';
    [
      {rel:"icon", type:"image/svg+xml", href:URI},
      {rel:"shortcut icon", href:URI},
      {rel:"apple-touch-icon", href:URI}
    ].forEach(function(cfg){
      var el = document.querySelector('link[rel="'+cfg.rel+'"]');
      if(!el){ el = document.createElement("link"); el.rel = cfg.rel; document.head.appendChild(el); }
      if(cfg.type) el.type = cfg.type;
      el.href = cfg.href;
    });
    document.querySelectorAll('img[src*="robot-medieval"], img[src*="robot"]').forEach(function(img){
      if(img.dataset.crofDone) return;
      img.dataset.crofDone = "1";
      img.src = URI;
      img.style.maxWidth = "160px";
      img.style.height = "auto";
    });
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded", run);
  else run();
  setTimeout(run, 200);
  setTimeout(run, 800);
  setTimeout(run, 2000);
})();
