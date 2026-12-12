import { ArrowLeft, ArrowRight, Check, Compass, Loader2, Plus } from 'lucide-react';
import { startTour } from '../components/tour/tourCore';
import { useEffect, useRef, useState } from 'react';
import { API_BASE_URL } from '../utils/apiBase';

async function request(path: string, body?: unknown) {
  const response = await fetch(`${API_BASE_URL}/api/ai/campaigns${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: `Bearer ${localStorage.getItem('auth_token') || ''}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Campaign request failed');
  return data;
}
const platforms = ['instagram', 'facebook', 'linkedin', 'x', 'threads', 'tiktok', 'youtube', 'pinterest'];
export default function CampaignStudio() {
  const quoteRef=useRef<HTMLDivElement>(null);
  const [revealQuote,setRevealQuote]=useState(false);
  const [step,setStep]=useState(0);
  const [loading,setLoading]=useState(true);
  const [cancelPrompt,setCancelPrompt]=useState(false);
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [selected, setSelected] = useState(new URLSearchParams(location.search).get('campaign') || '');
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  const [loadError,setLoadError]=useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [form, setForm] = useState({ name: '', brief: '', days: 30, posts_per_day: 1, per_platform: false,
    platforms: ['instagram'], formats: '', assets: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, start_date: '' });
  async function refresh() {
    const list = await request(''); setCampaigns(list.campaigns);
    if (selected) setDetail(await request(`/${encodeURIComponent(selected)}`));
  }
  useEffect(() => {
    let active = true;
    const load = async () => { try {
      const list = await request(''); if (active) setCampaigns(list.campaigns);
      if (active) setLoadError('');
      if (selected) { const data = await request(`/${encodeURIComponent(selected)}`); if (active) setDetail(data); }
    } catch (e) { if (active) setLoadError((e as Error).message); } };
    setDetail(null); setConfirmed(false);setCancelPrompt(false);setLoading(true); void load().finally(()=>setLoading(false));
    const timer = setInterval(() => {if(!document.hidden)void load();}, 5000);
    return () => { active = false; clearInterval(timer); };
  }, [selected]);
  useEffect(()=>{if(revealQuote && detail?.campaign?.id===selected){quoteRef.current?.focus({preventScroll:true});quoteRef.current?.scrollIntoView({block:'start',behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});setRevealQuote(false);}},[revealQuote,detail,selected]);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    if(step<2){setStep(step+1);return;}
    setBusy(true); setError('');
    try {
      const result = await request('', { ...form, formats: form.formats.split(',').map(s => s.trim()).filter(Boolean),
        assets: form.assets.split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean), start_date: form.start_date || undefined, as_draft: true });
      setSelected(result.campaign.id);setRevealQuote(true); await refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function operate(operation: string) {
    setBusy(true); setError('');
    try { await request(`/${encodeURIComponent(selected)}/${operation}`, { confirm: confirmed }); setConfirmed(false); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const total = form.days * form.posts_per_day * (form.per_platform ? form.platforms.length : 1);
  const campaign = detail?.campaign;
  const field = 'mt-1.5 w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm text-ink focus:border-blue focus:outline-none focus:ring-2 focus:ring-blue/15';
  const formatChoices=[['text','Written posts'],['single_image','Images'],['carousel','Carousels'],['reel','Short videos'],['story','Stories']];
  return <div className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-7 sm:py-8">
    <header className="flex flex-wrap items-start justify-between gap-4"><div className="max-w-xl"><p className="mb-2 text-xs font-medium text-blue">Content planning</p><h1 className="text-3xl font-semibold tracking-tight text-ink">Campaigns</h1><p className="mt-2 text-sm leading-relaxed text-muted">Turn one goal into a plan of posts. Review the cost first, then create drafts at your own pace.</p></div><button type="button" onClick={()=>startTour('campaign-studio')} className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-line bg-white px-4 text-sm text-ink"><Compass size={15} /> Show me how</button></header>
    {(error || loadError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error || loadError}</p>}
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
      <form onSubmit={create} className="overflow-hidden rounded-2xl border border-line bg-white">
        <div className="border-b border-line p-5 sm:p-6"><h2 className="text-lg font-semibold text-ink">New campaign</h2><ol data-tour="campaign-steps" aria-label="Campaign setup steps" className="mt-5 flex gap-2">{['Brief','Posting plan','Review'].map((label,index)=><li key={label} className="flex-1"><button type="button" disabled={index>step} onClick={()=>setStep(index)} aria-current={step===index?'step':undefined} className={`flex w-full items-center gap-2 border-b-2 pb-3 text-left text-xs font-medium ${step===index?'border-blue text-blue':index<step?'border-blue/30 text-ink':'border-line text-faint'}`}><span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${step===index?'bg-blue text-white':'bg-soft'}`}>{index<step?<Check size={12}/>:index+1}</span>{label}</button></li>)}</ol></div>
        <div className="space-y-5 p-5 sm:p-6">
        {step===0 && <div data-tour="campaign-brief" className="space-y-5">
          <div><h3 className="font-medium text-ink">What do you want this campaign to achieve?</h3><p className="mt-1 text-sm leading-relaxed text-muted">Your AI uses this brief alongside your saved company facts and preferences.</p></div>
          <label className="block text-sm font-medium text-ink">Name <span className="font-normal text-muted">(optional)</span><input className={field} placeholder="e.g. January product launch" value={form.name} onChange={e=>setForm({...form,name:e.target.value})} maxLength={120}/></label>
          <label className="block text-sm font-medium text-ink">Goal, offer, audience, and company facts<textarea required minLength={10} maxLength={6000} rows={6} className={field} placeholder="e.g. Introduce our refill service to returning customers in Accra. Explain how it works, answer common questions, and invite customers to book." value={form.brief} onChange={e=>setForm({...form,brief:e.target.value})}/></label>
          <p className="text-xs leading-relaxed text-muted">Include real details and an offer you can deliver. Need to update your business information? <a href="/memory" className="font-medium text-blue underline underline-offset-2">Open brand & memory</a>.</p>
        </div>}
        {step===1 && <div className="space-y-5">
          <div><h3 className="font-medium text-ink">How often do you want to post?</h3><p className="mt-1 text-sm text-muted">Choose a starting point. You can change every setting below.</p></div>
          <div className="flex flex-wrap gap-2">{[{label:'Try one week',days:7,posts:1},{label:'30-day plan',days:30,posts:1},{label:'High-volume plan',days:30,posts:12}].map(preset=><button type="button" key={preset.label} aria-pressed={form.days===preset.days && form.posts_per_day===preset.posts} onClick={()=>setForm({...form,days:preset.days,posts_per_day:preset.posts})} className={`min-h-10 rounded-lg border px-3 text-xs font-medium ${form.days===preset.days && form.posts_per_day===preset.posts?'border-blue bg-pale text-blue':'border-line text-muted'}`}>{preset.label}</button>)}</div>
          <div className="grid grid-cols-2 gap-4"><label className="text-sm font-medium text-ink">Days<input required type="number" min={1} max={90} className={field} value={form.days} onChange={e=>setForm({...form,days:Number(e.target.value)})}/></label><label className="text-sm font-medium text-ink">Posts per day<input required type="number" min={1} max={240} className={field} value={form.posts_per_day} onChange={e=>setForm({...form,posts_per_day:Number(e.target.value)})}/></label></div>
          <fieldset><legend className="text-sm font-medium text-ink">Where will these posts go?</legend><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">{platforms.map(platform=><label key={platform} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm capitalize ${form.platforms.includes(platform)?'border-blue/40 bg-pale text-ink':'border-line text-muted'}`}><input type="checkbox" checked={form.platforms.includes(platform)} onChange={e=>setForm({...form,platforms:e.target.checked?[...form.platforms,platform]:form.platforms.filter(p=>p!==platform)})}/>{platform}</label>)}</div></fieldset>
          <label className="flex items-start gap-2 rounded-xl bg-soft p-3 text-sm text-ink"><input type="checkbox" className="mt-1" checked={form.per_platform} onChange={e=>setForm({...form,per_platform:e.target.checked})}/><span>This many posts on each platform per day<span className="mt-1 block text-xs leading-relaxed text-muted">{form.per_platform?'Each selected channel gets its own daily total.':'Off: the daily total is shared across your selected channels.'}</span></span></label>
          <fieldset><legend className="text-sm font-medium text-ink">Post types <span className="font-normal text-muted">(optional)</span></legend><p className="mt-1 text-xs text-muted">Leave these empty for a mix suited to each channel. Selected types are adapted to the channel’s supported formats.</p><div className="mt-2 flex flex-wrap gap-2">{formatChoices.map(([value,label])=><label key={value} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-xs text-ink"><input type="checkbox" checked={form.formats.split(',').includes(value)} onChange={e=>{const formats=form.formats.split(',').filter(Boolean);setForm({...form,formats:(e.target.checked?[...formats,value]:formats.filter(f=>f!==value)).join(',')});}}/>{label}</label>)}</div></fieldset>
          <details className="rounded-xl border border-line p-4"><summary className="cursor-pointer text-sm font-medium text-ink">Advanced settings</summary><div className="mt-4 space-y-4">
            <label className="block text-sm text-ink">Saved characters or products, separated by commas<input className={field} placeholder="@presenter, @product" value={form.assets} onChange={e=>setForm({...form,assets:e.target.value})}/><span className="mt-1 block text-xs text-muted">Use names saved under Memory → Images.</span></label>
            <label className="block text-sm text-ink">Start date<input type="date" className={field} value={form.start_date} onChange={e=>setForm({...form,start_date:e.target.value})}/><span className="mt-1 block text-xs text-muted">Leave empty to start the plan tomorrow.</span></label>
            <label className="block text-sm text-ink">Timezone<input required className={field} value={form.timezone} onChange={e=>setForm({...form,timezone:e.target.value})}/></label>
          </div></details>
        </div>}
        {step===2 && <div className="space-y-5"><div><h3 className="font-medium text-ink">Does this plan look right?</h3><p className="mt-1 text-sm text-muted">Nothing is generated or charged when you request an estimate.</p></div><dl className="divide-y divide-line text-sm">{[['Campaign',form.name || 'Campaign'],['Goal',form.brief],['Duration',`${form.days} days`],['Daily posts',`${form.posts_per_day}${form.per_platform?' per channel':' shared across channels'}`],['Channels',form.platforms.join(', ')],['Post types',form.formats?form.formats.split(',').map(value=>formatChoices.find(([key])=>key===value)?.[1] || value).join(', '):'A mix suited to each channel'],['Total posts',total.toLocaleString()]].map(([label,value])=><div key={label} className="py-3"><dt className="text-xs text-muted">{label}</dt><dd className="mt-1 break-words leading-relaxed text-ink">{value}</dd></div>)}</dl><p className="rounded-xl bg-pale p-4 text-sm leading-relaxed text-ink">Next, review the credit estimate and approve generation. Your posts stay as drafts until you choose to schedule them.</p></div>}
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">{step>0?<button type="button" onClick={()=>setStep(step-1)} className="inline-flex min-h-11 items-center gap-2 px-2 text-sm text-muted"><ArrowLeft size={15}/>Back</button>:<span className="text-xs text-muted">Step 1 of 3</span>}<button disabled={busy || (step>0 && (!form.platforms.length || total>10000))} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue px-4 py-2.5 text-sm font-medium text-white disabled:opacity-50">{busy?<><Loader2 size={15} className="animate-spin"/>Preparing estimate…</>:step===2?'Review credit estimate':<>Continue<ArrowRight size={15}/></>}</button></footer>
        </div>
      </form>
      <section data-tour="campaign-work" className="space-y-4">
        <div data-tour="campaign-summary" className="rounded-2xl bg-soft p-5"><p className="text-xs font-medium text-muted">Your plan at a glance</p><p aria-live="polite" className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-ink">{total.toLocaleString()} <span className="text-base font-normal text-muted">posts</span></p><p className="mt-2 text-sm leading-relaxed text-muted">{form.days} days · {form.posts_per_day} per day{form.per_platform?` on each of ${form.platforms.length} channels`:' across selected channels'}. Drafts are created in small batches so work can resume safely.</p>{total>10000 && <p role="alert" className="mt-2 text-sm text-red-700">Split this into campaigns of at most 10,000 posts.</p>}</div>
        <h2 className="text-base font-semibold text-ink">Your campaigns</h2>
        {loading && <p role="status" className="animate-pulse rounded-xl bg-soft p-5 text-sm text-muted">Loading campaigns…</p>}
        {!loading && !campaigns.length && <div className="rounded-2xl border border-dashed border-line p-6"><Plus size={20} className="mb-3 text-blue"/><h3 className="font-medium text-ink">Your first campaign starts here</h3><p className="mt-2 text-sm leading-relaxed text-muted">Complete the brief to see an estimate. Your campaigns and progress will appear here.</p></div>}
        <label className="block text-sm text-muted">Choose a saved campaign<select className={field} value={selected} onChange={e => setSelected(e.target.value)}><option value="">Select campaign</option>{campaigns.map(c => <option key={c.id} value={c.id}>{c.spec.name} — {c.status}</option>)}</select></label>
        {campaign && <div ref={quoteRef} tabIndex={-1} role="region" aria-label="Campaign estimate and progress" className="space-y-4 scroll-mt-6 rounded-xl border border-line bg-white p-5 focus:outline-none focus:ring-2 focus:ring-blue/30">
          <h2 className="text-lg font-semibold">{campaign.spec.name}</h2>
          <p>{campaign.status} · {campaign.completed_posts ?? campaign.cursor} / {campaign.total} posts completed</p>
          <progress className="w-full" max={campaign.total} value={campaign.completed_posts ?? campaign.cursor} />
          <p className="text-sm">Estimated: {campaign.estimated_credits.toLocaleString()} credits. Used: {campaign.credits_used.toLocaleString()} credits. Media costs depend on format and quality.</p>
          <p className="text-sm">{campaign.spec.start_date} · {campaign.spec.timezone} · {campaign.spec.platforms.join(', ')}</p>
          {campaign.last_error && <p role="alert" className="text-sm text-red-700">{campaign.last_error}</p>}
          {['quoted', 'paused'].includes(campaign.status) && <>{!campaign.approved_at && <label className="block text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I approve generation and estimated credit spending. Publishing requires separate review.</label>}{campaign.approved_at && <p className="rounded-lg bg-soft p-3 text-sm text-ink">Spending approval saved. Resume uses the same campaign approval; completed steps are kept.</p>}<button disabled={busy || (!confirmed && !campaign.approved_at)} className="rounded-lg bg-indigo-600 px-4 py-2 text-white disabled:opacity-50" onClick={() => void operate(campaign.status === 'quoted' ? 'start' : 'resume')}>{campaign.status === 'quoted' ? 'Create drafts' : 'Resume remaining posts'}</button></>}
          {['queued', 'running'].includes(campaign.status) && <button disabled={busy} className="rounded-lg border px-4 py-2" onClick={() => void operate('pause')}>Pause after current batch</button>}
          {!['completed', 'cancelled'].includes(campaign.status) && <button disabled={busy} className="ml-2 rounded-lg border px-4 py-2 text-red-700" onClick={() => setCancelPrompt(true)}>Cancel remaining batches</button>}
          {cancelPrompt && <div role="alert" className="space-y-3 rounded-xl border border-red-200 bg-red-50 p-4"><p className="text-sm text-red-800">Cancel the remaining posts? Existing drafts stay saved. This campaign cannot resume after cancellation.</p><div className="flex flex-wrap gap-3"><button disabled={busy} onClick={()=>{setCancelPrompt(false);void operate('cancel');}} className="rounded-lg bg-red-700 px-3 py-2 text-sm text-white">Yes, cancel remaining posts</button><button onClick={()=>setCancelPrompt(false)} className="rounded-lg border border-red-200 px-3 py-2 text-sm text-red-800">Keep campaign</button></div></div>}
          <p className="text-xs text-gray-500">Pause and cancel preserve completed drafts. An active batch may finish. Insufficient credits or missing media pause generation.</p>
          <div className="space-y-2">{detail.batches?.map((batch: any) => <details key={batch.id} className="rounded-lg border p-3"><summary className="cursor-pointer text-sm">Posts {batch.offset_index + 1}–{Math.min(campaign.total, batch.offset_index + 12)}: {batch.status}</summary>{batch.result?.items?.map((item: any) => <p key={item.index} className="mt-2 text-xs">{item.platform}: {item.post?.title || item.topic} — {item.status}{item.error ? `: ${item.error}` : ''}{item.note ? `: ${item.note}` : ''}</p>)}</details>)}</div>
        </div>}
      </section>
    </div>
  </div>;
}
