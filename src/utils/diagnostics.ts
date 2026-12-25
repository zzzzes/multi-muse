import type { AppDiagnostics } from "../types";

export function formatDiagnosticsReport(info: AppDiagnostics): string {
  return [
    "multi-muse diagnostics",
    `appVersion: ${info.appVersion}`,
    `os: ${info.os}`,
    `arch: ${info.arch}`,
    `platform: ${info.platform}`,
    `activeProviderId: ${info.activeProviderId}`,
    `dataDir: ${info.dataDir}`,
    `logDir: ${info.logDir}`,
    `accountsCount: ${info.accountsCount}`,
    `groupChatsCount: ${info.groupChatsCount}`,
    `promptTemplatesCount: ${info.promptTemplatesCount}`,
  ].join("\n");
}
