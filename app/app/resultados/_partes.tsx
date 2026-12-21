import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";

/** Letra fina para todos los números de la pantalla (Sora, una de las fuentes de Apariencia). */
export const SORA = { fontFamily: "var(--fonte-sora), ui-sans-serif, system-ui, sans-serif" };

export const CLASE_DEL_CAMPO =
  "min-h-11 rounded-md border border-border bg-surface-elevated px-3 text-sm text-text";

/** Título, botón Mes / Año y el campo para elegir el período. */
export function Encabezado({
  vista,
  mes,
  descripcion,
  children,
}: {
  vista: "mes" | "anio";
  /** El mes al que vuelve el botón "Mes"; su año es al que va "Año". */
  mes: string;
  descripcion: string;
  children: ReactNode;
}) {
  const opciones = [
    { id: "mes", nombre: "Mes", href: `/app/resultados?mes=${mes}` },
    { id: "anio", nombre: "Año", href: `/app/resultados?anio=${mes.slice(0, 4)}` },
  ];
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-xl font-semibold">Resultados</h1>
        <p className="text-sm text-text-muted">{descripcion}</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <nav aria-label="Período" className="flex rounded-md border border-border p-1">
          {opciones.map((o) => (
            <Link
              key={o.id}
              href={o.href}
              aria-current={o.id === vista ? "page" : undefined}
              className={`flex min-h-9 items-center rounded-sm px-4 text-sm ${
                o.id === vista
                  ? "bg-surface-elevated font-semibold text-text"
                  : "text-text-muted hover:text-text"
              }`}
            >
              {o.nombre}
            </Link>
          ))}
        </nav>
        <form method="get" className="flex items-end gap-2">
          <div className="flex flex-col gap-1.5">{children}</div>
          <Button type="submit" className="min-h-11">
            Ver
          </Button>
        </form>
      </div>
    </header>
  );
}

/** El botón que lleva del mes o del año a su historial de movimientos (issue #46). */
export function BotonDeMovimientos({ href, texto }: { href: string; texto: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-13 items-center justify-between gap-3 rounded-md border border-border px-4 text-sm font-semibold hover:bg-surface-elevated"
    >
      <span>{texto}</span>
      <span aria-hidden className="text-text-muted">
        ›
      </span>
    </Link>
  );
}

/** Las ventas con el costo vacío cuentan con costo $ 0: se avisa cuáles son. */
export function AvisoSinCosto({
  ventas,
  productos,
  periodo,
}: {
  ventas: number;
  productos: string[];
  periodo: string;
}) {
  if (ventas === 0) return null;
  return (
    <p className="-mt-3 text-xs text-text-muted">
      {ventas === 1
        ? `1 venta de ${periodo} no tiene costo cargado`
        : `${ventas} ventas de ${periodo} no tienen costo cargado`}{" "}
      ({productos.join(", ")}): se cuenta con costo $ 0.
    </p>
  );
}

/**
 * El monto del resultado en letra fina y grande: el signo y la moneda chicos,
 * los centavos apagados, para que se lea primero la parte entera.
 */
export function MontoGrande({ texto, color }: { texto: string; color: string }) {
  const partes = /^(.*?)([\d.]+)(,\d+)?$/.exec(texto);
  if (!partes) return <p className={`text-5xl font-extralight tabular-nums ${color}`}>{texto}</p>;
  const [, antes = "", entero, centavos] = partes;
  return (
    <p
      className={`flex flex-wrap items-baseline gap-x-2 gap-y-1 leading-none tabular-nums ${color}`}
    >
      <span className="text-2xl font-light whitespace-nowrap opacity-70">{antes.trim()}</span>
      <span className="whitespace-nowrap">
        <span className="text-4xl font-extralight tracking-tight lg:text-5xl 2xl:text-6xl">
          {entero}
        </span>
        {centavos ? (
          <span className="ml-1 text-2xl font-extralight opacity-60">{centavos}</span>
        ) : null}
      </span>
    </p>
  );
}
