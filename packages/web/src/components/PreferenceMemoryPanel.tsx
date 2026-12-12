import { useEffect, useState } from 'react';
import { API_BASE_URL } from '../utils/apiBase';

type Memory = { id: string; note: string; scope: string; kind: string };
export default function PreferenceMemoryPanel() {
  const [items, setItems] = useState<Memory[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  async function request(path = '', method = 'GET', body?: unknown) {
    const response = await fetch(`${API_BASE_URL}/api/ai/preferences${path}`, {
      method, headers: { Authorization: `Bearer ${localStorage.getItem('auth_token') || ''}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not update memory');
    return data;
  }
  useEffect(() => { let active = true; request().then(data => { if (active) setItems(data.preferences || []); })
    .catch(e => { if (active) setError(e.message); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, []);
  async function change(item: Memory, remove: boolean) {
    setBusy(item.id); setError('');
    try {
      await request(`/${encodeURIComponent(item.id)}`, remove ? 'DELETE' : 'PUT', remove ? undefined : { note: item.note, scope: item.scope });
      if (remove) setItems(previous => previous.filter(p => p.id !== item.id));
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  }
  return <section className="space-y-3 rounded-xl border p-4">
    <h2 className="font-semibold">Preference memory</h2>
    <p className="text-xs text-gray-500">Learned from conversations and feedback. Edit or delete any memory. Image preferences apply only to image tasks.</p>
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {loading ? <p className="text-sm">Loading memories…</p> : !items.length && <p className="text-sm">No preferences saved yet. Tell the agent what to remember.</p>}
    <div className="max-h-96 space-y-3 overflow-y-auto">{items.map(item => <div key={item.id} className="space-y-2 rounded-lg border p-3">
      <textarea aria-label="Memory text" maxLength={600} value={item.note} onChange={e => setItems(previous => previous.map(p => p.id === item.id ? { ...p, note: e.target.value } : p))} className="w-full rounded border bg-white p-2 text-sm text-gray-900" />
      <div className="flex flex-wrap gap-2"><select aria-label="Memory scope" value={item.scope || 'all'} onChange={e => setItems(previous => previous.map(p => p.id === item.id ? { ...p, scope: e.target.value } : p))} className="rounded border bg-white p-1 text-sm text-gray-900">{['all', 'text', 'image', 'video'].map(scope => <option key={scope}>{scope}</option>)}</select>
        <button disabled={!!busy || !item.note.trim()} onClick={() => void change(item, false)} className="rounded border px-3 py-1 text-sm disabled:opacity-50">Save</button>
        <button disabled={!!busy} onClick={() => void change(item, true)} className="rounded border px-3 py-1 text-sm text-red-700 disabled:opacity-50">Delete</button></div>
    </div>)}</div>
  </section>;
}
