export function log(event: string, fields: Record<string, unknown>) {
  console.log(JSON.stringify({ src: "alto-cloud", event, ...fields }));
}
