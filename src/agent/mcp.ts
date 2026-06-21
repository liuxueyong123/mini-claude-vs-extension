import * as fsAsync from 'fs/promises';
import * as path from 'path';
import { Client, StdioClientTransport } from '@modelcontextprotocol/client';
import { tool } from '@langchain/core/tools';
import type { StructuredTool } from '@langchain/core/tools';
import { z } from 'zod';

export interface McpServerConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
}

export interface McpConfig {
  mcpServers: Record<string, McpServerConfig>;
}

export interface McpResourceInfo {
  serverName: string;
  uri: string;
  description: string;
}

export interface McpConnection {
  serverName: string;
  client: Client;
  transport: StdioClientTransport;
}

const MCP_CONFIG_PATH = '.mini-claude/mcp.json';
const MCP_CONNECT_TIMEOUT = 30_000;
export async function loadMcpConfig(workspaceRoot: string): Promise<McpConfig | null> {
  const configPath = path.join(workspaceRoot, MCP_CONFIG_PATH);
  try {
    const raw = await fsAsync.readFile(configPath, 'utf-8');
    const parsed = JSON.parse(raw) as McpConfig;
    if (!parsed.mcpServers || Object.keys(parsed.mcpServers).length === 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function jsonSchemaToZod(schema: Record<string, unknown>): z.ZodType<unknown> {
  if (schema.type !== 'object' || !schema.properties) return z.object({});

  const shape: Record<string, z.ZodType<unknown>> = {};
  const properties = schema.properties as Record<string, Record<string, unknown>>;
  const required = (schema.required as string[]) || [];

  for (const [key, prop] of Object.entries(properties)) {
    let zodType: z.ZodType<unknown> = z.any();
    switch (prop.type) {
      case 'string':
        zodType = z.string();
        break;
      case 'number':
      case 'integer':
        zodType = z.number();
        break;
      case 'boolean':
        zodType = z.boolean();
        break;
      case 'array':
        zodType = z.array(z.any());
        break;
    }
    if (prop.description) zodType = zodType.describe(prop.description as string);
    shape[key] = required.includes(key) ? zodType : zodType.optional();
  }

  return z.object(shape);
}

export async function connectMcpServers(config: McpConfig): Promise<McpConnection[]> {
  const connections: McpConnection[] = [];

  for (const [serverName, serverConfig] of Object.entries(config.mcpServers)) {
    if (!serverConfig.command) continue;
    try {
      const client = new Client({ name: 'mini-claude', version: '1.0.0' });
      const transport = new StdioClientTransport({
        command: serverConfig.command,
        args: serverConfig.args || [],
        env: serverConfig.env,
        stderr: 'pipe',
      });
      await client.connect(transport, { timeout: MCP_CONNECT_TIMEOUT });
      connections.push({ serverName, client, transport });
    } catch {
      continue;
    }
  }

  return connections;
}

export async function discoverMcpTools(
  connections: McpConnection[],
): Promise<Record<string, StructuredTool>> {
  const allTools: Record<string, StructuredTool> = {};

  for (const conn of connections) {
    try {
      const { tools } = await conn.client.listTools();
      for (const mcpTool of tools) {
        const toolName = `mcp_${conn.serverName}_${mcpTool.name}`;
        const zodSchema = jsonSchemaToZod((mcpTool.inputSchema || {}) as Record<string, unknown>);

        allTools[toolName] = tool(
          async (args: Record<string, unknown>) => {
            const result = await conn.client.callTool({
              name: mcpTool.name,
              arguments: args,
            });
            if (result.isError) return `MCP tool error: ${JSON.stringify(result.content)}`;
            return JSON.stringify(result.content, null, 2);
          },
          {
            name: toolName,
            description: `[MCP: ${conn.serverName}] ${mcpTool.description || mcpTool.name}`,
            schema: zodSchema,
          },
        );
      }
    } catch {
      continue;
    }
  }

  return allTools;
}

export async function discoverMcpResources(
  connections: McpConnection[],
): Promise<McpResourceInfo[]> {
  const allResources: McpResourceInfo[] = [];

  for (const conn of connections) {
    try {
      const { resources } = await conn.client.listResources();
      for (const r of resources) {
        allResources.push({
          serverName: conn.serverName,
          uri: r.uri,
          description: r.description || r.name || r.uri,
        });
      }
    } catch {
      continue;
    }
  }

  return allResources;
}

export function createReadResourceTool(connections: McpConnection[]): StructuredTool {
  const connMap = new Map(connections.map((c) => [c.serverName, c]));

  return tool(
    async ({ serverName, uri }: { serverName: string; uri: string }) => {
      const conn = connMap.get(serverName);
      if (!conn) return `MCP server "${serverName}" not found or not connected.`;
      try {
        const result = await conn.client.readResource({ uri });
        return JSON.stringify(result.contents, null, 2);
      } catch (e) {
        return `Failed to read resource: ${e instanceof Error ? e.message : String(e)}`;
      }
    },
    {
      name: 'read_mcp_resource',
      description: 'Read a resource from a connected MCP server.',
      schema: z.object({
        serverName: z.string().describe('MCP server name from .mini-claude/mcp.json'),
        uri: z.string().describe('Resource URI to read'),
      }),
    },
  );
}

export function buildMcpSystemPromptSection(
  mcpTools: Record<string, StructuredTool>,
  resources: McpResourceInfo[],
): string {
  const lines: string[] = ['## MCP Integration', ''];

  const toolEntries = Object.entries(mcpTools);
  if (toolEntries.length > 0) {
    lines.push('### MCP Tools');
    for (const [name, t] of toolEntries) {
      lines.push(`- \`${name}\`: ${t.description}`);
    }
    lines.push('');
  }

  if (resources.length > 0) {
    lines.push('### MCP Resources');
    for (const r of resources) {
      lines.push(`- \`${r.serverName}\`: ${r.uri} — ${r.description}`);
    }
    lines.push('', 'Use `read_mcp_resource` to read any of these resources.');
  }

  return lines.join('\n');
}

export async function closeMcpConnections(connections: McpConnection[]): Promise<void> {
  for (const conn of connections) {
    try {
      await conn.client.close();
    } catch {
      // 静默关闭
    }
  }
}
