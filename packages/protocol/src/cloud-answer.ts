/** A restart, a cloud error or a proxy's page can arrive after a change has taken effect. */
export const brokeOff = (status: number, body: { error?: unknown } | null | undefined): boolean =>
  status >= 500 && (!body?.error || body.error === "restarting" || body.error === "cloud-error");
