-- Guarda una línea en la copia de respaldo solo si es más nueva (o igual) que la que ya hay.
-- Así dos guardados que llegan casi juntos nunca dejan el más viejo encima del más nuevo.
create or replace function public.respaldo_guardar_linea(p jsonb)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  filas integer;
begin
  insert into public.respaldo_lineas as l (id, obra, obra_id, linea, datos, bom, num_juntas, borrada, actualizado, por_email, por_nombre, uid, recibido)
  values (p->>'id', coalesce(p->>'obra', ''), coalesce(p->>'obra_id', ''), coalesce(p->>'linea', ''), p->'datos', p->'bom', p->'num_juntas',
          coalesce((p->>'borrada')::boolean, false), (p->>'actualizado')::timestamptz, p->>'por_email', p->>'por_nombre', p->>'uid', now())
  on conflict (id) do update set
    obra = excluded.obra, obra_id = excluded.obra_id, linea = excluded.linea, datos = excluded.datos,
    bom = excluded.bom, num_juntas = excluded.num_juntas, borrada = excluded.borrada, actualizado = excluded.actualizado,
    por_email = excluded.por_email, por_nombre = excluded.por_nombre, uid = excluded.uid, recibido = excluded.recibido
  where l.actualizado <= excluded.actualizado;
  get diagnostics filas = row_count;
  return filas > 0;
end $$;
revoke execute on function public.respaldo_guardar_linea(jsonb) from public, anon, authenticated;
grant execute on function public.respaldo_guardar_linea(jsonb) to service_role;
