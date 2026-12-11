// Stand-in for Framelink (figma-developer-mcp) in proxy tests, for its rate-limit and
// short-answer paths. Records every call to the file passed as argv[2].
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ListToolsRequestSchema, CallToolRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { appendFileSync, readFileSync, existsSync } from "fs";

const LOG = process.argv[2];
const record = (o) => appendFileSync(LOG, JSON.stringify(o) + "\n");
const text = (t, isError) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });
const tool = (name) => ({ name, description: `fake ${name}`, inputSchema: { type: "object", properties: {} } });

// Framelink's wording, as recorded in the 0.10.x logs.
const rateLimit = (s) => `Error fetching file: Figma API rate limit hit (429). Retry after ${s} seconds. See https://developers.figma.com/docs/rest-api/rate-limits/`;
const NODE = { name: "Frame", lastModified: "x", nodes: { "1:2": { document: { id: "1:2", name: "Card", type: "FRAME", children: [] } } } };

const server = new Server({ name: "fake-framelink", version: "0.0.0" }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: ["get_figma_data", "download_figma_images"].map(tool) }));
server.setRequestHandler(CallToolRequestSchema, async ({ params: { name, arguments: args = {} } }) => {
  const prior = existsSync(LOG) ? readFileSync(LOG, "utf8").split("\n").filter(l => l.includes(`"fileKey":"${args.fileKey}"`)).length : 0;
  record({ name, args, ts: Date.now() });
  if (name === "download_figma_images") return text("Success, 1 images downloaded: a.png");
  if (args.fileKey === "burst" && prior === 0) return text(rateLimit(1), true);
  if (args.fileKey === "quota") return text(rateLimit(399968), true);
  return text(JSON.stringify(NODE));
});
await server.connect(new StdioServerTransport());
