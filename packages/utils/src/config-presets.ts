import { EffectiveConfig } from './types/config';

export const PRESETS: Record<string, Partial<EffectiveConfig>> = {
  default: {
    id: { enabled: true, name: 'id', strategy: 'uuidv7', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: false, name: 'deletedAt' },
  },
  'sql-bigint-softdelete': {
    id: { enabled: true, name: 'id', strategy: 'bigint_identity', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: true, name: 'deletedAt' },
  },
};

export function defaultConfig(): EffectiveConfig {
  const preset = PRESETS.default!;
  return {
    presetName: 'default',
    id: { enabled: true, name: 'id', strategy: 'uuidv7', primaryKey: true },
    timestamps: {
      createdAt: { enabled: true, name: 'createdAt', type: 'datetime' },
      updatedAt: { enabled: true, name: 'updatedAt', type: 'datetime' },
    },
    softDelete: { enabled: false, name: 'deletedAt' },
    enums: {},
    ...preset,
  } as EffectiveConfig;
}

export function deepMergeConfig(
  base: EffectiveConfig,
  override: Partial<EffectiveConfig>
): EffectiveConfig {
  const merged: EffectiveConfig = JSON.parse(JSON.stringify(base));
  for (const key of Object.keys(override) as (keyof EffectiveConfig)[]) {
    const value = override[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      merged[key] = { ...(merged as any)[key], ...(value as any) } as any;
    } else if (value !== undefined) {
      (merged as any)[key] = value;
    }
  }
  return merged;
}
