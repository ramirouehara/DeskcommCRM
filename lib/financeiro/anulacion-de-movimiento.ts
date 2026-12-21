/**
 * Anular un movimiento cargado a mano en Facturación (noventacamisetas#53).
 *
 * Un movimiento pagado no se borra ni se modifica (`trg_financial_entries_imutavel`):
 * se anula con un movimiento opuesto — mismo monto, dirección contraria — ligado
 * al original por `reverses_entry_id`, como las anulaciones de Productos.
 *
 * Solo los de origen `manual`: las ventas y compras de Productos se anulan desde
 * Productos (que además devuelven el stock), y una anulación no se anula.
 * Un movimiento pendiente no se anula: todavía se puede borrar.
 */

export type MovimientoParaAnular = {
  origen: string;
  pagado: boolean;
  /** Ya existe un movimiento que lo anula. */
  anulado: boolean;
  direccion: "in" | "out";
  montoCents: number;
  descripcion: string | null;
};

export type ResultadoDeAnulacionDeMovimiento =
  | {
      ok: true;
      direccion: "in" | "out";
      montoCents: number;
      descripcion: string;
      motivo: string;
    }
  | { ok: false; error: "no_es_manual" | "pendiente" | "ya_anulado" | "motivo_obligatorio" };

type Rechazo = Extract<ResultadoDeAnulacionDeMovimiento, { ok: false }>;

function rechazo(movimiento: MovimientoParaAnular): Rechazo | null {
  if (movimiento.origen !== "manual") return { ok: false, error: "no_es_manual" };
  if (!movimiento.pagado) return { ok: false, error: "pendiente" };
  if (movimiento.anulado) return { ok: false, error: "ya_anulado" };
  return null;
}

/** Si la pantalla muestra el botón Anular. */
export function puedeAnularMovimiento(movimiento: MovimientoParaAnular): boolean {
  return rechazo(movimiento) === null;
}

export function calcularAnulacionDeMovimiento(entrada: {
  movimiento: MovimientoParaAnular;
  motivo: string;
}): ResultadoDeAnulacionDeMovimiento {
  const { movimiento } = entrada;
  const motivo = entrada.motivo.trim();

  const noSePuede = rechazo(movimiento);
  if (noSePuede) return noSePuede;
  if (motivo === "") return { ok: false, error: "motivo_obligatorio" };

  return {
    ok: true,
    direccion: movimiento.direccion === "in" ? "out" : "in",
    montoCents: movimiento.montoCents,
    descripcion: `Anulación: ${movimiento.descripcion ?? "movimiento"} (motivo: ${motivo})`,
    motivo,
  };
}

/** Por qué no se puede anular el movimiento, dicho para la pantalla. */
export function mensajeDeAnulacionDeMovimientoInvalida(resultado: Rechazo): string {
  if (resultado.error === "motivo_obligatorio") return "Escribí el motivo de la anulación.";
  if (resultado.error === "ya_anulado") return "Este movimiento ya está anulado.";
  if (resultado.error === "pendiente") return "Un movimiento pendiente no se anula: se puede borrar.";
  return "Este movimiento no se anula desde Facturación.";
}
