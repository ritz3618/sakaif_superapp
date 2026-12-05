/**
 * Claude のコネクタ(カスタムコネクタ)から呼ばれる、最小限の MCP サーバー(手順6の写真登録、引き継ぎメモ 13-11)。
 * 道具(ツール)の一覧と呼び出しだけを持つ。道具の中身は server.ts が渡す。
 *
 * 2026-12-05 に公式で確かめた仕様(https://modelcontextprotocol.io/specification/2026-07-28):
 * - 通信は Streamable HTTP。1つの口に POST で JSON-RPC を1件ずつ送る。応答は application/json の1件でよい。
 *   通知(id の無いもの)には 202(本文なし)。GET と DELETE は 405。Origin が付いていて正しくなければ 403。
 * - 2026-07-28 からは「最初のあいさつ(initialize)」が無く、毎回のリクエストの _meta に版を入れる(MCP-Protocol-Version の
 *   ヘッダーも同じ値)。ヘッダーと本文が食い違えば 400 と -32020、知らない版なら 400 と -32022(使える版の一覧つき)。
 *   server/discover を必ず持つ。結果には resultType: "complete" を付ける。知らないメソッドは 404 と -32601。
 * - それより前の版(2025-11-25 まで)の相手は initialize から始める。両方に答える作り(dual-era)にしてよいとあるので、
 *   どちらにも答える(Claude がどちらの版で来ても動くように)。セッション ID は作らない(無くてよい)。
 * - 道具の失敗(入力の値がおかしいなど)は、JSON-RPC のエラーではなく isError: true の結果で返す(モデルが直して呼び直せるように)。
 * Claude のコネクタの公式の説明(support.claude.com の「Get started with custom connectors using remote MCP」):
 * - Claude は、使う人の端末ではなく Anthropic のクラウドからこの口を呼ぶ(スマホのアプリからでも同じ)。
 * - 認証は「API key」を選べ、「Authorization: Bearer」で送れる(暗号化して保存される)。合言葉はこの形で受け取る(server.ts で確かめる)。
 */

export const MCP_MODERN_VERSIONS = ["2026-07-28"] as const;
export const MCP_LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const ALL_VERSIONS: readonly string[] = [...MCP_MODERN_VERSIONS, ...MCP_LEGACY_VERSIONS];
const ALLOWED_ORIGINS = ["https://claude.ai", "https://claude.com"];
const SERVER_INFO = { name: "sabu6-meal", title: "SABU6 食事記録", version: "1.0.0" };

export interface McpTextResult {
  text: string;
  isError?: boolean;
}

export interface McpTool {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
  call(args: Record<string, unknown>): Promise<McpTextResult>;
}

type Id = string | number;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function rpcError(id: Id | null, code: number, message: string, status: number, data?: unknown): Response {
  return json({ jsonrpc: "2.0", ...(id === null ? {} : { id }), error: { code, message, ...(data === undefined ? {} : { data }) } }, status);
}

/** Mcp-Name などの、=?base64?…?= で包まれた値を戻す */
function decodeHeaderValue(value: string | null): string | null {
  if (value === null) return null;
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value);
  if (!m) return value;
  try {
    const bytes = Uint8Array.from(atob(m[1]!), (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function toolList(tools: readonly McpTool[]) {
  return tools.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations }));
}

/**
 * MCP のリクエストを1件処理する。合言葉の確認は、呼ぶ側(server.ts)が先に済ませておく。
 * instructions は、モデルへの使い方の説明(server/discover と initialize で返す)。
 */
export async function handleMcpRequest(request: Request, tools: readonly McpTool[], instructions: string): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== new URL(request.url).origin && !ALLOWED_ORIGINS.includes(origin)) {
    return rpcError(null, -32600, "Origin is not allowed", 403);
  }
  const message = (await request.json().catch(() => undefined)) as unknown;
  if (Array.isArray(message)) return rpcError(null, -32600, "Batch requests are not supported", 400);
  if (!message || typeof message !== "object") return rpcError(null, -32700, "Parse error", 400);
  const { id, method, params } = message as { id?: unknown; method?: unknown; params?: unknown };
  // 応答(古い版の相手が送ることがある)と通知は、受け取ったことだけを返す
  if (typeof method !== "string" || id === undefined || id === null) return new Response(null, { status: 202 });
  if (typeof id !== "string" && typeof id !== "number") return rpcError(null, -32600, "Invalid request id", 400);
  const p = (params && typeof params === "object" ? params : {}) as { name?: unknown; arguments?: unknown; protocolVersion?: unknown; _meta?: Record<string, unknown> };

  // 古い版: initialize で版を決める(相手の版を使えればそれ、無理なら使える最新の古い版)
  if (method === "initialize") {
    const requested = typeof p.protocolVersion === "string" ? p.protocolVersion : "";
    const version = (MCP_LEGACY_VERSIONS as readonly string[]).includes(requested) ? requested : MCP_LEGACY_VERSIONS[0];
    return json({ jsonrpc: "2.0", id, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions } });
  }

  const metaVersion = p._meta?.["io.modelcontextprotocol/protocolVersion"];
  const headerVersion = request.headers.get("MCP-Protocol-Version");
  const modern = typeof metaVersion === "string";
  if (modern) {
    if (!(MCP_MODERN_VERSIONS as readonly string[]).includes(metaVersion)) {
      return rpcError(id, -32022, "Unsupported protocol version", 400, { supported: ALL_VERSIONS, requested: metaVersion });
    }
    if (headerVersion !== metaVersion) return rpcError(id, -32020, "Header mismatch: MCP-Protocol-Version", 400);
    if (request.headers.get("Mcp-Method") !== method) return rpcError(id, -32020, "Header mismatch: Mcp-Method", 400);
    if (method === "tools/call" && decodeHeaderValue(request.headers.get("Mcp-Name")) !== p.name) {
      return rpcError(id, -32020, "Header mismatch: Mcp-Name", 400);
    }
  } else if (headerVersion !== null && !ALL_VERSIONS.includes(headerVersion)) {
    return rpcError(id, -32022, "Unsupported protocol version", 400, { supported: ALL_VERSIONS, requested: headerVersion });
  }

  const done = (result: Record<string, unknown>) => json({ jsonrpc: "2.0", id, result: modern ? { resultType: "complete", ...result } : result });
  switch (method) {
    case "ping":
      return done({});
    case "server/discover":
      return done({ supportedVersions: ALL_VERSIONS, capabilities: { tools: {} }, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO }, instructions });
    case "tools/list":
      return done({ tools: toolList(tools) });
    case "tools/call": {
      const tool = tools.find((t) => t.name === p.name);
      if (!tool) return rpcError(id, -32602, `Unknown tool: ${String(p.name)}`, modern ? 400 : 200);
      const args = p.arguments && typeof p.arguments === "object" && !Array.isArray(p.arguments) ? (p.arguments as Record<string, unknown>) : {};
      const result = await tool.call(args);
      return done({ content: [{ type: "text", text: result.text }], isError: result.isError === true });
    }
    default:
      return rpcError(id, -32601, `Method not found: ${method}`, modern ? 404 : 200);
  }
}
