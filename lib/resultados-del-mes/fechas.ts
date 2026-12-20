const MES_EN_ARGENTINA = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Argentina/Buenos_Aires",
  year: "numeric",
  month: "2-digit",
});

/** El mes (`AAAA-MM`) de un momento, en hora de Argentina. */
export function mesEnArgentina(momento: Date): string {
  return MES_EN_ARGENTINA.format(momento);
}
