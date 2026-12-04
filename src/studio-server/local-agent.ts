import {
  HEARTH_DAEMON_HOST,
  HEARTH_DAEMON_PORT,
  daemonTokenFromEnv,
} from "@/ai/daemon";
import { studioHostAllowed } from "@/ai/host-policy";
import { readDaemonSession } from "@/cli/daemon-session";

function noSession(): Response {
  return Response.json(
    { available: false },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * Same-origin bootstrap for a locally served Hearth client. The response is not
 * CORS-enabled, so another website cannot read the loopback session credential.
 */
export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  // A rebound hostile name is "same-origin" to the browser, so the Fetch
  // header below cannot catch it. The name it used is the tell.
  const hostHeader = request.headers.get("host") ?? new URL(request.url).host;
  if (!(await studioHostAllowed(hostHeader))) return noSession();
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return noSession();

  const envToken = daemonTokenFromEnv();
  if (envToken) {
    const port = Number(process.env.HEARTH_DAEMON_PORT || HEARTH_DAEMON_PORT);
    return Response.json(
      { available: true, url: `ws://${HEARTH_DAEMON_HOST}:${port}/agent`, token: envToken },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  const session = readDaemonSession();
  if (!session || !session.origins.includes(origin)) return noSession();
  try {
    process.kill(session.pid, 0);
  } catch {
    return noSession();
  }
  return Response.json(
    {
      available: true,
      url: `ws://${HEARTH_DAEMON_HOST}:${session.port}/agent`,
      token: session.token,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}

