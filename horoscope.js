"use strict";
// ينشر "توقعات الأبراج" في قناة تلغرام باستعمال سكريبت صفحة "برجك اليوم" في المدونة نفسها.
// أي تعديل على النصوص في صفحة المدونة ينتقل إلى تلغرام تلقائيا.
const fs = require("fs"), vm = require("vm");

/* ============ الإعدادات : غيّر هنا ============ */
const CONFIG = {
  blog: "https://www.aphtrodite.com",
  pageId: "2080094342954973671",
  link: "https://www.aphtrodite.com/p/your-daily-horoscope.html",
  button: "برجك كاملا: الحب والعمل والمال",
  tomorrowFrom: 15   // من هذه الساعة (غرينتش) ينشر توقعات الغد، وقبلها توقعات اليوم
};
const STATE = "horoscope-state.json"; // يمنع نشر اليوم نفسه مرتين، لا تحذفه

const DAY = 86400000;
const DAYS = ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];
const MONTHS = ["يناير","فبراير","مارس","أبريل","مايو","يونيو","يوليو","أغسطس","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
function esc(x) { return String(x).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

async function engine() {
  const r = await fetch(CONFIG.blog + "/feeds/pages/default/" + CONFIG.pageId + "?alt=json");
  if (!r.ok) throw new Error("تعذر قراءة صفحة برجك اليوم : " + r.status);
  const html = (await r.json()).entry.content.$t;
  const code = (html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/gi) || [])
    .map(function (s) { return s.replace(/^<script\b[^>]*>/i, "").replace(/<\/script>$/i, ""); })
    .find(function (s) { return s.includes("module.exports"); });
  if (!code) throw new Error("تغيّر سكريبت الصفحة ولم أجد الجزء المطلوب.");
  const box = { module: { exports: {} } };
  vm.runInNewContext(code, box, { timeout: 20000 });
  const E = box.module.exports;
  if (!E.dayOf || !E.read || !E.SG) throw new Error("تغيّر سكريبت الصفحة ولم أجد دوال الحساب.");
  return E;
}

function message(E, t0) {
  const D = E.dayOf(t0, t0 + DAY), d = new Date(t0);
  const hm = function (t) { return new Date(t).toISOString().slice(11, 16); };
  const moon = Math.floor((((D.pos.moon % 360) + 360) % 360) / 30);
  const out = ["🔮 <b>توقعات الأبراج</b>\n" + DAYS[d.getUTCDay()] + " " + d.getUTCDate() + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCFullYear() +
    "\n🌙 القمر في برج " + esc(E.SG[moon].n) + (D.ing ? "، وينتقل من " + esc(E.SG[D.ing.from].n) + " إلى " + esc(E.SG[D.ing.to].n) + " الساعة " + hm(D.ing.t) + " بتوقيت غرينتش" : "")];
  E.SG.forEach(function (s, i) {
    const r = E.read(D, i);
    out.push(String.fromCodePoint(0x2648 + i) + "\uFE0F <b>" + esc(s.n) + ": " + esc(r.head) + "</b>\n" + esc(r.X.g[r.stage]));
  });
  return out.join("\n\n");
}

async function send(text) {
  const r = await fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_TOKEN.trim() + "/sendMessage", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: process.env.CHAT_ID.trim(), text, parse_mode: "HTML", reply_markup: { inline_keyboard: [[{ text: CONFIG.button, url: CONFIG.link }]] } })
  });
  const j = await r.json();
  if (!j.ok) throw new Error("تلغرام رفض الطلب : " + j.description);
}

async function main(now) {
  if (!process.env.TELEGRAM_TOKEN || !process.env.CHAT_ID) throw new Error("تأكد من TELEGRAM_TOKEN و CHAT_ID في Secrets");
  now = now || Date.now();
  const t0 = Math.floor(now / DAY) * DAY + (new Date(now).getUTCHours() >= CONFIG.tomorrowFrom ? DAY : 0);
  const key = new Date(t0).toISOString().slice(0, 10);
  const last = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")).last : "";
  if (last >= key) { console.log("توقعات " + key + " منشورة من قبل."); return; }
  await send(message(await engine(), t0));
  fs.writeFileSync(STATE, JSON.stringify({ last: key }) + "\n");
  console.log("تم نشر توقعات " + key);
}

if (require.main === module) main().catch(function (e) { console.error(e.message); process.exit(1); });
module.exports = { main, message, engine };
