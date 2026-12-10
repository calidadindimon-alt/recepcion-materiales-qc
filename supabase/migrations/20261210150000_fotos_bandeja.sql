-- Fotos de juntas: la foto completa espera en una bandeja temporal hasta que el equipo del administrador
-- la pasa a OneDrive; la miniatura (~30 kB) se queda para verla en cualquier equipo.
-- Solo la función «fotos» (llave de servicio) lee y escribe; el público no tiene acceso.
create table if not exists public.fotos (
  id          text primary key,
  linea_id    text not null,
  obra        text not null default '',
  linea       text not null default '',
  weld_id     text not null,
  junta       text not null default '',
  rep         integer not null default 0,
  tipo        text not null default '',
  fecha       timestamptz,
  por_uid     text,
  w           integer,
  h           integer,
  tam         integer,
  en_bandeja  boolean not null default true,
  onedrive    text,
  borrada     boolean not null default false,
  creado      timestamptz not null default now()
);
create index if not exists fotos_linea_idx on public.fotos (linea_id) where not borrada;
create index if not exists fotos_bandeja_idx on public.fotos (creado) where en_bandeja and not borrada;
alter table public.fotos enable row level security;
revoke all on public.fotos from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos-bandeja', 'fotos-bandeja', false, 3145728, array['image/jpeg']),
       ('fotos-mini', 'fotos-mini', false, 262144, array['image/jpeg'])
on conflict (id) do nothing;
