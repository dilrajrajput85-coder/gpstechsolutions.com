const app = document.querySelector('#app');
const API = '/api';
const state = { token: localStorage.getItem('erp_token'), user: JSON.parse(localStorage.getItem('erp_user') || 'null'), page:'dashboard', cache:{} };

function toast(message, error=false) {
  const el = document.querySelector('#toast');
  el.textContent = message;
  el.style.background = error ? '#c83e4d' : '#172033';
  el.classList.add('toast-show');
  setTimeout(() => el.classList.remove('toast-show'), 2600);
}
async function api(path, options={}) {
  const headers = {'Content-Type':'application/json', ...(options.headers||{})};
  if (state.token) headers.Authorization = `Bearer ${state.token}`;
  const res = await fetch(API+path,{...options,headers});
  let data;
  try { data = await res.json(); } catch { data = {}; }
  if (res.status === 401) { logout(); throw new Error('Session expired'); }
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}
function money(value) { return new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2}).format(Number(value||0)); }
function date(value) { return value ? new Date(value+'T00:00:00').toLocaleDateString('en-IN') : '-'; }
function esc(value) { const d=document.createElement('div'); d.textContent=value ?? ''; return d.innerHTML; }
function badge(value) { return `<span class="status ${esc(String(value||'').toLowerCase().replace(/\s+/g,'-'))}">${esc(value||'-')}</span>`; }
function logout() { localStorage.removeItem('erp_token'); localStorage.removeItem('erp_user'); state.token=null; state.user=null; render(); }

function renderLogin() {
  app.innerHTML = `<main class="login-screen"><form class="login-card" id="loginForm">
    <div class="brand-mark">GPS</div><h1>GPS Tech Solutions</h1><p>Transport ERP management portal</p>
    <div class="field"><label>Username</label><input name="username" autocomplete="username" required></div>
    <div class="field"><label>Password</label><input name="password" type="password" autocomplete="current-password" required></div>
    <button class="primary" style="width:100%;margin-top:8px">Sign in</button>
  </form></main>`;
  document.querySelector('#loginForm').onsubmit = async e => {
    e.preventDefault();
    try {
      const fd = new FormData(e.currentTarget);
      const result = await api('/auth/login',{method:'POST',body:JSON.stringify({username:fd.get('username'),password:fd.get('password')})});
      state.token=result.token; state.user=result.user;
      localStorage.setItem('erp_token',result.token); localStorage.setItem('erp_user',JSON.stringify(result.user));
      render();
    } catch(err) { toast(err.message,true); }
  };
}

const labels={dashboard:'Dashboard',lrs:'LR Register',trips:'Trips',invoices:'Invoices',parties:'Parties',vehicles:'Vehicles',ledger:'Ledger',reports:'Reports',audit:'Audit Trail'};
function shell(content,title) {
  const nav=Object.keys(labels).filter(k=>k!=='audit'||state.user.role==='admin'||state.user.role==='manager').map(k=>`<button class="${state.page===k?'active':''}" data-page="${k}" title="${labels[k]}"><b>${k==='dashboard'?'⌂':k==='lrs'?'LR':k==='trips'?'↝':k==='invoices'?'₹':k==='parties'?'P':k==='vehicles'?'V':k==='ledger'?'L':k==='reports'?'R':'✓'}</b> <span>${labels[k]}</span></button>`).join('');
  app.innerHTML=`<div class="shell"><aside class="sidebar"><div class="sidebar-brand"><div class="brand-mark" style="width:38px;height:38px;font-size:15px">GPS</div><span>GPS ERP</span></div><nav class="nav">${nav}<button class="logout" data-action="logout"><b>↪</b> <span>Logout</span></button></nav></aside>
  <main class="main"><header class="topbar"><h1>${title}</h1><div class="topbar-user">${esc(state.user.name)} · ${esc(state.user.role)}</div></header><section class="content">${content}</section></main></div>`;
  document.querySelectorAll('[data-page]').forEach(el=>el.onclick=()=>{state.page=el.dataset.page;render();});
  document.querySelector('[data-action="logout"]').onclick=logout;
}
function modal(title,body,footer='') {
  app.insertAdjacentHTML('beforeend',`<div class="modal-backdrop" id="modal"><div class="modal"><div class="modal-head"><strong>${title}</strong><button class="ghost" id="closeModal">Close</button></div><div class="modal-body">${body}</div>${footer?`<div class="modal-actions">${footer}</div>`:''}</div></div>`);
  document.querySelector('#closeModal').onclick=()=>document.querySelector('#modal')?.remove();
  document.querySelector('#modal').onclick=e=>{if(e.target.id==='modal')e.currentTarget.remove()};
}
function table(headers,rows) {
  return `<div class="table-wrap"><table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${rows || ''}</tbody></table></div>`;
}

async function dashboard() {
  const data=await api('/dashboard');
  return shell(`<div class="stats">
    <div class="stat"><small>Total LR</small><strong>${data.counts.lr}</strong></div>
    <div class="stat"><small>Active Trips</small><strong>${data.counts.trip}</strong></div>
    <div class="stat"><small>Invoiced</small><strong>${money(data.counts.invoice)}</strong></div>
    <div class="stat"><small>Net Ledger Balance</small><strong>${money(data.counts.payable)}</strong></div>
  </div><div class="panel"><div class="panel-head"><h2>Recent LR</h2><button class="primary" id="quickLR">New LR</button></div>${table(['LR','Date','Route','Status','Freight'],data.recent.map(r=>`<tr><td><b>${esc(r.lr_number)}</b></td><td>${date(r.lr_date)}</td><td>${esc(r.from_place)} → ${esc(r.to_place)}</td><td>${badge(r.status)}</td><td>${money(r.freight)}</td></tr>`).join(''))}</div>`,'Dashboard');
  setTimeout(()=>document.querySelector('#quickLR')?.addEventListener('click',()=>lrForm()),0);
}

async function lrs() {
  const [rows,parties,vehicles]=await Promise.all([api('/lrs'),api('/parties'),api('/vehicles')]);
  state.cache.parties=parties;state.cache.vehicles=vehicles;
  const content=`<div class="panel"><div class="panel-head"><h2>LR Register</h2><div class="toolbar"><input class="search" id="lrSearch" placeholder="Search LR or route"><button class="primary" id="newLR">New LR</button></div></div>${table(['LR','Date','Route','Consignor','Consignee','Vehicle','POD','Status','Freight'],rows.map(r=>`<tr><td><b>${esc(r.lr_number)}</b></td><td>${date(r.lr_date)}</td><td>${esc(r.from_place)} → ${esc(r.to_place)}</td><td>${esc(r.consignor_name||'-')}</td><td>${esc(r.consignee_name||'-')}</td><td>${esc(r.registration||'-')}</td><td>${badge(r.pod_status)}</td><td>${badge(r.status)}</td><td>${money(r.freight)}</td></tr>`).join(''))}</div>`;
  shell(content,'LR Register');
  document.querySelector('#newLR').onclick=lrForm;
  document.querySelector('#lrSearch').oninput=e=>{const q=e.target.value.toLowerCase();document.querySelectorAll('tbody tr').forEach(tr=>tr.hidden=!tr.textContent.toLowerCase().includes(q));};
}
function lrForm() {
  const parties=state.cache.parties||[];
  const vehicles=state.cache.vehicles||[];
  const partyOptions=parties.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('');
  const vehicleOptions=vehicles.map(v=>`<option value="${v.id}">${esc(v.registration)}</option>`).join('');
  modal('Create LR',`<form id="lrForm"><div class="form-grid">
    <div class="field"><label>LR Date</label><input name="lr_date" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
    <div class="field"><label>LR Number <small>(auto if blank)</small></label><input name="lr_number"></div>
    <div class="field"><label>Consignor</label><select name="consignor_id"><option value="">Select</option>${partyOptions}</select></div>
    <div class="field"><label>Consignee</label><select name="consignee_id"><option value="">Select</option>${partyOptions}</select></div>
    <div class="field"><label>From</label><input name="from_place" required></div><div class="field"><label>To</label><input name="to_place" required></div>
    <div class="field"><label>Vehicle</label><select name="vehicle_id"><option value="">Unassigned</option>${vehicleOptions}</select></div>
    <div class="field"><label>E-Way Bill</label><input name="eway_bill"></div>
    <div class="field span-2"><label>Goods Description</label><input name="goods_description" required></div>
    <div class="field"><label>Packages</label><input name="packages" type="number" min="0"></div><div class="field"><label>Actual Weight</label><input name="actual_weight" type="number" step="0.001"></div>
    <div class="field"><label>Charged Weight</label><input name="charged_weight" type="number" step="0.001"></div><div class="field"><label>Freight</label><input name="freight" type="number" step="0.01" required></div>
    <div class="field"><label>Advance</label><input name="advance" type="number" step="0.01"></div><div class="field"><label>GST %</label><input name="gst_percent" type="number" step="0.01"></div>
  </div></form>`,'<button class="primary" id="saveLR">Save LR</button>');
  document.querySelector('#saveLR').onclick=async()=>{
    const fd=new FormData(document.querySelector('#lrForm'));const b=Object.fromEntries(fd.entries());
    for(const k of ['consignor_id','consignee_id','vehicle_id','packages','actual_weight','charged_weight','freight','advance','gst_percent']) if(b[k]==='') delete b[k];
    try{await api('/lrs',{method:'POST',body:JSON.stringify(b)});document.querySelector('#modal').remove();toast('LR created');lrs();}catch(e){toast(e.message,true)}
  };
}

async function parties() {
  const rows=await api('/parties');
  shell(`<div class="panel"><div class="panel-head"><h2>Party Master</h2><button class="primary" id="newParty">Add Party</button></div>${table(['Code','Name','GSTIN','Phone','Type','Credit Limit','Status'],rows.map(r=>`<tr><td>${esc(r.code)}</td><td><b>${esc(r.name)}</b></td><td>${esc(r.gstin||'-')}</td><td>${esc(r.phone||'-')}</td><td>${esc(r.party_type)}</td><td>${money(r.credit_limit)}</td><td>${badge(r.active?'active':'inactive')}</td></tr>`).join(''))}</div>`,'Parties');
  document.querySelector('#newParty').onclick=()=>modal('Add Party',`<form id="partyForm" class="form-grid">
    <div class="field"><label>Code</label><input name="code"></div><div class="field"><label>Name</label><input name="name" required></div>
    <div class="field"><label>GSTIN</label><input name="gstin" maxlength="15"></div><div class="field"><label>Phone</label><input name="phone"></div>
    <div class="field"><label>Email</label><input name="email" type="email"></div><div class="field"><label>State</label><input name="state"></div>
    <div class="field"><label>Party Type</label><select name="party_type"><option>both</option><option>customer</option><option>vendor</option></select></div>
    <div class="field"><label>Credit Limit</label><input name="credit_limit" type="number" step="0.01"></div>
    <div class="field span-2"><label>Address</label><textarea name="address" rows="3"></textarea></div>
  </form>`,'<button class="primary" id="saveParty">Save Party</button>');
  document.querySelector('#saveParty').onclick=async()=>{const fd=new FormData(document.querySelector('#partyForm'));try{await api('/parties',{method:'POST',body:JSON.stringify(Object.fromEntries(fd.entries()))});document.querySelector('#modal').remove();toast('Party saved');parties();}catch(e){toast(e.message,true)}};
}

async function vehicles() {
  const rows=await api('/vehicles');const parties=await api('/parties');
  shell(`<div class="panel"><div class="panel-head"><h2>Vehicle Master</h2><button class="primary" id="newVehicle">Add Vehicle</button></div>${table(['Registration','Type','Capacity','Owner','Fitness','Insurance','Permit','Status'],rows.map(r=>`<tr><td><b>${esc(r.registration)}</b></td><td>${esc(r.vehicle_type||'-')}</td><td>${esc(r.capacity||'-')}</td><td>${esc(r.owner_name||'-')}</td><td>${date(r.fitness_expiry)}</td><td>${date(r.insurance_expiry)}</td><td>${date(r.permit_expiry)}</td><td>${badge(r.active?'active':'inactive')}</td></tr>`).join(''))}</div>`,'Vehicles');
  document.querySelector('#newVehicle').onclick=()=>modal('Add Vehicle',`<form id="vehicleForm" class="form-grid">
    <div class="field"><label>Registration</label><input name="registration" required></div><div class="field"><label>Vehicle Type</label><select name="vehicle_type"><option>Truck</option><option>Trailer</option><option>Container</option><option>Pickup</option></select></div>
    <div class="field"><label>Capacity (Ton)</label><input name="capacity" type="number" step="0.01"></div><div class="field"><label>Owner</label><select name="owner_party_id"><option value="">Select</option>${parties.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div>
    <div class="field"><label>Fitness Expiry</label><input name="fitness_expiry" type="date"></div><div class="field"><label>Insurance Expiry</label><input name="insurance_expiry" type="date"></div>
    <div class="field"><label>Permit Expiry</label><input name="permit_expiry" type="date"></div><div class="field"><label>PUC Expiry</label><input name="puc_expiry" type="date"></div>
  </form>`,'<button class="primary" id="saveVehicle">Save Vehicle</button>');
  document.querySelector('#saveVehicle').onclick=async()=>{const fd=new FormData(document.querySelector('#vehicleForm'));try{await api('/vehicles',{method:'POST',body:JSON.stringify(Object.fromEntries(fd.entries()))});document.querySelector('#modal').remove();toast('Vehicle saved');vehicles();}catch(e){toast(e.message,true)}};
}

async function trips() {
  const [rows,vehicles,lrs]=await Promise.all([api('/trips'),api('/vehicles'),api('/lrs')]);
  shell(`<div class="panel"><div class="panel-head"><h2>Trip Register</h2><button class="primary" id="newTrip">Create Trip</button></div>${table(['Trip','Date','Vehicle','Driver','Route/KM','Expenses','Status'],rows.map(r=>`<tr><td><b>${esc(r.trip_number)}</b></td><td>${date(r.trip_date)}</td><td>${esc(r.registration)}</td><td>${esc(r.driver_name||'-')}</td><td>${r.opening_km||'-'} - ${r.closing_km||'-'}</td><td>${money(Number(r.diesel)+Number(r.toll)+Number(r.other_expense))}</td><td>${badge(r.status)}</td></tr>`).join(''))}</div>`,'Trips');
  document.querySelector('#newTrip').onclick=()=>modal('Create Trip',`<form id="tripForm" class="form-grid">
    <div class="field"><label>Trip Date</label><input name="trip_date" type="date" value="${new Date().toISOString().slice(0,10)}"></div><div class="field"><label>Trip Number</label><input name="trip_number"></div>
    <div class="field"><label>Vehicle</label><select name="vehicle_id" required><option value="">Select</option>${vehicles.map(v=>`<option value="${v.id}">${esc(v.registration)}</option>`).join('')}</select></div><div class="field"><label>Status</label><select name="status"><option>scheduled</option><option>in_transit</option><option>completed</option></select></div>
    <div class="field"><label>Driver Name</label><input name="driver_name"></div><div class="field"><label>Driver Phone</label><input name="driver_phone"></div>
    <div class="field"><label>Opening KM</label><input name="opening_km" type="number"></div><div class="field"><label>Closing KM</label><input name="closing_km" type="number"></div>
    <div class="field"><label>Diesel</label><input name="diesel" type="number" step="0.01"></div><div class="field"><label>Toll</label><input name="toll" type="number" step="0.01"></div>
    <div class="field"><label>Other Expense</label><input name="other_expense" type="number" step="0.01"></div><div class="field"><label>LRs</label><select name="lr_ids" multiple style="height:78px">${lrs.filter(r=>r.status!=='cancelled').map(r=>`<option value="${r.id}">${esc(r.lr_number)} - ${esc(r.from_place)} to ${esc(r.to_place)}</option>`).join('')}</select></div>
  </form>`,'<button class="primary" id="saveTrip">Save Trip</button>');
  document.querySelector('#saveTrip').onclick=async()=>{const fd=new FormData(document.querySelector('#tripForm'));const b=Object.fromEntries(fd.entries());b.lr_ids=[...document.querySelector('[name="lr_ids"]').selectedOptions].map(o=>Number(o.value));try{await api('/trips',{method:'POST',body:JSON.stringify(b)});document.querySelector('#modal').remove();toast('Trip saved');trips();}catch(e){toast(e.message,true)}};
}

async function invoices() {
  const [rows,parties,lrs]=await Promise.all([api('/invoices'),api('/parties'),api('/lrs')]);
  shell(`<div class="panel"><div class="panel-head"><h2>Sales Invoices</h2><button class="primary" id="newInvoice">Create Invoice</button></div>${table(['Invoice','Date','Party','Subtotal','GST','Grand Total','Status'],rows.map(r=>`<tr><td><b>${esc(r.invoice_number)}</b></td><td>${date(r.invoice_date)}</td><td>${esc(r.party_name)}</td><td>${money(r.subtotal)}</td><td>${money(r.gst_amount)}</td><td><b>${money(r.grand_total)}</b></td><td>${badge(r.status)}</td></tr>`).join(''))}</div>`,'Invoices');
  document.querySelector('#newInvoice').onclick=()=>modal('Create Invoice',`<form id="invoiceForm" class="form-grid">
    <div class="field"><label>Invoice Date</label><input name="invoice_date" type="date" value="${new Date().toISOString().slice(0,10)}"></div><div class="field"><label>Invoice Number</label><input name="invoice_number"></div>
    <div class="field"><label>Party</label><select name="party_id" required><option value="">Select</option>${parties.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div><div class="field"><label>GST %</label><input name="gst_percent" type="number" step="0.01" value="5"></div>
    <div class="field span-2"><label>LRs to bill</label><select name="lr_ids" multiple style="height:150px" required>${lrs.filter(r=>r.status!=='cancelled').map(r=>`<option value="${r.id}">${esc(r.lr_number)} — ${esc(r.from_place)} to ${esc(r.to_place)} — ${money(r.freight)}</option>`).join('')}</select></div>
  </form>`,'<button class="primary" id="saveInvoice">Generate Invoice</button>');
  document.querySelector('#saveInvoice').onclick=async()=>{const fd=new FormData(document.querySelector('#invoiceForm'));const b=Object.fromEntries(fd.entries());b.lr_ids=[...document.querySelector('[name="lr_ids"]').selectedOptions].map(o=>Number(o.value));try{await api('/invoices',{method:'POST',body:JSON.stringify(b)});document.querySelector('#modal').remove();toast('Invoice generated');invoices();}catch(e){toast(e.message,true)}};
}

async function ledger() {
  const [rows,parties]=await Promise.all([api('/ledger'),api('/parties')]);
  shell(`<div class="panel"><div class="panel-head"><h2>Party Ledger</h2><button class="primary" id="newPayment">Record Payment</button></div>${table(['Date','Party','Voucher','Debit','Credit','Narration'],rows.map(r=>`<tr><td>${date(r.entry_date)}</td><td>${esc(r.party_name)}</td><td>${esc(r.voucher_type)} ${esc(r.voucher_number||'')}</td><td>${money(r.debit)}</td><td>${money(r.credit)}</td><td>${esc(r.narration||'-')}</td></tr>`).join(''))}</div>`,'Ledger');
  document.querySelector('#newPayment').onclick=()=>modal('Record Payment',`<form id="paymentForm" class="form-grid">
    <div class="field"><label>Party</label><select name="party_id" required><option value="">Select</option>${parties.map(p=>`<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select></div><div class="field"><label>Payment Date</label><input name="payment_date" type="date" value="${new Date().toISOString().slice(0,10)}"></div>
    <div class="field"><label>Amount</label><input name="amount" type="number" step="0.01" required></div><div class="field"><label>Mode</label><select name="mode"><option>bank</option><option>cash</option><option>UPI</option><option>cheque</option></select></div>
    <div class="field"><label>Reference</label><input name="reference"></div><div class="field"><label>Narration</label><input name="narration"></div>
  </form>`,'<button class="primary" id="savePayment">Save Payment</button>');
  document.querySelector('#savePayment').onclick=async()=>{const fd=new FormData(document.querySelector('#paymentForm'));try{await api('/payments',{method:'POST',body:JSON.stringify(Object.fromEntries(fd.entries()))});document.querySelector('#modal').remove();toast('Payment saved');ledger();}catch(e){toast(e.message,true)}};
}

async function reports() {
  const [outstanding,gst]=await Promise.all([api('/reports/outstanding'),api('/reports/gst')]);
  shell(`<div class="stats"><div class="stat"><small>Outstanding Parties</small><strong>${outstanding.length}</strong></div><div class="stat"><small>Total Outstanding</small><strong>${money(outstanding.reduce((s,r)=>s+r.outstanding,0))}</strong></div><div class="stat"><small>GST Taxable</small><strong>${money(gst.reduce((s,r)=>s+r.subtotal,0))}</strong></div><div class="stat"><small>GST Output</small><strong>${money(gst.reduce((s,r)=>s+r.gst_amount,0))}</strong></div></div>
  <div class="panel"><div class="panel-head"><h2>Outstanding Aging</h2><button class="ghost" onclick="window.print()">Print</button></div>${table(['Party','GSTIN','Outstanding'],outstanding.map(r=>`<tr><td>${esc(r.name)}</td><td>${esc(r.gstin||'-')}</td><td><b>${money(r.outstanding)}</b></td>`).join(''))}</div>
  <div class="panel" style="margin-top:14px"><div class="panel-head"><h2>GST Sales Register</h2></div>${table(['Date','Invoice','Taxable','GST %','GST','Total'],gst.map(r=>`<tr><td>${date(r.invoice_date)}</td><td>${esc(r.invoice_number)}</td><td>${money(r.subtotal)}</td><td>${r.gst_percent}%</td><td>${money(r.gst_amount)}</td><td>${money(r.grand_total)}</td></tr>`).join(''))}</div>`,'Reports');
}

async function audit() {
  const rows=await api('/audit');
  shell(`<div class="panel"><div class="panel-head"><h2>Audit Trail</h2></div>${table(['Time','User','Action','Entity','ID','Details'],rows.map(r=>`<tr><td>${esc(r.created_at)}</td><td>${esc(r.username||'system')}</td><td>${badge(r.action)}</td><td>${esc(r.entity)}</td><td>${esc(r.entity_id||'-')}</td><td style="white-space:normal">${esc(r.details||'-')}</td></tr>`).join(''))}</div>`,'Audit Trail');
}

async function render() {
  if(!state.token){renderLogin();return;}
  try {
    if(state.page==='dashboard') await dashboard();
    else if(state.page==='lrs') await lrs();
    else if(state.page==='trips') await trips();
    else if(state.page==='invoices') await invoices();
    else if(state.page==='parties') await parties();
    else if(state.page==='vehicles') await vehicles();
    else if(state.page==='ledger') await ledger();
    else if(state.page==='reports') await reports();
    else if(state.page==='audit') await audit();
  } catch(e) { toast(e.message,true); }
}
render();
