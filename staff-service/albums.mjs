// Private staff access and R2 album intake.
const dec=new TextDecoder(),enc=new TextEncoder();
const decode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const safeJSON=s=>JSON.parse(dec.decode(decode(s)));
export async function verifiedStaff(req,env){
 try{
 const t=req.headers.get('Cf-Access-Jwt-Assertion');if(!t||t.length>16000||!env.ACCESS_AUD||!env.ACCESS_ISSUER)return null;
 const p=t.split('.');if(p.length!==3)return null;
 const h=safeJSON(p[0]),c=safeJSON(p[1]);const now=Math.floor(Date.now()/1000);
 if(h.alg!=='RS256'||c.iss!==env.ACCESS_ISSUER||!Array.isArray(c.aud)||!c.aud.includes(env.ACCESS_AUD)||!Number.isFinite(c.exp)||c.exp<=now||c.nbf>now||typeof c.email!=='string')return null;
 const response=await fetch(env.ACCESS_ISSUER+'/cdn-cgi/access/certs');if(!response.ok)return null;
 const jwk=(await response.json()).keys?.find(k=>k.kid===h.kid&&k.kty==='RSA');if(!jwk)return null;
 const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,decode(p[2]),enc.encode(p[0]+'.'+p[1])))return null;
 const email=c.email.toLowerCase(),staff=JSON.parse(env.STAFF_ROSTER||'{}');
 if(!Object.hasOwn(staff,email))return null;
 return {email,name:staff[email]};
 }catch{return null;}
}
const reply=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const field=(d,k,max,optional=false)=>{let s=typeof d[k]==='string'?d[k].trim():'';if((!s&&!optional)||s.length>max||/[\x00-\x08\x0b-\x1f\x7f]/.test(s))throw Error('Invalid '+k);return s;};
const uuid=/^[0-9a-f-]{36}$/;
async function own(env,id,email){return env.DB.prepare('SELECT * FROM staff_albums WHERE id=? AND staff_email=?').bind(id,email).first();}
export async function albums(req,env,staff,url){
 if(!env.ALBUMS)return reply({error:'Photo storage not configured'},503);
 if(req.method==='GET'&&url.pathname==='/api/albums'){
 const {results}=await env.DB.prepare("SELECT a.id,a.title,a.sport,a.event_date,a.status,(SELECT count(*) FROM album_photos p WHERE p.album_id=a.id AND p.status='stored') AS photo_count FROM staff_albums a WHERE staff_email=? ORDER BY created_at DESC LIMIT 100").bind(staff.email).all();return reply({albums:results});
 }
 if(req.method==='POST'&&url.pathname==='/api/albums'){
 if(req.headers.get('Content-Type')!=='application/json')return reply({error:'JSON required'},415);
 let d;try{const raw=await req.text();if(raw.length>8000)throw Error('Too large');d=JSON.parse(raw);const date=field(d,'event_date',10);if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||date>new Date().toISOString().slice(0,10))throw Error('Use a valid event date, not a future date');
 const id=crypto.randomUUID(),title=field(d,'title',180),sport=field(d,'sport',60),venue=field(d,'venue',160),notes=field(d,'notes',2000,true),photographer=staff.name;
 if(d.authorized!==true)throw Error('Confirm publication rights');
 const count=await env.DB.prepare('SELECT count(*) n FROM staff_albums WHERE staff_email=? AND created_at>?').bind(staff.email,Date.now()-86400000).first();if(count.n>=5)return reply({error:'Daily album limit reached'},429);
 const result=await env.DB.prepare('INSERT OR IGNORE INTO staff_albums(id,staff_email,photographer,title,sport,event_date,venue,notes,created_at) VALUES(?,?,?,?,?,?,?,?,?)').bind(id,staff.email,photographer,title,sport,date,venue,notes,Date.now()).run();if(result.meta.changes!==1)return reply({error:'Album already exists; resume it below'},409);return reply({id},201);
 }catch(e){return reply({error:String(e.message).slice(0,180)},400);}
 }
 const parts=url.pathname.split('/');const id=parts[3];if(parts[2]!=='albums'||!uuid.test(id||''))return reply({error:'Not found'},404);
 const a=await own(env,id,staff.email);if(!a)return reply({error:'Not found'},404);
 if(req.method==='POST'&&parts[4]==='photo'&&parts.length===5){
 if(a.status!=='uploading')return reply({error:'Album already submitted'},409);
 const type=req.headers.get('Content-Type'),n=Number(req.headers.get('Content-Length'));
 if(!['image/jpeg','image/png','image/webp'].includes(type)||!Number.isSafeInteger(n)||n<16||n>10*1024*1024)return reply({error:'Use JPG, PNG or WebP photos up to 10 MB'},400);
 const body=await req.arrayBuffer(),bytes=new Uint8Array(body);
 const magic=type==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255:type==='image/png'?bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71:dec.decode(bytes.slice(0,4))==='RIFF'&&dec.decode(bytes.slice(8,12))==='WEBP';
 if(!magic||body.byteLength!==n)return reply({error:'Invalid image data'},400);
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',body)),x=>x.toString(16).padStart(2,'0')).join('');
 const key='private/'+id+'/'+hash;const photo=crypto.randomUUID();
 const result=await env.DB.prepare("INSERT OR IGNORE INTO album_photos(id,album_id,object_key,content_type,size,status,created_at) SELECT ?,?,?,?,?, 'uploading',? WHERE (SELECT status FROM staff_albums WHERE id=?)='uploading' AND (SELECT count(*) FROM album_photos WHERE album_id=?)<150").bind(photo,id,key,type,n,Date.now(),id,id).run();
 if(result.meta.changes!==1){const prev=await env.DB.prepare("SELECT status FROM album_photos WHERE object_key=?").bind(key).first();return prev?.status==='stored'?reply({duplicate:true}):reply({error:'Album full or photo upload already in progress'},409);}
 try{await env.ALBUMS.put(key,body,{httpMetadata:{contentType:type}});await env.DB.prepare("UPDATE album_photos SET status='stored' WHERE id=?").bind(photo).run();return reply({id:photo},201);}catch{await env.DB.prepare("DELETE FROM album_photos WHERE id=? AND status='uploading'").bind(photo).run();return reply({error:'Upload failed; try again'},503);}
 }
 if(req.method==='POST'&&parts[4]==='submit'&&parts.length===5){
 const r=await env.DB.prepare("UPDATE staff_albums SET status='awaiting_editorial' WHERE id=? AND staff_email=? AND status='uploading' AND EXISTS(SELECT 1 FROM album_photos WHERE album_id=? AND status='stored') AND NOT EXISTS(SELECT 1 FROM album_photos WHERE album_id=? AND status!='stored')").bind(id,staff.email,id,id).run();return r.meta.changes===1?reply({status:'awaiting_editorial'}):reply({error:'Upload at least one photo and finish all uploads first'},409);
 }
 return reply({error:'Not found'},404);
}
