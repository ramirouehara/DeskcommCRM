/**
 * Compra de un producto al proveedor (HU13 de Noventa Camisetas).
 *
 * Reglas puras, sin Supabase ni React: la ruta las usa para validar antes de
 * llamar a la función del banco, que vuelve a calcular de forma atómica.
 * Los montos van en centavos enteros, como en todo el CRM.
 */

/** Lo que la regla necesita saber del producto (`catalog_products`). */
export type ProductoParaComprar = {
  controla_estoque: boolean;
  quantidade: number;
  custo_cents: number | null;
};

export type ResultadoDeCompra =
  | { ok: true; totalCents: number; stockNuevo: number; costoNuevoCents: number }
  | { ok: false; error: "cantidad_invalida" | "precio_invalido" | "stock_sin_costo" };

/**
 * R16 — total = cantidad × precio; el stock sube lo comprado y el costo pasa a
 * ser el promedio ponderado: (stock × costo actual + total) ÷ stock nuevo.
 */
export function calcularCompra(entrada: {
  producto: ProductoParaComprar;
  cantidad: number;
  precioUnitarioCents: number;
}): ResultadoDeCompra {
  const { producto, cantidad, precioUnitarioCents } = entrada;

  if (!Number.isInteger(cantidad) || cantidad < 1) {
    return { ok: false, error: "cantidad_invalida" };
  }
  if (!Number.isInteger(precioUnitarioCents) || precioUnitarioCents < 0) {
    return { ok: false, error: "precio_invalido" };
  }

  const totalCents = cantidad * precioUnitarioCents;

  // Sin unidades no hay promedio: el costo es el último precio pagado.
  if (!producto.controla_estoque) {
    return {
      ok: true,
      totalCents,
      stockNuevo: producto.quantidade,
      costoNuevoCents: precioUnitarioCents,
    };
  }

  // Sin el costo de lo que ya hay no se puede promediar: no se inventa uno.
  if (producto.quantidade > 0 && producto.custo_cents === null) {
    return { ok: false, error: "stock_sin_costo" };
  }

  const stockNuevo = producto.quantidade + cantidad;
  // Con el stock en 0 no hay nada que promediar: el costo es el de la compra.
  const valorAnteriorCents = producto.quantidade * (producto.custo_cents ?? 0);

  return {
    ok: true,
    totalCents,
    stockNuevo,
    costoNuevoCents: Math.round((valorAnteriorCents + totalCents) / stockNuevo),
  };
}

/** Por qué no se puede registrar la compra, dicho para la pantalla. */
export function mensajeDeCompraInvalida(resultado: Extract<ResultadoDeCompra, { ok: false }>): string {
  if (resultado.error === "cantidad_invalida") return "La cantidad tiene que ser 1 o más.";
  if (resultado.error === "stock_sin_costo") {
    return "Antes de registrar la compra, cargá el costo de este producto.";
  }
  return "El precio no es válido.";
}

/** Lo que la regla necesita saber de la compra guardada. */
export type CompraParaAnular = {
  id: string;
  anulada: boolean;
  cantidad: number;
  totalCents: number;
  /** Si al registrarse la compra sumó stock: al anular se resta solo lo que se sumó. */
  sumoStock: boolean;
  /** El costo que tenía el producto antes de la compra: al anular vuelve a él. */
  costoAnteriorCents: number | null;
};

export type ResultadoDeAnulacionDeCompra =
  | {
      ok: true;
      stockNuevo: number;
      costoNuevoCents: number | null;
      ingresoCents: number | null;
      motivo: string;
    }
  | { ok: false; error: "ya_anulada" | "motivo_obligatorio" | "no_es_la_ultima" | "unidades_vendidas" };

/**
 * R16 — anular una compra: solo la última del producto; el stock baja lo que
 * la compra sumó (sin quedar negativo), el costo vuelve al guardado y la caja
 * se compensa con un ingreso del mismo monto. El motivo es obligatorio.
 */
export function calcularAnulacionDeCompra(entrada: {
  compra: CompraParaAnular;
  /** La compra registrada (no anulada) más nueva de ese producto. */
  ultimaCompraId: string | null;
  motivo: string;
  stockActual: number;
}): ResultadoDeAnulacionDeCompra {
  const { compra, ultimaCompraId, stockActual } = entrada;
  const motivo = entrada.motivo.trim();

  if (compra.anulada) {
    return { ok: false, error: "ya_anulada" };
  }
  if (motivo === "") {
    return { ok: false, error: "motivo_obligatorio" };
  }
  if (compra.id !== ultimaCompraId) {
    return { ok: false, error: "no_es_la_ultima" };
  }

  const stockNuevo = compra.sumoStock ? stockActual - compra.cantidad : stockActual;
  if (stockNuevo < 0) {
    return { ok: false, error: "unidades_vendidas" };
  }

  return {
    ok: true,
    stockNuevo,
    costoNuevoCents: compra.costoAnteriorCents,
    ingresoCents: compra.totalCents > 0 ? compra.totalCents : null,
    motivo,
  };
}

/** Por qué no se puede anular la compra, dicho para la pantalla. */
export function mensajeDeAnulacionDeCompraInvalida(
  resultado: Extract<ResultadoDeAnulacionDeCompra, { ok: false }>,
): string {
  if (resultado.error === "no_es_la_ultima") return "Primero anulá la compra más nueva de este producto.";
  if (resultado.error === "unidades_vendidas") {
    return "No se puede anular: ya se vendieron unidades de esta compra.";
  }
  if (resultado.error === "motivo_obligatorio") return "Escribí el motivo de la anulación.";
  return "Esta compra ya está anulada.";
}
