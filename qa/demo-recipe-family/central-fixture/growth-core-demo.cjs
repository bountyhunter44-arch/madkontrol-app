const crypto = require('node:crypto');
const cities = { 'København': [55.6761, 12.5683], 'Aarhus': [56.1629, 10.2039], 'Odense': [55.4038, 10.4024], 'Aalborg': [57.0488, 9.9217], 'Esbjerg': [55.4765, 8.4594], 'Vejle': [55.7113, 9.5364], 'Kolding': [55.4904, 9.4722], 'Randers': [56.4607, 10.0364] };
const industries = { restaurant: { label: 'Restauranter', tag: '["amenity"="restaurant"]', modules: ['madkontrollen', 'regnskab', 'pos', 'recipes', 'workforce'] }, cafe: { label: 'Caféer', tag: '["amenity"="cafe"]', modules: ['madkontrollen', 'regnskab', 'pos'] }, bakery: { label: 'Bagerier', tag: '["shop"="bakery"]', modules: ['madkontrollen', 'regnskab', 'lagerkontrol'] }, shop: { label: 'Butikker', tag: '["shop"]["shop"!="vacant"]', modules: ['regnskab', 'pos', 'lagerkontrol'] }, hotel: { label: 'Hoteller', tag: '["tourism"="hotel"]', modules: ['regnskab', 'workforce'] } };
const id = () => crypto.randomUUID();
const stamp = () => new Date().toISOString();
const text = (value, max = 2000) => {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new Error('Ugyldigt eller manglende tekstfelt.');
  return value.trim();
};
function publicUrl(value) {
  const url = new URL(value);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !['', '80', '443'].includes(url.port)) throw new Error('Brug en offentlig HTTP/HTTPS-adresse uden login eller specialport.');
  return url;
}
function researchQuery(city, industry) {
  if (!cities[city] || !industries[industry]) throw new Error('Vælg en understøttet by og branche.');
  const [lat, lon] = cities[city];
  return `[out:json][timeout:25];nwr${industries[industry].tag}["name"](around:5000,${lat},${lon});out center tags 40;`;
}
function normalizeProspects(elements, city, industry, products) {
  if (!Array.isArray(elements)) throw new Error('Virksomhedskilden returnerede et ugyldigt svar.');
  const found = new Map();
  for (const entry of elements.slice(0, 40)) {
    const tags = entry.tags || {}; if (!tags.name) continue;
    let website = '';
    try { const raw = tags.website || tags['contact:website']; if (raw) website = publicUrl(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw).href; } catch { /* Invalid public links are omitted. */ }
    const match = industries[industry].modules.filter(moduleId => products.some(p => p.id === moduleId));
    const reasons = [`Registreret som ${industries[industry].label.toLowerCase()} i OpenStreetMap.`, 'Produktbehov og købsinteresse er endnu ikke bekræftet.'];
    const key = (website ? new URL(website).hostname.replace(/^www\./, '') : tags.name.toLocaleLowerCase('da') + ':' + (tags['addr:street'] || city));
    if (found.has(key)) continue;
    found.set(key, { id: `osm-${entry.type}-${entry.id}`, name: String(tags.name).slice(0, 200), city: tags['addr:city'] || city, industry, website, address: [tags['addr:street'], tags['addr:housenumber']].filter(Boolean).join(' '), source: `https://www.openstreetmap.org/${entry.type}/${entry.id}`, observedAt: stamp(), modules: match, score: 50 + (website ? 15 : 0) + (tags['addr:street'] ? 5 : 0), reasons, stage: 'research', note: '', interestConfirmed: false });
  }
  return [...found.values()];
}
function mergeProspects(existing, incoming) {
  const result = new Map(existing.map(item => [item.id, item]));
  for (const item of incoming) {
    const old = [...result.values()].find(row => row.id === item.id || (row.website && item.website && new URL(row.website).hostname.replace(/^www\./, '') === new URL(item.website).hostname.replace(/^www\./, '')));
    if (old) result.set(old.id, { ...old, ...item, id: old.id, stage: old.stage, note: old.note, interestConfirmed: old.interestConfirmed });
    else result.set(item.id, item);
  }
  return [...result.values()].slice(-2000);
}
const benefits = {
  pos: { audience: 'restauranter, cafeer, butikker og foodtrucks', keyword: 'kassesystem til restaurant', hook: 'Få styr på salget ved kassen', problem: 'Produkter, betalinger og kvitteringer skal være nemme at holde styr på i en travl hverdag.', detail: 'Madkontrollen POS er vores kassemodul. Se produktfunktioner og aftal en gennemgang af jeres betalingsbehov.' },
  koerselskontrol: { audience: 'håndværkere, servicefirmaer og selvstændige med erhvervskørsel', keyword: 'digital kørebog til erhverv', hook: 'Få overblik over virksomhedens kørsel', problem: 'Ture og kilometer skal dokumenteres, også når arbejdsdagen er travl.', detail: 'Kørselskontrollen samler kørsel og dokumentation. Se funktionerne og vurder dem ud fra jeres behov.' },
  madkontrollen: { audience: 'restauranter, caféer og fødevarevirksomheder', keyword: 'digital egenkontrol', hook: 'Få overblik over din egenkontrol', problem: 'Daglige rutiner, risikoanalyse og dokumentation skal hænge sammen.', detail: 'Madkontrollen samler rutiner, rapporter og fødevaredokumentation. Start med faglig onboarding til din virksomheds aktiviteter.' },
  regnskab: { audience: 'mindre virksomheder', keyword: 'regnskabsprogram til små virksomheder', hook: 'Saml virksomhedens regnskab ét sted', problem: 'Bilag, fakturaer og afstemning bliver lettere at overskue med en samlet arbejdsgang.', detail: 'EWCP Regnskab samler bilag, fakturering, bankafstemning, moms og rapportering.' }
};
function createCampaign(product, channel, audience = '', options = {}) {
  if (!['social', 'landing', 'article'].includes(channel)) throw new Error('Ukendt indholdstype.');
  const info = benefits[product.id] || { audience: 'virksomheder med relevante behov', keyword: product.name.toLowerCase(), hook: product.name, problem: product.description, detail: product.description };
  const target = audience.trim() || info.audience;
  const tracking = new URL(product.purchaseUrl); tracking.searchParams.set('utm_source', 'ewcp_salgscenter'); tracking.searchParams.set('utm_medium', channel === 'social' ? 'organic_social' : 'organic_content'); tracking.searchParams.set('utm_campaign', product.id); const campaignId = options.id || id(); tracking.searchParams.set('utm_content', campaignId);
  const body = channel === 'social' ? `${info.hook}\n\nTil ${target}.\n${info.problem}\n\n${info.detail}\n\nSe funktionerne, og vurder om modulet passer til din virksomhed:\n${tracking.href}` : `${info.hook}\n\nHvem er det relevant for?\n${target}.\n\nHvilken opgave hjælper modulet med?\n${info.problem}\n\nSådan kommer du i gang\n${info.detail}\n${(product.features || []).map(f => '• ' + f).join('\n')}\n\nHvad skal du kontrollere inden køb?\nGennemgå funktioner, adgang og vilkår på produktsiden. ${product.id === 'madkontrollen' ? 'Den faglige onboarding er obligatorisk.' : 'Kontrollér, at funktionerne understøtter din virksomheds arbejdsgange.'}\n\nSe modulet: ${tracking.href}`;
  return { id: campaignId, productId: product.id, channel, title: info.hook, audience: target, keyword: info.keyword, description: info.detail.slice(0, 155), body, purchaseUrl: tracking.href, createdAt: options.at || stamp(), status: 'draft', method: 'Produktskabelon · ingen betalt AI', sources: ['EWCP kanonisk modulkatalog', product.purchaseUrl], note: '', salesReadyAtCreation: product.salesReady === true };
}
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function campaignHtml(campaign) {
  return `<!doctype html><html lang="da"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(campaign.title)} | EWCP</title><meta name="description" content="${escapeHtml(campaign.description)}"><style>body{font:18px/1.8 system-ui;max-width:800px;margin:60px auto;padding:24px;color:#193e35}h1{line-height:1.2}p{white-space:pre-line}a{color:#1b6953}</style></head><body><header>EWCP</header><main><h1>${escapeHtml(campaign.title)}</h1><p>${escapeHtml(campaign.body)}</p><a href="${escapeHtml(campaign.purchaseUrl)}">Se funktioner og købsvilkår →</a></main></body></html>`;
}
function attrs(tag) { return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m => [m[1].toLowerCase(), m[2] ?? m[3] ?? m[4]])); }
const strip = html => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function analyzeHtml(html, url, headers = {}) {
  const title = strip(html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '');
  const metas = [...html.matchAll(/<meta\b[^>]*>/gi)].map(m => attrs(m[0]));
  const description = metas.find(m => m.name?.toLowerCase() === 'description')?.content || '';
  const canonical = [...html.matchAll(/<link\b[^>]*>/gi)].map(m => attrs(m[0])).find(m => m.rel?.toLowerCase().split(/\s+/).includes('canonical'))?.href || '';
  const h1 = [...html.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)].map(m => strip(m[1]));
  const robots = (metas.filter(m => ['robots', 'googlebot'].includes(m.name?.toLowerCase())).map(m => m.content).join(' ') + ' ' + (headers['x-robots-tag'] || '')).toLowerCase();
  const images = [...html.matchAll(/<img\b[^>]*>/gi)].map(m => attrs(m[0]));
  const checks = [
    { id: 'https', name: 'Sikker HTTPS-adresse', ok: new URL(url).protocol === 'https:', fix: 'Brug HTTPS på alle offentlige sider.' },
    { id: 'title', name: 'Beskrivende sidetitel', ok: title.length > 0, fix: 'Tilføj en unik title, der beskriver modul og målgruppe.' },
    { id: 'description', name: 'Metabeskrivelse', ok: description.length > 0, fix: 'Skriv en kort, præcis beskrivelse af sidens værdi.' },
    { id: 'canonical', name: 'Canonical-adresse', ok: Boolean(canonical), fix: 'Angiv den foretrukne URL ved dubletter og kampagneparametre.' },
    { id: 'h1', name: 'Hovedoverskrift i HTML', ok: h1.some(Boolean), fix: 'Tilføj en tydelig hovedoverskrift i den serverede HTML.' },
    { id: 'indexable', name: 'Ingen noindex-direktiv', ok: !/\bnoindex\b/.test(robots), fix: 'Fjern utilsigtet noindex fra sider, der skal kunne indekseres.' },
    { id: 'viewport', name: 'Mobil viewport', ok: metas.some(m => m.name?.toLowerCase() === 'viewport'), fix: 'Tilføj viewport og kontrollér mobilvisningen.' },
    { id: 'language', name: 'Sprog angivet', ok: Boolean(attrs(html.match(/<html\b[^>]*>/i)?.[0] || '').lang), fix: 'Angiv sidens sprog med html lang.' },
    { id: 'alt', name: 'Billeder med alt-attribut', ok: images.every(m => 'alt' in m), fix: 'Tilføj beskrivende alt-tekst; dekorative billeder må have tom alt.' }
  ];
  return { url, title, description, canonical, headings: h1, imageCount: images.length, checks, score: Math.round(checks.filter(c => c.ok).length / checks.length * 100), limitation: 'Teknisk tjek af hentet HTML. Scoren er ikke en Google-placering. JavaScript-rendering, indholdskvalitet og faktiske søgepositioner er ikke målt.' };
}

module.exports={cities,industries,id,stamp,text,publicUrl,researchQuery,normalizeProspects,mergeProspects,createCampaign,escapeHtml,campaignHtml,analyzeHtml};
