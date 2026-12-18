/**
 * Lee de la base lo que la pantalla "Resultados" (HU14 de Noventa Camisetas)
 * les pasa a las reglas de `resultado.ts`: las ventas registradas del mes,
 * los otros gastos del mes y los productos con su stock y su costo.
 *
 * - Ventas: `catalog_product_sales` en estado `registered` (las anuladas no
 *   cuentan), por su momento de registro en hora de Argentina.
 * - Otros gastos: egresos de la caja (`financial_entries`) cargados a mano o
 *   recurrentes, pagados o pendientes, por la fecha del movimiento. Quedan
 *   afuera los ingresos de las ventas y los egresos que anulan una venta.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProductoEnStock, VentaDelMes } from "./resultado";

/** Argentina no cambia la hora en verano: siempre UTC−3. */
const HUSO_ARGENTINA = "-03:00";

export type ProductoDelCatalogo = ProductoEnStock & { productoId: string; nombre: string };

export type DatosDelMes = {
  ventas: VentaDelMes[];
  gastosCents: number[];
  productos: ProductoDelCatalogo[];
};

const FORMATO_DEL_MES = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * El mes que pide la dirección (`?mes=AAAA-MM`). Sin mes, o con uno inválido,
 * el mes actual en Argentina.
 */
export function mesDeLaUrl(valor: string | undefined, ahora: Date = new Date()): string {
  if (valor && FORMATO_DEL_MES.test(valor)) return valor;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
    year: "numeric",
    month: "2-digit",
  }).format(ahora);
}

/** `mes` en formato `AAAA-MM`. El final del rango no se incluye. */
export function rangoDelMes(mes: string) {
  const [anio, numeroDeMes] = mes.split("-").map(Number);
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

export async function leerDatosDelMes(
  supabase: SupabaseClient,
  orgId: string,
  mes: string,
): Promise<DatosDelMes> {
  const rango = rangoDelMes(mes);

  const [ventas, gastos, productos] = await Promise.all([
    supabase
      .from("catalog_product_sales")
      .select("product_id, quantity, unit_price_cents, unit_cost_cents")
      .eq("organization_id", orgId)
      .eq("status", "registered")
      .gte("created_at", rango.desdeMomento)
      .lt("created_at", rango.hastaMomento),
    supabase
      .from("financial_entries")
      .select("amount_cents")
      .eq("organization_id", orgId)
      .eq("direction", "out")
      .in("origin", ["manual", "recurring"])
      .gte("entry_date", rango.desdeFecha)
      .lt("entry_date", rango.hastaFecha),
    supabase
      .from("catalog_products")
      .select("id, nome, controla_estoque, quantidade, custo_cents")
      .eq("organization_id", orgId),
  ]);

  if (ventas.error)
    throw new Error(`No se pudieron leer las ventas del mes: ${ventas.error.message}`);
  if (gastos.error)
    throw new Error(`No se pudieron leer los gastos del mes: ${gastos.error.message}`);
  if (productos.error)
    throw new Error(`No se pudieron leer los productos: ${productos.error.message}`);

  return {
    ventas: (ventas.data ?? []).map((v) => ({
      productoId: v.product_id,
      cantidad: Number(v.quantity),
      precioUnitarioCents: Number(v.unit_price_cents),
      costoUnitarioCents: v.unit_cost_cents === null ? null : Number(v.unit_cost_cents),
    })),
    gastosCents: (gastos.data ?? []).map((g) => Number(g.amount_cents)),
    productos: (productos.data ?? []).map((p) => ({
      productoId: p.id,
      nombre: p.nome,
      controlaStock: Boolean(p.controla_estoque),
      unidades: Number(p.quantidade),
      costoUnitarioCents: p.custo_cents === null ? null : Number(p.custo_cents),
    })),
  };
}
