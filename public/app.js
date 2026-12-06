'use strict';
/* ---------- helpers ---------- */
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const r2=n=>Math.round(((+n)||0)*100+Number.EPSILON*100)/100;
const uid=()=>Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const today=()=>iso(new Date());
const pd=s=>new Date(s+'T12:00:00');
const addDays=(s,n)=>{const d=pd(s);d.setDate(d.getDate()+n);return iso(d)};
const daysBetween=(a,b)=>Math.round((pd(b)-pd(a))/864e5);
const monthEnd=(y,m)=>iso(new Date(y,m,0)); // m is 1-12
// Formatting is cached: making a new formatter for each date or amount is slow on long lists (tens of thousands of rows).
const FMT_CACHE=new Map();
const numFmt=()=>{const k='n'+LOC();let f=FMT_CACHE.get(k);if(!f){f=new Intl.NumberFormat(LOC(),{minimumFractionDigits:2,maximumFractionDigits:2});FMT_CACHE.set(k,f)}return f};
const fmtDate=s=>{if(!s)return'';const k=LOC()+s;let v=FMT_CACHE.get(k);if(v===undefined){if(FMT_CACHE.size>50000)FMT_CACHE.clear();v=pd(s).toLocaleDateString(LOC(),{year:'numeric',month:'short',day:'numeric'});FMT_CACHE.set(k,v)}return v};
function money(n,o={}){n=r2(n);const s=numFmt().format(Math.abs(n));const sym=o.sym===false?'':(S.company.currency||'$');const v=isFr()?(sym?s+'\u00a0'+sym:s):sym+s;return n<0?`(${v})`:v}
const mcell=n=>`<span class="${r2(n)<0?'neg':''}">${money(n)}</span>`;
/* Long lists draw the first rows only, with a button to show more, so big books stay quick.
   Totals, running balances and exports always use every row. */
const LIST_PAGE=500,LIST_STEP=1000;
const shownCount=(key,n,page=LIST_PAGE)=>Math.min(n,S.more[key]||page);
const moreRow=(key,shown,total,cols,hint='')=>shown>=total?'':`<tr class="more-row"><td colspan="${cols}"><span class="muted">Showing ${shown.toLocaleString(LOC())} of ${total.toLocaleString(LOC())}.</span> <button type="button" class="btn sm" data-more="${key}" data-more-at="${shown}">Show ${Math.min(LIST_STEP,total-shown).toLocaleString(LOC())} more</button>${hint?` <span class="muted">${hint}</span>`:''}</td></tr>`;

const TYPES=['Asset','Liability','Equity','Income','Cost of Goods Sold','Expense'];
const DETAILS={Asset:[['','Other asset'],['bank','Bank or cash'],['ar','Accounts receivable'],['capital','Capital asset (equipment, vehicles, buildings)']],Liability:[['','Other liability'],['card','Credit card'],['ap','Accounts payable'],['tax','Sales tax payable (GST/HST)'],['qst','QST payable'],['pst','PST or RST payable (BC, Saskatchewan, Manitoba)']],Equity:[['','Other equity'],['ob','Opening balance equity']],Income:[['','Income']],'Cost of Goods Sold':[['','Cost of goods sold']],Expense:[['','Expense']]};
const detailLabel=a=>(DETAILS[a.type]||[]).find(d=>d[0]===(a.detail||''))?.[1]||'';
const debitNormal=t=>t==='Asset'||t==='Expense'||t==='Cost of Goods Sold';
const isPL=t=>t==='Income'||t==='Expense'||t==='Cost of Goods Sold';
const TLABEL={invoice:'Invoice',salesreceipt:'Sales receipt',invadjust:'Inventory adjustment',bill:'Bill',payment:'Payment received',billpayment:'Bill payment',expense:'Expense',deposit:'Deposit',transfer:'Transfer',journal:'Journal entry',taxpayment:'Sales tax payment',credit:'Credit note',vcredit:'Vendor credit',refund:'Refund to customer',vrefund:'Refund from vendor',qmadjust:'Sales tax adjustment',custdeposit:'Customer deposit',depapply:'Deposit used',deprefund:'Deposit refunded'};

/* ---------- state + server API ---------- */
const S={more:{},accounts:[],entries:[],docs:[],contacts:[],company:{name:'My Business',fyStart:1,taxName:'HST',taxRate:13,terms:30,currency:'$'},
  loaded:false,connErr:false,rev:-1,view:'dashboard',param:null,
  sales:{tab:'docs',status:'all'},exp:{tab:'docs',status:'all'},tx:{q:'',type:'',from:'',to:'',tag:''},
  rep:{tab:'pl',period:'fy',from:'',to:''},reg:{from:'',to:''}};
const COLS=['accounts','entries','docs','contacts','items','budgets','trips','pos','projects','times','assets','vehicles','estimates','recurring','delayed','bankTxns','rules','recons','filings','employees','payruns','shiftworkers','workshifts','receipts','attachments','questions','engagements','requests'];
COLS.forEach(c=>{if(!S[c])S[c]=[]});

let CO=null; // id of the company whose books are open
/** Is a plan feature on for the open company (in the firm's plan or an add-on such as Payroll, and not switched off in its settings)? See plans.js. */
const feat=k=>TallyPlans.featureOn(typeof ME!=='undefined'&&ME?ME.firmPlan:'thrive',S.company&&S.company.features,k,S.featureAddons,typeof ME!=='undefined'&&ME?ME.firmEarly:[]);
/** "In the Grow plan" for a feature the firm's plan doesn't have (translated as a whole). */
const inPlanPill=k=>`<span class="pill quiet">${esc(T(`In the ${TallyPlans.PLANS[TallyPlans.planFor(k)].label} plan`))}</span>`;
/* Custom roles (roles.js): can the signed-in person see (or, with 'edit', change) this area of the books?
   Only a staff member with one of the firm's own roles is limited; the server enforces the same rules. */
const perm=(a,l='view')=>TallyRoles.can(typeof ME!=='undefined'&&ME?ME.perms:null,a,l);
const permAll=l=>Object.keys(TallyRoles.AREAS).every(a=>perm(a,l));
// Every transaction comes with Reports, Accounting, Banking or Sales tax (their totals need the whole ledger).
const ledgerOn=()=>perm('reports')||perm('accounting')||perm('banking')||perm('salestax');
const VIEW_AREA={sales:'sales',projects:'sales',expenses:'expenses',receipts:'expenses',yard:'expenses',banking:'banking',salestax:'salestax',payroll:'payroll',timesheets:'timesheets',review:'accounting',accounts:'accounting',yearfiles:'accounting',assets:'accounting',reports:'reports',settings:'settings',activity:'settings'};
// Import data: open when the role can change at least one of the things it imports (TallyRoles.IMPORT_AREA).
const importOk=k=>k==='items'?perm('sales','edit')||perm('expenses','edit'):perm(TallyRoles.IMPORT_AREA[k]||'accounting','edit');
const viewOk=v=>v==='transactions'||v==='register'?ledgerOn():v==='convert'?permAll('edit'):v==='dataimport'?Object.keys(TallyRoles.IMPORT_AREA).some(importOk):!VIEW_AREA[v]||perm(VIEW_AREA[v]);
const NEW_AREA={invoice:'sales',sreceipt:'sales',payment:'sales',credit:'sales',delayedcharge:'sales',delayedcredit:'sales',bill:'expenses',billpayment:'expenses',expense:'expenses',vcredit:'expenses',deposit:'banking',transfer:'banking',import:'banking',journal:'accounting',account:'accounting',payrun:'payroll',employee:'payroll'};
const newOk=k=>k==='contact'?perm('sales','edit')||perm('expenses','edit'):k==='dataimport'?viewOk('dataimport'):!NEW_AREA[k]||perm(NEW_AREA[k],'edit');
let MODAL_AREA=null; // the area of the form being opened (set around each form; see the end of auth.js)
// Company-scoped API paths: '/api/state' is sent as '/api/c/<company>/state'.
function coUrl(url){
  if(!/^\/api\/(?!companies|events|health|backups|auth|users|roles(?:\/|$)|security|sysmail|firms?(?:\/|$)|licences?(?:\/|$)|overview(?:\/|$)|ai$|plaid$|ledgers$|inbound$|billing(?:\/|$)|invoicing$|yearends(?:\/|$)|restaurant-group|c\/)/.test(url))return url;
  if(!CO)throw new Error('Open a company first.');
  return url.replace(/^\/api\//,`/api/c/${encodeURIComponent(CO)}/`);
}
async function api(method,url,body,retried){
  let r;const asked=url;url=coUrl(url);
  try{r=await fetch(url,{method,headers:body!==undefined?{'Content-Type':'application/json'}:{},body:body!==undefined?JSON.stringify(body):undefined})}
  catch(e){throw new Error("Can't reach the Sumlora server. Check that it's still running.")}
  let j=null;try{j=await r.json()}catch(e){}
  if(!r.ok){
    // The books are closed for that date: offer to unlock them, then try again once.
    // This company has a code and this session hasn't typed it (or the code changed): ask, then try again once.
    if(r.status===423&&j&&j.codeRequired&&!retried&&CO&&url.startsWith(`/api/c/${encodeURIComponent(CO)}/`)&&await askCode(CO))return api(method,asked,body,true);
    if(r.status===423&&j&&j.closedThrough&&!retried&&typeof ME!=='undefined'&&ME&&ME.role!=='client'&&await unlockClosed(j.closedThrough))return api(method,asked,body,true);
    const err=new Error((j&&j.error)||`The server answered ${r.status}.`);err.status=r.status;err.info=j||{};
    // Signed out (expired, locked, or another tab signed out): ask to sign in again, then carry on.
    if(r.status===401&&!url.startsWith('/api/auth/')&&typeof sessionEnded==='function')sessionEnded(j);
    // The licence ended (desktop app): the books turn view only.
    if(r.status===402&&j&&j.licence&&typeof licenceEnded==='function')licenceEnded();
    if(r.status===402&&j&&j.billing&&typeof billingLockFromError==='function')billingLockFromError(j);
    if(r.status===403&&j&&j.mustChange&&typeof renderLock==='function')renderLock('password');
    if(r.status===403&&j&&j.mustEnroll&&typeof renderLock==='function')renderLock('enroll');
    if(r.status===403&&j&&j.mustAgree&&typeof renderLock==='function')renderLock('terms');
    throw err;
  }
  return j;
}
let loading=null,reloadQueued=false;
async function load(){
  if(loading){reloadQueued=true;return loading}
  if(!CO)return;
  const co=CO;
  loading=(async()=>{
    try{const s=await api('GET','/api/state');if(co!==CO)return;COLS.forEach(c=>S[c]=s[c]||[]);S.company={...S.company,...s.company};S.assistant=s.assistant||{on:false};S.automationEntitled=s.automationEntitled===true;S.addons=s.addons||{};S.featureAddons=s.featureAddons||{};S.approvalOwners=s.approvalOwners||1;S.reminders=s.reminders||[];S.team=s.team||[];S.rev=s.rev;S.connErr=false}
    catch(e){S.connErr=true}
    S.loaded=true;scheduleRender();
  })();
  await loading;loading=null;
  if(reloadQueued){reloadQueued=false;return load()}
}
async function write(fn){try{await fn();await load();return true}catch(e){toast(e.message,true);return false}}
// Editing a transaction keeps its cleared/reconciled marks for bank accounts it still uses.
function keepClear(col,id,data){
  if(col!=='entries'||!data||data.clear!==undefined)return data;
  const prev=S.entries.find(e=>e.id===id);if(!prev||!prev.clear)return data;
  const used=new Set((data.lines||[]).map(l=>l.account));const clear={};
  for(const[k,v]of Object.entries(prev.clear))if(used.has(k))clear[k]=v;
  return Object.keys(clear).length?{...data,clear}:data;
}
// Before saving a transaction dated in a period whose sales tax return was filed, ask first.
async function filedOk(writes){
  if(typeof filedWarning!=='function')return true;
  // Only changes to amounts, accounts or dates matter; ticking a transaction as cleared doesn't.
  const same=(a,b)=>a&&b&&a.date===b.date&&JSON.stringify(a.lines)===JSON.stringify(b.lines);
  const touched=writes.filter(w=>w.collection==='entries').filter(w=>w.op==='delete'||!same(S.entries.find(e=>e.id===w.id),w.data)).flatMap(w=>[w.op==='set'?w.data:null,S.entries.find(e=>e.id===w.id)]);
  const f=filedWarning(touched);
  return !f||confirmBox('This period’s return was filed',`This change affects sales tax between ${fmtDate(f.from)} and ${fmtDate(f.to)}, which you already filed. Your books will no longer match the return, and you may need to file an amendment. Save anyway?`,'Save anyway');
}
// Editing a transaction or bill keeps the receipt attached to it.
function keepReceipt(col,id,data){
  if((col!=='entries'&&col!=='docs')||!data||data.receiptId!==undefined)return data;
  const prev=S[col].find(x=>x.id===id);return prev&&prev.receiptId?{...data,receiptId:prev.receiptId}:data;
}
async function put(col,id,data){if(!await filedOk([{op:'set',collection:col,id,data}]))return false;return write(()=>api('PUT',`/api/records/${col}/${encodeURIComponent(id)}`,strip(keepReceipt(col,id,keepClear(col,id,data)))))}
async function del(col,id){if(!await filedOk([{op:'delete',collection:col,id}]))return false;return write(()=>api('DELETE',`/api/records/${col}/${encodeURIComponent(id)}`))}
async function batch(writes,expectedRev){
  if(!await filedOk(writes))return false;
  const all=writes.map(w=>({...w,data:w.data&&strip(keepReceipt(w.collection,w.id,keepClear(w.collection,w.id,w.data)))}));
  return write(async()=>{for(let i=0;i<all.length;i+=400){const result=await api('POST','/api/batch',{writes:all.slice(i,i+400),...(expectedRev!==undefined?{expectedRev}:{})});if(expectedRev!==undefined)expectedRev=result.rev}});
}
const putCompany=data=>write(()=>api('PUT','/api/settings',data));
const strip=o=>{const c={...o};delete c.id;return c};

/* ---------- ledger math ---------- */
let PC=null;
// cls: the line's own class when it has one (classes on each line), else the transaction's ('' = none).
function postings(){if(PC)return PC;PC=[];for(const e of S.entries)for(const l of(e.lines||[]))PC.push({e,account:l.account,debit:+l.debit||0,credit:+l.credit||0,memo:l.memo||'',date:e.date,cls:(l.cls!=null?l.cls:e.cls)||''});return PC}
const acct=id=>S.accounts.find(a=>a.id===id);
// Look up a transaction by id without scanning every transaction (rebuilt whenever the books reload).
let EB=null,EBsrc=null,EBn=-1;
const entryById=id=>{if(EBsrc!==S.entries||EBn!==S.entries.length){EB=new Map(S.entries.map(e=>[e.id,e]));EBsrc=S.entries;EBn=S.entries.length}return EB.get(id)};
const acctName=id=>{const a=acct(id);return a?a.name:'(deleted account)'};
const byDetail=d=>S.accounts.find(a=>a.detail===d&&a.active!==false)||S.accounts.find(a=>a.detail===d);
const contact=id=>S.contacts.find(c=>c.id===id);
const contactName=id=>contact(id)?.name||'';
const sortAccts=arr=>arr.slice().sort((a,b)=>TYPES.indexOf(a.type)-TYPES.indexOf(b.type)||String(a.code||'').localeCompare(String(b.code||''),undefined,{numeric:true})||a.name.localeCompare(b.name));
function rawBal(id,from,to){let d=0,c=0;for(const p of postings())if(p.account===id&&(!from||p.date>=from)&&(!to||p.date<=to)){d+=p.debit;c+=p.credit}return r2(d-c)}
function bal(id,from,to){const a=acct(id);const r=rawBal(id,from,to);return a&&!debitNormal(a.type)?r2(-r):r}
function fyStartOf(s){const m=+S.company.fyStart||1;const d=pd(s);let y=d.getFullYear();if(d.getMonth()+1<m)y--;return `${y}-${pad(m)}-01`}
function fyEndOf(s){const st=pd(fyStartOf(s));return iso(new Date(st.getFullYear()+1,st.getMonth(),0))}
function netIncome(from,to){let n=0;for(const a of S.accounts){if(a.type==='Income')n+=bal(a.id,from,to);else if(a.type==='Expense'||a.type==='Cost of Goods Sold')n-=bal(a.id,from,to)}return r2(n)}
// Settled on a document: payments (or, for a credit, refunds) pointing at it, plus credits used on it
// (or, for a credit, what it was used on).
function paidOn(docId,exceptEntry){
  let s=S.entries.filter(e=>e.applyTo===docId&&e.id!==exceptEntry).reduce((t,e)=>t+(+e.amount||0),0);
  for(const c of S.docs){if(!c.applied)continue;for(const a of c.applied)if(c.id===docId||a.docId===docId)s+=+a.amount||0}
  return r2(s);
}
function docStatus(d){if(d.kind==='sreceipt')return{k:'paid',label:'Paid',bal:0};const b=r2((+d.total||0)-paidOn(d.id));if(isCreditKind(d.kind))return b<=0.004?{k:'paid',label:'Used',bal:0}:{k:'open',label:'Available',bal:b};if(b<=0.004)return{k:'paid',label:'Paid',bal:0};if(d.due&&d.due<today())return{k:'overdue',label:'Overdue',bal:b};if(b<r2(d.total))return{k:'partial',label:'Partial',bal:b};return{k:'open',label:'Open',bal:b}}
const entryTotal=e=>r2((e.lines||[]).reduce((s,l)=>s+(+l.debit||0),0));
const hasExamples=()=>COLS.some(c=>S[c].some(x=>x.example));

/* ---------- render loop ---------- */
let rq=0;
function scheduleRender(){PC=null;if(rq)return;rq=requestAnimationFrame(()=>{rq=0;renderMain()})}
function ready(){return S.loaded}
function go(view,param=null){S.view=view;S.param=param;S.more={};renderMain();window.scrollTo(0,0)}
function renderMain(){
  $('#coName').textContent=CO?(S.loaded?S.company.name:'Opening…'):'No company open';
  document.title=CO&&S.loaded?`${S.company.name} · Sumlora`:'Sumlora';
  document.body.classList.toggle('no-co',!CO);
  $$('#nav button').forEach(b=>{if(b.dataset.view===S.view)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current')});
  const noCo=S.view==='companies'||S.view==='users'||S.view==='signins'||S.view==='firms'||S.view==='licences'||S.view==='overview'||S.view==='yearends'||S.view==='restaurantGroup';
  if(typeof drawReminders==='function')drawReminders();
  if(!noCo&&!ready())return;
  const od=S.docs.filter(d=>d.kind==='invoice'&&docStatus(d).k==='overdue').length;
  const oc=$('#odCount');oc.hidden=!od;oc.textContent=od;
  const nb=S.bankTxns.filter(b=>b.status==='new').length;const bc=$('#bankCount');bc.hidden=!nb;bc.textContent=nb;
  const nt=overdueReturns();const tc=$('#taxCount');tc.hidden=!nt;tc.textContent=nt;
  const np=overdueRemits();const pc=$('#payCount');pc.hidden=!np;pc.textContent=np;
  const na=typeof apCount==='function'?apCount():0;const ac=$('#apCount');if(ac){ac.hidden=!na;ac.textContent=na}
  const nr=S.receipts.filter(r=>r.status==='inbox').length;const rc=$('#rcCount');if(rc){rc.hidden=!nr;rc.textContent=nr}
  const tsb=$('#nav [data-view=timesheets]');if(tsb)tsb.hidden=!(S.company.features&&S.company.features.timesheets===true)||!perm('timesheets');
  if(S.view==='timesheets'&&(!(S.company.features&&S.company.features.timesheets===true)||!perm('timesheets')))S.view='dashboard';
  const pnb=$('#nav [data-view=payroll]');if(pnb)pnb.hidden=!feat('payroll');
  if(S.view==='payroll'&&!feat('payroll'))S.view='dashboard';
  const yb=$('#nav [data-view=yard]');if(yb)yb.hidden=!(typeof yardOn==='function'&&yardOn())||!!(ME&&ME.role==='client');
  if(S.view==='yard'&&!(typeof yardOn==='function'&&yardOn()))S.view='dashboard';
  for(const[v,k]of[['projects','projects'],['assets','fixedAssets']]){const b=$(`#nav [data-view=${v}]`);if(b)b.hidden=!feat(k)||(v==='assets'&&ME&&ME.role==='client');if(S.view===v&&!feat(k))S.view='dashboard'}
  // Year-end files: firm staff only, and only once the feature is on (coming soon for now).
  const yfb=$('#nav [data-view=yearfiles]');if(yfb)yfb.hidden=!(typeof yfOn==='function'&&yfOn());
  // Requests from the accountant (year-end files): for the client, and for staff, while any exist.
  const rqb=$('#nav [data-view=requests]');if(rqb){rqb.hidden=!(typeof yfReqOn==='function'&&yfReqOn());const n=S.requests.filter(r=>ME&&ME.role==='client'?['open','returned'].includes(r.status):r.status==='sent').length,c=$('#rqCount');if(c){c.hidden=!n;c.textContent=n}}
  if(S.view==='requests'&&!(typeof yfReqOn==='function'&&yfReqOn()))S.view='dashboard';
  if(S.view==='yearfiles'&&!(typeof yfOn==='function'&&yfOn()))S.view='dashboard';
  const rvb=$('#nav [data-view=review]');if(rvb){const client=ME&&ME.role==='client';rvb.firstChild.textContent=client?'Questions ':'Review ';rvb.hidden=client&&!S.questions.length;
    const nq=questionsWaiting()+(client?0:reviewCount()),rv=$('#rvCount');rv.hidden=!nq;rv.textContent=nq}
  // A custom role: hide what it doesn't include, and the ways to change what it can only view.
  const lim=!!(typeof ME!=='undefined'&&ME&&ME.perms);
  if(lim){$$('#nav button').forEach(b=>{if(!viewOk(b.dataset.view))b.hidden=true});if(!noCo&&!viewOk(S.view))S.view='dashboard'}
  document.body.classList.toggle('area-ro',lim&&!!VIEW_AREA[S.view]&&!perm(VIEW_AREA[S.view],'edit'));
  document.body.classList.toggle('perm-limited',lim&&!permAll('edit'));
  const V={companies:vCompanies,users:vUsers,signins:vSignins,firms:vFirms,licences:vLicences,overview:vOverview,restaurantGroup:vRestaurantGroup,activity:vActivity,dashboard:vDashboard,projects:vProjects,assets:vAssets,yard:typeof vYard==='function'?vYard:vDashboard,sales:()=>vDocs('invoice'),expenses:()=>vDocs('bill'),transactions:vTx,accounts:vAccounts,register:vRegister,banking:vBanking,salestax:vSalesTax,review:vReviewPage,payroll:vPayroll,timesheets:shiftPage,yearfiles:typeof vYearFiles==='function'?vYearFiles:vDashboard,requests:typeof vRequests==='function'?vRequests:vDashboard,yearends:typeof vYearEnds==='function'?vYearEnds:vDashboard,receipts:vReceipts,convert:vConvert,dataimport:typeof vDataImport==='function'?vDataImport:vDashboard,reports:vReports,settings:vSettings}[S.view]||vDashboard;
  const main=$('#main');
  const keepFocus=document.activeElement&&main.contains(document.activeElement)&&document.activeElement.id?document.activeElement.id:null;
  main.innerHTML=(typeof licenceBanner==='function'?licenceBanner():'')+(noCo?'':banners())+V();
  $$('[data-new]').forEach(b=>{b.hidden=!newOk(b.dataset.new)});
  $$('#newMenu .col').forEach(c=>{c.hidden=!$$('[data-new]',c).some(b=>!b.hidden)});$('#newBtn').hidden=!$$('#newMenu [data-new]').some(b=>!b.hidden);
  bindMain(main);
  if(S.view==='yearfiles'&&typeof yfBind==='function')yfBind(main);
  if(S.view==='requests'&&typeof rqBind==='function')rqBind(main);
  if(typeof syncAssistant==='function')syncAssistant();
  if(keepFocus){const el=document.getElementById(keepFocus);if(el){el.focus();if(el.setSelectionRange&&el.type==='search'){const n=el.value.length;el.setSelectionRange(n,n)}}}
}
function banners(){
  let h='';
  if(typeof ME!=='undefined'&&ME&&ME.readOnly)h+=`<div class="banner"><span><b>View only.</b> You can look at everything in these books, but changes are turned off for your account.</span></div>`;
  if(S.connErr)h+=`<div class="banner err"><span><b>Can't reach the server.</b> Showing the last data loaded. Changes won't save until the connection is back.</span><button class="btn sm" data-act="retry">Try again</button></div>`;
  else if(!S.entries.length&&!S.docs.length&&!S.contacts.length)h+=`<div class="banner"><span><b>Your books are empty.</b> Start with + New, bring a client over from QuickBooks or Sage, or load example data to see how everything fits together.</span><span class="actions">${ME&&ME.role!=='client'?'<button class="btn sm" data-go="convert">Bring over from QuickBooks or Sage</button>':''}<button class="btn sm" data-act="load-examples">Load example data</button></span></div>`;
  if(typeof BK!=='undefined'&&BK&&(!BK.enabled||BK.lastError))h+=`<div class="banner err"><span><b>${BK.enabled?'Backups aren’t working.':'Automatic backups are off.'}</b> ${BK.enabled?esc(BK.lastError):'Turn them on so your clients’ books are safe if this computer fails.'}</span><button class="btn sm" data-go="settings">Fix in Settings</button></div>`;
  if(typeof recBanner==='function'&&S.view!=='settings')h+=recBanner()+opIssueBanner();
  if(hasExamples())h+=`<div class="banner"><span><b>Example data is loaded</b> so you can see how things work. Clear it when you're ready to enter your real books.</span><button class="btn sm" data-act="clear-examples">Clear example data</button></div>`;
  return h;
}
// An Import button on a list, for people who can change the books (see dataimport.js).
const diStaffBtn=(type,cls='btn sm')=>typeof diOpen==='function'&&ME&&ME.role!=='client'&&!ME.readOnly&&importOk(type)?`<button class="${cls}" data-diopen="${type}">Import</button>`:'';
const head=(title,sub,actions='')=>`<div class="head"><div><h1>${esc(title)}</h1>${sub?`<div class="sub">${sub}</div>`:''}</div><div class="actions">${actions}</div></div>`;
const emptyRow=(cols,title,msg)=>`<tr><td colspan="${cols}"><div class="empty"><b>${title}</b>${msg}</div></td></tr>`;

/* ---------- views ---------- */
function vDashboard(){
  const t=today(),fy=fyStartOf(t);
  const banks=sortAccts(S.accounts.filter(a=>a.detail==='bank'||a.detail==='card'));
  const cash=r2(S.accounts.filter(a=>a.detail==='bank').reduce((s,a)=>s+bal(a.id),0));
  const inv=S.docs.filter(d=>d.kind==='invoice').map(d=>({d,st:docStatus(d)}));
  const bills=S.docs.filter(d=>d.kind==='bill').map(d=>({d,st:docStatus(d)}));
  const ar=r2(inv.reduce((s,x)=>s+x.st.bal,0)),ap=r2(bills.reduce((s,x)=>s+x.st.bal,0));
  const od=inv.filter(x=>x.st.k==='overdue');
  const ni=netIncome(fy,t);
  const attention=[...od.map(x=>({...x,why:`${daysBetween(x.d.due,t)} days overdue`})),
    ...bills.filter(x=>x.st.bal>0&&x.d.due&&x.d.due<=addDays(t,7)).map(x=>({...x,why:x.d.due<t?`${daysBetween(x.d.due,t)} days overdue`:`Due ${fmtDate(x.d.due)}`}))];
  const recent=S.entries.slice().sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0)).slice(0,8);
  return head('Dashboard',`${esc(S.company.name)} · Fiscal year from ${fmtDate(fy)}`,`<button class="btn" data-new="expense">Record expense</button><button class="btn primary" data-new="invoice">New invoice</button>`)+
  `<div class="tiles">
    <div class="tile"><span class="lbl">Cash on hand</span><span class="val">${mcell(cash)}</span><span class="note">${(n=>`${n} bank account${n===1?'':'s'}`)(S.accounts.filter(a=>a.detail==='bank').length)}</span></div>
    <div class="tile"><span class="lbl">Customers owe you</span><span class="val">${money(ar)}</span><span class="note">${od.length?`<span class="neg">${od.length} overdue · ${money(od.reduce((s,x)=>s+x.st.bal,0))}</span>`:'Nothing overdue'}</span></div>
    <div class="tile"><span class="lbl">You owe vendors</span><span class="val">${money(ap)}</span><span class="note">${(n=>`${n} unpaid bill${n===1?'':'s'}`)(bills.filter(x=>x.st.bal>0).length)}</span></div>
    <div class="tile"><span class="lbl">${W('Net income, this fiscal year')}</span><span class="val">${mcell(ni)}</span><span class="note">${fmtDate(fy)} – today</span></div>
  </div>
  <div class="grid2">
    <div class="stack">
      <div class="panel"><h3>Income and expenses, last 6 months<span class="legend"><span><i style="background:var(--bar-in)"></i>Income</span><span><i style="background:var(--bar-out)"></i>Expenses</span></span></h3><div class="pad">${chart6()}</div></div>
      <div class="panel"><h3>Recent transactions<button class="btn ghost sm" data-go="transactions">View all</button></h3>
        <div class="tbl-wrap"><table><tbody>${recent.length?recent.map(e=>`<tr class="click" data-entry="${e.id}"><td class="muted" style="white-space:nowrap">${fmtDate(e.date)}</td><td>${TLABEL[e.type]||e.type}${e.ref?` <span class="mono muted">#${esc(e.ref)}</span>`:''}</td><td class="trunc" translate="no">${esc(contactName(e.contactId)||e.memo||'')}</td><td class="n">${money(entryTotal(e))}</td></tr>`).join(''):emptyRow(4,'No transactions yet','Use + New to record an invoice, expense or deposit.')}</tbody></table></div></div>
    </div>
    <div class="stack">
      <div class="panel"><h3>Needs attention</h3>${attention.length?`<div class="tbl-wrap"><table><tbody>${attention.map(x=>`<tr class="click" data-doc="${x.d.id}"><td><div>${x.d.kind==='invoice'?'Invoice':'Bill'} ${x.d.number?`<span class="mono">#${esc(x.d.number)}</span>`:''}</div><div class="muted" style="font-size:12.5px">${esc(contactName(x.d.contactId))} · <span class="${x.st.k==='overdue'?'neg':''}">${x.why}</span></div></td><td class="n">${money(x.st.bal)}</td></tr>`).join('')}</tbody></table></div>`:`<div class="empty"><b>All caught up</b>No overdue invoices or bills due this week.</div>`}</div>
      <div class="panel"><h3>Bank and card accounts</h3><div class="tbl-wrap"><table><tbody>${banks.length?banks.map(a=>`<tr class="click" data-acct="${a.id}"><td><span translate="no">${esc(a.name)}</span><div class="muted" style="font-size:12px">${detailLabel(a)}</div></td><td class="n">${mcell(bal(a.id))}</td></tr>`).join(''):emptyRow(2,'No bank accounts','Add one under Chart of accounts.')}</tbody></table></div></div>
    </div>
  </div>`;
}
function chart6(){
  const now=pd(today());const months=[];
  for(let i=5;i>=0;i--){const d=new Date(now.getFullYear(),now.getMonth()-i,1);const y=d.getFullYear(),m=d.getMonth()+1;months.push({lbl:d.toLocaleDateString(LOC(),{month:'short'}),from:`${y}-${pad(m)}-01`,to:monthEnd(y,m)})}
  months.forEach(m=>{m.inc=0;m.exp=0;for(const a of S.accounts){if(a.type==='Income')m.inc+=bal(a.id,m.from,m.to);else if(isPL(a.type))m.exp+=bal(a.id,m.from,m.to)}m.inc=Math.max(0,r2(m.inc));m.exp=Math.max(0,r2(m.exp))});
  const max=Math.max(1,...months.map(m=>Math.max(m.inc,m.exp)));
  const mag=Math.pow(10,Math.floor(Math.log10(max)));const stepC=[1,2,2.5,5,10].map(s=>s*mag).find(s=>max/s<=4)||mag*10;const top=Math.ceil(max/stepC)*stepC;
  const W=600,H=220,L=56,R=8,T=10,B=26,ch=H-T-B,cw=(W-L-R)/6,bw=Math.min(28,cw*.3);
  const y=v=>T+ch-(v/top)*ch;
  let g='';for(let v=0;v<=top+1e-9;v+=stepC){g+=`<line class="grid" x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${v>=1000?(v/1000).toLocaleString(LOC())+'k':v}</text>`}
  const bars=months.map((m,i)=>{const cx=L+cw*i+cw/2;return `<g><title>${m.lbl}: ${(tr('Income')??'Income').toLowerCase()} ${money(m.inc)}, ${(tr('Expenses')??'Expenses').toLowerCase()} ${money(m.exp)}</title><rect x="${cx-bw-2}" y="${y(m.inc)}" width="${bw}" height="${Math.max(0,T+ch-y(m.inc))}" rx="2" fill="var(--bar-in)"/><rect x="${cx+2}" y="${y(m.exp)}" width="${bw}" height="${Math.max(0,T+ch-y(m.exp))}" rx="2" fill="var(--bar-out)"/><text x="${cx}" y="${H-8}" text-anchor="middle">${m.lbl}</text></g>`}).join('');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Monthly income and expenses">${g}<line class="base" x1="${L}" x2="${W-R}" y1="${T+ch}" y2="${T+ch}"/>${bars}</svg>`;
}

/** The Show menu on the Sales and Expenses lists (Sales also has sales receipts and delayed charges). */
const docStatusOptions=inv=>`<option value="all">All</option><option value="unpaid">Unpaid</option><option value="overdue">Overdue</option><option value="paid">Paid</option><option value="credits">${inv?'Credit notes':'Vendor credits'}</option>${inv?'<option value="receipts">Sales receipts</option><option value="delayed">Delayed charges</option>':''}`;
function vDocs(kind){
  const inv=kind==='invoice',st=inv?S.sales:S.exp,ck=inv?'customer':'vendor';
  const tabs=`<div class="tabs" role="tablist"><button role="tab" data-dtab="docs" aria-selected="${st.tab==='docs'}">${inv?'Invoices':'Bills'}</button>${inv?`<button role="tab" data-dtab="estimates" aria-selected="${st.tab==='estimates'}">Estimates</button>`:''}<button role="tab" data-dtab="recurring" aria-selected="${st.tab==='recurring'}">Recurring</button><button role="tab" data-dtab="contacts" aria-selected="${st.tab==='contacts'}">${inv?'Customers':'Vendors'}</button>${inv?`<button role="tab" data-dtab="items" aria-selected="${st.tab==='items'}">Products and services</button>`:`${typeof apOn==='function'&&apOn()?`<button role="tab" data-dtab="approvals" aria-selected="${st.tab==='approvals'}">Waiting for approval</button>`:''}<button role="tab" data-dtab="pos" aria-selected="${st.tab==='pos'}">Purchase orders</button><button role="tab" data-dtab="mileage" aria-selected="${st.tab==='mileage'}">Mileage</button>`}</div>`;
  const actions=inv?`${typeof salesMailButtons==='function'?salesMailButtons():''}<button class="btn" data-new="credit">Credit note</button><button class="btn" data-new="payment">Receive payment</button><button class="btn" data-new="sreceipt">Sales receipt</button><button class="btn primary" data-new="invoice">New invoice</button>`:`${typeof aiReceiptButton==='function'?aiReceiptButton():''}<button class="btn" data-new="vcredit">Vendor credit</button><button class="btn" data-new="billpayment">Pay bill</button><button class="btn" data-new="expense">Expense</button><button class="btn primary" data-new="bill">New bill</button>`;
  const h=head(inv?'Sales':'Expenses',inv?'Invoices you send and the customers who owe you':'Bills you receive and the vendors you pay',actions)+tabs;
  const ckind=inv?'credit':'vcredit';
  const docs=S.docs.filter(d=>d.kind===kind).map(d=>({d,s:docStatus(d)}));
  const credits=S.docs.filter(d=>d.kind===ckind).map(d=>({d,s:docStatus(d)}));
  const receipts=inv?S.docs.filter(d=>d.kind==='sreceipt').map(d=>({d,s:docStatus(d)})):[];
  if(st.tab==='items'&&inv)return h+vItems();
  if(st.tab==='pos'&&!inv)return h+vPos();
  if(st.tab==='approvals'&&!inv){if(typeof apOn==='function'&&apOn())return h+vApprovals();st.tab='docs'}
  if(st.tab==='mileage'&&!inv)return h+vMileage();
  if(st.tab==='estimates'&&inv)return h+vEstimates();
  if(st.tab==='recurring')return h+vRecurring(kind);
  if(st.tab==='contacts'){
    const cs=S.contacts.filter(c=>c.kind===ck).sort((a,b)=>a.name.localeCompare(b.name));
    const deps=inv&&typeof depCredits==='function'?depCredits():{}; // deposits held on estimates count as a credit
    return h+`<div class="panel"><div class="toolbar"><span class="grow muted">${cs.length} ${ck}s</span>${diStaffBtn(inv?'customers':'vendors')}<button class="btn sm" data-newcontact="${ck}">+ Add ${ck}</button></div><div class="tbl-wrap"><table><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th class="n">Open balance</th><th class="n">Overdue</th></tr></thead><tbody>${cs.length?cs.map(c=>{const mine=docs.filter(x=>x.d.contactId===c.id);const ob=mine.reduce((s,x)=>s+x.s.bal,0)-credits.filter(x=>x.d.contactId===c.id).reduce((s,x)=>s+x.s.bal,0)-(inv&&!c.currency?deps[c.id]||0:0),ov=mine.filter(x=>x.s.k==='overdue').reduce((s,x)=>s+x.s.bal,0);return `<tr class="click" data-contact="${c.id}"><td>${esc(c.name)} ${c.example?'<span class="pill ex">Example</span>':''}${c.currency?` <span class="pill quiet">${esc(c.currency)}</span>`:''}</td><td>${esc(c.email||'')}</td><td>${esc(c.phone||'')}</td><td class="n">${moneyC(ob,c.currency)}</td><td class="n ${ov?'neg':''}">${ov?moneyC(ov,c.currency):'—'}</td></tr>`}).join(''):emptyRow(5,`No ${ck}s yet`,`Add your first ${ck} to start ${inv?'invoicing':'tracking bills'}.`)}</tbody></table></div></div>`;
  }
  const sum=k=>r2(docs.filter(x=>k(x)).reduce((s,x)=>s+x.s.bal*(+x.d.fx||1),0)); // in Canadian dollars
  const t30=addDays(today(),-30);
  const paid30=r2(S.entries.filter(e=>e.type===(inv?'payment':'billpayment')&&e.date>=t30).reduce((s,e)=>s+(+e.amount||0),0));
  const chips=`<div class="chips"><div class="chip"><div class="lbl">Open</div><div class="val">${money(sum(x=>x.s.bal>0))}</div></div><div class="chip"><div class="lbl">Overdue</div><div class="val ${sum(x=>x.s.k==='overdue')?'neg':''}">${money(sum(x=>x.s.k==='overdue'))}</div></div><div class="chip"><div class="lbl">${inv?'Received':'Paid'}, last 30 days</div><div class="val">${money(paid30)}</div></div></div>`;
  if(inv&&st.status==='delayed'&&typeof vDelayed==='function')return h+vDelayed();
  const list=docs.concat(credits,receipts).filter(x=>st.status==='all'||(st.status==='credits'?isCreditKind(x.d.kind):st.status==='receipts'?x.d.kind==='sreceipt':isCreditKind(x.d.kind)?false:(st.status==='unpaid'?x.s.bal>0:x.s.k===st.status))).sort((a,b)=>b.d.date.localeCompare(a.d.date)||String(b.d.number).localeCompare(String(a.d.number),undefined,{numeric:true}));
  // Batch actions (docout.js): on Sales only, since bills have no PDF to send or print.
  const bt=inv&&typeof batchBar==='function',shown=list.slice(0,shownCount('docs',list.length)),nc=bt&&batchOn()?9:8;
  return h+chips+`<div class="panel"><div class="toolbar"><label class="flabel" for="docStatus">Show</label><select id="docStatus" data-docstatus>${docStatusOptions(inv)}</select><span class="grow"></span>${bt?batchBar():''}${diStaffBtn(inv?'invoices':'bills')}</div>
  <div class="tbl-wrap"><table><thead><tr>${bt?batchHeadCell(shown.map(x=>x.d.id)):''}<th>Date</th><th>No.</th><th>${inv?'Customer':'Vendor'}</th><th>Due</th><th class="n">Total</th><th class="n">Balance</th><th>Status</th><th></th></tr></thead><tbody>${list.length?shown.map(x=>{const cr=isCreditKind(x.d.kind);return `<tr class="click" data-doc="${x.d.id}">${bt?batchCell(x.d):''}<td style="white-space:nowrap">${fmtDate(x.d.date)}</td><td class="mono">${esc(x.d.number||'—')}</td><td class="trunc" translate="no">${esc(contactName(x.d.contactId))}${typeof tagPills==='function'?tagPills(x.d.tags):''}</td><td style="white-space:nowrap" class="${x.s.k==='overdue'?'neg':'muted'}">${cr?`<span>${inv?'Credit note':'Vendor credit'}</span>`:x.d.kind==='sreceipt'?'<span>Sales receipt</span>':fmtDate(x.d.due)}</td><td class="n">${moneyC(cr?-x.d.total:x.d.total,x.d.currency)}</td><td class="n">${moneyC(cr?-x.s.bal:x.s.bal,x.d.currency)}</td><td><span class="pill ${x.s.k}">${x.s.label}</span>${!inv&&typeof apPill==='function'&&x.s.bal>0?' '+apPill(x.d):''}</td><td class="n">${!cr&&x.s.bal>0&&!(typeof apHeld==='function'&&apHeld(x.d))?`<button class="btn sm" data-pay="${x.d.id}">${inv?'Receive payment':'Pay'}</button>`:''}</td></tr>`}).join('')+moreRow('docs',shownCount('docs',list.length),list.length,nc):emptyRow(nc,inv?'No invoices here':'No bills here',docs.length?'Try a different filter.':(inv?'Create an invoice to bill a customer.':'Enter a bill when a vendor invoices you.'))}</tbody></table></div></div>`;
}

function vTx(){
  const f=S.tx;
  return head('Transactions','Every entry in your books, newest first',`${ME&&ME.role!=='client'?'<button class="btn" data-act="reclass">Reclassify</button>':''}${diStaffBtn('journal','btn')}<button class="btn" data-new="journal">Journal entry</button><button class="btn primary" data-new="expense">Expense</button>`)+
  `<div class="panel"><div class="toolbar">
    <input class="grow" type="search" id="txQ" placeholder="Search payee, memo, number, amount" value="${esc(f.q)}" aria-label="Search transactions">
    <select id="txType" aria-label="Transaction type"><option value="">All types</option>${Object.entries(TLABEL).map(([k,v])=>`<option value="${k}" ${f.type===k?'selected':''}>${v}</option>`).join('')}<option value="adjusting" ${f.type==='adjusting'?'selected':''}>Adjusting entries</option><option value="attached" ${f.type==='attached'?'selected':''}>With attachments</option></select>
    ${typeof tagList==='function'&&tagList().length?`<select id="txTag" aria-label="Tag"><option value="">All tags</option>${tagList().slice().sort((a,b)=>tagLabel(a).localeCompare(tagLabel(b))).map(t=>`<option value="${esc(t.id)}" ${f.tag===t.id?'selected':''} translate="no">${esc(tagLabel(t))}</option>`).join('')}<option value="__none" ${f.tag==='__none'?'selected':''}>No tag</option></select>`:''}
    <input type="date" id="txFrom" value="${f.from}" aria-label="From date"><span class="muted">to</span><input type="date" id="txTo" value="${f.to}" aria-label="To date">
  </div><div id="txBody">${txTable()}</div></div>`;
}
function txTable(){
  const f=S.tx,q=f.q.trim().toLowerCase();
  const att=f.type==='attached'?new Set(S.attachments.filter(a=>a.target==='entries').map(a=>a.targetId).concat(S.attachments.filter(a=>a.target==='docs').map(a=>'d_'+a.targetId))):null;
  const tg=f.tag&&(f.tag==='__none'||(typeof tagById==='function'&&tagById(f.tag)))?f.tag:'';
  const rows=S.entries.filter(e=>(!tg||(tg==='__none'?!(e.tags||[]).length:(e.tags||[]).includes(tg)))&&(!f.type||(f.type==='adjusting'?e.adjusting:f.type==='attached'?att.has(e.id):e.type===f.type))&&(!f.from||e.date>=f.from)&&(!f.to||e.date<=f.to)&&(!q||[e.ref,e.memo,contactName(e.contactId),money(entryTotal(e)),String(entryTotal(e)),...(e.lines||[]).map(l=>acctName(l.account)+' '+(l.memo||''))].join(' ').toLowerCase().includes(q)))
    .sort((a,b)=>b.date.localeCompare(a.date)||(b.created||0)-(a.created||0));
  const tot=r2(rows.reduce((s,e)=>s+entryTotal(e),0));
  return `<div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Payee / customer</th><th>Accounts</th><th>Memo</th><th class="n">Amount</th></tr></thead><tbody>${rows.length?rows.slice(0,shownCount('tx',rows.length)).map(e=>{const ac=[...new Set((e.lines||[]).map(l=>acctName(l.account)))];return `<tr class="click" data-entry="${e.id}"><td style="white-space:nowrap">${fmtDate(e.date)}</td><td style="white-space:nowrap">${TLABEL[e.type]||e.type}${e.adjusting?' <span class="pill quiet">Adjusting</span>':''}${e.reversalOf?' <span class="pill quiet">Reversal</span>':''}${e.example?' <span class="pill ex">Example</span>':''}</td><td class="mono">${esc(e.ref||'')}</td><td class="trunc" translate="no">${esc(contactName(e.contactId))}</td><td class="trunc muted" translate="no" title="${esc(ac.join(', '))}">${esc(ac.length>2?ac.slice(0,2).join(', ')+` +${ac.length-2}`:ac.join(', '))}</td><td class="trunc muted" translate="no">${esc(e.memo||'')}${typeof tagPills==='function'?tagPills(e.tags):''}</td><td class="n">${money(entryTotal(e))}</td></tr>`}).join('')+moreRow('tx',shownCount('tx',rows.length),rows.length,7,'Or search, or pick dates.'):emptyRow(7,S.entries.length?'No matching transactions':'No transactions yet',S.entries.length?'Clear the search or widen the dates.':'Use + New to record your first one.')}</tbody>${rows.length?`<tfoot><tr><td colspan="6" class="muted">${rows.length} transaction${rows.length===1?'':'s'}</td><td class="n"><b>${money(tot)}</b></td></tr></tfoot>`:''}</table></div>`;
}

function vAccounts(){
  const list=sortAccts(S.accounts);
  let rows='',cur='';
  for(const a of list){
    if(a.type!==cur){cur=a.type;rows+=`<tr><td colspan="5" style="background:var(--surface-2);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)">${cur}</td></tr>`}
    const b=isPL(a.type)?bal(a.id,fyStartOf(today()),today()):bal(a.id);
    rows+=`<tr class="click" data-acct="${a.id}"><td class="mono">${esc(a.code||'')}</td><td><span translate="no">${esc(a.name)}</span> ${a.active===false?'<span class="pill quiet">Inactive</span>':''}</td><td class="mono" ${a.gifi?`title="${esc(gifiName(a.gifi))}"`:''}>${esc(a.gifi||'')}</td><td class="muted">${detailLabel(a)}</td><td class="n">${mcell(b)}</td></tr>`;
  }
  const staff=ME&&ME.role!=='client'&&!ME.readOnly;
  return head('Chart of accounts','Balance sheet accounts show all-time balances; income and expense accounts show this fiscal year',`${staff?'<button class="btn" data-act="industry">Accounts for a type of business…</button><button class="btn" data-act="acclib">Add accounts from the list…</button><button class="btn" data-act="gifi">GIFI codes…</button>'+diStaffBtn('accounts','btn')+(S.accounts.some(a=>a.imported)?'<button class="btn" data-act="rmimported">Remove imported accounts…</button>':''):''}<button class="btn primary" data-new="account">+ Add account</button>`)+
  `<div class="panel"><div class="tbl-wrap"><table><thead><tr><th>Code</th><th>Account</th><th title="CRA GIFI code (T2 Schedules 100 and 125)">GIFI</th><th>Detail</th><th class="n">Balance</th></tr></thead><tbody>${rows||emptyRow(5,'No accounts yet','Add accounts to start recording transactions.')}</tbody></table></div></div>`;
}

function vRegister(){
  const a=acct(S.param);if(!a)return head('Account not found','')+`<button class="btn" data-go="accounts">Back to chart of accounts</button>`;
  const f=S.reg,dn=debitNormal(a.type);
  const ps=postings().filter(p=>p.account===a.id).sort((x,y)=>x.date.localeCompare(y.date)||(x.e.created||0)-(y.e.created||0));
  let run=f.from?bal(a.id,null,addDays(f.from,-1)):0;
  const shown=[];for(const p of ps){const amt=dn?p.debit-p.credit:p.credit-p.debit;if(f.from&&p.date<f.from)continue;if(f.to&&p.date>f.to)continue;run=r2(run+amt);shown.push({p,run})}
  const bank=a.detail==='bank'||a.detail==='card';
  const cIn=bank?(a.detail==='card'?'Charge':'Deposit'):'Debit',cOut=bank?(a.detail==='card'?'Payment':'Withdrawal'):'Credit';
  return `<button class="btn ghost sm" data-go="accounts" style="margin-bottom:8px">← Chart of accounts</button>`+head('\u2060'+a.name,`${a.code?`<span class="mono">${esc(a.code)}</span> · `:''}${a.type}${detailLabel(a)&&a.detail?' · '+detailLabel(a):''} · Balance ${a.currency&&typeof acctFxBal==='function'?`${moneyC(acctFxBal(a.id)*(debitNormal(a.type)?1:-1),a.currency)} · ${mcell(bal(a.id))} CAD`:mcell(bal(a.id))}`,`<button class="btn" data-editacct="${a.id}">Edit account</button>`)+
  `<div class="panel"><div class="toolbar"><span class="flabel">Dates</span><input type="date" id="regFrom" value="${f.from}" aria-label="From date"><span class="muted">to</span><input type="date" id="regTo" value="${f.to}" aria-label="To date"><span class="grow"></span></div>
  <div class="tbl-wrap"><table><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Payee</th><th>Memo</th><th class="n">${dn?cIn:cOut}</th><th class="n">${dn?cOut:cIn}</th><th class="n">Balance</th>${bank?'<th title="C = cleared, R = reconciled">✓</th>':''}</tr></thead><tbody>
  ${f.from?`<tr><td colspan="7" class="muted">Opening balance</td><td class="n">${mcell(bal(a.id,null,addDays(f.from,-1)))}</td></tr>`:''}
  ${shown.length?shown.slice(-shownCount('reg',shown.length)).reverse().map(({p,run})=>`<tr class="click" data-entry="${p.e.id}"><td style="white-space:nowrap">${fmtDate(p.date)}</td><td style="white-space:nowrap">${TLABEL[p.e.type]||p.e.type}</td><td class="mono">${esc(p.e.ref||'')}</td><td class="trunc" translate="no">${esc(contactName(p.e.contactId))}</td><td class="trunc muted" translate="no">${esc(p.memo||p.e.memo||'')}${typeof tagPills==='function'?tagPills(p.e.tags):''}</td><td class="n">${(dn?p.debit:p.credit)?money(dn?p.debit:p.credit):''}</td><td class="n">${(dn?p.credit:p.debit)?money(dn?p.credit:p.debit):''}</td><td class="n">${mcell(run)}</td>${bank?`<td class="mono muted">${({c:'C',r:'R'})[p.e.clear?.[a.id]]||''}</td>`:''}</tr>`).join('')+moreRow('reg',shownCount('reg',shown.length),shown.length,bank?9:8,'Or pick dates to find older ones.'):emptyRow(8,'No activity','Nothing has been posted to this account in this date range.')}
  </tbody></table></div></div>`;
}

function periodRange(p){
  const t=today(),d=pd(t),y=d.getFullYear(),m=d.getMonth()+1;
  switch(p){
    case 'month':return[`${y}-${pad(m)}-01`,monthEnd(y,m)];
    case 'lastmonth':{const x=new Date(y,m-2,1);return[iso(x),monthEnd(x.getFullYear(),x.getMonth()+1)]}
    case 'quarter':{const q=Math.floor((m-1)/3)*3+1;return[`${y}-${pad(q)}-01`,monthEnd(y,q+2)]}
    case 'fy':return[fyStartOf(t),fyEndOf(t)];
    case 'lastfy':{const s=fyStartOf(t),ls=addDays(s,-1);return[fyStartOf(ls),ls]}
    case 'ytd':return[fyStartOf(t),t];
    case 'all':return['1900-01-01',t];
    default:return[S.rep.from||fyStartOf(t),S.rep.to||t];
  }
}
function vReports(){
  const R=S.rep,adv=feat('advancedReports');const T=[['pl',W('Profit and loss')],['bs',W('Balance sheet')],['cf','Cash flow'],['tb','Trial balance'],['gl','General ledger'],['tl','Transaction list'],['ar','A/R aging'],['ap','A/P aging'],['sc','Sales by customer'],['si','Sales by product'],['ev','Expenses by vendor'],['bva','Budget vs actual'],['iv','Inventory valuation'],['tg','Tags'],['fc','Cash flow forecast']].filter(([k])=>(adv||(k!=='cf'&&k!=='bva'))&&(k!=='fc'||feat('cashForecast'))&&(k!=='iv'||(feat('inventory')&&S.items.some(i=>i.type==='inventory')))&&(k!=='tg'||(typeof tagList==='function'&&tagList().length)));
  if(R.tab==='tg'&&!T.some(([k])=>k==='tg'))R.tab='pl';
  // Without advanced reports (plan or company setting): no comparisons, cash flow, saved reports, packages or working trial balance.
  if(!adv){if(R.tab==='cf'||R.tab==='bva')R.tab='pl';R.compare='';R.tbAdj=false;R.savedId=''}
  if(R.tab==='fc'&&!feat('cashForecast'))R.tab='pl';
  if(R.period!=='custom'){const[a,b]=periodRange(R.period);R.from=a;R.to=b}
  const pointInTime=!['pl','gl','sc','si','ev','bva','tl','tg'].includes(R.tab);
  const saved=adv?savedReports():[],staff=ME&&ME.role!=='client',cur=saved.find(x=>x.id===S.rep.savedId&&savedMatches(x));
  return head('Reports','',`${saved.length?`<select id="repSaved" aria-label="Saved reports"><option value="">Saved reports…</option>${saved.map(x=>`<option value="${x.id}" ${cur&&cur.id===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select>`:''}${cur&&staff?`<button class="btn" data-act="repunsave">Delete saved report</button>`:''}${staff&&adv&&R.tab!=='fc'?'<button class="btn" data-act="repsave">Save this report</button><button class="btn" data-act="reppkg">Report package</button>':''}${ME&&ME.role!=='client'&&!ME.readOnly?'<button class="btn" data-act="yearpkg">Year-end package</button>':''}`)+`<div class="tabs" role="tablist">${T.map(([k,v])=>`<button role="tab" data-rtab="${k}" aria-selected="${R.tab===k}">${v}</button>`).join('')}</div>
  <div class="panel"><div class="toolbar">
    ${R.tab==='fc'?fcToolbar():R.tab==='ar'||R.tab==='ap'?`<span class="muted">Aged as of ${fmtDate(today())}</span>`:`<label class="flabel" for="repPeriod">${pointInTime?'As of':'Period'}</label><select id="repPeriod">${[['month','This month'],['lastmonth','Last month'],['quarter','This quarter'],['ytd','Fiscal year to date'],['fy','This fiscal year'],['lastfy','Last fiscal year'],['all','All dates'],['custom','Custom']].map(([k,v])=>`<option value="${k}" ${R.period===k?'selected':''}>${v}</option>`).join('')}</select>
    ${pointInTime?'':`<input type="date" id="repFrom" value="${R.from}" aria-label="From date"><span class="muted">to</span>`}<input type="date" id="repTo" value="${R.to}" aria-label="${pointInTime?'As of date':'To date'}">`}
    ${['pl','bva'].includes(R.tab)&&(S.company.classes||[]).length&&!(R.tab==='pl'&&R.compare==='byclass')?`<label class="flabel" for="repCls">${esc(clsWords().one)}</label><select id="repCls"><option value="">${esc(clsWords().all)}</option>${S.company.classes.map(c=>`<option value="${esc(c.id)}" ${R.cls===c.id?'selected':''} translate="no">${esc(c.name)}</option>`).join('')}<option value="__none" ${R.cls==='__none'?'selected':''}>${esc(clsWords().none)}</option></select>`:''}
    ${typeof budgetToolbar==='function'?budgetToolbar():''}
    ${R.tab==='gl'?`<select id="repAcct" aria-label="Account"><option value="">All accounts</option>${acctOptions(R.acct||'')}</select>`:''}
    ${R.tab==='tb'&&adv?`<label class="flabel" for="repTbAdj">Show</label><select id="repTbAdj">${[['','Trial balance'],['adj','Working trial balance (with adjustments)'],['aje','Adjusting entries']].map(([k,v])=>`<option value="${k}" ${(R.tbAdj==='aje'?'aje':R.tbAdj?'adj':'')===k?'selected':''}>${v}</option>`).join('')}</select>`:''}
    ${BASIS_TABS.includes(R.tab)?`<label class="flabel" for="repBasis">Accounting method</label><select id="repBasis">${[['accrual','Accrual basis'],['cash','Cash basis']].map(([k,v])=>`<option value="${k}" ${basisChoice()===k?'selected':''}>${v}</option>`).join('')}</select>`:''}
    ${['pl','bs','cf'].includes(R.tab)&&adv?`<label class="flabel" for="repCmp">Compare</label><select id="repCmp">${(R.tab==='bs'?BS_COMPARE:PL_COMPARE.filter(([k])=>(k!=='byclass'||(S.company.classes||[]).length)&&(k!=='bycustomer'||R.tab==='pl'))).map(([k,v])=>`<option value="${k}" ${(R.compare||'')===k?'selected':''}>${k==='byclass'?clsWords().by:v}</option>`).join('')}</select>`:''}
    ${FILTER_TABS.includes(R.tab)?`<button class="btn sm" data-act="repfilter">${repFilter()?'Filter (on)':'Filter'}</button>`:''}
    <span class="grow"></span>${R.tab==='tb'&&ME&&ME.role!=='client'?'<button class="btn sm" data-act="caseware">Export for CaseWare</button>':''}<button class="btn sm" data-act="export">Export CSV</button><button class="btn sm" data-act="reppdf">PDF</button>
  </div>${filterBar()}<div id="repBody">${reportBody()}</div></div>`;
}
/** The trial balance tab: plain, working (with adjustments), or the list of adjusting entries. */
const tbReport=()=>S.rep.tbAdj==='aje'?rAJE():S.rep.tbAdj?rTBAdj():rTB();
function reportBody(){return(REPORT_FNS[S.rep.tab]||REPORT_FNS.pl)().html}
const rh=(t,sub)=>`<div class="rh"><b>${esc(S.company.name)}</b><div style="font-weight:600;margin-top:2px">${t}</div><span>${sub}</span></div>`;
const rrow=(cls,label,amt,acctId)=>`<tr class="${cls}"><td>${acctId?`<button class="link" data-acct="${acctId}" translate="no">${esc(label)}</button>`:esc(label)}</td><td class="n">${amt===null?'':mcell(amt)}</td></tr>`;
function rTB(){
  const to=S.rep.to,fy=fyStartOf(to);const csv=[['Code','Account','Type','Debit','Credit','GIFI']];let h='',td=0,tc=0;
  const add=(code,name,type,raw,id,gifi)=>{if(Math.abs(raw)<0.005)return;const d=raw>0?raw:0,c=raw<0?-raw:0;td+=d;tc+=c;h+=`<tr><td class="mono">${esc(code)}</td><td>${id?`<button class="link" data-acct="${id}" translate="no">${esc(name)}</button>`:esc(name)}</td><td class="n">${d?money(d):''}</td><td class="n">${c?money(c):''}</td></tr>`;csv.push([code,name,type,r2(d),r2(c),gifi||''])};
  for(const a of sortAccts(S.accounts))add(a.code||'',a.name,a.type,isPL(a.type)?rawBal(a.id,fy,to):rawBal(a.id,null,to),a.id,a.gifi);
  add('',W('Retained earnings'),'Equity',-netIncome(null,addDays(fy,-1)),null,'3600');
  csv.push(['','Total','',r2(td),r2(tc),'']);
  return{html:`<div class="report">${rh('Trial balance',`As of ${fmtDate(to)} · income and expenses from ${fmtDate(fy)}`)}<div class="tbl-wrap"><table><thead><tr><th>Code</th><th>Account</th><th class="n">Debit</th><th class="n">Credit</th></tr></thead><tbody>${h||`<tr><td colspan="4" class="muted">No balances.</td></tr>`}</tbody><tfoot><tr class="grand"><td></td><td>Total</td><td class="n">${money(td)}</td><td class="n">${money(tc)}</td></tr></tfoot></table></div></div>`,csv,name:`trial-balance_${to}`};
}
/* General ledger: every posting in the period, grouped by account, with an opening balance, a running balance
   and a closing balance. Income and expense accounts open with their balance since the start of the fiscal year;
   balance sheet accounts open with their all-time balance. Balances are shown the way the account normally runs
   (debits up for assets and expenses, credits up for liabilities, equity and income). */
function rGL(){
  const{from,to}=S.rep,only=S.rep.acct||'';
  const csv=[['Account','Date','Type','No.','Name','Memo','Debit','Credit','Balance']];let h='',td=0,tc=0,n=0;
  const flt=repFilter(),byAcct={};for(const p of repPostingsF())if(p.date>=from&&p.date<=to)(byAcct[p.account]=byAcct[p.account]||[]).push(p);
  // On screen, only the first lines are drawn (more on request); the CSV and PDF always have every line.
  const glTotal=only?(byAcct[only]||[]).length:Object.values(byAcct).reduce((s,x)=>s+x.length,0),glMax=shownCount('gl',glTotal,2000);
  for(const a of sortAccts(S.accounts)){
    if(only&&a.id!==only)continue;
    const ps=(byAcct[a.id]||[]).sort((x,y)=>x.date.localeCompare(y.date)||(x.e.created||0)-(y.e.created||0));
    const dn=debitNormal(a.type),sign=dn?1:-1;
    const open=isPL(a.type)?(fyStartOf(from)<from?fbal(a.id,fyStartOf(from),addDays(from,-1)):0):fbal(a.id,null,addDays(from,-1));
    if(!ps.length&&!open&&!only)continue;
    if(flt&&flt.acct&&!flt.acct.includes(a.id)&&!only)continue;
    const label=(a.code?a.code+' ':'')+a.name;let run=open,ad=0,ac=0;const skip=n>=glMax&&n>0;
    if(!skip)h+=`<tbody class="gl-acct"><tr class="sec"><td colspan="8"><button class="link" data-acct="${a.id}">${esc(label)}</button> <span class="muted">· ${a.type}</span></td></tr>
      <tr class="gl-open"><td></td><td colspan="5" class="muted">Opening balance${isPL(a.type)?' (fiscal year to date)':''}</td><td></td><td class="n">${mcell(open)}</td></tr>`;
    csv.push([label,from,'Opening balance','','','','','',r2(open)]);
    for(const p of ps){
      run=r2(run+sign*(p.debit-p.credit));ad+=p.debit;ac+=p.credit;n++;
      const name=contactName(p.e.contactId)||(p.e.type==='payrun'?'Payroll':'');
      if(n<=glMax)h+=`<tr class="click" data-entry="${p.e.id}"><td style="white-space:nowrap">${fmtDate(p.date)}</td><td style="white-space:nowrap">${TLABEL[p.e.type]||p.e.type}</td><td class="mono">${esc(p.e.ref||'')}</td><td class="trunc" translate="no">${esc(name)}</td><td class="trunc muted" translate="no">${esc(p.memo||p.e.memo||'')}</td><td class="n">${p.debit?money(p.debit):''}</td><td class="n">${p.credit?money(p.credit):''}</td><td class="n">${mcell(run)}</td></tr>`;
      csv.push([label,p.date,T(TLABEL[p.e.type]||p.e.type),p.e.ref||'',name,p.memo||p.e.memo||'',r2(p.debit)||'',r2(p.credit)||'',run]);
    }
    td+=ad;tc+=ac;
    if(!skip)h+=`<tr class="tot"><td colspan="5">Total ${esc(label)}</td><td class="n">${money(ad)}</td><td class="n">${money(ac)}</td><td class="n">${mcell(run)}</td></tr></tbody>`;
    csv.push(['Total '+label,'','','','','',r2(ad),r2(ac),run]);
  }
  csv.push(['Total','','','','','',r2(td),r2(tc),'']);
  if(glMax<glTotal)h+=`<tbody>${moreRow('gl',glMax,glTotal,8,'Pick one account to see all of it. Export CSV and PDF include every line.')}</tbody>`;
  const out=Math.abs(r2(td-tc))>0.004&&!only&&!flt; // a filtered ledger needn't balance
  return{html:`<div class="report" style="max-width:none">${rh('General ledger',`${fmtDate(from)} – ${fmtDate(to)}${basisSub()}${filtSub()}${only?` · <span translate="no">${esc(acctName(only))}</span>`:''}`)}<div class="tbl-wrap"><table class="gl"><thead><tr><th>Date</th><th>Type</th><th>No.</th><th>Name</th><th>Memo</th><th class="n">Debit</th><th class="n">Credit</th><th class="n">Balance</th></tr></thead>
    ${h||`<tbody><tr><td colspan="8" class="muted" style="padding:16px">No transactions in this period.</td></tr></tbody>`}
    ${h&&!only?`<tfoot><tr class="grand"><td colspan="5">Total, ${n} line${n===1?'':'s'}</td><td class="n">${money(td)}</td><td class="n">${money(tc)}</td><td></td></tr></tfoot>`:''}</table></div>
    ${out?`<div class="banner err" style="margin:12px 16px">Debits and credits differ by ${money(r2(td-tc))}. Check for entries posted to deleted accounts.</div>`:''}</div>`,csv,name:`general-ledger_${from}_${to}`};
}
function rAging(kind){
  const t=today(),B=['Current','1–30','31–60','61–90','Over 90'];const by={};
  // In Canadian dollars: a document in another currency at the rate it was recorded at.
  for(const d of S.docs.filter(x=>x.kind===kind)){const s=docStatus(d);if(s.bal<=0)continue;const late=d.due?daysBetween(d.due,t):0;const i=late<=0?0:late<=30?1:late<=60?2:late<=90?3:4;const k=d.contactId||'?';(by[k]=by[k]||[0,0,0,0,0])[i]+=s.bal*(+d.fx||1)}
  // Credits not used yet reduce what's owed (shown as current).
  for(const d of S.docs.filter(x=>x.kind===(kind==='invoice'?'credit':'vcredit'))){const s=docStatus(d);if(s.bal<=0)continue;const k=d.contactId||'?';(by[k]=by[k]||[0,0,0,0,0])[0]-=s.bal*(+d.fx||1)}
  // Deposits received on estimates and not used on an invoice yet, too.
  if(kind==='invoice'&&typeof depCredits==='function')for(const[k,v]of Object.entries(depCredits()))(by[k||'?']=by[k||'?']||[0,0,0,0,0])[0]-=v;
  const csv=[[kind==='invoice'?'Customer':'Vendor',...B,'Total']];const tot=[0,0,0,0,0];
  const rows=Object.entries(by).sort((a,b)=>contactName(a[0]).localeCompare(contactName(b[0]))).map(([k,v])=>{v.forEach((x,i)=>tot[i]+=x);const s=v.reduce((a,b)=>a+b,0);csv.push([contactName(k),...v.map(r2),r2(s)]);return `<tr><td>${esc(contactName(k)||'No contact')}</td>${v.map((x,i)=>`<td class="n ${i>=2&&x?'neg':''}">${x?money(x):'—'}</td>`).join('')}<td class="n"><b>${money(s)}</b></td></tr>`}).join('');
  const all=tot.reduce((a,b)=>a+b,0);csv.push(['Total',...tot.map(r2),r2(all)]);
  return{html:`<div class="report" style="max-width:none">${rh(kind==='invoice'?'Accounts receivable aging':'Accounts payable aging',`As of ${fmtDate(t)} · days past due`)}<div class="tbl-wrap"><table><thead><tr><th>${kind==='invoice'?'Customer':'Vendor'}</th>${B.map(b=>`<th class="n">${b}</th>`).join('')}<th class="n">Total</th></tr></thead><tbody>${rows||`<tr><td colspan="7" class="muted" style="padding:16px">Nothing outstanding.</td></tr>`}</tbody>${rows?`<tfoot><tr class="grand"><td>Total</td>${tot.map(x=>`<td class="n">${money(x)}</td>`).join('')}<td class="n">${money(all)}</td></tr></tfoot>`:''}</table></div></div>`,csv,name:`${kind==='invoice'?'ar':'ap'}-aging_${t}`};
}

/* Non-profits and charities: financial statements use non-profit names (ASNPO). */
const isNpo=()=>['npo','charity'].includes(S.company.orgType);
const NPO_WORDS={'Profit and loss':'Statement of operations','Balance sheet':'Statement of financial position','Income':'Revenue','Total income':'Total revenue',
  'Net income':'Excess of revenue over expenses','Equity':'Net assets','Total equity':'Total net assets','Total liabilities and equity':'Total liabilities and net assets',
  'Retained earnings':'Net assets from earlier years','Net income, current fiscal year':'Excess of revenue over expenses, current year',
  'Net income, this fiscal year':'Excess of revenue over expenses, this fiscal year','Gross profit':'Revenue less cost of goods sold'};
const W=s=>(isNpo()&&NPO_WORDS[s])||s;
const ORG_TYPES=[['business','Business'],['npo','Non-profit organization'],['charity','Registered charity']];
/* ---------- plan features for this company ----------
   The firm's plan (Seed, Grow or Thrive, set by the server's administrator) decides what's available, and the Payroll
   add-on brings payroll to a company on Seed or Grow; here the team switches off what this client doesn't use.
   Switching one off hides it and keeps its data. */
function featuresPanel(){
  if(!ME||ME.role==='client')return '';
  const plan=TallyPlans.planOf(ME.firmPlan),P=TallyPlans.PLANS[plan],F=TallyPlans.FEATURES,off=(S.company.features)||{},add=S.featureAddons||{};
  const rows=Object.entries(F).filter(([k,f])=>!f.firm).map(([k,f])=>{const has=TallyPlans.hasFeature(plan,k,add,ME.firmEarly),viaAddon=has&&!P.features.includes(k)&&!(ME.firmEarly||[]).includes(k);
    return `<label class="check" style="align-items:flex-start"><input type="checkbox" data-feat="${k}" ${has&&off[k]!==false?'checked':''} ${has&&!ME.readOnly?'':'disabled'}> <span><b>${esc(T(f.label))}</b>${viaAddon?` <span class="pill paid">${esc(T('Add-on'))}</span>`:has?'':f.comingSoon?` <span class="pill quiet">${esc(T('Coming soon'))}</span>`:' '+inPlanPill(k)}<br><span class="muted" style="font-size:12.5px">${esc(T(f.desc))}</span></span></label>`}).join('');
  return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>Features</h3><div class="pad" style="display:flex;flex-direction:column;gap:10px">
    <div class="muted" style="font-size:13px"><span>Your firm’s plan:</span> <b>${esc(T(P.label))}</b>. <span>Everyday bookkeeping, invoices and bills, GST/HST and QST returns, bank statement import and reconciliation, receipts, the standard reports and the CaseWare export are always included. Untick what this client doesn’t use; it disappears from the menu and its records are kept.</span></div>
    ${rows}</div></div>${payrollAddonPanel()}`;
}
/** Settings: the Payroll add-on for this company. Thrive includes payroll's base fee; employees paid are charged on every plan. */
function payrollAddonPanel(){
  if(!ME||ME.role==='client'||!CO||!S.loaded)return '';
  const A=TallyPlans.ADDONS.payroll,plan=TallyPlans.planOf(ME.firmPlan),owner=ME.role==='owner'&&!ME.readOnly;
  if(!A)return ''; // payroll is coming soon: no add-on to offer
  const on=!!(S.addons&&S.addons.payroll),incl=TallyPlans.addonIncluded(plan,'payroll');
  const amt=typeof BILL!=='undefined'&&BILL&&BILL.configured&&BILL.offer&&BILL.offer.amounts,billed=amt&&!(BILL.firm&&BILL.firm.exempt);
  // A licence code's plan decides payroll on a desktop copy (add-ons aren't sold with codes).
  if(typeof LIC!=='undefined'&&LIC&&LIC.on)return '';
  if(incl&&!billed)return '';
  return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>${esc(T('Payroll'))} <span class="pill quiet">${esc(T('Add-on'))}</span></h3><div class="pad" style="display:flex;flex-direction:column;gap:12px">
    <div class="muted" style="font-size:13px">${incl?esc(T('Payroll is part of the Thrive plan.')):esc(T('Payroll is part of the Thrive plan. On Seed and Grow, add it to the companies that need it.'))}</div>
    ${incl?'':`<label class="check"><input type="checkbox" id="payAddon" ${on?'checked':''} ${owner?'':'disabled'}> ${esc(T('Add Payroll to this company'))}</label>`}
    ${billed?`<div class="muted" style="font-size:12.5px">${incl?'':`<span translate="no">${centsMoney(amt.payroll||0)}</span> <span>a month for this company, on top of its plan,</span> <span>plus</span> `}<span translate="no">${centsMoney(amt.payrollEmployees||0)}</span> <span>for each employee paid in the month. Each employee counts once, however many times they’re paid.</span></div>`:''}
    ${!owner&&!incl?`<div class="muted" style="font-size:12.5px">${esc(T('Only an owner can add or remove it.'))}</div>`:''}</div></div>`;
}
function bindPayrollAddon(m){
  const cb=$('#payAddon',m);if(!cb)return;
  cb.onchange=async()=>{const want=cb.checked;cb.disabled=true;
    if(want&&!await confirmBox('Add Payroll?',`${T('Payroll appears in the menu for')} ${S.company.name}.${typeof BILL!=='undefined'&&BILL&&BILL.configured&&!(BILL.firm&&BILL.firm.exempt)?' '+T('The add-on is billed each month until you remove it.'):''}`,'Add it')){cb.checked=false;cb.disabled=false;return}
    if(!want&&(S.employees.length||S.payruns.length)&&!await confirmBox('Remove Payroll?','Employees and pay runs stay in the books and come back if you add it again. Their transactions aren’t touched.','Remove')){cb.checked=true;cb.disabled=false;return}
    try{await api('PUT',`/api/companies/${encodeURIComponent(CO)}`,{payroll:want});await load();toast(want?'Payroll added to this company':'Payroll removed from this company')}
    catch(e){cb.checked=!want;toast(e.message,true)}finally{cb.disabled=false}};
}
/* Provincial sales tax charged on top of GST (not harmonized). Quebec's QST is set up from the Sales tax page. */
const PST_PROV={BC:{name:'PST',rate:7},SK:{name:'PST',rate:6},MB:{name:'RST',rate:7}};
function vSettings(){
  const c=S.company,np=c.nonprofit||{},pst=+c.pstRate||0,pp=PST_PROV[c.province]||{name:'PST',rate:7},pn=pst?c.pstName||'PST':pp.name;
  return head('Settings','Company details and defaults used on new transactions')+`<div class="panel" style="max-width:640px"><form class="pad" id="setForm" style="display:flex;flex-direction:column;gap:14px">
  <div class="fields">
    <div class="field" style="grid-column:1/-1"><label for="sName">Business name</label><input type="text" id="sName" value="${esc(c.name)}" required></div>
    <div class="field"><label for="sFy">Fiscal year-end</label><select id="sFy">${fyOptions(c.fyStart)}</select></div>
    <div class="field"><label for="sFreq">Sales tax filing</label><select id="sFreq">${[['monthly','Monthly'],['quarterly','Quarterly'],['annual','Annual']].map(([k,v])=>`<option value="${k}" ${(c.filingFreq||'quarterly')===k?'selected':''}>${v}</option>`).join('')}</select></div>
    <div class="field"><label for="sProv">Province or territory</label><select id="sProv">${provinceOptions(c.province)}</select><span class="hint">Changing it fills in the sales tax below</span></div>
    <div class="field"><label for="sTerms">Payment terms (days)</label><input type="number" id="sTerms" min="0" step="1" value="${esc(c.terms)}"></div>
    <div class="field"><label for="sTaxName">Sales tax name</label><input type="text" id="sTaxName" value="${esc(pst?'GST':c.taxName)}"><span class="hint">For example HST, GST or VAT</span></div>
    <div class="field"><label for="sTaxRate">Sales tax rate (%)</label><input type="number" id="sTaxRate" min="0" step="0.001" value="${esc(pst?r2(c.taxRate-pst):c.taxRate)}"><span class="hint" data-pstonly>GST only. Provincial sales tax is set below.</span></div>
    <div class="field"><label for="sCur">Currency symbol</label><input type="text" id="sCur" maxlength="4" value="${esc(c.currency)}"></div>
    <div class="field"><label for="sBn">Business / tax number</label><input type="text" id="sBn" value="${esc(c.bn||'')}"><span class="hint">Shown for your reference</span></div>
    <div class="field"><label for="sBasis">Reports’ accounting method</label><select id="sBasis">${[['accrual','Accrual basis'],['cash','Cash basis']].map(([k,v])=>`<option value="${k}" ${(c.reportBasis||'accrual')===k?'selected':''}>${v}</option>`).join('')}</select><span class="hint">Cash counts invoices and bills when they’re paid. You can switch on each report.</span></div>
    <div class="field"><label for="sOrg">Organization type</label><select id="sOrg">${ORG_TYPES.map(([k,v])=>`<option value="${k}" ${(c.orgType||'business')===k?'selected':''}>${v}</option>`).join('')}</select><span class="hint">Non-profits get non-profit report names and sales tax rules</span></div>
  </div>
  <div data-pstbox style="display:flex;flex-direction:column;gap:12px">
    <h3 class="fsec" style="margin:0" data-pstname-h>Provincial sales tax</h3>
    <label class="check"><input type="checkbox" id="sPst" ${pst?'checked':''}> <span>Registered to collect provincial sales tax (PST in British Columbia and Saskatchewan, RST in Manitoba)</span></label>
    <div class="fields" data-pstonly>
      <div class="field"><label for="sPstName">Name</label><select id="sPstName">${['PST','RST'].map(n=>`<option ${pn===n?'selected':''}>${n}</option>`).join('')}</select></div>
      <div class="field"><label for="sPstRate">Rate (%)</label><input type="number" id="sPstRate" min="0" max="20" step="0.001" value="${esc(pst||pp.rate)}"></div>
      <div class="field"><label for="sPstFreq">Return filing</label><select id="sPstFreq">${[['monthly','Monthly'],['quarterly','Quarterly'],['semiannual','Every six months'],['annual','Annual']].map(([k,v])=>`<option value="${k}" ${(c.pstFreq||'quarterly')===k?'selected':''}>${v}</option>`).join('')}</select><span class="hint">As set by the province when you registered</span></div>
    </div>
    <div class="muted" style="font-size:13px" data-pstonly>Invoices charge GST and ${esc(pn)} separately, and ${esc(pn)} collected goes to its own payable account with its own return worksheet. ${esc(pn)} paid on purchases can’t be claimed back, so it’s added to the cost of the expense. Use the tax code “GST only” for items with no ${esc(pn)}, such as most services.</div>
  </div>
  <div data-npo style="display:flex;flex-direction:column;gap:12px">
    <h3 class="fsec" style="margin:0">Non-profit and charity</h3>
    <div class="fields">
      <div class="field" data-charity><label for="sCharNo">Charity registration number</label><input type="text" id="sCharNo" maxlength="20" placeholder="123456789RR0001" value="${esc(np.charityNo||'')}" translate="no"></div>
      <div class="field" data-charity><label for="sNetTax">GST/HST and QST returns</label><select id="sNetTax"><option value="charity" ${np.netTax!=='regular'?'selected':''}>Net tax calculation for charities (60%)</option><option value="regular" ${np.netTax==='regular'?'selected':''}>Regular method (elected out with GST488 / FP-2488)</option></select><span class="hint">Registered charities use the 60% calculation unless they elected out</span></div>
      <div class="field" data-itc><label for="sItc">Purchases used in taxable activities (%)</label><input type="number" id="sItc" min="0" max="100" step="1" value="${esc(np.itcPct??'')}" placeholder="100"><span class="hint">Input tax credits are claimed on this share of the tax paid on purchases. The rest is for exempt activities. Blank = 100%.</span></div>
    </div>
    <label class="check" data-npoonly><input type="checkbox" id="sQual" ${np.qualifying?'checked':''}> Qualifying non-profit: at least 40% of its revenue comes from government funding</label>
    <label class="check"><input type="checkbox" id="sCapItc" ${np.capitalItc!==false?'checked':''}> Equipment, vehicles and other capital property are used mainly (more than 50%) in taxable activities, so their tax is claimed as credits</label>
    <label class="check" data-rebate><input type="checkbox" id="sRebate" ${np.rebate!==false?'checked':''}> Claim the public service bodies’ rebate on the sales tax that can’t be claimed as credits</label>
  </div>
  <div><button class="btn primary" type="submit">Save settings</button></div></form></div>
  ${featuresPanel()}
  ${typeof approvalsPanel==='function'?approvalsPanel():''}
  ${typeof workflowsPanel==='function'?workflowsPanel():''}
  ${typeof automationPanel==='function'?automationPanel():''}
  ${ME&&ME.role!=='client'&&!ME.readOnly&&viewOk('dataimport')?`<div class="panel" style="max-width:640px;margin-top:16px"><h3>Import data</h3><div class="pad" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span class="muted">Add customers, vendors, products and services, inventory, accounts, invoices, sales receipts, credits, bills or journal entries from a spreadsheet (CSV or Excel).</span><button class="btn" data-diopen="">Import data</button></div></div>`:''}
  ${ME&&ME.role!=='client'?`<div class="panel" style="max-width:640px;margin-top:16px"><h3>Bring over from QuickBooks or Sage</h3><div class="pad" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span class="muted">Bring a client’s accounts, customers and vendors, balances, open invoices and bills from QuickBooks Online, Sage 50 or Sage Accounting into these books.</span><button class="btn" data-go="convert">Start</button></div></div>`:''}
  ${ME&&ME.role!=='client'?`<div class="panel" style="max-width:640px;margin-top:16px"><h3>Activity log</h3><div class="pad" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span class="muted">Every change to these books: who made it, when, and what it was before.</span><button class="btn" data-act="activity">View activity log</button></div></div>`:''}
  ${typeof invoiceDetailsPanel==='function'?invoiceDetailsPanel():''}
  ${classesPanel()}
  ${typeof tagsPanel==='function'?tagsPanel():''}
  ${typeof currenciesPanel==='function'?currenciesPanel():''}
  ${typeof mailPanel==='function'?mailPanel():''}
  ${typeof payPanel==='function'?payPanel():''}
  ${codePanel()}
  ${closingPanel()}
  ${aiPanel()}
  ${assistantPanel()}
  ${typeof yardPanel==='function'?yardPanel():''}
  ${typeof rcMailPanel==='function'?rcMailPanel():''}
  ${typeof plaidPanel==='function'?plaidPanel():''}
  ${typeof ledgerPanel==='function'?ledgerPanel():''}
  ${typeof risePanel==='function'?risePanel():''}
  ${typeof inboundPanel==='function'?inboundPanel():''}
  ${ME&&ME.role==='owner'?'<div class="panel" style="max-width:640px;margin-top:16px"><h3>Timesheets & Tips</h3><div class="pad"><label><input type="checkbox" id="tsEnable" '+(S.company.features?.timesheets===true?'checked':'')+'> Enable standalone time and tip tracking for this company</label><p class="muted">Independent of Payroll. Enable only for clients who need it.</p></div></div>':''}
  ${feat('payroll')?payrollSettingsPanel():''}
  ${backupPanel()}
  <div class="panel" style="max-width:640px;margin-top:16px"><h3>Backup and restore</h3><div class="pad" style="display:flex;flex-direction:column;gap:12px">
    <span class="muted">A backup is a single file with every account, contact, invoice, bill and transaction. Keep one somewhere safe, and restore it here or on another computer.</span>
    <div class="actions"><button class="btn" data-act="backup">Download backup</button><button class="btn" data-act="restore">Restore from backup…</button>${ME&&ME.role!=='client'?'<button class="btn" data-act="yearpkg">Year-end package for your accountant</button>':''}<input type="file" id="restoreFile" accept=".json,application/json" hidden></div>
  </div></div>
  <div class="panel" style="max-width:640px;margin-top:16px"><h3>Example data</h3><div class="pad" style="display:flex;gap:12px;align-items:center;justify-content:space-between;flex-wrap:wrap"><span class="muted">${hasExamples()?'Sample customers, vendors and transactions are marked “Example”. Clearing removes only those; your chart of accounts stays.':'Load a few sample customers, vendors and transactions to explore. They’re marked “Example” and can be cleared in one click.'}</span>${hasExamples()?'<button class="btn danger" data-act="clear-examples">Clear example data</button>':'<button class="btn" data-act="load-examples">Load example data</button>'}</div></div>`;
}

/* ---------- main bindings ---------- */
function bindMain(m){
  m.onclick=async e=>{
    const t=e.target.closest('button,tr.click');if(!t||!m.contains(t))return;
    const d=t.dataset;
    if(S.view==='banking'&&await bankClick(e,t,d))return;
    if(S.view==='companies'&&await coClick(e,t,d))return;
    if(S.view==='salestax'&&await stClick(e,t,d))return;
    if(S.view==='payroll'&&await payClick(e,t,d))return;
    if(S.view==='timesheets'&&await shiftClick(e,t,d))return;
    if(S.view==='review'&&await reviewClick(e,t,d))return;
    if(S.view==='yearfiles'&&typeof yfClick==='function'&&await yfClick(e,t,d))return;
    if(S.view==='requests'&&typeof rqClick==='function'&&await rqClick(e,t,d))return;
    if(S.view==='yearends'&&typeof yeListClick==='function'&&await yeListClick(e,t,d))return;
    if(S.view==='activity'&&await actClick(e,t,d))return;
    if(S.view==='receipts'&&rcClick(e,t,d))return;
    if(S.view==='convert'&&cvClick(e,t,d))return;
    if(typeof diClick==='function'&&diClick(e,t,d))return;
    if(typeof purchasingClick==='function'&&purchasingClick(e,t,d))return;
    if(typeof projectsClick==='function'&&projectsClick(e,t,d))return;
    if(typeof assetsClick==='function'&&await assetsClick(e,t,d))return;
    if(typeof yardClick==='function'&&await yardClick(e,t,d))return;
    if(typeof salesExtraClick==='function'&&salesExtraClick(e,t,d))return;
    if(typeof delayedClick==='function'&&delayedClick(e,t,d))return;
    if(typeof fcClick==='function'&&fcClick(e,t,d))return;
    if(typeof approvalsClick==='function'&&approvalsClick(e,t,d))return;
    if(d.bkact||d.bkfolder)return bkAction(d.bkact,d);
    if(d.aiact)return aiAction(d.aiact);
    if(d.plact)return plaidAction(d.plact);
    if(d.ldact)return ledgerAction(d.ldact);
    if(d.riseact)return riseAction(d.riseact,d);
    if(d.feed)return feedAction(d.feed);
    if(d.clact)return closingAction(d.clact);
    if(d.ccact)return codeAction(d.ccact);
    if(t.hasAttribute('data-mlstatements'))return statementsForm();
    if(t.hasAttribute('data-latefees'))return lateFeesForm();
    if(d.budget)return budgetForm(d.budget==='edit'?currentBudget():null);
    if(t.hasAttribute('data-mlreminders'))return remindersForm();
    if(d.new)return openNew(d.new);
    if(d.more){S.more[d.more]=(+d.moreAt||LIST_PAGE)+LIST_STEP;return renderMain()}
    if(d.go)return go(d.go);
    if(d.pay){e.stopPropagation();const doc=S.docs.find(x=>x.id===d.pay);return payForm(doc.kind==='invoice'?'payment':'billpayment',null,doc.id)}
    if(d.editacct)return accountForm(acct(d.editacct));
    if(d.acct){S.reg={from:'',to:''};return go('register',d.acct)}
    if(d.tagtx){S.tx={q:'',type:'',from:S.rep.from,to:S.rep.to,tag:d.tagtx};return go('transactions')}
    if(d.entry)return openEntry(S.entries.find(x=>x.id===d.entry));
    if(d.doc){const doc=S.docs.find(x=>x.id===d.doc);if(doc){docForm(doc.kind,doc);addExtras('docs',doc.id)}return}
    if(d.contact)return contactForm(contact(d.contact));
    if(d.newcontact)return contactForm(null,d.newcontact);
    if(t.hasAttribute('data-invadj'))return invAdjustForm();
    if(t.hasAttribute('data-reval'))return revalueForm();
    if(d.item!==undefined&&typeof itemForm==='function')return itemForm(d.item?S.items.find(x=>x.id===d.item):null);
    if(d.dtab){(S.view==='sales'?S.sales:S.exp).tab=d.dtab;return renderMain()}
    if(d.rtab){S.rep.tab=d.rtab;return renderMain()}
    if(d.act==='clear-examples')return clearExamples();
    if(d.act==='export')return exportCSV();
    if(d.act==='reclass')return reclassForm();
    if(d.act==='reppdf')return reportPdfNow();
    if(d.act==='repsave')return saveReport();
    if(d.act==='repunsave')return deleteSaved(S.rep.savedId);
    if(d.act==='reppkg')return packageForm();
    if(d.act==='repfilter')return filterForm();
    if(d.act==='repfltclear'){S.rep.flt=null;return renderMain()}
    if(d.tlsort)return tlSort(d.tlsort);
    if(d.act==='yearpkg')return yearEndPackageForm();
    if(d.act==='retry')return load();
    if(d.act==='activity')return showActivity();
    if(d.act==='caseware')return casewareForm();
    if(d.act==='gifi')return gifiForm();
    if(d.act==='industry')return industryForm();
    if(d.act==='acclib')return accountLibForm();
    if(d.act==='rmimported')return removeImportedAccounts();
    if(d.act==='load-examples')return loadExamples();
    if(d.act==='backup')return saveFile(`${(S.company.name||'books').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase()}-backup-${today()}.json`,await fetch(coUrl('/api/backup')).then(r=>r.blob()));
    if(d.act==='restore')return $('#restoreFile').click();
  };
  if(typeof bindItemsSearch==='function')bindItemsSearch(m);
  const ds=$('#docStatus',m);if(ds){const st=S.view==='sales'?S.sales:S.exp;ds.value=st.status;ds.onchange=()=>{st.status=ds.value;renderMain()}}
  const txU=()=>{S.tx={q:$('#txQ').value,type:$('#txType').value,from:$('#txFrom').value,to:$('#txTo').value,tag:($('#txTag')||{}).value||''};$('#txBody').innerHTML=txTable()};
  ['txQ','txType','txFrom','txTo','txTag'].forEach(id=>{const el=$('#'+id,m);if(el)el.oninput=el.onchange=txU});
  const rf=$('#regFrom',m),rt=$('#regTo',m);if(rf){rf.onchange=rt.onchange=()=>{S.reg={from:rf.value,to:rt.value};renderMain()}}
  const rp=$('#repPeriod',m);if(rp)rp.onchange=()=>{S.rep.period=rp.value;renderMain()};
  const ra=$('#repAcct',m);if(ra)ra.onchange=()=>{S.rep.acct=ra.value;renderMain()};
  const rc=$('#repCmp',m);if(rc)rc.onchange=()=>{S.rep.compare=rc.value;renderMain()};
  const rb=$('#repBasis',m);if(rb)rb.onchange=()=>{S.rep.basis=rb.value;renderMain()};
  const rcl=$('#repCls',m);if(rcl)rcl.onchange=()=>{S.rep.cls=rcl.value;renderMain()};
  if(typeof bindBudgetToolbar==='function')bindBudgetToolbar(m);
  if(typeof bindForecast==='function')bindForecast(m);
  const rta=$('#repTbAdj',m);if(rta)rta.onchange=()=>{S.rep.tbAdj=rta.value==='aje'?'aje':rta.value==='adj';renderMain()};
  const rsv=$('#repSaved',m);if(rsv)rsv.onchange=()=>{if(rsv.value)openSaved(rsv.value)};
  ['repFrom','repTo'].forEach(id=>{const el=$('#'+id,m);if(el)el.onchange=()=>{S.rep.period='custom';S.rep.from=($('#repFrom')||{}).value||S.rep.from;S.rep.to=$('#repTo').value;renderMain()}});
  const rf2=$('#restoreFile',m);if(rf2)rf2.onchange=()=>{const f=rf2.files[0];rf2.value='';if(f)restoreBackup(f)};
  if(S.view==='banking')bindBanking(m);
  if(S.view==='receipts')bindReceipts(m);
  if(S.view==='convert')bindConvert(m);
  if(S.view==='dataimport'&&typeof bindDataImport==='function')bindDataImport(m);
  if(S.view==='companies')bindCompanies(m);
  if(S.view==='restaurantGroup')bindRestaurantGroup(m);
  bindBackups(m);
  bindAI(m);bindAIRead(m);bindAssistantSettings(m);if(typeof bindFeeds==='function')bindFeeds();if(typeof bindRcMail==='function')bindRcMail(m);
  if(typeof bindDocout==='function')bindDocout(m);
  if(typeof bindBatch==='function')bindBatch(m);
  if(S.view==='settings')bindClasses(m);
  if(S.view==='settings'&&typeof bindTags==='function')bindTags(m);
  if(S.view==='settings'&&typeof bindApprovals==='function')bindApprovals(m);
  if(S.view==='settings'&&typeof bindWorkflows==='function')bindWorkflows(m);
  if(typeof bindProjects==='function')bindProjects(m);
  if(typeof bindAssets==='function')bindAssets(m);
  if(typeof bindYard==='function')bindYard(m);
  if(typeof bindYardPanel==='function'&&S.view==='settings')bindYardPanel(m);
  if(S.view==='settings')bindPayrollAddon(m);
  if(typeof bindPayPanel==='function')bindPayPanel(m);
  if(S.view==='users'||S.view==='signins')bindUsers(m);
  if(S.view==='firms')bindFirms(m);
  if(S.view==='licences')bindLicences(m);
  if(S.view==='overview')bindOverview(m);
  if(S.view==='activity')bindActivity(m);
  if(S.view==='salestax')bindSalesTax(m);
  bindPayrollSettings(m);
  if(S.view==='payroll')bindPayroll(m);
  if(S.view==='timesheets')bindShiftWeek(m);
  const tse=$('#tsEnable',m);if(tse)tse.onchange=async()=>{tse.disabled=true;const features={...(S.company.features||{}),timesheets:tse.checked};if(await putCompany({...strip(S.company),features})){toast('Timesheets & Tips setting saved');await load();renderMain()}else{tse.checked=!tse.checked;tse.disabled=false}};
  const so=$('#sOrg',m);if(so){const sync=()=>{const t=so.value,npo=t!=='business';$('[data-npo]',m).style.display=npo?'flex':'none';
    $$('[data-charity]',m).forEach(x=>x.style.display=t==='charity'?'':'none');$$('[data-npoonly]',m).forEach(x=>x.style.display=t==='npo'?'':'none');
    const charityMethod=t==='charity'&&$('#sNetTax',m).value!=='regular';$$('[data-itc]',m).forEach(x=>x.style.display=npo&&!charityMethod?'':'none');
    $$('[data-rebate]',m).forEach(x=>x.style.display=t==='charity'||(t==='npo'&&$('#sQual',m).checked)?'':'none')};
    so.onchange=$('#sNetTax',m).onchange=$('#sQual',m).onchange=sync;sync()}
  const sp=$('#sProv',m);
  const pstSync=()=>{const box=$('[data-pstbox]',m);if(!box)return;const pv=PST_PROV[sp.value],on=$('#sPst',m).checked;
    box.style.display=pv||+S.company.pstRate>0?'flex':'none';$$('[data-pstonly]',m).forEach(x=>x.style.display=on&&(pv||+S.company.pstRate>0)?'':'none')};
  if(sp){sp.onchange=()=>{const p=PROVS[sp.value];if(p){$('#sTaxName').value=p.taxName;$('#sTaxRate').value=p.taxRate}const pv=PST_PROV[sp.value];if(pv){$('#sPstName').value=pv.name;$('#sPstRate').value=pv.rate}else $('#sPst').checked=false;pstSync()};
    $('#sPst',m).onchange=pstSync;pstSync()}
  $$('[data-feat]',m).forEach(cb=>cb.onchange=async()=>{const k=cb.dataset.feat,features={...(S.company.features||{})};if(cb.checked)delete features[k];else features[k]=false;
    if(await putCompany({...strip(S.company),features})){toast(cb.checked?`${T(TallyPlans.FEATURES[k].label)}: on for this company`:`${T(TallyPlans.FEATURES[k].label)}: off for this company`)}else cb.checked=!cb.checked});
  const sf=$('#setForm',m);if(sf)sf.onsubmit=async e=>{e.preventDefault();const data={...strip(S.company),name:$('#sName').value.trim()||'My Business',fyStart:+$('#sFy').value,terms:Math.max(0,parseInt($('#sTerms').value)||0),taxName:$('#sTaxName').value.trim()||'Sales tax',taxRate:Math.max(0,+$('#sTaxRate').value||0),currency:$('#sCur').value||'$',bn:$('#sBn').value.trim(),province:$('#sProv').value,filingFreq:$('#sFreq').value,reportBasis:$('#sBasis').value==='cash'?'cash':'accrual',
    ...pstSettings(),orgType:$('#sOrg').value,nonprofit:{...(S.company.nonprofit||{}),charityNo:$('#sCharNo').value.trim(),netTax:$('#sNetTax').value,itcPct:$('#sItc').value===''?'':Math.max(0,Math.min(100,+$('#sItc').value||0)),qualifying:$('#sQual').checked,rebate:$('#sRebate').checked,capitalItc:$('#sCapItc').checked}};
    if(data.orgType!=='business'&&S.company.quickMethod?.on&&(data.orgType==='charity'||data.nonprofit.qualifying)&&!await confirmBox('Turn off the Quick Method?','Registered charities and qualifying non-profits can’t use the Quick Method. Saving turns it off; returns already filed stay as they were.','Save'))return;if(data.pstRate>0&&!byDetail('pst')){const id=acct('a2220')?uid():'a2220';
      if(!await batch([{op:'set',collection:'accounts',id,data:{code:S.accounts.some(a=>a.code==='2220')?'':'2220',name:S.company.lang==='fr'?`${data.pstName==='RST'?'TVD':'TVP'} à payer`:`${data.pstName} payable`,type:'Liability',detail:'pst',desc:'',active:true}}]))return}
    if(await putCompany(data))toast('Settings saved')};
}
/* PST settings from the form. The company's sales tax rate is GST plus PST, and its name "GST/PST" (or GST/RST). */
function pstSettings(){
  const on=$('#sPst')?.checked&&$('[data-pstbox]')?.style.display!=='none',gst=Math.max(0,+$('#sTaxRate').value||0);
  if(!on)return{pstRate:0};
  const name=$('#sPstName').value==='RST'?'RST':'PST',rate=Math.max(0,Math.min(20,+$('#sPstRate').value||0));
  if(!rate)return{pstRate:0};
  return{pstRate:rate,pstName:name,pstFreq:$('#sPstFreq').value,taxName:`GST/${name}`,taxRate:r2(gst+rate)};
}
/* ---------- company code ---------- */
function codePanel(){
  if(!ME||ME.role==='client')return '';
  const c=S.company,owner=ME.role==='owner';
  return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>Company code</h3><div class="pad" style="display:flex;flex-direction:column;gap:12px">
    <div>${c.hasCode?'<span class="pill paid">On</span> A 4-digit code is needed to open this company':'<span class="pill open">Off</span> No code needed to open this company'}</div>
    <div class="muted" style="font-size:13px">Owners and staff type the code each time they open the company, so nobody works in the wrong client’s books by mistake. Clients don’t need it.</div>
    ${owner?`<div class="fields">${fld('ccNew',c.hasCode?'New code':'Code',`<input type="text" id="ccNew" class="code-in" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" placeholder="4 digits">`)}</div>
      <div class="actions"><button class="btn primary" data-ccact="save">${c.hasCode?'Change code':'Set code'}</button>${c.hasCode?'<button class="btn ghost" data-ccact="remove">Remove the code</button>':''}</div>`:'<div class="muted" style="font-size:13px">An owner sets or changes the code.</div>'}
  </div></div>`;
}
async function codeAction(act){
  try{
    if(act==='remove'){if(!await confirmBox('Remove the company code?','Anyone with access to this company can then open it without a code.','Remove'))return;await api('PUT','/api/code',{remove:true});await load();refreshCompaniesSoon();toast('Company code removed');return}
    const code=$('#ccNew').value.trim();if(!/^\d{4}$/.test(code)){toast('The company code has to be 4 digits.',true);return}
    const had=S.company.hasCode;
    await api('PUT','/api/code',{code});await load();refreshCompaniesSoon();toast(had?'Company code changed':'Company code set');
  }catch(e){toast(e.message,true)}
}
/* ---------- accounts for a type of business (industries.js) ---------- */
/** Add the accounts an industry uses to these books. Only missing ones are added: existing accounts keep their names. */
function industryForm(){
  const IND=TallyIndustries.INDUSTRIES,fr=S.company.lang==='fr';
  const keys=Object.keys(IND).filter(k=>k!=='general');
  // Missing by name. When an account already uses the code, the next free code after it is used.
  const missing=k=>{const used=new Set(S.accounts.map(a=>a.code));
    return TallyIndustries.accountsFor(k).filter(([,name,,,frName])=>!S.accounts.some(a=>a.name.toLowerCase()===(fr?frName||name:name).toLowerCase())).map(a=>{
      let c=+a[0];while(used.has(String(c))&&c<+a[0]+99)c++;const code=used.has(String(c))?'':String(c);if(code)used.add(code);return[code,...a.slice(1)]})};
  const f=openModal('Accounts for a type of business',`<div class="muted" style="font-size:13px">Adds the accounts a type of business usually needs, like food cost and delivery app commissions for a restaurant. Accounts you already have are left as they are.</div>
    ${fld('indKey','Type of business',`<select id="indKey">${keys.map(k=>`<option value="${k}" ${S.company.industry===k?'selected':''}>${esc(IND[k].label)}</option>`).join('')}</select>`,true)}
    <div data-indlist></div>`,`<button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Add accounts</button>`,'wide');
  const draw=()=>{const list=missing($('#indKey',f).value);
    $('[data-indlist]',f).innerHTML=list.length?`<div class="tbl-wrap"><table><thead><tr><th>Code</th><th>Account</th><th>Type</th></tr></thead><tbody>${list.map(([code,name,type,,frName])=>`<tr><td class="mono">${esc(code)}</td><td translate="no">${esc(fr?frName||name:name)}</td><td>${esc(type)}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty"><b>Nothing to add</b>These books already have all of these accounts.</div>'};
  $('#indKey',f).onchange=draw;draw();
  f.onsubmit=async e=>{e.preventDefault();const k=$('#indKey',f).value,list=missing(k);if(!list.length){closeModal();return}
    const writes=list.map(([code,name,type,detail,frName])=>({op:'set',collection:'accounts',id:!code||acct('a'+code)?uid():'a'+code,data:{code,name:fr?frName||name:name,type,detail,desc:'',active:true}}));
    if(!await batch(writes))return;
    if(!S.company.industry)await putCompany({...strip(S.company),industry:k});
    closeModal();toast(`Added ${list.length} account${list.length===1?'':'s'}`)};
}

/* ---------- closing date ---------- */
function closingPanel(){
  if(!ME||ME.role==='client')return '';
  const c=S.company,owner=ME.role==='owner';
  const status=c.closingDate?`<span class="pill paid">Closed</span> Through ${fmtDate(c.closingDate)}${c.closingPassword?' · password required to change':' · no password'}`:'<span class="pill open">Open</span> No closing date';
  return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>Close the books</h3><div class="pad" style="display:flex;flex-direction:column;gap:12px">
    <div>${status}</div>
    <div class="muted" style="font-size:13px">${owner?'After a year-end or a filed return, close the books through that date. Transactions, invoices, bills and pay runs on or before it can’t be added, changed or deleted unless someone unlocks them for 15 minutes (with the password, if you set one). Clients can never change a closed period.':'After a year-end or a filed return, close the books through that date. Transactions, invoices, bills and pay runs on or before it can’t be added, changed or deleted unless someone unlocks them for 15 minutes. Clients can never change a closed period.'}</div>
    ${owner?`<div class="fields">${fld('clDate','Closing date',`<input type="date" id="clDate" value="${esc(c.closingDate||'')}">`)}
      ${fld('clPass',c.closingPassword?'New closing password':'Closing password (optional)',`<input type="password" id="clPass" autocomplete="new-password" placeholder="${c.closingPassword?'Leave blank to keep it':''}"><span class="hint">Different from your sign-in password. Share it only with whoever may change closed periods.</span>`)}</div>
      ${c.closingPassword?'<label class="check"><input type="checkbox" id="clNoPass"> Remove the closing password</label>':''}
      <div class="actions"><button class="btn primary" data-clact="save">Save closing date</button>${c.closingDate?'<button class="btn ghost" data-clact="clear">Reopen the books</button>':''}</div>`:'<div class="muted" style="font-size:13px">An owner sets the closing date.</div>'}
  </div></div>`;
}
async function closingAction(act){
  try{
    if(act==='clear'){if(!await confirmBox('Reopen the books?','Every period can be changed again until you set a new closing date.','Reopen'))return;await api('PUT','/api/closing',{date:''});await load();toast('Books reopened');return}
    const date=$('#clDate').value;if(!date){toast('Choose a closing date.',true);return}
    const body={date},pw=$('#clPass').value;
    if(pw)body.password=pw;else if($('#clNoPass')&&$('#clNoPass').checked)body.password='';
    await api('PUT','/api/closing',body);await load();toast(`Books closed through ${fmtDate(date)}`);
  }catch(e){toast(e.message,true)}
}
/* ---------- GIFI codes ----------
   CRA's General Index of Financial Information: the code each account is reported under on a corporation's
   T2 balance sheet (Schedule 100) and income statement (Schedule 125). See gifi.js. */
const gifiName=code=>TallyGIFI.describe(code,isFr()?'fr':'en');
/** Fill in missing GIFI codes (and fix ones that don't fit the account type) for the whole chart at once. */
function gifiForm(){
  const list=sortAccts(S.accounts).map(a=>({a,bad:TallyGIFI.problem(a.gifi,a.type,I18N.lang),sug:TallyGIFI.suggest(a)})).filter(x=>!x.a.gifi||x.bad);
  const all=S.accounts.length,done=S.accounts.filter(a=>a.gifi&&!TallyGIFI.problem(a.gifi,a.type,I18N.lang)).length;
  const f=openModal('GIFI codes',`<div class="muted" style="font-size:13px">Each account’s GIFI code is the line it goes on in the T2 return (Schedule 100 for the balance sheet, 125 for the income statement). It’s included in the trial balance and CaseWare exports. ${done} of ${all} accounts have one.</div>
    ${list.length?`<div class="tbl-wrap" style="max-height:420px;overflow:auto"><table><thead><tr><th style="width:32px"><input type="checkbox" data-gall checked aria-label="All"></th><th>Account</th><th>Type</th><th style="width:96px">GIFI code</th><th>Description</th></tr></thead><tbody>${list.map(({a,bad,sug})=>`<tr><td><input type="checkbox" data-gpick="${a.id}" ${sug?'checked':''} aria-label="Include"></td><td><span translate="no">${esc((a.code?a.code+' ':'')+a.name)}</span>${bad?`<div class="neg" style="font-size:12px">${esc(bad)}</div>`:''}</td><td class="muted">${T(a.type)}</td><td><input type="text" data-gcode="${a.id}" value="${esc(sug)}" maxlength="4" inputmode="numeric" list="gfList_${a.type.replace(/\W/g,'')}" translate="no" style="width:80px"></td><td class="muted" data-gdesc="${a.id}">${esc(gifiName(sug))}</td></tr>`).join('')}</tbody></table></div>
      ${[...new Set(list.map(x=>x.a.type))].map(t=>`<datalist id="gfList_${t.replace(/\W/g,'')}">${TallyGIFI.forType(t).map(x=>`<option value="${x.code}">${esc(isFr()?x.fr:x.en)}</option>`).join('')}</datalist>`).join('')}
      <div class="muted" style="font-size:12.5px">Codes are suggested from each account’s name and kind. Check them; you can type any code. Accounts with no suggestion are left unticked.</div>`:'<div class="banner"><span>Every account has a GIFI code.</span></div>'}`,
    list.length?`<button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Save codes</button>`:`<button type="button" class="btn primary" data-close>Close</button>`,'wide');
  if(!list.length)return;
  const all_=$('[data-gall]',f);all_.onchange=()=>$$('[data-gpick]',f).forEach(x=>x.checked=all_.checked);
  $$('[data-gcode]',f).forEach(inp=>inp.oninput=()=>{const id=inp.dataset.gcode,a=acct(id),v=inp.value.trim(),bad=TallyGIFI.problem(v,a.type,I18N.lang);$(`[data-gdesc="${id}"]`,f).innerHTML=bad?`<span class="neg">${esc(bad)}</span>`:esc(gifiName(v)||(v?T('Not in Sumlora’s list of GIFI codes. Check it against CRA’s current list.'):''));const pick=$(`[data-gpick="${id}"]`,f);if(v&&!bad)pick.checked=true});
  f.onsubmit=async e=>{e.preventDefault();f.err('');const writes=[];
    for(const x of $$('[data-gpick]',f).filter(x=>x.checked)){const a=acct(x.dataset.gpick),v=$(`[data-gcode="${a.id}"]`,f).value.trim();if(!v)continue;const bad=TallyGIFI.problem(v,a.type,I18N.lang);if(bad)return f.err(`${a.name}: ${bad}`);if(v!==a.gifi)writes.push({op:'set',collection:'accounts',id:a.id,data:{...strip(a),gifi:v}})}
    if(!writes.length)return f.err('Tick the accounts to save, with a code for each.');
    if(await batch(writes)){closeModal();toast(`GIFI codes saved for ${writes.length} account${writes.length===1?'':'s'}`)}};
}

/* ---------- CaseWare export ----------
   A trial balance CaseWare Working Papers can import: one row per account with its number, name,
   map number, and the year-end balance (debits positive, credits negative) for this year and last.
   Income and expense accounts show the year's total; balance sheet accounts the balance at year-end.
   Earnings from earlier years, which Sumlora works out rather than posting, are a row of their own. */
function casewareRows(yearEnd){
  const fy=fyStartOf(yearEnd);
  const rows=[];
  for(const a of sortAccts(S.accounts)){
    const v=r2(isPL(a.type)?rawBal(a.id,fy,yearEnd):rawBal(a.id,null,yearEnd));
    rows.push({a,v});
  }
  const re=r2(-netIncome(null,addDays(fy,-1)));
  return{rows,re,fy};
}
function casewareForm(){
  const t=today(),thisEnd=fyEndOf(t),lastEnd=fyEndOf(addDays(fyStartOf(t),-1));
  const ends=[lastEnd,fyEndOf(addDays(fyStartOf(lastEnd),-1)),thisEnd];
  const f=openModal('Export for CaseWare',`<div class="fields">
    ${fld('cwEnd','Year-end',`<select id="cwEnd">${ends.map(d=>`<option value="${d}" ${d===lastEnd?'selected':''}>${fmtDate(d)}</option>`).join('')}<option value="custom">Another date…</option></select><input type="date" id="cwCustom" hidden style="margin-top:6px">`)}
    <div class="field"><span class="flabel">Columns</span><label class="check" style="padding-top:6px"><input type="checkbox" id="cwPrior" checked> Include the prior year</label></div></div>
    <div data-cwwarn></div>
    <div class="muted" style="font-size:13px">In CaseWare Working Papers, import the file with the Excel/ASCII import and match the columns: Account number, Description, Map number, GIFI code, Current year, Prior year. Debits are positive and credits negative. Map numbers come from each account’s “CaseWare map no.” in the chart of accounts; CaseWare remembers mappings for accounts it already knows.</div>`,
    `<button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">Download</button>`);
  const end=()=>$('#cwEnd',f).value==='custom'?$('#cwCustom',f).value:$('#cwEnd',f).value;
  const warn=()=>{const e=end();if(!e){$('[data-cwwarn]',f).innerHTML='';return}const{rows}=casewareRows(e);const nocode=rows.filter(x=>Math.abs(x.v)>=0.005&&!x.a.code).length,nogifi=rows.filter(x=>Math.abs(x.v)>=0.005&&!x.a.gifi).length;
    const cl=S.company.closingDate;const notClosed=!cl||cl<e;
    $('[data-cwwarn]',f).innerHTML=[nocode?`<div>${nocode} account${nocode===1?' has':'s have'} a balance but no account number. CaseWare needs one, so ${nocode===1?'it gets':'they get'} a temporary number (TB-1, TB-2…). Add numbers in the chart of accounts to keep them steady.</div>`:'',nogifi?`<div>${nogifi} account${nogifi===1?' has':'s have'} a balance but no GIFI code. <button type="button" class="link" data-cwgifi>Fill in GIFI codes</button></div>`:'',notClosed?`<div>The books aren’t closed through ${fmtDate(e)} yet, so the figures can still change. Close them in Settings once the year-end is final.</div>`:''].filter(Boolean).map(x=>`<div class="banner" style="margin:0">${x}</div>`).join('');const g=$('[data-cwgifi]',f);if(g)g.onclick=()=>{closeModal();gifiForm()}};
  $('#cwEnd',f).onchange=()=>{$('#cwCustom',f).hidden=$('#cwEnd',f).value!=='custom';warn()};$('#cwCustom',f).onchange=warn;warn();
  f.onsubmit=e=>{e.preventDefault();const ye=end();if(!ye)return f.err('Choose the year-end.');
    let text;try{text=casewareCsv(ye,$('#cwPrior',f).checked)}catch(err){return f.err(err.message)}
    const safe=(S.company.name||'books').replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,'').toLowerCase();
    saveFile(`caseware-tb_${safe}_${ye}.csv`,new Blob(['\ufeff'+text],{type:'text/csv;charset=utf-8'}));
    closeModal();toast('CaseWare trial balance downloaded');
  };
}
/** The CaseWare trial balance for a year-end as CSV text (throws when it doesn't balance). */
function casewareCsv(ye,prior){
  const pe=addDays(fyStartOf(ye),-1);
  const cur=casewareRows(ye),pri=prior?casewareRows(pe):null;
  const pv=id=>{if(!pri)return 0;const x=pri.rows.find(y=>y.a.id===id);return x?x.v:0};
  const head=['Account number','Description','Map number','GIFI code','Account type','Current year'].concat(prior?['Prior year']:[]);
  const out=[head];let n=0,tc=0,tp=0;
  for(const{a,v}of cur.rows){const p=pv(a.id);if(Math.abs(v)<0.005&&Math.abs(p)<0.005)continue;const code=a.code||`TB-${++n}`;tc+=v;tp+=p;out.push([code,a.name,a.cwMap||'',a.gifi||'',a.type,v.toFixed(2)].concat(prior?[p.toFixed(2)]:[]))}
  const pre=pri?pri.re:0;
  if(Math.abs(cur.re)>=0.005||Math.abs(pre)>=0.005){tc+=cur.re;tp+=pre;out.push(['RE-OPEN','Retained earnings, beginning of year (earnings of earlier years)','','3600','Equity',cur.re.toFixed(2)].concat(prior?[pre.toFixed(2)]:[]))}
  if(Math.abs(r2(tc))>=0.01||(prior&&Math.abs(r2(tp))>=0.01))throw new Error('The trial balance doesn’t add up to zero. Check for unbalanced entries before exporting.');
  return out.map(row=>row.map(v=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}).join(',')).join('\r\n');
}
function exportCSV(){
  const r=REPORT_FNS[S.rep.tab]();
  // Column headings and report totals follow the screen language; account names stay as they are.
  const LBL=new Set([...Object.values(NPO_WORDS),'Total net assets','$ change','% change','Operating activities','Investing activities','Financing activities','Items not affecting cash','Changes in working capital','Cash from operating activities','Cash from investing activities','Cash from financing activities','Net change in cash','Cash at the beginning of the period','Cash at the end of the period','Assets','Liabilities','Expenses','Cost of goods sold','Account','Amount','Code','Type','Debit','Credit','Total','Date','No.','Name','Memo','Balance','Customer','Vendor','Current','Total income','Total expenses','Net income','Gross profit','Retained earnings','Net income, current fiscal year','Total assets','Total liabilities','Total equity','Total liabilities and equity','Total cost of goods sold','Opening balance','Other accounts','Class']);
  if(isFr())r.csv=r.csv.map((row,i)=>row.map(v=>typeof v==='string'&&(i===0||LBL.has(v))?T(v):v));
  const text=r.csv.map(row=>row.map(v=>{const s=String(v??'');return /[",\n]/.test(s)?'"'+s.replace(/"/g,'""')+'"':s}).join(',')).join('\r\n');
  saveFile(r.name+'.csv',new Blob(['﻿'+text],{type:'text/csv;charset=utf-8'}));
}
function saveFile(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},1000)}
async function loadExamples(){if(await write(()=>api('POST','/api/examples')))toast('Example data loaded')}
async function restoreBackup(file){
  let body;try{body=JSON.parse(await file.text())}catch(e){toast('That file isn’t valid JSON.',true);return}
  if(body.format!=='tally-books-backup'){toast('That file isn’t a Sumlora backup.',true);return}
  const n=COLS.reduce((s,c)=>s+(body[c]||[]).length,0);
  if(!await confirmBox('Restore this backup?',`Everything currently in your books will be replaced with the ${n} records in ${file.name} (saved ${body.exportedAt?fmtDate(body.exportedAt.slice(0,10)):'on an unknown date'}). Download a backup first if you might need the current data.`,'Replace and restore'))return;
  let r=null;if(await write(async()=>{r=await api('POST','/api/restore',body)}))toast(r&&r.skippedReceipts?`Backup restored. ${r.skippedReceipts} receipt${r.skippedReceipts===1?' or attachment was':'s or attachments were'} left out because the file isn’t in this company.`:'Backup restored');
}
async function clearExamples(){
  if(!await confirmBox('Clear example data?','This removes every customer, vendor, employee, invoice, bill and transaction marked “Example”, and any pay runs for example employees. Your chart of accounts and anything you entered yourself stay.','Clear examples'))return;
  const ex=S.entries.filter(x=>x.example);
  const exEmp=new Set(S.employees.filter(x=>x.example).map(x=>x.id));
  const runs=S.payruns.filter(r=>r.lines.some(l=>exEmp.has(l.employeeId)));
  const writes=[...runs.map(r=>({op:'delete',collection:'payruns',id:r.id})),...runs.filter(r=>S.entries.some(e=>e.id===r.entryId)).map(r=>({op:'delete',collection:'entries',id:r.entryId})),...S.bankTxns.filter(x=>x.example).map(x=>({op:'delete',collection:'bankTxns',id:x.id})),...S.rules.filter(x=>x.example).map(x=>({op:'delete',collection:'rules',id:x.id})),
    ...[...ex.filter(e=>e.applyTo),...ex.filter(e=>!e.applyTo)].map(x=>({op:'delete',collection:'entries',id:x.id}))]
    .concat(S.docs.filter(x=>x.example).map(x=>({op:'delete',collection:'docs',id:x.id})),S.contacts.filter(x=>x.example).map(x=>({op:'delete',collection:'contacts',id:x.id})),[...exEmp].map(id=>({op:'delete',collection:'employees',id})));
  if(!writes.length)return;
  if(await batch(writes))toast(`Removed ${writes.length} example records`);
}

/* ---------- modal plumbing ---------- */
let modalKey=null;
function openModal(title,body,foot,size=''){
  const root=$('#modalRoot');
  root.innerHTML=`<div class="scrim"><form class="modal ${size}" role="dialog" aria-modal="true" aria-label="${esc(title)}" novalidate><header><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">×</button></header><div class="mbody">${body}<div class="err-msg" data-err></div></div><div class="mfoot">${foot}</div></form></div>`;
  const f=root.querySelector('form');
  // A form in an area a custom role can only view: no Save or Delete.
  const area=MODAL_AREA||VIEW_AREA[S.view];if(area&&!perm(area,'edit'))f.classList.add('ro');
  root.querySelector('.scrim').addEventListener('mousedown',e=>{if(e.target.classList.contains('scrim'))closeModal()});
  $$('[data-close]',f).forEach(b=>b.onclick=closeModal);
  modalKey=e=>{if(e.key==='Escape'&&!$('#confirmRoot').innerHTML)closeModal()};document.addEventListener('keydown',modalKey);
  setTimeout(()=>{const fi=f.querySelector('.mbody input:not([type=checkbox]),.mbody select');fi&&fi.focus()},30);
  f.err=m=>{f.querySelector('[data-err]').textContent=m||''};
  return f;
}
function closeModal(){$('#modalRoot').innerHTML='';if(modalKey)document.removeEventListener('keydown',modalKey);modalKey=null}
// Asks to unlock books closed through `date` (with the closing password if there is one). Resolves true once unlocked.
function unlockClosed(date){
  const pw=!!S.company.closingPassword;
  return new Promise(res=>{const r=$('#confirmRoot');
    r.innerHTML=`<div class="scrim" style="z-index:60"><form class="modal small" role="alertdialog" aria-modal="true" aria-label="Books closed"><header><h2>The books are closed</h2></header><div class="mbody" style="display:flex;flex-direction:column;gap:10px"><div>This change affects ${fmtDate(date)} or earlier, and the books are closed through that date. ${pw?'Enter the closing password to unlock them for 15 minutes.':'Unlock them for 15 minutes to make it?'}</div>${pw?`<input type="password" id="clPw" autocomplete="off" aria-label="Closing password">`:''}<div class="neg" id="clErr" style="font-size:13px"></div></div><div class="mfoot"><button type="button" class="btn" data-no>Cancel</button><button type="submit" class="btn primary">Unlock</button></div></form></div>`;
    const done=v=>{r.innerHTML='';document.removeEventListener('keydown',k);res(v)};const k=e=>{if(e.key==='Escape'){e.stopPropagation();done(false)}};
    document.addEventListener('keydown',k);$('[data-no]',r).onclick=()=>done(false);
    const f=$('form',r);(pw?$('#clPw',r):$('[type=submit]',r)).focus();
    f.onsubmit=async e=>{e.preventDefault();e.stopPropagation();
      try{await api('POST','/api/closing/unlock',{password:pw?$('#clPw',r).value:''},true);toast('Unlocked for 15 minutes');done(true)}
      catch(err){$('#clErr',r).textContent=err.message}};
  });
}
// Asks for a company's 4-digit code. Resolves true once the server accepts it.
const codeAsks={};
function askCode(id){
  if(codeAsks[id])return codeAsks[id];
  const c=(typeof CO_LIST!=='undefined'&&CO_LIST.find(x=>x.id===id))||{name:S.company&&S.company.name||''};
  return codeAsks[id]=new Promise(res=>{const r=$('#confirmRoot');
    r.innerHTML=`<div class="scrim" style="z-index:60"><form class="modal small" role="alertdialog" aria-modal="true" aria-label="Company code"><header><h2>Open <span translate="no">${esc(c.name)}</span></h2></header><div class="mbody" style="display:flex;flex-direction:column;gap:10px"><div>Enter this company’s 4-digit code.</div><input type="password" id="coCode" class="code-in" inputmode="numeric" pattern="[0-9]*" maxlength="4" autocomplete="off" aria-label="Company code"><div class="neg" id="coCodeErr" style="font-size:13px"></div></div><div class="mfoot"><button type="button" class="btn" data-no>Cancel</button><button type="submit" class="btn primary">Open</button></div></form></div>`;
    const done=v=>{r.innerHTML='';document.removeEventListener('keydown',k);delete codeAsks[id];res(v)};const k=e=>{if(e.key==='Escape'){e.stopPropagation();done(false)}};
    document.addEventListener('keydown',k);$('[data-no]',r).onclick=()=>done(false);
    const f=$('form',r),inp=$('#coCode',r);inp.focus();
    inp.oninput=()=>{inp.value=inp.value.replace(/\D/g,'').slice(0,4);$('#coCodeErr',r).textContent='';if(inp.value.length===4)f.requestSubmit()};
    let busy=false;
    f.onsubmit=async e=>{e.preventDefault();e.stopPropagation();if(busy)return;
      if(!/^\d{4}$/.test(inp.value)){$('#coCodeErr',r).textContent='The code is 4 digits.';return}
      busy=true;
      try{await api('POST',`/api/c/${encodeURIComponent(id)}/code/check`,{code:inp.value},true);done(true)}
      catch(err){$('#coCodeErr',r).textContent=err.message;inp.value='';inp.focus()}
      busy=false};
  });
}
function confirmBox(title,msg,ok='Delete'){
  return new Promise(res=>{const r=$('#confirmRoot');
    r.innerHTML=`<div class="scrim" style="z-index:60"><div class="modal small" role="alertdialog" aria-modal="true" aria-label="${esc(title)}"><header><h2>${esc(title)}</h2></header><div class="mbody">${esc(msg)}</div><div class="mfoot"><button class="btn" data-no>Cancel</button><button class="btn primary" data-yes>${esc(ok)}</button></div></div></div>`;
    const done=v=>{r.innerHTML='';document.removeEventListener('keydown',k);res(v)};const k=e=>{if(e.key==='Escape'){e.stopPropagation();done(false)}};
    document.addEventListener('keydown',k);$('[data-no]',r).onclick=()=>done(false);$('[data-yes]',r).onclick=()=>done(true);$('[data-yes]',r).focus();});
}
let tt;function toast(m,err){const r=$('#toastRoot');r.innerHTML=`<div class="toast ${err?'err':''}" role="status">${esc(m)}</div>`;clearTimeout(tt);tt=setTimeout(()=>r.innerHTML='',err?5000:2600)}

const fld=(id,label,input,span)=>`<div class="field"${span?' style="grid-column:1/-1"':''}><label for="${id}">${label}</label>${input}</div>`;
function acctOptions(sel,filter=()=>true){
  const list=sortAccts(S.accounts.filter(a=>(a.active!==false||a.id===sel)&&(filter(a)||a.id===sel)));let h='',cur='';
  for(const a of list){if(a.type!==cur){if(cur)h+='</optgroup>';cur=a.type;h+=`<optgroup label="${cur}">`}h+=`<option value="${a.id}" ${a.id===sel?'selected':''}>${esc((a.code?a.code+' · ':'')+a.name)}</option>`}
  return h+(cur?'</optgroup>':'');
}
function contactSelect(id,sel,kind,allowNone){
  const cs=S.contacts.filter(c=>!kind||c.kind===kind||c.id===sel).sort((a,b)=>a.name.localeCompare(b.name));
  return `<select id="${id}">${allowNone?'<option value="">None</option>':`<option value="">Choose ${kind||'contact'}…</option>`}${cs.map(c=>`<option value="${c.id}" ${c.id===sel?'selected':''}>${esc(c.name)}${!kind?` (${c.kind})`:''}</option>`).join('')}<option value="__new">+ Add new ${kind||'contact'}…</option></select><input type="text" id="${id}New" placeholder="New ${kind||'contact'} name" hidden style="margin-top:6px">`;
}
function wireContactSelect(f,id){const s=$('#'+id,f),n=$('#'+id+'New',f);s.addEventListener('change',()=>{n.hidden=s.value!=='__new';if(!n.hidden)n.focus()})}
// A draft from AI may name a vendor that isn't a contact yet: offer it as a new one.
function presetContact(f,id,preset){if(!preset||!preset.newContact)return;const s=$('#'+id,f),n=$('#'+id+'New',f);s.value='__new';n.hidden=false;n.value=preset.newContact}
async function resolveContact(f,id,kind){const s=$('#'+id,f);if(s.value!=='__new')return s.value;const name=$('#'+id+'New',f).value.trim();if(!name)return null;const cid=uid();if(!await put('contacts',cid,{name,kind:kind||'vendor',created:Date.now()}))return null;return cid}

/* line editor */
function lineEditor(el,cols,rows,onChange){
  const cell=(c,r)=>{const v=r[c.key];switch(c.type){
    case 'acct':return `<select data-k="${c.key}" aria-label="${c.label}"><option value="">Choose account…</option>${acctOptions(v,c.filter)}</select>`;
    case 'text':return `<input type="text" data-k="${c.key}" value="${esc(v??'')}" aria-label="${c.label}">`;
    case 'num':return `<input type="number" step="${c.step||'0.01'}" inputmode="decimal" data-k="${c.key}" value="${v===undefined||v===''||v===null?'':esc(v)}" aria-label="${c.label}">`;
    case 'check':return `<input type="checkbox" data-k="${c.key}" ${v?'checked':''} aria-label="${c.label}">`;
    case 'sel':return `<select data-k="${c.key}" aria-label="${c.label}">${c.options(v)}</select>`;
    case 'item':return `<select data-k="${c.key}" aria-label="${c.label}">${itemOptions(v,c.sale)}</select>`;
    case 'calc':return `<span data-calc="${c.key}"></span>`;}};
  const rowHTML=r=>`<tr${r.dl?` data-dl-line="${esc(r.dl)}"`:''}>${cols.map(c=>`<td class="c-${c.type}" data-label="${esc(c.label)}">${cell(c,r)}</td>`).join('')}<td class="c-x"><button type="button" class="icon-btn" data-rm aria-label="Remove line">×</button></td></tr>`;
  el.innerHTML=`<div class="tbl-wrap"><table class="lines"><thead><tr>${cols.map(c=>`<th class="c-${c.type}">${c.label}</th>`).join('')}<th></th></tr></thead><tbody>${rows.map(rowHTML).join('')}</tbody></table></div><button type="button" class="btn ghost sm" data-add style="margin-top:6px">+ Add line</button>`;
  const tb=el.querySelector('tbody');
  // A line added from a delayed charge or credit remembers it (dl), so saving the invoice links them.
  const readRow=tr=>{const o={};tr.querySelectorAll('[data-k]').forEach(i=>o[i.dataset.k]=i.type==='checkbox'?i.checked:i.type==='number'?(i.value===''?'':+i.value):i.value);if(tr.dataset.dlLine)o.dl=tr.dataset.dlLine;return o};
  const read=()=>[...tb.rows].map(readRow);
  const upd=()=>{[...tb.rows].forEach(tr=>{const o=readRow(tr);cols.filter(c=>c.type==='calc').forEach(c=>tr.querySelector(`[data-calc="${c.key}"]`).textContent=money(c.calc(o)))});onChange&&onChange(read())};
  // Picking a product or service fills in its description, price, account and tax code.
  const ic=cols.find(c=>c.type==='item');
  if(ic)el.addEventListener('change',e=>{const t=e.target;if(t.dataset.k!==ic.key)return;const it=S.items.find(x=>x.id===t.value);if(!it)return;const tr=t.closest('tr');
    const set=(k,v)=>{const i=tr.querySelector(`[data-k="${k}"]`);if(i&&v!==undefined&&v!=='')i.value=v};
    set('desc',it.desc||it.name);set('rate',ic.sale?it.price:it.cost);set('account',ic.sale?it.incomeAccount:it.expenseAccount);if(!ic.keepTax||!ic.keepTax())set('taxCode',it.taxCode);
    const q=tr.querySelector('[data-k="qty"]');if(q&&q.value==='')q.value=1},true);
  el.addEventListener('input',upd);el.addEventListener('change',upd);
  el.addEventListener('click',e=>{if(e.target.closest('[data-add]')){tb.insertAdjacentHTML('beforeend',rowHTML(cols.defaults?cols.defaults():{}));upd();tb.lastElementChild.querySelector('select,input').focus()}const rm=e.target.closest('[data-rm]');if(rm){if(tb.rows.length>1)rm.closest('tr').remove();else rm.closest('tr').querySelectorAll('input').forEach(i=>i.type==='checkbox'?i.checked=false:i.value='');upd()}});
  // Add lines from outside (delayed charges): an empty first line is replaced rather than kept.
  const add=list=>{const empty=[...tb.rows].filter(tr=>{const o=readRow(tr);return !o.dl&&!o.desc&&!r2((+o.qty||0)*(+o.rate||0))});empty.forEach(tr=>tr.remove());
    const defs=cols.defaults?cols.defaults():{};tb.insertAdjacentHTML('beforeend',list.map(r=>rowHTML({...defs,...r})).join(''));upd()};
  upd();return{read,add};
}
const taxLbl=()=>`${esc(S.company.taxName||'Tax')} ${+S.company.taxRate||0}%`;
function totalsHTML(){return `<div class="totals" data-totals><div>Subtotal</div><div data-t="sub">0.00</div><div>${taxLbl()}</div><div data-t="tax">0.00</div><div class="big">Total</div><div class="big" data-t="tot">0.00</div></div>`}
function setTotals(f,c){$('[data-t=sub]',f).textContent=money(c.sub);$('[data-t=tax]',f).textContent=money(c.tax);$('[data-t=tot]',f).textContent=money(c.total)}
/* Sales tax parts. Most provinces have one (GST or HST). Quebec companies that track QST separately
   have two: GST at (taxRate - qstRate) and QST at qstRate, each posted to its own account.
   British Columbia, Saskatchewan and Manitoba companies registered for PST (RST in Manitoba) also have two: GST and PST.
   PST paid on purchases can't be recovered, so on bills and expenses it becomes part of the cost (recoverable: false). */
const pstOn=()=>+S.company.pstRate>0&&!!byDetail('pst');
function taxParts(){
  const rate=+S.company.taxRate||0,q=+S.company.qstRate||0,p=+S.company.pstRate||0,main=byDetail('tax'),qst=byDetail('qst'),pst=byDetail('pst');
  if(q>0&&qst)return[{key:'gst',account:main&&main.id,rate:r2(rate-q),name:'GST'},{key:'qst',account:qst.id,rate:q,name:'QST'}];
  if(p>0&&pst)return[{key:'gst',account:main&&main.id,rate:r2(rate-p),name:'GST'},{key:'pst',account:pst.id,rate:p,name:S.company.pstName||'PST',recoverable:false}];
  return[{key:'gst',account:main&&main.id,rate,name:S.company.taxName||'Sales tax'}];
}
// Tax on a taxable amount, one figure per part.
const splitTax=base=>taxParts().map(p=>({...p,amount:r2(base*p.rate/100)})).filter(p=>p.amount);
// Share out a known tax total (from a tax-included amount) across the parts.
function splitTaxTotal(total){const ps=taxParts(),sum=ps.reduce((s,p)=>s+p.rate,0)||1;let left=r2(total);return ps.map((p,i)=>{const a=i===ps.length-1?left:r2(total*p.rate/sum);left=r2(left-a);return{...p,amount:a}}).filter(p=>p.amount)}
function taxReady(parts){if(parts.every(p=>p.account))return true;toast(`Add a “${parts.find(p=>!p.account).name} payable” account in Chart of accounts first.`,true);return false}
/* Tax codes on each line. Only "std" charges tax; the others are 0% but are kept apart so the
   GST/HST return can report taxable sales (line 90) separately from exports, exempt and other revenue (line 91). */
const TAX_CODES=[['std',null],['gst',null],['zero','Zero-rated in Canada (0%)'],['export','Zero-rated export (0%)'],['exempt','Exempt'],['none','No tax']];
// "gst": GST only, for items with no PST (most services in BC, for example). Offered when the company charges PST.
const taxCodeLabel=c=>c==='std'?`${S.company.taxName||'Tax'} ${+S.company.taxRate||0}%`:c==='gst'?`GST only ${r2((+S.company.taxRate||0)-(+S.company.pstRate||0))}% (no ${S.company.pstName||'PST'})`:(TAX_CODES.find(t=>t[0]===c)||[,'No tax'])[1];
const taxCodeOf=l=>l.taxCode||(l.tax?'std':'none'); // older lines only had a tick box
const taxCodeOptions=sel=>TAX_CODES.filter(([k])=>k!=='gst'||pstOn()||sel==='gst').map(([k])=>`<option value="${k}" ${sel===k?'selected':''}>${esc(taxCodeLabel(k))}</option>`).join('');
/* Lines, subtotal and tax. "std" lines carry every tax part; "gst" lines only the GST part.
   On purchases (purchase=true), tax parts that can't be recovered (PST) are shared out over the taxed lines and
   added to their cost (l.post), and left out of parts, so only recoverable tax is posted to a tax account.
   all: every tax part with its amount, for the totals and the PDF. */
function calcLines(rows,amt,purchase){
  const ls=rows.map(r=>({...r,taxCode:taxCodeOf(r),net:r2(amt(r))})).filter(r=>r.account&&r.net);
  const sub=r2(ls.reduce((s,r)=>s+r.net,0));
  if(!pstOn())ls.forEach(l=>{if(l.taxCode==='gst')l.taxCode='std'}); // PST turned off: GST-only lines are just taxed lines
  const base=c=>ls.filter(r=>r.taxCode===c).reduce((s,r)=>s+r.net,0),std=base('std'),gstOnly=base('gst');
  const allStd=taxParts().map(p=>({...p,amount:r2((p.key==='pst'?std:std+gstOnly)*p.rate/100)})).filter(p=>p.amount);
  const tax=r2(allStd.reduce((s,p)=>s+p.amount,0));
  let parts=allStd;
  if(purchase){
    const keep=allStd.filter(p=>p.recoverable!==false),cost=r2(allStd.filter(p=>p.recoverable===false).reduce((s,p)=>s+p.amount,0));
    if(cost){
      // Shared over the lines going the same way as the total (a discount line keeps its own amount).
      const all=ls.filter(l=>l.taxCode==='std'),same=all.filter(l=>Math.sign(l.net)===Math.sign(cost)),taxed=same.length?same:all,tb=taxed.reduce((s,l)=>s+l.net,0)||1;let left=cost;
      taxed.forEach((l,i)=>{const a=i===taxed.length-1?left:r2(cost*l.net/tb);left=r2(left-a);l.post=r2(l.net+a)});
      parts=keep;
    }
  }
  return{ls,sub,tax,parts,all:allStd,total:r2(sub+tax)};
}
// Total per account and tax code, so each posting line remembers its tax code for the sales tax return.
// With classes on each line, lines of different classes stay apart so each posting line keeps its class.
function groupBy(ls){const m={};ls.forEach(l=>{const k=l.account+'|'+taxCodeOf(l)+(l.cls!=null?'|'+l.cls:'');m[k]=r2((m[k]||0)+(l.post??l.net))});return m}
const gLine=(k,v,side)=>{const[account,taxCode,cls]=k.split('|'),o=side==='credit'?(v>=0?{account,debit:0,credit:v,taxCode}:{account,debit:-v,credit:0,taxCode}):(v>=0?{account,debit:v,credit:0,taxCode}:{account,debit:0,credit:-v,taxCode});if(cls!==undefined)o.cls=cls;return o};
const delBtn=show=>show?`<button type="button" class="btn danger left" data-del>Delete</button>`:'<span class="left"></span>';
const saveFoot=(del,label='Save',extra='')=>`${delBtn(del)}${extra}<button type="button" class="btn" data-close>Cancel</button><button type="submit" class="btn primary">${label}</button>`;
function needAcct(detail,label){const a=byDetail(detail);if(!a)toast(`Add a "${label}" account in Chart of accounts first.`,true);return a}

/* ---------- forms ---------- */
function openNew(k){$('#newMenu').hidden=true;$('#newBtn').setAttribute('aria-expanded','false');
  ({invoice:()=>docForm('invoice'),sreceipt:()=>docForm('sreceipt'),delayedcharge:()=>delayedForm(null,'charge'),delayedcredit:()=>delayedForm(null,'credit'),bill:()=>docForm('bill'),credit:()=>docForm('credit'),vcredit:()=>docForm('vcredit'),payment:()=>payForm('payment'),billpayment:()=>payForm('billpayment'),expense:()=>moneyForm('expense'),deposit:()=>moneyForm('deposit'),transfer:()=>transferForm(),journal:()=>journalForm(),import:()=>importForm(),dataimport:()=>diOpen(''),payrun:()=>{if(!S.employees.some(e=>e.active!==false)){go('payroll');S.pay.tab='employees';renderMain();toast('Add an employee first.',true)}else payRunForm()},employee:()=>employeeForm(null),contact:()=>contactForm(null,S.view==='expenses'?'vendor':'customer'),account:()=>accountForm(null)})[k]?.()}
async function openEntry(e){if(!e)return;
  if((e.vehBuy||e.vehDone)&&typeof vehFromEntry==='function'&&vehFromEntry(e))return;
  if(e.type==='payrun'){const r=S.payruns.find(x=>x.entryId===e.id||(x.void&&x.void.entryId===e.id));if(r)return payRunView(r)}
  if(e.type==='payremit')return remitForm(e.agency+'|'+e.period,e);
  if(e.type==='qmadjust'){S.stax.period=e.period?`${e.period.from}|${e.period.to}`:null;S.stax.tax=e.tax||'gst';go('salestax');toast('This adjustment was posted when the return was filed. To change it, undo the filing.');return}
  if(e.type==='taxpayment'){S.stax.period=e.period?`${e.period.from}|${e.period.to}`:null;S.stax.tax=e.tax||'gst';go('salestax');toast(e.taxKind==='instalment'?'Instalments are listed in the Sales tax worksheets. To remove one, delete it from the account register.':'Sales tax payments are managed from the return they belong to.');return}
  if(Object.values(e.clear||{}).includes('r')&&!await confirmBox('This transaction is reconciled','Changing its amount or bank account will change a balance you already reconciled. Open it anyway?','Open'))return;
  if(e.type==='invoice'||e.type==='salesreceipt'||e.type==='bill'||e.type==='credit'||e.type==='vcredit'){const d=S.docs.find(x=>x.id===e.docId);if(d){docForm(d.kind,d);addExtras('docs',d.id);return}}
  // A reversing entry is changed through the entry it reverses.
  if(e.reversalOf){const o=S.entries.find(x=>x.id===e.reversalOf);if(o){toast(`This entry reverses the journal entry of ${fmtDate(o.date)}. Change it there.`);journalForm(o);addExtras('entries',o.id);return}}
  if(e.type==='refund'||e.type==='vrefund'){const c=S.docs.find(x=>x.id===e.applyTo);if(c){refundForm(c,e);addExtras('entries',e.id);return}}
  if(typeof depOpenEntry==='function'&&depOpenEntry(e))return;
  const fn={payment:()=>payForm('payment',e),billpayment:()=>payForm('billpayment',e),expense:()=>moneyForm('expense',e),deposit:()=>moneyForm('deposit',e),transfer:()=>transferForm(e)}[e.type];fn?fn():journalForm(e);addExtras('entries',e.id)}

const DOCL={
  invoice:{t:'Invoice',n:'New invoice',num:'Invoice no.',date:'Invoice date',memo:'Message on invoice',saved:'Invoice saved',del:'Invoice deleted'},
  sreceipt:{t:'Sales receipt',n:'New sales receipt',num:'Sales receipt no.',date:'Date',memo:'Message on sales receipt',saved:'Sales receipt saved',del:'Sales receipt deleted'},
  bill:{t:'Bill',n:'New bill',num:'Bill no.',date:'Bill date',memo:'Memo',saved:'Bill saved',del:'Bill deleted'},
  credit:{t:'Credit note',n:'New credit note',num:'Credit note no.',date:'Date',memo:'Message on credit note',saved:'Credit note saved',del:'Credit note deleted'},
  vcredit:{t:'Vendor credit',n:'New vendor credit',num:'Credit no.',date:'Date',memo:'Memo',saved:'Vendor credit saved',del:'Vendor credit deleted'}};
const isCreditKind=k=>k==='credit'||k==='vcredit';
const saleKind=k=>k==='invoice'||k==='credit'||k==='sreceipt';
function nextNum(kind){
  if(kind==='invoice'){const n=Math.max(1000,...S.docs.filter(d=>d.kind==='invoice').map(d=>parseInt(d.number)||0));return String(n+1)}
  if(kind==='sreceipt'){const n=Math.max(1000,...S.docs.filter(d=>d.kind==='sreceipt').map(d=>parseInt(String(d.number).replace(/^SR-/i,''))||0));return 'SR-'+(n+1)}
  if(kind==='credit'){const n=Math.max(1000,...S.docs.filter(d=>d.kind==='credit').map(d=>parseInt(String(d.number).replace(/^CN-/i,''))||0));return 'CN-'+(n+1)}
  return'';
}
// Accounts a document's lines can use: income on sales; expenses, cost of goods sold and other or capital assets on purchases.
const DOC_ACCT_FILTER=sale=>sale?a=>a.type==='Income':a=>a.type==='Expense'||a.type==='Cost of Goods Sold'||(a.type==='Asset'&&(!a.detail||a.detail==='capital'));
/** The ledger lines for an invoice, bill or credit: c from calcLines, ctl the receivable or payable account. */
function docPostLines(kind,c,ctl,fx){
  let lines=[];const g=groupBy(c.ls);
  if(kind==='invoice'||kind==='sreceipt'){lines.push({account:ctl,debit:c.total,credit:0});Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'credit')));c.parts.forEach(p=>lines.push({account:p.account,debit:0,credit:p.amount,memo:p.name}))}
  else if(kind==='credit'){Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'debit')));c.parts.forEach(p=>lines.push({account:p.account,debit:p.amount,credit:0,memo:p.name+' credited'}));lines.push({account:ctl,debit:0,credit:c.total})}
  else if(kind==='vcredit'){lines.push({account:ctl,debit:c.total,credit:0});Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'credit')));c.parts.forEach(p=>lines.push({account:p.account,debit:0,credit:p.amount,memo:p.name+' paid, credited'}))}
  else{Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'debit')));c.parts.forEach(p=>lines.push({account:p.account,debit:p.amount,credit:0,memo:p.name+' paid'}));lines.push({account:ctl,debit:0,credit:c.total})}
  if(fx&&fx!==1&&typeof toHome==='function')lines=toHome(lines,fx,ctl); // in another currency: each line in Canadian dollars
  if(typeof invCostLines==='function'&&['invoice','sreceipt','credit'].includes(kind))lines.push(...invCostLines(kind,c.ls));
  return lines;
}
/** A saved document's record: its lines as entered, and its totals. */
const docRecord=(c)=>({lines:c.ls.map(l=>({...(l.item?{item:l.item}:{}),...(l.cost!=null?{cost:l.cost}:{}),...(l.cls!=null?{cls:l.cls}:{}),...(l.dl?{dl:l.dl}:{}),desc:l.desc||'',account:l.account,qty:+l.qty||0,rate:+l.rate||0,taxCode:l.taxCode,tax:l.taxCode==='std'||l.taxCode==='gst'})),sub:c.sub,tax:c.tax,taxParts:c.all.map(p=>({name:p.name,rate:p.rate,amount:p.amount})),total:c.total,taxRate:+S.company.taxRate||0});
function docForm(kind,doc,preset){
  if(doc&&doc.carried)return carriedDocForm(kind,doc);
  const sale=saleKind(kind),cred=isCreditKind(kind),sr=kind==='sreceipt',L=DOCL[kind],ck=sale?'customer':'vendor',t=today();
  const banks=a=>(a.detail==='bank'||a.detail==='card'||(a.type==='Asset'&&!a.detail&&/undeposited|cash|caisse|fonds non/i.test(a.name)))&&a.active!==false;
  const defBank=sr?(doc&&doc.depositTo)||(sortAccts(S.accounts.filter(a=>a.detail==='bank'&&a.active!==false))[0]||{}).id||'':'';
  const target=cred?(sale?'invoice':'bill'):null;
  const filter=DOC_ACCT_FILTER(sale);
  const defA=(sortAccts(S.accounts.filter(a=>filter(a)&&a.active!==false))[0]||{}).id||'';
  const d=doc?{...doc,lines:doc.lines.map(l=>({...l,taxCode:taxCodeOf(l)}))}:{number:nextNum(kind),date:t,due:cred||sr?'':addDays(t,+S.company.terms||0),contactId:'',lines:[{desc:'',account:defA,qty:1,rate:'',taxCode:'std'}],memo:'',...(preset||{})};
  const paid=doc?paidOn(doc.id):0;
  const refunded=doc?r2(S.entries.filter(e=>e.applyTo===doc.id).reduce((s,e)=>s+(+e.amount||0),0)):0;
  const settledNote=!doc||!paid?'':cred?`${money(paid)} of this credit has been used${refunded?`, including ${money(refunded)} refunded`:''}. ${money(r2(d.total-paid))} is still available.`:`${money(paid)} has been ${sale?'received':'paid'} on this ${kind==='invoice'?'invoice':'bill'}. Balance due ${money(r2(d.total-paid))}.`;
  const f=openModal(doc?`${L.t} ${d.number?'#'+d.number:''}`:L.n,
    `${preset&&preset.note||''}${doc&&typeof apBox==='function'?apBox(doc):''}${doc&&typeof rcLinkFor==='function'?rcLinkFor(doc):''}<div class="fields">${fld('dC',sale?'Customer':'Vendor',contactSelect('dC',d.contactId,ck))}${fld('dN',L.num,`<input type="text" id="dN" value="${esc(d.number)}">`)}${fld('dD',L.date,`<input type="date" id="dD" value="${esc(d.date)}">`)}${sr?fld('dDep','Deposit to',`<select id="dDep">${acctOptions(defBank,banks)}</select>`):cred?'':fld('dDue','Due date',`<input type="date" id="dDue" value="${esc(d.due||'')}">`)}${sale&&typeof fieldInputs==='function'?fieldInputs(d,false):''}${typeof classField==='function'?classField('dCls',d.cls):''}${typeof projField==='function'?projField('dProj',d.proj):''}${typeof vehField==='function'?vehField('dVeh',d.veh):''}${typeof tagField==='function'?tagField('dTags',d.tags):''}</div>
    ${typeof fxRowHTML==='function'?fxRowHTML('dFx',d.currency||contactCur(d.contactId),d.fx):''}<div class="muted fx-home" data-fxhome></div>
    ${kind==='invoice'&&typeof dlCardsHTML==='function'?'<div data-dlcards></div>':''}<div data-le></div>
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start"><div class="field" style="flex:1 1 240px"><label for="dM">${L.memo}</label><textarea id="dM">${esc(d.memo||'')}</textarea></div>${totalsHTML()}</div>
    ${cred?`<div class="apply" data-apply></div>`:''}
    ${settledNote?`<div class="banner" style="margin:0"><span>${settledNote}</span></div>`:''}${doc&&kind==='invoice'?S.entries.filter(e=>e.type==='depapply'&&e.applyTo===doc.id).map(e=>`<div class="muted" style="font-size:13px"><span>Deposit received</span> ${money(e.amount)} · <span>from estimate</span> <span class="mono">${esc((S.estimates.find(x=>x.id===e.estimateId)||{}).number||'')}</span></div>`).join(''):''}`,
    `${delBtn(!!doc)}${doc&&typeof docActions==='function'?docActions(doc):''}<button type="button" class="btn" data-close>Cancel</button>${doc&&!cred&&docStatus(doc).bal>0&&!(typeof apHeld==='function'&&apHeld(doc))?`<button type="button" class="btn" data-paynow>${sale?'Receive payment':'Pay bill'}</button>`:''}${doc&&cred&&docStatus(doc).bal>0?'<button type="button" class="btn" data-refund>Refund</button>':''}<button type="submit" class="btn primary">Save</button>`,'wide');
  wireContactSelect(f,'dC');presetContact(f,'dC',preset);
  const perLine=clsPerLine(d)&&!!$('#dCls',f);
  let rows=[];const cols=[...itemCol(sale,()=>!!contactCode()),{key:'desc',label:'Description',type:'text'},{key:'account',label:sale?'Income account':'Expense account',type:'acct',filter},{key:'qty',label:'Qty',type:'num',step:'any'},{key:'rate',label:sale?'Rate':'Cost',type:'num'},{key:'taxCode',label:'Tax',type:'sel',options:taxCodeOptions},...(perLine?[clsCol()]:[]),{key:'amt',label:'Amount',type:'calc',calc:r=>r2((+r.qty||0)*(+r.rate||0))}];
  const contactCode=()=>contact($('#dC',f).value)?.taxCode||'';
  cols.defaults=()=>({qty:1,taxCode:contactCode()||'std',account:defA,...(perLine?{cls:topCls(f,'dCls')}:{})});
  const totalNow=()=>calcLines(rows,x=>(+x.qty||0)*(+x.rate||0),!sale).total;
  // Another currency: the customer's or vendor's (fixed once the document has payments), with the day's exchange rate.
  const docCurNow=()=>doc?doc.currency||'':contactCur($('#dC',f).value);
  const showHome=()=>{const el=$('[data-fxhome]',f);if(!el)return;const cur=docCurNow(),r=FXW?FXW.rate():1;el.textContent=cur&&r>0?`${T('Total in Canadian dollars:')} ${money(r2(totalNow()*r))}`:''};
  let FXW=null;
  let dlDraw=null;
  const le=lineEditor($('[data-le]',f),cols,perLine?withLineCls(d.lines,d.cls):d.lines,r=>{rows=r;if(dlDraw)dlDraw(r);const c=calcLines(r,x=>(+x.qty||0)*(+x.rate||0),!sale);setTotals(f,c);const cur=docCurNow();if(cur&&typeof moneyC==='function'){$('[data-t=sub]',f).textContent=moneyC(c.sub,cur);$('[data-t=tax]',f).textContent=moneyC(c.tax,cur);$('[data-t=tot]',f).textContent=moneyC(c.total,cur)}showHome()});
  if(typeof wireFx==='function')FXW=wireFx(f,'dFx',docCurNow,'#dD',showHome);
  if(perLine)wireLineCls(f,'dCls');
  // A customer's open delayed charges and credits, to add to this invoice.
  if(kind==='invoice'&&typeof bindDlCards==='function'){dlDraw=bindDlCards(f,le,doc?doc.id:'');dlDraw()}
  // Credits: which open invoices (or bills) of this customer (or vendor) the credit is used on.
  const mine=a=>(d.applied||[]).find(x=>x.docId===a)?.amount||0;
  const drawApply=()=>{
    const box=$('[data-apply]',f);if(!box)return;
    const cid=$('#dC',f).value;
    const open=S.docs.filter(x=>x.kind===target&&x.contactId===cid&&cid).map(x=>({x,bal:r2(docStatus(x).bal+mine(x.id))})).filter(o=>o.bal>0.004||mine(o.x.id)).sort((a,b)=>a.x.date.localeCompare(b.x.date));
    box.innerHTML=`<h3 class="fsec">Use this credit on ${sale?'open invoices':'open bills'}</h3>${open.length?`<div class="tbl-wrap"><table><thead><tr><th>${sale?'Invoice':'Bill'}</th><th>Date</th><th class="n">Balance</th><th class="n">Apply</th></tr></thead><tbody>${open.map(o=>`<tr><td class="mono">${esc(o.x.number||'—')}</td><td>${fmtDate(o.x.date)}</td><td class="n">${money(o.bal)}</td><td class="n"><input type="number" step="0.01" min="0" style="max-width:120px" data-apply-doc="${o.x.id}" data-max="${o.bal}" value="${mine(o.x.id)||''}"></td></tr>`).join('')}</tbody></table></div><div class="actions" style="margin-top:6px"><button type="button" class="btn sm ghost" data-autoapply>Apply to the oldest first</button></div>`:`<div class="muted" style="font-size:13px">${cid?(sale?'This customer has no open invoices. The credit stays available, or you can refund it.':'This vendor has no open bills. The credit stays available, or you can record a refund.'):(sale?'Choose a customer to see their open invoices.':'Choose a vendor to see their open bills.')}</div>`}`;
    const auto=$('[data-autoapply]',box);if(auto)auto.onclick=()=>{let left=r2(totalNow()-refunded);$$('[data-apply-doc]',box).forEach(i=>{const a=Math.max(0,Math.min(+i.dataset.max,left));i.value=a?a.toFixed(2):'';left=r2(left-a)})};
  };
  drawApply();
  // A customer or vendor with a default tax code (e.g. a US customer: zero-rated export) sets it on every line.
  $('#dC',f).addEventListener('change',()=>{if(FXW&&!doc)FXW.refresh(false);drawApply();const code=contactCode();if(!code)return;$$('[data-le] [data-k=taxCode]',f).forEach(s=>s.value=code);$('[data-le]',f).dispatchEvent(new Event('change'));toast(`Tax set to ${taxCodeLabel(code)} for ${contactName($('#dC',f).value)}`)});
  let lastDate=d.date;$('#dD',f).onchange=()=>{const due=$('#dDue',f);if(due&&due.value===addDays(lastDate,+S.company.terms||0))due.value=addDays($('#dD',f).value,+S.company.terms||0);lastDate=$('#dD',f).value};
  const pn=$('[data-paynow]',f);if(pn)pn.onclick=()=>payForm(sale?'payment':'billpayment',null,doc.id);
  const rf=$('[data-refund]',f);if(rf)rf.onclick=()=>refundForm(doc);
  if(doc&&typeof bindDocActions==='function')bindDocActions(f,doc);
  if(doc&&typeof bindApBox==='function')bindApBox(f,doc);
  const lc=L.t.toLowerCase();
  // A deposit used on the invoice isn't a payment to delete first: it goes back to being held on the estimate.
  const depUsed=doc?S.entries.filter(e=>e.type==='depapply'&&e.applyTo===doc.id):[];
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{
    if(cred?refunded:r2(paid-depUsed.reduce((s,e)=>s+(+e.amount||0),0))>0.004){f.err(cred?'Delete the refunds from this credit first.':`Delete the payments on this ${lc} first.`);return}
    const dlOn=kind==='invoice'&&(doc.lines||[]).some(l=>l.dl);
    if(!await confirmBox(`Delete this ${lc}?`,dlOn?'Its posting to the ledger is removed too. The delayed charges and credits on it are open again.':cred&&paid?'Its posting to the ledger is removed too, and the invoices or bills it was used on show their balances again.':depUsed.length?'Its posting to the ledger is removed too. The deposit used on it goes back to being held for the customer.':'Its posting to the ledger is removed too.'))return;
    if(!await batch([...depUsed.map(e=>({op:'delete',collection:'entries',id:e.id})),{op:'delete',collection:'entries',id:'d_'+doc.id},{op:'delete',collection:'docs',id:doc.id}]))return;closeModal();toast(L.del)};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    const c=calcLines(le.read(),x=>(+x.qty||0)*(+x.rate||0),!sale);
    if($('#dC',f).value===''||($('#dC',f).value==='__new'&&!$('#dCNew',f).value.trim()))return f.err(`Choose a ${ck}.`);
    if(!$('#dD',f).value)return f.err('Enter a date.');
    if(!c.ls.length)return f.err('Add at least one line with an account and an amount.');
    let applied;
    if(cred){
      applied=$$('[data-apply-doc]',f).map(i=>({docId:i.dataset.applyDoc,amount:r2(+i.value||0),max:+i.dataset.max})).filter(a=>a.amount>0);
      const over=applied.find(a=>a.amount>a.max+0.004);if(over)return f.err(`That’s more than the ${money(over.max)} still owing on one of them.`);
      applied=applied.map(({docId,amount})=>({docId,amount}));
      const used=r2(applied.reduce((s,a)=>s+a.amount,0)+refunded);
      if(used>c.total+0.004)return f.err(`Only ${money(c.total)} of credit is available, but ${money(used)} is used.`);
    }else if(doc&&c.total<paid-0.004)return f.err(`The total can't be less than the ${money(paid)} already ${sale?'received':'paid'}.`);
    const dep=sr?$('#dDep',f).value:'';if(sr&&!dep)return f.err('Choose the account the money went into.');
    const ar=sr?{id:dep}:needAcct(sale?'ar':'ap',sale?'Accounts receivable':'Accounts payable');if(!ar)return;
    if(c.tax&&!taxReady(c.parts))return;
    const cid=await resolveContact(f,'dC',ck);if(!cid)return;
    const id=doc?doc.id:(preset&&preset.id)||uid();const num=$('#dN',f).value.trim();
    if(typeof invCosts==='function')invCosts(kind,c,$('#dD',f).value,id);
    const cur=docCurNow(),fx=cur&&FXW?FXW.rate():1;
    if(cur&&!(fx>0))return f.err(`Enter the exchange rate for ${cur}.`);
    if(cur&&sr&&acctCur(dep)&&acctCur(dep)!==cur)return f.err(`Deposit to a ${cur} or Canadian dollar account.`);
    const lines=docPostLines(kind,c,ar.id,fx);
    if(cur&&sr&&acctCur(dep)===cur){const bl=lines.find(l=>l.account===dep);if(bl)bl.fx={cur,amt:c.total}}
    const base={date:$('#dD',f).value,contactId:cid,memo:$('#dM',f).value.trim(),...(doc&&doc.example?{example:true}:{})};
    if(preset&&preset.receiptId)base.receiptId=preset.receiptId;
    const dd={...(doc?strip(doc):{}),...base,kind,number:num,due:cred||sr?'':$('#dDue',f).value,...docRecord(c),created:doc?.created||Date.now()};
    if(sr)dd.depositTo=dep;
    if(cur){dd.currency=cur;dd.fx=fx;base.currency=cur;base.fx=fx}else{delete dd.currency;delete dd.fx}
    if(sale&&typeof readFields==='function'){const fv=readFields(f,false,doc);if(Object.keys(fv).length)dd.fields=fv;else delete dd.fields}
    const cls=$('#dCls',f);if(cls){if(cls.value)dd.cls=base.cls=cls.value;else delete dd.cls}
    const pj=$('#dProj',f);if(pj){if(pj.value)dd.proj=base.proj=pj.value;else delete dd.proj}else if(dd.proj)base.proj=dd.proj;
    const vh=$('#dVeh',f);if(vh){if(vh.value)dd.veh=base.veh=vh.value;else delete dd.veh}else if(dd.veh)base.veh=dd.veh;
    // Tags go on the document and on its journal entry (reports add up journal entries).
    if(typeof tagsOf==='function')setTags(dd,tagsOf(f,'dTags'));if(dd.tags)base.tags=dd.tags;
    if(cred)dd.applied=applied;
    if(!await batch([{op:'set',collection:'docs',id,data:dd},{op:'set',collection:'entries',id:'d_'+id,data:{...base,type:sr?'salesreceipt':kind,ref:num,docId:id,lines,created:dd.created}}]))return;
    closeModal();if(preset&&preset.onSaved)await preset.onSaved(id);else if(kind==='bill'&&typeof apSavedToast==='function')apSavedToast(id,L.saved);else toast(L.saved);
  };
}
// Paying out (to a customer) or receiving back (from a vendor) what's left on a credit.
function refundForm(cr,entry){
  const sale=cr.kind==='credit',left=r2(docStatus(cr).bal+(entry?+entry.amount||0:0));
  const banks=a=>(a.detail==='bank'||a.detail==='card')&&(!a.currency||a.currency===cr.currency);
  const defBank=entry?.bank||(sortAccts(S.accounts.filter(banks))[0]||{}).id;
  const f=openModal(sale?'Refund to customer':'Refund from vendor',`<div class="muted"><span>${sale?'Paid back to':'Received back from'}</span> <b translate="no">${esc(contactName(cr.contactId))}</b>. <span>${typeof moneyC==='function'?moneyC(left,cr.currency):money(left)} of this credit is available.</span></div>
    <div class="fields">${fld('rfDate','Date',`<input type="date" id="rfDate" value="${entry?.date||today()}">`)}${fld('rfAmt',cr.currency?`Amount (${cr.currency})`:'Amount',`<input type="number" id="rfAmt" step="0.01" min="0" value="${entry?entry.amount:left}">`)}${fld('rfBank',sale?'Paid from':'Deposited to',`<select id="rfBank">${acctOptions(defBank,banks)}</select>`)}${fld('rfRef','Reference',`<input type="text" id="rfRef" value="${esc(entry?.ref||'')}">`)}</div>
    ${cr.currency?fxRowHTML('rfFx','',entry?.fx,'Exchange rate on the refund date')+`<div data-rfcad>${fld('rfCad',sale?'Canadian dollars paid':'Canadian dollars received',`<input type="number" id="rfCad" step="0.01" min="0" value="${esc(entry?.cad||'')}">`)}</div><div class="muted" data-rfhome></div>`:''}`,saveFoot(!!entry));
  const sameCurrency=()=>cr.currency&&acct($('#rfBank',f).value)?.currency===cr.currency;
  let RFX=null;
  const showRefundHome=()=>{if(!cr.currency)return;const same=sameCurrency();$('[data-rfcad]',f).hidden=!!same;const amt=r2($('#rfAmt',f).value),cash=same?r2(amt*(RFX?RFX.rate():0)):r2($('#rfCad',f).value);$('[data-rfhome]',f).textContent=cash>0?`${T('Recorded at')} ${money(r2(amt*cr.fx))} · CAD ${money(cash)}`:''};
  if(cr.currency){RFX=wireFx(f,'rfFx',()=>sameCurrency()?cr.currency:'','#rfDate',showRefundHome);$('#rfBank',f).addEventListener('change',()=>{RFX.refresh(false);showRefundHome()});f.addEventListener('input',showRefundHome);showRefundHome()}
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this refund?','The credit will show the amount as available again.'))return;await del('entries',entry.id);closeModal();toast('Refund deleted')};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    const amt=r2($('#rfAmt',f).value),bank=$('#rfBank',f).value;
    if(!(amt>0))return f.err('Enter an amount above zero.');if(amt>left+0.004)return f.err(`Only ${money(left)} is available.`);if(!bank)return f.err('Choose a bank account.');
    const ctl=needAcct(sale?'ar':'ap',sale?'Accounts receivable':'Accounts payable');if(!ctl)return;
    let lines=sale?[{account:ctl.id,debit:amt,credit:0},{account:bank,debit:0,credit:amt}]:[{account:bank,debit:amt,credit:0},{account:ctl.id,debit:0,credit:amt}];
    const w=[],extra={};
    if(cr.currency){const same=sameCurrency(),cad=same?r2(amt*(RFX?RFX.rate():0)):r2($('#rfCad',f).value);if(!(cad>0))return f.err(same?'Enter the exchange rate for this refund.':'Enter the actual Canadian dollars paid or received.');
      const book=r2(amt*cr.fx),gain=r2(sale?book-cad:cad-book),fxa=gain?fxAccount(w):'';lines=foreignRefundLines(cr,amt,bank,cad,fxa);Object.assign(extra,{currency:cr.currency,fx:Math.round(cad/amt*1e6)/1e6,cad})}
    w.push({op:'set',collection:'entries',id:entry?.id||uid(),data:{...extra,type:sale?'refund':'vrefund',date:$('#rfDate',f).value||today(),ref:$('#rfRef',f).value.trim(),memo:`Refund of credit ${cr.number||''}`.trim(),contactId:cr.contactId,applyTo:cr.id,amount:amt,bank,lines,created:entry?.created||Date.now()}});
    if(await batch(w)){closeModal();toast('Refund saved')}
  };
}

// An invoice or bill brought over from other software as an open balance: its amount was already
// counted there, so only the customer or vendor, number and dates can change here.
function carriedDocForm(kind,doc){
  const inv=kind==='invoice',ck=inv?'customer':'vendor',paid=paidOn(doc.id);
  const f=openModal(`${inv?'Invoice':'Bill'} ${doc.number?'#'+doc.number:''}`,
    `<div class="banner" style="margin:0"><span>Brought over from other software with ${money(doc.total)} still owing. The amount can’t be changed here; to correct it, delete this ${kind} and record it again.</span></div>
    <div class="fields">${fld('dC',inv?'Customer':'Vendor',contactSelect('dC',doc.contactId,ck))}${fld('dN',inv?'Invoice no.':'Bill no.',`<input type="text" id="dN" value="${esc(doc.number||'')}">`)}${fld('dD',inv?'Invoice date':'Bill date',`<input type="date" id="dD" value="${esc(doc.date)}">`)}${fld('dDue','Due date',`<input type="date" id="dDue" value="${esc(doc.due||'')}">`)}</div>
    <div class="field"><label for="dM">Memo</label><textarea id="dM">${esc(doc.memo||'')}</textarea></div>
    ${paid?`<div class="muted">${money(paid)} has been ${inv?'received':'paid'}. Balance due ${money(r2(doc.total-paid))}.</div>`:''}`,
    `${delBtn(true)}<button type="button" class="btn" data-close>Cancel</button>${docStatus(doc).bal>0?`<button type="button" class="btn" data-paynow>${inv?'Receive payment':'Pay bill'}</button>`:''}<button type="submit" class="btn primary">Save</button>`,'wide');
  wireContactSelect(f,'dC');
  const pn=$('[data-paynow]',f);if(pn)pn.onclick=()=>payForm(inv?'payment':'billpayment',null,doc.id);
  $('[data-del]',f).onclick=async()=>{if(paid){f.err(`Delete the payments on this ${kind} first.`);return}if(!await confirmBox(`Delete this ${kind}?`,`${inv?'Invoice':'Bill'} ${doc.number?'#'+doc.number+' ':''}will be removed. Its balance stays in ${inv?'Accounts receivable':'Accounts payable'}, as it was brought over.`))return;if(!await batch([{op:'delete',collection:'entries',id:'d_'+doc.id},{op:'delete',collection:'docs',id:doc.id}]))return;closeModal();toast(`${inv?'Invoice':'Bill'} deleted`)};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    if(!$('#dD',f).value)return f.err('Enter a date.');
    const cid=$('#dC',f).value==='__new'?await resolveContact(f,'dC',ck):$('#dC',f).value;if(cid===null)return;
    const num=$('#dN',f).value.trim(),date=$('#dD',f).value;
    const en=S.entries.find(x=>x.id==='d_'+doc.id);
    const w=[{op:'set',collection:'docs',id:doc.id,data:{...doc,contactId:cid,number:num,date,due:$('#dDue',f).value,memo:$('#dM',f).value.trim()}}];
    if(en)w.push({op:'set',collection:'entries',id:en.id,data:{...en,contactId:cid,ref:num,date}});
    if(await batch(w)){closeModal();toast(`${inv?'Invoice':'Bill'} saved`)}
  };
}

function payForm(kind,entry,presetDoc){
  const recv=kind==='payment',dk=recv?'invoice':'bill';
  // Bill approvals: bills waiting for approval (or rejected) can't be paid; the one an existing payment is on stays listed.
  const held=d=>typeof apHeld==='function'&&apHeld(d)&&d.id!==entry?.applyTo;
  const pd=presetDoc&&S.docs.find(d=>d.id===presetDoc);if(pd&&held(pd)){toast(apHeldMsg(pd),true);return}
  const nHeld=recv?0:S.docs.filter(d=>d.kind==='bill'&&docStatus(d).bal>0&&held(d)).length;
  const open=S.docs.filter(d=>d.kind===dk&&(docStatus(d).bal>0||d.id===entry?.applyTo||d.id===presetDoc)&&!held(d)).sort((a,b)=>(a.due||'').localeCompare(b.due||''));
  const balOf=id=>{const d=S.docs.find(x=>x.id===id);return d?r2(d.total-paidOn(id,entry?.id)):0};
  const banks=a=>a.detail==='bank'||(!recv&&a.detail==='card');
  const sel=entry?.applyTo||presetDoc||'';
  const defBank=entry?.bank||(sortAccts(S.accounts.filter(a=>a.detail==='bank'))[0]||{}).id;
  const f=openModal(recv?(entry?'Payment received':'Receive payment'):(entry?'Bill payment':'Pay bill'),
    `<div class="fields">${fld('pDoc',recv?'Invoice':'Bill',`<select id="pDoc"><option value="">Choose ${dk}…</option>${open.map(d=>`<option value="${d.id}" ${d.id===sel?'selected':''}>${esc(contactName(d.contactId))} · ${d.number?'#'+esc(d.number)+' · ':''}${typeof moneyC==='function'?moneyC(balOf(d.id),d.currency):money(balOf(d.id))} due</option>`).join('')}</select>`,true)}
    ${fld('pDate','Date',`<input type="date" id="pDate" value="${entry?.date||today()}">`)}
    ${fld('pAmt','Amount',`<input type="number" id="pAmt" step="0.01" inputmode="decimal" value="${entry?entry.amount:(sel?balOf(sel):'')}">`)}
    ${fld('pBank',recv?'Deposit to':'Paid from',`<select id="pBank">${acctOptions(defBank,banks)}</select>`)}
    ${fld('pRef',recv?'Reference (cheque or e-transfer no.)':'Reference',`<input type="text" id="pRef" value="${esc(entry?.ref||'')}">`)}
    ${fld('pMemo','Memo',`<input type="text" id="pMemo" value="${esc(entry?.memo||'')}">`,true)}</div>
    ${typeof fxRowHTML==='function'?fxRowHTML('pFx','',entry?.fx,'Exchange rate on the payment date'):''}
    <div class="fields" data-pcadrow hidden>${fld('pCad',recv?'Canadian dollars deposited':'Canadian dollars paid',`<input type="number" id="pCad" step="0.01" inputmode="decimal" value="${esc(entry?.cad??'')}">`)}</div>
    <div class="muted fx-home" data-pgl></div>
    ${nHeld?`<div class="muted" style="font-size:13px">${nHeld===1?'1 bill is waiting for approval and can’t be paid yet.':`${nHeld} bills are waiting for approval and can’t be paid yet.`}</div>`:''}
    ${open.length?'':`<div class="muted">No unpaid ${dk}s. Create ${dk==='invoice'?'an invoice':'a bill'} first, or use ${recv?'Deposit':'Expense'} for money that isn't tied to one.</div>`}`,
    saveFoot(!!entry,recv?'Save payment':'Save payment'));
  // Another currency: the amount is in the document's currency. Into an account in that currency, at the day's rate;
  // into a Canadian dollar account, the dollars that arrived. The difference from the document's rate is a gain or loss.
  const docOf=()=>S.docs.find(x=>x.id===$('#pDoc',f).value),dcur=()=>(docOf()||{}).currency||'';
  const fxMode=()=>{const c=dcur();if(!c)return '';const bc=acctCur($('#pBank',f).value);return bc===c?'same':bc?'other':'cad'};
  const glNow=()=>{const d=docOf(),c=dcur(),m=fxMode(),el=$('[data-pgl]',f);$('[data-pcadrow]',f).hidden=m!=='cad';const row=$('[data-fxrow="pFx"]',f);if(row)row.hidden=m!=='same';
    if(!c){el.textContent='';return}if(m==='other'){el.textContent=T(`Choose a ${c} or Canadian dollar account.`);return}
    const amt=+$('#pAmt',f).value||0,book=r2(amt*(+d.fx||1)),cad=m==='same'?r2(amt*(PFX?PFX.rate():0)):r2(+$('#pCad',f).value||0),g=recv?r2(cad-book):r2(book-cad);
    el.innerHTML=`<span>${T('Recorded at')} ${money(book)} (${d.fx})</span>${cad?` · <span>${T('now')} ${money(cad)}</span> · <b class="${g<0?'neg':''}">${g>=0?T('exchange gain'):T('exchange loss')} ${money(Math.abs(g))}</b>`:''}`};
  let PFX=null;if(typeof wireFx==='function')PFX=wireFx(f,'pFx',()=>fxMode()==='same'?dcur():'','#pDate',glNow);
  $('#pDoc',f).onchange=()=>{const v=$('#pDoc',f).value;if(v)$('#pAmt',f).value=balOf(v);if(PFX)PFX.refresh(false);glNow()};
  $('#pBank',f).addEventListener('change',()=>{if(PFX)PFX.refresh(false);glNow()});f.addEventListener('input',glNow);glNow();
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this payment?',`The ${dk} will show as unpaid again for this amount.`))return;await del('entries',entry.id);closeModal();toast('Payment deleted')};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    const docId=$('#pDoc',f).value,amt=r2($('#pAmt',f).value),bank=$('#pBank',f).value;
    if(!docId)return f.err(`Choose ${dk==='invoice'?'an invoice':'a bill'}.`);if(!(amt>0))return f.err('Enter an amount above zero.');
    if(amt>balOf(docId)+0.004)return f.err(`That's more than the ${money(balOf(docId))} still owing.`);if(!bank)return f.err('Choose a bank account.');
    const ctl=needAcct(recv?'ar':'ap',recv?'Accounts receivable':'Accounts payable');if(!ctl)return;
    const d=S.docs.find(x=>x.id===docId);const id=entry?.id||uid();
    let lines=recv?[{account:bank,debit:amt,credit:0},{account:ctl.id,debit:0,credit:amt}]:[{account:ctl.id,debit:amt,credit:0},{account:bank,debit:0,credit:amt}];
    const extra={},w=[];
    if(d.currency){const m=fxMode();if(m==='other')return f.err(`Choose a ${d.currency} or Canadian dollar account.`);
      const rate=m==='same'?(PFX?PFX.rate():0):0,cad=m==='same'?r2(amt*rate):r2(+$('#pCad',f).value||0);
      if(!(cad>0))return f.err(m==='same'?`Enter the exchange rate for ${d.currency}.`:'Enter the Canadian dollars that arrived.');
      const book=r2(amt*(+d.fx||1)),g=recv?r2(cad-book):r2(book-cad),bl={account:bank,...(m==='same'?{fx:{cur:d.currency,amt}}:{})};
      lines=recv?[{...bl,debit:cad,credit:0},{account:ctl.id,debit:0,credit:book}]:[{account:ctl.id,debit:book,credit:0},{...bl,debit:0,credit:cad}];
      if(g){const fa=fxAccount(w);lines.push(g>0?{account:fa,debit:0,credit:g,memo:'Exchange gain'}:{account:fa,debit:-g,credit:0,memo:'Exchange loss'})}
      Object.assign(extra,{currency:d.currency,fx:m==='same'?rate:r2(cad/amt*1e6)/1e6,cad})}
    if(w.length&&!await batch(w))return;
    if(await put('entries',id,{...extra,type:kind,date:$('#pDate',f).value||today(),ref:$('#pRef',f).value.trim(),memo:$('#pMemo',f).value.trim()||`${recv?'Payment for invoice':'Payment of bill'} ${d.number?'#'+d.number:''}`.trim(),contactId:d.contactId,applyTo:docId,amount:amt,bank,lines,created:entry?.created||Date.now(),...(entry?.example?{example:true}:{})})){closeModal();toast('Payment saved')}
  };
}

/** The posting for an expense (out) or deposit: categories and recoverable tax on one side, the bank or card on the other. */
function moneyLines(out,c,bank){
  const g=groupBy(c.ls),lines=[];
  if(out){Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'debit')));c.parts.forEach(p=>lines.push({account:p.account,debit:p.amount,credit:0,memo:p.name+' paid'}));lines.push(c.total>=0?{account:bank,debit:0,credit:c.total}:{account:bank,debit:-c.total,credit:0})}
  else{lines.push(c.total>=0?{account:bank,debit:c.total,credit:0}:{account:bank,debit:0,credit:-c.total});Object.entries(g).forEach(([k,v])=>lines.push(gLine(k,v,'credit')));c.parts.forEach(p=>lines.push({account:p.account,debit:0,credit:p.amount,memo:p.name+' collected'}))}
  return lines;
}
function moneyForm(kind,entry,preset){
  const out=kind==='expense';
  const src=entry||preset;
  const fm=src?.form||{};
  const filter=out?a=>!(a.detail==='bank'||a.detail==='card'||a.detail==='ar'||a.detail==='ap'||a.type==='Income'):a=>!(a.detail==='bank'||a.detail==='card'||a.detail==='ar'||a.detail==='ap'||a.type==='Expense'||a.type==='Cost of Goods Sold');
  const defA=out?'':(sortAccts(S.accounts.filter(a=>a.type==='Income'&&a.active!==false))[0]||{}).id;
  const defBank=fm.bank||(sortAccts(S.accounts.filter(a=>a.detail==='bank'))[0]||{}).id;
  const f=openModal(out?(entry?'Expense':'Record expense'):(entry?'Deposit':'Record deposit'),
    `${preset&&preset.note||''}${entry&&typeof rcLinkFor==='function'?rcLinkFor(entry):''}<div class="fields">${fld('mBank',out?'Paid from':'Deposit to',`<select id="mBank">${acctOptions(defBank,a=>a.detail==='bank'||a.detail==='card')}</select>`)}
    ${fld('mC',out?'Payee':'Received from',contactSelect('mC',src?.contactId||'',out?'vendor':'customer',true))}
    ${fld('mDate','Date',`<input type="date" id="mDate" value="${esc(src?.date||today())}">`)}
    ${fld('mRef',out?'Ref / receipt no.':'Reference',`<input type="text" id="mRef" value="${esc(src?.ref||'')}">`)}${classField('mCls',src?.cls)}${typeof projField==='function'?projField('mProj',src?.proj):''}${typeof vehField==='function'?vehField('mVeh',src?.veh):''}${typeof tagField==='function'?tagField('mTags',src?.tags):''}</div>
    ${typeof fxRowHTML==='function'?fxRowHTML('mFx',acctCur(defBank),src?.fx):''}<div class="muted fx-home" data-fxhome></div>
    <div data-le></div>
    <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start"><div class="field" style="flex:1 1 240px"><label for="mMemo">Memo</label><textarea id="mMemo">${esc(src?.memo||'')}</textarea></div>${totalsHTML()}</div>`,
    saveFoot(!!entry,'Save',preset&&preset.recurringId||typeof recMakeBtn!=='function'?'':recMakeBtn()),'wide');
  wireContactSelect(f,'mC');presetContact(f,'mC',preset);
  const perLine=clsPerLine(fm)&&!!$('#mCls',f);
  const cols=[{key:'account',label:'Category',type:'acct',filter},{key:'desc',label:'Description',type:'text'},{key:'amount',label:'Amount',type:'num'},{key:'taxCode',label:'Tax',type:'sel',options:taxCodeOptions},...(perLine?[clsCol()]:[])];
  const mCode=()=>contact($('#mC',f).value)?.taxCode||(out?'std':'none');
  cols.defaults=()=>({taxCode:mCode(),account:defA,...(perLine?{cls:topCls(f,'mCls')}:{})});
  // A bank or card account in another currency: amounts are in that currency, at the day's exchange rate.
  let MFX=null;const mHome=()=>{const el=$('[data-fxhome]',f),cur=acctCur($('#mBank',f).value);if(el)el.textContent=cur&&MFX&&MFX.rate()>0?`${T('Total in Canadian dollars:')} ${money(r2(calcLines(le.read(),x=>+x.amount||0,out).total*MFX.rate()))}`:''};
  const mRows=(fm.lines||[{account:defA,desc:'',amount:'',taxCode:out?'std':'none'}]).map(l=>({...l,taxCode:taxCodeOf(l)}));
  const le=lineEditor($('[data-le]',f),cols,perLine?withLineCls(mRows,src?.cls):mRows,r=>{setTotals(f,calcLines(r,x=>+x.amount||0,out));if(MFX)mHome()});
  if(perLine)wireLineCls(f,'mCls');
  if(typeof wireFx==='function'){MFX=wireFx(f,'mFx',()=>acctCur($('#mBank',f).value),'#mDate',mHome);$('#mBank',f).addEventListener('change',()=>MFX.refresh(false))}
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox(`Delete this ${kind}?`,'It will be removed from your books.'))return;await del('entries',entry.id);closeModal();toast(`${out?'Expense':'Deposit'} deleted`)};
  // Make recurring: a template from what's on the form now (saved or not).
  const mk=$('[data-mkrec]',f);if(mk)mk.onclick=()=>{const date=$('#mDate',f).value||today(),cid=$('#mC',f).value,ct=(typeof tagsOf==='function'&&tagsOf(f,'mTags'))||{};closeModal();
    recurringForm(null,kind,{name:(contactName(cid)||T(out?'Expense':'Deposit')),contactId:cid==='__new'?'':cid,bank:$('#mBank',f).value,ref:$('#mRef',f).value.trim(),memo:$('#mMemo',f).value.trim(),...classOf(f,'mCls'),...ct,
      lines:le.read().filter(l=>l.account||+l.amount).map(l=>({account:l.account,desc:l.desc||'',amount:l.amount,taxCode:l.taxCode,...(perLine?{cls:l.cls||''}:{})})),...recFrom(date)})};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    const c=calcLines(le.read(),x=>+x.amount||0,out);const bank=$('#mBank',f).value;
    if(!bank)return f.err('Choose a bank or card account.');if(!c.ls.length)return f.err('Add at least one line with a category and amount.');
    if(c.tax&&!taxReady(c.parts))return;
    let cid=$('#mC',f).value;if(cid==='__new'){cid=await resolveContact(f,'mC',out?'vendor':'customer');if(!cid)return f.err('Enter a name for the new contact.')}
    const lines=moneyLines(out,c,bank);
    const id=entry?.id||preset?.id||uid(),rcId=preset?.recurringId||entry?.recurringId;
    const mcur=acctCur(bank),mfx=mcur&&MFX?MFX.rate():1,fxx={};
    if(mcur){if(!(mfx>0))return f.err(`Enter the exchange rate for ${mcur}.`);const conv=toHome(lines,mfx,bank);lines.length=0;lines.push(...conv);const bl=lines.find(l=>l.account===bank);if(bl)bl.fx={cur:mcur,amt:Math.abs(c.total)};Object.assign(fxx,{currency:mcur,fx:mfx})}
    if(await put('entries',id,{...fxx,type:kind,date:$('#mDate',f).value||today(),ref:$('#mRef',f).value.trim(),memo:$('#mMemo',f).value.trim(),contactId:cid||'',...classOf(f,'mCls'),...(typeof tagsOf==='function'?(tagsOf(f,'mTags')||(entry&&entry.tags?{tags:entry.tags}:{})):{}),...(typeof projOf==='function'?projOf(f,'mProj'):{}),...(typeof vehOf==='function'?vehOf(f,'mVeh'):{}),form:{bank,lines:c.ls.map(l=>({account:l.account,desc:l.desc||'',amount:l.net,taxCode:l.taxCode,tax:l.taxCode==='std'||l.taxCode==='gst',...(l.cls!=null?{cls:l.cls}:{})}))},lines,created:entry?.created||Date.now(),...(entry?.example?{example:true}:{}),...(preset&&preset.receiptId?{receiptId:preset.receiptId}:{}),...(rcId?{recurringId:rcId}:{})})){closeModal();if(preset&&preset.onSaved)await preset.onSaved(id);else toast(`${out?'Expense':'Deposit'} saved`)}
  };
}

function transferForm(entry,preset){
  const src=entry||preset,fm=src?.form||{};const bk=a=>a.detail==='bank'||a.detail==='card';
  const f=openModal('Transfer',`${preset&&preset.note||''}<div class="fields">${fld('tFrom','From',`<select id="tFrom"><option value="">Choose account…</option>${acctOptions(fm.from,bk)}</select>`)}${fld('tTo','To',`<select id="tTo"><option value="">Choose account…</option>${acctOptions(fm.to,bk)}</select>`)}${fld('tDate','Date',`<input type="date" id="tDate" value="${src?.date||today()}">`)}${fld('tAmt','Amount',`<input type="number" id="tAmt" step="0.01" inputmode="decimal" value="${fm.amount??''}">`)}<div data-trecv style="display:contents">${fld('tRecv','Amount received',`<input type="number" id="tRecv" step="0.01" inputmode="decimal" value="${fm.received??''}">`)}</div>${fld('tMemo','Memo',`<input type="text" id="tMemo" value="${esc(src?.memo||'')}">`,true)}</div>${typeof fxRowHTML==='function'?fxRowHTML('tFx','',entry?.fx):''}<div class="muted" style="font-size:13px">Use a transfer to move money between bank accounts or to pay down a credit card.</div>`,saveFoot(!!entry,'Save',preset&&preset.recurringId||typeof recMakeBtn!=='function'?'':recMakeBtn()));
  const mk=$('[data-mkrec]',f);if(mk)mk.onclick=()=>{const date=$('#tDate',f).value||today();closeModal();
    recurringForm(null,'transfer',{name:T('Transfer'),from:$('#tFrom',f).value,to:$('#tTo',f).value,amount:$('#tAmt',f).value,memo:$('#tMemo',f).value.trim(),...recFrom(date)})};
  // Between currencies: the amount sent (in the From account's currency) and the amount received (in the To account's).
  const tc=()=>[acctCur($('#tFrom',f).value),acctCur($('#tTo',f).value)];
  const tSync=()=>{const[a,b]=tc();$('[data-trecv]',f).style.display=a!==b?'contents':'none';$('#tAmt',f).closest('.field').querySelector('label').textContent=a||b?`${T('Amount sent')}${a?` (${a})`:' (CAD)'}`:T('Amount');$('#tRecv',f).closest('.field').querySelector('label').textContent=`${T('Amount received')}${b?` (${b})`:' (CAD)'}`};
  let TFX=null;if(typeof wireFx==='function')TFX=wireFx(f,'tFx',()=>{const[a,b]=tc();return a&&a===b?a:a&&b?a:''},'#tDate');
  $('#tFrom',f).addEventListener('change',()=>{tSync();TFX&&TFX.refresh(false)});$('#tTo',f).addEventListener('change',()=>{tSync();TFX&&TFX.refresh(false)});tSync();
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this transfer?','It will be removed from both accounts.'))return;await del('entries',entry.id);closeModal();toast('Transfer deleted')};
  f.onsubmit=async e=>{e.preventDefault();const a=$('#tFrom',f).value,b=$('#tTo',f).value,amt=r2($('#tAmt',f).value);
    if(!a||!b)return f.err('Choose both accounts.');if(a===b)return f.err('Pick two different accounts.');if(!(amt>0))return f.err('Enter an amount above zero.');
    const[ca,cb]=tc(),recv=ca===cb?amt:r2($('#tRecv',f).value);if(!(recv>0))return f.err('Enter the amount received.');
    // The Canadian dollar value: whichever side is in Canadian dollars, or the sent amount at the rate.
    let cad=amt;if(ca||cb){cad=!cb?recv:!ca?amt:r2(amt*(TFX?TFX.rate():0));if(!(cad>0))return f.err('Enter the exchange rate.')}
    const lb={account:b,debit:cad,credit:0,...(cb?{fx:{cur:cb,amt:recv}}:{})},la={account:a,debit:0,credit:cad,...(ca?{fx:{cur:ca,amt}}:{})};
    const id=entry?.id||preset?.id||uid(),rcId=preset?.recurringId||entry?.recurringId;if(await put('entries',id,{type:'transfer',date:$('#tDate',f).value||today(),memo:$('#tMemo',f).value.trim(),ref:'',form:{from:a,to:b,amount:amt,...(ca!==cb?{received:recv}:{})},...(ca||cb?{fx:ca&&cb?(TFX?TFX.rate():0):r2(cad/(ca?amt:recv)*1e6)/1e6}:{}),lines:[lb,la],created:entry?.created||Date.now(),...(entry?.example?{example:true}:{}),...(rcId?{recurringId:rcId}:{})})){closeModal();if(preset&&preset.onSaved)await preset.onSaved(id);else toast('Transfer saved')}};
}

function journalForm(entry,preset){
  const src=entry||preset;
  const f=openModal(entry?'Journal entry':'New journal entry',`${preset&&preset.note||''}<div class="fields">${fld('jDate','Date',`<input type="date" id="jDate" value="${src?.date||today()}">`)}${fld('jRef','Journal no.',`<input type="text" id="jRef" value="${esc(src?.ref||'')}">`)}${fld('jMemo','Memo',`<input type="text" id="jMemo" value="${esc(src?.memo||'')}">`,true)}${classField('jCls',src?.cls)}${typeof projField==='function'?projField('jProj',src?.proj):''}${typeof vehField==='function'?vehField('jVeh',src?.veh):''}${typeof tagField==='function'?tagField('jTags',src?.tags):''}</div><div data-le></div>
    ${ME&&ME.role!=='client'?`<div class="fields" style="align-items:end"><label class="check" style="align-self:center"><input type="checkbox" id="jAdj" ${entry?.adjusting?'checked':''}> Adjusting entry (shown in its own column on the working trial balance)</label>
      ${fld('jRev','Reverse on (optional)',`<input type="date" id="jRev" value="${esc(entry?.reverseOn||'')}"><span class="hint">Posts the opposite entry on this date, for example the first day of the next period</span>`)}</div>`:''}<div class="totals"><div>Total debits</div><div data-j="d">0.00</div><div>Total credits</div><div data-j="c">0.00</div><div class="big">Difference</div><div class="big" data-j="x">0.00</div></div>`,saveFoot(!!entry,'Save',preset&&preset.recurringId||typeof recMakeBtn!=='function'||entry?.reversalOf?'':recMakeBtn()),'wide');
  const perLine=clsPerLine(src)&&!!$('#jCls',f);
  const rows=(src?.lines||[{},{}]).map(l=>({account:l.account,memo:l.memo||'',debit:l.debit||'',credit:l.credit||'',...(perLine?{cls:l.cls!=null?l.cls:src?.cls||''}:{})}));
  const jCols=[{key:'account',label:'Account',type:'acct'},{key:'memo',label:'Description',type:'text'},...(perLine?[clsCol()]:[]),{key:'debit',label:'Debit',type:'num'},{key:'credit',label:'Credit',type:'num'}];
  if(perLine)jCols.defaults=()=>({cls:topCls(f,'jCls')});
  const le=lineEditor($('[data-le]',f),jCols,rows,r=>{const d=r2(r.reduce((s,x)=>s+(+x.debit||0),0)),c=r2(r.reduce((s,x)=>s+(+x.credit||0),0));$('[data-j=d]',f).textContent=money(d);$('[data-j=c]',f).textContent=money(c);const x=$('[data-j=x]',f);x.textContent=money(r2(d-c));x.className='big '+(Math.abs(d-c)>0.004?'neg':'')});
  if(perLine)wireLineCls(f,'jCls');
  const mk=$('[data-mkrec]',f);if(mk)mk.onclick=()=>{const date=$('#jDate',f).value||today(),memo=$('#jMemo',f).value.trim(),ct=(typeof tagsOf==='function'&&tagsOf(f,'jTags'))||{};closeModal();
    recurringForm(null,'journal',{name:memo||T('Journal entry'),memo,ref:$('#jRef',f).value.trim(),...classOf(f,'jCls'),...ct,lines:le.read().filter(l=>l.account||+l.debit||+l.credit),...recFrom(date)})};
  const rvId=entry?'rv_'+entry.id:'',hasRev=!!(entry&&S.entries.some(x=>x.id===rvId));
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this journal entry?',hasRev?'It and its reversing entry will be removed from your books.':'It will be removed from your books.'))return;
    const w=[{op:'delete',collection:'entries',id:entry.id}];if(hasRev)w.push({op:'delete',collection:'entries',id:rvId});if(await batch(w)){closeModal();toast('Journal entry deleted')}};
  f.onsubmit=async e=>{e.preventDefault();f.err('');
    const ls=le.read().filter(l=>l.account||+l.debit||+l.credit);
    for(const l of ls){if(!l.account)return f.err('Every line with an amount needs an account.');if(+l.debit&&+l.credit)return f.err('Put each line in either Debit or Credit, not both.');if(+l.debit<0||+l.credit<0)return f.err('Use positive amounts; switch columns instead of using negatives.')}
    const lines=ls.filter(l=>+l.debit||+l.credit).map(l=>({account:l.account,debit:r2(l.debit),credit:r2(l.credit),memo:l.memo||'',...(perLine?{cls:l.cls||''}:{})}));
    const d=r2(lines.reduce((s,l)=>s+l.debit,0)),c=r2(lines.reduce((s,l)=>s+l.credit,0));
    if(lines.length<2||!d)return f.err('A journal entry needs at least one debit and one credit.');if(Math.abs(d-c)>0.004)return f.err(`Debits and credits are out by ${money(r2(d-c))}.`);
    const id=entry?.id||preset?.id||uid(),date=$('#jDate',f).value||today(),ref=$('#jRef',f).value.trim(),memo=$('#jMemo',f).value.trim();
    // People who don't see these controls (clients) keep what the bookkeeper set.
    const adjusting=$('#jAdj',f)?$('#jAdj',f).checked:!!entry?.adjusting,reverseOn=$('#jRev',f)?$('#jRev',f).value:(entry?.reverseOn||'');
    if(reverseOn&&reverseOn<=date)return f.err('The reversing date has to be after the entry’s date.');
    const data={...(entry?strip(entry):{}),type:'journal',date,ref,memo,contactId:entry?.contactId||preset?.contactId||'',lines,created:entry?.created||Date.now(),adjusting,reverseOn,...(entry?.example?{example:true}:{}),...(preset?.recurringId?{recurringId:preset.recurringId}:{})};
    if(typeof tagsOf==='function')setTags(data,tagsOf(f,'jTags'));
    delete data.cls;delete data.proj;delete data.veh;Object.assign(data,classOf(f,'jCls'),typeof projOf==='function'?projOf(f,'jProj'):{},typeof vehOf==='function'?vehOf(f,'jVeh'):{});
    const w=[{op:'set',collection:'entries',id,data}],rid='rv_'+id;
    // The reversing entry: the same lines with debits and credits swapped.
    if(reverseOn)w.push({op:'set',collection:'entries',id:rid,data:{type:'journal',date:reverseOn,ref:ref?ref+'-R':'',memo:`Reversal of ${memo||'journal entry'} (${fmtDate(date)})`,contactId:'',reversalOf:id,...(entry?.example?{example:true}:{}),
      lines:lines.map(l=>({account:l.account,debit:l.credit,credit:l.debit,memo:l.memo,...(l.cls!=null?{cls:l.cls}:{})})),created:(S.entries.find(x=>x.id===rid)||{}).created||Date.now()+1}});
    else if(S.entries.some(x=>x.id===rid))w.push({op:'delete',collection:'entries',id:rid});
    if(await batch(w)){closeModal();if(preset&&preset.onSaved)await preset.onSaved(id);else toast(reverseOn?`Journal entry saved, reversing on ${fmtDate(reverseOn)}`:'Journal entry saved')}};
}

// Undo an import's chart of accounts: the accounts it created go, unless something still uses them.
async function removeImportedAccounts(){
  const imp=S.accounts.filter(a=>a.imported);if(!imp.length)return toast('There are no imported accounts in these books.',true);
  const used=new Set(postings().map(p=>p.account)),busy=imp.filter(a=>used.has(a.id)).length;
  const body=`${imp.length} account${imp.length===1?' was':'s were'} added by an import. Those that nothing uses will be removed. Starter accounts that the import matched or renamed stay.`+
    (busy?` ${busy} still ${busy===1?'has':'have'} transactions (such as the opening balance entry) and will stay. To remove ${busy===1?'it':'them'} too, delete those transactions first.`:'');
  if(!await confirmBox('Remove imported accounts?',body,'Remove'))return;
  let r=null;if(!await write(async()=>{r=await api('POST','/api/accounts/remove-imported',{})}))return;
  const n=r.removed||0,k=(r.kept||[]).length;
  toast(n?`${n} imported account${n===1?'':'s'} removed${k?`. ${k} kept because ${k===1?'it is':'they are'} in use`:''}.`:`Nothing removed: all ${k} imported account${k===1?' is':'s are'} in use.`,!n);
}

function accountForm(a,preset){
  const used=a?postings().some(p=>p.account===a.id):false;
  const f=openModal(a?'Edit account':'New account',`<div class="fields">${!a&&!preset&&typeof libSuggestHTML==='function'?libSuggestHTML():''}${fld('aType','Account type',`<select id="aType" ${used?'disabled':''}>${TYPES.map(t=>`<option value="${t}" ${a?.type===t?'selected':''}>${t}</option>`).join('')}</select>`)}${fld('aDet','Detail',`<select id="aDet"></select>`)}${fld('aCode','Code',`<input type="text" id="aCode" value="${esc(a?.code||'')}" placeholder="e.g. 6450">`)}${fld('aName','Name',`<input type="text" id="aName" value="${esc(a?.name||'')}" required>`)}${fld('aDesc','Description',`<input type="text" id="aDesc" value="${esc(a?.desc||'')}">`)}${fld('aMap','CaseWare map no.',`<input type="text" id="aMap" value="${esc(a?.cwMap||'')}" maxlength="20" translate="no"><span class="hint">Optional. Goes with the account in the CaseWare export.</span>`)}${fld('aGifi','GIFI code',`<input type="text" id="aGifi" value="${esc(a?.gifi||'')}" maxlength="4" inputmode="numeric" autocomplete="off" list="aGifiList" translate="no" placeholder="e.g. 8811"><datalist id="aGifiList"></datalist><span class="hint" data-gifihint></span>`)}${typeof mcOn==='function'&&(mcOn()||a?.currency)?`<div data-acur style="display:contents">${fld('aCur','Currency',`<select id="aCur" ${used?'disabled':''}>${curOptions(a?.currency||'')}</select>`)}</div>`:''}<div data-cf style="display:contents">${fld('aCf','Cash flow statement',`<select id="aCf">${[['','Automatic'],['operating','Operating activities'],['investing','Investing activities'],['financing','Financing activities']].map(([k,v])=>`<option value="${k}" ${(a?.cf||'')===k?'selected':''}>${v}</option>`).join('')}</select><span class="hint">Which section changes in this account go in</span>`)}</div></div>
  <div data-ob ${a?'hidden':''} class="fields">${fld('aOb','Opening balance',`<input type="number" id="aOb" step="0.01" inputmode="decimal" placeholder="0.00">`)}${fld('aObD','As of',`<input type="date" id="aObD" value="${today()}">`)}</div>
  ${a?`<label class="check"><input type="checkbox" id="aInactive" ${a.active===false?'checked':''}> Inactive (hide from new transactions)</label>`:''}
  ${used?`<div class="muted" style="font-size:13px">This account has transactions, so its type can't change. You can rename it or mark it inactive.</div>`:''}`,saveFoot(!!a&&!used));
  const ty=$('#aType',f),de=$('#aDet',f),ob=$('[data-ob]',f);
  const fillDet=()=>{de.innerHTML=(DETAILS[ty.value]||[]).map(([k,v])=>`<option value="${k}" ${(a?.detail||'')===k?'selected':''}>${v}</option>`).join('');ob.hidden=!!a||!(ty.value==='Asset'||ty.value==='Liability');$('[data-cf]',f).style.display=['Asset','Liability','Equity'].includes(ty.value)&&de.value!=='bank'?'contents':'none'};
  const curSync=()=>{const c=$('[data-acur]',f);if(c)c.style.display=de.value==='bank'||de.value==='card'?'contents':'none'};
  de.addEventListener('change',()=>{$('[data-cf]',f).style.display=['Asset','Liability','Equity'].includes(ty.value)&&de.value!=='bank'?'contents':'none';curSync()});ty.addEventListener('change',curSync);setTimeout(curSync,0);
  ty.onchange=fillDet;fillDet();
  if(!a&&typeof wireLibSuggest==='function')wireLibSuggest(f,fillDet);
  // A new bank or credit card account from Banking: the type, detail, a name and the next free code filled in.
  if(!a&&preset){ty.value=preset.type;fillDet();de.value=preset.detail;de.dispatchEvent(new Event('change'));$('#aName',f).value=preset.name||'';if(preset.code)$('#aCode',f).value=preset.code;setTimeout(()=>$('#aName',f).select(),40)}
  // GIFI code: the list for this account type, what the code means, and a suggestion from the name.
  const gi=$('#aGifi',f),gh=$('[data-gifihint]',f);let gTouched=!!a?.gifi;
  const gifiHint=()=>{const t=ty.value,v=gi.value.trim(),sug=TallyGIFI.suggest({name:$('#aName',f).value,type:t,detail:de.value});
    if(!a&&!gTouched&&sug!==v){gi.value=sug;return gifiHint()}
    const bad=TallyGIFI.problem(v,t,I18N.lang);
    gh.className='hint'+(bad?' neg':'');
    gh.innerHTML=bad?esc(bad):v?esc(gifiName(v)||T('Not in Sumlora’s list of GIFI codes. Check it against CRA’s current list.')):sug?`${esc(T('Suggested:'))} <button type="button" class="link" data-gifiuse="${sug}">${sug}</button> ${esc(gifiName(sug))}`:esc(T('Optional. The code this account goes under on the T2 return (Schedules 100 and 125).'));
    const u=$('[data-gifiuse]',gh);if(u)u.onclick=()=>{gi.value=u.dataset.gifiuse;gTouched=true;gifiHint()}};
  const gifiList=()=>{$('#aGifiList',f).innerHTML=TallyGIFI.forType(ty.value).map(x=>`<option value="${x.code}">${esc(isFr()?x.fr:x.en)}</option>`).join('')};
  gi.oninput=()=>{gTouched=true;gifiHint()};$('#aName',f).addEventListener('input',gifiHint);
  ty.addEventListener('change',()=>{gifiList();gifiHint()});de.addEventListener('change',gifiHint);gifiList();gifiHint();
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this account?',`${a.name} has no transactions and will be removed.`))return;await del('accounts',a.id);closeModal();toast('Account deleted');if(S.view==='register')go('accounts')};
  f.onsubmit=async e=>{e.preventDefault();f.err('');const name=$('#aName',f).value.trim();if(!name)return f.err('Give the account a name.');
    const gifi=gi.value.trim(),gBad=TallyGIFI.problem(gifi,ty.value,I18N.lang);if(gBad)return f.err(gBad);
    const code=$('#aCode',f).value.trim();if(code&&S.accounts.some(x=>x.code===code&&x.id!==a?.id))return f.err(`Code ${code} is already used.`);
    const id=a?.id||uid();const data={...(a?strip(a):{}),type:ty.value,detail:de.value,code,name,desc:$('#aDesc',f).value.trim(),cwMap:$('#aMap',f).value.trim(),gifi,cf:['Asset','Liability','Equity'].includes(ty.value)?$('#aCf',f).value:'',active:a?!$('#aInactive',f).checked:true,...($('#aCur',f)&&(de.value==='bank'||de.value==='card')?{currency:$('#aCur',f).value}:{})};
    const writes=[{op:'set',collection:'accounts',id,data}];
    const amt=r2($('#aOb',f)?.value);if(!a&&amt&&data.currency)return f.err('For an account in another currency, record the opening balance as a deposit or transfer, with its exchange rate.');if(!a&&amt){const obA=needAcct('ob','Opening balance equity');if(!obA)return;const pos=amt>0;writes.push({op:'set',collection:'entries',id:uid(),data:{type:'journal',date:$('#aObD',f).value||today(),ref:'',memo:'Opening balance',lines:[{account:id,debit:pos===debitNormal(data.type)?Math.abs(amt):0,credit:pos===debitNormal(data.type)?0:Math.abs(amt)},{account:obA.id,debit:pos===debitNormal(data.type)?0:Math.abs(amt),credit:pos===debitNormal(data.type)?Math.abs(amt):0}],created:Date.now()}})}
    if(!await batch(writes))return;
    closeModal();toast('Account saved')};
}

function contactForm(c,kind){
  const k=c?.kind||kind||'customer';
  const refs=c?S.docs.some(d=>d.contactId===c.id)||S.entries.some(e=>e.contactId===c.id):false;
  const f=openModal(c?c.name:`New ${k}`,`<div class="fields">${fld('cName','Name',`<input type="text" id="cName" value="${esc(c?.name||'')}" required>`,true)}${fld('cKind','Type',`<select id="cKind"><option value="customer" ${k==='customer'?'selected':''}>Customer</option><option value="vendor" ${k==='vendor'?'selected':''}>Vendor</option></select>`)}${fld('cTax','Default sales tax',`<select id="cTax"><option value="">Same as the company (${esc(S.company.taxName||'Tax')})</option>${TAX_CODES.filter(t=>t[0]!=='std').map(([k])=>`<option value="${k}" ${c?.taxCode===k?'selected':''}>${esc(taxCodeLabel(k))}</option>`).join('')}</select><span class="hint">For a customer outside Canada, such as in the US, choose Zero-rated export.</span>`)}${typeof mcOn==='function'&&(mcOn()||c?.currency)?fld('cCur','Currency',`<select id="cCur" ${c&&S.docs.some(d=>d.contactId===c.id)?'disabled':''}>${curOptions(c?.currency||'')}</select>${c&&S.docs.some(d=>d.contactId===c.id)?`<span class="hint">${T('Fixed once they have invoices or bills.')}</span>`:''}`):''}${fld('cEmail','Email',`<input type="email" id="cEmail" value="${esc(c?.email||'')}">`)}${fld('cPhone','Phone',`<input type="tel" id="cPhone" value="${esc(c?.phone||'')}">`)}${fld('cAddr','Address',`<textarea id="cAddr">${esc(c?.address||'')}</textarea>`,true)}${fld('cNotes','Notes',`<textarea id="cNotes">${esc(c?.notes||'')}</textarea>`,true)}</div>${refs?'<div class="muted" style="font-size:13px">This contact appears on transactions, so it can\'t be deleted.</div>':''}`,saveFoot(!!c&&!refs));
  const db=$('[data-del]',f);if(db)db.onclick=async()=>{if(!await confirmBox('Delete this contact?',`${c.name} will be removed.`))return;await del('contacts',c.id);closeModal();toast('Contact deleted')};
  f.onsubmit=async e=>{e.preventDefault();const name=$('#cName',f).value.trim();if(!name)return f.err('Enter a name.');
    const id=c?.id||uid();if(await put('contacts',id,{...(c?strip(c):{created:Date.now()}),name,kind:$('#cKind',f).value,email:$('#cEmail',f).value.trim(),phone:$('#cPhone',f).value.trim(),address:$('#cAddr',f).value.trim(),notes:$('#cNotes',f).value.trim(),taxCode:$('#cTax',f).value,...($('#cCur',f)?{currency:$('#cCur',f).value}:{})})){closeModal();toast('Saved')}};
}

/* ---------- chrome ---------- */
$('#nav').onclick=e=>{const b=e.target.closest('button');if(b)go(b.dataset.view)};
$('#newBtn').onclick=e=>{e.stopPropagation();const m=$('#newMenu');m.hidden=!m.hidden;$('#newBtn').setAttribute('aria-expanded',String(!m.hidden));if(!m.hidden)m.querySelector('button').focus()};
$('#newMenu').onclick=e=>{const b=e.target.closest('[data-new]');if(b)openNew(b.dataset.new)};
document.addEventListener('click',e=>{if(!e.target.closest('.newwrap')){$('#newMenu').hidden=true;$('#newBtn').setAttribute('aria-expanded','false')}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!$('#newMenu').hidden){$('#newMenu').hidden=true;$('#newBtn').focus()}});

/* ---------- classes (Settings → Classes): one per transaction, to see the P&L by branch, department or line of business ----------
   A company can call them classes, locations, departments or divisions; the words below follow that choice. */
const CLASS_WORDS={
  class:{one:'Class',many:'Classes',none:'No class',all:'All classes',add:'Add class',by:'By class',slug:'class'},
  location:{one:'Location',many:'Locations',none:'No location',all:'All locations',add:'Add location',by:'By location',slug:'location'},
  department:{one:'Department',many:'Departments',none:'No department',all:'All departments',add:'Add department',by:'By department',slug:'department'},
  division:{one:'Division',many:'Divisions',none:'No division',all:'All divisions',add:'Add division',by:'By division',slug:'division'},
};
/** The words for this company's classes, translated (slug stays English: it's for file names). */
function clsWords(){const w=CLASS_WORDS[S.company.classLabel]||CLASS_WORDS.class;return Object.fromEntries(Object.entries(w).map(([k,v])=>[k,k==='slug'?v:T(v)]))}
const clsName=id=>((S.company.classes||[]).find(c=>c.id===id)||{}).name||'';
/** Pick list of the company's classes ('' when it has none). `bare` leaves out the field label (for table cells). */
function classSelect(id,val,attrs=''){
  const cs=(S.company.classes||[]).filter(c=>c.active!==false||c.id===val);
  if(!cs.length)return '';
  return `<select id="${id}" ${attrs}><option value="">${esc(clsWords().none)}</option>${cs.map(c=>`<option value="${esc(c.id)}" ${c.id===val?'selected':''} translate="no">${esc(c.name)}</option>`).join('')}</select>`;
}
function classField(id,val){const s=classSelect(id,val);return s?fld(id,esc(clsWords().one),s):''}
const classOf=(f,id)=>{const s=$('#'+id,f);return s&&s.value?{cls:s.value}:{}};
/* Classes on each line (company setting classPerLine), like QuickBooks Online: one bill or invoice split across classes.
   The forms show a class column on their lines; the class at the top fills every line. The column also shows on a
   transaction that already has line classes, so saving it with the setting off keeps them. */
const clsPerLine=src=>(S.company.classes||[]).length>0&&(!!S.company.classPerLine||((src&&src.lines)||[]).some(l=>l&&l.cls!=null));
function classOpts(val){const cs=(S.company.classes||[]).filter(c=>c.active!==false||c.id===val);return `<option value="">${esc(clsWords().none)}</option>${cs.map(c=>`<option value="${esc(c.id)}" ${c.id===val?'selected':''} translate="no">${esc(c.name)}</option>`).join('')}`}
const clsCol=()=>({key:'cls',label:clsWords().one,type:'sel',options:classOpts});
/** Lines for the editor, each with its class (else the transaction's class, as it posted before). */
const withLineCls=(lines,top)=>lines.map(l=>({...l,cls:l.cls!=null?l.cls:top||''}));
/** Picking a class at the top of a form sets it on every line. */
function wireLineCls(f,topId){const top=$('#'+topId,f);if(top)top.addEventListener('change',()=>{$$('[data-le] [data-k=cls]',f).forEach(s=>s.value=top.value)})}
const topCls=(f,id)=>($('#'+id,f)||{}).value||'';
function classesPanel(){
  if(!ME||ME.role==='client')return '';
  const cs=S.company.classes||[],ro=ME.readOnly||!perm('accounting','edit'),w=clsWords(),lab=S.company.classLabel||'class';
  // Making classes is in Thrive; classes already made can still be used, renamed and reported on.
  const canMake=feat('classes');
  if(!canMake&&!cs.length)return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>${esc(w.many)}</h3><div class="pad muted" style="font-size:13px"><span>${esc(T('Sort income and expenses by branch, location, department or line of business, and see the profit and loss for each one.'))}</span> ${inPlanPill('classes')}</div></div>`;
  const lineUse=(r,id)=>(r.lines||[]).some(l=>l&&l.cls===id);
  const used=id=>S.entries.some(e=>e.cls===id||lineUse(e,id))||S.docs.some(d=>d.cls===id||lineUse(d,id))||S.rules.some(r=>r.cls===id);
  return `<div class="panel" style="max-width:640px;margin-top:16px"><h3>${esc(w.many)}</h3><div class="pad" style="display:flex;flex-direction:column;gap:10px">
    <div class="muted" style="font-size:13px">${esc(T('Sort income and expenses by branch, location, department or line of business. Pick one on an invoice, bill, sales receipt, expense, deposit, journal entry or bank line, then see the profit and loss for each one side by side in Reports.'))}</div>
    ${ro||(!canMake&&!S.company.classPerLine)?'':`<label class="check" style="align-items:flex-start"><input type="checkbox" id="clsPerLine" ${S.company.classPerLine?'checked':''}> <span><b>${esc(T('Track classes on each line'))}</b><br><span class="muted" style="font-size:12.5px">${esc(T('Pick a class on each line of an invoice, bill, sales receipt, credit, expense, deposit or journal entry, so one bill can be split, for example between two stores. The class at the top fills in every line.'))}</span></span></label>`}
    ${ro?'':`<div class="fields">${fld('clsLabel','Call them',`<select id="clsLabel">${Object.entries(CLASS_WORDS).map(([k,v])=>`<option value="${k}" ${lab===k?'selected':''}>${esc(T(v.many))}</option>`).join('')}</select><span class="hint">${esc(T('The name used on forms and reports, for example Locations for a business with two stores.'))}</span>`)}</div>`}
    ${cs.length?`<div class="tbl-wrap"><table><tbody>${cs.map(c=>`<tr><td><span translate="no">${esc(c.name)}</span>${c.active===false?' <span class="pill quiet">Inactive</span>':''}</td><td class="n" style="white-space:nowrap">${ro?'':`<button class="btn sm ghost" data-clsren="${esc(c.id)}">Rename</button><button class="btn sm ghost" data-clsact="${esc(c.id)}">${c.active===false?'Turn on':'Turn off'}</button>${used(c.id)?'':`<button class="btn sm ghost" data-clsdel="${esc(c.id)}">Remove</button>`}`}</td></tr>`).join('')}</tbody></table></div>`:`<div class="muted">${esc(T('None yet.'))}</div>`}
    ${!ro&&!canMake?`<div class="muted" style="font-size:12.5px"><span>${esc(T('These classes stay usable. Adding more needs the Thrive plan.'))}</span> ${inPlanPill('classes')}</div>`:''}
    ${ro||!canMake?'':`<form id="clsAdd" style="display:flex;gap:8px"><input type="text" id="clsName" maxlength="60" placeholder="${esc(T('e.g. Ottawa office'))}" aria-label="${esc(w.add)}" style="flex:1"><button class="btn" type="submit">${esc(w.add)}</button></form>`}
  </div></div>`;
}
function bindClasses(m){
  const saveCls=async(list,msg)=>{if(await putCompany({...strip(S.company),classes:list}))toast(msg)};
  const pl=$('#clsPerLine',m);if(pl)pl.onchange=async()=>{if(await putCompany({...strip(S.company),classPerLine:pl.checked}))toast('Saved')};
  const lb=$('#clsLabel',m);if(lb)lb.onchange=async()=>{if(await putCompany({...strip(S.company),classLabel:lb.value}))toast('Saved')};
  const add=$('#clsAdd',m);if(add)add.onsubmit=async e=>{e.preventDefault();const n=$('#clsName',add).value.trim();if(!n)return;if((S.company.classes||[]).some(c=>c.name.toLowerCase()===n.toLowerCase()))return toast(T('There’s already one with that name.'),true);await saveCls([...(S.company.classes||[]),{id:uid(),name:n,active:true}],`${n} added`)};
  if(m._clsBound)return;m._clsBound=true;
  m.addEventListener('click',async e=>{if(S.view!=='settings')return;const b=e.target.closest('[data-clsren],[data-clsact],[data-clsdel]');if(!b)return;e.stopPropagation();const cs=S.company.classes||[];
    if(b.dataset.clsren){const c=cs.find(x=>x.id===b.dataset.clsren);const n=prompt(T('New name for the class'),c.name);if(!n||!n.trim())return;await saveCls(cs.map(x=>x.id===c.id?{...x,name:n.trim()}:x),'Class renamed')}
    else if(b.dataset.clsact){await saveCls(cs.map(x=>x.id===b.dataset.clsact?{...x,active:x.active===false}:x),'Saved')}
    else if(b.dataset.clsdel){await saveCls(cs.filter(x=>x.id!==b.dataset.clsdel),'Class removed')}},{capture:true});
}


