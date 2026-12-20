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
  | { ok: true; totalCents: number; costoUnitarioCents: number }
  | { ok: false; error: "cantidad_invalida" | "precio_invalido" | "sin_costo" }
  | { ok: false; error: "sin_stock"; disponible: number };

/**
 * R14 — total = cantidad × precio, con el costo del producto guardado en ese
 * momento. Si el producto controla stock, no se vende más de lo que hay.
 * Un regalo es una venta a $ 0: es válida.
 * R23 — sin costo cargado no se vende: la ganancia quedaría mal para siempre.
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
  if (producto.custo_cents === null) return { ok: false, error: "sin_costo" };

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

/** Por qué no se puede registrar la venta, dicho para la pantalla. */
export function mensajeDeVentaInvalida(resultado: Extract<ResultadoDeVenta, { ok: false }>): string {
  if (resultado.error === "sin_stock") return mensajeSinStock(resultado.disponible);
  if (resultado.error === "cantidad_invalida") return "La cantidad tiene que ser 1 o más.";
  if (resultado.error === "sin_costo") {
    return "Antes de registrar la venta, cargá el costo de este producto.";
  }
  return "El precio no es válido.";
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

/** Lo que el conteo necesita de cada venta guardada (`catalog_product_sales`). */
export type VentaParaContar = { product_id: string; status: string };

/**
 * El número de "Ventas (N)" de cada producto en la lista de Productos.
 * Solo cuentan las ventas que valen: las anuladas no suman.
 */
export function contarVentasPorProducto(ventas: VentaParaContar[]): Record<string, number> {
  const conteo: Record<string, number> = {};
  for (const venta of ventas) {
    if (venta.status !== "registered") continue;
    conteo[venta.product_id] = (conteo[venta.product_id] ?? 0) + 1;
  }
  return conteo;
}
