// Receives Spark Membership "Post to a Webhook" when a Lead/Prospect is created.
// Auth is a shared token in ?token= (verify_jwt is off). Service role writes to leads_*.
import { createClient } from "npm:@supabase/supabase-js@2.117.2";

const enc = new TextEncoder();

function text(body: string, status = 200) {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function safeEqual(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) d |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return d === 0;
}

async function sha256hex(s: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function looksLikeTag(v: string): boolean {
  return /^\{[A-Z0-9-]+\}$/.test(v.trim());
}

function pick(p: Record<string, string>, names: string[]): string {
  const lower = new Map(Object.keys(p).map((k) => [k.toLowerCase(), k]));
  for (const n of names) {
    const key = lower.get(n.toLowerCase());
    const v = (key ? p[key] : "")?.trim() ?? "";
    if (v && !looksLikeTag(v)) return v;
  }
  return "";
}

function digits(phone: string): string {
  return phone.replace(/\D+/g, "");
}

function last10(phone: string): string {
  const d = digits(phone);
  return d.length >= 10 ? d.slice(-10) : d;
}

async function parsePayload(req: Request): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const out: Record<string, string> = {};
  for (const [k, v] of url.searchParams) {
    if (k !== "token") out[k] = v;
  }
  if (req.method !== "POST") return out;
  const raw = await req.text();
  if (!raw) return out;
  const ct = req.headers.get("content-type") || "";
  if (ct.includes("application/json")) {
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      for (const [k, v] of Object.entries(obj)) {
        if (v != null && v !== "") out[k] = String(v);
      }
    } catch {
      // fall through
    }
    return out;
  }
  const params = new URLSearchParams(raw);
  for (const [k, v] of params) out[k] = v;
  return out;
}

function chicagoToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" } });
  }
  if (req.method !== "POST" && req.method !== "GET") return text("Not allowed", 405);

  const url = new URL(req.url);
  const token = url.searchParams.get("token") ?? "";
  if (!token) return text("Unauthorized", 401);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  const { data: secretRow, error: secretErr } = await db
    .from("leads_ingest_secrets")
    .select("token_hash")
    .eq("name", "spark_webhook")
    .maybeSingle();
  if (secretErr || !secretRow?.token_hash) return text("Unauthorized", 401);
  const given = await sha256hex(token);
  if (!safeEqual(given, secretRow.token_hash)) return text("Unauthorized", 401);

  let payload: Record<string, string>;
  try {
    payload = await parsePayload(req);
  } catch {
    return json({ ok: false, error: "bad_payload" }, 400);
  }

  const first = pick(payload, ["firstname", "first_name", "first-name", "FIRST-NAME"]);
  const last = pick(payload, ["lastname", "last_name", "last-name", "LAST-NAME"]);
  const email = pick(payload, ["email", "emailaddress", "email_address", "EMAIL-ADDRESS"]);
  const phone = pick(payload, ["mobile", "phone", "mobilephone", "phonenumber", "PHONE-NUMBER", "MOBILE-PHONE", "PHONE"]);
  const contactId = pick(payload, ["contactID", "contactid", "contact_id", "CONTACT-ID"]);
  const locationId = pick(payload, ["locationID", "locationid", "location_id", "LOCATION-ID"]);
  const schoolOverride = pick(payload, ["school"]);
  const studentName = [first, last].filter(Boolean).join(" ").trim();

  if (!studentName) {
    await db.from("leads_ingest_pending").insert({ reason: "missing_name", payload });
    return json({ ok: false, error: "missing_name" }, 400);
  }

  let school = schoolOverride;
  if (school && school !== "Hoover" && school !== "Inverness") school = "";
  if (!school && locationId) {
    const { data: map } = await db
      .from("leads_spark_locations")
      .select("school")
      .eq("location_id", locationId)
      .maybeSingle();
    school = map?.school ?? "";
  }

  if (!school) {
    await db.from("leads_ingest_pending").insert({
      reason: "unknown_location",
      payload: { ...payload, studentName, locationId, contactId },
    });
    return json({ ok: true, stored: "pending", reason: "unknown_location" }, 200);
  }

  // Dedupe: Spark contact id, then email, then last-10 phone, at that school.
  if (contactId) {
    const { data: byId } = await db
      .from("leads_leads")
      .select("id")
      .eq("school", school)
      .eq("spark_contact_id", contactId)
      .maybeSingle();
    if (byId?.id) {
      const patch: Record<string, string> = { spark_location_id: locationId };
      if (email) patch.email = email;
      if (phone) patch.phone = phone;
      await db.from("leads_leads").update(patch).eq("id", byId.id);
      return json({ ok: true, lead_id: byId.id, deduped: "spark_contact_id" });
    }
  }

  if (email) {
    const { data: byEmail } = await db
      .from("leads_leads")
      .select("id")
      .eq("school", school)
      .ilike("email", email)
      .limit(1)
      .maybeSingle();
    if (byEmail?.id) {
      const patch: Record<string, string> = {};
      if (contactId) patch.spark_contact_id = contactId;
      if (locationId) patch.spark_location_id = locationId;
      if (phone) patch.phone = phone;
      if (Object.keys(patch).length) await db.from("leads_leads").update(patch).eq("id", byEmail.id);
      return json({ ok: true, lead_id: byEmail.id, deduped: "email" });
    }
  }

  if (last10(phone)) {
    const needle = last10(phone);
    const { data: candidates } = await db
      .from("leads_leads")
      .select("id, phone")
      .eq("school", school)
      .neq("phone", "");
    const hit = (candidates ?? []).find((row) => last10(row.phone) === needle);
    if (hit?.id) {
      const patch: Record<string, string> = {};
      if (contactId) patch.spark_contact_id = contactId;
      if (locationId) patch.spark_location_id = locationId;
      if (email) patch.email = email;
      if (Object.keys(patch).length) await db.from("leads_leads").update(patch).eq("id", hit.id);
      return json({ ok: true, lead_id: hit.id, deduped: "phone" });
    }
  }

  const { data: inserted, error: insErr } = await db
    .from("leads_leads")
    .insert({
      school,
      student_name: studentName,
      parent_name: "",
      phone,
      email,
      program: "",
      source: "Spark",
      stage: "lead",
      follow_up_on: chicagoToday(),
      spark_contact_id: contactId,
      spark_location_id: locationId,
    })
    .select("id")
    .single();

  if (insErr || !inserted?.id) {
    await db.from("leads_ingest_pending").insert({ reason: "insert_failed", payload: { ...payload, message: insErr?.message ?? "no id" } });
    return json({ ok: false, error: "insert_failed" }, 500);
  }

  await db.from("leads_notes").insert({
    lead_id: inserted.id,
    school,
    body: contactId
      ? `Imported from Spark (contact ${contactId}).`
      : "Imported from Spark.",
    kind: "system",
    created_by_name: "Spark",
  });

  return json({ ok: true, lead_id: inserted.id, created: true });
});
