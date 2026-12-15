// Screens served by the Curefund server: the family's phone app, each relative's page, and the
// projector's live board. Plain HTML + JS (no build step), opened through the public gateway.
import { BASE_CSS, esc } from '../systems/common';

const MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const GESTURE_MODEL = 'https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task';
const QR = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';

const head = (title: string, brand: string, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(title)}</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&family=Poppins:wght@700;800&display=swap" rel="stylesheet">
<style>${BASE_CSS}:root{--brand:${brand}}${extra}</style></head><body>`;

/** Curefund's own look on its plain-HTML pages (phone, relative, board): matches the web app. */
const SKIN = `:root{--ink:#0e1a3a;--muted:#5f6b85;--line:#e4eaf5;--ok:#12a150;--bad:#e0434b}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#f6f8fc;--card:#fff;--ink:#0e1a3a;--muted:#5f6b85;--line:#e4eaf5}}
body{font-family:'Plus Jakarta Sans',Inter,system-ui,sans-serif;background:linear-gradient(180deg,#e6eefb 0%,#f4f7fd 360px,#f6f8fc 100%) fixed;color:var(--ink)}
header{margin:12px 12px 0;border-radius:24px;padding:16px 18px;background:radial-gradient(120% 140% at 85% 0%,rgba(140,186,255,.55) 0%,rgba(140,186,255,0) 55%),linear-gradient(135deg,#0a2a8f 0%,#1a45c9 48%,#3f7cf0 100%);box-shadow:0 14px 30px rgba(10,42,143,.22)}
header h1{font:800 21px/1.1 'Plus Jakarta Sans',Inter,sans-serif;letter-spacing:-.03em}header img{border-radius:10px;box-shadow:0 0 0 2px rgba(255,255,255,.35)}
.card{border-radius:22px;border:1px solid #e4eaf5;box-shadow:0 1px 2px rgba(14,26,58,.04),0 10px 30px rgba(31,79,216,.07)}
button{border-radius:999px;background:linear-gradient(180deg,#2a5be0 0%,#0f2f9c 100%);font-family:'Plus Jakarta Sans',Inter,sans-serif;font-weight:700;box-shadow:0 8px 18px rgba(15,47,156,.2)}
input,select,textarea{border-radius:14px;font-family:inherit}
.big,.need{font-family:'Plus Jakarta Sans',Inter,sans-serif!important;letter-spacing:-.03em}`;
const LOGO = `<img src="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 64 64%22%3E%3Cdefs%3E%3ClinearGradient id=%22g%22 x1=%220%22 y1=%220%22 x2=%221%22 y2=%221%22%3E%3Cstop offset=%220%22 stop-color=%22%230A2A8F%22/%3E%3Cstop offset=%22.55%22 stop-color=%22%231F4FD8%22/%3E%3Cstop offset=%221%22 stop-color=%22%235B95F9%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width=%2264%22 height=%2264%22 rx=%2218%22 fill=%22url%28%23g%29%22/%3E%3Cpath d=%22M32 50.5S13.5 40.2 13.5 26.6C13.5 19.9 18.4 15 24.6 15c3.4 0 5.9 1.6 7.4 3.8 1.5-2.2 4-3.8 7.4-3.8 6.2 0 11.1 4.9 11.1 11.6C50.5 40.2 32 50.5 32 50.5z%22 fill=%22%23fff%22/%3E%3Cpath d=%22M17.5 31.5h8.2l3.1-6.4 5.2 12.2 3.4-5.8h9.1%22 fill=%22none%22 stroke=%22%231F4FD8%22 stroke-width=%223.4%22 stroke-linecap=%22round%22 stroke-linejoin=%22round%22/%3E%3C/svg%3E" alt="" width="34" height="34">`;

/** The family's phone: speak the need, show the papers, approve with a thumbs-up, watch it happen. */
export function familyPage(): string {
  return head('Curefund', '#1f4fd8', SKIN + `
main{max-width:560px;padding:12px 12px 90px}.step{display:none}.step.on{display:block}
.mic{width:120px;height:120px;border-radius:50%;font-size:46px;display:block;margin:12px auto;background:linear-gradient(160deg,#3f7cf0,#0a2a8f);box-shadow:0 0 0 0 rgba(31,79,216,.5)}
.mic.rec{animation:pulse 1.2s infinite;background:#c0262d}@keyframes pulse{to{box-shadow:0 0 0 22px rgba(192,38,45,0)}}
.heard{font:600 18px Inter;min-height:28px;text-align:center}.need{font:800 30px Poppins;text-align:center;margin:8px 0}
video{width:100%;border-radius:14px;background:#000;aspect-ratio:3/4;object-fit:cover}
.row{display:flex;gap:8px;flex-wrap:wrap}.row>button{flex:1}
.paper{display:flex;gap:10px;align-items:flex-start}.paper img{width:72px;height:72px;object-fit:cover;border-radius:8px}
.crop{display:block;max-width:100%;border:2px solid #c0262d;border-radius:6px;margin:4px 0}
.gest{position:fixed;left:12px;right:12px;bottom:12px;background:#14181f;color:#fff;border-radius:14px;padding:10px 14px;display:flex;align-items:center;gap:10px;font-weight:600;z-index:5}
.gest .meter{flex:1;height:8px;background:#333;border-radius:9px;overflow:hidden}.gest .meter i{display:block;height:100%;width:0;background:#22c55e}
.line{display:flex;justify-content:space-between;gap:8px;padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer}.line small{display:block}
.approve{border:2px solid #f59e0b;background:#fffbeb;color:#14181f}
#proof{position:fixed;inset:0;background:rgba(0,0,0,.85);display:none;align-items:center;justify-content:center;z-index:9;flex-direction:column;padding:16px}#proof canvas{max-width:100%;max-height:75vh;border-radius:10px}`) + `
<header>${LOGO}<h1>Curefund</h1><small id="sub">Hospital deposit, on time</small></header><main>
<section class="step on" id="s1"><div class="card"><b>1 · What does the hospital need?</b><p class="muted" style="margin:.3em 0">Tap and say it, for example: "My father is at City Hospital. They want 3 lakh by 6 pm."</p>
<button class="mic" id="mic" aria-label="Speak">🎙️</button><div class="heard" id="heard"></div><div class="need" id="needtxt"></div>
<div class="row"><input id="amt" inputmode="numeric" placeholder="Amount ₹" style="flex:1;padding:10px;border-radius:10px;border:1px solid var(--line)"><input id="hrs" inputmode="decimal" placeholder="Hours left" style="flex:1;padding:10px;border-radius:10px;border:1px solid var(--line)"></div>
<div class="row" style="margin-top:8px"><button id="needok">Yes, that's right 👍</button></div></div></section>
<section class="step" id="s2"><div class="card"><b>2 · Show your papers</b><p class="muted" style="margin:.3em 0">Passbook, insurance card, FD receipt, gold slip. Hold each flat. Tap <b>Read</b> or show ✌️.</p>
<video id="cam" playsinline muted autoplay></video><div class="row" style="margin-top:8px"><button id="snap">📷 Read this paper</button><button class="ghost" id="flip">↺ Camera</button></div></div>
<div id="papers"></div><button id="plan" style="width:100%;display:none">Make my plan →</button></section>
<section class="step" id="s3"><div class="card" id="planbox"><b>3 · Your plan</b><p class="muted" id="planstatus">Curefund is checking every paper in TrueForge…</p><div id="lines"></div></div>
<div class="card approve" id="appr" style="display:none"><b>Curefund asks:</b><div id="apprtxt" style="margin:6px 0 10px"></div><div class="row"><button id="yes">👍 Yes, do it</button><button class="no" id="no">No</button></div><p class="sim">Or show a thumbs-up 👍 to the camera for 1 second.</p></div>
<div class="card" id="livebox" style="display:none"><b>Live</b><div class="bar" style="margin:8px 0"><i id="bar"></i></div><div id="got" class="muted"></div><div id="items"></div></div></section>
<div id="proof"><canvas id="pc"></canvas><div id="ptxt" style="color:#fff;margin:10px 0;font-weight:600"></div><button onclick="this.parentNode.style.display='none'">Close</button></div>
<div class="gest" id="gest" style="display:none"><span id="gico">✋</span><span id="gtxt">Gestures ready</span><span class="meter"><i id="gm"></i></span></div>
<script>
const $=id=>document.getElementById(id), inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');
const say=t=>{try{speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(t);u.lang='en-IN';u.rate=1.02;speechSynthesis.speak(u)}catch{}};
const api=(p,b)=>fetch(p,b?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}:{}).then(async r=>{const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||r.status);return j});
const show=n=>{for(const s of ['s1','s2','s3'])$(s).classList.toggle('on',s===n)};
// ---------- 1. voice: the need ----------
const W={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12,half:.5};
function parseNeed(t){t=t.toLowerCase().replace(/,/g,'');for(const[k,v]of Object.entries(W))t=t.replace(new RegExp('\\\\b'+k+'\\\\b','g'),v);
 let amount=null;const a=t.match(/(\\d+(?:\\.\\d+)?)\\s*(lakhs?|lacs?|l\\b|thousand|k\\b|crore)/)||t.match(/(?:rs\\.?|₹|rupees)?\\s*(\\d{4,})/);
 if(a){const n=parseFloat(a[1]),u=(a[2]||'');amount=Math.round(n*(/lakh|lac|^l$/.test(u)?1e5:/thousand|^k$/.test(u)?1e3:/crore/.test(u)?1e7:1))}
 let hours=null;const h=t.match(/in\\s+(\\d+(?:\\.\\d+)?)\\s*(hours?|hrs?|minutes?)/);if(h)hours=/min/.test(h[2])?+h[1]/60:+h[1];
 const c=t.match(/(?:by|before|till|until)\\s+(\\d{1,2})(?:[:.](\\d{2}))?\\s*(am|pm|a\\.m\\.|p\\.m\\.)?/);
 if(!hours&&c){let H=+c[1]%12;if(/p/.test(c[3]||'')||(!c[3]&&H<8))H+=12;const d=new Date();d.setHours(H,+(c[2]||0),0,0);if(d<=new Date())d.setDate(d.getDate()+1);hours=Math.max(.5,Math.round((d-new Date())/36e5*10)/10)}
 const hos=t.match(/at\\s+([a-z ]+?)\\s+hospital/);const who=t.match(/my\\s+(father|mother|wife|husband|son|daughter|brother|sister|dad|mom|grandfather|grandmother)/);
 return{amount,hours,hospital:hos?hos[1].replace(/\\b\\w/g,x=>x.toUpperCase())+' Hospital':'City Hospital',patient:who?('My '+who[1]):'Patient'}}
let NEED=null;
function showNeed(n){NEED=n;if(n.amount)$('amt').value=n.amount;if(n.hours)$('hrs').value=n.hours;
 if(n.amount&&n.hours){const t=inr(n.amount)+' within '+n.hours+' hours';$('needtxt').textContent=t;say(t+'. Correct?')}}
const SR=window.SpeechRecognition||window.webkitSpeechRecognition;
$('mic').onclick=()=>{if(!SR){$('heard').textContent='Voice needs Chrome. Type the amount and hours below.';return}
 const r=new SR();r.lang='en-IN';r.interimResults=true;$('mic').classList.add('rec');
 r.onresult=e=>{const t=[...e.results].map(x=>x[0].transcript).join(' ');$('heard').textContent='"'+t+'"';if(e.results[e.results.length-1].isFinal)showNeed(parseNeed(t))};
 r.onerror=e=>{$('heard').textContent='Did not catch that ('+e.error+'). Try again or type it.'};r.onend=()=>$('mic').classList.remove('rec');r.start()};
async function confirmNeed(){const amount=+String($('amt').value).replace(/[^0-9]/g,''),hours=+$('hrs').value;
 if(!(amount>0&&hours>0)){say('Please tell me the amount and the time.');return}
 await api('/api/live/need',{amount,hours,patient:(NEED&&NEED.patient)||'Patient',hospital:(NEED&&NEED.hospital)||'City Hospital'});
 say('Got it. Now show me your papers, one by one.');show('s2');startCam('environment')}
$('needok').onclick=confirmNeed;
// ---------- camera + gestures ----------
let stream=null,facing='environment',rec=null,lastG='',since=0,busy=false;
async function startCam(f){facing=f;if(stream)stream.getTracks().forEach(t=>t.stop());
 try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:f,width:{ideal:1920},height:{ideal:1440}},audio:false});const v=$('cam');v.srcObject=stream;await v.play();loadGestures()}
 catch(e){alert('Camera blocked: '+e.message+'. Open this page over https (the tunnel link) and allow the camera.')}}
$('flip').onclick=()=>startCam(facing==='environment'?'user':'environment');
async function loadGestures(){if(rec)return;try{const m=await import('${MP}/vision_bundle.mjs');const fs=await m.FilesetResolver.forVisionTasks('${MP}/wasm');
 rec=await m.GestureRecognizer.createFromOptions(fs,{baseOptions:{modelAssetPath:'${GESTURE_MODEL}',delegate:'GPU'},runningMode:'VIDEO',numHands:1});$('gest').style.display='flex';loop()}catch(e){console.warn('gestures off',e)}}
function loop(){const v=$('cam');if(rec&&v.readyState>=2){const r=rec.recognizeForVideo(v,performance.now());const g=(r.gestures&&r.gestures[0]&&r.gestures[0][0]&&r.gestures[0][0].score>.6)?r.gestures[0][0].categoryName:'';
 const now=performance.now();if(g!==lastG){lastG=g;since=now}const held=g?Math.min(1,(now-since)/1000):0;$('gm').style.width=(held*100)+'%';
 $('gico').textContent={Thumb_Up:'👍',Open_Palm:'✋',Victory:'✌️',Thumb_Down:'👎'}[g]||'🖐️';$('gtxt').textContent={Thumb_Up:'Hold to approve',Victory:'Hold to read paper',Thumb_Down:'Hold to decline',Open_Palm:'Paused'}[g]||'Show 👍 ✌️ or 👎';
 if(held>=1&&!busy){busy=true;since=now+2500;gesture(g).finally(()=>setTimeout(()=>busy=false,1500))}}requestAnimationFrame(loop)}
async function gesture(g){if(g==='Victory'&&$('s2').classList.contains('on'))return snap();if(g==='Thumb_Up'){if(PENDING)return decide(true,'gesture');if($('s1').classList.contains('on'))return confirmNeed()}if(g==='Thumb_Down'&&PENDING)return decide(false,'gesture')}
// ---------- 2. papers ----------
const SHOTS={};
async function snap(){const v=$('cam');if(!v.videoWidth)return;const c=document.createElement('canvas');const s=Math.min(1,1600/v.videoWidth);c.width=v.videoWidth*s;c.height=v.videoHeight*s;
 c.getContext('2d').drawImage(v,0,0,c.width,c.height);const img=c.toDataURL('image/jpeg',.85);say('Reading.');
 try{const p=await api('/api/live/paper',{image:img});SHOTS[p.id]=img;renderPapers();poll(p.id)}catch(e){say('That photo did not work.');alert(e.message)}}
$('snap').onclick=snap;
let PAPERS={};
async function poll(id){for(let i=0;i<90;i++){const p=await api('/api/live/paper/'+id);PAPERS[id]=p;renderPapers();
 if(p.status==='read'){const a=p.fields.find(f=>f.label==='Amount');say('I read '+inr(+a.value)+(p.holder?' for '+p.holder:'')+' on this '+({savings:'passbook',health_insurance:'insurance card',fd:'deposit receipt',gold:'gold slip',pf:'P F slip',credit_card:'card statement',policy_loan:'policy'}[p.kind]||'paper')+'. Correct?');return}
 if(p.status==='failed'){say(p.error||'I could not read that.');return}await new Promise(r=>setTimeout(r,1500))}}
function crop(id,line){const p=PAPERS[id],img=SHOTS[id];const l=p&&p.lines[line-1];if(!img||!l||!l.box)return'';return '<canvas class="crop" data-id="'+id+'" data-line="'+line+'"></canvas>'}
function drawCrops(){document.querySelectorAll('canvas.crop').forEach(cv=>{if(cv.dataset.done)return;const p=PAPERS[cv.dataset.id],l=p.lines[cv.dataset.line-1],im=new Image();im.onload=()=>{const[x0,y0,x1,y1]=l.box,pad=.01;
 const sx=Math.max(0,(x0-pad)*im.width),sy=Math.max(0,(y0-pad)*im.height),sw=Math.min(im.width-sx,(x1-x0+2*pad)*im.width),sh=Math.min(im.height-sy,(y1-y0+2*pad)*im.height);cv.width=sw;cv.height=sh;cv.getContext('2d').drawImage(im,sx,sy,sw,sh,0,0,sw,sh);cv.dataset.done=1};im.src=SHOTS[cv.dataset.id]})}
function renderPapers(){$('papers').innerHTML=Object.values(PAPERS).map(p=>'<div class="card"><div class="paper"><img src="'+(SHOTS[p.id]||'')+'"><div style="flex:1"><b>'+({savings:'Passbook',health_insurance:'Health insurance',fd:'Fixed deposit',gold:'Gold',pf:'Provident fund',credit_card:'Credit card',policy_loan:'Life policy'}[p.kind]||'Paper')+'</b> <span class="muted">'+(p.holder||'')+' '+(p.institution||'')+'</span><br>'+
 (p.status==='reading'?'<span class="pill warn">Reading in TrueForge…</span>':p.status==='failed'?'<span class="pill bad">'+(p.error||'Could not read')+'</span>':p.fields.map(f=>'<div><span class="muted">'+f.label+':</span> <b>'+(/^\\d+$/.test(f.value)&&+f.value>999?inr(+f.value):f.value)+'</b>'+crop(p.id,f.line)+'</div>').join(''))+
 '</div></div>'+(p.status==='read'&&!p.confirmed?'<div class="row" style="margin-top:8px"><button onclick="ok(\\''+p.id+'\\')">✓ Correct</button><button class="ghost" onclick="rm(\\''+p.id+'\\')">Retake</button></div>':p.confirmed?'<span class="pill ok">Confirmed</span>':p.status==='failed'?'<button class="ghost" onclick="rm(\\''+p.id+'\\')">Remove</button>':'')+'</div>').join('');
 drawCrops();$('plan').style.display=Object.values(PAPERS).some(p=>p.confirmed)?'block':'none'}
window.ok=async id=>{PAPERS[id]=await api('/api/live/paper/'+id+'/confirm',{});renderPapers();say('Confirmed. Next paper, or make the plan.')};
window.rm=async id=>{await api('/api/live/paper/'+id+'/remove',{});delete PAPERS[id];renderPapers()};
// ---------- 3. plan, approval, live ----------
let PENDING=null,lastPlan='',lastAsk='',spokenClear=false;
$('plan').onclick=async()=>{try{await api('/api/live/plan',{});show('s3');say('Making your plan. Every number is being checked.');startCam('user');tick()}catch(e){alert(e.message)}};
const ROLE={pay_now:'pays the hospital now',bridge:'short loan until slower money arrives',repays_later:'repays the short loan later'};
async function tick(){try{const s=await api('/api/live/state');const P=s.plan&&s.plan.plan;
 if(P&&s.plan.id!==lastPlan){lastPlan=s.plan.id;$('planstatus').innerHTML=P.shortfall?'<span class="bad">Short by '+inr(P.shortfall)+'</span>':'Covers '+inr(P.coveredInTime)+' before the deadline · family cost <b>'+inr(P.familyCost)+'</b>'+(P.loanAppCost?' (a loan app: '+inr(P.loanAppCost)+')':'');
  $('lines').innerHTML=P.allocations.map(a=>'<div class="line" data-cite="'+a.cite+'"><div><b>'+a.label+'</b><small class="muted">'+(a.institution||'')+' · '+ROLE[a.role]+'</small><small class="muted">🔎 tap for proof: '+a.cite+'</small></div><div style="text-align:right"><b>'+inr(a.amount)+'</b><small class="muted">cost '+inr(a.cost)+'</small></div></div>').join('')+
  P.assessed.filter(a=>a.stop&&a.stop.code!=='NEVER_AUTO').map(a=>'<div class="line"><div><b class="bad">Not used: '+a.label+'</b><small class="muted">'+a.stop.message+'</small></div></div>').join('');
  document.querySelectorAll('.line[data-cite]').forEach(el=>el.onclick=()=>proof(el.dataset.cite))}
 PENDING=s.pending;$('appr').style.display=PENDING?'block':'none';
 if(PENDING){const t={start_live_payments:'Send the payment requests to your family\\'s phones, the hospital and the lenders now?',send_family_message:'Send the plan to your relative?',submit_plan_applications:'Submit the applications?',track_payouts:'Watch the payouts every hour?'}[PENDING.tool]||('Allow '+PENDING.tool+'?');
  $('apprtxt').textContent=t;if(lastAsk!==PENDING.callId){lastAsk=PENDING.callId;say(t+' Show a thumbs up to approve.')}}
 if(s.items&&s.items.length){$('livebox').style.display='block';const need=(P&&P.need)||1;$('bar').style.width=Math.min(100,s.paidNow/need*100)+'%';
  $('got').innerHTML=s.clearedAt?'<b class="ok">Deposit cleared. Admission confirmed.</b>':inr(s.paidNow)+' of '+inr(need)+' reached the hospital';
  if(s.clearedAt&&!spokenClear){spokenClear=true;say('The hospital confirms the deposit is cleared. The admission is confirmed.')}
  $('items').innerHTML=s.items.map(i=>'<div class="line"><div><b>'+i.holder+'</b><small class="muted">'+({payment:'payment',preauth:'cashless insurance',loan:'loan',late:'slow money, repays later'}[i.kind])+' · '+i.ref+'</small>'+(i.reason?'<small class="bad">'+i.reason+'</small>':'')+'</div><div style="text-align:right"><b>'+inr(i.amount)+'</b><br><span class="pill '+({paid:'ok',approved:'ok',disbursed:'ok',failed:'bad',declined:'bad'}[i.status]||'warn')+'">'+i.status+'</span></div></div>').join('')}
}catch(e){}setTimeout(tick,1500)}
async function decide(allow,via){if(!PENDING)return;const r=await api('/api/live/approve',{allow,via,call_id:PENDING.callId}).catch(e=>({error:e.message}));if(r.ok){say(allow?'Approved. Doing it now.':'Okay, I will not do that.');PENDING=null;$('appr').style.display='none'}}
$('yes').onclick=()=>decide(true,'tap');$('no').onclick=()=>decide(false,'tap');
async function proof(cite){const m=cite.match(/(docs\\/paper[0-9a-f]+\\.txt) line (\\d+)/);if(!m){alert('This figure comes from '+cite+'.');return}
 const p=await api('/api/live/proof?doc='+encodeURIComponent(m[1])+'&line='+m[2]).catch(e=>null);if(!p){alert('No photo for '+cite);return}
 const im=new Image();im.onload=()=>{const c=$('pc');c.width=im.width;c.height=im.height;const x=c.getContext('2d');x.drawImage(im,0,0);if(p.box){const[x0,y0,x1,y1]=p.box;x.lineWidth=Math.max(4,im.width/200);x.strokeStyle='#ff2d2d';x.strokeRect(x0*im.width-6,y0*im.height-6,(x1-x0)*im.width+12,(y1-y0)*im.height+12)}
 $('ptxt').textContent='"'+p.text+'" · '+cite;$('proof').style.display='flex'};im.src=p.photo}
</script></main></body></html>`;
}

/** One relative's page: their own jobs, live, with Pay and "I can't pay". */
export function relativePage(name: string, code: string, telegram: string | null): string {
  return head(`Curefund · ${name}`, '#1f4fd8', SKIN + 'main{max-width:520px}.msg{padding:10px 0;border-bottom:1px solid var(--line)}') + `
<header>${LOGO}<h1>Curefund</h1><small>for ${esc(name)}</small></header><main>
<div class="card"><div class="muted">Your family is paying a hospital deposit. Your part appears here as soon as it is needed.</div>${telegram ? `<p><a href="${esc(telegram)}"><button style="width:100%">Get these on Telegram</button></a></p>` : ''}<p class="sim">Test mode: no real money moves.</p></div>
<div id="clear" class="card" style="display:none;background:#0f8a4b;color:#fff;font-weight:800">Deposit cleared. The admission is confirmed. Thank you.</div>
<div class="card"><b>Your jobs</b><div id="inbox" class="muted">Nothing yet.</div></div>
<script>
const C=${JSON.stringify(code)};const inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');let n=0;
async function t(){try{const s=await (await fetch('/r/'+C+'/state')).json();document.getElementById('clear').style.display=s.clearedAt?'block':'none';
 const pending=new Set(s.items.filter(i=>i.kind==='payment'&&i.status==='pending').map(i=>i.key));
 document.getElementById('inbox').innerHTML=s.inbox.slice().reverse().map(m=>'<div class="msg"><div style="color:var(--ink)">'+m.text+'</div><div class="muted" style="font-size:12px">'+new Date(m.at).toLocaleTimeString('en-IN')+'</div>'+(m.payUrl&&pending.has(m.itemKey)?'<div style="display:flex;gap:8px;margin-top:6px"><a href="'+m.payUrl+'" style="flex:1"><button style="width:100%">💳 Pay now</button></a><button class="no" onclick="cant(\\''+m.itemKey+'\\')">I can\\'t pay</button></div>':'')+'</div>').join('')||'Nothing yet.';
 if(s.inbox.length>n&&n>0&&navigator.vibrate)navigator.vibrate([200,100,200]);n=s.inbox.length}catch{}setTimeout(t,2000)}
window.cant=k=>fetch('/r/'+C+'/cant',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:k})});t();
</script></main></body></html>`;
}

/** The projector: every separate system side by side, plus who to scan. */
export function livePage(key: string): string {
  return head('Curefund live', '#1f4fd8', `
body{background:#0b0f14;color:#e8ebf0}header{background:linear-gradient(135deg,#0a2a8f 0%,#1a45c9 48%,#3f7cf0 100%)}.side,.side b{color:#e8ebf0}.side .muted{color:#9aa3b2}.wrap{display:grid;grid-template-columns:360px 1fr 1fr;grid-template-rows:1fr 1fr;gap:10px;padding:10px;height:calc(100vh - 56px)}
.panel{background:#11161d;border:1px solid #222a35;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}.panel h3{margin:0;padding:8px 12px;font:700 13px Inter;color:#9aa3b2;border-bottom:1px solid #222a35;text-transform:uppercase;letter-spacing:.05em}
iframe{border:0;width:100%;flex:1;background:#fff}.side{grid-row:1 / span 2;overflow:auto;padding:12px}.qr{display:flex;gap:10px;align-items:center;margin:8px 0}.qr div:first-child{background:#fff;padding:6px;border-radius:8px;line-height:0}
.ev{font-size:12px;color:#9aa3b2;border-bottom:1px solid #1d242e;padding:4px 0}.it{display:flex;justify-content:space-between;font-size:13px;padding:4px 0;border-bottom:1px solid #1d242e}`) + `
<header><h1>Curefund · live network</h1><small id="tg"></small></header>
<div class="wrap"><div class="panel side"><b>Scan to join</b><div id="qrs" class="muted">Starting…</div><hr style="border-color:#222a35"><b>Requests</b><div id="items"></div><hr style="border-color:#222a35"><b>What just happened</b><div id="ev"></div></div>
<div class="panel"><h3>City Hospital · billing desk</h3><iframe src="/hospital/?k=${esc(key)}"></iframe></div>
<div class="panel"><h3>Star Health · cashless desk</h3><iframe src="/bank/starhealth/?k=${esc(key)}"></iframe></div>
<div class="panel"><h3>State Bank of India · FD loans</h3><iframe src="/bank/sbi/?k=${esc(key)}"></iframe></div>
<div class="panel"><h3>Muthoot Finance · gold loans</h3><iframe src="/bank/muthoot/?k=${esc(key)}"></iframe></div></div>
<script src="${QR}"></script><script>
const K=${JSON.stringify(key)},inr=n=>'₹'+Math.round(n).toLocaleString('en-IN');
const qr=u=>{try{const q=qrcode(0,'M');q.addData(u);q.make();return q.createImgTag(3,0)}catch{return''}};
async function t(){try{const s=await (await fetch('/api/live/state')).json();const base=s.publicUrl;
 document.getElementById('tg').textContent=(s.telegram?'Telegram @'+s.telegram+' · ':'Relatives use web links · ')+base;
 let h='<div class="qr"><div>'+qr(base+'/family?k='+K)+'</div><div><b>Family phone</b><br><span class="muted">voice · camera · 👍</span></div></div>';
 for(const[n,j]of Object.entries(s.joins))h+='<div class="qr"><div>'+qr(j.telegram||j.web)+'</div><div><b>'+n+'</b><br><span class="muted">'+(s.relatives[n]&&s.relatives[n].telegram?'on Telegram ✓':j.telegram?'Telegram':'web page')+'</span></div></div>';
 document.getElementById('qrs').innerHTML=h;
 document.getElementById('items').innerHTML=s.items.map(i=>'<div class="it"><span>'+i.holder+' · '+i.kind+'</span><span>'+inr(i.amount)+' <b>'+i.status+'</b></span></div>').join('')||'<span class="muted">None yet</span>';
 document.getElementById('ev').innerHTML=s.events.slice().reverse().map(e=>'<div class="ev">'+new Date(e.at).toLocaleTimeString('en-IN')+' '+e.text+'</div>').join('')}catch{}setTimeout(t,1500)}t();
</script></body></html>`;
}
