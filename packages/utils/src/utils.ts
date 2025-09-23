import { PrimitiveType } from './types/ast';

export function exampleFor(attr: string): string | undefined {
  switch (attr) {
    case 'length':
      return 'Example: @length(1, 180)';
    case 'default':
      return 'Example: @default(uuidv7()) or @default(Viewer)';
    case 'ref':
      return 'Example: @ref(User.id)';
    case 'generated':
      return 'Example: @generated("a + b", stored: true)';
    default:
      return undefined;
  }
}

export function isPrimitiveName(n: PrimitiveType): boolean {
  const primitives: PrimitiveType[] = [
    'string',
    'text',
    'tinyint',
    'smallint',
    'int',
    'bigint',
    'float',
    'double',
    'decimal',
    'boolean',
    'date',
    'time',
    'datetime',
    'uuid',
    'json',
    'bytes',
  ];

  return primitives.includes(n);
}

export function toSnakeCasePlural(modelName: string): string {
  const snake = modelName
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
  // naive plural: add 's' (you can swap for a tiny inflector later)
  return snake.endsWith('s') ? snake : `${snake}s`;
}
