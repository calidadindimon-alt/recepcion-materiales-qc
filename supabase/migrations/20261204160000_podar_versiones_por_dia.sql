-- Respaldo de versiones: además de las últimas 30 de cada línea, se conserva por cada día
-- (hora de Colombia) la última versión y la más completa (la de más datos), durante 90 días.
-- Antes solo quedaban las últimas 30, que en una línea muy trabajada cubrían unas pocas horas.
create or replace function public.podar_versiones()
returns trigger
language plpgsql
set search_path to ''
as $function$
begin
  delete from public.respaldo_versiones v
   where v.linea_id = new.linea_id
     -- no está entre las últimas 30 de la línea
     and v.n not in (select n from public.respaldo_versiones
                      where linea_id = new.linea_id order by n desc limit 30)
     -- y no es (en los últimos 90 días) la última ni la más completa de su día
     and not (
       v.actualizado >= now() - interval '90 days'
       and (
         v.n = (select max(w.n) from public.respaldo_versiones w
                 where w.linea_id = v.linea_id
                   and (w.actualizado at time zone 'America/Bogota')::date = (v.actualizado at time zone 'America/Bogota')::date)
         or v.n = (select w.n from public.respaldo_versiones w
                    where w.linea_id = v.linea_id
                      and (w.actualizado at time zone 'America/Bogota')::date = (v.actualizado at time zone 'America/Bogota')::date
                    order by octet_length(w.datos::text) desc, w.n desc limit 1)
       )
     );
  return null;
end $function$;
