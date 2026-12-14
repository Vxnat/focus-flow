(function(){"use strict";const Pe="#191919",Te="#ffffff";function se(t){const n=t.trim().toLowerCase();if(!n)return null;if(n.endsWith("%")){const r=Number(n.slice(0,-1));return Number.isFinite(r)?Math.min(1,Math.max(0,r/100)):null}const a=Number(n);return Number.isFinite(a)?Math.min(1,Math.max(0,a)):null}function Ie(t){const n=t.trim().toLowerCase();if(!n||n==="transparent"||n==="none"||n==="inherit"||n==="initial")return n==="transparent"?0:null;if(n.startsWith("#")){const c=n.slice(1);if(c.length===3||c.length===6)return 1;if(c.length===4){const s=Number.parseInt(c[3],16);return Number.isFinite(s)?s*17/255:null}if(c.length===8){const s=Number.parseInt(c.slice(6,8),16);return Number.isFinite(s)?s/255:null}return null}const a=/^[a-z-]+\((.+)\)$/.exec(n);if(!a||!a[1])return null;const r=a[1].trim(),f=r.lastIndexOf("/");if(f!==-1)return se(r.slice(f+1));if(r.includes(",")){const c=r.split(",").map(s=>s.trim());return c.length===4?se(c[3]):c.length===3?1:null}return r.split(/\s+/).filter(Boolean).length>=3?1:null}function Le(t){if(!t)return!1;const n=Ie(t);return n!==null&&n>=1}function Se(t,n){for(const a of t)if(a&&Le(a))return a.trim();return n?Pe:Te}function Oe(t){return t.panicked||t.stealthMode==="off"?"PANIC_HIDDEN":t.inDesktopPip||t.popupOpen||t.searchOpen?"ACTIVE_WIDGET":!t.hasActiveYtTab||t.dimmed?"IDLE_ANCHOR":"ACTIVE_WIDGET"}function Ne(t){return t.stealthMode==="video"?{width:360,height:t.searchOpen?300:250}:t.searchOpen?{width:350,height:250}:t.showUnlock?{width:340,height:132}:{width:340,height:110}}class De{lastEscapeAtMs=null;thresholdMs;constructor(n=300){this.thresholdMs=n}handleKeyDown(n){return n.key!=="Escape"||n.repeat?!1:this.lastEscapeAtMs!==null&&n.nowMs>=this.lastEscapeAtMs&&n.nowMs-this.lastEscapeAtMs<=this.thresholdMs?(this.lastEscapeAtMs=null,!0):(this.lastEscapeAtMs=n.nowMs,!1)}reset(){this.lastEscapeAtMs=null}}class Me{panicked;constructor(n=!1){this.panicked=n}isPanicked(){return this.panicked}triggerPanic(){return this.panicked?{panicked:!0,changed:!1}:(this.panicked=!0,{panicked:!0,changed:!0})}restore(){return this.panicked?(this.panicked=!1,{panicked:!1,changed:!0}):{panicked:!1,changed:!1}}}const le={stealthMode:"transcript",skin:"ticker",opacity:.72,monochrome:!0,autoDucking:!0,autoHideOnBlur:!0,camouflagePresetId:"meet"},Ae={primaryYtTabId:null,knownYtTabs:{},lastWorkTabId:null,panicked:!1,popupOpen:!1,streamSessionId:null,playback:null,pendingUnmuteYtTabId:null,pendingWakeReturn:null,pendingOpenSearchTabId:null,pipOwnerTabId:null};function E(t,n){return!t||!n?!1:t===n}let ce=0;function _e(t=Date.now()){return ce+=1,typeof globalThis.crypto?.randomUUID=="function"?globalThis.crypto.randomUUID():`ff-${t.toString(36)}-${ce.toString(36)}`}function Re(t){return Number.isFinite(t)?Math.min(1,Math.max(.1,Number(t.toFixed(2)))):le.opacity}function Be(t,n){if(t.length===0||!Number.isFinite(n)||n<0)return-1;let a=0,r=t.length-1,f=-1;for(;a<=r;){const c=a+r>>>1,s=t[c];if(!s)break;s.startMs<=n?(f=c,a=c+1):r=c-1}if(f===-1)return-1;const h=t[f];return!h||n>=h.endMs?-1:f}function Ye(t,n){if(t.length===0)return{activeIndex:-1,prev:null,current:null,next:null};const a=Be(t,n);if(a!==-1)return{activeIndex:a,prev:a>0?t[a-1]??null:null,current:t[a]??null,next:a+1<t.length?t[a+1]??null:null};let r=t.findIndex(f=>f.startMs>n);return r===-1?{activeIndex:-1,prev:t[t.length-1]??null,current:null,next:null}:{activeIndex:-1,prev:r>0?t[r-1]??null:null,current:null,next:t[r]??null}}const F=/^[A-Za-z0-9_-]{11}$/;function We(t){const n=t.trim();if(!n)return null;if(F.test(n))return n;let a=n;/^(?:www\.|m\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\//i.test(a)&&(a=`https://${a}`);try{const r=new URL(a);if(r.protocol!=="http:"&&r.protocol!=="https:")return null;const f=r.hostname.toLowerCase();if(f==="youtu.be"||f==="www.youtu.be"){const h=r.pathname.split("/").filter(Boolean)[0]??"";return F.test(h)?h:null}if(f==="youtube.com"||f.endsWith(".youtube.com")||f==="youtube-nocookie.com"||f.endsWith(".youtube-nocookie.com")){const h=r.searchParams.get("v");if(h&&F.test(h))return h;const c=r.pathname.split("/").filter(Boolean),s=c[0]?.toLowerCase(),C=c[1]??"";if((s==="shorts"||s==="live"||s==="embed")&&F.test(C))return C}}catch{return null}return null}const Fe={iceServers:[]};function Ue(){if(window.__ffOverlayMounted)return;window.__ffOverlayMounted=!0;let t={...le},n={...Ae},a=[],r="",f="",h=!1,c=!1,s=!1,C=!1,A="",O=[],X=null;const b=new Me(!1),Ve=new De(300);let P=null,T=null,de=null,N=null,y=null,J=!1,fe=0,ue=0,U=null;const ze=typeof window.documentPictureInPicture?.requestWindow=="function";let m=null,Q=null,Z=!1;const ee=document.createElement("div");ee.style.cssText="all: initial; position: fixed; inset: 0; pointer-events: none; z-index: 2147483647;";const _=ee.attachShadow({mode:"closed"}),R=document.createElement("style");R.textContent=`
    :host { all: initial; }
    * { box-sizing: border-box; }
    .ff-widget {
      position: fixed;
      right: 20px;
      bottom: 20px;
      width: 340px;
      max-width: calc(100vw - 32px);
      pointer-events: auto;
      user-select: none;
      transition: opacity 160ms ease, transform 160ms ease, width 140ms ease, height 140ms ease;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      border-radius: 10px;
      overflow: hidden;
    }
    .ff-widget.ff-hidden {
      display: none !important;
    }
    .ff-widget.ff-dimmed {
      width: 10px !important;
      height: 10px !important;
      min-height: 10px !important;
      padding: 0 !important;
      border-radius: 999px !important;
      opacity: 0.28 !important;
      overflow: hidden !important;
      cursor: pointer;
    }
    .ff-widget.ff-dimmed > * {
      opacity: 0 !important;
      pointer-events: none !important;
    }
    .ff-widget.ff-in-pip {
      position: static !important;
      left: auto !important;
      top: auto !important;
      right: auto !important;
      bottom: auto !important;
      width: 100% !important;
      height: 100% !important;
      max-width: none !important;
      border-radius: 0 !important;
      display: flex;
      flex-direction: column;
    }
    .ff-widget.ff-in-pip .ff-header {
      cursor: default;
    }
    .ff-widget.ff-in-pip .ff-search-panel.ff-open {
      display: flex;
      flex-direction: column;
      flex: 1;
      min-height: 0;
    }
    .ff-widget.ff-in-pip .ff-search-results {
      flex: 1;
      max-height: none;
      min-height: 0;
    }
    /* Skin: Ticker */
    .ff-skin-ticker {
      background: rgba(248, 250, 252, 0.94);
      color: #1e293b;
      border: 1px solid rgba(148, 163, 184, 0.35);
      box-shadow: 0 4px 16px rgba(15, 23, 42, 0.08);
      backdrop-filter: blur(8px);
      padding: 8px 10px;
    }
    /* Skin: Docs Comment / Notion Callout */
    .ff-skin-comment {
      background: #ffffff;
      color: #334155;
      border: 1px solid #e2e8f0;
      box-shadow: 0 2px 10px rgba(15, 23, 42, 0.08);
      padding: 10px 12px;
    }
    /* Skin: Terminal / Dev Log */
    .ff-skin-terminal {
      background: rgba(15, 23, 42, 0.96);
      color: #cbd5e1;
      border: 1px solid #334155;
      box-shadow: 0 6px 20px rgba(2, 6, 23, 0.35);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      padding: 8px 10px;
    }
    .ff-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 11px;
      margin-bottom: 6px;
      cursor: grab;
      opacity: 0.85;
    }
    .ff-header:active { cursor: grabbing; }
    .ff-badge {
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-controls {
      display: flex;
      align-items: center;
      gap: 4px;
      opacity: 0.3;
      transition: opacity 120ms ease;
    }
    .ff-widget:hover .ff-controls,
    .ff-widget.ff-search-open .ff-controls {
      opacity: 1;
    }
    .ff-btn {
      appearance: none;
      border: 1px solid rgba(148, 163, 184, 0.35);
      background: transparent;
      color: inherit;
      font: inherit;
      font-size: 10px;
      line-height: 1;
      padding: 3px 6px;
      border-radius: 5px;
      cursor: pointer;
    }
    .ff-btn:hover {
      background: rgba(148, 163, 184, 0.18);
    }
    .ff-btn.ff-btn-active {
      border-color: rgba(59, 130, 246, 0.6);
      background: rgba(59, 130, 246, 0.12);
    }
    .ff-search-panel {
      display: none;
      margin-bottom: 7px;
      border-top: 1px solid rgba(148, 163, 184, 0.25);
      padding-top: 6px;
    }
    .ff-search-panel.ff-open {
      display: block;
    }
    .ff-search-form {
      display: flex;
      gap: 4px;
      margin-bottom: 5px;
    }
    .ff-search-input {
      flex: 1;
      min-width: 0;
      border: 1px solid rgba(148, 163, 184, 0.45);
      background: rgba(148, 163, 184, 0.08);
      color: inherit;
      font: inherit;
      font-size: 11px;
      padding: 4px 7px;
      border-radius: 5px;
      outline: none;
      user-select: text;
    }
    .ff-search-input:focus {
      border-color: rgba(59, 130, 246, 0.7);
    }
    .ff-search-status {
      font-size: 11px;
      opacity: 0.7;
      padding: 2px 0;
    }
    .ff-search-results {
      display: flex;
      flex-direction: column;
      gap: 3px;
      max-height: 170px;
      overflow-y: auto;
    }
    .ff-result-item {
      appearance: none;
      width: 100%;
      text-align: left;
      border: 1px solid rgba(148, 163, 184, 0.22);
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 5px 6px;
      border-radius: 5px;
      cursor: pointer;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }
    .ff-result-item:hover {
      background: rgba(148, 163, 184, 0.14);
    }
    .ff-result-title {
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-result-meta {
      font-size: 10px;
      opacity: 0.68;
      display: flex;
      justify-content: space-between;
      gap: 8px;
    }
    .ff-video-wrap {
      display: none;
      margin-bottom: 6px;
      border-radius: 6px;
      overflow: hidden;
      background: #0f172a;
      aspect-ratio: 16 / 9;
    }
    .ff-video-wrap.ff-video-active {
      display: block;
    }
    .ff-video {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .ff-video.ff-mono {
      filter: grayscale(100%) contrast(0.92);
    }
    .ff-cues {
      display: flex;
      flex-direction: column;
      gap: 3px;
      font-size: 12px;
      line-height: 1.4;
    }
    .ff-cue-prev {
      font-size: 11px;
      opacity: 0.45;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-cue-curr {
      font-weight: 500;
      min-height: 17px;
      word-break: break-word;
    }
    .ff-cue-next {
      font-size: 11px;
      opacity: 0.55;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .ff-unlock-bar {
      display: none;
      margin-top: 6px;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 10px;
      opacity: 0.85;
    }
    .ff-unlock-bar.ff-visible {
      display: flex;
    }
  `;const d=document.createElement("div");d.className="ff-widget ff-skin-ticker ff-hidden";const V=document.createElement("div");V.className="ff-header";const D=document.createElement("span");D.className="ff-badge",D.textContent="Notes";const te=document.createElement("div");te.className="ff-controls";const pe=v("🔍","Search or paste YouTube URL",()=>je()),B=v("↗","Pop out Always-on-Top window (works over VS Code/Excel)",()=>{Xe()});ze||(B.style.display="none");const He=v("«10","Seek back 10s",()=>ie("seekBack")),he=v("▶","Play / Pause",()=>ie("toggle")),$e=v("10»","Seek forward 10s",()=>ie("seekForward")),qe=v("×","Panic hide (Esc x2)",()=>Ee("overlay-button"));te.append(pe,B,He,he,$e,qe),V.append(D,te);const z=document.createElement("div");z.className="ff-search-panel";const H=document.createElement("form");H.className="ff-search-form";const w=document.createElement("input");w.type="text",w.className="ff-search-input",w.placeholder="Search YouTube or paste URL / ID...",w.autocomplete="off",w.spellcheck=!1;const me=v("Go","Search",()=>{xe()});me.type="submit",H.append(w,me);const Y=document.createElement("div");Y.className="ff-search-status";const $=document.createElement("div");$.className="ff-search-results",z.append(H,Y,$);const q=document.createElement("div");q.className="ff-video-wrap";const g=document.createElement("video");g.className="ff-video",g.autoplay=!0,g.muted=!0,g.playsInline=!0,q.appendChild(g);const ne=document.createElement("div");ne.className="ff-cues";const I=document.createElement("div");I.className="ff-cue-prev";const L=document.createElement("div");L.className="ff-cue-curr";const S=document.createElement("div");S.className="ff-cue-next",ne.append(I,L,S);const K=document.createElement("div");K.className="ff-unlock-bar";const be=document.createElement("span");be.textContent="Tab nền bị Chrome hoãn tiếng (nháy màn che ~250ms)";const Ke=v("Mở tiếng nhanh","Nháy tab kèm màn che đồng màu để mở tiếng và tự quay lại",()=>{x({type:"REQUEST_WAKE_YT_AUDIO",curtainColor:ge()})});K.append(be,Ke),d.append(V,z,q,ne,K),_.append(R,d),(document.body??document.documentElement).appendChild(ee);function v(e,i,o){const l=document.createElement("button");return l.type="button",l.className="ff-btn",l.textContent=e,l.title=i,l.addEventListener("mousedown",p=>p.preventDefault()),l.addEventListener("click",p=>{p.stopPropagation(),l.type!=="submit"&&o()}),l}function x(e){try{chrome.runtime.sendMessage(e).catch(()=>{})}catch{}}function ie(e){x({type:"OVERLAY_CONTROL",action:e})}function k(){if(N){try{N.close()}catch{}N=null}y=null,g.srcObject=null}function j(){s=!1,C=!1,A="",O=[],X=null,w.value="",w.blur()}function oe(){j(),u()}function G(){b.isPanicked()||t.stealthMode==="off"||(c=!1,s=!0,u(),window.requestAnimationFrame(()=>{w.focus()}))}function je(){s?oe():G()}function ge(){const e=document.body?window.getComputedStyle(document.body).backgroundColor:"",i=document.documentElement?window.getComputedStyle(document.documentElement).backgroundColor:"",o=window.matchMedia?.("(prefers-color-scheme: dark)").matches??!1;return Se([e,i],o)}function we(e){a=[],r="",f="";const i=ge();oe(),x({type:"SELECT_VIDEO",videoId:e,curtainColor:i})}function xe(){const e=w.value.trim();if(!e)return;const i=We(e);if(i){we(i);return}const o=_e();X=o,C=!0,A="",O=[],ae(),x({type:"SEARCH_VIDEOS",query:e,searchRequestId:o})}function ye(){return t.skin==="terminal"?"#0f172a":t.skin==="comment"?"#ffffff":"#f8fafc"}function ke(e){if(Ve.handleKeyDown({key:e.key,repeat:e.repeat,nowMs:performance.now()})&&!b.isPanicked()){Ee("double-escape");return}e.key==="Escape"&&!e.repeat&&s&&oe()}function M(e){const i=m;if(!(!i&&!Q)&&(m=null,Q=null,R.getRootNode()!==_&&_.appendChild(R),d.getRootNode()!==_&&_.appendChild(d),!b.isPanicked()&&g.srcObject!==null&&g.play().catch(()=>{}),u(),x({type:"PIP_CLOSED"}),e&&i&&!i.closed))try{i.close()}catch{}}function ve(){const e=n.playback,i=!!(n.primaryYtTabId&&(e?.hasEverBeenVisible===!1||f&&!e?.isPlaying));return Ne({stealthMode:t.stealthMode,searchOpen:s,showUnlock:i})}function Ge(){if(!m||m.closed)return;const e=ve();try{m.resizeTo(e.width,e.height)}catch{}}async function Xe(){if(m&&!m.closed){M(!0);return}if(Z||!window.documentPictureInPicture?.requestWindow)return;const e=ve();Z=!0;try{const i=await window.documentPictureInPicture.requestWindow({width:e.width,height:e.height});if(b.isPanicked()||t.stealthMode==="off"){i.close();return}i.document.title="Workspace Notes",i.document.body.style.cssText=`margin: 0; height: 100vh; overflow: hidden; background-color: ${ye()};`;const o=i.document.createElement("div");o.className="ff-pip-host",o.style.cssText="all: initial; display: block; width: 100%; height: 100%;";const l=o.attachShadow({mode:"closed"});i.document.body.appendChild(o),l.append(R,d),m=i,Q=l,c=!1,i.addEventListener("keydown",ke,{capture:!0}),i.addEventListener("pagehide",()=>{M(!1)}),g.srcObject!==null&&!b.isPanicked()&&g.play().catch(()=>{}),u(),x({type:"PIP_OPENED"})}catch{B.style.display="none"}finally{Z=!1}}function Ee(e){b.triggerPanic(),n.panicked=!0,j(),d.classList.add("ff-hidden"),k(),M(!0),x({type:"OVERLAY_PANIC",source:e})}function Je(e){if(!e)return 0;if(!e.isPlaying)return e.currentTimeMs;const i=Math.max(0,Date.now()-e.updatedAtMs);return e.currentTimeMs+i*(e.playbackRate||1)}function ae(){if(pe.classList.toggle("ff-btn-active",s),d.classList.toggle("ff-search-open",s),z.classList.toggle("ff-open",s),!!s){C?Y.textContent="Searching...":A?Y.textContent=A:Y.textContent=O.length>0?`${O.length} results (click to play)`:"",$.replaceChildren();for(const e of O){const i=document.createElement("button");i.type="button",i.className="ff-result-item",i.addEventListener("mousedown",re=>re.preventDefault()),i.addEventListener("click",re=>{re.stopPropagation(),we(e.videoId)});const o=document.createElement("div");o.className="ff-result-title",o.textContent=t.skin==="terminal"?`> ${e.title}`:e.title;const l=document.createElement("div");l.className="ff-result-meta";const p=document.createElement("span");p.textContent=e.author;const Ce=document.createElement("span");Ce.textContent=e.durationText,l.append(p,Ce),i.append(o,l),$.appendChild(i)}}}function W(){const e=n.playback;he.textContent=e?.isPlaying?"❚❚":"▶",t.skin==="comment"?D.textContent="Comment · Review":t.skin==="terminal"?D.textContent="build@workspace:~/logs":D.textContent=e?.isPlaying?"Focus · Live":"Focus · Paused";const i=e?.hasEverBeenVisible===!1,o=!!(n.primaryYtTabId&&(i||f&&!e?.isPlaying));if(K.classList.toggle("ff-visible",o),!n.primaryYtTabId){I.textContent="",L.textContent="Click 🔍 to search or paste a YouTube URL",S.textContent="";return}if(a.length>0){const l=Je(e),p=Ye(a,l);t.skin==="terminal"?(I.textContent=p.prev?`> ${p.prev.text}`:"",L.textContent=p.current?`[log] ${p.current.text}`:"[idle] ...",S.textContent=p.next?`next: ${p.next.text}`:""):(I.textContent=p.prev?.text??"",L.textContent=p.current?.text??(e?.isPlaying?"...":e?.title||"Paused"),S.textContent=p.next?.text??"");return}if(o&&f&&!r){I.textContent=e?.title||"",L.textContent=f,S.textContent="";return}I.textContent="",L.textContent=r||e?.title||"Listening...",S.textContent=""}function u(){const e=!!(m&&!m.closed),i=Oe({panicked:b.isPanicked(),stealthMode:t.stealthMode,hasActiveYtTab:n.primaryYtTabId!==null,popupOpen:h,searchOpen:s,dimmed:c,inDesktopPip:e}),o=i==="PANIC_HIDDEN",l=i==="IDLE_ANCHOR";d.classList.toggle("ff-hidden",o),d.classList.toggle("ff-dimmed",l),d.classList.toggle("ff-in-pip",e),d.classList.remove("ff-skin-ticker","ff-skin-comment","ff-skin-terminal"),d.classList.add(`ff-skin-${t.skin}`),m&&!m.closed&&(m.document.body.style.backgroundColor=ye(),Ge()),B.textContent=e?"↙":"↗",B.title=e?"Dock back into webpage tab":"Pop out Always-on-Top window (works over VS Code/Excel)";const p=t.stealthMode==="video"&&g.srcObject!==null&&!l;q.classList.toggle("ff-video-active",p),g.classList.toggle("ff-mono",t.monochrome),d.style.opacity=l?"0.28":String(Re(t.opacity)),U&&!e?(d.style.right="auto",d.style.bottom="auto",d.style.left=`${U.left}px`,d.style.top=`${U.top}px`):e&&(d.style.left="",d.style.top=""),ae(),W()}function Qe(){de===null&&(de=window.setInterval(()=>{!d.classList.contains("ff-hidden")&&n.playback?.isPlaying&&W()},200))}async function Ze(e,i){if(b.isPanicked()||t.stealthMode!=="video")return;k(),y=i;const o=new RTCPeerConnection(Fe);N=o,o.ontrack=l=>{if(!E(y,i))return;const p=l.streams[0]??new MediaStream([l.track]);g.srcObject=p,g.play().catch(()=>{}),u()},o.onicecandidate=l=>{!l.candidate||!E(y,i)||x({type:"WEBRTC_ICE",streamSessionId:i,candidate:l.candidate.toJSON(),from:"overlay"})};try{if(await o.setRemoteDescription(new RTCSessionDescription(e)),!E(y,i))return;const l=await o.createAnswer();if(!E(y,i)||(await o.setLocalDescription(l),!E(y,i)||!o.localDescription))return;x({type:"WEBRTC_ANSWER",streamSessionId:i,sdp:o.localDescription.toJSON()})}catch{k(),u()}}H.addEventListener("submit",e=>{e.preventDefault(),xe()});for(const e of["keydown","keypress","keyup"])d.addEventListener(e,i=>{const o=i;o.key!=="Escape"&&o.stopPropagation()});for(const e of["paste","copy","cut"])d.addEventListener(e,i=>{i.stopPropagation()});V.addEventListener("mousedown",e=>{if(m)return;const i=e.target;if(i?.closest(".ff-btn")||i===w)return;e.preventDefault();const o=d.getBoundingClientRect();J=!0,fe=e.clientX-o.left,ue=e.clientY-o.top}),window.addEventListener("mousemove",e=>{if(!J||m)return;const i=Math.max(8,window.innerWidth-d.offsetWidth-8),o=Math.max(8,window.innerHeight-d.offsetHeight-8);U={left:Math.min(i,Math.max(8,e.clientX-fe)),top:Math.min(o,Math.max(8,e.clientY-ue))},u()}),window.addEventListener("mouseup",()=>{J=!1}),window.addEventListener("keydown",ke,{capture:!0}),window.addEventListener("pagehide",()=>{m&&M(!0)}),window.addEventListener("blur",()=>{P!==null&&window.clearTimeout(P),P=window.setTimeout(()=>{P=null,!h&&!s&&t.autoHideOnBlur&&!document.hasFocus()&&(c=!0,u())},120)}),window.addEventListener("focus",()=>{P!==null&&(window.clearTimeout(P),P=null),c=!1,u()}),d.addEventListener("mouseenter",()=>{T!==null&&(window.clearTimeout(T),T=null);const e=n.primaryYtTabId===null&&!s;c=!1,e?G():u()}),d.addEventListener("mouseleave",()=>{T!==null&&window.clearTimeout(T),T=window.setTimeout(()=>{T=null,!h&&!s&&t.autoHideOnBlur&&(c=!0,u())},1200)}),chrome.runtime.onMessage.addListener(e=>{switch(e.type){case"STATE_SYNC":n=e.state,t=e.config,h=e.state.popupOpen,e.state.panicked?(b.triggerPanic(),j(),k(),M(!0)):b.restore(),e.cues&&(a=e.cues),typeof e.liveFallbackText=="string"&&(r=e.liveFallbackText),e.state.playback?.hasEverBeenVisible&&e.state.playback.isPlaying&&(f=""),t.stealthMode!=="video"&&k(),e.openSearchOnSync&&!b.isPanicked()&&t.stealthMode!=="off"?G():u();break;case"CONFIG_UPDATED":t=e.config,t.stealthMode!=="video"&&k(),u();break;case"YT_PLAYBACK_UPDATE":n.playback?.videoId&&e.playback.videoId&&n.playback.videoId!==e.playback.videoId&&(a=[],r="",f=""),e.playback.isPlaying&&e.playback.hasEverBeenVisible!==!1&&(f=""),n={...n,playback:e.playback},u();break;case"YT_PLAYBACK_BLOCKED":f="Tab nền bị hoãn tiếng",W();break;case"YT_TIMEDTEXT_CUES":a=e.cues,r="",W();break;case"YT_LIVE_CAPTION_FALLBACK":a.length===0&&(r=e.text,W());break;case"SEARCH_RESULTS":if(!s||e.searchRequestId!==X)break;C=!1,O=e.items,A=e.error??"",ae();break;case"OPEN_OVERLAY_SEARCH":b.isPanicked()&&(b.restore(),n.panicked=!1),G();break;case"PANIC_HIDE":b.triggerPanic(),n.panicked=!0,j(),k(),M(!0),u();break;case"RESTORE_STEALTH":b.restore(),n.panicked=!1,c=!1,u();break;case"POPUP_OPEN":h=!0,c=!1,u();break;case"POPUP_CLOSED":h=!1,u();break;case"SOURCE_DISCONNECTED":n={...n,primaryYtTabId:null,playback:null,streamSessionId:null},a=[],r="",f="",k(),u();break;case"WEBRTC_OFFER":Ze(e.sdp,e.streamSessionId);break;case"WEBRTC_ICE":e.from==="yt"&&N&&E(y,e.streamSessionId)&&N.addIceCandidate(new RTCIceCandidate(e.candidate)).catch(()=>{});break;case"WEBRTC_STOP":(E(y,e.streamSessionId)||e.reason!=="tab-switched")&&(k(),u());break}}),Qe(),x({type:"OVERLAY_READY"})}Ue()})();
