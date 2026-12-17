// 모든 오류는 원본 .ieum 줄·칸과 한국어 문장으로 알린다.
export class IeumError extends Error {
  constructor(message, at = {}) {
    super(message);
    this.line = at.line || 0;
    this.col = at.col || 0;
  }
  toJSON() { return { line: this.line, col: this.col, message: this.message }; }
}
