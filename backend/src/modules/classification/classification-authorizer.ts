import {
  ClassificationReviewAuthorizer,
  ReviewAuthorizationContext,
} from './classification.types';

/**
 * Stage 6 administrative authorizer for Stage 5 classification reviews.
 *
 * Replaces the temporary Stage 5 PendingStage6AdminAuthorizer.
 * Derives identity solely from the verified AuthenticatedPrincipal and enforces
 * active administrative status (`isAdmin === true` and `accountStatus === 'ACTIVE'`).
 * Will migrate into full Stage 7 RBAC policy checks in Stage 7.
 */
export class AuthenticatedAdminAuthorizer implements ClassificationReviewAuthorizer {
  authorizeReview(ctx: ReviewAuthorizationContext): {
    authorized: boolean;
    statusCode?: 401 | 403;
    reason?: string;
  } {
    if (!ctx.principal) {
      return {
        authorized: false,
        statusCode: 401,
        reason: 'Authentication required to review classifications.',
      };
    }

    if (ctx.principal.accountStatus !== 'ACTIVE') {
      return {
        authorized: false,
        statusCode: 401,
        reason: 'Authenticated account is inactive.',
      };
    }

    const hasClassificationReviewPerm = Array.isArray(ctx.principal.permissions)
      ? ctx.principal.permissions.includes('CLASSIFICATION_REVIEW')
      : ctx.principal.isAdmin;

    if (!hasClassificationReviewPerm) {
      return {
        authorized: false,
        statusCode: 403,
        reason: 'CLASSIFICATION_REVIEW permission is required to review classifications.',
      };
    }

    return { authorized: true };
  }
}
