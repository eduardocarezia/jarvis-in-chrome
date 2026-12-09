export const DEFAULT_BRIDGE_HOST = "127.0.0.1";
export const DEFAULT_BRIDGE_PORT = 47821;
export const BRIDGE_PROTOCOL_VERSION = 1;

export interface TabInfo {
  id: number;
  windowId: number;
  title: string;
  url: string;
  active: boolean;
  favIconUrl?: string;
  status?: string;
}

export interface InteractiveElement {
  ref: string;
  tag: string;
  role?: string;
  type?: string;
  text: string;
  ariaLabel?: string;
  placeholder?: string;
  name?: string;
  href?: string;
  value?: string;
  disabled?: boolean;
  checked?: boolean;
  rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
}

export interface PageSnapshot {
  tabId: number;
  url: string;
  title: string;
  viewport: {
    width: number;
    height: number;
    scrollX: number;
    scrollY: number;
    scrollHeight: number;
  };
  text: string;
  elements: InteractiveElement[];
}

export interface ConsoleLogEntry {
  timestamp: number;
  level: string;
  text: string;
  url?: string;
  lineNumber?: number;
}

export interface NetworkRequestEntry {
  timestamp: number;
  requestId: string;
  method: string;
  url: string;
  status?: number;
  statusText?: string;
  mimeType?: string;
  failed?: boolean;
  errorText?: string;
}

export type MediaKind = "direct" | "hls" | "dash" | "blob";

export interface MediaItem {
  id: string;
  tabId: number;
  url: string;
  kind: MediaKind;
  trackType?: "video" | "audio" | "muxed";
  source: "network" | "dom";
  mimeType?: string;
  sizeBytes?: number;
  referer?: string;
  pageTitle?: string;
  drmProtected?: boolean;
  timestamp: number;
}

export type ChromeActionName =
  | "list_tabs"
  | "get_active_tab"
  | "new_tab"
  | "close_tab"
  | "switch_tab"
  | "navigate"
  | "go_back"
  | "go_forward"
  | "reload"
  | "read_page"
  | "click"
  | "type"
  | "press_key"
  | "hover"
  | "scroll"
  | "select_option"
  | "upload_file"
  | "wait_for"
  | "screenshot"
  | "evaluate_js"
  | "get_console_logs"
  | "get_network_requests"
  | "list_media"
  | "download_media"
  | "set_agent_active";

export interface RpcRequest {
  type: "rpc_request";
  id: string;
  action: ChromeActionName;
  params: Record<string, unknown>;
}

export interface RpcResponse {
  type: "rpc_response";
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface ExtensionHelloMessage {
  type: "extension_hello";
  version: string;
  tabs: TabInfo[];
  paused: boolean;
}

export interface ExtensionTabsUpdatedMessage {
  type: "tabs_updated";
  tabs: TabInfo[];
}

export interface ExtensionPausedMessage {
  type: "agent_paused";
  paused: boolean;
  tabId?: number;
  reason?: string;
}

export type ExtensionToBridgeMessage =
  | ExtensionHelloMessage
  | ExtensionTabsUpdatedMessage
  | ExtensionPausedMessage
  | RpcResponse
  | { type: "pong"; ts: number };

export type BridgeToExtensionMessage =
  | RpcRequest
  | { type: "ping"; ts: number }
  | { type: "bridge_ready"; protocolVersion: number; mcpUrl: string };

export type PermissionMode = "allow_all" | "allowlist_only";

export interface PermissionConfig {
  mode: PermissionMode;
  allowlist: string[];
  denylist: string[];
  allowJsEval: boolean;
  paused: boolean;
}

export interface ActionLogEntry {
  id: string;
  timestamp: number;
  action: ChromeActionName;
  tabId?: number;
  summary: string;
  status: "running" | "done" | "error" | "blocked";
  durationMs?: number;
  error?: string;
}

export interface ChatMessageRequest {
  prompt: string;
  conversationId?: string;
  model?: string;
  includeActiveTab?: boolean;
  includeScreenshot?: boolean;
  tabId?: number;
  workspaceDir?: string;
}

export interface ActiveAgentTabInfo {
  tabId: number;
  title?: string;
  url?: string;
  label: string;
}

export type SidePanelStreamEvent =
  | {
      type: "status";
      extensionConnected: boolean;
      paused: boolean;
      mcpUrl: string;
      tabs: TabInfo[];
      activeAgentTab?: ActiveAgentTabInfo | null;
    }
  | { type: "action_log"; entry: ActionLogEntry }
  | { type: "chat_init"; requestId: string; conversationId: string; model?: string }
  | { type: "chat_delta"; requestId: string; text: string }
  | { type: "chat_tool"; requestId: string; stepIndex: number; toolName: string; state: string; detail?: string }
  | { type: "chat_done"; requestId: string; conversationId?: string; response?: string; durationSeconds?: number; error?: string }
  | { type: "permissions_updated"; config: PermissionConfig };

export interface BridgeHealthResponse {
  ok: boolean;
  version: string;
  extensionConnected: boolean;
  paused: boolean;
  tabCount: number;
  mcpUrl: string;
  agyAvailable: boolean;
}
