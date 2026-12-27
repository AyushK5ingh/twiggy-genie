import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { userFrom } from '@/lib/auth';
import { route } from '@/lib/http';
import { createTwiggyServer } from '@/lib/mcp';

export const maxDuration = 60;

/** Stateless Streamable HTTP: the user comes from the bearer token on every request. */
export const POST = route(async (req) => {
  const user = await userFrom(req, { allowCookie: false });
  if (!user) {
    return Response.json(
      { jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Missing or invalid bearer token. See the README for how to get one.' } },
      { status: 401, headers: { 'WWW-Authenticate': 'Bearer realm="twiggy", error="invalid_token"' } },
    );
  }
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  const server = createTwiggyServer({ user });
  await server.connect(transport);
  return transport.handleRequest(req);
});

const notAllowed = () => Response.json(
  { jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Use POST. This MCP server is stateless.' } }, { status: 405, headers: { Allow: 'POST' } });
export const GET = notAllowed;
export const DELETE = notAllowed;
