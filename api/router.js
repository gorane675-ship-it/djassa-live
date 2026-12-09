// Djassa Live — serveur d'administration (fonction Vercel unique, sans dépendance)
// Base de données (au choix, la première trouvée) :
//   DATABASE_URL (ou POSTGRES_URL)          Neon / Postgres — ajoutée automatiquement par l'intégration Neon de Vercel
//   SUPABASE_URL, SUPABASE_SERVICE_KEY      ou Supabase (clé service_role, jamais côté client)
// Avec Neon, les tables se créent toutes seules au premier appel.
// Autres variables (Vercel → Settings → Environment Variables) :
//   ADMIN_SETUP_CODE                        facultatif : code pour créer l'administrateur général. Sans lui, un code
//                                           est généré et écrit dans les journaux Vercel (Logs) au premier démarrage
//   ADMIN_TOKEN_SECRET                      facultatif : sinon généré et gardé dans la base
//   GEMINI_API_KEY                          facultatif : Gemini, en secours ou à la place de Claude
//   SITE_URL                                ex. https://djassa-live.vercel.app
//   CINETPAY_APIKEY, CINETPAY_SITE_ID       paiements Orange / MTN / Moov / Wave / carte (agrégateur CinetPay)
//   ANTHROPIC_API_KEY                       commande Claude intégrée (facultatif)
//   CRON_SECRET                             protège la tâche quotidienne (facultatif, recommandé)
//   RESEND_API_KEY, ALERT_FROM              alertes e-mail (facultatif)
const crypto = require("crypto");

const DAY = 86400000;
const INACTIVITY_DAYS = 7;
const DEFAULT_CONFIG = {
  app_version: "1.1.0",
  texts: { brand: "Djassa Live", tagline: "Le marché d'Abidjan en direct, livré chez vous", promoTitle: "Pain chaud avant 7 h", promoText: "Abonnez-vous : baguettes livrées chaque matin à votre porte." },
  theme: { mode: "auto", primary: "#f07c1b", accent: "#0a8f4f", live: "#e0262b", bgLight: "#fff8f0", bgDark: "#17110c", inkLight: "#1d140c", inkDark: "#fbefe2", titleFont: "Baloo 2", bodyFont: "Nunito Sans", radius: 14 },
  tabs: [
    { id: "home", label: "Accueil", on: true }, { id: "shops", label: "Commerces", on: true },
    { id: "cart", label: "Panier", on: true }, { id: "orders", label: "Suivi", on: true }, { id: "pro", label: "Pro", on: true }],
  features: { live: true, subscription: true, express: true, pickup: true, chat: true, sellerVideo: true, driver: true },
  layout: { liveCards: "carousel", homeOrder: ["live", "near", "promo"] },
  trial: { days: 7, renewable: true },
  plans: [{ id: "mois", label: "Mensuel", amount: 2000, days: 30 }, { id: "trimestre", label: "3 mois", amount: 5000, days: 90 }, { id: "an", label: "Annuel", amount: 18000, days: 365 }],
  payment_methods: { orange: true, mtn: true, moov: true, wave: true, card: true, cash: true },
  release: { version: "1.1.0", title: "Nouveautés", notes: ["Mode démo puis abonnement : payez avec Orange Money, MTN MoMo, Moov Money, Wave ou carte.", "L'application se met à jour toute seule : vous verrez cette fenêtre à chaque nouveauté.", "Nouvelles couleurs et options choisies par l'administrateur."] },
  claude_command_enabled: false,
  claude_secondary_allowed: true,
  ai_provider: "auto",
  update_policy: "auto",
  catalog: null
};

/* ---------- utilitaires ---------- */
const env = k => process.env[k] || "";
const now = () => new Date();
const iso = d => new Date(d).toISOString();
function send(res, code, data) { res.statusCode = code; res.setHeader("Content-Type", "application/json; charset=utf-8"); res.setHeader("Cache-Control", "no-store"); res.end(JSON.stringify(data)); }
class HttpError extends Error { constructor(code, msg) { super(msg); this.code = code; } }
const fail = (code, msg) => { throw new HttpError(code, msg); };
const body = req => (typeof req.body === "string" ? safeJson(req.body) : req.body) || {};
function safeJson(s) { try { return JSON.parse(s); } catch { return Object.fromEntries(new URLSearchParams(s)); } }

const PG_URL = () => env("DATABASE_URL") || env("POSTGRES_URL") || env("DATABASE_URL_UNPOOLED");
/* Neon : requête SQL paramétrée envoyée en HTTP (aucune dépendance) */
async function sql(query, params = []) {
  const url = PG_URL(); const host = new URL(url.replace(/^postgres(ql)?:/, "https:")).hostname;
  const r = await fetch(env("PG_HTTP_ENDPOINT") || ("https://" + host + "/sql"), {
    method: "POST",
    headers: { "Neon-Connection-String": url, "Neon-Raw-Text-Output": "true", "Content-Type": "application/json" },
    body: JSON.stringify({ query, params: params.map(v => v === null || v === undefined ? null : typeof v === "object" ? JSON.stringify(v) : String(v)) })
  });
  const t = await r.text();
  if (!r.ok) fail(500, "Erreur base de données : " + t.slice(0, 300));
  return JSON.parse(t);
}
/* exécute une requête qui renvoie une seule valeur JSON (json_agg) */
async function sqlJson(query, params) {
  const out = await sql(query, params); const row = (out.rows || [])[0]; if (!row) return [];
  let v = Array.isArray(row) ? row[0] : (row.r !== undefined ? row.r : Object.values(row)[0]);
  if (typeof v === "string") v = JSON.parse(v); return v || [];
}
const IDENT = /^[a-z_][a-z0-9_]*$/;
const qi = id => { if (!IDENT.test(id)) fail(400, "Identifiant invalide : " + id); return '"' + id + '"'; };
/* traduit les chemins de style REST (table?col=eq.x&order=...&limit=...) en SQL paramétré */
function sqlWhere(sp, params) {
  const conds = [];
  for (const [k, v] of sp) {
    if (["select", "order", "limit", "on_conflict"].includes(k)) continue;
    if (k === "or") {
      const ors = v.replace(/^\(|\)$/g, "").split(",").map(part => {
        const [c, op, ...rest] = part.split("."); if (op !== "ilike") fail(400, "Filtre non pris en charge");
        params.push(rest.join(".").replace(/\*/g, "%")); return qi(c) + "::text ILIKE $" + params.length;
      });
      conds.push("(" + ors.join(" OR ") + ")"); continue;
    }
    const i = v.indexOf("."); const op = v.slice(0, i), val = v.slice(i + 1);
    if (op === "in") { params.push("{" + val.replace(/^\(|\)$/g, "") + "}"); conds.push(qi(k) + "::text = ANY($" + params.length + "::text[])"); continue; }
    const OPS = { eq: "=", gte: ">=", gt: ">", lt: "<", lte: "<=", neq: "<>" };
    if (!OPS[op]) fail(400, "Filtre non pris en charge : " + op);
    params.push(val); conds.push(qi(k) + " " + OPS[op] + " $" + params.length);
  }
  return conds.length ? " WHERE " + conds.join(" AND ") : "";
}
async function pgdb(path, method, data, prefer) {
  await migrate();
  const [table, qs = ""] = path.split("?"); const sp = new URLSearchParams(qs); const t = qi(table); const params = [];
  const agg = inner => "WITH x AS (" + inner + ") SELECT coalesce(json_agg(x), '[]'::json) AS r FROM x";
  if (method === "GET") {
    const sel = sp.get("select"); const cols = !sel || sel === "*" ? "*" : sel.split(",").map(qi).join(", ");
    let q = "SELECT " + cols + " FROM " + t + sqlWhere(sp, params);
    const ord = sp.get("order"); if (ord) { const [c, d] = ord.split("."); q += " ORDER BY " + qi(c) + (d === "desc" ? " DESC" : " ASC"); }
    const lim = parseInt(sp.get("limit"), 10); if (lim > 0) q += " LIMIT " + Math.min(lim, 1000);
    return sqlJson(agg(q), params);
  }
  if (method === "POST") {
    const rows = Array.isArray(data) ? data : [data]; if (!rows.length) return [];
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))];
    let q;
    if (rows.length === 1) q = "INSERT INTO " + t + " (" + cols.map(qi).join(", ") + ") VALUES (" + cols.map(c => { params.push(rows[0][c]); return "$" + params.length; }).join(", ") + ")";
    else { params.push(rows); q = "INSERT INTO " + t + " (" + cols.map(qi).join(", ") + ") SELECT " + cols.map(qi).join(", ") + " FROM json_populate_recordset(NULL::" + t + ", $1::json)"; }
    if (/merge-duplicates/.test(prefer || "")) q += " ON CONFLICT (" + qi(sp.get("on_conflict") || "id") + ") DO UPDATE SET " + cols.filter(c => c !== (sp.get("on_conflict") || "id")).map(c => qi(c) + " = EXCLUDED." + qi(c)).join(", ");
    return sqlJson(agg(q + " RETURNING *"), params);
  }
  if (method === "PATCH") {
    const sets = Object.keys(data).map(c => { params.push(data[c]); return qi(c) + " = $" + params.length; });
    return sqlJson(agg("UPDATE " + t + " SET " + sets.join(", ") + sqlWhere(sp, params) + " RETURNING *"), params);
  }
  if (method === "DELETE") return sqlJson(agg("DELETE FROM " + t + sqlWhere(sp, params) + " RETURNING *"), params);
  fail(400, "Méthode non prise en charge");
}
/* création automatique des tables (Neon / Postgres) */
const SCHEMA_VERSION = "3";
const MIGRATIONS = [
  "CREATE EXTENSION IF NOT EXISTS pgcrypto",
  "CREATE TABLE IF NOT EXISTS app_meta (key text PRIMARY KEY, value text, updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS app_users (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), device_id text UNIQUE NOT NULL, phone text, name text, status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','expired','suspended')), trial_ends_at timestamptz, paid_until timestamptz, demo_renew_count int NOT NULL DEFAULT 0, is_demo_renewable boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(), last_seen_at timestamptz NOT NULL DEFAULT now())",
  "CREATE INDEX IF NOT EXISTS app_users_phone ON app_users(phone)",
  "CREATE TABLE IF NOT EXISTS admins (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), role text NOT NULL, username text UNIQUE NOT NULL, pass_hash text NOT NULL, email text, name text, permissions jsonb NOT NULL DEFAULT '[]'::jsonb, active boolean NOT NULL DEFAULT true, last_active_at timestamptz NOT NULL DEFAULT now(), warned_at timestamptz, created_at timestamptz NOT NULL DEFAULT now())",
  "ALTER TABLE admins ADD COLUMN IF NOT EXISTS name text",
  "ALTER TABLE admins ADD COLUMN IF NOT EXISTS permissions jsonb NOT NULL DEFAULT '[]'::jsonb",
  "ALTER TABLE admins ADD COLUMN IF NOT EXISTS active boolean NOT NULL DEFAULT true",
  "ALTER TABLE admins DROP CONSTRAINT IF EXISTS admins_role_check",
  "ALTER TABLE admins ADD CONSTRAINT admins_role_check CHECK (role IN ('SUPER_ADMIN','SECONDARY_ADMIN','STAFF'))",
  "CREATE TABLE IF NOT EXISTS app_config (id int PRIMARY KEY DEFAULT 1 CHECK (id = 1), version int NOT NULL DEFAULT 1, data jsonb NOT NULL DEFAULT '{}'::jsonb, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text)",
  "CREATE TABLE IF NOT EXISTS app_config_history (id bigserial PRIMARY KEY, version int NOT NULL, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), updated_by text)",
  "CREATE TABLE IF NOT EXISTS payments (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transaction_id text UNIQUE NOT NULL, user_id uuid REFERENCES app_users(id) ON DELETE SET NULL, amount int NOT NULL, currency text NOT NULL DEFAULT 'XOF', method text, plan text, days int NOT NULL DEFAULT 30, status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed','cancelled','refunded')), applied boolean NOT NULL DEFAULT false, raw jsonb, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE INDEX IF NOT EXISTS payments_status ON payments(status, created_at DESC)",
  "CREATE TABLE IF NOT EXISTS app_events (id bigserial PRIMARY KEY, user_id uuid REFERENCES app_users(id) ON DELETE CASCADE, type text NOT NULL, at timestamptz NOT NULL DEFAULT now(), data jsonb, received_at timestamptz NOT NULL DEFAULT now())",
  "CREATE INDEX IF NOT EXISTS app_events_at ON app_events(at DESC)",
  "CREATE TABLE IF NOT EXISTS audit_logs (id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL, action text NOT NULL, details jsonb)",
  "CREATE INDEX IF NOT EXISTS audit_logs_at ON audit_logs(at DESC)"
];
let MIGRATED = false;
async function migrate() {
  if (MIGRATED) return;
  try { const r = await sqlJson("SELECT coalesce(json_agg(value), '[]'::json) AS r FROM app_meta WHERE key = 'schema'"); if (r[0] === SCHEMA_VERSION) { MIGRATED = true; return; } } catch {}
  for (const m of MIGRATIONS) await sql(m);
  await sql("INSERT INTO app_meta (key, value) VALUES ('schema', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()", [SCHEMA_VERSION]);
  MIGRATED = true;
}
async function db(path, { method = "GET", data, prefer } = {}) {
  if (PG_URL()) return pgdb(path, method, data, prefer);
  if (!env("SUPABASE_URL") || !env("SUPABASE_SERVICE_KEY")) fail(503, "Base de données non configurée : ajoutez Neon au projet Vercel (DATABASE_URL), ou SUPABASE_URL / SUPABASE_SERVICE_KEY.");
  const r = await fetch(env("SUPABASE_URL").replace(/\/$/, "") + "/rest/v1/" + path, {
    method,
    headers: { apikey: env("SUPABASE_SERVICE_KEY"), Authorization: "Bearer " + env("SUPABASE_SERVICE_KEY"), "Content-Type": "application/json", Prefer: prefer || "return=representation" },
    body: data === undefined ? undefined : JSON.stringify(data)
  });
  const t = await r.text();
  if (!r.ok) fail(500, "Erreur base de données : " + t.slice(0, 200));
  return t ? JSON.parse(t) : null;
}
/* secrets gardés dans la base quand ils ne sont pas définis sur Vercel */
async function meta(key) { const r = await db("app_meta?key=eq." + key + "&select=value"); return r[0] ? r[0].value : null; }
async function setMeta(key, value) { await db("app_meta?on_conflict=key", { method: "POST", data: { key, value }, prefer: "resolution=merge-duplicates,return=minimal" }); }
let TOKEN_SECRET = null;
async function tokenSecret() {
  if (env("ADMIN_TOKEN_SECRET").length >= 24) return env("ADMIN_TOKEN_SECRET");
  if (TOKEN_SECRET) return TOKEN_SECRET;
  let v = await meta("token_secret").catch(() => null);
  if (!v) { v = crypto.randomBytes(48).toString("base64url"); await setMeta("token_secret", v); }
  return (TOKEN_SECRET = v);
}
async function setupCode() {
  if (env("ADMIN_SETUP_CODE")) return env("ADMIN_SETUP_CODE");
  let v = await meta("setup_code");
  if (!v) { v = crypto.randomBytes(5).toString("hex").toUpperCase(); await setMeta("setup_code", v); }
  console.log("Djassa Live : code d'installation de l'administrateur général = " + v);
  return v;
}
const one = async p => (await db(p))[0] || null;
const enc = encodeURIComponent;
async function audit(actor, action, details) { try { await db("audit_logs", { method: "POST", data: { actor, action, details: details || null }, prefer: "return=minimal" }); } catch {} }

/* mots de passe : scrypt (intégré à Node), sel aléatoire, comparaison à temps constant */
function hashPass(p) { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(String(p), salt, 64, { N: 16384, r: 8, p: 1 }); return "scrypt$" + salt.toString("hex") + "$" + h.toString("hex"); }
function checkPass(p, stored) {
  const [alg, salt, hash] = String(stored || "").split("$"); if (alg !== "scrypt") return false;
  const h = crypto.scryptSync(String(p), Buffer.from(salt, "hex"), 64, { N: 16384, r: 8, p: 1 });
  const ref = Buffer.from(hash, "hex"); return ref.length === h.length && crypto.timingSafeEqual(ref, h);
}
/* jetons de session admin signés HMAC */
const b64 = s => Buffer.from(s).toString("base64url");
const SESSION_DAYS = 30; // « connecté en permanence » : session de 30 jours, renouvelée à chaque activité
async function sign(payload) {
  const sec = await tokenSecret(); const p = b64(JSON.stringify(payload)); return p + "." + crypto.createHmac("sha256", sec).update(p).digest("base64url");
}
const newToken = a => sign({ sub: a.id, role: a.role, exp: Date.now() + SESSION_DAYS * DAY });
async function verify(token) {
  const [p, s] = String(token || "").split("."); if (!p || !s) return null;
  const good = crypto.createHmac("sha256", await tokenSecret()).update(p).digest("base64url");
  if (good.length !== s.length || !crypto.timingSafeEqual(Buffer.from(good), Buffer.from(s))) return null;
  const data = JSON.parse(Buffer.from(p, "base64url").toString()); return data.exp > Date.now() ? data : null;
}

/* ---------- statut d'accès (le serveur fait foi, pas l'horloge du téléphone) ---------- */
function effective(u) {
  if (!u) return null;
  const t = Date.now();
  let status = "expired";
  if (u.status === "suspended") status = "suspended";
  else if (u.paid_until && new Date(u.paid_until) > t) status = "active";
  else if (u.trial_ends_at && new Date(u.trial_ends_at) > t) status = "trial";
  const end = status === "active" ? u.paid_until : status === "trial" ? u.trial_ends_at : null;
  return { id: u.id, status, ends_at: end, days_left: end ? Math.max(0, Math.ceil((new Date(end) - t) / DAY)) : 0, phone: u.phone, name: u.name, demo_renew_count: u.demo_renew_count, is_demo_renewable: u.is_demo_renewable };
}
async function syncStatus(u) { const e = effective(u); if (u.status !== e.status) await db("app_users?id=eq." + u.id, { method: "PATCH", data: { status: e.status }, prefer: "return=minimal" }); return e; }

async function getConfig() {
  const row = await one("app_config?id=eq.1&select=*");
  if (row) return { version: row.version, data: { ...DEFAULT_CONFIG, ...row.data } };
  return { version: 0, data: DEFAULT_CONFIG };
}

/* ---------- paiements (CinetPay : Orange Money, MTN MoMo, Moov Money, Wave, cartes) ---------- */
const CP = "https://api-checkout.cinetpay.com/v2";
const METHOD_CHANNEL = { orange: "MOBILE_MONEY", mtn: "MOBILE_MONEY", moov: "MOBILE_MONEY", wave: "WALLET", card: "CREDIT_CARD" };
async function cinetpayCheck(tx) {
  const r = await fetch(CP + "/payment/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ apikey: env("CINETPAY_APIKEY"), site_id: env("CINETPAY_SITE_ID"), transaction_id: tx }) });
  return r.json();
}
async function initPayment(u, planId, method, site) {
  const cfg = (await getConfig()).data;
  const plan = (cfg.plans || []).find(p => p.id === planId); if (!plan) fail(400, "Formule inconnue");
  if (!cfg.payment_methods[method]) fail(400, "Moyen de paiement désactivé");
  if (!env("CINETPAY_APIKEY") || !env("CINETPAY_SITE_ID")) fail(503, "Le paiement en ligne n'est pas encore activé. Contactez le service client.");
  const tx = "DJ" + Date.now().toString(36).toUpperCase() + crypto.randomBytes(3).toString("hex").toUpperCase();
  await db("payments", { method: "POST", data: { transaction_id: tx, user_id: u.id, amount: plan.amount, method, plan: plan.id, days: plan.days }, prefer: "return=minimal" });
  const r = await fetch(CP + "/payment", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    apikey: env("CINETPAY_APIKEY"), site_id: env("CINETPAY_SITE_ID"), transaction_id: tx, amount: plan.amount, currency: "XOF",
    description: "Djassa Live " + plan.label, channels: METHOD_CHANNEL[method] || "ALL", lang: "FR",
    notify_url: site + "/api/pay/notify", return_url: site + "/index.html?paiement=" + tx,
    customer_phone_number: u.phone || "", customer_name: u.name || "Client", customer_surname: "Djassa" }) });
  const out = await r.json();
  if (!out.data || !out.data.payment_url) { await db("payments?transaction_id=eq." + tx, { method: "PATCH", data: { status: "failed", raw: out }, prefer: "return=minimal" }); fail(502, "Paiement refusé par l'opérateur : " + (out.message || out.description || "erreur")); }
  return { transaction_id: tx, payment_url: out.data.payment_url, amount: plan.amount, plan: plan.label };
}
/* signature HMAC des notifications CinetPay (en-tête x-token), si CINETPAY_SECRET_KEY est défini */
const CP_FIELDS = ["cpm_site_id","cpm_trans_id","cpm_trans_date","cpm_amount","cpm_currency","signature","payment_method","cel_phone_num","cpm_phone_prefixe","cpm_language","cpm_version","cpm_payment_config","cpm_page_action","cpm_custom","cpm_designation","cpm_error_message"];
function notifySignatureOk(req, b) {
  if (!env("CINETPAY_SECRET_KEY")) return true;
  const tok = String(req.headers["x-token"] || ""); if (!tok) return false;
  const h = crypto.createHmac("sha256", env("CINETPAY_SECRET_KEY")).update(CP_FIELDS.map(f => b[f] == null ? "" : String(b[f])).join("")).digest("hex");
  return h.length === tok.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(tok));
}
/* idempotent : un paiement n'active les droits qu'une seule fois, même si la notification arrive deux fois */
async function settle(tx, actor = "cinetpay") {
  const pay = await one("payments?transaction_id=eq." + enc(tx) + "&select=*");
  if (!pay) fail(404, "Transaction inconnue");
  if (pay.applied || ["failed", "cancelled", "refunded"].includes(pay.status)) return pay;
  if (!env("CINETPAY_APIKEY")) return pay;
  const r = await cinetpayCheck(tx);
  const st = r && r.data && r.data.status;
  let status = "pending";
  if (st === "ACCEPTED") status = "success"; else if (st === "REFUSED") status = "failed"; else if (st === "CANCELED" || st === "CANCELLED") status = "cancelled";
  if (status === "success" && Number(r.data.amount) < pay.amount) status = "failed";
  if (status === "pending") return pay;
  // verrou optimiste : seule la première mise à jour avec applied=false passe
  const upd = await db("payments?transaction_id=eq." + enc(tx) + "&applied=eq.false", { method: "PATCH", data: { status, applied: status === "success", raw: r, updated_at: iso(now()) } });
  if (!upd.length) return one("payments?transaction_id=eq." + enc(tx) + "&select=*");
  if (status === "success" && pay.user_id) {
    const u = await one("app_users?id=eq." + pay.user_id + "&select=*");
    const from = u.paid_until && new Date(u.paid_until) > now() ? new Date(u.paid_until) : now();
    await db("app_users?id=eq." + u.id, { method: "PATCH", data: { paid_until: iso(+from + pay.days * DAY), status: "active" }, prefer: "return=minimal" });
  }
  await audit(actor, "payment_" + status, { tx, amount: pay.amount, method: pay.method });
  return upd[0];
}

/* ---------- administrateurs ---------- */
/* domaines d'administration : chaque membre de l'équipe reçoit un ou plusieurs domaines */
const PERMS = {
  users: "Utilisateurs (démo, payant, suspension)", payments: "Paiements et remboursements", appearance: "Apparence et thèmes",
  interface: "Onglets, options, textes", demo: "Démo et tarifs", updates: "Mises à jour", catalog: "Catalogue",
  ai: "Commande IA (Claude / Gemini)", activity: "Activité des utilisateurs", audit: "Journal"
};
const CONFIG_PERM = { theme: "appearance", tabs: "interface", features: "interface", layout: "interface", texts: "interface", trial: "demo", plans: "demo", payment_methods: "demo", app_version: "updates", release: "updates", update_policy: "updates", catalog: "catalog", claude_command_enabled: "ai", claude_secondary_allowed: "ai", ai_provider: "ai" };
function permsOf(a) { return a.role === "STAFF" ? (Array.isArray(a.permissions) ? a.permissions : []) : Object.keys(PERMS); }
function need(a, perm) { if (!permsOf(a).includes(perm)) fail(403, "Vous n'avez pas le droit « " + (PERMS[perm] || perm) + " ». Demandez-le à l'administrateur général."); }
async function adminAuth(req, opts = {}) {
  const tok = await verify((req.headers.authorization || "").replace(/^Bearer /, ""));
  if (!tok) fail(401, "Session expirée, reconnectez-vous.");
  const a = await one("admins?id=eq." + tok.sub + "&select=id,role,username,name,email,permissions,active,last_active_at");
  if (!a) fail(401, "Compte administrateur introuvable.");
  if (a.active === false) fail(401, "Compte désactivé par l'administrateur général.");
  a.perms = permsOf(a);
  if (a.role === "SECONDARY_ADMIN" && !(await superInactive())) fail(403, "L'administrateur général est actif : le second administrateur ne peut pas prendre la main.");
  if (opts.superOnly && a.role !== "SUPER_ADMIN") fail(403, "Réservé à l'administrateur général.");
  await db("admins?id=eq." + a.id, { method: "PATCH", data: { last_active_at: iso(now()), ...(a.role === "SUPER_ADMIN" ? { warned_at: null } : {}) }, prefer: "return=minimal" });
  return a;
}
async function superInactive() {
  const s = await one("admins?role=eq.SUPER_ADMIN&select=last_active_at");
  return !s || Date.now() - new Date(s.last_active_at) >= INACTIVITY_DAYS * DAY;
}
/* alerte SMS (Twilio) à l'administrateur général : ALERT_PHONE, TWILIO_SID, TWILIO_TOKEN, TWILIO_FROM */
async function alertSms(text) {
  if (!env("ALERT_PHONE") || !env("TWILIO_SID") || !env("TWILIO_TOKEN") || !env("TWILIO_FROM")) return;
  try { await fetch("https://api.twilio.com/2010-04-01/Accounts/" + env("TWILIO_SID") + "/Messages.json", { method: "POST", headers: { Authorization: "Basic " + Buffer.from(env("TWILIO_SID") + ":" + env("TWILIO_TOKEN")).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ To: env("ALERT_PHONE"), From: env("TWILIO_FROM"), Body: text.slice(0, 300) }) }); } catch {}
}
async function alertMail(to, subject, text) {
  await alertSms(subject + " — " + text);
  if (!to || !env("RESEND_API_KEY")) return;
  try { await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: "Bearer " + env("RESEND_API_KEY"), "Content-Type": "application/json" }, body: JSON.stringify({ from: env("ALERT_FROM") || "Djassa Live <onboarding@resend.dev>", to, subject, text }) }); } catch {}
}

/* ---------- commande Claude (périmètre limité à des actions vérifiées) ---------- */
const CLAUDE_TOOLS = [
  { name: "payments_summary", description: "Résumé des encaissements sur N jours : total, nombre par statut et par moyen de paiement.", input_schema: { type: "object", properties: { days: { type: "integer", minimum: 1, maximum: 365 } }, required: ["days"] } },
  { name: "get_payment", description: "Détail d'une transaction par son identifiant.", input_schema: { type: "object", properties: { transaction_id: { type: "string" } }, required: ["transaction_id"] } },
  { name: "recheck_payment", description: "Revérifie une transaction auprès de l'opérateur et active l'abonnement si elle est payée (idempotent).", input_schema: { type: "object", properties: { transaction_id: { type: "string" } }, required: ["transaction_id"] } },
  { name: "list_anomalies", description: "Paiements en attente depuis plus d'une heure, échecs récents, utilisateurs payés mais expirés.", input_schema: { type: "object", properties: {} } },
  { name: "find_user", description: "Cherche un utilisateur par téléphone ou nom.", input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "renew_trial", description: "Renouvelle la démo d'un utilisateur de N jours (si autorisé pour lui).", input_schema: { type: "object", properties: { user_id: { type: "string" }, days: { type: "integer", minimum: 1, maximum: 60 } }, required: ["user_id", "days"] } },
  { name: "create_payment_link", description: "Crée une demande de paiement (lien à envoyer au client) pour un utilisateur, une formule et un moyen de paiement.", input_schema: { type: "object", properties: { user_id: { type: "string" }, plan: { type: "string", description: "id de la formule (ex. mois, trimestre, an)" }, method: { type: "string", enum: ["orange", "mtn", "moov", "wave", "card"] } }, required: ["user_id", "plan", "method"] } }
];
async function runTool(name, i, admin) {
  if (name === "payments_summary") {
    const rows = await db("payments?created_at=gte." + iso(Date.now() - i.days * DAY) + "&select=amount,status,method");
    const by = (k) => rows.reduce((m, r) => (m[r[k] || "?"] = (m[r[k] || "?"] || 0) + 1, m), {});
    return { total_encaisse: rows.filter(r => r.status === "success").reduce((a, r) => a + r.amount, 0), devise: "XOF", par_statut: by("status"), par_moyen: by("method"), nombre: rows.length };
  }
  if (name === "get_payment") return one("payments?transaction_id=eq." + enc(i.transaction_id) + "&select=transaction_id,amount,method,plan,status,applied,created_at,user_id");
  if (name === "recheck_payment") { const p = await settle(i.transaction_id, "claude:" + admin.username); return { transaction_id: p.transaction_id, status: p.status, applied: p.applied }; }
  if (name === "list_anomalies") {
    const pend = await db("payments?status=eq.pending&created_at=lt." + iso(Date.now() - 3600000) + "&select=transaction_id,amount,method,created_at&limit=20");
    const failed = await db("payments?status=eq.failed&created_at=gte." + iso(Date.now() - 7 * DAY) + "&select=transaction_id,amount,method,created_at&limit=20");
    return { en_attente_plus_1h: pend, echecs_7_jours: failed };
  }
  if (name === "find_user") { const q = enc("*" + i.query.replace(/[*,()]/g, "") + "*"); return (await db("app_users?or=(phone.ilike." + q + ",name.ilike." + q + ")&select=*&limit=10")).map(effective); }
  if (name === "renew_trial") return userAction({ id: i.user_id, action: "renew_trial", days: i.days }, admin, "claude:" + admin.username);
  if (name === "create_payment_link") { const u = await one("app_users?id=eq." + enc(i.user_id) + "&select=*"); if (!u) return { erreur: "utilisateur introuvable" }; const r = await initPayment(u, i.plan, i.method, env("SITE_URL")); await audit("claude:" + admin.username, "payment_link_created", { user: u.id, tx: r.transaction_id }); return r; }
  return { erreur: "outil inconnu" };
}
const AI_SYSTEM = "Tu es l'assistant d'administration de Djassa Live (commerce à distance à Abidjan). Tu aides l'administrateur à suivre les paiements (Orange Money, MTN MoMo, Moov Money, Wave, carte) et les abonnements. Tu n'utilises que les outils fournis, tu réponds en français, brièvement, avec les montants en FCFA. Tu ne modifies rien sans que l'administrateur l'ait demandé explicitement.";
/* fournisseur choisi dans la console : auto (Claude puis Gemini en secours), claude ou gemini */
async function aiCommand(message, history, admin, provider) {
  const order = provider === "gemini" ? ["gemini"] : provider === "claude" ? ["claude"] : ["claude", "gemini"];
  const errors = [];
  for (const p of order) {
    if (p === "claude" && !env("ANTHROPIC_API_KEY")) { errors.push("Claude : ANTHROPIC_API_KEY non configurée"); continue; }
    if (p === "gemini" && !env("GEMINI_API_KEY")) { errors.push("Gemini : GEMINI_API_KEY non configurée"); continue; }
    try { const r = p === "claude" ? await claudeCommand(message, history, admin) : await geminiCommand(message, history, admin); return { ...r, provider: p, fallback: errors.length ? errors : undefined }; }
    catch (e) { errors.push((p === "claude" ? "Claude : " : "Gemini : ") + e.message); }
  }
  fail(503, errors.join(" · ") || "Aucune IA disponible.");
}
async function geminiCommand(message, history, admin) {
  const tools = [{ functionDeclarations: CLAUDE_TOOLS.map(t => ({ name: t.name, description: t.description, parameters: t.input_schema.properties && Object.keys(t.input_schema.properties).length ? t.input_schema : undefined })) }];
  const contents = [...(Array.isArray(history) ? history.slice(-10) : []).map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] })), { role: "user", parts: [{ text: String(message).slice(0, 4000) }] }];
  const model = env("GEMINI_MODEL") || "gemini-flash-latest"; const log = [];
  for (let step = 0; step < 6; step++) {
    const r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent", { method: "POST", headers: { "x-goog-api-key": env("GEMINI_API_KEY"), "Content-Type": "application/json" }, body: JSON.stringify({ systemInstruction: { parts: [{ text: AI_SYSTEM }] }, contents, tools }) });
    const out = await r.json();
    if (!r.ok) throw new Error((out.error && out.error.message) || "erreur " + r.status);
    const cand = out.candidates && out.candidates[0]; if (!cand || !cand.content) throw new Error("réponse vide de Gemini");
    const parts = cand.content.parts || [];
    contents.push(cand.content);
    const calls = parts.filter(p => p.functionCall);
    if (!calls.length) return { reply: parts.filter(p => p.text && !p.thought).map(p => p.text).join("\n") || "(pas de réponse)", tools: log };
    const responses = [];
    for (const c of calls) {
      let res; try { res = await runTool(c.functionCall.name, c.functionCall.args || {}, admin); } catch (e) { res = { erreur: e.message }; }
      log.push({ outil: c.functionCall.name, entree: c.functionCall.args });
      responses.push({ functionResponse: { name: c.functionCall.name, id: c.functionCall.id, response: { result: JSON.parse(JSON.stringify(res === undefined ? null : res)) } } });
    }
    contents.push({ role: "user", parts: responses });
    await audit("gemini:" + admin.username, "ai_tools", { tools: calls.map(c => c.functionCall.name) });
  }
  return { reply: "J'ai atteint la limite d'étapes pour cette demande.", tools: log };
}
async function claudeCommand(message, history, admin) {
  const messages = [...(Array.isArray(history) ? history.slice(-10) : []), { role: "user", content: String(message).slice(0, 4000) }];
  const system = AI_SYSTEM;
  const log = [];
  for (let step = 0; step < 6; step++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", { method: "POST", headers: { "x-api-key": env("ANTHROPIC_API_KEY"), "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model: env("CLAUDE_MODEL") || "claude-sonnet-5-5", max_tokens: 1200, system, tools: CLAUDE_TOOLS, messages }) });
    const out = await r.json();
    if (!r.ok) throw new Error((out.error && out.error.message) || "erreur " + r.status);
    messages.push({ role: "assistant", content: out.content });
    const uses = out.content.filter(c => c.type === "tool_use");
    if (!uses.length) return { reply: out.content.filter(c => c.type === "text").map(c => c.text).join("\n"), tools: log };
    const results = [];
    for (const u of uses) {
      let res; try { res = await runTool(u.name, u.input || {}, admin); } catch (e) { res = { erreur: e.message }; }
      log.push({ outil: u.name, entree: u.input }); results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(res).slice(0, 8000) });
    }
    messages.push({ role: "user", content: results });
    await audit("claude:" + admin.username, "claude_tools", { tools: uses.map(u => u.name) });
  }
  return { reply: "J'ai atteint la limite d'étapes pour cette demande.", tools: log };
}

/* ---------- actions sur les utilisateurs ---------- */
async function userAction(b, admin, actor) {
  const u = await one("app_users?id=eq." + enc(b.id) + "&select=*"); if (!u) fail(404, "Utilisateur introuvable");
  const days = Math.max(1, Math.min(3650, parseInt(b.days, 10) || 7));
  let patch = {};
  if (b.action === "renew_trial") {
    if (!u.is_demo_renewable && !String(actor).startsWith("admin")) fail(403, "Démo non renouvelable pour cet utilisateur.");
    const from = u.trial_ends_at && new Date(u.trial_ends_at) > now() ? new Date(u.trial_ends_at) : now();
    patch = { trial_ends_at: iso(+from + days * DAY), demo_renew_count: u.demo_renew_count + 1, status: u.status === "suspended" ? "suspended" : "trial" };
  } else if (b.action === "end_trial") patch = { trial_ends_at: iso(now()) };
  else if (b.action === "activate") { const from = u.paid_until && new Date(u.paid_until) > now() ? new Date(u.paid_until) : now(); patch = { paid_until: iso(+from + days * DAY), status: "active" }; }
  else if (b.action === "cancel_paid") patch = { paid_until: iso(now()) };
  else if (b.action === "suspend") patch = { status: "suspended" };
  else if (b.action === "unsuspend") patch = { status: "trial" };
  else if (b.action === "renewable") patch = { is_demo_renewable: !!b.value };
  else fail(400, "Action inconnue");
  const [nu] = await db("app_users?id=eq." + u.id, { method: "PATCH", data: patch });
  const e = await syncStatus(nu);
  await audit(actor, "user_" + b.action, { user: u.id, phone: u.phone, days });
  return e;
}

/* ---------- routeur ---------- */
module.exports = async (req, res) => {
  const path = String(req.query.path || "").replace(/^\/+|\/+$/g, "");
  const M = req.method;
  try {
    if (M === "OPTIONS") return send(res, 204, {});

    /* --- public : application --- */
    if (path === "config" && M === "GET") return send(res, 200, await getConfig());

    if (path === "me" && M === "POST") {
      const b = body(req); const device = String(b.device_id || "").slice(0, 80);
      if (device.length < 8) fail(400, "Identifiant d'appareil manquant");
      let u = await one("app_users?device_id=eq." + enc(device) + "&select=*");
      const patch = { last_seen_at: iso(now()) };
      if (b.phone) patch.phone = String(b.phone).replace(/[^\d+]/g, "").slice(0, 20);
      if (b.name) patch.name = String(b.name).slice(0, 60);
      if (!u) {
        const cfg = (await getConfig()).data;
        [u] = await db("app_users", { method: "POST", data: { device_id: device, trial_ends_at: iso(Date.now() + (cfg.trial.days || 7) * DAY), is_demo_renewable: cfg.trial.renewable !== false, ...patch } });
        await audit("app", "user_trial_start", { user: u.id });
      } else[u] = await db("app_users?id=eq." + u.id, { method: "PATCH", data: patch });
      return send(res, 200, { user: await syncStatus(u), server_time: iso(now()) });
    }

    if (path === "pay/init" && M === "POST") {
      const b = body(req);
      const u = await one("app_users?device_id=eq." + enc(String(b.device_id || "")) + "&select=*"); if (!u) fail(404, "Appareil non enregistré");
      if (u.status === "suspended") fail(403, "Compte suspendu.");
      const r0 = await initPayment(u, b.plan, b.method, env("SITE_URL") || ("https://" + req.headers.host));
      return send(res, 200, { transaction_id: r0.transaction_id, payment_url: r0.payment_url });
    }
    if (path === "pay/notify") { // webhook CinetPay : on ne croit pas la notification, on revérifie auprès de l'API
      const b = body(req); const tx = b.cpm_trans_id || req.query.cpm_trans_id;
      if (!notifySignatureOk(req, b)) { await audit("cinetpay", "notify_bad_signature", { tx: tx || null }); return send(res, 403, { error: "signature invalide" }); }
      if (tx) await settle(String(tx)).catch(() => {});
      return send(res, 200, { ok: true });
    }
    if (path === "events" && M === "POST") { // actions faites hors ligne, envoyées au retour du réseau
      const b = body(req); const u = await one("app_users?device_id=eq." + enc(String(b.device_id || "")) + "&select=id");
      if (!u) fail(404, "Appareil non enregistré");
      const ev = (Array.isArray(b.events) ? b.events : []).slice(0, 50).map(e => ({ user_id: u.id, type: String(e.type || "?").slice(0, 40), at: e.at && !isNaN(new Date(e.at)) ? iso(e.at) : iso(now()), data: e.data && typeof e.data === "object" ? e.data : null }));
      if (ev.length) await db("app_events", { method: "POST", data: ev, prefer: "return=minimal" });
      return send(res, 200, { received: ev.length });
    }
    if (path === "pay/status" && M === "GET") { const p = await settle(String(req.query.tx || "")); return send(res, 200, { status: p.status, applied: p.applied }); }

    /* --- tâche quotidienne : alerte d'inactivité de l'administrateur général --- */
    if (path === "cron") {
      if (env("CRON_SECRET") && req.headers.authorization !== "Bearer " + env("CRON_SECRET")) fail(401, "Non autorisé");
      const s = await one("admins?role=eq.SUPER_ADMIN&select=*"); const sec = await one("admins?role=eq.SECONDARY_ADMIN&select=*");
      if (s) {
        const idle = (Date.now() - new Date(s.last_active_at)) / DAY;
        if (idle >= INACTIVITY_DAYS - 1 && !s.warned_at) {
          await alertMail(s.email, "Djassa Live : connectez-vous", "Vous ne vous êtes pas connecté depuis " + Math.floor(idle) + " jours. Au-delà de 7 jours, le second administrateur pourra prendre le contrôle.");
          await db("admins?id=eq." + s.id, { method: "PATCH", data: { warned_at: iso(now()) }, prefer: "return=minimal" });
          await audit("system", "super_admin_inactivity_warning", { days: Math.floor(idle) });
        }
      }
      const expired = await db("app_users?status=in.(trial,active)&select=*&limit=500");
      for (const u of expired) await syncStatus(u);
      return send(res, 200, { ok: true, second_admin_unlocked: !!sec && (await superInactive()) });
    }

    /* --- administration --- */
    if (path === "admin/state" && M === "GET") {
      const count = await db("admins?select=role");
      const setup = !count.some(a => a.role === "SUPER_ADMIN"); if (setup) await setupCode();
      return send(res, 200, { setup_needed: setup, setup_code_from: env("ADMIN_SETUP_CODE") ? "vercel" : "logs", secondary_exists: count.some(a => a.role === "SECONDARY_ADMIN"), secondary_unlocked: await superInactive() });
    }
    if (path === "admin/setup" && M === "POST") {
      const b = body(req);
      const code = await setupCode();
      if (!b.code || String(b.code).trim().toUpperCase() !== String(code).toUpperCase()) { await audit("?", "setup_bad_code", {}); fail(403, "Code d'installation incorrect."); }
      if (await one("admins?role=eq.SUPER_ADMIN&select=id")) fail(409, "L'administrateur général existe déjà.");
      if (String(b.password || "").length < 10) fail(400, "Mot de passe : 10 caractères minimum.");
      const [a] = await db("admins", { method: "POST", data: { role: "SUPER_ADMIN", username: String(b.username).trim().toLowerCase(), pass_hash: hashPass(b.password), email: b.email || null } });
      if (!(await one("app_config?id=eq.1&select=id"))) await db("app_config", { method: "POST", data: { id: 1, version: 1, data: DEFAULT_CONFIG, updated_by: a.username }, prefer: "return=minimal" });
      await audit(a.username, "super_admin_created", {});
      return send(res, 200, { token: await newToken(a), role: a.role, username: a.username });
    }
    if (path === "admin/login" && M === "POST") {
      const b = body(req);
      const a = await one("admins?username=eq." + enc(String(b.username || "").trim().toLowerCase()) + "&select=*");
      if (!a || !checkPass(b.password, a.pass_hash)) { await audit(String(b.username || "?"), "admin_login_failed", {}); fail(401, "Identifiant ou mot de passe incorrect."); }
      if (a.active === false) fail(403, "Compte désactivé par l'administrateur général.");
      if (a.role === "SECONDARY_ADMIN") {
        if (!(await superInactive())) { await audit(a.username, "secondary_login_refused", {}); fail(403, "L'administrateur général est actif. Le second administrateur ne peut se connecter qu'après 7 jours d'inactivité de l'administrateur général."); }
        const s = await one("admins?role=eq.SUPER_ADMIN&select=email");
        await alertMail(s && s.email, "Djassa Live : le second administrateur a pris le relais", "Le second administrateur (" + a.username + ") s'est connecté le " + now().toLocaleString("fr-FR") + " après 7 jours d'inactivité de votre part.");
        await audit(a.username, "secondary_admin_takeover", {});
      } else await audit(a.username, "admin_login", {});
      await db("admins?id=eq." + a.id, { method: "PATCH", data: { last_active_at: iso(now()), ...(a.role === "SUPER_ADMIN" ? { warned_at: null } : {}) }, prefer: "return=minimal" });
      return send(res, 200, { token: await newToken(a), role: a.role, username: a.username });
    }

    if (path.startsWith("admin/")) {
      const admin = await adminAuth(req, { superOnly: path === "admin/secondary" || path.startsWith("admin/staff") });
      const who = "admin:" + admin.username;

      if (path === "admin/overview") {
        const users = await db("app_users?select=status");
        const pays = await db("payments?status=eq.success&created_at=gte." + iso(Date.now() - 30 * DAY) + "&select=amount");
        const s = await one("admins?role=eq.SUPER_ADMIN&select=username,last_active_at"); const sec = await one("admins?role=eq.SECONDARY_ADMIN&select=username,email,last_active_at");
        const cfg = await getConfig();
        const team = admin.role === "STAFF" ? [] : await db("admins?role=eq.STAFF&select=id,username,name,permissions,active,last_active_at");
        return send(res, 200, { me: { ...admin, perms: admin.perms }, perm_labels: PERMS, team, counts: users.reduce((m, u) => (m[u.status] = (m[u.status] || 0) + 1, m), { total: users.length }), revenue_30d: pays.reduce((a, p) => a + p.amount, 0), super_admin: s, secondary: sec, secondary_unlocked: await superInactive(), config_version: cfg.version, env: { db: true, payments: !!env("CINETPAY_APIKEY"), claude: !!env("ANTHROPIC_API_KEY"), gemini: !!env("GEMINI_API_KEY"), mail: !!env("RESEND_API_KEY"), database: PG_URL() ? "neon" : "supabase" } });
      }
      if (path === "admin/users" && M === "GET") { need(admin, "users");
        const q = String(req.query.q || "").replace(/[*,()]/g, ""); const st = String(req.query.status || "");
        let p = "app_users?select=*&order=created_at.desc&limit=200";
        if (q) p += "&or=(phone.ilike." + enc("*" + q + "*") + ",name.ilike." + enc("*" + q + "*") + ")";
        const rows = (await db(p)).map(u => ({ ...effective(u), created_at: u.created_at, last_seen_at: u.last_seen_at }));
        return send(res, 200, st ? rows.filter(r => r.status === st) : rows);
      }
      if (path === "admin/user" && M === "POST") need(admin, "users");
      if (path === "admin/user" && M === "POST") return send(res, 200, await userAction(body(req), admin, who));
      if (path === "admin/config" && M === "GET") return send(res, 200, await getConfig());
      if (path === "admin/config" && M === "POST") {
        const b = body(req); if (!b.data || typeof b.data !== "object") fail(400, "Configuration invalide");
        const cur = await getConfig(); const version = cur.version + 1;
        const changed = Object.keys({ ...cur.data, ...b.data }).filter(k => JSON.stringify(cur.data[k]) !== JSON.stringify(b.data[k]));
        for (const k of changed) need(admin, CONFIG_PERM[k] || "updates");
        await db("app_config", { method: "POST", data: { id: 1, version, data: b.data, updated_at: iso(now()), updated_by: admin.username }, prefer: "resolution=merge-duplicates,return=minimal" });
        await db("app_config_history", { method: "POST", data: { version, data: b.data, updated_by: admin.username }, prefer: "return=minimal" });
        await audit(who, "config_published", { version, app_version: b.data.app_version, note: b.note || null });
        return send(res, 200, { version });
      }
      if (path.startsWith("admin/config/")) need(admin, "updates");
      if (path === "admin/config/history" && M === "GET") return send(res, 200, await db("app_config_history?select=version,updated_at,updated_by&order=version.desc&limit=30"));
      if (path === "admin/config/rollback" && M === "POST") {
        const v = parseInt(body(req).version, 10); const h = await one("app_config_history?version=eq." + v + "&select=data"); if (!h) fail(404, "Version introuvable");
        const cur = await getConfig(); const version = cur.version + 1;
        await db("app_config", { method: "POST", data: { id: 1, version, data: h.data, updated_at: iso(now()), updated_by: admin.username }, prefer: "resolution=merge-duplicates,return=minimal" });
        await db("app_config_history", { method: "POST", data: { version, data: h.data, updated_by: admin.username }, prefer: "return=minimal" });
        await audit(who, "config_rollback", { to: v, version }); return send(res, 200, { version });
      }
      if (path.startsWith("admin/payments")) need(admin, "payments");
      if (path === "admin/payments" && M === "GET") return send(res, 200, await db("payments?select=transaction_id,amount,method,plan,status,applied,created_at,user_id&order=created_at.desc&limit=200"));
      if (path === "admin/payments/recheck" && M === "POST") return send(res, 200, await settle(String(body(req).transaction_id), who));
      if (path === "admin/payments/refund" && M === "POST") {
        const tx = String(body(req).transaction_id || ""); const p = await one("payments?transaction_id=eq." + enc(tx) + "&select=*");
        if (!p) fail(404, "Transaction inconnue"); if (p.status !== "success") fail(400, "Seul un paiement réussi peut être remboursé.");
        await db("payments?transaction_id=eq." + enc(tx), { method: "PATCH", data: { status: "refunded", updated_at: iso(now()) }, prefer: "return=minimal" });
        if (p.applied && p.user_id) { const u = await one("app_users?id=eq." + p.user_id + "&select=*"); if (u && u.paid_until) { const [nu] = await db("app_users?id=eq." + u.id, { method: "PATCH", data: { paid_until: iso(new Date(u.paid_until) - p.days * DAY) } }); await syncStatus(nu); } }
        await audit(who, "payment_refunded", { tx, amount: p.amount }); return send(res, 200, { ok: true });
      }
      if (path === "admin/events") need(admin, "activity");
      if (path === "admin/audit") need(admin, "audit");
      if (path === "admin/events" && M === "GET") return send(res, 200, await db("app_events?select=*&order=at.desc&limit=200"));
      if (path === "admin/audit" && M === "GET") return send(res, 200, await db("audit_logs?select=*&order=at.desc&limit=200"));
      if ((path === "admin/claude" || path === "admin/ai") && M === "POST") {
        need(admin, "ai");
        const cfg = (await getConfig()).data;
        if (!cfg.claude_command_enabled) fail(403, "La commande IA est désactivée par l'administrateur.");
        if (admin.role !== "SUPER_ADMIN" && cfg.claude_secondary_allowed === false) fail(403, "La commande IA est réservée à l'administrateur général.");
        const b = body(req); return send(res, 200, await aiCommand(b.message, b.history, admin, cfg.ai_provider || "auto"));
      }
      /* équipe : membres avec des domaines d'administration (réservé à l'administrateur général) */
      if (path === "admin/staff" && M === "GET") return send(res, 200, { members: await db("admins?role=eq.STAFF&select=id,username,name,email,permissions,active,last_active_at,created_at&order=created_at.asc"), labels: PERMS });
      if (path === "admin/staff" && M === "POST") {
        const b = body(req); const perms = (Array.isArray(b.permissions) ? b.permissions : []).filter(p => PERMS[p]);
        if (b.id) {
          const patch = { permissions: perms, name: b.name || null, email: b.email || null, active: b.active !== false };
          if (b.password) { if (String(b.password).length < 10) fail(400, "Mot de passe : 10 caractères minimum."); patch.pass_hash = hashPass(b.password); }
          const [m] = await db("admins?id=eq." + enc(b.id) + "&role=eq.STAFF", { method: "PATCH", data: patch }); if (!m) fail(404, "Membre introuvable");
          await audit(who, "staff_updated", { username: m.username, permissions: perms, active: patch.active }); return send(res, 200, { ok: true });
        }
        const username = String(b.username || "").trim().toLowerCase(); if (!/^[a-z0-9._-]{3,40}$/.test(username)) fail(400, "Identifiant : 3 à 40 lettres, chiffres, point, tiret.");
        if (String(b.password || "").length < 10) fail(400, "Mot de passe : 10 caractères minimum.");
        if (await one("admins?username=eq." + enc(username) + "&select=id")) fail(409, "Cet identifiant existe déjà.");
        await db("admins", { method: "POST", data: { role: "STAFF", username, name: b.name || null, email: b.email || null, permissions: perms, pass_hash: hashPass(b.password) }, prefer: "return=minimal" });
        await audit(who, "staff_created", { username, permissions: perms }); return send(res, 200, { ok: true });
      }
      if (path === "admin/staff" && M === "DELETE") { const id = String(req.query.id || ""); const [m] = await db("admins?id=eq." + enc(id) + "&role=eq.STAFF", { method: "DELETE" }); if (!m) fail(404, "Membre introuvable"); await audit(who, "staff_removed", { username: m.username }); return send(res, 200, { ok: true }); }
      /* fil en direct de l'application d'administration (interrogé toutes les 15 s) */
      if (path === "admin/live" && M === "GET") {
        const since = req.query.since && !isNaN(new Date(req.query.since)) ? iso(req.query.since) : iso(Date.now() - 3600000);
        const out = { now: iso(now()), items: [] };
        if (admin.perms.includes("users")) for (const u of await db("app_users?created_at=gt." + since + "&select=id,phone,created_at&order=created_at.desc&limit=20")) out.items.push({ kind: "user", at: u.created_at, text: "Nouvel utilisateur en démo " + (u.phone || u.id.slice(0, 8)) });
        if (admin.perms.includes("payments")) for (const p of await db("payments?updated_at=gt." + since + "&select=transaction_id,amount,method,status,updated_at&order=updated_at.desc&limit=20")) out.items.push({ kind: "payment", at: p.updated_at, status: p.status, text: "Paiement " + p.status + " : " + p.amount + " F (" + (p.method || "?") + ")" });
        if (admin.perms.includes("activity")) { const ev = await db("app_events?received_at=gt." + since + "&select=type&limit=200"); const orders = ev.filter(e => e.type === "order").length; if (orders) out.items.push({ kind: "order", at: out.now, text: orders + " nouvelle(s) commande(s)" }); }
        out.items.sort((a, b) => (a.at < b.at ? 1 : -1));
        return send(res, 200, out);
      }
      if (path === "admin/secondary" && M === "POST") {
        const b = body(req); if (String(b.password || "").length < 10) fail(400, "Mot de passe : 10 caractères minimum.");
        const username = String(b.username || "").trim().toLowerCase(); if (!username) fail(400, "Identifiant requis");
        await db("admins?role=eq.SECONDARY_ADMIN", { method: "DELETE", prefer: "return=minimal" });
        await db("admins", { method: "POST", data: { role: "SECONDARY_ADMIN", username, pass_hash: hashPass(b.password), email: b.email || null }, prefer: "return=minimal" });
        await audit(who, "secondary_admin_set", { username }); return send(res, 200, { ok: true });
      }
      if (path === "admin/secondary" && M === "DELETE") { await db("admins?role=eq.SECONDARY_ADMIN", { method: "DELETE", prefer: "return=minimal" }); await audit(who, "secondary_admin_removed", {}); return send(res, 200, { ok: true }); }
      if (path === "admin/password" && M === "POST") {
        const b = body(req); const a = await one("admins?id=eq." + admin.id + "&select=pass_hash");
        if (!checkPass(b.current, a.pass_hash)) fail(403, "Mot de passe actuel incorrect.");
        if (String(b.password || "").length < 10) fail(400, "Mot de passe : 10 caractères minimum.");
        await db("admins?id=eq." + admin.id, { method: "PATCH", data: { pass_hash: hashPass(b.password) }, prefer: "return=minimal" });
        await audit(who, "password_changed", {}); return send(res, 200, { ok: true });
      }
      if (path === "admin/ping") return send(res, 200, { ok: true, token: await newToken(admin) });
    }
    fail(404, "Route inconnue : " + path);
  } catch (e) {
    send(res, e.code && e.code < 600 ? e.code : 500, { error: e.message || "Erreur serveur" });
  }
};
