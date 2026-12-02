import { verifiedStaff, albums } from './albums.mjs';
// Private credential desk. Deploy only with a D1 binding and provisioned staff credentials.
import { page } from './page.mjs';
import { normalizeRequest, dueAt, canFollowUp, composeRequest, composeFollowup } from './rules.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const bytes=new TextEncoder();
const b64=(s)=>{let raw='';for(const c of bytes.encode(s))raw+=String.fromCharCode(c);return btoa(raw).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const digest=async(s)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const safeEq=(a,b)=>{if(typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;};
const emailOk=s=>typeof s==='string'&&/^[a-z0-9.!#$%&'*+/=?^_{}|~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(s)&&s.length<=254;
const header=(m,k)=>(m.payload?.headers||[]).find(h=>h.name.toLowerCase()===k.toLowerCase())?.value||'';
const addr=s=>String(s).match(/<([^<>]+)>/)?.[1]?.toLowerCase()||String(s).trim().toLowerCase();
const oneLine=s=>String(s).replace(/[\r\n]/g,' ').slice(0,240);
const standard64=s=>{const v=s.replace(/-/g,'+').replace(/_/g,'/');return v+'='.repeat((4-v.length%4)%4);};
const subject=s=>'=?UTF-8?B?'+standard64(b64(oneLine(s)))+'?=';
async function auth(req,env){
 const email=(req.headers.get('X-Staff-Email')||'').trim().toLowerCase();
 const token=(req.headers.get('Authorization')||'').replace(/^Bearer /,'');
 if(!emailOk(email)||token.length<32||token.length>256)return null;
 const staff=JSON.parse(env.STAFF_ACCOUNTS||'{}');
 if(!Object.hasOwn(staff,email)||!safeEq(await digest(token),staff[email].hash))return null;
 return {email,name:staff[email].name};
}
async function gmailToken(env){
 const res=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id:env.GMAIL_CLIENT_ID,client_secret:env.GMAIL_CLIENT_SECRET,refresh_token:env.GMAIL_REFRESH_TOKEN,grant_type:'refresh_token'})});
 if(!res.ok)throw Error('Gmail authentication failed');
 return (await res.json()).access_token;
}
async function gmail(token,path,body){
 const res=await fetch('https://gmail.googleapis.com/gmail/v1/users/me/'+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});
 if(!res.ok)throw Error('Gmail HTTP '+res.status);
 return res.json();
}
async function send(token,env,to,title,body,threadId,replyTo,attachment){
 if(!emailOk(to)||!emailOk(env.GMAIL_SENDER))throw Error('Invalid email');
 const headers=['From: '+env.GMAIL_SENDER,'To: '+to,'Subject: '+subject(title),'MIME-Version: 1.0'];
 if(replyTo&&/^<[^<>\r\n]+>$/.test(replyTo))headers.push('In-Reply-To: '+replyTo,'References: '+replyTo);
 let payload;
 if(attachment){
  const boundary='scs-'+crypto.randomUUID();
  headers.push('Content-Type: multipart/mixed; boundary="'+boundary+'"');
  payload=['--'+boundary,'Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: 8bit','',body,'--'+boundary,'Content-Type: application/octet-stream; name="credential-response.eml"','Content-Disposition: attachment; filename="credential-response.eml"','Content-Transfer-Encoding: base64','',standard64(attachment).replace(/.{76}/g,'$&\r\n'),'--'+boundary+'--'].join('\r\n');
 }else{headers.push('Content-Type: text/plain; charset=UTF-8','Content-Transfer-Encoding: 8bit');payload=body;}
 return gmail(token,'messages/send',{raw:b64(headers.join('\r\n')+'\r\n\r\n'+payload),...(threadId?{threadId}:{})});
}
const run=(env,sql,...args)=>env.DB.prepare(sql).bind(...args).run();
async function processQueue(env){
 if(env.ENABLE_MAIL!=='true'||!env.GMAIL_REFRESH_TOKEN)return;
 const token=await gmailToken(env);
 const now=Date.now();
 const {results}=await env.DB.prepare("SELECT * FROM media_requests WHERE status IN ('queued','sent') AND event_date>=? ORDER BY CASE WHEN status='queued' THEN 0 ELSE 1 END, COALESCE(next_at,created_at) LIMIT 25").bind(new Date(now).toISOString().slice(0,10)).all();
 for(const r of results){
  try{
   if(r.status==='queued'){
    if(!emailOk(r.recipient))continue;
    const lock=await run(env,"UPDATE media_requests SET status='sending' WHERE id=? AND status='queued'",r.id);
    if(lock.meta.changes!==1)continue;
    const msg=composeRequest(r);
    const sent=await send(token,env,r.recipient,msg.subject,msg.body);
    const meta=await gmail(token,'messages/'+encodeURIComponent(sent.id)+'?format=metadata');
    await run(env,"UPDATE media_requests SET status='sent',thread_id=?,message_id=?,sent_at=?,next_at=? WHERE id=?",sent.threadId,header(meta,'Message-ID'),now,dueAt(now),r.id);
    continue;
   }
   if(!r.thread_id)continue;
   const thread=await gmail(token,'threads/'+encodeURIComponent(r.thread_id)+'?format=metadata');
   const reply=(thread.messages||[]).find(m=>Number(m.internalDate)>=r.sent_at&&addr(header(m,'From'))!==env.GMAIL_SENDER.toLowerCase()&&!m.labelIds?.includes('SENT'));
   if(reply){
    const lock=await run(env,"UPDATE media_requests SET status='reply_received',reply_id=? WHERE id=? AND status='sent'",reply.id,r.id);
    if(lock.meta.changes!==1)continue;
    // Only forward the exact inbound reply to the authenticated requesting photographer.
    // Unexpected sender/automated reply is held for manual review, never followed up automatically.
    if(addr(header(reply,'From'))!==r.recipient.toLowerCase()||header(reply,'Auto-Submitted')&&header(reply,'Auto-Submitted').toLowerCase()!=='no')continue;
    const raw=await gmail(token,'messages/'+encodeURIComponent(reply.id)+'?format=raw');
    await send(token,env,r.staff_email,'Media credential response: '+r.school+' vs '+r.opponent,'A response arrived from the credential contact. The original email is attached. Please read the response for approval status and any instructions.',null,null,raw.raw);
    await run(env,"UPDATE media_requests SET status='response_forwarded' WHERE id=?",r.id);
    continue;
   }
   if(!canFollowUp(r,now))continue;
   const lock=await run(env,"UPDATE media_requests SET status='sending_followup' WHERE id=? AND status='sent' AND followups=?",r.id,r.followups);
   if(lock.meta.changes!==1)continue;
   const msg=composeFollowup(r);
   await send(token,env,r.recipient,msg.subject,msg.body,r.thread_id,r.message_id);
   await run(env,"UPDATE media_requests SET status='sent',followups=followups+1,next_at=? WHERE id=?",dueAt(now),r.id);
  }catch(e){await run(env,"UPDATE media_requests SET status='review_required',error=? WHERE id=?",String(e.message).slice(0,200),r.id);}
 }
}
export default {
 async fetch(req,env){
  const url=new URL(req.url);
  if(req.method==='GET'&&url.pathname==='/'){if(!await verifiedStaff(req,env))return json({error:'Staff sign-in required'},401);return new Response(page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});}
  if(!url.pathname.startsWith('/api/'))return json({error:'Not found'},404);
  try{
   if(!env.DB)return json({error:'Service not configured'},503);
   const staff=await verifiedStaff(req,env);
   if(!staff)return json({error:'Staff sign-in required'},401);
   if(req.method==='POST'&&req.headers.get('Origin')!==url.origin)return json({error:'Invalid request origin'},403);
   if(url.pathname==='/api/me')return json({name:staff.name,email:staff.email});
   if(url.pathname.startsWith('/api/albums'))return albums(req,env,staff,url);
   if(req.method==='GET'&&url.pathname==='/api/requests'){
    const {results}=await env.DB.prepare('SELECT id,school,opponent,sport,event_date,coverage,status,followups,created_at FROM media_requests WHERE staff_email=? ORDER BY created_at DESC LIMIT 100').bind(staff.email).all();
    return json({requests:results,mailEnabled:env.ENABLE_MAIL==='true'||env.RELAY_ENABLED==='true'});
   }
   if(req.method==='POST'&&url.pathname==='/api/requests'){
    if(req.headers.get('Content-Type')!=='application/json')return json({error:'JSON required'},415);
    const raw=await req.text();if(raw.length>4000)return json({error:'Request too large'},413);
    let d;try{d=normalizeRequest(JSON.parse(raw));}catch(e){return json({error:e.message},400);}
    const contacts=JSON.parse(env.VERIFIED_CONTACTS||'{}');
    const recipient=Object.hasOwn(contacts,d.school.toLowerCase())?contacts[d.school.toLowerCase()]:null;
    const id=crypto.randomUUID(),now=Date.now();
    const count=await env.DB.prepare('SELECT count(*) AS total FROM media_requests WHERE staff_email=? AND created_at>?').bind(staff.email,now-86400000).first();
    if(count.total>=5)return json({error:'Daily request limit reached'},429);
    const result=await run(env,'INSERT OR IGNORE INTO media_requests(id,staff_email,staff_name,school,opponent,sport,event_date,coverage,recipient,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',id,staff.email,staff.name,d.school,d.opponent,d.sport,d.event_date,d.coverage,emailOk(recipient)?recipient:null,emailOk(recipient)?'queued':'needs_contact',now);
    if(result.meta.changes!==1)return json({error:'Request already exists'},409);
    return json({id,status:emailOk(recipient)?'queued':'needs_contact',mailEnabled:env.ENABLE_MAIL==='true'||env.RELAY_ENABLED==='true'},201);
   }
   return json({error:'Not found'},404);
  }catch{return json({error:'Service temporarily unavailable'},503);}
 },
 async scheduled(event,env,ctx){ctx.waitUntil(processQueue(env));}
};
