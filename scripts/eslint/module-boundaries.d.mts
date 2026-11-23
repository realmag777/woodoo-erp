export interface RestrictedZone {
  target: string;
  from: string;
  except?: string[];
  message: string;
}

export const moduleRoots: string[];

export function moduleBoundaryZones(rootDir: string): RestrictedZone[];

export interface LocalRulesConfig {
  files: string[];
  plugins: Record<string, unknown>;
  rules: Record<string, unknown>;
}

export function manifestTypeOnlyConfig(rootDir: string): LocalRulesConfig;
