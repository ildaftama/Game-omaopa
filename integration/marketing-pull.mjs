// Metrik marketing harian (owner 2026-12-15): Meta Ads + Instagram @omaopacakery_jateng + Google Business Profile
// (Google Maps) 30 outlet. Hanya MEMBACA dari Meta & Google, lalu menimpa SATU dokumen privat di Firestore
// (forecastPlans/reference_00000000000000a0_0, kind 'marketing') yang dibaca halaman /marketing.
// Token tidak pernah dicetak. Pemakaian:
//   node integration/marketing-pull.mjs                  -> tarik + simpan ke Firestore (GitHub Actions)
//   node integration/marketing-pull.mjs --out file.json  -> tarik + simpan ke file lokal (uji)
// Rahasia (env): META_TOKEN, GBP_CLIENT_ID, GBP_CLIENT_SECRET, GBP_REFRESH_TOKEN, + FIREBASE_SYNC_* untuk simpan.
// --local-secrets membaca token dari meta-api/.meta-token.json dan gbp-api/ (folder induk repo, hanya di laptop owner).
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { signIn, readSmallDoc, writeSmallDoc } from './pack-forecast-reference.mjs';
import { TX_KEY } from './esb-transactions.mjs';
import { LOST_DAILY_KEY } from './lost-daily.mjs';

export const MARKETING_KEY = 'reference_00000000000000a0_0';
// Arsip permanen performa harian Google (owner 16 Des): Google hanya memberi ±540 hari ke belakang, jadi hari
// paling lama hilang tiap pagi. Arsip menyimpan semua hari yang pernah ditarik (angka terbaru Google menimpa),
// sehingga perbandingan tahun ke tahun tetap utuh. Dibaca halaman /marketing untuk hari sebelum jendela Google.
export const ARCHIVE_KEY = 'reference_00000000000000a1_0';
const ARCHIVE_FLOOR = '2025-06-23';   // hari pertama arsip (dibuat 16 Des 2026)
const GRAPH = 'https://graph.facebook.com/v23.0';
// Wilayah outlet: Jawa Tengah (Area 2 Solo Raya, Area 3 Semarang, sebagian Area 1) dan DI Yogyakarta (Area 1).
export const REG_IDX = { 'Central Java': 0, 'Special Region of Yogyakarta': 1 };
export const inServiceArea = city => /, (Central Java|Special Region of Yogyakarta)$/.test(city);
const IG_USER = process.env.MARKETING_IG || 'omaopacakery_jateng';
const SINCE = '2025-01-01';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const iso = d => d.toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5);
export const addDays = (s, n) => { const d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
export const wibToday = () => iso(new Date(Date.now() + 7 * 3600e3));
const log = (...a) => console.log(...a);

// ---------- HTTP ----------
async function getJson(url, { headers = {}, retries = 4, allowFail = false } = {}) {
  for (let i = 0; ; i++) {
    let r, body;
    try { r = await fetch(url, { headers, signal: AbortSignal.timeout(60000) }); body = await r.json().catch(() => ({})); }
    catch (e) { if (i < retries) { await sleep(4000 * (i + 1)); continue; } if (allowFail) return { _error: 'koneksi' }; throw Error('Koneksi gagal'); }
    if (r.ok) return body;
    const err = body.error || {}, code = err.code;
    const rate = r.status === 429 || r.status >= 500 || [4, 17, 32, 613, 80000, 80001, 80002, 80004].includes(code);
    if (rate && i < retries) { await sleep((r.status === 429 || code ? 30000 : 5000) * (i + 1)); continue; }
    const msg = `HTTP ${r.status} ${err.status || code || ''}: ${String(err.message || '').slice(0, 160)}`;
    if (allowFail) return { _error: msg };
    throw Error(msg);
  }
}

// ---------- Meta ----------
export function meta(token) {
  const get = (p, params = {}, opt) => getJson(`${GRAPH}/${p}?${new URLSearchParams({ ...params, access_token: token })}`, opt);
  const all = async (p, params) => { let page = await get(p, params), rows = [...(page.data || [])]; while (page.paging?.next) { page = await getJson(page.paging.next); rows.push(...(page.data || [])); } return rows; };
  return { get, all };
}
export const num = v => (v === undefined || v === null || v === '' ? 0 : Number(v));
export const AG_KEYS = ['13-17', '18-24', '25-34', '35-44', '45-54', '55-64', '65+'].flatMap(a => ['female', 'male', 'unknown'].map(g => a + '|' + g));
export const act = (r, t) => num((r.actions || []).find(a => a.action_type === t)?.value);

async function pullMeta(token, prev, until) {
  const m = meta(token), out = { ads: { accounts: [], monthly: [], daily: [], campaigns: [], ads: [], demo: [], region: [], dayReg: {} }, ig: null };
  // Iklan: per bulan (akun & kampanye) sejak 2025 + harian 120 hari terakhir.
  const accts = await m.all('me/adaccounts', { fields: 'id,name,currency,account_status', limit: 100 });
  const F = 'campaign_name,objective,spend,impressions,reach,clicks,inline_link_clicks,actions';
  for (const a of accts) {
    out.ads.accounts.push({ id: a.id, name: a.name, currency: a.currency });
    const tr = JSON.stringify({ since: SINCE, until });
    const acc = await m.all(`${a.id}/insights`, { level: 'account', time_increment: 'monthly', time_range: tr, fields: F, limit: 500 });
    for (const r of acc) out.ads.monthly.push({ m: r.date_start.slice(0, 7), acc: a.id, spend: num(r.spend), imp: num(r.impressions), reach: num(r.reach), clicks: num(r.clicks), link: num(r.inline_link_clicks), eng: act(r, 'post_engagement'), msg: act(r, 'onsite_conversion.messaging_conversation_started_7d') });
    const camp = await m.all(`${a.id}/insights`, { level: 'campaign', time_increment: 'monthly', time_range: tr, fields: F, limit: 500 });
    for (const r of camp) out.ads.campaigns.push({ m: r.date_start.slice(0, 7), acc: a.id, name: r.campaign_name, obj: r.objective, spend: num(r.spend), imp: num(r.impressions), reach: num(r.reach), link: num(r.inline_link_clicks), eng: act(r, 'post_engagement'), msg: act(r, 'onsite_conversion.messaging_conversation_started_7d') });
    const day = await m.all(`${a.id}/insights`, { level: 'account', time_increment: 1, time_range: JSON.stringify({ since: addDays(until, -400), until }), fields: 'spend,impressions,inline_link_clicks,actions', limit: 500 });
    // Chat per hari (owner 21 Des): msg = semua chat dari iklan; cs/cm = belanja & chat khusus iklan bertujuan chat (untuk biaya per chat yang jujur).
    const CHAT = 'onsite_conversion.messaging_conversation_started_7d', chatDay = {};
    try {
      for (const r of await m.all(`${a.id}/insights`, { level: 'account', time_increment: 1, time_range: JSON.stringify({ since: addDays(until, -400), until }), fields: 'spend,actions', limit: 500,
        filtering: JSON.stringify([{ field: 'adset.optimization_goal', operator: 'IN', value: ['REPLIES', 'CONVERSATIONS'] }]) })) chatDay[r.date_start] = [num(r.spend), act(r, CHAT)];
    } catch (e) { log('Belanja iklan chat dilewati: ' + e.message); }
    for (const r of day) { const c = chatDay[r.date_start]; out.ads.daily.push({ d: r.date_start, spend: num(r.spend), imp: num(r.impressions), link: num(r.inline_link_clicks), msg: act(r, CHAT), ...(c ? { cs: c[0], cm: c[1] } : {}) }); }
    // Per iklan (owner 2026-12-15: iklan bisa diklik seperti postingan IG): angka per bulan + materi iklannya.
    const adRows = await m.all(`${a.id}/insights`, { level: 'ad', time_increment: 'monthly', time_range: tr, fields: 'ad_id,ad_name,adset_name,campaign_name,objective,spend,impressions,reach,inline_link_clicks,actions', limit: 500 });
    const byAd = {};
    for (const r of adRows) {
      const o = (byAd[r.ad_id] ||= { id: r.ad_id, acc: a.id, name: r.ad_name, camp: r.campaign_name, set: r.adset_name, obj: r.objective, mo: {} });
      o.mo[r.date_start.slice(0, 7)] = [num(r.spend), num(r.impressions), num(r.reach), num(r.inline_link_clicks), act(r, 'post_engagement'), act(r, 'onsite_conversion.messaging_conversation_started_7d')];
    }
    const ids = Object.keys(byAd);
    for (let i = 0; i < ids.length; i += 40) {
      const res = await m.get(`${a.id}/ads`, { fields: 'id,effective_status,created_time,updated_time,adset{end_time},creative.thumbnail_width(480).thumbnail_height(480){thumbnail_url,image_url,body,title,call_to_action_type,instagram_permalink_url,effective_object_story_id,object_type,video_id}', limit: 50, filtering: JSON.stringify([{ field: 'id', operator: 'IN', value: ids.slice(i, i + 40) }]) }, { allowFail: true });
      if (res._error) { log('Materi iklan belum bisa diambil: ' + res._error); break; }
      for (const v of res.data || []) {
        const id = v.id, o = byAd[id], c = v.creative || {}; if (!o) continue;
        const story = c.effective_object_story_id || '';
        Object.assign(o, { status: v.effective_status || '', created: (v.created_time || '').slice(0, 10), upd: (v.updated_time || '').slice(0, 10), end: (v.adset?.end_time || '').slice(0, 10), thumb: c.image_url || c.thumbnail_url || '', body: String(c.body || '').slice(0, 1000), title: String(c.title || '').slice(0, 120), cta: c.call_to_action_type || '', type: c.video_id ? 'video' : (c.object_type || '').toLowerCase(), ig: c.instagram_permalink_url || '', fb: story ? 'https://www.facebook.com/' + story.replace('_', '/posts/') : '' });
      }
    }
    // Tanggal tayang pertama (d1) & terakhir (d2) per iklan (owner 18 Des: filter Iklan dihentikan + kapan berhentinya).
    try {
      const bln = [...new Set(adRows.filter(r => num(r.spend) > 0).map(r => r.date_start.slice(0, 7)))].sort();
      for (const mo of bln) {
        const [y, mm] = mo.split('-').map(Number), akhir = new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
        const rows = await m.all(`${a.id}/insights`, { level: 'ad', time_increment: 1, time_range: JSON.stringify({ since: mo + '-01', until: akhir < until ? akhir : until }),
          filtering: JSON.stringify([{ field: 'spend', operator: 'GREATER_THAN', value: 0 }]), fields: 'ad_id,spend', limit: 500 });
        for (const r of rows) { const o = byAd[r.ad_id]; if (!o || !(num(r.spend) > 0)) continue; const d = r.date_start; if (!o.d1 || d < o.d1) o.d1 = d; if (!o.d2 || d > o.d2) o.d2 = d; }
      }
    } catch (e) { log('Tanggal tayang per iklan dilewati: ' + e.message); }
    // Demografi iklan (owner 2026-12-15: audiens per konten): umur x gender & provinsi, per iklan (seluruh masa
    // tayang) dan per bulan untuk akun. Angka: [tayangan, klik link, belanja]. Jangkauan tidak bisa dijumlah per segmen.
    const seg = async (level, bd, extra = {}) => { try { return await m.all(`${a.id}/insights`, { level, breakdowns: bd, time_range: tr, fields: (level === 'ad' ? 'ad_id,' : '') + 'spend,impressions,inline_link_clicks', limit: 500, ...extra }); } catch (e) { log('Demografi iklan (' + bd + ') dilewati: ' + e.message); return []; } };
    const v3 = r => [num(r.impressions), num(r.inline_link_clicks), Math.round(num(r.spend))];
    // Per iklan ringkas: ag = [tayangan, klik] berurutan menurut AG_KEYS; rg = 6 provinsi teratas [nama, tayangan, klik].
    for (const r of await seg('ad', 'age,gender')) { const o = byAd[r.ad_id], j = AG_KEYS.indexOf(r.age + '|' + r.gender); if (o && j >= 0) { o.ag ||= new Array(AG_KEYS.length * 2).fill(0); o.ag[j * 2] = num(r.impressions); o.ag[j * 2 + 1] = num(r.inline_link_clicks); } }
    for (const r of await seg('ad', 'region')) { const o = byAd[r.ad_id]; if (o && num(r.impressions)) (o.rg ||= []).push([r.region, num(r.impressions), num(r.inline_link_clicks), Math.round(num(r.spend))]); }
    for (const o of Object.values(byAd)) { if (o.rg) o.rg = o.rg.sort((x, y) => y[1] - x[1]).slice(0, 6); if (o.ag && !o.ag.some(Boolean)) delete o.ag; }
    for (const r of await seg('account', 'age,gender', { time_increment: 'monthly' })) out.ads.demo.push([r.date_start.slice(0, 7), r.age + '|' + r.gender, ...v3(r)]);
    for (const r of await seg('account', 'region', { time_increment: 'monthly' })) out.ads.region.push([r.date_start.slice(0, 7), r.region, ...v3(r)]);
    // Belanja harian per wilayah (owner 2026-12-15: iklan vs transaksi outlet): [Jawa Tengah, DIY, luar wilayah outlet].
    for (const r of await seg('account', 'region', { time_increment: 1, time_range: JSON.stringify({ since: addDays(until, -400), until }) })) {
      const sp = num(r.spend); if (!sp) continue; const k = REG_IDX[r.region] ?? 2, row = (out.ads.dayReg[r.date_start] ||= [0, 0, 0]); row[k] = Math.round(row[k] + sp);
    }
    out.ads.ads.push(...Object.values(byAd));
  }
  log(`Meta Ads: ${accts.length} akun, ${out.ads.monthly.length} baris bulanan, ${out.ads.campaigns.length} kampanye-bulan, ${out.ads.ads.length} iklan (${out.ads.ads.filter(x => x.thumb).length} bergambar)`);

  // Instagram: satu akun (default omaopacakery_jateng).
  const pages = await m.all('me/accounts', { fields: 'name,instagram_business_account{id,username,followers_count,media_count,follows_count}', limit: 100 });
  const ig = pages.map(p => p.instagram_business_account).find(x => x?.username === IG_USER);
  if (!ig) { log('Instagram: akun ' + IG_USER + ' tidak terlihat oleh token'); return out; }
  const reach = {};
  // Jangkauan harian: tarikan penuh sekali, lalu cukup 60 hari terakhir (sisanya dari dokumen sebelumnya).
  const start = prev?.meta?.ig?.reach ? addDays(until, -60) : SINCE;
  Object.assign(reach, prev?.meta?.ig?.reach || {});
  for (let a = start; a <= until; a = addDays(a, 28)) {
    const b = addDays(a, 27) > until ? until : addDays(a, 27);
    const r = await m.get(`${ig.id}/insights`, { metric: 'reach', period: 'day', since: a, until: addDays(b, 1) }, { allowFail: true });
    for (const s of r.data || []) for (const v of s.values || []) reach[v.end_time.slice(0, 10)] = num(v.value);
  }
  // Postingan sejak 2025; insight diperbarui untuk postingan 45 hari terakhir, sisanya dari dokumen sebelumnya.
  const old = new Map((prev?.meta?.ig?.posts || []).map(p => [p.id, p]));
  const posts = [];
  let page = await m.get(`${ig.id}/media`, { fields: 'id,timestamp,media_type,media_product_type,caption,like_count,comments_count,permalink,media_url,thumbnail_url', limit: 100 });
  for (;;) {
    const batch = page.data || [];
    posts.push(...batch.filter(p => p.timestamp.slice(0, 10) >= SINCE));
    if (!batch.length || batch.at(-1).timestamp.slice(0, 10) < SINCE || !page.paging?.next) break;
    page = await getJson(page.paging.next);
  }
  const fresh = addDays(until, -45), outPosts = [];
  for (const p of posts) {
    const d = p.timestamp.slice(0, 10), o = old.get(p.id);
    const row = { id: p.id, d, t: p.media_product_type === 'REELS' ? 'reel' : p.media_type === 'CAROUSEL_ALBUM' ? 'carousel' : p.media_type === 'VIDEO' ? 'video' : 'foto', cap: (p.caption || '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 600), url: p.permalink, img: (p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url) || p.thumbnail_url || '', like: num(p.like_count), com: num(p.comments_count), reach: o?.reach ?? 0, views: o?.views ?? 0, saved: o?.saved ?? 0, shares: o?.shares ?? 0, inter: o?.inter ?? 0 };
    if (!o || d >= fresh) {
      for (const metric of ['reach,views,saved,shares,total_interactions', 'reach,saved,shares,total_interactions']) {
        const r = await m.get(`${p.id}/insights`, { metric }, { allowFail: true, retries: 2 });
        if (r._error) continue;
        for (const x of r.data || []) { const v = num(x.values?.[0]?.value); if (x.name === 'total_interactions') row.inter = v; else row[x.name] = v; }
        break;
      }
    }
    // Tautan video (owner 16 Des): bingkai reel dibaca AI di Buat iklan. Hanya 120 hari terakhir supaya dokumen tetap kecil;
    // tautan CDN Instagram kedaluwarsa dalam beberapa hari, jadi selalu diperbarui tiap tarikan pagi.
    if (p.media_type === 'VIDEO' && p.media_url && d >= addDays(until, -120)) row.vid = p.media_url;
    outPosts.push(row);
  }
  // Demografi akun (owner 2026-12-15). Instagram hanya memberi kondisi SAAT INI: followers, serta orang yang
  // dijangkau / berinteraksi pada minggu & bulan berjalan; per postingan organik tidak tersedia di API.
  // Riwayat per bulan dibangun sendiri: snapshot terakhir tiap bulan disimpan di hist.
  const dq = (metric, timeframe, breakdown) => m.get(`${ig.id}/insights`, { metric, period: 'lifetime', metric_type: 'total_value', timeframe, breakdown }, { allowFail: true, retries: 2 });
  const res = r => { const o = {}; for (const x of r.data?.[0]?.total_value?.breakdowns?.[0]?.results || []) o[x.dimension_values.join('|')] = num(x.value); return o; };
  const top = (o, n) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n));
  const dset = async (metric, tf) => {
    const ag = await dq(metric, tf, 'age,gender'); if (ag._error) { log(`  demografi ${metric}/${tf}: ${ag._error}`); return null; }
    const ci = await dq(metric, tf, 'city'), co = await dq(metric, tf, 'country');
    const cities = res(ci); let cin = 0, ctot = 0; for (const [c, v] of Object.entries(cities)) { ctot += v; if (inServiceArea(c)) cin += v; }
    // loc = [di Jawa Tengah & DIY, total kota yang terdata] (Instagram hanya memberi kota teratas).
    return { ag: res(ag), city: top(cities, 15), country: top(res(co), 8), loc: [cin, ctot] };
  };
  const demo = { at: until, fol: await dset('follower_demographics', 'this_month'), reachM: await dset('reached_audience_demographics', 'this_month'), reachW: await dset('reached_audience_demographics', 'this_week'), engM: await dset('engaged_audience_demographics', 'this_month'), engW: await dset('engaged_audience_demographics', 'this_week') };
  const mon = wibToday().slice(0, 7);
  demo.hist = { ...(prev?.meta?.ig?.demo?.hist || {}) };
  if (demo.fol || demo.reachM) demo.hist[mon] = { at: wibToday(), fol: demo.fol?.ag || null, reach: demo.reachM?.ag || null, eng: demo.engM?.ag || null };
  out.ig = { username: ig.username, followers: num(ig.followers_count), follows: num(ig.follows_count), media: num(ig.media_count), reach, posts: outPosts, demo,
    followersHist: { ...(prev?.meta?.ig?.followersHist || {}), [until]: num(ig.followers_count) } };
  log(`Instagram @${ig.username}: ${num(ig.followers_count)} followers, ${outPosts.length} postingan, ${Object.keys(reach).length} hari jangkauan`);
  return out;
}

// ---------- Google Business Profile ----------
const STAR = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const GM = ['BUSINESS_IMPRESSIONS_DESKTOP_MAPS', 'BUSINESS_IMPRESSIONS_DESKTOP_SEARCH', 'BUSINESS_IMPRESSIONS_MOBILE_MAPS', 'BUSINESS_IMPRESSIONS_MOBILE_SEARCH', 'BUSINESS_DIRECTION_REQUESTS', 'CALL_CLICKS', 'WEBSITE_CLICKS'];
// Interaksi lain (owner 15 Des: interaksi Google Maps per bulan): chat, klik menu, pesan makanan, booking.
// Merek = "Oma Opa" sebagai satu nama (owner 15 Des: jangan dipisah): oma opa, omaopa, oma & opa, oma opa cakery...
export const IS_BRAND = k => /oma\s*(&|dan|n|and)?\s*opa/i.test(k);
// Tab Pencarian (owner 16 Des): kata kunci yang menyebut produk andalan.
export const IS_MALMIL = k => /mal\s*mil/i.test(k), IS_OGURA = k => /ogura/i.test(k);
// Area sama dengan halaman (marketing.js areaOf): 3 Semarang/Salatiga/Ambarawa, 2 Solo Raya, 1 sisanya.
const areaIdx = l => { const c = `${l.city || ''} ${l.title || ''}`; return /semarang|salatiga|ambarawa/i.test(c) ? 2 : /surakarta|solo|sukoharjo|karanganyar|sragen|boyolali|nusukan/i.test(c) ? 1 : 0; };
const KWV = 2;
const GM_X = { BUSINESS_CONVERSATIONS: 'chat', BUSINESS_FOOD_MENU_CLICKS: 'menu', BUSINESS_FOOD_ORDERS: 'food', BUSINESS_BOOKINGS: 'book' };
const shortName = t => t.replace(/^Chiffon by Cisfon \| /, '').replace(/^Oma Opa Cakery /, '').replace(/ (Semarang|Solo|Jogja|Klaten|Magelang|Sukoharjo|Boyolali|Sragen|Salatiga)$/, '').trim();

async function gbpToken(env) {
  const r = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GBP_CLIENT_ID, client_secret: env.GBP_CLIENT_SECRET, refresh_token: env.GBP_REFRESH_TOKEN, grant_type: 'refresh_token' }) });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw Error('Login Google Business Profile gagal: ' + (j.error_description || j.error || r.status));
  return j.access_token;
}

async function pullGbp(env, until, prevG = null) {
  const tok = await gbpToken(env), H = { headers: { Authorization: 'Bearer ' + tok } };
  const pages = async (url, key) => { const out = []; let t = ''; do { const r = await getJson(url + (url.includes('?') ? '&' : '?') + (t ? 'pageToken=' + encodeURIComponent(t) : ''), { ...H, allowFail: true }); if (r._error) { log('  ! ' + r._error); break; } out.push(...(r[key] || [])); t = r.nextPageToken || ''; } while (t); return out; };
  const accounts = await pages('https://mybusinessaccountmanagement.googleapis.com/v1/accounts', 'accounts');
  const locs = [], seen = new Set();
  for (const a of accounts) {
    // Kelengkapan profil (owner 2026-12-15: diagnosa klik rute): jam buka, deskripsi, situs, telepon, kategori.
    const base = `https://mybusinessbusinessinformation.googleapis.com/v1/${a.name}/locations?pageSize=100&readMask=name,title,storefrontAddress,metadata,openInfo,latlng`;
    let list = await pages(base + ',regularHours,specialHours,profile,websiteUri,phoneNumbers,categories', 'locations');
    if (!list.length) list = await pages(base, 'locations');
    for (const l of list) {
      if (seen.has(l.name)) continue; seen.add(l.name);
      const prof = l.categories ? { hours: !!l.regularHours?.periods?.length, special: (l.specialHours?.specialHourPeriods || []).filter(p => { const e = p.endDate || p.startDate; return e && `${e.year}-${String(e.month).padStart(2, '0')}-${String(e.day).padStart(2, '0')}` >= addDays(until, -60); }).length, desc: (l.profile?.description || '').length, web: !!l.websiteUri, phone: !!l.phoneNumbers?.primaryPhone, cat: l.categories?.primaryCategory?.displayName || '', cats: (l.categories?.additionalCategories || []).length } : null;
      locs.push({ id: l.name.split('/')[1], acc: a.name, title: l.title, short: shortName(l.title), city: l.storefrontAddress?.locality || '', status: l.openInfo?.status || '', maps: l.metadata?.mapsUri || '', ...(l.latlng?.latitude ? { ll: [l.latlng.latitude, l.latlng.longitude] } : {}), ...(prof ? { prof } : {}) });
    }
  }
  // Performa harian 540 hari terakhir (batas Google ±18 bulan). Data Google tertinggal ±3 hari.
  const from = addDays(until, -540), days = [];
  for (let d = from; d <= until; d = addDays(d, 1)) days.push(d);
  const idx = Object.fromEntries(days.map((d, i) => [d, i]));
  const blank = () => days.map(() => 0);
  const perLoc = {};
  for (const l of locs) {
    const [y0, m0, d0] = from.split('-').map(Number), [y1, m1, d1] = until.split('-').map(Number);
    const ask = metrics => { const q = new URLSearchParams(); metrics.forEach(x => q.append('dailyMetrics', x));
      Object.entries({ 'dailyRange.start_date.year': y0, 'dailyRange.start_date.month': m0, 'dailyRange.start_date.day': d0, 'dailyRange.end_date.year': y1, 'dailyRange.end_date.month': m1, 'dailyRange.end_date.day': d1 }).forEach(([k, v]) => q.append(k, v));
      return getJson(`https://businessprofileperformance.googleapis.com/v1/locations/${l.id}:fetchMultiDailyMetricsTimeSeries?${q}`, { ...H, allowFail: true }); };
    // Metrik interaksi tambahan ditolak? Ulangi dengan metrik inti saja supaya data utama tidak hilang.
    let r = await ask([...GM, ...Object.keys(GM_X)]);
    if (r._error) { log('  interaksi tambahan ditolak (' + r._error + '), memakai metrik inti'); r = await ask(GM); }
    if (r._error) { l.noPerf = true; continue; }
    const s = { search: blank(), maps: blank(), dir: blank(), call: blank(), web: blank(), chat: blank(), menu: blank(), food: blank(), book: blank() };
    for (const g of r.multiDailyMetricTimeSeries || []) for (const ts of g.dailyMetricTimeSeries || []) {
      const key = GM_X[ts.dailyMetric] || (ts.dailyMetric.includes('MAPS') ? 'maps' : ts.dailyMetric.includes('SEARCH') ? 'search' : ts.dailyMetric === 'BUSINESS_DIRECTION_REQUESTS' ? 'dir' : ts.dailyMetric === 'CALL_CLICKS' ? 'call' : 'web');
      for (const dv of ts.timeSeries?.datedValues || []) { const k = `${dv.date.year}-${String(dv.date.month).padStart(2, '0')}-${String(dv.date.day).padStart(2, '0')}`; if (k in idx) s[key][idx[k]] += num(dv.value); }
    }
    for (const k of Object.values(GM_X)) if (!s[k].some(Boolean)) delete s[k];
    perLoc[l.id] = s;
    await sleep(200);
  }
  // Hari terakhir yang sudah berisi data (Google tertinggal beberapa hari).
  let last = days.length - 1;
  while (last > 0 && !Object.values(perLoc).some(s => s.search[last] + s.maps[last] > 0)) last--;
  for (const s of Object.values(perLoc)) for (const k of Object.keys(s)) s[k] = s[k].slice(0, last + 1);

  // Kata kunci pencarian: 6 bulan terakhir (Google menggabungkan rentang), per outlet.
  const kw = {}, kwFrom = addDays(until, -183);
  for (const l of locs) {
    if (l.noPerf) continue;
    const [y0, m0] = kwFrom.split('-').map(Number), [y1, m1] = until.split('-').map(Number);
    const rows = await pages(`https://businessprofileperformance.googleapis.com/v1/locations/${l.id}/searchkeywords/impressions/monthly?pageSize=100&monthlyRange.start_month.year=${y0}&monthlyRange.start_month.month=${m0}&monthlyRange.end_month.year=${y1}&monthlyRange.end_month.month=${m1}`, 'searchKeywordsCounts');
    for (const k of rows) { const w = String(k.searchKeyword || '').toLowerCase(); const v = num(k.insightsValue?.value); if (w && v) kw[w] = (kw[w] || 0) + v; }
  }
  const keywords = Object.entries(kw).sort((a, b) => b[1] - a[1]).slice(0, 60);

  // Penelusuran bermerek per bulan (owner 15 Des): kwm[YYYY-MM][lokasi] = [merek (oma/opa), umum, malmil, ogura]
  // (malmil & ogura sejak versi 2, 16 Des: bisa tumpang tindih dengan merek, mis. "ogura oma opa").
  // kwt[YYYY-MM] = daftar kata kunci bulan itu [kata, area1, area2, area3]: 80 teratas + semua yang menyebut malmil/ogura.
  // Google hanya memberi angka per kata kunci (yang < ambang ±15 disamarkan, tidak terhitung). Bulan lama tidak berubah,
  // jadi diambil sekali dan disimpan; tiap hari hanya 2 bulan terakhir yang ditarik ulang.
  const same = prevG?.kwv === KWV, kwm = same ? { ...(prevG?.kwm || {}) } : {}, kwt = same ? { ...(prevG?.kwt || {}) } : {}, curM = until.slice(0, 7), prevM = addDays(curM + '-01', -1).slice(0, 7), months = [];
  for (let m = from.slice(0, 7); m <= curM; m = addDays(m + '-28', 5).slice(0, 7)) if (!kwm[m] || !kwt[m] || m >= prevM) months.push(m);
  const perfLocs = locs.filter(l => !l.noPerf);
  for (const m of months) {
    const [y, mo] = m.split('-').map(Number), row = {}, words = {};
    for (let i = 0; i < perfLocs.length; i += 6) await Promise.all(perfLocs.slice(i, i + 6).map(async l => {
      const rows = await pages(`https://businessprofileperformance.googleapis.com/v1/locations/${l.id}/searchkeywords/impressions/monthly?pageSize=100&monthlyRange.start_month.year=${y}&monthlyRange.start_month.month=${mo}&monthlyRange.end_month.year=${y}&monthlyRange.end_month.month=${mo}`, 'searchKeywordsCounts');
      let b = 0, g = 0, ml = 0, og = 0; const ai = areaIdx(l);
      for (const k of rows) { const w = String(k.searchKeyword || '').toLowerCase().trim(), v = num(k.insightsValue?.value); if (!w || !v) continue;
        if (IS_BRAND(w)) b += v; else g += v; if (IS_MALMIL(w)) ml += v; if (IS_OGURA(w)) og += v;
        (words[w] ||= [0, 0, 0])[ai] += v; }
      if (b || g) row[l.id] = [b, g, ml, og];
    }));
    if (Object.keys(row).length || !kwm[m]) kwm[m] = row;
    const list = Object.entries(words).map(([w, a]) => [w, ...a]).sort((p, q) => (q[1] + q[2] + q[3]) - (p[1] + p[2] + p[3]));
    if (list.length || !kwt[m]) kwt[m] = list.filter((r, i) => i < 80 || IS_MALMIL(r[0]) || IS_OGURA(r[0]));
  }

  // Ulasan (API v4): semua ulasan -> ringkasan per outlet per bulan (seluruh riwayat) + daftar lengkap
  // ulasan sejak awal jendela performa (±18 bulan) dalam bentuk ringkas, supaya halaman bisa menyaring
  // per hari/bulan/tahun/rentang/area: [indeks lokasi, tanggal, bintang, dibalas 0/1, teks, nama depan].
  const reviews = { byMonth: {}, list: [] };
  locs.forEach((l, li) => { l._i = li; });
  for (const l of locs) {
    const list = await pages(`https://mybusiness.googleapis.com/v4/${l.acc}/locations/${l.id}/reviews?pageSize=50`, 'reviews');
    let sum = 0;
    for (const v of list) {
      const d = (v.createTime || '').slice(0, 10), mo = d.slice(0, 7), st = STAR[v.starRating] || 0, rep = !!v.reviewReply;
      sum += st;
      const b = (reviews.byMonth[mo] ||= {}); const c = (b[l.id] ||= [0, 0, 0]); c[0]++; c[1] += rep; c[2] += st;
      if (d >= from) reviews.list.push([l._i, d, st, rep ? 1 : 0, (v.comment || '').replace(/\s*\(Translated by Google\)[\s\S]*$/, '').replace(/\s+/g, ' ').slice(0, 320), (v.reviewer?.displayName || '').split(' ')[0].slice(0, 20), rep ? '' : (v.reviewId || String(v.name || '').split('/').pop())]);
    }
    l.reviews = list.length; l.rating = list.length ? Math.round(sum / list.length * 100) / 100 : 0;
  }
  for (const l of locs) delete l._i;
  reviews.list.sort((a, b) => b[1].localeCompare(a[1]));
  log(`Google: ${locs.length} lokasi, performa s.d. ${days[last]}, ${keywords.length} kata kunci, ${reviews.list.length} ulasan sejak ${from}`);
  log(`Penelusuran bermerek: ${months.length} bulan ditarik, ${Object.keys(kwm).length} bulan tersimpan`);
  return { locations: locs, start: from, last: days[last], perLoc, keywords, kwm, kwt, kwv: KWV, reviews };
}

// ---------- Kunjungan outlet (owner 2026-12-15) ----------
// Google tidak memberi jumlah pengunjung lewat API (hanya tayangan, klik rute, telepon, situs). Kunjungan nyata =
// jumlah transaksi kasir ESB per outlet per hari (dokumen privat transaksi, ditarik esb-transactions.mjs),
// dipasangkan ke lokasi Google Maps. Hanya JUMLAH transaksi yang disalin, tanpa nominal.
const ESB2GBP = { sukoharjo: 'sudirman', boyolali: 'pandanaran', sragen: 'sukowati', 'pemuda-magelang': 'pemuda', muntilann: 'muntilan', 'jakal-uii': 'jakal uii', 'gajah-raya': 'gajah raya', 'x:OOC3': 'borobudur', 'x:BYMN': 'pleburan' };
export function esbToLoc(keys, gbp) {
  const byShort = {}, keyToLoc = {};
  for (const l of gbp.locations) (byShort[l.short.toLowerCase()] ||= []).push(l);
  for (const k of keys) {
    const c = byShort[ESB2GBP[k] || k.replace(/-/g, ' ')] || [];
    const l = c.find(x => gbp.perLoc?.[x.id]) || c[0]; if (l) keyToLoc[k] = l.id;
  }
  return keyToLoc;
}
export function mapVisits(tx, gbp, until) {
  if (!tx?.days || !gbp?.locations?.length || !gbp.start) return null;
  const keys = new Set(); for (const d of Object.values(tx.days)) for (const k of Object.keys(d)) keys.add(k);
  const keyToLoc = esbToLoc(keys, gbp);
  const n = Math.round((Date.parse(until) - Date.parse(gbp.start)) / 864e5) + 1, byLoc = {};
  // Omzet kasir (total pembayaran, ribuan rupiah) per outlet per hari — untuk menilai dampak iklan (owner 15 Des).
  // Mulai 1 Nov 2025 (iklan mulai Des 2025 + 28 hari pembanding) supaya dokumen tetap kecil.
  const rStart = gbp.start > '2025-11-01' ? gbp.start : '2025-11-01', rn = Math.round((Date.parse(until) - Date.parse(rStart)) / 864e5) + 1, rp = {};
  let last = '';
  for (const [d, row] of Object.entries(tx.days)) {
    const i = Math.round((Date.parse(d) - Date.parse(gbp.start)) / 864e5); if (i < 0 || i >= n) continue;
    const j = Math.round((Date.parse(d) - Date.parse(rStart)) / 864e5);
    for (const [k, v] of Object.entries(row)) { const id = keyToLoc[k]; if (!id) continue; (byLoc[id] ||= new Array(n).fill(0))[i] += num(v[0]); if (j >= 0 && j < rn) (rp[id] ||= new Array(rn).fill(0))[j] += num(v[1]) / 1000; if (d > last) last = d; }
  }
  for (const a of Object.values(rp)) for (let i = 0; i < a.length; i++) a[i] = Math.round(a[i]);
  const unmapped = [...keys].filter(k => !keyToLoc[k]).map(k => tx.names?.[k] || k);
  return { start: gbp.start, last, byLoc, rp: { start: rStart, byLoc: rp }, unmapped, src: 'ESB' };
}

// Lost sales per outlet per bulan (owner 2026-12-15: cocokkan keluhan "habis" di ulasan dengan data stok).
// Dari riwayat lost harian (stok berjalan, ±150 hari): byLoc[locId][YYYY-MM] = [terjual pcs, lost pcs, sel habis, sel].
export function mapLost(doc, gbp) {
  if (!doc?.days || !gbp?.locations?.length) return null;
  const keys = new Set(); for (const d of Object.values(doc.days)) for (const k of Object.keys(d || {})) keys.add(k);
  const keyToLoc = esbToLoc(keys, gbp), byLoc = {}; let from = '', to = '';
  for (const [d, row] of Object.entries(doc.days)) for (const [k, cells] of Object.entries(row || {})) {
    const id = keyToLoc[k]; if (!id) continue; const m = d.slice(0, 7), t = ((byLoc[id] ||= {})[m] ||= [0, 0, 0, 0]);
    for (const c of Object.values(cells || {})) { if (!Array.isArray(c)) continue; t[0] += num(c[0]); t[1] += num(c[1]); t[2] += c[3] ? 1 : 0; t[3]++; }
    if (!from || d < from) from = d; if (d > to) to = d;
  }
  for (const o of Object.values(byLoc)) for (const t of Object.values(o)) t[1] = Math.round(t[1]);
  return { from, to, byLoc };
}

// ---------- utama ----------
function localSecrets() {
  const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  const env = {};
  try { env.META_TOKEN = JSON.parse(fs.readFileSync(path.join(base, 'meta-api', '.meta-token.json'), 'utf8')).token; } catch {}
  try { const c = JSON.parse(fs.readFileSync(path.join(base, 'gbp-api', 'client_secret.json'), 'utf8')).installed; env.GBP_CLIENT_ID = c.client_id; env.GBP_CLIENT_SECRET = c.client_secret; } catch {}
  try { env.GBP_REFRESH_TOKEN = JSON.parse(fs.readFileSync(path.join(base, 'gbp-api', '.gbp-token.json'), 'utf8')).refresh_token; } catch {}
  return env;
}

export async function main(argv = process.argv.slice(2)) {
  const outFile = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
  const env = { ...process.env, ...(argv.includes('--local-secrets') ? localSecrets() : {}) };
  for (const k of ['META_TOKEN', 'GBP_CLIENT_ID', 'GBP_CLIENT_SECRET', 'GBP_REFRESH_TOKEN']) if (!env[k]) throw Error('Rahasia belum diisi: ' + k);
  const until = addDays(wibToday(), -1);
  let auth = null, prev = null;
  if (!outFile) { auth = await signIn(env); prev = await readSmallDoc(MARKETING_KEY, auth.idToken); }
  else if (fs.existsSync(outFile)) { try { prev = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch {} }
  const [metaPart, gbp] = await Promise.all([
    pullMeta(env.META_TOKEN, prev, until).catch(e => { log('Meta gagal: ' + e.message); return prev?.meta || null; }),
    pullGbp(env, until, prev?.gbp).then(g => g && { ...g, sampai: until }).catch(e => { log('Google gagal: ' + e.message); console.log('::warning title=Data Google Maps tidak diperbarui::' + e.message);
      // data lama tetap dipakai, tapi ditandai supaya halaman memberi tahu (23 Des: izin Google mati, halaman diam saja)
      const p = prev?.gbp; return p ? { ...p, gagal: { mulai: p.gagal?.mulai || new Date().toISOString(), izin: /Login Google/.test(e.message) } } : null; }),
  ]);
  if (gbp && !auth && env.FIREBASE_SYNC_EMAIL) try { auth = await signIn(env); } catch {}
  if (gbp) {
    let v = null;
    try { v = auth ? mapVisits(await readSmallDoc(TX_KEY, auth.idToken), gbp, until) : null; } catch (e) { log('Kunjungan outlet dilewati: ' + e.message); }
    gbp.visits = v || prev?.gbp?.visits || null;
    let lo = null;
    try { lo = auth ? mapLost(await readSmallDoc(LOST_DAILY_KEY, auth.idToken), gbp) : null; } catch (e) { log('Lost sales dilewati: ' + e.message); }
    gbp.lost = lo || prev?.gbp?.lost || null;
    if (lo) log(`Lost sales: ${Object.keys(lo.byLoc).length} outlet, ${lo.from} s.d. ${lo.to}`);
    if (v) log(`Kunjungan (transaksi kasir): ${Object.keys(v.byLoc).length} outlet s.d. ${v.last}` + (v.unmapped.length ? `; tanpa profil Maps: ${v.unmapped.join(', ')}` : ''));
  }
  const doc = { kind: 'marketing', schema: 1, updatedAt: new Date().toISOString(), until, meta: metaPart, gbp }, gambar = pisahGambar(doc);
  // Arsip performa harian Google: gabungkan jendela hari ini ke arsip lama lalu simpan. Alamat gambar ikut di dokumen ini.
  if (gambar || (gbp?.perLoc && gbp.start)) {
    const arcFile = outFile ? outFile.replace(/\.json$/, '') + '-arsip.json' : null;
    try {
      const old = arcFile ? (fs.existsSync(arcFile) ? JSON.parse(fs.readFileSync(arcFile, 'utf8')) : null) : auth ? await readSmallDoc(ARCHIVE_KEY, auth.idToken) : null;
      const arc = gbp?.perLoc && gbp.start ? mergeArchive(old, gbp) : { ...old };
      // Pengaman: arsip pertama dimulai 23 Jun 2025. Bila arsip lama gagal terbaca, hasil gabungan akan mulai lebih
      // lambat dari itu -> jangan menimpa (arsip lama tetap utuh, dicoba lagi besok).
      if (!(arc.start <= ARCHIVE_FLOOR)) throw Error(`arsip lama tidak terbaca (hasil mulai ${arc.start}), tidak ditimpa`);
      // Yang tidak terambil hari ini (Meta gagal) memakai gambar kemarin.
      const lama = old?.gambar, gb = gambar || lama; if (gb) muatGambar(arc, { ig: { ...lama?.ig, ...gb.ig }, vid: gb.vid, ads: { ...lama?.ads, ...gb.ads } }, doc, until);
      if (arcFile) fs.writeFileSync(arcFile, JSON.stringify(arc)); else if (auth) await writeSmallDoc(ARCHIVE_KEY, arc, auth.idToken, auth.uid);
      log(`Arsip Google harian: ${arc.start} s.d. ${arc.last} (${Object.keys(arc.perLoc).length} lokasi, ${(zlib.gzipSync(Buffer.from(JSON.stringify(arc))).length / 1024).toFixed(0)} KB terkemas)`);
    } catch (e) { log('Arsip Google harian gagal: ' + e.message); }
  }
  const mentah = Buffer.from(JSON.stringify(doc));
  log(`Ukuran data: ${(mentah.length / 1024).toFixed(0)} KB (mentah), ${(zlib.gzipSync(mentah).toString('base64').length / 1024).toFixed(0)} KB terkemas (batas 684)`);
  if (outFile) { fs.writeFileSync(outFile, JSON.stringify(doc)); log('Tersimpan ke ' + outFile); return; }
  await writeSmallDoc(MARKETING_KEY, doc, auth.idToken, auth.uid);
  log('Tersimpan ke Firestore.');
}

// Gabung arsip lama + jendela Google terbaru. Per lokasi per metrik, satu deret harian dari start s.d. last;
// angka Google terbaru menang untuk hari di jendelanya, hari yang sudah keluar jendela dipertahankan dari arsip.
export function mergeArchive(arc, gbp) {
  const a0 = arc?.start && arc?.perLoc ? arc : null;
  const start = a0 && a0.start < gbp.start ? a0.start : gbp.start;
  const last = a0 && a0.last > gbp.last ? a0.last : gbp.last, n = daysBetween(start, last) + 1, perLoc = {};
  for (const id of new Set([...Object.keys(a0?.perLoc || {}), ...Object.keys(gbp.perLoc || {})])) {
    const A = a0?.perLoc?.[id] || {}, G = gbp.perLoc?.[id] || {}, out = {};
    for (const k of new Set([...Object.keys(A), ...Object.keys(G)])) {
      const arr = new Array(n).fill(0);
      const put = (src, s0) => { if (!Array.isArray(src)) return; const off = daysBetween(start, s0); src.forEach((v, i) => { if (off + i >= 0 && off + i < n) arr[off + i] = v; }); };
      put(A[k], a0?.start); put(G[k], gbp.start);
      out[k] = arr;
    }
    perLoc[id] = out;
  }
  return { kind: 'marketing-archive', schema: 1, updatedAt: new Date().toISOString(), start, last, perLoc };
}

// Gambar postingan IG & iklan (owner 15 Des) memakai alamat CDN Meta yang panjang & kedaluwarsa (diperbarui tiap pagi).
// Owner 30 Des: data utama sudah hampir penuh (maks. 700 KB) sehingga semua gambar postingan IG terpangkas. Alamat gambar
// & video kini disimpan di dokumen arsip (masih lega), jadi data utama tidak perlu memangkas gambar lagi.
export function pisahGambar(doc) {
  const g = { ig: {}, vid: {}, ads: {} };
  for (const p of doc.meta?.ig?.posts || []) { if (p.img) g.ig[p.id] = p.img; if (p.vid) g.vid[p.id] = p.vid; delete p.img; delete p.vid; }
  for (const a of doc.meta?.ads?.ads || []) { if (a.thumb) g.ads[a.id] = a.thumb; delete a.thumb; }
  return Object.keys(g.ig).length || Object.keys(g.ads).length ? g : null;
}
// Menaruh gambar ke arsip sampai batas ukuran. Urutan pangkas: iklan lama yang belanjanya kecil, lalu postingan & iklan lama.
export function muatGambar(arc, g, doc, until, batas = 640000) {
  const ukur = () => zlib.gzipSync(Buffer.from(JSON.stringify(arc))).toString('base64').length;
  const m12 = addDays(until, -365).slice(0, 7), ads = new Map((doc.meta?.ads?.ads || []).map(a => [a.id, { akhir: Object.keys(a.mo || {}).sort().at(-1) || '', penting: Object.entries(a.mo || {}).reduce((t, [m, v]) => t + (m >= m12 ? num(v?.[0]) : 0), 0) >= 100000 }]));
  const tgl = new Map((doc.meta?.ig?.posts || []).map(p => [p.id, p.d]));
  for (const [igHari, adHari, semua] of [[9999, 150], [9999, 60], [9999, 0], [730, 0], [365, 0], [365, 150, 1], [150, 60, 1], [60, 30, 1]]) {
    const cut = addDays(until, -igHari), cm = addDays(until, -adHari).slice(0, 7), saring = (o, f) => Object.fromEntries(Object.entries(o || {}).filter(([id]) => f(id)));
    arc.gambar = { ig: saring(g.ig, id => (tgl.get(id) || '') >= cut), vid: g.vid || {}, ads: saring(g.ads, id => { const a = ads.get(id); return !!a && (a.akhir >= cm || (a.penting && !semua)); }) };
    const n = ukur(); if (n <= batas) { log(`Gambar: ${Object.keys(arc.gambar.ig).length} dari ${tgl.size} postingan & ${Object.keys(arc.gambar.ads).length} iklan, arsip ${(n / 1024).toFixed(0)} KB terkemas`); return arc; }
  }
  delete arc.gambar; log('::warning title=Gambar marketing tidak tersimpan::Arsip terlalu besar'); return arc;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('Tarikan marketing gagal: ' + e.message); process.exitCode = 1; });
