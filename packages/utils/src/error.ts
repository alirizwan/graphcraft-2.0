export class GslError extends Error {
  constructor(
    message: string,
    public line: number,
    public column: number,
    public hint?: string,
    public snippet?: string
  ) {
    super(
      `${message} (line ${line}, col ${column})${hint ? `\nHint: ${hint}` : ''}${snippet ? `\n\n${snippet}` : ''}`
    );
  }
}
