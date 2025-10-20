// components/TagSubModal.tsx
"use client";

import { useEffect, useMemo, useState } from "react";
import toast from "react-hot-toast";
import { sanitize, beautify } from "@/lib/sanitize";
import AppImage from "../ui/AppImage";

import { useGeneratorState } from "@/lib/state"; // ✅ Tambahan

type Trait = { type: string; value: string; context?: string; image?: string };

// === NEW: types & helpers for allocation UI ===
type AllocRow = { name: string; pct: number; locked?: boolean };

function normalizeAlloc(rows: AllocRow[], edited: string, newPct: number) {
  const cloned = (rows ?? []).map(r => ({ ...r }));
  const target = cloned.find(r => r?.name === edited);
  if (!target) return cloned; // safety guard

  const others = cloned.filter(r => r?.name !== edited && !r?.locked);
  const locked = cloned.filter(r => r?.name !== edited && r?.locked);

  const sumLocked = locked.reduce((a,r)=>a + (r?.pct ?? 0), 0);
  target.pct = Math.max(0, Math.min(100 - sumLocked, Math.round(newPct)));

  const sumOthers = Math.max(0, 100 - sumLocked - target.pct);
  const oldTotal = others.reduce((a,r)=>a + (r?.pct ?? 0), 0);

  if (others.length === 0) return cloned;

  // ganti nama variabel di sini
  const proportional = others.map(r => {
    const b = oldTotal > 0 ? ((r?.pct ?? 0) / oldTotal) * sumOthers : (1/others.length)*sumOthers;
    return { name: r?.name ?? "", base: b };
  });

  const tmp = proportional.map(b => ({
    ...b,
    floor: Math.floor(b.base),
    frac: b.base - Math.floor(b.base),
  }));

  const used = tmp.reduce((a,r)=>a + r.floor, 0);
  const remain = Math.round(sumOthers - used);
  tmp.sort((a,b)=> b.frac - a.frac);
  const plan: Record<string, number> = Object.fromEntries(tmp.map(r => [r.name, r.floor]));
  for (let i=0; i<remain; i++) {
    const n = tmp[i % tmp.length].name;
    plan[n] = (plan[n] || 0) + 1;
  }

  return cloned.filter(Boolean).map(r => {
    if (r.name === edited) return { ...r, pct: target.pct };
    if (r.locked) return r;
    return { ...r, pct: plan[r.name] ?? 0 };
  });
}


function countsFromPercent(rows: AllocRow[] | undefined, amount: number) {
  const safeRows = (rows ?? []).filter((r): r is AllocRow => !!r && typeof r.name === "string");

  if (safeRows.length === 0) return {}; // no subtags = return empty

  const raw = safeRows.map(r => ({ name: r.name, base: ((r.pct ?? 0) * amount) / 100 }));
  const tmp = raw.map(r => ({
    ...r,
    floor: Math.floor(r.base),
    frac: r.base - Math.floor(r.base),
  }));

  const used = tmp.reduce((a, r) => a + r.floor, 0);
  const remain = Math.max(0, amount - used);

  tmp.sort((a, b) => b.frac - a.frac);
  const out: Record<string, number> = Object.fromEntries(tmp.map(r => [r.name, r.floor]));

  for (let i = 0; i < remain; i++) {
    const n = tmp[i % tmp.length].name;
    out[n] = (out[n] || 0) + 1;
  }

  return out;
}

export default function TagSubtagModal({
  baseUrl,
  initialTag,
  initialSubtag,
  traits,
  onClose,
  // NEW: dipakai untuk preview count di Allocation panel (default 100)
   amount: propAmount = 100, // tetap ada default
}: {
  baseUrl: string;
  initialTag?: string;
  initialSubtag?: string;
  traits: Trait[];
  onClose: (changed: boolean) => void;
  amount?: number;
}) {

  const storeAmount = useGeneratorState((s) => s.totalAmount);
  const amount = storeAmount || propAmount;

  const [tag, setTag] = useState(initialTag || "");
  const [subtag, setSubtag] = useState(initialSubtag || "");
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<
    { trait_type: string; value: string; context?: string }[]
  >([]);
  const [prevSelected, setPrevSelected] = useState<
    { trait_type: string; value: string; context?: string }[]
  >([]);
  const [serverTags, setServerTags] = useState<
    Record<string, { subtags: Record<string, any[]> }>
  >({});

  const tagValid = tag.trim().length > 0;
  const subtagValid = subtag.trim().length > 0;
  const canPickTrait = tagValid && subtagValid;

  const eq = (
    a: { trait_type: string; value: string; context?: string },
    b: { trait_type: string; value: string; context?: string }
  ) =>
    a.trait_type === b.trait_type &&
    a.value === b.value &&
    (a.context || "") === (b.context || "");

  async function fetchTags() {
    const r = await fetch(`${baseUrl}/api/rules/tags`);
    const j = await r.json();
    setServerTags(j || {});
  }

  useEffect(() => {
    fetchTags();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!initialTag || !initialSubtag) return;
    const items = serverTags[initialTag]?.subtags?.[initialSubtag] || [];
    if (Array.isArray(items)) {
      setSelected(items);
      setPrevSelected(items);
      if (!tag) setTag(initialTag);
      if (!subtag) setSubtag(initialSubtag);
    }
  }, [serverTags, initialTag, initialSubtag]);

  const isEdit = !!(initialTag && initialSubtag);

  async function ensureTagExists() {
    if (!tagValid) {
      toast.error("Isi Tag dulu (mis. 'Alien').");
      return false;
    }
    if (serverTags[tag]) return true;
    try {
      const res = await fetch(`${baseUrl}/api/rules/tags`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tag: tag.trim() }),
      });
      if (res.status === 409) return true;
      if (!res.ok) throw new Error("create tag failed");
      return true;
    } catch (e) {
      console.error(e);
      toast.error("Gagal bikin tag");
      return false;
    }
  }

  async function ensureSubtagExists() {
    if (!subtagValid) {
      toast.error("Subtag wajib diisi (mis. 'female').");
      return false;
    }
    if (isEdit && tag === initialTag && subtag === initialSubtag) return true;
    if (isEdit && tag === initialTag && subtag !== initialSubtag) return true;

    if (serverTags[tag]?.subtags?.[subtag]) {
      toast.error(`Subtag '${subtag}' sudah ada di '${tag}'.`);
      return false;
    }
    try {
      const res = await fetch(
        `${baseUrl}/api/rules/tags/${encodeURIComponent(tag)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ subtag: subtag.trim() }),
        }
      );
      if (res.status === 409) {
        toast.error(`Subtag '${subtag}' sudah ada di '${tag}'.`);
        return false;
      }
      if (!res.ok) throw new Error("create subtag failed");
      return true;
    } catch (e) {
      console.error(e);
      toast.error("Gagal bikin subtag");
      return false;
    }
  }

  async function handleSave() {
    setSaving(true);
    try {
      if (!tagValid) return toast.error("Isi Tag dulu.");
      if (!subtagValid) return toast.error("Isi Subtag dulu.");

      const okTag = await ensureTagExists();
      if (!okTag) return;

      // A) Edit-in-place
      if (isEdit && tag === initialTag && subtag === initialSubtag) {
        const add = selected.filter(
          (it) => !prevSelected.some((p) => eq(p, it))
        );
        const remove = prevSelected.filter(
          (it) => !selected.some((s) => eq(s, it))
        );

        if (add.length || remove.length) {
          const res = await fetch(
            `${baseUrl}/api/rules/tags/${encodeURIComponent(
              tag
            )}/${encodeURIComponent(subtag.trim())}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ add, remove }),
            }
          );
          if (!res.ok) throw new Error("Failed update items");
        }
        toast.success("Updated!");
        onClose(true);
        return;
      }

      // B) Rename subtag (tag sama)
      if (isEdit && tag === initialTag && subtag !== initialSubtag) {
        const r = await fetch(
          `${baseUrl}/api/rules/tags/${encodeURIComponent(
            tag
          )}/${encodeURIComponent(initialSubtag!)}/rename`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ newName: subtag.trim() }),
          }
        );
        if (r.status === 409)
          return toast.error(`Subtag '${subtag}' sudah ada di '${tag}'.`);
        if (!r.ok) throw new Error("Rename failed");

        const add = selected.filter(
          (it) => !prevSelected.some((p) => eq(p, it))
        );
        const remove = prevSelected.filter(
          (it) => !selected.some((s) => eq(s, it))
        );

        if (add.length || remove.length) {
          const res = await fetch(
            `${baseUrl}/api/rules/tags/${encodeURIComponent(
              tag
            )}/${encodeURIComponent(subtag.trim())}`,
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ add, remove }),
            }
          );
          if (!res.ok) throw new Error("Failed update items");
        }
        toast.success("Renamed & updated!");
        onClose(true);
        return;
      }

      // C) Pindah ke tujuan lain (create kalau perlu)
      const okSub = await ensureSubtagExists();
      if (!okSub) return;

      if (selected.length) {
        const resAdd = await fetch(
          `${baseUrl}/api/rules/tags/${encodeURIComponent(
            tag
          )}/${encodeURIComponent(subtag.trim())}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ add: selected, remove: [] }),
          }
        );
        if (!resAdd.ok) throw new Error("Failed move(add)");
      }

      if (isEdit && initialTag && initialSubtag && prevSelected.length) {
        const resRem = await fetch(
          `${baseUrl}/api/rules/tags/${encodeURIComponent(
            initialTag
          )}/${encodeURIComponent(initialSubtag)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ add: [], remove: prevSelected }),
          }
        );
        if (!resRem.ok) throw new Error("Failed move(remove)");
      }

      toast.success("Moved & saved!");
      onClose(true);
    } catch (e) {
      console.error(e);
      toast.error("Gagal simpan");
    } finally {
      setSaving(false);
    }
  }

  const uniqueTraits = useMemo(() => {
    const seen = new Set<string>();
    return (traits ?? []).filter((t) => {
      const key = `${t.type}::${t.value}::${t.context || ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [traits]);

  const groupedByTypeThenContext = useMemo(() => {
    const out: Record<string, Record<string, Trait[]>> = {};
    for (const t of uniqueTraits) {
      const typeKey = t.type;
      const ctxKey = t.context || "__noctx__";
      if (!out[typeKey]) out[typeKey] = {};
      if (!out[typeKey][ctxKey]) out[typeKey][ctxKey] = [];
      out[typeKey][ctxKey].push(t);
    }
    return out;
  }, [uniqueTraits]);

  function toggleSelect(t: Trait) {
    const payload = {
      trait_type: t.type,
      value: t.value,
      context: t.context || undefined,
    };
    const idx = selected.findIndex(
      (x) =>
        x.trait_type === payload.trait_type &&
        x.value === payload.value &&
        (x.context || "") === (payload.context || "")
    );
    if (idx >= 0) setSelected((s) => s.filter((_, i) => i !== idx));
    else setSelected((s) => [...s, payload]);
  }

  // === NEW: Allocation state derived from current tag's subtags ===
  const [allocRows, setAllocRows] = useState<AllocRow[]>([]);
  const allocTotalPct = useMemo(
    () => (allocRows ?? []).reduce((a, r) => a + (r?.pct ?? 0), 0),
    [allocRows]
  );
  const allocPreview = useMemo(
    () => countsFromPercent((allocRows ?? []).filter(Boolean), amount),
    [allocRows, amount]
  );

  // Load allocation config or build equal when tag/subtags ready
  useEffect(() => {
    (async () => {
      if (!tagValid) return;
      const subs = Object.keys(serverTags[tag]?.subtags || {});
      if (subs.length === 0) { setAllocRows([]); return; }

      try {
        const res = await fetch(`${baseUrl}/api/subtag-allocation?tag=${encodeURIComponent(tag)}`, { cache: "no-store" });
        const cfg = await res.json();
        if (cfg?.subtags) {
          // map cfg to current subs; if missing/new => equalize
          let rows: AllocRow[] = subs.map((name) => ({
            name,
            pct: Number(cfg.subtags[name] ?? 0),
            locked: !!cfg.locked?.[name],
          }));
          // fix sum != 100 → equalize
          const sum = rows.reduce((a,r)=>a+(r?.pct ?? 0),0);
          if (sum !== 100) {
            const eq = Math.floor(100 / rows.length);
            rows = rows.map((r,i)=>({ ...r, pct: eq + (i===0 ? (100 - eq*rows.length) : 0) }));
          }
          setAllocRows(rows);
        } else {
          const eq = Math.floor(100 / subs.length);
          const rows: AllocRow[] = subs.map((name, i) => ({
            name, pct: eq + (i===0 ? (100 - eq*subs.length) : 0), locked: false
          }));
          setAllocRows(rows);
        }
      } catch {
        // fallback equal
        const eq = Math.floor(100 / subs.length);
        const rows: AllocRow[] = subs.map((name, i) => ({
          name, pct: eq + (i===0 ? (100 - eq*subs.length) : 0), locked: false
        }));
        setAllocRows(rows);
      }
    })();
  }, [tag, serverTags, tagValid, baseUrl]);

  async function saveAllocation() {
    if (!tagValid) return toast.error("Isi Tag dulu.");
    if ((allocRows ?? []).length === 0) return toast.error("Belum ada subtag untuk tag ini.");
    if (allocTotalPct !== 100) return toast.error("Total % harus 100.");

    const safe = (allocRows ?? []).filter(Boolean);
    const subtagsObj = Object.fromEntries(safe.map(r => [r.name, r.pct]));
    const lockedObj = Object.fromEntries(safe.map(r => [r.name, !!r.locked]));
    const res = await fetch(`${baseUrl}/api/subtag-allocation`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tag: tag.trim(), mode: "percent", subtags: subtagsObj, locked: lockedObj }),
    });
    if (!res.ok) {
      const msg = await res.text().catch(()=>"");
      return toast.error(msg || "Gagal save allocation");
    }
    toast.success("Allocation saved!");
  }

  return (
    <div className="fixed z-50 inset-0 bg-black/50 flex items-center justify-center overflow-hidden">
      <div className="bg-[#262626] rounded-lg p-6 w-[min(1100px,95vw)] max-h-[90vh] overflow-hidden drop-shadow-2xl border-4 flex flex-col">
        {/* Header */}
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-3xl font-bold">
            {isEdit ? "Edit Tag/Subtag" : "Add Tags / Subtags"}
          </h2>
          <button
            onClick={() => onClose(false)}
            className="text-white cursor-pointer"
            aria-label="Close modal"
          >
            <svg
              width="28"
              height="28"
              viewBox="0 0 24 24"
              className="stroke-4 stroke-white active:translate-y-1"
              xmlns="http://www.w3.org/2000/svg"
            >
              <line x1="4" y1="4" x2="20" y2="20" />
              <line x1="20" y1="4" x2="4" y2="20" />
            </svg>
          </button>
        </div>

        {/* Body (scrollable) */}
        <div className="overflow-y-auto pr-1">
          {/* Tag */}
          <div className="space-y-2 mb-4">
            <label className="text-xl">
              Tag <span className="text-red-400">*</span>
            </label>
            <div className="flex gap-3">
              <input
                className="border-2 border-white/20 px-3 py-2 flex-1 bg-transparent"
                placeholder="mis. Alien"
                value={tag}
                onChange={(e) => setTag(e.target.value)}
              />
              <button
                className="border-4 px-4 py-1 text-xl active:translate-y-1"
                onClick={async () => {
                  const ok = await ensureTagExists();
                  if (ok) {
                    toast.success(`Tag '${tag.trim()}' ready!`);
                    fetchTags();
                  }
                }}
              >
                Create/Use
              </button>
            </div>
          </div>

          {/* Subtag */}
          <div className="space-y-2 mb-6">
            <label className="text-xl">Subtag</label>
            <div className="flex gap-3">
              <input
                className="border-2 border-white/20 px-3 py-2 flex-1 bg-transparent"
                placeholder="mis. male"
                value={subtag}
                onChange={(e) => setSubtag(e.target.value)}
                disabled={!tagValid}
              />
              <button
                className="border-4 px-4 py-1 text-xl active:translate-y-1 disabled:opacity-50"
                disabled={!tagValid || !subtag.trim()}
                onClick={async () => {
                  const okTag = await ensureTagExists();
                  if (!okTag) return;
                  const ok = await ensureSubtagExists();
                  if (ok) {
                    toast.success(`Subtag '${subtag.trim()}' ready!`);
                    fetchTags();
                  }
                }}
              >
                Create/Use
              </button>
            </div>
          </div>

          {/* Trait picker */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-4">
              <h4 className="text-2xl">
                Select Traits to put into {subtag ? `${tag}/${subtag}` : tag}
              </h4>
            </div>

            <div
              className={`grid gap-3 border-4 border-white/20 p-4 ${
                !canPickTrait ? "opacity-40 pointer-events-none" : ""
              } max-h-[50vh] overflow-y-auto`}
            >
              {Object.entries(groupedByTypeThenContext).map(
                ([typeName, byCtx]) => (
                  <section key={typeName} className="border-2 border-white/10">
                    <div className="px-4 py-2 border-b border-white/10 bg-[#1f1f1f] top-0 z-10">
                      <h5 className="text-3xl font-bold tracking-wide">
                        {beautify(typeName)}
                      </h5>
                    </div>

                    <div className="p-3 space-y-4">
                      {Object.entries(byCtx).map(([ctxKey, items]) => (
                        <div key={ctxKey} className="space-y-2">
                          {ctxKey !== "__noctx__" && (
                            <div className="text-xs uppercase opacity-70 px-1">
                              <span className="font-mono">{ctxKey}</span>
                            </div>
                          )}
                          <div className="grid grid-cols-6 gap-3">
                            {items.map((t, i) => {
                              const isPicked = selected.some(
                                (x) =>
                                  x.trait_type === t.type &&
                                  x.value === t.value &&
                                  (x.context || "") === (t.context || "")
                              );
                              return (
                                <button
                                  key={`${t.type}::${t.value}::${t.context || ""}-${i}`}
                                  className={`flex flex-col items-center gap-3 border-2 border-white/20 px-3 py-2 text-left active:translate-y-1 cursor-pointer ${
                                    isPicked ? "outline outline-[3px]" : ""
                                  }`}
                                  onClick={() => toggleSelect(t)}
                                  role="option"
                                  aria-selected={isPicked}
                                  title={`${beautify(t.type)} / ${beautify(t.value)}${t.context ? ` (${t.context})` : ""}`}
                                >
                                  <AppImage
                                    path={`${baseUrl}/layers/${beautify(t.type)}${t.context ? `/${sanitize(t.context)}` : ""}/${t.value}.png`}
                                    className="w-10 h-10 border"
                                    bgWhite={true}
                                    pixelated
                                    loading="lazy"
                                    onError={(e) => (e.currentTarget.style.opacity = "0.3")}
                                    alt={`${beautify(t.type)} / ${beautify(t.value)}`}
                                  />
                                  <div className="min-w-0 text-center">
                                    <div className="font-semibold truncate text-wrap">
                                      {beautify(t.value)}
                                    </div>
                                    {t.context ? (
                                      <div className="text-xs opacity-70 truncate ">
                                        {t.context}
                                      </div>
                                    ) : null}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )
              )}

              {uniqueTraits.length === 0 && (
                <div className="border-2 border-white/20 rounded p-4 text-sm opacity-70 col-span-full">
                  Belum ada traits.
                </div>
              )}
            </div>
          </div>

          {/* === NEW: SUBTAG ALLOCATION PANEL === */}
          {tagValid && Object.keys(serverTags[tag]?.subtags || {}).length > 0 && (
            <div className="mt-6 border-4 border-white/20 rounded-lg">
              <div className="px-4 py-2 border-b border-white/10 bg-[#1f1f1f]">
                <h4 className="text-2xl font-bold">Subtag Allocation (optional)</h4>
                <div className="text-sm opacity-80">
                  Amount: <b>{amount}</b> (tetap) • Total %:{" "}
                  <b className={allocTotalPct===100 ? "text-green-400" : "text-red-400"}>
                    {allocTotalPct}%
                  </b>
                </div>
              </div>

              <div className="p-4 space-y-2 max-h-[40vh] overflow-y-auto">
                {Array.isArray(allocRows) && allocRows.filter(Boolean).length > 0 ? (
                  allocRows.filter(Boolean).map((r, idx) => (
                    <div key={r?.name || idx} className="grid grid-cols-12 items-center gap-3 bg-[#2e2e2e] rounded-lg p-3">
                      <div className="col-span-3 font-mono truncate">{r?.name ?? "-"}</div>
                      <div className="col-span-5 flex items-center gap-2">
                        <input
                          type="range" min={0} max={100} value={r?.pct ?? 0}
                          onChange={(e)=> r && setAllocRows(prev => normalizeAlloc(prev, r.name, Number(e.target.value)))}
                          className="w-full"
                        />
                        <input
                          type="number" min={0} max={100} value={r?.pct ?? 0}
                          onChange={(e)=> r && setAllocRows(prev => normalizeAlloc(prev, r.name, Number(e.target.value)))}
                          className="w-16 bg-zinc-900 border border-zinc-700 rounded px-2 py-1"
                        />
                        <span>%</span>
                      </div>
                      <div className="col-span-2 text-right tabular-nums">
                        {allocPreview[r?.name ?? ""] ?? 0} <span className="opacity-70">pcs</span>
                      </div>
                      <label className="col-span-2 flex items-center gap-2 justify-end cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={!!r?.locked}
                          onChange={(e)=> r && setAllocRows(prev => prev.map(x => x.name===r.name ? { ...x, locked: e.target.checked } : x))}
                        />
                        <span className="opacity-80">lock</span>
                      </label>
                    </div>
                  ))
                ) : (
                  <div className="opacity-70 text-sm">Belum ada subtag untuk tag ini.</div>
                )}
              </div>

              <div className="p-4 flex items-center justify-end gap-3 border-t border-white/10">
                <button
                  className="px-4 py-2 rounded bg-zinc-700 hover:bg-zinc-600"
                  onClick={() => {
                    if (allocRows.length === 0) return;
                    const eq = Math.floor(100 / allocRows.length);
                    const eqRows = allocRows.map((r,i)=>({ ...r, pct: eq + (i===0 ? (100 - eq*allocRows.length) : 0), locked:false }));
                    setAllocRows(eqRows);
                  }}
                >
                  Reset Equal
                </button>
                <button
                  disabled={allocRows.length===0 || allocTotalPct!==100}
                  className={`px-4 py-2 rounded ${allocRows.length && allocTotalPct===100 ? "bg-emerald-600 hover:bg-emerald-500" : "bg-zinc-700 cursor-not-allowed"}`}
                  onClick={saveAllocation}
                >
                  Save Allocation
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="mt-4 flex justify-end gap-2">
          <button
            className="px-4 py-1 border-4 text-2xl active:translate-y-1"
            onClick={() => onClose(false)}
          >
            Cancel
          </button>
          <button
            className="bg-[#FFDF0F] text-[#262626] text-2xl px-4 py-1 active:translate-y-1 disabled:opacity-60"
            disabled={!tagValid || !subtagValid || saving}
            onClick={handleSave}
          >
            {saving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
