export type IdStrategy =
  | 'uuidv7'
  | 'uuid4'
  | 'identity'
  | 'cuid2'
  | 'bigint_identity'
  | 'int_identity';

export interface EffectiveConfig {
  presetName?: string;
  id: { enabled: boolean; name: string; strategy: IdStrategy; primaryKey: boolean };
  timestamps: {
    createdAt: { enabled: boolean; name: string; type: 'datetime' | 'date' };
    updatedAt: { enabled: boolean; name: string; type: 'datetime' | 'date' };
  };
  softDelete: { enabled: boolean; name: string };
  enums: Record<string, string[]>;
}
