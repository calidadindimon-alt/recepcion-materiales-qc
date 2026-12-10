// Fotos de juntas del CAD INDIMON: bandeja temporal + miniaturas.
// La app manda el token de Firebase del usuario; con ese mismo token esta función lee la línea en Firestore,
// así las reglas de Firebase deciden quién puede subir o ver fotos de cada línea (nadie puede inventar acceso).
// - La foto completa queda en la bandeja (bucket fotos-bandeja) hasta que el equipo del administrador la pasa a OneDrive.
// - La miniatura (bucket fotos-mini, ~30 kB) se queda para ver la foto en cualquier equipo.
// El público no puede leer ni escribir la tabla ni los buckets: todo pasa por esta función con la llave de servicio.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const PROYECTO_FIREBASE = "indimon-cad";
const ORIGENES = ["https://calidadindimon-alt.github.io", "http://localhost:8792", "http://localhost:8793"];
const FS = `https://firestore.googleapis.com/v1/projects/${PROYECTO_FIREBASE}/databases/(default)/documents/`;
const BANDEJA = "fotos-bandeja", MINI = "fotos-mini";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

const ID = /^[A-Za-z0-9_-]{1,80}$/;
const cors = (origen: string | null) => ({
  "Access-Control-Allow-Origin": origen && ORIGENES.includes(origen) ? origen : ORIGENES[0],
  "Access-Control-Allow-Headers": "authorization, content-type, x-client-info, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const valor = (f: any) => f == null ? null : ("stringValue" in f ? f.stringValue : "booleanValue" in f ? f.booleanValue : null);
const aB64 = (u8: Uint8Array) => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000)); return btoa(s); };
const deB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const esJPEG = (u8: Uint8Array) => u8.length > 3 && u8[0] === 0xff && u8[1] === 0xd8;
const uidDe = (token: string) => {
  try { const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))); return typeof p.user_id === "string" ? p.user_id : p.sub; } catch (_) { return null; }
};

class Rechazo extends Error { constructor(public status: number, msg: string) { super(msg); } }

/* la línea la lee Firestore con el token del usuario: 200 = puede verla (administrador u obra asignada) */
async function linea(token: string, id: string) {
  const r = await fetch(FS + "lineas/" + encodeURIComponent(id), { headers: { Authorization: "Bearer " + token } });
  if (r.status === 401) throw new Rechazo(401, "token de Firebase no válido o vencido");
  if (!r.ok) throw new Rechazo(403, "sin acceso a esa línea (o todavía no está en la nube)");
  const f = (await r.json()).fields || {};
  if (valor(f.borrada) === true) throw new Rechazo(410, "la línea está borrada");
  return { obra: String(valor(f.obra) || ""), linea: String(valor(f.linea) || "") };
}
async function exigirAdmin(token: string) {
  const uid = uidDe(token); if (!uid || !ID.test(uid)) throw new Rechazo(401, "token sin usuario");
  const r = await fetch(FS + "usuarios/" + encodeURIComponent(uid), { headers: { Authorization: "Bearer " + token } });
  if (r.status === 401) throw new Rechazo(401, "token de Firebase no válido o vencido");
  if (!r.ok) throw new Rechazo(403, "solo el administrador");
  const f = (await r.json()).fields || {};
  if (valor(f.rol) !== "admin" || valor(f.activo) !== true) throw new Rechazo(403, "solo el administrador");
}
async function bajar(bucket: string, ruta: string) {
  const { data, error } = await db.storage.from(bucket).download(ruta);
  if (error || !data) return null;
  return new Uint8Array(await data.arrayBuffer());
}
async function fila(id: string) {
  const { data, error } = await db.from("fotos").select("*").eq("id", id).maybeSingle();
  if (error) throw new Rechazo(500, error.message);
  if (!data || data.borrada) throw new Rechazo(404, "foto no encontrada");
  return data;
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response("ok", { headers: h });
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...h, "Content-Type": "application/json" } });
  if (req.method !== "POST") return json({ error: "solo POST" }, 405);
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json({ error: "falta el token de Firebase" }, 401);
  let p: any = {};
  try { p = await req.json(); } catch (_) { return json({ error: "cuerpo inválido" }, 400); }

  try {
    switch (p.accion) {
      /* sube la foto completa a la bandeja y su miniatura */
      case "subir": {
        const f = p.foto || {};
        if (!ID.test(p.lineaId || "") || !ID.test(f.id || "") || !ID.test(f.weld || "")) throw new Rechazo(400, "identificadores inválidos");
        if (typeof p.full !== "string" || p.full.length > 4_000_000 || typeof p.mini !== "string" || p.mini.length > 300_000) throw new Rechazo(413, "foto demasiado grande");
        const L = await linea(token, p.lineaId);
        const full = deB64(p.full), mini = deB64(p.mini);
        if (!esJPEG(full) || !esJPEG(mini)) throw new Rechazo(400, "solo fotos JPEG");
        const ya = (await db.from("fotos").select("id, en_bandeja, onedrive").eq("id", f.id).maybeSingle()).data;
        const ruta = `${p.lineaId}/${f.id}.jpg`;
        if (!ya || ya.en_bandeja) {
          const e1 = (await db.storage.from(BANDEJA).upload(ruta, full, { contentType: "image/jpeg", upsert: true })).error;
          if (e1) throw new Rechazo(500, e1.message);
        }
        const e2 = (await db.storage.from(MINI).upload(ruta, mini, { contentType: "image/jpeg", upsert: true })).error;
        if (e2) throw new Rechazo(500, e2.message);
        const fila = {
          id: f.id, linea_id: p.lineaId, obra: L.obra, linea: L.linea, weld_id: f.weld,
          junta: String(f.junta || "").slice(0, 20), rep: Number(f.rep) | 0, tipo: String(f.tipo || "").slice(0, 40),
          fecha: typeof f.fecha === "string" ? f.fecha : new Date().toISOString(), por_uid: uidDe(token),
          w: Number(f.w) | 0, h: Number(f.h) | 0, tam: full.length, en_bandeja: ya ? ya.en_bandeja : true, borrada: false,
        };
        const e3 = (await db.from("fotos").upsert(fila)).error;
        if (e3) throw new Rechazo(500, e3.message);
        return json({ ok: true });
      }
      /* fotos de una línea; manda la miniatura solo de las que el equipo no tiene */
      case "listar": {
        if (!ID.test(p.lineaId || "")) throw new Rechazo(400, "línea inválida");
        await linea(token, p.lineaId);
        const tengo = new Set(Array.isArray(p.tengo) ? p.tengo.filter((x: unknown) => typeof x === "string").slice(0, 2000) : []);
        const { data, error } = await db.from("fotos").select("id, weld_id, junta, rep, tipo, fecha, w, h, en_bandeja, onedrive")
          .eq("linea_id", p.lineaId).eq("borrada", false).order("fecha").limit(500);
        if (error) throw new Rechazo(500, error.message);
        const fotos = [];
        for (const r of data || []) {
          const o: Record<string, unknown> = { ...r };
          if (!tengo.has(r.id)) { const m = await bajar(MINI, `${p.lineaId}/${r.id}.jpg`); if (m) o.mini = aB64(m); }
          fotos.push(o);
        }
        return json({ fotos });
      }
      /* la foto completa, si sigue en la bandeja; si ya pasó a OneDrive, su ruta */
      case "bajar": {
        if (!ID.test(p.id || "")) throw new Rechazo(400, "foto inválida");
        const r = await fila(p.id); await linea(token, r.linea_id);
        if (r.en_bandeja) { const b = await bajar(BANDEJA, `${r.linea_id}/${r.id}.jpg`); if (b) return json({ full: aB64(b) }); }
        return json({ onedrive: r.onedrive || null });
      }
      case "borrar": {
        if (!ID.test(p.id || "")) throw new Rechazo(400, "foto inválida");
        const r = await fila(p.id); await linea(token, r.linea_id);
        const ruta = `${r.linea_id}/${r.id}.jpg`;
        await db.storage.from(BANDEJA).remove([ruta]); await db.storage.from(MINI).remove([ruta]);
        const e = (await db.from("fotos").update({ borrada: true, en_bandeja: false }).eq("id", r.id)).error;
        if (e) throw new Rechazo(500, e.message);
        return json({ ok: true });
      }
      /* administrador: fotos que esperan en la bandeja para pasar a OneDrive */
      case "pendientes": {
        await exigirAdmin(token);
        const { data, error } = await db.from("fotos").select("id, linea_id, obra, linea, junta, rep, tipo, fecha")
          .eq("en_bandeja", true).eq("borrada", false).order("creado").limit(20);
        if (error) throw new Rechazo(500, error.message);
        return json({ fotos: data || [] });
      }
      /* administrador: la foto ya quedó en OneDrive; sale de la bandeja (la miniatura se queda) */
      case "movida": {
        await exigirAdmin(token);
        if (!ID.test(p.id || "") || typeof p.ruta !== "string" || p.ruta.length > 400) throw new Rechazo(400, "datos inválidos");
        const r = await fila(p.id);
        await db.storage.from(BANDEJA).remove([`${r.linea_id}/${r.id}.jpg`]);
        const e = (await db.from("fotos").update({ en_bandeja: false, onedrive: p.ruta }).eq("id", r.id)).error;
        if (e) throw new Rechazo(500, e.message);
        return json({ ok: true });
      }
      default: throw new Rechazo(400, "acción desconocida");
    }
  } catch (e) {
    if (e instanceof Rechazo) return json({ error: e.message }, e.status);
    return json({ error: String((e as Error)?.message || e) }, 500);
  }
});
