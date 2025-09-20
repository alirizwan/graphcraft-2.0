export type TokenType =
  | 'ident'
  | 'string'
  | 'number'
  | 'lbrace'
  | 'rbrace'
  | 'lparen'
  | 'rparen'
  | 'lbrack'
  | 'rbrack'
  | 'at'
  | 'atat'
  | 'colon'
  | 'comma'
  | 'question'
  | 'star'
  | 'arrow'
  | 'eof'
  | 'dot';

export interface Token {
  type: TokenType;
  value?: string;
  position: number;
  line: number;
  column: number;
}
