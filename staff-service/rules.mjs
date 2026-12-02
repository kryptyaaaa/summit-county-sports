const field=(x,k,max)=>{const s=typeof x[k]==='string'?x[k].trim().replace(/\s+/g,' '):'';if(!s||s.length>max||/[\x00-\x1f\x7f]/.test(s))throw Error('Invalid '+k);return s;};
export function normalizeRequest(x,now=Date.now()){
 if(!x||typeof x!=='object')throw Error('Invalid request');
 const d={school:field(x,'school',100),opponent:field(x,'opponent',100),sport:field(x,'sport',60),event_date:field(x,'event_date',10),coverage:field(x,'coverage',40)};
 if(!/^\d{4}-\d{2}-\d{2}$/.test(d.event_date))throw Error('Invalid event date');
 const ms=Date.parse(d.event_date+'T00:00:00Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==d.event_date||ms<Date.parse(new Date(now).toISOString().slice(0,10))||ms>now+366*86400000)throw Error('Event date must be upcoming');
 if(!['Photography','Videography','Photography and videography'].includes(d.coverage))throw Error('Invalid coverage');
 return d;
}
export const dueAt=now=>now+48*3600000;
export const canFollowUp=(r,now)=>r.status==='sent'&&r.followups<2&&r.next_at!=null&&now>=r.next_at&&now<Date.parse(r.event_date+'T00:00:00Z');
const title=r=>'Media credential request | '+r.school+' vs '+r.opponent+' | '+r.event_date;
export const composeRequest=r=>({subject:title(r),body:'Hello,\n\nI am reaching out on behalf of Summit County Sports to request media credentials for '+r.staff_name+' to cover '+r.school+' vs '+r.opponent+' ('+r.sport+') on '+r.event_date+'. Our requested coverage is '+r.coverage.toLowerCase()+'.\n\nPlease let us know whether credentials are available and if there are any application requirements or arrival instructions.\n\nThank you for your time,\nSummit County Sports\nhttps://summitcountysports.com/'});
export const composeFollowup=r=>({subject:title(r),body:'Hello,\n\nI wanted to follow up on our media credential request for '+r.staff_name+' for '+r.school+' vs '+r.opponent+' on '+r.event_date+'. Please let us know if any additional information is needed.\n\nThank you,\nSummit County Sports\nhttps://summitcountysports.com/'});
