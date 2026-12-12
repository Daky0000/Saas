import { normalizeFormat, normalizePlatform, zonedTime, validTimeZone, type SocialPlatform } from './socialFormats.ts';

export const CAMPAIGN_MAX_POSTS = 10000;
export const CAMPAIGN_BATCH_SIZE = 12;
export interface CampaignSpec {
  name:string; brief:string; days:number; posts_per_day:number; per_platform:boolean;
  platforms:SocialPlatform[]; formats:string[]; assets:string[]; timezone:string; start_date:string;
  media_mode:'economy'|'quality'; as_draft:boolean; tone:string; total:number; objective:string;
}
export function normalizeCampaign(input:any, now=new Date()):CampaignSpec {
  const days=Number(input?.days ?? input?.duration_days ?? 30),perDay=Number(input?.posts_per_day ?? input?.per_day ?? 1);
  if(!Number.isInteger(days)||days<1||days>90) throw new Error('Campaign duration must be 1–90 days');
  if(!Number.isInteger(perDay)||perDay<1||perDay>240) throw new Error('Choose 1–240 posts per day');
  const platforms=[...new Set((Array.isArray(input?.platforms)?input.platforms:[]).map(normalizePlatform).filter(Boolean))] as SocialPlatform[];
  if(!platforms.length) throw new Error('Select at least one campaign platform');
  const perPlatform=input?.per_platform===true;
  const total=input?.total_posts===undefined ? days*perDay*(perPlatform?platforms.length:1) : Number(input.total_posts);
  if(!Number.isSafeInteger(total)||total<1) throw new Error('Campaign post count must be a positive integer');
  if(total>CAMPAIGN_MAX_POSTS) throw new Error(`This campaign contains ${total} posts. Split it into campaigns of at most ${CAMPAIGN_MAX_POSTS} posts.`);
  if(input?.timezone)try {new Intl.DateTimeFormat('en',{timeZone:String(input.timezone)}).format();}catch {throw new Error('Choose a valid IANA timezone');}
  const timezone=validTimeZone(input?.timezone);
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const value=(name:string)=>Number(parts.find(p=>p.type===name)?.value);
  const tomorrow=new Date(Date.UTC(value('year'),value('month')-1,value('day')+1));
  const start=String(input?.start_date || tomorrow.toISOString().slice(0,10));
  if(!/^\d{4}-\d{2}-\d{2}$/.test(start)||!Number.isFinite(Date.parse(start))||new Date(start+'T00:00:00Z').toISOString().slice(0,10)!==start) throw new Error('Choose a valid campaign start date');
  if(start<`${value('year')}-${String(value('month')).padStart(2,'0')}-${String(value('day')).padStart(2,'0')}`) throw new Error('Campaign start date cannot be in the past');
  const brief=String(input?.brief || '').trim().slice(0,6000);
  if(brief.length<10) throw new Error('Describe the campaign goal, offer, and audience');
  return {name:String(input?.name || 'Campaign').trim().slice(0,120),brief,days,posts_per_day:perDay,per_platform:perPlatform,platforms,
    formats:(Array.isArray(input?.formats)?input.formats:[]).map(String).slice(0,12),assets:(Array.isArray(input?.assets)?input.assets:[]).map(String).slice(0,4),
    media_mode:input?.media_mode==='quality'?'quality':'economy',timezone,start_date:start,as_draft:input?.as_draft!==false,tone:String(input?.tone || '').slice(0,200),total,
    objective:String(input?.objective || 'qualified leads and sales').slice(0,200)};
}
export function campaignSlots(spec:CampaignSpec, from=0, count=CAMPAIGN_BATCH_SIZE) {
  const slots=[];
  for(let index=from;index<Math.min(spec.total,from+count);index++) {
    const day=Math.floor(index*spec.days/spec.total),first=Math.ceil(day*spec.total/spec.days);
    const daily=Math.ceil((day+1)*spec.total/spec.days)-first;
    const inDay=index-first,pIndex=inDay%spec.platforms.length;
    const platform=spec.platforms[pIndex],occurrence=Math.floor(inDay/spec.platforms.length);
    const n=Math.floor((daily-1-pIndex)/spec.platforms.length)+1;
    const minute=8*60+Math.floor(occurrence*14*60/n);
    const date=new Date(spec.start_date+'T00:00:00Z');date.setUTCDate(date.getUTCDate()+day);
    const at=zonedTime(date.getUTCFullYear(),date.getUTCMonth()+1,date.getUTCDate(),Math.floor(minute/60),minute%60,spec.timezone);
    const format=normalizeFormat(platform,spec.formats.length?spec.formats[index%spec.formats.length]:undefined,
      ['practical education','customer objection','product demonstration','behind the scenes','offer and call to action'][index%5]);
    const phase=day<spec.days*.25?'awareness':day<spec.days*.5?'trust':day<spec.days*.75?'consideration':'conversion';
    slots.push({index,day:day+1,platform,format,scheduled_at:at.toISOString(),as_draft:spec.as_draft,assets:spec.assets,
      topic:`${spec.brief} | day ${day+1}, ${phase}, distinct angle ${index+1}`,pillar:phase,slides:format==='carousel'?5:0});
  }
  return slots;
}
