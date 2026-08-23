import type { GatewayClient } from "@/lib/gateway/GatewayClient";
import { readGatewayAgentFile } from "@/lib/gateway/agentFiles";

export type SkillStatusConfigCheck = {
  path: string;
  satisfied: boolean;
};

export type SkillRequirementSet = {
  bins: string[];
  anyBins: string[];
  env: string[];
  config: string[];
  os: string[];
};

export type SkillInstallOption = {
  id: string;
  kind: "brew" | "node" | "go" | "uv" | "download";
  label: string;
  bins: string[];
};

export type RemovableSkillSource = "openclaw-managed" | "openclaw-workspace";

export type SkillStatusEntry = {
  name: string;
  description: string;
  source: string;
  bundled: boolean;
  filePath: string;
  baseDir: string;
  skillKey: string;
  primaryEnv?: string;
  emoji?: string;
  homepage?: string;
  always: boolean;
  disabled: boolean;
  blockedByAllowlist: boolean;
  eligible: boolean;
  requirements: SkillRequirementSet;
  missing: SkillRequirementSet;
  configChecks: SkillStatusConfigCheck[];
  install: SkillInstallOption[];
};

export type SkillStatusReport = {
  workspaceDir: string;
  managedSkillsDir: string;
  skills: SkillStatusEntry[];
};

export type SkillInstallRequest = {
  name: string;
  installId: string;
  timeoutMs?: number;
};

export type SkillInstallResult = {
  ok: boolean;
  message: string;
  stdout: string;
  stderr: string;
  code: number | null;
  warnings?: string[];
};

export type SkillUpdateRequest = {
  skillKey: string;
  enabled?: boolean;
  apiKey?: string;
};

export type SkillUpdateResult = {
  ok: boolean;
  skillKey: string;
  config: Record<string, unknown>;
};

export type SkillRemoveRequest = {
  skillKey: string;
  source: RemovableSkillSource;
  baseDir: string;
  workspaceDir: string;
  managedSkillsDir: string;
};

export type SkillRemoveResult = {
  removed: boolean;
  removedPath: string;
  source: RemovableSkillSource;
};

export type PackagedSkillInstallRequest = {
  packageId: string;
  source: RemovableSkillSource;
  workspaceDir: string;
  managedSkillsDir: string;
  agentId?: string;
  agentName?: string;
};

export type PackagedSkillInstallResult = {
  installed: boolean;
  installedPath: string;
  source: RemovableSkillSource;
  skillKey: string;
};

const resolveAgentId = (agentId: string): string => {
  const trimmed = agentId.trim();
  if (!trimmed) {
    throw new Error("Agent id is required to load skill status.");
  }
  return trimmed;
};

const resolveRequiredValue = (value: string, message: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    throw new Error(message);
  }
  return trimmed;
};

const isLikelyRootWorkspace = (workspaceDir: string): boolean => {
  const normalized = workspaceDir.trim().replace(/[\\/]+$/, "");
  if (!normalized) return false;
  return /[\\/]workspace$/i.test(normalized);
};

const resolveWorkspaceDirFromPath = (filePath: string | null | undefined): string | null => {
  const normalized = filePath?.trim().replace(/[\\/]+$/, "") ?? "";
  if (!normalized) return null;
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (index <= 0) return null;
  const candidate = normalized.slice(0, index).trim();
  if (!candidate || isLikelyRootWorkspace(candidate)) {
    return null;
  }
  return candidate;
};

const normalizeWorkspacePath = (value: string | null | undefined): string =>
  value?.trim().replace(/[\\/]+$/, "") ?? "";

const resolveParentDirFromPath = (filePath: string | null | undefined): string | null => {
  const normalized = normalizeWorkspacePath(filePath);
  if (!normalized) return null;
  const index = Math.max(normalized.lastIndexOf("/"), normalized.lastIndexOf("\\"));
  if (index <= 0) return null;
  return normalized.slice(0, index).trim() || null;
};

export type AgentWorkspaceProvenance = {
  /**
   * A workspace recovered from agent file provenance. Set when the agent files
   * prove the agent lives somewhere other than the gateway root workspace, or
   * when they confirm the root workspace really is this agent's workspace.
   */
  workspaceDir: string | null;
  /**
   * True when the agent's own files live inside the gateway root workspace,
   * which is the normal layout for the gateway's main agent. In that case the
   * root workspace is a legitimate install target rather than a stale report.
   */
  rootWorkspaceConfirmed: boolean;
};

/**
 * Inspects the agent's own files to work out which workspace directory really
 * backs an agent. The gateway sometimes reports the root workspace for agents
 * that have their own directory, so a non-root path found here wins. When the
 * agent files themselves sit in the root workspace, the root workspace is
 * confirmed instead of being treated as a bad report.
 */
export const resolveAgentWorkspaceProvenance = async (
  client: GatewayClient,
  agentId: string
): Promise<AgentWorkspaceProvenance> => {
  let confirmedRootWorkspace: string | null = null;
  for (const name of ["IDENTITY.md", "SOUL.md", "AGENTS.md"] as const) {
    try {
      const file = await readGatewayAgentFile({ client, agentId, name });
      const workspace = normalizeWorkspacePath(file.workspace);
      if (workspace && !isLikelyRootWorkspace(workspace)) {
        return { workspaceDir: workspace, rootWorkspaceConfirmed: false };
      }
      const derivedFromPath = resolveWorkspaceDirFromPath(file.path);
      if (derivedFromPath) {
        return { workspaceDir: derivedFromPath, rootWorkspaceConfirmed: false };
      }
      if (confirmedRootWorkspace) {
        continue;
      }
      const parentDir = resolveParentDirFromPath(file.path);
      if (parentDir && isLikelyRootWorkspace(parentDir) && parentDir === workspace) {
        confirmedRootWorkspace = parentDir;
      }
    } catch {
      // Best-effort provenance recovery only.
    }
  }
  return confirmedRootWorkspace
    ? { workspaceDir: confirmedRootWorkspace, rootWorkspaceConfirmed: true }
    : { workspaceDir: null, rootWorkspaceConfirmed: false };
};

export const resolveWorkspaceFromAgentFiles = async (
  client: GatewayClient,
  agentId: string
): Promise<string | null> => {
  const provenance = await resolveAgentWorkspaceProvenance(client, agentId);
  return provenance.rootWorkspaceConfirmed ? null : provenance.workspaceDir;
};

export const loadAgentSkillStatus = async (
  client: GatewayClient,
  agentId: string
): Promise<SkillStatusReport> => {
  const resolvedAgentId = resolveAgentId(agentId);
  const report = await client.call<SkillStatusReport>("skills.status", {
    agentId: resolvedAgentId,
  });
  const workspaceDir = report.workspaceDir?.trim() ?? "";
  if (!workspaceDir || !isLikelyRootWorkspace(workspaceDir)) {
    return report;
  }
  const recoveredWorkspace = await resolveWorkspaceFromAgentFiles(
    client,
    resolvedAgentId
  );
  if (!recoveredWorkspace) {
    return report;
  }
  return {
    ...report,
    workspaceDir: recoveredWorkspace,
  };
};

export const installSkill = async (
  client: GatewayClient,
  params: SkillInstallRequest
): Promise<SkillInstallResult> => {
  return client.call<SkillInstallResult>("skills.install", {
    name: resolveRequiredValue(params.name, "Skill name is required to install dependencies."),
    installId: resolveRequiredValue(
      params.installId,
      "Install option id is required to install dependencies."
    ),
    ...(typeof params.timeoutMs === "number" ? { timeoutMs: params.timeoutMs } : {}),
  });
};

export const updateSkill = async (
  client: GatewayClient,
  params: SkillUpdateRequest
): Promise<SkillUpdateResult> => {
  return client.call<SkillUpdateResult>("skills.update", {
    skillKey: resolveRequiredValue(params.skillKey, "Skill key is required to update skill setup."),
    ...(typeof params.enabled === "boolean" ? { enabled: params.enabled } : {}),
    ...(typeof params.apiKey === "string" ? { apiKey: params.apiKey } : {}),
  });
};
