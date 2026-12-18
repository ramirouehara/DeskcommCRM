/**
 * Venta de un producto del catálogo (HU12 de Noventa Camisetas).
 *
 * Reglas puras, sin Supabase ni React: la ruta las usa para validar antes de
 * llamar a la función del banco, que vuelve a controlar el stock de forma
 * atómica. Los montos van en centavos enteros, como en todo el CRM.
 */

/** Lo que la regla necesita saber del producto (`catalog_products`). */
export type ProductoParaVender = {
  controla_estoque: boolean;
  quantidade: number;
  custo_cents: number | null;
};

export type ResultadoDeVenta =
  | { ok: true; totalCents: number; costoUnitarioCents: number | null }
  | { ok: false; error: "cantidad_invalida" | "precio_invalido" }
  | { ok: false; error: "sin_stock"; disponible: number };

/**
 * R14 — total = cantidad × precio, con el costo del producto guardado en ese
 * momento. Si el producto controla stock, no se vende más de lo que hay.
 * Un regalo es una venta a $ 0: es válida.
 */
export function calcularVenta(entrada: {
  producto: ProductoParaVender;
  cantidad: number;
  precioUnitarioCents: number;
}): ResultadoDeVenta {
  const { producto, cantidad, precioUnitarioCents } = entrada;

  if (!Number.isInteger(cantidad) || cantidad < 1) {
    return { ok: false, error: "cantidad_invalida" };
  }
  if (!Number.isInteger(precioUnitarioCents) || precioUnitarioCents < 0) {
    return { ok: false, error: "precio_invalido" };
  }
  if (producto.controla_estoque && cantidad > producto.quantidade) {
    return { ok: false, error: "sin_stock", disponible: producto.quantidade };
  }

  return {
    ok: true,
    totalCents: cantidad * precioUnitarioCents,
    costoUnitarioCents: producto.custo_cents,
  };
}

/** El aviso de R14 cuando no alcanza el stock, en singular o plural. */
export function mensajeSinStock(disponible: number): string {
  if (disponible <= 0) return "No quedan unidades.";
  if (disponible === 1) return "Solo queda 1 unidad.";
  return `Solo quedan ${disponible} unidades.`;
}

/** Lo que la regla necesita saber de la venta guardada. */
export type VentaParaAnular = {
  anulada: boolean;
  cantidad: number;
  totalCents: number;
  /** Si al registrarse la venta restó stock: se devuelve solo lo que se restó. */
  descontoStock: boolean;
};

export type ResultadoDeAnulacion =
  | { ok: true; stockQueVuelve: number; egresoCents: number | null; motivo: string }
  | { ok: false; error: "ya_anulada" | "motivo_obligatorio" };

/**
 * R15 — anular una venta: el stock vuelve y la caja se compensa con un egreso
 * del mismo monto. Un regalo ($ 0) no movió la caja, así que no hay egreso.
 * El motivo es obligatorio.
 */
export function calcularAnulacion(entrada: {
  venta: VentaParaAnular;
  motivo: string;
}): ResultadoDeAnulacion {
  const { venta } = entrada;
  const motivo = entrada.motivo.trim();

  if (venta.anulada) {
    return { ok: false, error: "ya_anulada" };
  }
  if (motivo === "") {
    return { ok: false, error: "motivo_obligatorio" };
  }

  return {
    ok: true,
    stockQueVuelve: venta.descontoStock ? venta.cantidad : 0,
    egresoCents: venta.totalCents > 0 ? venta.totalCents : null,
    motivo,
  };
}
