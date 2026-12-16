// Monitoring iklan aktif (owner 16 Des 2026): tab Iklan Meta › Iklan aktif.
// Tarikan ringan & sering (tiap ±2 jam, 07.00–21.00 WIB lewat marketing-live.yml): hanya iklan yang sedang
// berjalan / ditinjau / bermasalah + iklan yang masih membelanjakan uang 3 hari terakhir.
// Hasil ditulis ke dokumen privat kecil forecastPlans/reference_00000000000000a2_0 (kind 'marketing-live').
// Hanya baca dari Meta; tidak mengubah iklan apa pun.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { signIn, writeSmallDoc } from './pack-forecast-reference.mjs';
import { meta, num, act, addDays, wibToday } from './marketing-pull.mjs';

export const LIVE_KEY = 'reference_00000000000000a2_0';
const STATUS_PANTAU = ['ACTIVE', 'PENDING_REVIEW', 'IN_PROCESS', 'WITH_ISSUES', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO'];
const log = (...a) => console.log(...a);
const MSG = 'onsite_conversion.messaging_conversation_started_7d';
const row6 = r => [Math.round(num(r.spend)), num(r.impressions), num(r.reach), num(r.inline_link_clicks), act(r, MSG), act(r, 'post_engagement')];

export async function pullLive(token, { extraDays = 3 } = {}) {
  const m = meta(token), today = wibToday(), out = { kind: 'marketing-live', schema: 1, updatedAt: new Date().toISOString(), today, ads: [] };
  const accts = await m.all('me/adaccounts', { fields: 'id,name,currency,timezone_name', limit: 100 });
  for (const a of accts) {
    // 1) iklan berstatus dipantau + iklan yang masih membelanjakan uang beberapa hari terakhir (mis. baru dijeda hari ini)
    const pantau = await m.all(`${a.id}/ads`, { fields: 'id', limit: 200, filtering: JSON.stringify([{ field: 'effective_status', operator: 'IN', value: STATUS_PANTAU }]) });
    const baru = await m.all(`${a.id}/insights`, { level: 'ad', time_range: JSON.stringify({ since: addDays(today, -extraDays), until: today }), fields: 'ad_id,spend', limit: 500 });
    const ids = [...new Set([...pantau.map(x => x.id), ...baru.filter(r => num(r.spend) > 0).map(r => r.ad_id)])];
    if (!ids.length) continue;
    for (let i = 0; i < ids.length; i += 40) {
      const part = ids.slice(i, i + 40), filt = JSON.stringify([{ field: 'ad.id', operator: 'IN', value: part }]);
      const info = await m.get(`${a.id}/ads`, { limit: 50, filtering: JSON.stringify([{ field: 'id', operator: 'IN', value: part }]),
        fields: 'id,name,effective_status,created_time,issues_info,ad_review_feedback,adset{name,daily_budget,lifetime_budget,start_time,end_time,optimization_goal,learning_stage_info},campaign{name,objective,daily_budget,lifetime_budget},creative.thumbnail_width(480).thumbnail_height(480){thumbnail_url,image_url,body,title,call_to_action_type,instagram_permalink_url,video_id}' });
      // 2) angka harian 30 hari (termasuk hari ini, berjalan) + total seumur iklan
      const harian = await m.all(`${a.id}/insights`, { level: 'ad', time_increment: 1, time_range: JSON.stringify({ since: addDays(today, -29), until: today }), filtering: filt, fields: 'ad_id,spend,impressions,reach,inline_link_clicks,actions', limit: 500 });
      const total = await m.all(`${a.id}/insights`, { level: 'ad', date_preset: 'maximum', filtering: filt, fields: 'ad_id,spend,impressions,reach,frequency,inline_link_clicks,actions,date_start', limit: 500 });
      const H = {}, T = {};
      for (const r of harian) (H[r.ad_id] ||= {})[r.date_start] = row6(r);
      for (const r of total) T[r.ad_id] = [...row6(r), Math.round(num(r.frequency) * 100) / 100, r.date_start || ''];
      for (const v of info.data || []) {
        const s = v.adset || {}, c = v.campaign || {}, cr = v.creative || {};
        // Anggaran: Meta memakai satuan terkecil mata uang (IDR tanpa sen → rupiah). Anggaran kampanye (CBO) bila set kosong.
        const bud = x => (x ? Math.round(num(x)) : 0);
        out.ads.push({
          id: v.id, acc: a.id, name: v.name || '', status: v.effective_status || '', created: (v.created_time || '').slice(0, 10),
          camp: c.name || '', obj: c.objective || '', set: s.name || '', goal: s.optimization_goal || '',
          harian: bud(s.daily_budget) || bud(c.daily_budget), total: bud(s.lifetime_budget) || bud(c.lifetime_budget), cbo: !s.daily_budget && !s.lifetime_budget && !!(c.daily_budget || c.lifetime_budget),
          mulai: (s.start_time || '').slice(0, 16), selesai: (s.end_time || '').slice(0, 16), belajar: s.learning_stage_info?.status || '',
          masalah: (v.issues_info || []).map(x => String(x.error_summary || x.error_message || '').slice(0, 200)).filter(Boolean).slice(0, 3),
          tinjau: Object.values(v.ad_review_feedback?.global || {}).map(x => String(x).slice(0, 200)).slice(0, 3),
          thumb: cr.image_url || cr.thumbnail_url || '', body: String(cr.body || '').slice(0, 600), title: String(cr.title || '').slice(0, 120), cta: cr.call_to_action_type || '',
          ig: cr.instagram_permalink_url || '', type: cr.video_id ? 'video' : 'gambar',
          tot: T[v.id] || null, hari: H[v.id] || {},
        });
      }
    }
  }
  log(`Iklan dipantau: ${out.ads.length} (${out.ads.filter(x => x.status === 'ACTIVE').length} aktif)`);
  return out;
}

function localToken() {
  const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
  try { return JSON.parse(fs.readFileSync(path.join(base, 'meta-api', '.meta-token.json'), 'utf8')).token; } catch { return ''; }
}

export async function main(argv = process.argv.slice(2)) {
  const outFile = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
  const extraDays = argv.includes('--hari') ? Number(argv[argv.indexOf('--hari') + 1]) : 3;   // uji: ikutkan iklan yang belanja N hari terakhir
  const token = process.env.META_TOKEN || (argv.includes('--local-secrets') ? localToken() : '');
  if (!token) throw Error('Rahasia belum diisi: META_TOKEN');
  const doc = await pullLive(token, { extraDays });
  if (outFile) { fs.writeFileSync(outFile, JSON.stringify(doc)); log('Tersimpan ke ' + outFile); return; }
  const auth = await signIn(process.env);
  await writeSmallDoc(LIVE_KEY, doc, auth.idToken, auth.uid);
  log(`Tersimpan ke Firestore (${(Buffer.byteLength(JSON.stringify(doc)) / 1024).toFixed(0)} KB).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(e => { console.error('Tarikan iklan aktif gagal: ' + e.message); process.exitCode = 1; });
