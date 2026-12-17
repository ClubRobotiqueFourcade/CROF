(function(){
  function apply(){
    if(!window.CROF_LOGO_B64) return;
    var uri = "data:image/webp;base64," + window.CROF_LOGO_B64;
    var t = document.createElement("style");
    t.id = "crof-logo-style";
    if(document.getElementById("crof-logo-style")) return;
    t.textContent = '.sidebar::after{background:url("'+uri+'") center bottom / 140px auto no-repeat !important;height:190px !important;opacity:.98 !important;filter:drop-shadow(0 6px 14px rgba(0,0,0,.45)) !important;content:"" !important;display:block !important;}';
    document.head.appendChild(t);
  }
  if(document.readyState==="loading") document.addEventListener("DOMContentLoaded", apply);
  else apply();
  setTimeout(apply, 300);
  setTimeout(apply, 1000);
  setTimeout(apply, 2000);
})();
