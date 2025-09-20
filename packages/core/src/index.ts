import { upper } from '@lib/utils';

export function hello(name: string): string {
  return `Hello, ${upper(name)}!`;
}

export default { hello };
