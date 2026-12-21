/**
 * Lee de la base lo que la pantalla "Resultados" (HU14 de Noventa Camisetas)
 * les pasa a las reglas de `resultado.ts`: las ventas registradas del mes,
 * los otros gastos del mes y los productos con su stock y su costo. El panel
 * del año usa las mismas lecturas, repartidas por mes.
 *
 * - Ventas: `catalog_product_sales` en estado `registered` (las anuladas no
 *   cuentan), por su momento de registro en hora de Argentina.
 * - Otros gastos: egresos de la caja (`financial_entries`) cargados a mano o
 *   recurrentes, pagados o pendientes, por la fecha del movimiento. Quedan
 *   afuera los ingresos de las ventas y los egresos que anulan una venta.
 *   Un gasto anulado (noventacamisetas#53) no cuenta, como una venta anulada.
 * - Otros ingresos (noventacamisetas#54): lo mismo, con los ingresos cargados
 *   a mano o recurrentes. Los de las ventas ya están en las ventas.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { mesEnArgentina } from "./fechas";
import type { ProductoEnStock, VentaDelMes } from "./resultado";
import type { DatosDeUnMes } from "./resultado-del-anio";

/** Argentina no cambia la hora en verano: siempre UTC−3. */
const HUSO_ARGENTINA = "-03:00";

export type ProductoDelCatalogo = ProductoEnStock & { productoId: string; nombre: string };

export type DatosDelMes = {
  ventas: VentaDelMes[];
  gastosCents: number[];
  /** Otros ingresos cargados a mano (noventacamisetas#54). */
  ingresosCents: number[];
  productos: ProductoDelCatalogo[];
};

const FORMATO_DEL_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * El mes que pide la dirección (`?mes=AAAA-MM`). Sin mes, o con uno inválido,
 * el mes actual en Argentina.
 */
export function mesDeLaUrl(valor: string | undefined, ahora: Date = new Date()): string {
  if (valor && FORMATO_DEL_MES.test(valor)) return valor;
  return mesEnArgentina(ahora);
}

/** `mes` en formato `AAAA-MM`. El final del rango no se incluye. */
export function rangoDelMes(mes: string) {
  const [anio = 0, numeroDeMes = 0] = mes.split("-").map(Number);
  const siguiente =
    numeroDeMes === 12 ? `${anio + 1}-01` : `${anio}-${String(numeroDeMes + 1).padStart(2, "0")}`;
  const desdeFecha = `${mes}-01`;
  const hastaFecha = `${siguiente}-01`;
  return {
    desdeFecha,
    hastaFecha,
    desdeMomento: `${desdeFecha}T00:00:00${HUSO_ARGENTINA}`,
    hastaMomento: `${hastaFecha}T00:00:00${HUSO_ARGENTINA}`,
  };
}

type Rango = ReturnType<typeof rangoDelMes>;

/** Supabase corta cada respuesta en 1000 filas, sin avisar: se lee de a tandas menores. */
const FILAS_POR_TANDA = 500;

/**
 * Lee todas las filas de una consulta, de a tandas. La consulta tiene que
 * venir ordenada por algo único, para no repetir ni saltear filas.
 */
async function leerTodas<Fila>(
  queSeLee: string,
  tanda: (
    desde: number,
    hasta: number,
  ) => PromiseLike<{ data: Fila[] | null; error: { message: string } | null }>,
): Promise<Fila[]> {
  const filas: Fila[] = [];
  for (;;) {
    const { data, error } = await tanda(filas.length, filas.length + FILAS_POR_TANDA - 1);
    if (error) throw new Error(`No se pudieron leer ${queSeLee}: ${error.message}`);
    filas.push(...(data ?? []));
    if ((data?.length ?? 0) < FILAS_POR_TANDA) return filas;
  }
}

async function leerVentas(supabase: SupabaseClient, orgId: string, rango: Rango) {
  const filas = await leerTodas("las ventas", (desde, hasta) =>
    supabase
      .from("catalog_product_sales")
      .select("product_id, quantity, unit_price_cents, unit_cost_cents, created_at")
      .eq("organization_id", orgId)
      .eq("status", "registered")
      .gte("created_at", rango.desdeMomento)
      .lt("created_at", rango.hastaMomento)
      .order("created_at")
      .order("id")
      .range(desde, hasta),
  );
  return filas.map((v) => ({
    mes: mesEnArgentina(new Date(v.created_at)),
    venta: {
      productoId: v.product_id,
      cantidad: Number(v.quantity),
      precioUnitarioCents: Number(v.unit_price_cents),
      costoUnitarioCents: v.unit_cost_cents === null ? null : Number(v.unit_cost_cents),
    } satisfies VentaDelMes,
  }));
}

/**
 * Los movimientos que tienen una anulación (noventacamisetas#53 y #54). La
 * anulación lleva la fecha del día en que se hizo: por eso se leen todas, sin
 * mirar el período. Una sola lectura sirve para los gastos y los ingresos.
 */
async function leerAnulados(supabase: SupabaseClient, orgId: string) {
  const filas = await leerTodas("las anulaciones", (desde, hasta) =>
    supabase
      .from("financial_entries")
      .select("reverses_entry_id")
      .eq("organization_id", orgId)
      .eq("origin", "reversal")
      .order("id")
      .range(desde, hasta),
  );
  return new Set(filas.map((a) => String(a.reverses_entry_id)));
}

/**
 * Los movimientos cargados a mano o recurrentes del período, en una dirección:
 * `out` son los otros gastos y `in` los otros ingresos. Los de ventas y compras
 * no entran: ya están en las ventas y en el costo de lo vendido.
 */
async function leerManuales(
  supabase: SupabaseClient,
  orgId: string,
  rango: Rango,
  direccion: "in" | "out",
  anulados: Set<string>,
) {
  const queSeLee = direccion === "out" ? "los gastos" : "los otros ingresos";
  const filas = await leerTodas(queSeLee, (desde, hasta) =>
    supabase
      .from("financial_entries")
      .select("id, amount_cents, entry_date")
      .eq("organization_id", orgId)
      .eq("direction", direccion)
      .in("origin", ["manual", "recurring"])
      .gte("entry_date", rango.desdeFecha)
      .lt("entry_date", rango.hastaFecha)
      .order("entry_date")
      .order("id")
      .range(desde, hasta),
  );
  return filas
    .filter((m) => !anulados.has(String(m.id)))
    .map((m) => ({
      mes: String(m.entry_date).slice(0, 7),
      montoCents: Number(m.amount_cents),
    }));
}

/** Otros gastos y otros ingresos del período, sin los anulados. */
async function leerGastosEIngresos(supabase: SupabaseClient, orgId: string, rango: Rango) {
  const anulados = await leerAnulados(supabase, orgId);
  const [gastos, ingresos] = await Promise.all([
    leerManuales(supabase, orgId, rango, "out", anulados),
    leerManuales(supabase, orgId, rango, "in", anulados),
  ]);
  return { gastos, ingresos };
}

async function leerProductos(
  supabase: SupabaseClient,
  orgId: string,
): Promise<ProductoDelCatalogo[]> {
  const filas = await leerTodas("los productos", (desde, hasta) =>
    supabase
      .from("catalog_products")
      .select("id, nome, controla_estoque, quantidade, custo_cents")
      .eq("organization_id", orgId)
      .order("id")
      .range(desde, hasta),
  );
  return filas.map((p) => ({
    productoId: p.id,
    nombre: p.nome,
    controlaStock: Boolean(p.controla_estoque),
    unidades: Number(p.quantidade),
    costoUnitarioCents: p.custo_cents === null ? null : Number(p.custo_cents),
  }));
}

export async function leerDatosDelMes(
  supabase: SupabaseClient,
  orgId: string,
  mes: string,
): Promise<DatosDelMes> {
  const rango = rangoDelMes(mes);
  const [ventas, { gastos, ingresos }, productos] = await Promise.all([
    leerVentas(supabase, orgId, rango),
    leerGastosEIngresos(supabase, orgId, rango),
    leerProductos(supabase, orgId),
  ]);
  return {
    ventas: ventas.map((v) => v.venta),
    gastosCents: gastos.map((g) => g.montoCents),
    ingresosCents: ingresos.map((i) => i.montoCents),
    productos,
  };
}

/** Lo mismo que el detalle, para varios meses seguidos (`meses`, del más nuevo al más viejo). */
export async function leerDatosDelAnio(
  supabase: SupabaseClient,
  orgId: string,
  meses: string[],
): Promise<{ meses: DatosDeUnMes[]; productos: ProductoDelCatalogo[] }> {
  const [masNuevo] = meses;
  const masViejo = meses.at(-1);
  if (!masNuevo || !masViejo) throw new Error("No hay meses para leer.");
  const primero = rangoDelMes(masViejo);
  const ultimo = rangoDelMes(masNuevo);
  const rango: Rango = {
    desdeFecha: primero.desdeFecha,
    desdeMomento: primero.desdeMomento,
    hastaFecha: ultimo.hastaFecha,
    hastaMomento: ultimo.hastaMomento,
  };
  const [ventas, { gastos, ingresos }, productos] = await Promise.all([
    leerVentas(supabase, orgId, rango),
    leerGastosEIngresos(supabase, orgId, rango),
    leerProductos(supabase, orgId),
  ]);
  return {
    meses: meses.map((mes) => ({
      mes,
      ventas: ventas.filter((v) => v.mes === mes).map((v) => v.venta),
      gastosCents: gastos.filter((g) => g.mes === mes).map((g) => g.montoCents),
      ingresosCents: ingresos.filter((i) => i.mes === mes).map((i) => i.montoCents),
    })),
    productos,
  };
}

/** El año de la primera venta o del primer gasto, para saber qué años ofrecer. */
export async function leerPrimerAnio(
  supabase: SupabaseClient,
  orgId: string,
): Promise<string | null> {
  const [venta, gasto] = await Promise.all([
    supabase
      .from("catalog_product_sales")
      .select("created_at")
      .eq("organization_id", orgId)
      .eq("status", "registered")
      .order("created_at")
      .limit(1),
    supabase
      .from("financial_entries")
      .select("entry_date")
      .eq("organization_id", orgId)
      .eq("direction", "out")
      .in("origin", ["manual", "recurring"])
      .order("entry_date")
      .limit(1),
  ]);
  const error = venta.error ?? gasto.error;
  if (error) throw new Error(`No se pudo leer el primer año: ${error.message}`);

  const anios = [
    ...(venta.data ?? []).map((v) => mesEnArgentina(new Date(v.created_at)).slice(0, 4)),
    ...(gasto.data ?? []).map((g) => String(g.entry_date).slice(0, 4)),
  ];
  return anios.sort()[0] ?? null;
}
