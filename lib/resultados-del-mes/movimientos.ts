/**
 * R24 — historial de movimientos (issue #46 de Noventa Camisetas).
 * Reglas puras: sin Supabase ni React.
 */

export type Periodo =
  | { vista: "mes"; mes: string }
  | { vista: "anio"; anio: string }
  | { vista: "todo" };

/** Una fila de `financial_entries`, con solo lo que muestra el historial. */
export type FilaDeLaCaja = {
  id: string;
  direction: "in" | "out";
  amount_cents: number;
  description: string;
  entry_date: string;
  status: "pending" | "paid";
};

export type Renglon = {
  id: string;
  fecha: string;
  descripcion: string;
  montoCents: number;
  pendiente: boolean;
};

/**
 * Las fechas de la caja (`entry_date`) son días sin hora, así que el período es
 * un rango de días. El final no se incluye. `todo` no tiene límite.
 */
export function rangoDelPeriodo(
  periodo: Periodo,
): { desdeFecha: string; hastaFecha: string } | null {
  if (periodo.vista === "todo") return null;
  if (periodo.vista === "anio") {
    return { desdeFecha: `${periodo.anio}-01-01`, hastaFecha: `${Number(periodo.anio) + 1}-01-01` };
  }
  const [anio = 0, numeroDeMes = 0] = periodo.mes.split("-").map(Number);
  const siguiente =
    numeroDeMes === 12 ? `${anio + 1}-01` : `${anio}-${String(numeroDeMes + 1).padStart(2, "0")}`;
  return { desdeFecha: `${periodo.mes}-01`, hastaFecha: `${siguiente}-01` };
}

/** Lo que entra va con +, lo que sale con −; un gasto sin pagar queda pendiente. */
export function aRenglon(fila: FilaDeLaCaja): Renglon {
  const monto = Number(fila.amount_cents);
  return {
    id: fila.id,
    fecha: fila.entry_date,
    descripcion: fila.description,
    montoCents: fila.direction === "out" ? -monto : monto,
    pendiente: fila.status === "pending",
  };
}

/** Un grupo por mes (`AAAA-MM`), en el orden en que llegan los renglones. */
export function agruparPorMes(renglones: Renglon[]): { mes: string; renglones: Renglon[] }[] {
  const grupos: { mes: string; renglones: Renglon[] }[] = [];
  for (const renglon of renglones) {
    const mes = renglon.fecha.slice(0, 7);
    const ultimo = grupos.at(-1);
    if (ultimo?.mes === mes) ultimo.renglones.push(renglon);
    else grupos.push({ mes, renglones: [renglon] });
  }
  return grupos;
}
