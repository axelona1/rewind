/**
 * Health endpoint. Web-standard handler, deployed as a Vercel Function
 * through the thin entrypoint in api/health.ts.
 */
export function GET(): Response {
  return Response.json({ ok: true, service: 'rewind' });
}
