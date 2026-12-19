"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import {
  calcularAnulacionDeCompra,
  mensajeDeAnulacionDeCompraInvalida,
} from "@/lib/compras-de-productos/compra";
import { formatCents } from "@/lib/money";
import type { Produto } from "@/lib/schemas/produtos";

/**
 * COMPRAS (N) (HU13 de Noventa Camisetas): el panel que se abre debajo de un
 * producto con lo que se le compró al proveedor, de la compra más nueva a la
 * más vieja. Las anuladas también se ven, con su motivo: nada se borra.
 *
 * Solo lo ve un Gerente o un Administrador (muestra costos). Se anula únicamente
 * la última compra registrada, porque el costo de la siguiente salió del de esta.
 * La regla R16 (`calcularAnulacionDeCompra`) dice qué va a pasar, o por qué no
 * se puede, antes de confirmar; la ruta y la función del banco lo controlan de nuevo.
 */

export type CompraDeLaLista = {
  id: string;
  supplier: string;
  quantity: number;
  unit_price_cents: number;
  total_cents: number;
  stock_added: boolean;
  cost_before_cents: number | null;
  cost_after_cents: number;
  status: "registered" | "voided";
  void_reason: string | null;
  created_at: string;
  payment_methods: { name: string } | null;
};

function fecha(iso: string): string {
  return new Date(iso).toLocaleDateString("es-AR");
}

function pago(c: CompraDeLaLista): string {
  if (c.total_cents === 0) return "Regalo";
  return c.payment_methods?.name ?? "—";
}

export function ComprasDelProducto({ produto }: { produto: Produto }) {
  const t = useT();
  const router = useRouter();
  const [compras, setCompras] = React.useState<CompraDeLaLista[] | null>(null);
  const [anulando, setAnulando] = React.useState<CompraDeLaLista | null>(null);
  const [motivo, setMotivo] = React.useState("");
  const [guardando, setGuardando] = React.useState(false);

  const cargar = React.useCallback(() => {
    apiClient
      .get<{ data: CompraDeLaLista[] }>(`/api/v1/compras-de-productos?producto=${produto.id}`)
      .then((r) => setCompras(r.data))
      .catch(showApiError);
  }, [produto.id]);

  React.useEffect(cargar, [cargar]);

  const plata = (cents: number) => formatCents(cents, produto.moeda);
  const costo = (cents: number | null) => (cents === null ? "sin cargar" : plata(cents));

  const anulacion = anulando
    ? calcularAnulacionDeCompra({
        compra: {
          id: anulando.id,
          anulada: anulando.status === "voided",
          cantidad: anulando.quantity,
          totalCents: anulando.total_cents,
          sumoStock: anulando.stock_added,
          costoAnteriorCents: anulando.cost_before_cents,
        },
        // La lista viene de la más nueva a la más vieja.
        ultimaCompraId: compras?.find((c) => c.status === "registered")?.id ?? null,
        motivo: "-",
        stockActual: produto.quantidade,
      })
    : null;

  async function anular() {
    if (!anulando || !anulacion?.ok || motivo.trim() === "" || guardando) return;
    setGuardando(true);
    try {
      await apiClient.post(`/api/v1/compras-de-productos/${anulando.id}/anular`, { motivo });
      const stock = anulando.stock_added ? ` Quedan ${anulacion.stockNuevo} en stock.` : "";
      const caja =
        anulacion.ingresoCents === null
          ? ""
          : ` Se anotó en la caja un ingreso de ${plata(anulacion.ingresoCents)}.`;
      toast.success(`Compra anulada.${stock} Costo: ${costo(anulacion.costoNuevoCents)}.${caja}`);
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
    <div className="border-t bg-muted/30 p-3" data-testid={`compras-del-producto-${produto.codigo}`}>
      <p className="mb-3 text-sm font-semibold">Compras de {produto.nome}</p>

      {compras === null ? (
        <p className="text-sm text-muted-foreground">Cargando…</p>
      ) : compras.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="sin-compras">
          {t("Ainda não há compras deste produto.")}
        </p>
      ) : (
        <div className="relative overflow-x-auto rounded-md border bg-background">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-2 py-2 font-medium">Fecha</th>
                <th scope="col" className="px-2 py-2 font-medium">Proveedor</th>
                <th scope="col" className="px-2 py-2 font-medium">Cantidad</th>
                <th scope="col" className="px-2 py-2 font-medium">Precio</th>
                <th scope="col" className="px-2 py-2 font-medium">Total</th>
                <th scope="col" className="px-2 py-2 font-medium">{t("Custo antes")}</th>
                <th scope="col" className="px-2 py-2 font-medium">{t("Custo depois")}</th>
                <th scope="col" className="px-2 py-2 font-medium">Pago</th>
                <th scope="col" className="px-2 py-2 font-medium">Estado</th>
                <th scope="col" className="px-2 py-2">
                  <span className="sr-only">Acciones</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {compras.map((c) => {
                const anulada = c.status === "voided";
                return (
                  <tr
                    key={c.id}
                    className={`border-t ${anulada ? "text-muted-foreground" : ""}`}
                    data-testid={`compra-${c.id}`}
                  >
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{fecha(c.created_at)}</td>
                    <td className="px-2 py-2">{c.supplier}</td>
                    <td className="px-2 py-2 tabular-nums">{c.quantity}</td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{plata(c.unit_price_cents)}</td>
                    <td className="whitespace-nowrap px-2 py-2 font-medium tabular-nums">{plata(c.total_cents)}</td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{costo(c.cost_before_cents)}</td>
                    <td className="whitespace-nowrap px-2 py-2 tabular-nums">{plata(c.cost_after_cents)}</td>
                    <td className="px-2 py-2">{pago(c)}</td>
                    <td className="px-2 py-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          anulada ? "bg-muted text-muted-foreground" : "bg-success-bg text-success-fg"
                        }`}
                      >
                        {anulada ? "Anulada" : "Registrada"}
                      </span>
                      {anulada && c.void_reason ? (
                        <span className="mt-1 block max-w-40 text-xs">Motivo: {c.void_reason}</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2">
                      {anulada ? null : (
                        <Button
                          variant="outline"
                          size="sm"
                          className="text-destructive"
                          onClick={() => {
                            setAnulando(c);
                            setMotivo("");
                          }}
                          data-testid={`anular-compra-${c.id}`}
                        >
                          Anular
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {anulando && anulacion ? (
        <section
          aria-label="Anular compra"
          className="mt-3 max-w-xl rounded-md border border-destructive/40 bg-background p-3 text-sm"
          data-testid="anular-compra"
        >
          <h3 className="font-semibold">
            Anular la compra del {fecha(anulando.created_at)} a {anulando.supplier}
          </h3>
          {anulacion.ok ? (
            <>
              <p className="mt-2 text-muted-foreground">
                {t("Anular serve para corrigir um erro de lançamento. A compra não é apagada: fica marcada como anulada.")}
              </p>
              <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                {anulando.stock_added ? (
                  <li>{`El stock baja: ${produto.quantidade} → ${anulacion.stockNuevo}.`}</li>
                ) : null}
                <li>{`El costo vuelve al anterior: ${costo(anulacion.costoNuevoCents)}.`}</li>
                {anulacion.ingresoCents === null ? (
                  <li>Era un regalo: no se anota nada en la caja.</li>
                ) : (
                  <li>
                    En la caja se anota un ingreso de {plata(anulacion.ingresoCents)} que compensa el egreso.
                  </li>
                )}
              </ul>
              <label className="mt-3 block font-medium">
                Motivo (obligatorio)
                <textarea
                  rows={3}
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder={t("Ex.: foi lançada duas vezes")}
                  className="mt-1 block w-full rounded-md border px-3 py-2 font-normal"
                  data-testid="anular-compra-motivo"
                />
              </label>
            </>
          ) : (
            <>
              <p role="alert" className="mt-2 font-medium text-destructive" data-testid="anular-compra-error">
                {mensajeDeAnulacionDeCompraInvalida(anulacion)}
              </p>
              {anulacion.error === "no_es_la_ultima" ? (
                <p className="mt-2 text-muted-foreground">
                  {t("Para corrigir esta compra, anule antes as mais novas, uma por vez, e depois registre-as de novo corretamente. Elas ficam com a data de hoje.")}
                </p>
              ) : null}
            </>
          )}
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAnulando(null)}>
              Volver
            </Button>
            {anulacion.ok ? (
              <Button
                variant="destructive"
                disabled={motivo.trim() === "" || guardando}
                onClick={() => void anular()}
                data-testid="anular-compra-confirmar"
              >
                {guardando ? "Anulando…" : "Anular compra"}
              </Button>
            ) : null}
          </div>
        </section>
      ) : null}
    </div>
  );
}
