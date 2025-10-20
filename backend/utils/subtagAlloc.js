const fs = require("fs");
const path = require("path");

const allocPath = path.join(__dirname, "subtag_allocation.json");

function readAlloc() {
  if (!fs.existsSync(allocPath)) {
    return { tags: {} }; // default
  }
  try {
    const raw = fs.readFileSync(allocPath, "utf8");
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return { tags: {} };
    if (!parsed.tags || typeof parsed.tags !== "object") parsed.tags = {};
    return parsed;
  } catch (e) {
    console.error("readAlloc failed", e);
    return { tags: {} };
  }
}

function writeAlloc(data) {
  fs.writeFileSync(allocPath, JSON.stringify(data, null, 2));
}


function largestRemainderToTotal(rows, targetTotal) {
  // rows: [{name, base}] base >= 0 (float); hasil integer sum = targetTotal
  const tmp = rows.map(r => {
    const floor = Math.floor(r.base);
    return { ...r, floor, frac: r.base - floor };
  });
  let used = tmp.reduce((a, r) => a + r.floor, 0);
  let remain = Math.max(0, targetTotal - used);

  tmp.sort((a, b) => b.frac - a.frac);
  const out = Object.fromEntries(tmp.map(r => [r.name, r.floor]));
  for (let i = 0; i < remain; i++) {
    const n = tmp[i % tmp.length].name;
    out[n] = (out[n] || 0) + 1;
  }
  return out;
}

function planCountsFromPercent(percentMap, amount) {
  const rows = Object.entries(percentMap).map(([name, pct]) => ({
    name,
    base: (Number(pct || 0) * Number(amount || 0)) / 100,
  }));
  return largestRemainderToTotal(rows, Number(amount || 0));
}

module.exports = {
  readAlloc,
  writeAlloc,
  planCountsFromPercent,
  largestRemainderToTotal,
};
