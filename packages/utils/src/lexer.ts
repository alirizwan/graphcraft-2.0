import { Token, TokenType } from './types/lexer';
import { GslError } from './error';

export const KNOWN_FIELD_ATTRS = [
  'pk',
  'unique',
  'index',
  'default',
  'ref',
  'length',
  'generated',
  'comment',
] as const;

// pretty code-frame (use at throw sites)
export function makeCodeFrame(source: string, line: number, column: number): string {
  const lines = source.split(/\r?\n/);
  const idx = Math.max(0, line - 1);
  const content = lines[idx] ?? '';
  const caretLine = ' '.repeat(Math.max(0, column - 1)) + '^';
  return ` ${line} | ${content}\n     | ${caretLine}`;
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) =>
    Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)
      );
    }
  }
  return dp[a.length][b.length];
}

function didYouMean(input: string, options: string[]): string | undefined {
  let best: { opt: string; dist: number } | undefined;
  for (const opt of options) {
    const d = levenshtein(input.toLowerCase(), opt.toLowerCase());
    if (!best || d < best.dist) best = { opt, dist: d };
  }
  return best && best.dist <= 2 ? best.opt : undefined; // only suggest when close
}

export function lex(input: string): Token[] {
  const tokens: Token[] = [];
  let index = 0,
    line = 1,
    column = 1;

  const push = (type: TokenType, value?: string) =>
    tokens.push({ type, value, position: index, line, column });

  const peekChar = () => input[index];
  const advance = (count = 1) => {
    while (count--) {
      if (input[index] === '\n') {
        line++;
        column = 1;
      } else {
        column++;
      }
      index++;
    }
  };

  const isAlpha = (ch: string) => /[A-Za-z_]/.test(ch);
  const isAlnum = (ch: string) => /[A-Za-z0-9_]/.test(ch);

  const skipSpaceAndComments = () => {
    while (index < input.length) {
      // whitespace
      if (/\s/.test(input[index])) {
        advance();
        continue;
      }

      // // line comment
      if (input[index] === '/' && input[index + 1] === '/') {
        while (index < input.length && input[index] !== '\n') advance();
        continue;
      }

      // /* block comment */
      if (input[index] === '/' && input[index + 1] === '*') {
        advance(2);
        while (index < input.length && !(input[index] === '*' && input[index + 1] === '/')) {
          advance();
        }
        if (index >= input.length) throw new GslError('Unterminated block comment', line, column);
        advance(2); // consume */
        continue;
      }

      break; // neither space nor comment
    }
  };

  while (index < input.length) {
    skipSpaceAndComments();
    if (index >= input.length) break;
    const ch = peekChar();

    if (ch === '{') {
      push('lbrace');
      advance();
      continue;
    }
    if (ch === '}') {
      push('rbrace');
      advance();
      continue;
    }
    if (ch === '(') {
      push('lparen');
      advance();
      continue;
    }
    if (ch === ')') {
      push('rparen');
      advance();
      continue;
    }
    if (ch === '[') {
      push('lbrack');
      advance();
      continue;
    }
    if (ch === ']') {
      push('rbrack');
      advance();
      continue;
    }
    if (ch === ':') {
      push('colon');
      advance();
      continue;
    }
    if (ch === ',') {
      push('comma');
      advance();
      continue;
    }
    if (ch === '?') {
      push('question');
      advance();
      continue;
    }
    if (ch === '.') {
      push('dot');
      advance();
      continue;
    }

    if (ch === '@' && input[index + 1] === '@') {
      push('atat');
      advance(2);
      continue;
    }
    if (ch === '@') {
      push('at');
      advance();
      continue;
    }

    if (ch === '"') {
      advance(); // skip "
      let text = '';
      while (index < input.length && peekChar() !== '"') {
        if (peekChar() === '\\' && input[index + 1]) {
          text += input[index + 1];
          advance(2);
        } else {
          text += peekChar();
          advance();
        }
      }
      if (peekChar() !== '"') throw new GslError('Unterminated string', line, column);
      advance(); // closing "
      push('string', text);
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let text = '';
      while (index < input.length && /[0-9]/.test(input[index])) {
        text += input[index];
        advance();
      }
      if (input[index] === '.' && /[0-9]/.test(input[index + 1])) {
        text += '.';
        advance();
        while (index < input.length && /[0-9]/.test(input[index])) {
          text += input[index];
          advance();
        }
      }
      push('number', text);
      continue;
    }

    if (isAlpha(ch)) {
      let ident = '';
      while (index < input.length && isAlnum(peekChar())) {
        ident += peekChar();
        advance();
      }
      push('ident', ident);
      continue;
    }

    throw new GslError(`Unexpected character '${ch}'`, line, column);
  }

  push('eof');
  return tokens;
}