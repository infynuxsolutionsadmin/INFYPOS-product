import {
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const activated = (await super.canActivate(context)) as boolean;
    if (!activated) return false;

    const request = context.switchToHttp().getRequest();
    const user = request?.user;

    // Master Admin is never blocked by tenant subscription state
    if (!user || user.roleCode === 'SUPER_ADMIN') {
      return true;
    }

    if (user.subscriptionAccess?.isLocked) {
      const path: string = (request.originalUrl || request.url || '').split('?')[0];
      const method: string = (request.method || 'GET').toUpperCase();

      const isAllowedDuringLock =
        path.includes('/auth/') ||
        path.includes('/billing/') ||
        path.includes('/health') ||
        (method === 'GET' && path.endsWith('/stores'));

      if (!isAllowedDuringLock) {
        throw new HttpException(
          {
            statusCode: HttpStatus.PAYMENT_REQUIRED,
            code: 'SUBSCRIPTION_EXPIRED',
            message:
              'Your subscription payment is overdue beyond the 5-day grace period. Please complete payment or choose a plan to continue.',
          },
          HttpStatus.PAYMENT_REQUIRED,
        );
      }
    }

    return true;
  }
}
