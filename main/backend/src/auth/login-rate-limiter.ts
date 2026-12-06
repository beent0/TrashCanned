import { HttpException, HttpStatus, Injectable } from '@nestjs/common';

const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MS = 60_000;

@Injectable()
export class LoginRateLimiter {
  private readonly attempts = new Map<string, number[]>();

  check(ip: string, now = Date.now()): void {
    const recent = this.prune(ip, now);
    if (recent.length >= MAX_FAILED_ATTEMPTS) {
      throw new HttpException(
        'Demasiadas tentativas de login. Tenta novamente dentro de 1 minuto.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  recordFailure(ip: string, now = Date.now()): void {
    const recent = this.prune(ip, now);
    recent.push(now);
    this.attempts.set(ip, recent);
  }

  reset(ip: string): void {
    this.attempts.delete(ip);
  }

  private prune(ip: string, now: number): number[] {
    const existing = this.attempts.get(ip) ?? [];
    const recent = existing.filter((ts) => now - ts < WINDOW_MS);
    if (recent.length === 0) {
      this.attempts.delete(ip);
    } else {
      this.attempts.set(ip, recent);
    }
    return recent;
  }
}
