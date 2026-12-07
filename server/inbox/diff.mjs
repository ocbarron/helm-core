const line = c => ({ id: c.id, who: c.who, subj: String(c.subj || '').slice(0, 140), box: c.box, by: c.producer?.box });

export function diff(legacy, tiered, fresh = new Set(tiered.map(c => c.id))) {
  const L = new Map(legacy.map(c => [c.id, c])), T = new Map(tiered.map(c => [c.id, c]));
  const bySource = {}, byTier = {}, disagree = [], missedReply = [];
  let both = 0, agree = 0, freshBoth = 0, freshAgree = 0;
  for (const [id, t] of T) {
    const l = L.get(id);
    if (!l) continue;
    both++;
    const same = l.box === t.box;
    if (same) agree++;
    if (fresh.has(id)) {
      freshBoth++; if (same) freshAgree++;
      const s = (bySource[t.src] ||= { n: 0, agree: 0 }); s.n++; if (same) s.agree++;
      const k = t.producer?.box || 'default';
      const b = (byTier[k] ||= { n: 0, agree: 0 }); b.n++; if (same) b.agree++;
      if (!same) disagree.push({ ...line(t), sonnet: l.box });
    }
    if (l.box === 'reply' && t.box !== 'reply') missedReply.push({ ...line(t), sonnet: 'reply', fresh: fresh.has(id) });
  }
  const onlySonnet = [...L.values()].filter(l => !T.has(l.id));
  return {
    matched: both, agree, freshMatched: freshBoth, freshAgree,
    freshAgreePct: freshBoth ? Math.round(100 * freshAgree / freshBoth) : null,
    bySource, byTier, disagree, missedReply,

    onlySonnet: onlySonnet.map(line), onlyTiered: [...T.values()].filter(t => !L.has(t.id)).map(line),
  };
}
