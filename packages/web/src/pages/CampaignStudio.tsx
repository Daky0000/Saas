import { useEffect, useState } from 'react';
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
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [selected, setSelected] = useState(new URLSearchParams(location.search).get('campaign') || '');
  const [detail, setDetail] = useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [form, setForm] = useState({ name: '', brief: '', days: 30, posts_per_day: 12, per_platform: false,
    platforms: ['instagram'], formats: '', assets: '', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, start_date: '' });
  async function refresh() {
    const list = await request(''); setCampaigns(list.campaigns);
    if (selected) setDetail(await request(`/${encodeURIComponent(selected)}`));
  }
  useEffect(() => {
    let active = true;
    const load = async () => { try {
      const list = await request(''); if (active) setCampaigns(list.campaigns);
      if (selected) { const data = await request(`/${encodeURIComponent(selected)}`); if (active) setDetail(data); }
    } catch (e) { if (active) setError((e as Error).message); } };
    setDetail(null); setConfirmed(false); void load();
    const timer = setInterval(() => void load(), 5000);
    return () => { active = false; clearInterval(timer); };
  }, [selected]);
  async function create(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const result = await request('', { ...form, formats: form.formats.split(',').map(s => s.trim()).filter(Boolean),
        assets: form.assets.split(',').map(s => s.trim().replace(/^@/, '')).filter(Boolean), start_date: form.start_date || undefined, as_draft: true });
      setSelected(result.campaign.id); await refresh();
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function operate(operation: string) {
    setBusy(true); setError('');
    try { await request(`/${encodeURIComponent(selected)}/${operation}`, { confirm: confirmed }); setConfirmed(false); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const total = form.days * form.posts_per_day * (form.per_platform ? form.platforms.length : 1);
  const campaign = detail?.campaign;
  const field = 'w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900';
  return <div className="mx-auto max-w-6xl space-y-6 p-6">
    <div><h1 className="text-2xl font-bold">Campaign Studio</h1><p className="mt-2 text-sm text-gray-600">Plan up to 90 days. Generate in recoverable batches of 12. Posts remain drafts for review before publishing.</p></div>
    {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-red-700">{error}</p>}
    <div className="grid gap-6 lg:grid-cols-2">
      <form onSubmit={create} className="space-y-4 rounded-xl border bg-white p-5">
        <h2 className="text-lg font-semibold">New campaign</h2>
        <label className="block text-sm">Name<input className={field} value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} maxLength={120} /></label>
        <label className="block text-sm">Goal, offer, audience, and company facts<textarea required minLength={10} maxLength={6000} rows={5} className={field} value={form.brief} onChange={e => setForm({ ...form, brief: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Days<input required type="number" min={1} max={90} className={field} value={form.days} onChange={e => setForm({ ...form, days: Number(e.target.value) })} /></label>
          <label className="text-sm">Posts per day<input required type="number" min={1} max={240} className={field} value={form.posts_per_day} onChange={e => setForm({ ...form, posts_per_day: Number(e.target.value) })} /></label>
        </div>
        <fieldset><legend className="text-sm font-medium">Platforms</legend><div className="flex flex-wrap gap-3">{platforms.map(platform => <label key={platform} className="text-sm"><input type="checkbox" checked={form.platforms.includes(platform)} onChange={e => setForm({ ...form, platforms: e.target.checked ? [...form.platforms, platform] : form.platforms.filter(p => p !== platform) })} /> {platform}</label>)}</div></fieldset>
        <label className="block text-sm"><input type="checkbox" checked={form.per_platform} onChange={e => setForm({ ...form, per_platform: e.target.checked })} /> This many posts on each platform per day</label>
        <label className="block text-sm">Formats, separated by commas<input className={field} placeholder="text, single_image, carousel, reel, story" value={form.formats} onChange={e => setForm({ ...form, formats: e.target.value })} /></label>
        <label className="block text-sm">Saved characters or products, separated by commas<input className={field} placeholder="@presenter, @product" value={form.assets} onChange={e => setForm({ ...form, assets: e.target.value })} /></label>
        <div className="grid grid-cols-2 gap-3">
          <label className="text-sm">Start date<input type="date" className={field} value={form.start_date} onChange={e => setForm({ ...form, start_date: e.target.value })} /></label>
          <label className="text-sm">Timezone<input required className={field} value={form.timezone} onChange={e => setForm({ ...form, timezone: e.target.value })} /></label>
        </div>
        <p className="text-sm">{total.toLocaleString()} posts · {Math.ceil(total / 12)} batches · Maximum 10,000 posts per campaign</p>
        <button disabled={busy || !form.platforms.length || total > 10000} className="rounded-lg bg-indigo-600 px-4 py-2 text-white disabled:opacity-50">Review credit estimate</button>
      </form>
      <section className="space-y-4">
        <label className="block text-sm">Campaign<select className={field} value={selected} onChange={e => setSelected(e.target.value)}><option value="">Select campaign</option>{campaigns.map(c => <option key={c.id} value={c.id}>{c.spec.name} — {c.status}</option>)}</select></label>
        {campaign && <div className="space-y-4 rounded-xl border bg-white p-5">
          <h2 className="text-lg font-semibold">{campaign.spec.name}</h2>
          <p>{campaign.status} · {campaign.cursor} / {campaign.total} posts completed</p>
          <progress className="w-full" max={campaign.total} value={campaign.cursor} />
          <p className="text-sm">Estimated: {campaign.estimated_credits.toLocaleString()} credits. Used: {campaign.credits_used.toLocaleString()} credits. Media costs depend on format and quality.</p>
          <p className="text-sm">{campaign.spec.start_date} · {campaign.spec.timezone} · {campaign.spec.platforms.join(', ')}</p>
          {campaign.last_error && <p role="alert" className="text-sm text-red-700">{campaign.last_error}</p>}
          {['quoted', 'paused'].includes(campaign.status) && <><label className="block text-sm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> I approve generation and estimated credit spending. Publishing requires separate review.</label><button disabled={busy || !confirmed} className="rounded-lg bg-indigo-600 px-4 py-2 text-white disabled:opacity-50" onClick={() => void operate(campaign.status === 'quoted' ? 'start' : 'resume')}>{campaign.status === 'quoted' ? 'Start generation' : 'Resume remaining posts'}</button></>}
          {['queued', 'running'].includes(campaign.status) && <button disabled={busy} className="rounded-lg border px-4 py-2" onClick={() => void operate('pause')}>Pause after current batch</button>}
          {!['completed', 'cancelled'].includes(campaign.status) && <button disabled={busy} className="ml-2 rounded-lg border px-4 py-2 text-red-700" onClick={() => void operate('cancel')}>Cancel remaining batches</button>}
          <p className="text-xs text-gray-500">Pause and cancel preserve completed drafts. An active batch may finish. Insufficient credits or missing media pause generation.</p>
          <div className="space-y-2">{detail.batches?.map((batch: any) => <details key={batch.id} className="rounded-lg border p-3"><summary className="cursor-pointer text-sm">Posts {batch.offset_index + 1}–{Math.min(campaign.total, batch.offset_index + 12)}: {batch.status}</summary>{batch.result?.items?.map((item: any) => <p key={item.index} className="mt-2 text-xs">{item.platform}: {item.post?.title || item.topic} — {item.status}{item.error ? `: ${item.error}` : ''}{item.note ? `: ${item.note}` : ''}</p>)}</details>)}</div>
        </div>}
      </section>
    </div>
  </div>;
}
