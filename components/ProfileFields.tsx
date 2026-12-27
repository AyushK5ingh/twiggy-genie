'use client';

import { CITIES } from '@/lib/places';
import type { Profile } from './api';

export type Fields = { name: string; diet: string; allergens: string[]; city: string; area: string; address: string; budget: string };
export const fieldsFrom = (u?: Profile): Fields => ({
  name: u?.name ?? '', diet: u?.diet ?? 'veg', allergens: u?.allergens ?? [], city: u?.city ?? 'Bengaluru', area: u?.area ?? 'MG Road',
  address: u?.address ?? '', budget: u ? String(u.budget ?? '') : '500',
});
export const toBody = (f: Fields) => ({ ...f, name: f.name || 'Guest', address: f.address || undefined, budget: f.budget ? Number(f.budget) : null });

export const DIETS = [['veg', 'Veg'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'], ['nonveg', 'Non-veg']];
export const ALLERGENS = [['peanut', 'Peanut'], ['tree_nut', 'Tree nuts'], ['dairy', 'Dairy'], ['gluten', 'Gluten'], ['soy', 'Soy'], ['egg', 'Egg'], ['shellfish', 'Shellfish']];

export function ProfileFields({ value: f, onChange }: { value: Fields; onChange: (f: Fields) => void }) {
  const set = (patch: Partial<Fields>) => onChange({ ...f, ...patch });
  return (
    <>
      <label>Name<input value={f.name} onChange={(e) => set({ name: e.target.value })} maxLength={60} autoComplete="given-name" /></label>
      <fieldset>
        <legend>Diet</legend>
        <div className="choices">
          {DIETS.map(([v, label]) => (
            <label key={v} className="choice"><input type="radio" name="diet" checked={f.diet === v} onChange={() => set({ diet: v })} /><span>{label}</span></label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>Allergies. Genie can never add these to your cart.</legend>
        <div className="choices">
          {ALLERGENS.map(([v, label]) => (
            <label key={v} className="choice">
              <input type="checkbox" checked={f.allergens.includes(v)} onChange={(e) => set({ allergens: e.target.checked ? [...f.allergens, v] : f.allergens.filter((a) => a !== v) })} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="two">
        <label>City
          <select value={f.city} onChange={(e) => set({ city: e.target.value, area: CITIES[e.target.value][0].name, address: '' })}>
            {Object.keys(CITIES).map((c) => <option key={c}>{c}</option>)}
          </select>
        </label>
        <label>Area
          <select value={f.area} onChange={(e) => set({ area: e.target.value, address: '' })}>
            {CITIES[f.city].map((a) => <option key={a.name}>{a.name}</option>)}
          </select>
        </label>
      </div>
      <label>Delivery address<input value={f.address} onChange={(e) => set({ address: e.target.value })} placeholder={`${f.area}, ${f.city}`} maxLength={200} autoComplete="street-address" /></label>
      <label>Usual budget per order (₹)<input inputMode="numeric" value={f.budget} onChange={(e) => set({ budget: e.target.value.replace(/\D/g, '').slice(0, 5) })} placeholder="No limit" /></label>
    </>
  );
}
