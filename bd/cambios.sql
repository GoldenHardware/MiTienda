-- =============================================================================
--  MiTienda · Cambios pedidos por Carmen (reunión del 2 de diciembre de 2026)
--
--    1. «Mis pedidos»: guardar el día y la hora de cada compra y lo que costó.
--    2. «Repetir pedido»: no necesita nada nuevo en la base de datos (usa las
--       tablas carritos y carrito_productos que ya existen).
--    3. Valoraciones de 1 a 5 estrellas, solo de lo comprado, una por cliente
--       y producto (se puede cambiar), con la media en el catálogo.
--
--  Se ejecuta UNA VEZ en Supabase › SQL Editor, sobre la base de datos de la
--  práctica (bd/tienda.sql + datos). No borra tablas, columnas ni filas: solo
--  añade. Va dentro de una transacción: o se aplica entero o no se aplica nada.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
--  1. Pedidos: fecha y hora de la compra y precio pagado
--
--  Un pedido es un carrito con estado = 'comprado'. Hasta ahora no se guardaba
--  cuándo se compraba ni a qué precio: si un producto cambia de precio, el
--  pedido tiene que seguir costando lo que costó.
-- -----------------------------------------------------------------------------

alter table public.carritos
  add column if not exists fecha_compra timestamptz;

-- Un carrito abierto no puede tener fecha de compra.
alter table public.carritos
  add constraint carritos_fecha_compra_ck
  check (estado = 'comprado' or fecha_compra is null);

comment on column public.carritos.fecha_compra is
  'Día y hora de la compra. Vacía en carritos abiertos y en pedidos anteriores a este cambio.';

alter table public.carrito_productos
  add column if not exists precio_unitario numeric(10, 2);

alter table public.carrito_productos
  add constraint carrito_productos_precio_ck
  check (precio_unitario is null or precio_unitario >= 0);

comment on column public.carrito_productos.precio_unitario is
  'Precio de una unidad en el momento de la compra (se rellena al comprar).';

-- Los pedidos que ya estaban comprados no guardaron su precio: se les pone el
-- precio actual del producto, que es el mejor dato disponible. Su fecha queda
-- vacía porque no se conoce (la página lo indica).
update public.carrito_productos cp
   set precio_unitario = p.precio
  from public.productos p, public.carritos c
 where p.id = cp.producto_id
   and c.id = cp.carrito_id
   and c.estado = 'comprado'
   and cp.precio_unitario is null;

-- «El más reciente, arriba»: índice para la lista de pedidos de un cliente.
create index if not exists carritos_pedidos_idx
  on public.carritos (cliente_id, fecha_compra desc)
  where estado = 'comprado';

-- La compra ahora también guarda la fecha y el precio de cada línea.
-- (create or replace conserva los permisos que ya tenía la función.)
create or replace function public.comprar_carrito(p_carrito_id bigint)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_estado text;
  v_linea  record;
begin
  select estado into v_estado
    from carritos
   where id = p_carrito_id
     for update;

  if not found then
    raise exception 'El carrito % no existe', p_carrito_id
      using errcode = 'P0002';
  end if;

  if v_estado <> 'abierto' then
    raise exception 'El carrito ya está comprado'
      using errcode = 'P0001';
  end if;

  if not exists (select 1 from carrito_productos where carrito_id = p_carrito_id) then
    raise exception 'El carrito está vacío'
      using errcode = 'P0001';
  end if;

  for v_linea in
    select p.id, p.nombre, p.stock, cp.cantidad
      from carrito_productos cp
      join productos p on p.id = cp.producto_id
     where cp.carrito_id = p_carrito_id
     order by p.id
       for update of p
  loop
    if v_linea.cantidad > v_linea.stock then
      raise exception '%',
        case v_linea.stock
          when 0 then format('%s: agotado', v_linea.nombre)
          when 1 then format('Solo queda 1 unidad de %s', v_linea.nombre)
          else format('Solo quedan %s unidades de %s', v_linea.stock, v_linea.nombre)
        end
        using errcode = 'P0001';
    end if;
  end loop;

  -- NUEVO: precio de cada línea en el momento de la compra.
  update carrito_productos cp
     set precio_unitario = p.precio
    from productos p
   where cp.carrito_id = p_carrito_id
     and p.id = cp.producto_id;

  update productos p
     set stock = p.stock - cp.cantidad
    from carrito_productos cp
   where cp.carrito_id = p_carrito_id
     and cp.producto_id = p.id;

  -- NUEVO: día y hora de la compra.
  update carritos
     set estado = 'comprado',
         fecha_compra = now()
   where id = p_carrito_id;
end;
$$;


-- -----------------------------------------------------------------------------
--  2. Valoraciones (relación N:M VALORA entre CLIENTE y PRODUCTO)
-- -----------------------------------------------------------------------------

create table if not exists public.valoraciones (
  id           bigint   generated by default as identity primary key,
  cliente_id   bigint   not null
               references public.clientes (id)
               on update cascade on delete cascade,
  producto_id  bigint   not null
               references public.productos (id)
               on update cascade on delete cascade,
  estrellas    smallint not null,
  fecha        timestamptz not null default now(),
  -- una valoración por cliente y producto (si cambia de opinión, se actualiza)
  constraint valoraciones_uk unique (cliente_id, producto_id),
  constraint valoraciones_estrellas_ck check (estrellas between 1 and 5)
);

create index if not exists valoraciones_producto_idx on public.valoraciones (producto_id);

comment on table public.valoraciones is
  'Relación N:M VALORA: nota de 1 a 5 de un cliente a un producto que ha comprado.';

-- La fecha la pone la base de datos, al crear y al cambiar la nota.
create or replace function public.valoraciones_poner_fecha()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.fecha := now();
  return new;
end;
$$;

create trigger valoraciones_poner_fecha
  before insert or update on public.valoraciones
  for each row execute function public.valoraciones_poner_fecha();

-- Media y número de valoraciones de cada producto, para el catálogo:
-- «★ 4,5 (2)». security_invoker: la vista respeta los permisos y la RLS de
-- quien la consulta.
create or replace view public.valoraciones_productos
  with (security_invoker = true)
as
select producto_id,
       round(avg(estrellas), 1) as media,
       count(*)::integer        as total
  from public.valoraciones
 group by producto_id;

comment on view public.valoraciones_productos is
  'Media (1 decimal) y número de valoraciones de cada producto.';


-- -----------------------------------------------------------------------------
--  3. Permisos (grant)
--     · carritos y carrito_productos: ya se podían leer (las columnas nuevas
--       entran en el mismo grant). Las escribe comprar_carrito.
--     · valoraciones: leer, crear y cambiar la nota. No se borran.
-- -----------------------------------------------------------------------------

grant select, insert, update on public.valoraciones           to anon, authenticated;
grant select                 on public.valoraciones_productos to anon, authenticated;


-- -----------------------------------------------------------------------------
--  4. RLS y políticas de valoraciones
--     Solo se puede valorar (o cambiar la nota de) un producto que el cliente
--     ha comprado: tiene que estar en uno de sus carritos comprados.
-- -----------------------------------------------------------------------------

alter table public.valoraciones enable row level security;

create policy "valoraciones: leer"
  on public.valoraciones for select
  to anon, authenticated
  using (true);

create policy "valoraciones: valorar lo comprado"
  on public.valoraciones for insert
  to anon, authenticated
  with check (
    exists (select 1
              from public.carritos c
              join public.carrito_productos cp on cp.carrito_id = c.id
             where c.cliente_id   = valoraciones.cliente_id
               and c.estado       = 'comprado'
               and cp.producto_id = valoraciones.producto_id)
  );

create policy "valoraciones: cambiar la nota de lo comprado"
  on public.valoraciones for update
  to anon, authenticated
  using (
    exists (select 1
              from public.carritos c
              join public.carrito_productos cp on cp.carrito_id = c.id
             where c.cliente_id   = valoraciones.cliente_id
               and c.estado       = 'comprado'
               and cp.producto_id = valoraciones.producto_id)
  )
  with check (
    exists (select 1
              from public.carritos c
              join public.carrito_productos cp on cp.carrito_id = c.id
             where c.cliente_id   = valoraciones.cliente_id
               and c.estado       = 'comprado'
               and cp.producto_id = valoraciones.producto_id)
  );

commit;

-- Que la API vea las columnas, la tabla y la vista nuevas sin esperar.
notify pgrst, 'reload schema';
