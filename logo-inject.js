(function(){
  function i(){
    var s=document.querySelector(".sidebar");
    if(!s||document.getElementById("crof-logo-img"))return;
    var m=document.createElement("img");
    m.id="crof-logo-img";
    m.alt="CRoF";
    m.src="assets/robot-medieval.svg?v=crof4";
    m.style.cssText="display:block;width:140px;height:auto;margin:12px auto 8px;opacity:.98;filter:drop-shadow(0 6px 12px rgba(0,0,0,.45));pointer-events:none";
    s.appendChild(m);
    var t=document.createElement("style");
    t.textContent=".sidebar::after{background:none!important;height:2px!important;content:none!important}";
    document.head.appendChild(t);
  }
  if(document.readyState==="loading")document.addEventListener("DOMContentLoaded",i);else i();
  setTimeout(i,400);setTimeout(i,1200);setTimeout(i,2500);
})();
