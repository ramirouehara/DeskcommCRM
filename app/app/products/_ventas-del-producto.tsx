"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { formatCents } from "@/lib/money";
import type { Produto } from "@/lib/schemas/produtos";
import { calcularAnulacion } from "@/lib/ventas-de-productos/venta";

/**
 * VENTAS (N) (HU12 de Noventa Camisetas): el panel que se abre debajo de un
 * producto con sus ventas, de la más nueva a la más vieja. Las anuladas también
 * se ven, con su motivo: nada se borra.
 *
 * Anular es para corregir un error de carga y lo hace solo un Gerente o un
 * Administrador (`podeAnular`); a los demás el botón no se les muestra. La regla
 * R15 (`calcularAnulacion`) dice qué pasa antes de confirmar; la ruta y la
 * función del banco lo vuelven a controlar.
 */

export type VentaDeLaLista = {
  id: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  unit_cost_cents: number | null;
  stock_discounted: boolean;
  currency: string;
  status: "registered" | "voided";
  void_reason: string | null;
  created_at: string;
  payment_methods: { name: string } | null;
  contacts: { name: string | null; display_name: string | null } | null;
};

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR");
}

function pago(v: VentaDeLaLista): string {
  if (v.total_cents === 0) return "Regalo";
  return v.payment_methods?.name ?? "—";
}

function contacto(v: VentaDeLaLista): string {
  return v.contacts?.display_name || v.contacts?.name || "—";
}

function queVaAPasar(v: VentaDeLaLista) {
  return calcularAnulacion({
    venta: {
      anulada: v.status === "voided",
      cantidad: v.quantity,
      totalCents: v.total_cents,
      descontoStock: v.stock_discounted,
    },
    motivo: "-",
  });
}

export function VentasDelProducto({ produto, podeAnular }: { produto: Produto; podeAnular: boolean }) {
  const router = useRouter();
  const [ventas, setVentas] = React.useState<VentaDeLaLista[] | null>(null);
  const [anulando, setAnulando] = React.useState<VentaDeLaLista | null>(null);
  const [motivo, setMotivo] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  const cargar = React.useCallback(() => {
    apiClient
      .get<{ data: VentaDeLaLista[] }>(`/api/v1/ventas-de-productos?producto=${produto.id}`)
      .then((r) => setVentas(r.data))
      .catch(showApiError);
  }, [produto.id]);

  React.useEffect(cargar, [cargar]);

  const anulacion = anulando ? queVaAPasar(anulando) : null;
  const plata = (cents: number) => formatCents(cents, produto.moeda);

  async function anular() {
    if (!anulando || !anulacion?.ok || motivo.trim() === "") return;
    setGuardando(true);
    try {
      await apiClient.post(`/api/v1/ventas-de-productos/${anulando.id}/anular`, { motivo });
      const stock =
        anulacion.stockQueVuelve > 0 ? ` Volvieron ${anulacion.stockQueVuelve} al stock.` : "";
      const caja =
        anulacion.egresoCents === null
          ? ""
          : ` Se anotó en la caja un egreso de ${plata(anulacion.egresoCents)}.`;
      toast.success(`Venta anulada.${stock}${caja}`);
      setAnulando(null);
      setMotivo("");
      cargar();
      router.refresh();
    } catch (e) {
      showApiError(e);
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="border-t bg-muted/30 p-3" data-testid={`ventas-del-producto-${produto.codigo}`}>
      <p className="mb-3 text-sm font-semibold">Ventas de {produto.nome}</p>

      {ventas === null ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : ventas.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="sin-ventas">
          Todavía no hay ventas de este producto.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border bg-background">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2 font-medium">Fecha</th>
                <th scope="col" className="px-2 py-2 font-medium">Cantidad</th>
                <th scope="col" className="px-2 py-2 font-medium">Precio</th>
                <th scope="col" className="px-2 py-2 font-medium">Total</th>
                <th scope="col" className="px-2 py-2 font-medium">Costo guardado</th>
                <th scope="col" className="px-2 py-2 font-medium">Pago</th>
                <th scope="col" className="px-2 py-2 font-medium">Contacto</th>
                <th scope="col" className="px-2 py-2 font-medium">Estado</th>
                <th scope="col" className="px-2 py-2">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {ventas.map((v) => {
                const anulada = v.status === "voided";
                return (
                  <tr
                    key={v.id}
                    className={`border-t ${anulada ? "text-muted-foreground" : ""}`}
                    data-testid={`venta-${v.id}`}
                  >
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{fecha(v.created_at)}</td>
                    <td className="px-2 py-2 tabular-nums">{v.quantity}</td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{plata(v.unit_price_cents)}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-medium tabular-nums">{plata(v.total_cents)}</td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                      {v.unit_cost_cents === null ? "—" : plata(v.unit_cost_cents)}
                    </td>
                    <td className="px-2 py-2">{pago(v)}</td>
                    <td className="px-2 py-2">{contacto(v)}</td>
                    <td className="px-2 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          anulada ? "bg-muted text-muted-foreground" : "bg-success-bg text-success-fg"
                        }`}
                      >
                        {anulada ? "Anulada" : "Registrada"}
                      </span>
                      {anulada && v.void_reason ? (
                        <span className="mt-1 block max-w-40 text-xs">Motivo: {v.void_reason}</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2">
                      {podeAnular && !anulada ? (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          onClick={() => {
                            setAnulando(v);
                            setMotivo("");
                          }}
                          data-testid={`anular-${v.id}`}
                        >
                          Anular
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {anulando && anulacion?.ok ? (
        <section
          aria-label="Anular venta"
          className="mt-3 max-w-xl rounded-md border border-destructive/40 bg-background p-3 text-sm"
          data-testid="anular-venta"
        >
          <h3 className="font-semibold">Anular la venta del {fecha(anulando.created_at)}</h3>
          <p className="mt-2 text-muted-foreground">
            Anular es para corregir un error de carga. La venta no se borra: queda marcada como anulada.
          </p>
          <ul className="mt-2 list-disc pl-5 text-muted-foreground">
            {anulacion.stockQueVuelve > 0 ? <li>El stock vuelve: +{anulacion.stockQueVuelve}.</li> : null}
            {anulacion.egresoCents === null ? (
              <li>Era un regalo: no se anota nada en la caja.</li>
            ) : (
              <li>
                En la caja se anota un egreso de {plata(anulacion.egresoCents)} que compensa el ingreso.
              </li>
            )}
          </ul>
          <label className="mt-3 block font-medium">
            Motivo (obligatorio)
            <textarea
              rows={3}
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ej.: se cargó dos veces"
              className="mt-1 block w-full rounded-md border px-3 py-2 font-normal"
              data-testid="anular-motivo"
            />
          </label>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAnulando(null)}>
              Volver
            </Button>
            <Button
              variant="destructive"
              disabled={motivo.trim() === "" || guardando}
              onClick={() => void anular()}
              data-testid="anular-confirmar"
            >
              {guardando ? "Anulando…" : "Anular venta"}
            </Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
