// Subtyper 번역 중계 서버 (Vercel Serverless Function)
// Gemini API 키는 Vercel 환경 변수 GEMINI_API_KEY에만 보관합니다.
// 브라우저는 이 주소로 프롬프트만 보내고, 키는 브라우저로 전달되지 않습니다.

const DEFAULT_MODEL = "gemini-3.6-flash";
const FALLBACK_MODELS = ["gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.6-flash-lite"];
const MAX_PROMPT = 60000; // 한 번에 받을 프롬프트 최대 글자 수

function allowedOrigin(origin, host) {
  if (!origin) return false;
  try {
    const u = new URL(origin);
    if (u.host === host) return true;                       // 같은 Vercel 주소에서 온 요청
    if (u.host === "kimjw1548.github.io") return true;      // GitHub Pages
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return true;
  } catch (e) {}
  return false;
}

module.exports = async function handler(req, res) {
  const origin = req.headers.origin || "";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "";
  if (allowedOrigin(origin, host)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  }
  if (req.method === "OPTIONS") return res.status(204).end();

  const model = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const key = process.env.GEMINI_API_KEY;

  // 상태 확인용: 키 값은 절대 돌려주지 않고, 설정 여부와 모델 이름만 알려 줍니다.
  if (req.method === "GET") return res.status(200).json({ ok: !!key, model: model });

  if (req.method !== "POST") return res.status(405).json({ error: "method_not_allowed" });
  if (origin && !allowedOrigin(origin, host)) return res.status(403).json({ error: "origin_not_allowed" });
  if (!key) return res.status(500).json({ error: "server_key_missing" });

  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = null; } }
  const prompt = body && typeof body.prompt === "string" ? body.prompt : "";
  if (!prompt) return res.status(400).json({ error: "prompt_required" });
  if (prompt.length > MAX_PROMPT) return res.status(413).json({ error: "prompt_too_large" });

  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent";
  const payload = JSON.stringify({
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseMimeType: "application/json" }
  });

  // 모델이 혼잡(503)하거나 없으면(404) 다음 모델로 넘어갑니다.
  const models = [model].concat(FALLBACK_MODELS.filter(function (m) { return m !== model; }));
  let r, text = "", used = model;
  for (let i = 0; i < models.length; i++) {
    used = models[i];
    const u = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(used) + ":generateContent";
    try {
      r = await fetch(u, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body: payload });
    } catch (e) {
      return res.status(502).json({ error: "upstream_unreachable" });
    }
    if ((r.status === 429 || r.status === 500 || r.status === 503 || r.status === 404) && i < models.length - 1) {
      await new Promise(function (ok) { setTimeout(ok, 800); });
      continue;
    }
    break;
  }
  const raw = await r.text();
  if (!r.ok) {
    let msg = "";
    try { msg = (JSON.parse(raw).error || {}).message || ""; } catch (e) {}
    return res.status(r.status).json({ error: "gemini_" + r.status, message: String(msg).slice(0, 300) });
  }
  try {
    const j = JSON.parse(raw);
    text = (((j.candidates || [])[0] || {}).content || {}).parts.map(function (p) { return p.text || ""; }).join("");
  } catch (e) {
    return res.status(502).json({ error: "bad_upstream_response" });
  }
  return res.status(200).json({ text: text, model: used });
};
module.exports.config = { maxDuration: 60 };
