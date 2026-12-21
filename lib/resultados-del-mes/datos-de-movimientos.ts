/**
 * Lee de la caja (`financial_entries`) lo que muestra el historial de
 * movimientos (issue #46 de Noventa Camisetas).
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { mesDeLaUrl } from "./datos-del-mes";
import {
  aRenglon,
  rangoDelPeriodo,
  type FilaDeLaCaja,
  type Periodo,
  type Renglon,
} from "./movimientos";

/** Cuántos movimientos se ven al entrar y cuántos más trae "Ver más movimientos". */
export const MOVIMIENTOS_POR_TANDA = 50;

/** Supabase corta cada respuesta en 1000 filas, sin avisar: se lee de a tandas menores. */
const FILAS_POR_LECTURA = 500;

/**
 * El período que pide la dirección: `?mes=AAAA-MM` es el mes del que se vino
 * (y el que nombran las pestañas) y `?ver=anio` o `?ver=todo` cambian la vista.
 * Sin mes, o con uno inválido, el mes actual en Argentina.
 */
export function periodoDeLaUrl(
  { mes: mesPedido, ver }: { mes?: string; ver?: string },
  ahora: Date = new Date(),
): { mes: string; periodo: Periodo } {
  const mes = mesDeLaUrl(mesPedido, ahora);
  if (ver === "todo") return { mes, periodo: { vista: "todo" } };
  if (ver === "anio") return { mes, periodo: { vista: "anio", anio: mes.slice(0, 4) } };
  return { mes, periodo: { vista: "mes", mes } };
}

/**
 * Cuántos movimientos pide la dirección (`?cantidad=`): una cantidad de tandas
 * completas. Sin cantidad, o con una inválida, la primera tanda.
 */
export function cantidadDeLaUrl(valor: string | undefined): number {
  const cantidad = valor && /^\d+$/.test(valor) ? Number(valor) : 0;
  return cantidad > 0 && cantidad % MOVIMIENTOS_POR_TANDA === 0 ? cantidad : MOVIMIENTOS_POR_TANDA;
}

/**
 * Los `cantidad` movimientos más nuevos del período, con todo lo que pasó por
 * la caja: ventas, compras, anulaciones y otros gastos, pagados o pendientes.
 * El orden es único (fecha, momento de carga e id) para que cada tanda siga
 * justo donde terminó la anterior. Lee uno de más para saber si quedan otros.
 */
export async function leerMovimientos(
  supabase: SupabaseClient,
  orgId: string,
  periodo: Periodo,
  cantidad: number,
): Promise<{ renglones: Renglon[]; hayMas: boolean }> {
  const rango = rangoDelPeriodo(periodo);
  const buscadas = cantidad + 1;
  const filas: FilaDeLaCaja[] = [];

  while (filas.length < buscadas) {
    const desde = filas.length;
    const hasta = Math.min(desde + FILAS_POR_LECTURA, buscadas) - 1;
    let consulta = supabase
      .from("financial_entries")
      .select("id, direction, amount_cents, description, entry_date, status")
      .eq("organization_id", orgId);
    if (rango) {
      consulta = consulta.gte("entry_date", rango.desdeFecha).lt("entry_date", rango.hastaFecha);
    }
    const { data, error } = await consulta
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(desde, hasta);
    if (error) throw new Error(`No se pudieron leer los movimientos: ${error.message}`);
    filas.push(...((data ?? []) as FilaDeLaCaja[]));
    if ((data?.length ?? 0) < hasta - desde + 1) break;
  }

  return {
    renglones: filas.slice(0, cantidad).map(aRenglon),
    hayMas: filas.length > cantidad,
  };
}
