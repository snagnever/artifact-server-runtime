import {PageHeader} from "@/components/product";
import {WebmcpSettingsCard} from "./webmcp.tsx";

/** Configure browser-provided Review tools independently from external MCP clients. */
export function WebmcpScreen() {
  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        description="These settings apply to this browser profile. To connect an AI app, open Connect your AI."
        title="WebMCP"
      />

      <WebmcpSettingsCard />
    </div>
  );
}
