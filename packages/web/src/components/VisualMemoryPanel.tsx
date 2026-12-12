import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../utils/apiBase';

export default function VisualMemoryPanel() {
  const [taste, setTaste] = useState<any>(null);
  const [editing,setEditing]=useState<any>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ type: 'character', name: '', description: '', urls: '' });
  async function request(path: string, method = 'GET', body?: unknown) {
    const response = await fetch(`${API_BASE_URL}/api/ai/taste${path}`, { method,
      headers: { Authorization: `Bearer ${localStorage.getItem('auth_token') || ''}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Visual memory request failed');
    return data;
  }
  useEffect(() => { let active = true; request('').then(data => { if (active) setTaste(data.taste); }).catch(e => { if (active) setError(e.message); }); return () => { active = false; }; }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const urls = form.urls.split(/\s+/).filter(Boolean);
      const data = form.type === 'style' ? await request('/examples', 'POST', { url: urls[0], note: form.description }) :
        await request('/assets', 'POST', { ...form, images: urls });
      setTaste(data.taste); setForm({ ...form, name: '', description: '', urls: '' });
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function saveEdit() {
    setBusy(true);setError('');
    try { const data=await request(`/assets/${encodeURIComponent(editing.id)}`,'PUT',{name:editing.name,description:editing.description,images:editing.urls.split(/\s+/).filter(Boolean)});setTaste(data.taste);setEditing(null); }
    catch(e){setError((e as Error).message);}finally{setBusy(false);}
  }
  async function remove(path: string) {
    setBusy(true); setError('');
    try { const data = await request(path, 'DELETE'); setTaste(data.taste); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function upload(file?: File) {
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setError('Choose an image below 10 MB.'); return; }
    setBusy(true); setError('');
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
      const data = await request('/upload', 'POST', { data_url: dataUrl });
      setForm(previous => ({ ...previous, urls: `${previous.urls}\n${data.url}`.trim() }));
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  const field = 'w-full rounded border bg-white p-2 text-sm text-gray-900';
  return <section className="space-y-4 rounded-xl border p-4">
    <h2 className="font-semibold">Visual references and characters</h2>
    <p className="text-sm text-gray-600">Style references apply to image generation. Named characters and products can also anchor video identity. Mention @name in chat or Campaign Studio.</p>
    <p className="text-xs text-gray-500">To create a new character, ask the agent to generate a character profile sheet and save it by name. Review the credit estimate before generation.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    <form onSubmit={save} className="space-y-3">
      <label className="block text-sm">Reference type<select className={field} value={form.type} onChange={e => setForm({ ...form, type: e.target.value })}><option value="character">Character</option><option value="product">Product</option><option value="locations">Location</option><option value="style">Image style</option></select></label>
      {form.type !== 'style' && <label className="block text-sm">Name<input required maxLength={50} className={field} placeholder="presenter" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} /></label>}
      <label className="block text-sm">Description<textarea className={field} maxLength={1000} value={form.description} onChange={e => setForm({ ...form, description: e.target.value })} /></label>
      <label className="block text-sm">HTTPS image URLs, one per line<textarea required className={field} value={form.urls} onChange={e => setForm({ ...form, urls: e.target.value })} /></label>
      <label className="block text-sm">Upload reference<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={e => void upload(e.target.files?.[0])} className="mt-1 block text-sm" /></label>
      <button disabled={busy} className="rounded bg-indigo-600 px-4 py-2 text-sm text-white disabled:opacity-50">Save reference</button>
    </form>
    {editing && <div className="space-y-2 rounded border p-3"><h3 className="font-medium">Edit reference</h3><input aria-label="Reference name" className={field} value={editing.name} onChange={e=>setEditing({...editing,name:e.target.value})} /><textarea aria-label="Reference description" className={field} value={editing.description} onChange={e=>setEditing({...editing,description:e.target.value})} /><textarea aria-label="Reference images" className={field} value={editing.urls} onChange={e=>setEditing({...editing,urls:e.target.value})} /><button disabled={busy} onClick={()=>void saveEdit()} className="rounded border px-3 py-1">Save changes</button><button onClick={()=>setEditing(null)} className="ml-2 rounded border px-3 py-1">Cancel</button></div>}
    {!taste ? <p className="text-sm">Loading references…</p> : <div className="grid gap-3 sm:grid-cols-2">
      {taste.assets?.map((asset: any) => <article key={asset.id} className="space-y-2 rounded border p-3"><img src={asset.images[0]} alt={asset.name} loading="lazy" className="h-36 w-full rounded object-contain" /><h3 className="font-medium">@{asset.name} · {asset.type}</h3><p className="text-xs">{asset.description}</p><button disabled={busy} onClick={()=>setEditing({...asset,urls:asset.images.join('\n')})} className="mr-3 text-sm text-indigo-700">Edit</button><button disabled={busy} onClick={() => void remove(`/assets/${encodeURIComponent(asset.id)}`)} className="text-sm text-red-700">Delete reference</button></article>)}
      {taste.examples?.map((example: any) => <article key={example.id} className="space-y-2 rounded border p-3"><img src={example.url} alt={example.note || 'Saved image style'} loading="lazy" className="h-36 w-full rounded object-contain" /><p className="text-xs">Image style · {example.note}</p><button disabled={busy} onClick={() => void remove(`/examples/${encodeURIComponent(example.id)}`)} className="text-sm text-red-700">Delete reference</button></article>)}
    </div>}
  </section>;
}
