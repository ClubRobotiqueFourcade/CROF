(function(){
  function run(){
    if(!window.CROF_SIDEBAR_B64) return;
    var SIDEBAR_URI = "data:image/webp;base64," + window.CROF_SIDEBAR_B64;
    var ICON_URI = "data:image/webp;base64," + (window.CROF_ICON_B64 || window.CROF_SIDEBAR_B64);
    var t = document.getElementById("crof-logo-style");
    if(!t){ t = document.createElement("style"); t.id = "crof-logo-style"; document.head.appendChild(t); }
    t.textContent = '.sidebar::after{background:url("'+SIDEBAR_URI+'") center bottom / 150px auto no-repeat !important;height:200px !important;opacity:1 !important;filter:drop-shadow(0 8px 16px rgba(0,0,0,.5)) !important;content:"" !important;display:block !important;}';
    [
      {rel:"icon", type:"image/webp", href:ICON_URI},
      {rel:"shortcut icon", href:ICON_URI},
      {rel:"apple-touch-icon", href:ICON_URI}
    ].forEach(function(cfg){
      var el = document.querySelector('link[rel="'+cfg.rel+'"]');
      if(!el){ el = document.createElement("link"); el.rel = cfg.rel; document.head.appendChild(el); }
      if(cfg.type) el.type = cfg.type;
      el.href = cfg.href;
    });
    document.querySelectorAll('img[src*="robot-medieval"], img[src*="robot"]').forEach(function(img){
      if(img.dataset.crofDone) return;
      img.dataset.crofDone = "1";
      img.src = SIDEBAR_URI;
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
