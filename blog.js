"use strict";
// ينشر مقالات المدونة الجديدة في قناة تلغرام : صورة + عنوان + مقتطف + زر القراءة
const fs = require("fs");

/* ============ الإعدادات : غيّر هنا ============ */
const CONFIG = {
  blog: "https://www.aphtrodite.com",
  excerpt: 300,          // طول المقتطف بالحروف
  button: "اقرأ المقال كاملا",
  maxPerRun: 3,          // أقصى عدد من المقالات الجديدة في كل تشغيل
  archiveEvery: 0        // 0 = بدون أرشيف، 2 = مقال قديم كل يومين، 1 = كل يوم
};
const STATE = "blog-state.json"; // ينشئه السكريبت وحده ليتذكر ما نشره

async function feed(query) {
  const r = await fetch(CONFIG.blog + "/feeds/posts/" + query);
  if (!r.ok) throw new Error("تعذر قراءة المدونة : " + r.status);
  return r.json();
}
function clean(h) {
  return h.replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;|&#160;/g, " ").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
    .replace(/\s+/g, " ").replace(/ ([،؛:.!؟)])/g, "$1").replace(/\( /g, "(").trim();
}
function esc(x) { return x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

function excerpt(html) {
  const h = html.replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style|table)\b[\s\S]*?<\/\1>/gi, "");
  const ps = (h.match(/<p\b[\s\S]*?<\/p>/gi) || []).map(clean);
  const t = ps.find(function (p) { return p.length >= 80; }) || clean(h);
  if (t.length <= CONFIG.excerpt) return t;
  const cut = t.slice(0, CONFIG.excerpt);
  return cut.slice(0, cut.lastIndexOf(" ")).replace(/[،؛:.\s]+$/, "") + "…";
}
function image(e, html) {
  const m = html.match(/<img\b[^>]*?\bsrc=["']([^"']+)["']/i);
  let u = m ? m[1].replace(/&amp;/g, "&") : e.media$thumbnail && e.media$thumbnail.url;
  if (!u) return null;
  if (u.startsWith("//")) u = "https:" + u;
  // صور Blogger : نطلب حجما كبيرا بصيغة JPEG
  return u.replace(/\/(?:s|w|h)\d+(?:-[a-z0-9-]+)?\/(?=[^/]*$)/, "/s1280-rj/").replace(/=(?:s|w|h)\d+[a-z0-9-]*$/, "=s1280-rj");
}
function post(e) {
  const html = (e.content || e.summary || { $t: "" }).$t;
  return {
    id: e.id.$t.split("post-").pop(), published: e.published.$t, title: clean(e.title.$t.replace(/</g, "&lt;")),
    link: e.link.find(function (l) { return l.rel === "alternate"; }).href,
    text: excerpt(html), image: image(e, html)
  };
}

async function api(method, body) {
  const r = await fetch("https://api.telegram.org/bot" + process.env.TELEGRAM_TOKEN.trim() + "/" + method, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!j.ok) throw new Error("تلغرام رفض الطلب : " + j.description);
  return j.result;
}
async function send(p) {
  const chat_id = process.env.CHAT_ID.trim();
  const text = "📖 <b>" + esc(p.title) + "</b>\n\n" + esc(p.text);
  const reply_markup = { inline_keyboard: [[{ text: CONFIG.button, url: p.link }]] };
  if (p.image) {
    try { return await api("sendPhoto", { chat_id, photo: p.image, caption: text, parse_mode: "HTML", reply_markup }); }
    catch (err) { console.log("بدون صورة. " + err.message); }
  }
  return api("sendMessage", { chat_id, text, parse_mode: "HTML", reply_markup });
}

async function main() {
  if (!process.env.TELEGRAM_TOKEN || !process.env.CHAT_ID) throw new Error("تأكد من TELEGRAM_TOKEN و CHAT_ID في Secrets");
  const state = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { last: null, archive: [], archiveDay: 0 };
  const save = function () { fs.writeFileSync(STATE, JSON.stringify(state, null, 1) + "\n"); };

  const entries = (await feed("default?alt=json&orderby=published&max-results=10")).feed.entry || [];
  const time = function (x) { return Date.parse(x); };
  let fresh = entries.map(post).sort(function (a, b) { return time(a.published) - time(b.published); });
  // أول تشغيل : ينشر آخر مقال فقط، ثم الجديد وحده بعد ذلك
  fresh = state.last ? fresh.filter(function (p) { return time(p.published) > time(state.last); }).slice(0, CONFIG.maxPerRun) : fresh.slice(-1);
  for (const p of fresh) {
    await send(p);
    state.last = p.published; state.archive.push(p.id); save();
    console.log("نشر : " + p.title);
  }

  const today = Math.floor(Date.now() / 86400000);
  if (!fresh.length && CONFIG.archiveEvery > 0 && today - state.archiveDay >= CONFIG.archiveEvery) {
    let all = [];
    for (let i = 1; ; i += 150) {
      const part = (await feed("summary?alt=json&orderby=published&max-results=150&start-index=" + i)).feed.entry || [];
      all = all.concat(part);
      if (part.length < 150) break;
    }
    // نستبعد التوقعات والمقالات المرتبطة بسنة لأنها تصبح قديمة
    all = all.map(post).filter(function (p) { return time(p.published) <= time(state.last) && !/توقعات|20\d\d|٢٠[٠-٩]{2}/.test(p.title); });
    let left = all.filter(function (p) { return !state.archive.includes(p.id); });
    if (!left.length) { state.archive = []; left = all; }
    if (left.length) {
      const pick = left[Math.floor(Math.random() * left.length)];
      const p = post((await feed("default/" + pick.id + "?alt=json")).entry);
      await send(p);
      state.archive.push(p.id); state.archiveDay = today; save();
      console.log("من الأرشيف : " + p.title);
      return;
    }
  }
  if (!fresh.length) console.log("لا جديد.");
}

if (require.main === module) main().catch(function (e) { console.error(e.message); process.exit(1); });
module.exports = { CONFIG, main, post, excerpt, image };
