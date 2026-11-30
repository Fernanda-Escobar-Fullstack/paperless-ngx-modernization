import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

const REQUIRED_ROLE = 'search:read';
const MAX_IDENTITY_LENGTH = 150;

function singleHeader(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? undefined : value;
}

function isValidIdentity(value: string | undefined): value is string {
  if (!value || value.trim() !== value || value.length > MAX_IDENTITY_LENGTH) {
    return false;
  }

  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 0x1f || code === 0x7f) return false;
  }

  return true;
}

/**
 * Search is reachable only through Kong on a private Compose network.
 * Kong validates the signed JWT and role, then overwrites these headers from
 * verified claims. This guard makes that trusted-ingress contract fail closed.
 */
@Injectable()
export class SearchIdentityGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const userId = singleHeader(request.headers['x-user-id']);
    const username = singleHeader(request.headers['x-authenticated-username']);
    const role = singleHeader(request.headers['x-search-role']);

    if (!isValidIdentity(userId) || !isValidIdentity(username) || userId !== username) {
      throw new UnauthorizedException(
        'A valid identity from the authenticated gateway is required.',
      );
    }

    if (role !== REQUIRED_ROLE) {
      throw new ForbiddenException('The search:read role is required.');
    }

    return true;
  }
}
