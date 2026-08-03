// build.js — runs automatically on every Netlify deploy (see netlify.toml).
// Fetches the live Google Sheet and writes one static, crawlable HTML page
// per person (e.g. rokitansky.html) into the repo root, next to index.html.
// No dependencies — uses only Node's built-in modules so Netlify never needs
// an npm install step.

const https = require("https");
const fs = require("fs");
const path = require("path");

// Same Sheet ID as the one baked into index.html's SHEET_ID constant.
const SHEET_ID = "1PDrffy15LXTZ4hvomaXcyXrDeomxQFdsFktTAvUrL3Q";
const SITE_TITLE = "Who Found It?";

function fetchCsv(sheetName) {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetName)}`;
  return new Promise((resolve, reject) => {
    https.get(url, (res) => {
      if (res.statusCode !== 200) {
        reject(new Error(`Failed to fetch ${sheetName}: HTTP ${res.statusCode}`));
        return;
      }
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(data));
    }).on("error", reject);
  });
}

// Minimal RFC4180 CSV parser: handles quoted fields, embedded commas, and
// escaped "" quotes. Returns an array of row objects keyed by the header row.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { rows.push(row); row = []; };

  while (i < text.length) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    } else {
      if (c === '"') { inQuotes = true; i++; continue; }
      if (c === ',') { pushField(); i++; continue; }
      if (c === '\r') { i++; continue; }
      if (c === '\n') { pushField(); pushRow(); i++; continue; }
      field += c; i++; continue;
    }
  }
  if (field.length || row.length) { pushField(); pushRow(); }

  const header = rows.shift() || [];
  return rows
    .filter((r) => r.some((v) => v && v.trim() !== ""))
    .map((r) => {
      const obj = {};
      header.forEach((h, idx) => { obj[h.trim()] = (r[idx] || "").trim(); });
      return obj;
    });
}

function yearLabel(y) {
  if (y === "" || y === null || y === undefined) return null;
  const n = Number(y);
  if (isNaN(n)) return null;
  return n < 0 ? `${-n} BC` : `${n}`;
}

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");
}

function makeDescription(bio) {
  let text = (bio || "").trim();
  if (text.length > 155) text = text.slice(0, 152).split(" ").slice(0, -1).join(" ") + "...";
  return esc(text);
}

const PAGE_TEMPLATE = ({ id, name, years, field, bio, eponyms, sources }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(name)} (${esc(years)}) — ${SITE_TITLE}</title>
<meta name="description" content="${makeDescription(bio)}">
<link rel="canonical" href="index.html#${esc(id)}">
<style>
  body{ background:#f7f3ea; color:#2b2620; font-family:Georgia,'Iowan Old Style',serif;
        max-width:760px; margin:0 auto; padding:40px 24px; line-height:1.7; }
  a{ color:#7a2e2e; }
  h1{ color:#7a2e2e; margin-bottom:4px; }
  .meta{ color:#5c5346; font-size:14.5px; margin-bottom:24px; }
  h2{ font-size:13px; text-transform:uppercase; letter-spacing:1.5px; color:#a9812f;
      border-bottom:1px solid #ded4c0; padding-bottom:6px; margin-top:32px; }
  .eponym{ border-left:4px solid #7a2e2e; padding:10px 14px; margin-bottom:12px; background:#fffdf8; }
  .eponym h3{ margin:0 0 4px 0; font-size:15.5px; color:#7a2e2e; }
  .eponym p{ margin:0; font-size:13.5px; color:#5c5346; }
  .back{ display:inline-block; margin-top:32px; font-size:14px; }
  .sources{ font-size:12px; color:#5c5346; font-style:italic; margin-top:24px; }
</style>
</head>
<body>
  <h1>${esc(name)}</h1>
  <div class="meta">${esc(years)} · ${esc(field)}</div>

  <p>${esc(bio)}</p>

  <h2>Eponyms (${eponyms.length})</h2>
  ${eponyms.length
    ? eponyms.map((e) => `<div class="eponym"><h3>${esc(e.name)}</h3><p>${esc(e.desc)}</p></div>`).join("")
    : "<p><em>No eponyms recorded yet.</em></p>"}

  <p class="sources">Sources: ${sources.length ? esc(sources.join(" · ")) : "—"}</p>

  <a class="back" href="index.html#${esc(id)}">&larr; Open in the full interactive site (map, search, timeline)</a>
</body>
</html>
`;

async function main() {
  console.log("Fetching People / Eponyms / Sources from Google Sheet...");
  const [peopleCsv, eponymCsv, sourceCsv] = await Promise.all([
    fetchCsv("People"),
    fetchCsv("Eponyms"),
    fetchCsv("Sources"),
  ]);

  const peopleRows = parseCsv(peopleCsv);
  const eponymRows = parseCsv(eponymCsv);
  const sourceRows = parseCsv(sourceCsv);

  const people = peopleRows
    .filter((r) => r.id && r.name)
    .map((r) => ({
      id: r.id,
      name: r.name,
      years: `${yearLabel(r.birth_year) ?? "?"} – ${r.death_year ? yearLabel(r.death_year) : "present"}`,
      field: r.field || "",
      bio: r.bio || "",
      eponyms: [],
      sources: [],
    }));

  const byId = {};
  people.forEach((p) => (byId[p.id] = p));

  eponymRows.forEach((r) => {
    if (byId[r.person_id] && r.eponym_name) {
      byId[r.person_id].eponyms.push({ name: r.eponym_name, desc: r.description || "" });
    }
  });
  sourceRows.forEach((r) => {
    if (byId[r.person_id] && r.source) {
      byId[r.person_id].sources.push(r.source);
    }
  });

  let written = 0;
  for (const p of people) {
    const outPath = path.join(__dirname, `${p.id}.html`);
    fs.writeFileSync(outPath, PAGE_TEMPLATE(p), "utf-8");
    written++;
  }
  console.log(`Wrote ${written} static person page(s).`);
}

main().catch((err) => {
  console.error("build.js failed:", err.message);
  // Don't fail the whole Netlify deploy just because the Sheet fetch hiccuped —
  // the interactive index.html still works fine on its own either way.
  process.exit(0);
});
